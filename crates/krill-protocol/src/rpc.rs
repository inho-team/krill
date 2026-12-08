// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/rpc.rs, Apache-2.0.
//! JSON-RPC 2.0 request and response envelopes for channel zero.

use serde::ser::SerializeStruct;
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

/// A call with a numeric identifier.
#[derive(Debug, PartialEq)]
pub struct Request {
    /// Identifier echoed in the response.
    pub id: u64,
    /// Name of the method to invoke.
    pub method: String,
    /// Method arguments. A null value represents omitted arguments.
    pub params: Value,
}

/// The result of a call, correlated by its identifier.
#[derive(Debug, PartialEq)]
pub struct Response {
    /// Identifier from the request.
    pub id: u64,
    /// Method output or a structured error.
    pub result: Result<Value, RpcError>,
}

/// A structured error returned by a method or the RPC layer.
#[derive(Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RpcError {
    /// Numeric RPC error code.
    pub code: i32,
    /// Error identifier or diagnostic message.
    pub message: String,
    /// Optional structured details, absent in older responses.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

impl RpcError {
    /// Creates an error with a one-line recovery hint in its data.
    #[must_use]
    pub fn with_next(code: i32, message: &str, next: &str) -> Self {
        Self {
            code,
            message: message.into(),
            data: Some(serde_json::json!({ "next": next })),
        }
    }
}

#[derive(Deserialize, Serialize)]
enum Version {
    #[serde(rename = "2.0")]
    V2,
}

#[derive(Deserialize)]
struct RequestEnvelope {
    #[serde(rename = "jsonrpc")]
    _version: Version,
    id: u64,
    method: String,
    #[serde(default)]
    params: Value,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum ResponseEnvelope {
    Success {
        #[serde(rename = "jsonrpc")]
        _version: Version,
        id: u64,
        result: Value,
    },
    Failure {
        #[serde(rename = "jsonrpc")]
        _version: Version,
        id: u64,
        error: RpcError,
    },
}

impl Serialize for Request {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let has_params = !self.params.is_null();
        let mut envelope = serializer.serialize_struct("Request", 3 + usize::from(has_params))?;
        envelope.serialize_field("jsonrpc", &Version::V2)?;
        envelope.serialize_field("id", &self.id)?;
        envelope.serialize_field("method", &self.method)?;
        if has_params {
            envelope.serialize_field("params", &self.params)?;
        }
        envelope.end()
    }
}

impl<'de> Deserialize<'de> for Request {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let RequestEnvelope {
            id, method, params, ..
        } = RequestEnvelope::deserialize(deserializer)?;
        Ok(Self { id, method, params })
    }
}

impl Serialize for Response {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut envelope = serializer.serialize_struct("Response", 3)?;
        envelope.serialize_field("jsonrpc", &Version::V2)?;
        envelope.serialize_field("id", &self.id)?;
        match &self.result {
            Ok(value) => envelope.serialize_field("result", value)?,
            Err(error) => envelope.serialize_field("error", error)?,
        }
        envelope.end()
    }
}

impl<'de> Deserialize<'de> for Response {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        match ResponseEnvelope::deserialize(deserializer)? {
            ResponseEnvelope::Success { id, result, .. } => Ok(Self {
                id,
                result: Ok(result),
            }),
            ResponseEnvelope::Failure { id, error, .. } => Ok(Self {
                id,
                result: Err(error),
            }),
        }
    }
}
