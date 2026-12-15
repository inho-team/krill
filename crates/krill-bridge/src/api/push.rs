//! Push gateway registration and foreground-screen reporting exported to Flutter.

use anyhow::Result;
use krill_protocol::push::{
    PUSH_INFO, PUSH_REGISTER, PUSH_UNREGISTER, PUSH_VIEW, PushRegisterParams, PushScreen,
    PushViewParams,
};
use serde::Deserialize;
use serde_json::json;

use crate::api::rpc::{typed_call, typed_call_unit};
use crate::api::session::Session;

/// What the app needs to register a push handle.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct PushInfoView {
    /// The configured push gateway URL, if set.
    #[serde(default)]
    pub gateway: Option<String>,
    /// The unpadded base64url Ed25519 public key, absent from daemons without push.
    #[serde(default)]
    pub signing_key: Option<String>,
}

/// The screen visible while the app is in the foreground.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PushScreenView {
    /// A terminal or its associated agent chat.
    Terminal {
        /// Terminal identifier.
        id: u32,
    },
    /// A specific Inbox item.
    Inbox {
        /// Inbox item identifier.
        id: i64,
    },
    /// A specific orchestration decision.
    Decision {
        /// Decision identifier.
        id: i64,
    },
}

impl From<PushScreenView> for PushScreen {
    fn from(screen: PushScreenView) -> Self {
        match screen {
            PushScreenView::Terminal { id } => Self::Terminal(id),
            PushScreenView::Inbox { id } => Self::Inbox(id),
            PushScreenView::Decision { id } => Self::Decision(id),
        }
    }
}

impl Session {
    /// Reads the gateway URL and signing key used to register a push handle.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn push_info(&self) -> Result<PushInfoView> {
        typed_call(self, PUSH_INFO, &json!({})).await
    }

    /// Associates a gateway handle with this device.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the handle.
    pub async fn push_register(&self, handle: String) -> Result<()> {
        typed_call_unit(self, PUSH_REGISTER, &PushRegisterParams { handle }).await
    }

    /// Clears this device's gateway handle.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn push_unregister(&self) -> Result<()> {
        typed_call_unit(self, PUSH_UNREGISTER, &json!({})).await
    }

    /// Reports the foreground screen, or none when backgrounded.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn push_view(&self, screen: Option<PushScreenView>) -> Result<()> {
        let params = PushViewParams {
            screen: screen.map(PushScreen::from),
        };
        typed_call_unit(self, PUSH_VIEW, &params).await
    }
}

#[cfg(all(test, unix))]
mod tests {
    use serde_json::{Value, json};

    use crate::api::rpc::tests::run_script;

    #[test]
    fn push_registration_requests_accept_empty_results() {
        let (results, sent) = run_script(vec![Ok(json!({})), Ok(Value::Null)], async |session| {
            [
                session.push_register("gateway-handle".into()).await,
                session.push_unregister().await,
            ]
        })
        .unwrap();
        assert!(results.iter().all(Result::is_ok));
        assert_eq!(
            sent,
            [
                ("push.register".into(), json!({"handle": "gateway-handle"})),
                ("push.unregister".into(), json!({})),
            ]
        );
    }
}
