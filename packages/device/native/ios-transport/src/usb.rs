use std::{collections::HashMap, io};

use base64::{Engine, engine::general_purpose::STANDARD};
use futures::StreamExt;
use idevice::{
    IdeviceError, IdeviceService, ReadWrite, RemoteXpcClient,
    core_device_proxy::CoreDeviceProxy,
    provider::{IdeviceProvider, UsbmuxdProvider},
    rsd::RsdHandshake,
    tcp::{adapter::Adapter, handle::AdapterHandle},
    usbmuxd::{Connection, UsbmuxdAddr, UsbmuxdListenEvent, errors::UsbmuxdError},
};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncReadExt, AsyncWrite, AsyncWriteExt},
    sync::oneshot,
};

use crate::{
    bounded::{BoundedStream, ReadBudget},
    protocol::{Code, Failure, MAX_BYTES, Mode, Operation},
    tunnel_write::{TunnelStream, TunnelWriteFault},
    xpc::{Stream, parse_message},
};

const MAX_CHANNELS: usize = 8;
const MAX_NAME: usize = 256;
const MAX_TUNNEL_MTU: usize = 8192;
const IPV6_TCP_HEADER: usize = 60;
// jktcp의 IPv6 SYN에는 TCP 윈도 크기 옵션 4바이트가 추가된다.
const MIN_TUNNEL_MTU: usize = IPV6_TCP_HEADER + 4;

pub struct UsbSession {
    adapter: AdapterHandle,
    write_fault: TunnelWriteFault,
    rsd: RsdHandshake,
    channels: HashMap<u32, Channel>,
    next_channel: u32,
}

enum Channel {
    Raw(Box<dyn ReadWrite>),
    Xpc {
        client: RemoteXpcClient<BoundedStream>,
        budget: ReadBudget,
    },
}

impl UsbSession {
    pub async fn connect(udid: &str) -> Result<(Self, oneshot::Receiver<Code>), Failure> {
        let requested = normalize_udid(udid).ok_or_else(|| Failure::new(Code::InvalidRequest))?;
        let addr = UsbmuxdAddr::default();
        let (ready, listening) = oneshot::channel();
        let (select_device, selected) = oneshot::channel();
        let (report, mut detached) = oneshot::channel();
        // 기기를 고르기 전에 구독해야 목록 조회와 터널 연결 사이의 분리를 놓치지 않는다.
        tokio::spawn(watch_usb(addr.clone(), ready, selected, report));
        listening.await.map_err(|_| Code::UsbUnavailable)??;
        let device = addr
            .connect(2)
            .await
            .map_err(|_| Code::UsbUnavailable)?
            .get_devices()
            .await
            .map_err(|_| Code::UsbUnavailable)?
            .into_iter()
            .find(|device| {
                device.connection_type == Connection::Usb
                    && normalize_udid(&device.udid).as_ref() == Some(&requested)
            })
            .ok_or(Code::UsbNotFound)?;
        let device_id = u64::from(device.device_id);
        let provider = device.to_provider(addr, "gestalt-ios-transport");

        select_device
            .send(device_id)
            .map_err(|_| Code::UsbUnavailable)?;
        let session = tokio::select! {
            biased;
            code = &mut detached => return Err(code.unwrap_or(Code::UsbUnavailable).into()),
            result = Self::open_tunnel(&provider) => result?,
        };
        Ok((session, detached))
    }

    async fn open_tunnel(provider: &UsbmuxdProvider) -> Result<Self, Failure> {
        provider.get_pairing_file().await.map_err(|error| {
            Failure::new(match error {
                IdeviceError::UnexpectedResponse(_) | IdeviceError::Plist(_) => Code::TrustRequired,
                other => device_code(other, Code::ConnectionFailed),
            })
        })?;
        let proxy = CoreDeviceProxy::connect(provider)
            .await
            .map_err(|error| device_code(error, Code::ConnectionFailed))?;
        let info = proxy.tunnel_info();
        let port = info.server_rsd_port;
        let local = info
            .client_address
            .parse()
            .map_err(|_| Code::ConnectionFailed)?;
        let remote = info
            .server_address
            .parse()
            .map_err(|_| Code::ConnectionFailed)?;
        let mss = tunnel_mss(info.mtu as usize).ok_or(Code::ConnectionFailed)?;
        let (stream, write_fault) = TunnelStream::new(proxy.into_tunnel().into_inner());
        let mut adapter = Adapter::new(Box::new(stream), local, remote);
        adapter.set_mss(mss);
        let mut adapter = adapter.to_async_handle();
        let socket = adapter
            .connect(port)
            .await
            .map_err(|error| io_code(&error, Code::ConnectionFailed))?;
        let (socket, budget) = BoundedStream::new(socket);
        let rsd = RsdHandshake::new(socket)
            .await
            .map_err(|error| bounded_device_code(error, &budget, Code::ConnectionFailed))?;
        if write_fault.failed() {
            return Err(Code::ConnectionFailed.into());
        }
        Ok(Self {
            adapter,
            write_fault,
            rsd,
            channels: HashMap::new(),
            next_channel: 1,
        })
    }

