mod bounded;
mod heap;
mod protocol;
mod tunnel_write;
mod usb;
mod xpc;

use std::{future::Future, io, process::ExitCode, thread, time::Duration};

use serde_json::{Value, json};
use tokio::{
    sync::{mpsc, oneshot},
    time::timeout,
};

use protocol::{Code, Failure, Operation, Request, VERSION, read_request, write_reply};
use usb::UsbSession;

const OP_TIMEOUT: Duration = Duration::from_secs(20);
const DETACH_GRACE: Duration = Duration::from_millis(100);
const HEAP_LIMIT: usize = 128 * 1024 * 1024;

// 하위 라이브러리의 수신 큐와 디코더가 잡는 메모리도 브리지 안에서 제한한다.
#[global_allocator]
static ALLOCATOR: heap::LimitedHeap = heap::LimitedHeap::new(HEAP_LIMIT);

struct Reply {
    id: u32,
    result: Result<Value, Failure>,
    finished: oneshot::Sender<io::Result<()>>,
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    // 기기 응답이 오류나 panic에 담겨도 표준 오류로 나가지 않게 한다.
    std::panic::set_hook(Box::new(|_| {}));
    let (requests, mut incoming) = mpsc::channel(1);
    let (end, read_stopped) = oneshot::channel();
    let _ = thread::spawn(move || read_input(io::stdin().lock(), requests, end));
    let (outgoing, mut replies) = mpsc::channel::<Reply>(1);
    let _ = thread::spawn(move || {
        let mut output = io::stdout().lock();
        while let Some(reply) = replies.blocking_recv() {
            let result = write_reply(&mut output, reply.id, reply.result);
            let _ = reply.finished.send(result);
        }
    });

    serve_until_eof(read_stopped, serve(&mut incoming, &outgoing)).await
}

fn read_input(
    mut input: impl io::BufRead,
    requests: mpsc::Sender<Request>,
    end: oneshot::Sender<ExitCode>,
) {
    let reason = loop {
        match read_request(&mut input) {
            Ok(Some(request)) => {
                if requests.try_send(request).is_err() {
                    break ExitCode::FAILURE;
                }
            }
            Ok(None) => break ExitCode::SUCCESS,
            Err(_) => break ExitCode::FAILURE,
        }
    };
    let _ = end.send(reason);
}

async fn serve_until_eof(
    read_stopped: oneshot::Receiver<ExitCode>,
    work: impl Future<Output = io::Result<()>>,
) -> ExitCode {
    // 입력이 닫히면 응답이나 기기 작업을 기다리지 않고 터널을 닫는다.
    tokio::select! {
        biased;
        reason = read_stopped => reason.unwrap_or(ExitCode::FAILURE),
        result = work => ExitCode::from(u8::from(result.is_err())),
    }
}

async fn serve(
    incoming: &mut mpsc::Receiver<Request>,
    outgoing: &mpsc::Sender<Reply>,
) -> io::Result<()> {
    let Some(hello) = incoming.recv().await else {
        return Ok(());
    };
    if !matches!(hello.operation, Operation::Hello) || hello.id == 0 || hello.version != VERSION {
        return reply(outgoing, hello.id, Err(protocol_error(&hello))).await;
    }
    reply(outgoing, hello.id, Ok(Value::Null)).await?;

    let Some(connect) = incoming.recv().await else {
        return Ok(());
    };
    if connect.version != VERSION || connect.id <= hello.id {
        return reply(outgoing, connect.id, Err(protocol_error(&connect))).await;
    }
    let Operation::Connect { udid } = connect.operation else {
        return reply(outgoing, connect.id, Err(Code::InvalidRequest.into())).await;
    };
    let (mut session, mut detached) = match timeout(OP_TIMEOUT, UsbSession::connect(&udid)).await {
        Ok(Ok(session)) => session,
        Ok(Err(error)) => return reply(outgoing, connect.id, Err(error)).await,
        Err(_) => return reply(outgoing, connect.id, Err(Code::Timeout.into())).await,
    };
    reply(outgoing, connect.id, Ok(json!({ "transport": "usb" }))).await?;

    let mut previous_id = connect.id;
    while let Some(request) = incoming.recv().await {
        if request.version != VERSION || request.id <= previous_id {
            return reply(outgoing, request.id, Err(protocol_error(&request))).await;
        }
        previous_id = request.id;
        match detached.try_recv() {
            Ok(code) => return reply(outgoing, request.id, Err(code.into())).await,
            Err(oneshot::error::TryRecvError::Closed) => {
                return reply(outgoing, request.id, Err(Code::UsbUnavailable.into())).await;
            }
            Err(oneshot::error::TryRecvError::Empty) => {}
        }
        let result = tokio::select! {
            biased;
            code = &mut detached => {
                return reply(outgoing, request.id, Err(Failure::unknown(code.unwrap_or(Code::UsbUnavailable)))).await;
            }
            result = timeout(OP_TIMEOUT, session.execute(request.operation)) => {
                result.unwrap_or_else(|_| Err(Failure::unknown(Code::Timeout)))
            }
        };
        let result = prefer_detach_reason(result, &mut detached).await;
        let end_session = result.as_ref().is_err_and(|error| {
            error.unknown
                || matches!(
                    error.code,
                    Code::UsbDisconnected | Code::UsbUnavailable | Code::TunnelWriteFailed
                )
        });
        reply(outgoing, request.id, result).await?;
        if end_session {
            break;
        }
    }
    Ok(())
}

