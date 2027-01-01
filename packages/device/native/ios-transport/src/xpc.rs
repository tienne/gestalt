use std::collections::BTreeMap;

use idevice::xpc::XPCObject;
use serde::Deserialize;

use crate::{
    protocol::{Code, Failure},
    usb::decode,
};

#[derive(Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "snake_case")]
enum Message {
    Null,
    Boolean(bool),
    Signed(String),
    Unsigned(String),
    Double(f64),
    String(String),
    Data(String),
    Uuid(String),
    Array(Vec<Message>),
    Dictionary(BTreeMap<String, Message>),
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stream {
    Root,
    Reply,
    Any,
}

pub fn parse_message(value: serde_json::Value) -> Result<XPCObject, Failure> {
    let message: Message = serde_json::from_value(value).map_err(|_| Code::InvalidRequest)?;
    XPCObject::try_from(message)
}

impl TryFrom<Message> for XPCObject {
    type Error = Failure;

    fn try_from(value: Message) -> Result<Self, Self::Error> {
        Ok(match value {
            Message::Null => Self::Null,
            Message::Boolean(value) => Self::Bool(value),
            Message::Signed(value) => Self::Int64(value.parse().map_err(|_| Code::InvalidRequest)?),
            Message::Unsigned(value) => {
                Self::UInt64(value.parse().map_err(|_| Code::InvalidRequest)?)
            }
            Message::Double(value) => Self::Double(value),
            Message::String(value) => Self::String(value),
            Message::Data(value) if value.is_empty() => Self::Data(Vec::new()),
            Message::Data(value) => Self::Data(decode(&value)?),
            Message::Uuid(value) => Self::Uuid(value.parse().map_err(|_| Code::InvalidRequest)?),
            Message::Array(items) => Self::Array(
                items
                    .into_iter()
                    .map(Self::try_from)
                    .collect::<Result<_, _>>()?,
            ),
            Message::Dictionary(items) => Self::Dictionary(
                items
                    .into_iter()
                    .map(|(key, value)| Ok((key, Self::try_from(value)?)))
                    .collect::<Result<_, Failure>>()?,
            ),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_unsigned_values_and_nested_null() {
        let result = parse_message(serde_json::json!({
            "type": "dictionary",
            "value": {
                "usage": { "type": "unsigned", "value": "4" },
                "metadata": { "type": "null" },
                "data": { "type": "data", "value": "QQ==" },
            }
        }))
        .unwrap();
        let fields = result.as_dictionary().unwrap();
        assert!(matches!(fields.get("usage"), Some(XPCObject::UInt64(4))));
        assert!(matches!(fields.get("metadata"), Some(XPCObject::Null)));
        assert!(matches!(fields.get("data"), Some(XPCObject::Data(bytes)) if bytes == b"A"));
        assert_eq!(
            parse_message(serde_json::json!({ "type": "double", "value": null }))
                .unwrap_err()
                .code,
            Code::InvalidRequest
        );
        assert!(XPCObject::try_from(Message::Unsigned("-1".into())).is_err());
    }
}
