use super::*;
use idevice::tcp::packets::{Ipv6Packet, ProtocolNumber, TcpFlags, TcpPacket};
use std::{
    net::{IpAddr, Ipv6Addr},
    pin::Pin,
    sync::{
        Arc,
        atomic::{AtomicU8, AtomicUsize, Ordering},
    },
    task::{Context, Poll},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, DuplexStream, ReadBuf},
    time::timeout,
};

const HOST: Ipv6Addr = Ipv6Addr::LOCALHOST;
const PEER: Ipv6Addr = Ipv6Addr::new(0xfd00, 0, 0, 0, 0, 0, 0, 7);
const PORT: u16 = 8080;
const FAIL_WRITE: u8 = 1;
const FAIL_FLUSH: u8 = 2;
const WRITE_ZERO: u8 = 3;
const IO_BUDGET: Duration = Duration::from_secs(2);

#[derive(Debug, Default)]
struct FaultFixture {
    mode: AtomicU8,
    failures: AtomicUsize,
    writes: AtomicUsize,
}

#[derive(Debug)]
struct RecoveringStream {
    stream: DuplexStream,
    fixture: Arc<FaultFixture>,
}

impl AsyncRead for RecoveringStream {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_read(cx, buf)
    }
}

impl AsyncWrite for RecoveringStream {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<io::Result<usize>> {
        self.fixture.writes.fetch_add(1, Ordering::Relaxed);
        let mode = self.fixture.mode.load(Ordering::Relaxed);
        if matches!(mode, FAIL_WRITE | WRITE_ZERO) {
            self.fixture.mode.store(0, Ordering::Relaxed);
            self.fixture.failures.fetch_add(1, Ordering::Relaxed);
            return if mode == WRITE_ZERO {
                Poll::Ready(Ok(0))
            } else {
                Poll::Ready(Err(io::ErrorKind::BrokenPipe.into()))
            };
        }
        Pin::new(&mut self.stream).poll_write(cx, bytes)
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        if self.fixture.mode.load(Ordering::Relaxed) == FAIL_FLUSH {
            self.fixture.mode.store(0, Ordering::Relaxed);
            self.fixture.failures.fetch_add(1, Ordering::Relaxed);
            return Poll::Ready(Err(io::ErrorKind::BrokenPipe.into()));
        }
        Pin::new(&mut self.stream).poll_flush(cx)
    }

    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.stream).poll_shutdown(cx)
    }
}

async fn read_test_packet(peer: &mut DuplexStream) -> TcpPacket {
    let mut packet = vec![0; 40];
    peer.read_exact(&mut packet).await.unwrap();
    let length = u16::from_be_bytes([packet[4], packet[5]]) as usize;
    packet.resize(40 + length, 0);
    peer.read_exact(&mut packet[40..]).await.unwrap();
    assert_eq!(packet[0] >> 4, 6);
    assert_eq!(packet[6], 6);
    TcpPacket::parse(&packet[40..]).unwrap()
}

async fn connect_test_adapter() -> (UsbSession, DuplexStream, Arc<FaultFixture>) {
    let fixture = Arc::new(FaultFixture::default());
    let (socket, mut peer) = tokio::io::duplex(4096);
    let (stream, write_fault) = TunnelStream::new(RecoveringStream {
        stream: socket,
        fixture: fixture.clone(),
    });
    let mut adapter = Adapter::new(Box::new(stream), HOST.into(), PEER.into()).to_async_handle();
    let socket = timeout(IO_BUDGET, async {
        let (socket, ()) = tokio::join!(adapter.connect(PORT), async {
            let syn = read_test_packet(&mut peer).await;
            assert!(syn.flags.syn);
            let ack = TcpPacket::create(
                IpAddr::V6(PEER),
                IpAddr::V6(HOST),
                PORT,
                syn.source_port,
                100,
                syn.sequence_number.wrapping_add(1),
                TcpFlags {
                    syn: true,
                    ack: true,
                    ..Default::default()
                },
                4096,
                &[],
                &[],
            );
            peer.write_all(&Ipv6Packet::create(
                PEER,
                HOST,
                ProtocolNumber::Tcp,
                64,
                &ack,
            ))
            .await
            .unwrap();
            assert_eq!(read_test_packet(&mut peer).await.acknowledgment_number, 101);
        });
        socket.unwrap()
    })
    .await
    .unwrap();
    let session = UsbSession {
        adapter,
        write_fault,
        rsd: RsdHandshake {
            services: HashMap::new(),
            protocol_version: 1,
            properties: HashMap::new(),
            uuid: String::new(),
        },
        channels: HashMap::from([(1, Channel::Raw(Box::new(socket)))]),
        next_channel: 2,
    };
    (session, peer, fixture)
}

fn test_write() -> Operation {
    Operation::Write {
        channel: 1,
        data: STANDARD.encode(b"fixture"),
    }
}

#[tokio::test]
async fn adapter_write_and_zero_byte_failures_are_unknown_then_not_sent() {
    for mode in [FAIL_WRITE, WRITE_ZERO] {
        let (mut session, _peer, fixture) = connect_test_adapter().await;
        fixture.mode.store(mode, Ordering::Relaxed);
        let failed = timeout(IO_BUDGET, session.execute(test_write()))
            .await
            .unwrap()
            .unwrap_err();
        assert_eq!(failed.code, Code::TunnelWriteFailed);
        assert!(failed.unknown);
        assert_eq!(fixture.failures.load(Ordering::Relaxed), 1);
        let before = fixture.writes.load(Ordering::Relaxed);
        let next = session.execute(test_write()).await.unwrap_err();
        assert_eq!(next.code, Code::TunnelWriteFailed);
        assert!(!next.unknown);
        assert_eq!(fixture.writes.load(Ordering::Relaxed), before);
    }
}