async fn prefer_detach_reason(
    result: Result<Value, Failure>,
    detached: &mut oneshot::Receiver<Code>,
) -> Result<Value, Failure> {
    // 터널 쓰기 실패와 usbmuxd의 분리 이벤트는 서로 다른 연결에서 도착한다.
    if matches!(&result, Err(error) if error.code == Code::ChannelError ||
        (error.code == Code::TunnelWriteFailed && error.unknown))
        && let Ok(code) = timeout(DETACH_GRACE, detached).await
    {
        return Err(Failure::unknown(code.unwrap_or(Code::UsbUnavailable)));
    }
    result
}

fn protocol_error(request: &Request) -> Failure {
    if request.version == VERSION {
        Code::InvalidRequest.into()
    } else {
        Code::VersionMismatch.into()
    }
}

async fn reply(
    outgoing: &mpsc::Sender<Reply>,
    id: u32,
    result: Result<Value, Failure>,
) -> io::Result<()> {
    let (finished, written) = oneshot::channel();
    outgoing
        .send(Reply {
            id,
            result,
            finished,
        })
        .await
        .map_err(|_| io::ErrorKind::BrokenPipe)?;
    written.await.map_err(|_| io::ErrorKind::BrokenPipe)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufReader, Write},
        os::unix::net::UnixStream,
    };

    #[tokio::test]
    async fn tunnel_write_errors_report_a_delayed_usb_detach() {
        let (report, mut detached) = oneshot::channel();
        tokio::spawn(async move {
            tokio::task::yield_now().await;
            let _ = report.send(Code::UsbDisconnected);
        });
        let result = prefer_detach_reason(
            Err(Failure::unknown(Code::TunnelWriteFailed)),
            &mut detached,
        )
        .await
        .unwrap_err();
        assert_eq!(result.code, Code::UsbDisconnected);
        assert!(result.unknown);
    }

    #[tokio::test]
    async fn stdin_eof_cancels_an_operation_that_has_started() {
        let (input, mut parent) = UnixStream::pair().unwrap();
        let (requests, mut incoming) = mpsc::channel(1);
        let (end, read_stopped) = oneshot::channel();
        let reader = thread::spawn(move || read_input(BufReader::new(input), requests, end));
        let (mark_active, active) = oneshot::channel();
        let service = tokio::spawn(serve_until_eof(read_stopped, async move {
            let request = incoming.recv().await.unwrap();
            assert!(matches!(request.operation, Operation::Hello));
            let _ = mark_active.send(());
            std::future::pending::<io::Result<()>>().await
        }));
        parent
            .write_all(b"{\"version\":1,\"id\":1,\"op\":\"hello\"}\n")
            .unwrap();
        let budget = Duration::from_secs(2);
        let started = timeout(budget, active).await;
        drop(parent);
        assert!(started.unwrap().is_ok());
        assert_eq!(
            timeout(budget, service).await.unwrap().unwrap(),
            ExitCode::SUCCESS
        );
        reader.join().unwrap();
    }
}