    pub async fn execute(&mut self, operation: Operation) -> Result<Value, Failure> {
        if self.write_fault.failed() {
            return Err(Code::TunnelWriteFailed.into());
        }
        let result = self.execute_operation(operation).await;
        // jktcp는 하위 쓰기 오류를 받은 뒤 flush 성공을 반환할 수 있다.
        if self.write_fault.failed() {
            return Err(Failure::unknown(Code::TunnelWriteFailed));
        }
        result
    }

    async fn execute_operation(&mut self, operation: Operation) -> Result<Value, Failure> {
        match operation {
            Operation::Services => {
                let mut services: Vec<_> = self.rsd.services.iter().collect();
                services.sort_unstable_by_key(|(name, _)| *name);
                Ok(Value::Array(
                    services.into_iter().map(|(name, service)| {
                        json!({ "name": name, "usesRemoteXpc": service.uses_remote_xpc })
                    }).collect()
                ))
            }
            Operation::Open { service, mode } => self.open(&service, mode).await,
            Operation::Read { channel, length } => {
                if !(1..=MAX_BYTES).contains(&length) {
                    return Err(Code::InvalidRequest.into());
                }
                let socket = self.raw(channel)?;
                let mut bytes = vec![0; length];
                socket
                    .read_exact(&mut bytes)
                    .await
                    .map_err(|error| Failure::unknown(io_code(&error, Code::ChannelError)))?;
                Ok(json!(STANDARD.encode(bytes)))
            }
            Operation::Write { channel, data } => {
                let bytes = decode(&data)?;
                let socket = self.raw(channel)?;
                write_raw(socket, &bytes)
                    .await
                    .map_err(|error| Failure::unknown(io_code(&error, Code::ChannelError)))?;
                Ok(Value::Null)
            }
            Operation::ReceiveXpc { channel, stream } => {
                let (client, budget) = self.xpc(channel)?;
                budget.reset();
                let message = match stream {
                    Stream::Root => client.recv_root().await,
                    Stream::Reply => client.recv().await,
                    Stream::Any => client.recv_any().await,
                }
                .map_err(|error| {
                    Failure::unknown(bounded_device_code(error, budget, Code::ChannelError))
                })?;
                let mut bytes = Vec::new();
                message
                    .to_writer_binary(&mut bytes)
                    .map_err(|_| Failure::unknown(Code::ChannelError))?;
                if bytes.len() > MAX_BYTES {
                    return Err(Failure::unknown(Code::MessageTooLarge));
                }
                Ok(json!(STANDARD.encode(bytes)))
            }
            Operation::SendXpc {
                channel,
                message,
                reply,
            } => {
                let value = parse_message(message)?;
                let (client, _) = self.xpc(channel)?;
                client
                    .send_object(value, reply)
                    .await
                    .map_err(|error| Failure::unknown(device_code(error, Code::ChannelError)))?;
                Ok(Value::Null)
            }
            Operation::Close { channel } => {
                self.channels.remove(&channel);
                Ok(Value::Null)
            }
            _ => Err(Code::InvalidRequest.into()),
        }
    }

    async fn open(&mut self, name: &str, mode: Mode) -> Result<Value, Failure> {
        if name.is_empty() || name.len() > MAX_NAME || self.channels.len() >= MAX_CHANNELS {
            return Err(Code::InvalidRequest.into());
        }
        let service = self.rsd.services.get(name).ok_or(Code::ServiceNotFound)?;
        let id = self.next_channel;
        let next = id.checked_add(1).ok_or(Code::ChannelError)?;
        let socket = self
            .adapter
            .connect(service.port)
            .await
            .map_err(|error| io_code(&error, Code::ChannelError))?;
        let channel = match mode {
            Mode::Raw => Channel::Raw(Box::new(socket)),
            Mode::Xpc => {
                let (socket, budget) = BoundedStream::new(socket);
                let mut client = RemoteXpcClient::new(socket)
                    .await
                    .map_err(|error| bounded_device_code(error, &budget, Code::ChannelError))?;
                client
                    .do_handshake()
                    .await
                    .map_err(|error| bounded_device_code(error, &budget, Code::ChannelError))?;
                Channel::Xpc { client, budget }
            }
        };
        self.next_channel = next;
        self.channels.insert(id, channel);
        Ok(json!(id))
    }