#[tokio::test]
async fn adapter_cannot_repeat_bytes_after_lower_stream_recovers() {
    let (mut session, mut peer, fixture) = connect_test_adapter().await;
    fixture.mode.store(FAIL_FLUSH, Ordering::Relaxed);
    let failed = timeout(IO_BUDGET, session.execute(test_write()))
        .await
        .unwrap()
        .unwrap_err();
    assert_eq!(failed.code, Code::TunnelWriteFailed);
    assert!(failed.unknown);
    let first = timeout(IO_BUDGET, read_test_packet(&mut peer))
        .await
        .unwrap();
    assert_eq!(first.payload, b"fixture");
    assert_eq!(fixture.mode.load(Ordering::Relaxed), 0);
    assert_eq!(fixture.failures.load(Ordering::Relaxed), 1);
    let before = fixture.writes.load(Ordering::Relaxed);
    // jktcp의 재전송 타이머가 돌아도 회복된 하위 스트림에는 닿지 않아야 한다.
    let mut data = [0];
    let remaining = timeout(Duration::from_millis(500), peer.read(&mut data)).await;
    assert!(matches!(remaining, Err(_) | Ok(Ok(0))));
    assert!(
        timeout(IO_BUDGET, session.adapter.connect(PORT + 1))
            .await
            .unwrap()
            .is_err()
    );
    assert_eq!(fixture.writes.load(Ordering::Relaxed), before);
}

#[tokio::test]
async fn xpc_send_checks_the_same_lower_tunnel_fault() {
    let (mut session, mut peer, fixture) = connect_test_adapter().await;
    let Some(Channel::Raw(socket)) = session.channels.remove(&1) else {
        panic!("expected an open test socket");
    };
    let (socket, budget) = BoundedStream::new(socket);
    let client = timeout(IO_BUDGET, RemoteXpcClient::new(socket))
        .await
        .unwrap()
        .unwrap();
    let preface = timeout(IO_BUDGET, read_test_packet(&mut peer))
        .await
        .unwrap();
    assert!(!preface.payload.is_empty());
    session.channels.insert(1, Channel::Xpc { client, budget });
    fixture.mode.store(FAIL_WRITE, Ordering::Relaxed);

    let operation = Operation::SendXpc {
        channel: 1,
        message: json!({ "type": "null" }),
        reply: true,
    };
    let failure = timeout(IO_BUDGET, session.execute(operation))
        .await
        .unwrap()
        .unwrap_err();
    assert_eq!(failure.code, Code::TunnelWriteFailed);
    assert!(failure.unknown);
    assert_eq!(fixture.failures.load(Ordering::Relaxed), 1);
}

#[test]
fn caps_mss_and_rejects_an_mtu_without_payload_space() {
    assert_eq!(tunnel_mss(1500), Some(1440));
    assert_eq!(tunnel_mss(9000), Some(8132));
    assert_eq!(tunnel_mss(64), Some(4));
    assert_eq!(tunnel_mss(63), None);
    assert_eq!(tunnel_mss(59), None);
}

#[tokio::test]
async fn reports_raw_send_errors_reported_by_flush() {
    use std::{
        pin::Pin,
        task::{Context, Poll},
    };

    struct FlushFails(Vec<u8>);

    impl AsyncWrite for FlushFails {
        fn poll_write(
            mut self: Pin<&mut Self>,
            _: &mut Context<'_>,
            data: &[u8],
        ) -> Poll<io::Result<usize>> {
            self.0.extend_from_slice(data);
            Poll::Ready(Ok(data.len()))
        }
        fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
            Poll::Ready(Err(io::ErrorKind::BrokenPipe.into()))
        }
        fn poll_shutdown(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<io::Result<()>> {
            Poll::Ready(Ok(()))
        }
    }

    let mut socket = FlushFails(Vec::new());
    let error = write_raw(&mut socket, b"request").await.unwrap_err();
    assert_eq!(socket.0, b"request");
    assert_eq!(error.kind(), io::ErrorKind::BrokenPipe);
}

#[test]
fn normalizes_only_usb_udid_formats() {
    let fixture = "01234567-AAAAAAAAAAAAAAAA";
    assert_eq!(
        normalize_udid(fixture),
        normalize_udid(&fixture.replace('-', ""))
    );
    assert!(normalize_udid("").is_none());
    assert!(normalize_udid("host.example:1234").is_none());
}

#[tokio::test]
async fn reports_only_the_selected_device_detach() {
    let events = futures::stream::iter([
        Ok(UsbmuxdListenEvent::Disconnected(1)),
        Ok(UsbmuxdListenEvent::Disconnected(2)),
    ]);
    assert_eq!(wait_for_detach(events, 2).await, Code::UsbDisconnected);
    let events = futures::stream::iter([Ok(UsbmuxdListenEvent::Disconnected(1))]);
    assert_eq!(wait_for_detach(events, 2).await, Code::UsbUnavailable);
}
