use std::io::{self, BufRead, Write};

use serde::{Deserialize, Serialize};

use crate::xpc::Stream;

pub const VERSION: u32 = 1;
pub const MAX_FRAME: usize = 12 * 1024 * 1024;
pub const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
pub struct Request {
    pub version: u32,
    pub id: u32,
    #[serde(flatten)]
    pub operation: Operation,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Operation {
    Hello,
    Connect {
        udid: String,
    },
    Services,
    Open {
        service: String,
        mode: Mode,
    },
    Read {
        channel: u32,
        length: usize,
    },
    Write {
        channel: u32,
        data: String,
    },
    ReceiveXpc {
        channel: u32,
        stream: Stream,
    },
    SendXpc {
        channel: u32,
        message: serde_json::Value,
        reply: bool,
    },
    Close {
        channel: u32,
    },
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Raw,
    Xpc,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    VersionMismatch,
    InvalidRequest,
    UsbUnavailable,
    UsbNotFound,
    UsbDisconnected,
    TrustRequired,
    DeviceLocked,
    DeveloperServicesUnavailable,
    ConnectionFailed,
    ServiceNotFound,
    ChannelError,
    TunnelWriteFailed,
    Timeout,
    MessageTooLarge,
}

#[derive(Debug, Serialize)]
pub struct Failure {
    pub code: Code,
    pub unknown: bool,
}

impl Failure {
    pub fn new(code: Code) -> Self {
        Self {
            code,
            unknown: false,
        }
    }

    pub fn unknown(code: Code) -> Self {
        Self {
            code,
            unknown: true,
        }
    }
}

// 줄바꿈을 기다리는 동안에도 한도 밖의 입력은 메모리에 담지 않는다.
pub fn read_request(reader: &mut impl BufRead) -> io::Result<Option<Request>> {
    let mut frame = Vec::new();
    loop {
        let chunk = reader.fill_buf()?;
        if chunk.is_empty() {
            return if frame.is_empty() {
                Ok(None)
            } else {
                Err(io::ErrorKind::UnexpectedEof.into())
            };
        }
        let newline = chunk.iter().position(|byte| *byte == b'\n');
        let length = newline.unwrap_or(chunk.len());
        if frame.len() + length > MAX_FRAME {
            return Err(io::ErrorKind::InvalidData.into());
        }
        frame.extend_from_slice(&chunk[..length]);
        reader.consume(length + usize::from(newline.is_some()));
        if newline.is_some() {
            return serde_json::from_slice(&frame)
                .map(Some)
                .map_err(|_| io::ErrorKind::InvalidData.into());
        }
    }
}

pub fn write_reply(
    writer: &mut impl Write,
    id: u32,
    result: Result<serde_json::Value, Failure>,
) -> io::Result<()> {
    let reply = match result {
        Ok(value) => serde_json::json!({ "version": VERSION, "id": id, "result": value }),
        Err(error) => serde_json::json!({ "version": VERSION, "id": id, "error": error }),
    };
    let frame = serde_json::to_vec(&reply).map_err(|_| io::ErrorKind::InvalidData)?;
    if frame.len() > MAX_FRAME {
        return write_reply(writer, id, Err(Failure::unknown(Code::MessageTooLarge)));
    }
    writer.write_all(&frame)?;
    writer.write_all(b"\n")?;
    writer.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_versioned_frames_and_eof() {
        let mut input = &b"{\"version\":1,\"id\":1,\"op\":\"hello\"}\n"[..];
        let request = read_request(&mut input).unwrap().unwrap();
        assert_eq!(request.version, VERSION);
        assert!(matches!(request.operation, Operation::Hello));
        assert!(read_request(&mut input).unwrap().is_none());
    }

    #[test]
    fn rejects_oversized_frames_and_unterminated_requests() {
        let bytes = vec![b'x'; MAX_FRAME + 1];
        assert!(read_request(&mut bytes.as_slice()).is_err());
        assert!(read_request(&mut &b"{}"[..]).is_err());
    }
}