    fn raw(&mut self, id: u32) -> Result<&mut Box<dyn ReadWrite>, Failure> {
        match self.channels.get_mut(&id) {
            Some(Channel::Raw(socket)) => Ok(socket),
            _ => Err(Code::InvalidRequest.into()),
        }
    }

    fn xpc(
        &mut self,
        id: u32,
    ) -> Result<(&mut RemoteXpcClient<BoundedStream>, &ReadBudget), Failure> {
        match self.channels.get_mut(&id) {
            Some(Channel::Xpc { client, budget }) => Ok((client, budget)),
            _ => Err(Code::InvalidRequest.into()),
        }
    }
}

fn tunnel_mss(mtu: usize) -> Option<usize> {
    (mtu >= MIN_TUNNEL_MTU).then(|| mtu.min(MAX_TUNNEL_MTU) - IPV6_TCP_HEADER)
}

async fn write_raw(socket: &mut (impl AsyncWrite + Unpin), bytes: &[u8]) -> io::Result<()> {
    socket.write_all(bytes).await?;
    // jktcp는 큐에 넣은 쓰기의 결과를 flush에서 돌려준다.
    socket.flush().await
}

impl From<Code> for Failure {
    fn from(code: Code) -> Self {
        Self::new(code)
    }
}

fn bounded_device_code(error: IdeviceError, budget: &ReadBudget, fallback: Code) -> Code {
    if budget.exhausted() {
        Code::MessageTooLarge
    } else {
        device_code(error, fallback)
    }
}

fn device_code(error: IdeviceError, fallback: Code) -> Code {
    match error {
        IdeviceError::DeviceNotFound | IdeviceError::Usbmuxd(UsbmuxdError::BadDevice) => {
            Code::UsbDisconnected
        }
        IdeviceError::Socket(error) => io_code(&error, fallback),
        IdeviceError::Timeout => Code::Timeout,
        IdeviceError::InvalidHostID => Code::TrustRequired,
        IdeviceError::DeviceLocked => Code::DeviceLocked,
        IdeviceError::DeveloperModeNotEnabled | IdeviceError::ImageNotMounted => {
            Code::DeveloperServicesUnavailable
        }
        _ => fallback,
    }
}

fn io_code(error: &io::Error, fallback: Code) -> Code {
    if error.kind() == io::ErrorKind::TimedOut {
        return Code::Timeout;
    }
    fallback
}

async fn watch_usb(
    addr: UsbmuxdAddr,
    ready: oneshot::Sender<Result<(), Code>>,
    selected: oneshot::Receiver<u64>,
    report: oneshot::Sender<Code>,
) {
    let Ok(mut listener) = addr.connect(1).await else {
        let _ = ready.send(Err(Code::UsbUnavailable));
        return;
    };
    let Ok(events) = listener.listen().await else {
        let _ = ready.send(Err(Code::UsbUnavailable));
        return;
    };
    if ready.send(Ok(())).is_ok()
        && let Ok(device_id) = selected.await
    {
        let _ = report.send(wait_for_detach(events, device_id).await);
    }
}

async fn wait_for_detach(
    mut events: impl futures::Stream<Item = Result<UsbmuxdListenEvent, IdeviceError>> + Unpin,
    device_id: u64,
) -> Code {
    while let Some(Ok(event)) = events.next().await {
        if matches!(event, UsbmuxdListenEvent::Disconnected(id) if id == device_id) {
            return Code::UsbDisconnected;
        }
    }
    Code::UsbUnavailable
}

fn normalize_udid(udid: &str) -> Option<String> {
    let bytes = udid.as_bytes();
    let valid = match bytes.len() {
        25 => {
            bytes[8] == b'-'
                && bytes[..8]
                    .iter()
                    .chain(&bytes[9..])
                    .all(u8::is_ascii_hexdigit)
        }
        24 | 40 => bytes.iter().all(u8::is_ascii_hexdigit),
        _ => false,
    };
    valid.then(|| udid.replace('-', "").to_ascii_lowercase())
}

pub(crate) fn decode(data: &str) -> Result<Vec<u8>, Failure> {
    if data.is_empty() || data.len() > MAX_BYTES.div_ceil(3) * 4 {
        return Err(Code::InvalidRequest.into());
    }
    let bytes = STANDARD.decode(data).map_err(|_| Code::InvalidRequest)?;
    if bytes.len() > MAX_BYTES {
        return Err(Code::InvalidRequest.into());
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests;
