//! Phone terminal size policy, reclaim and raw input exported to Flutter.

use anyhow::Result;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use krill_protocol::api::{SEND, SendParams};
use krill_protocol::size::{
    POLICY, PolicyParams, RECLAIM, ReclaimParams, SET_POLICY, SetPolicyParams, SizePolicy,
};
use serde::Deserialize;

use crate::api::rpc::{typed_call, typed_call_unit};
use crate::api::session::Session;

/// What happens to a phone size after the phone leaves.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct SizePolicyView {
    /// Minutes until the desktop size returns, or none to keep the phone size.
    pub restore_after_minutes: Option<u32>,
}

impl From<SizePolicy> for SizePolicyView {
    fn from(policy: SizePolicy) -> Self {
        Self {
            restore_after_minutes: policy.restore_after_minutes,
        }
    }
}

impl From<SizePolicyView> for SizePolicy {
    fn from(policy: SizePolicyView) -> Self {
        Self {
            restore_after_minutes: policy.restore_after_minutes,
        }
    }
}

/// The `term.size.policy` field the screen reads; Dart never read `default`
/// or `terminal`, so their absence does not fail the read.
#[derive(Deserialize)]
struct EffectivePolicy {
    effective: SizePolicy,
}

impl Session {
    /// Sends raw input bytes to a terminal.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the input.
    pub async fn send_bytes(&self, id: u32, bytes: Vec<u8>) -> Result<()> {
        let params = SendParams {
            id,
            bytes_b64: STANDARD.encode(bytes),
        };
        typed_call_unit(self, SEND, &params).await
    }

    /// Returns a phone-sized terminal to its desktop size.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn term_size_reclaim(&self, id: u32) -> Result<()> {
        typed_call_unit(self, RECLAIM, &ReclaimParams { id }).await
    }

    /// Reads the policy that applies when the phone leaves a terminal.
    ///
    /// With no `id`, reads the computer default.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn term_size_policy(&self, id: Option<u32>) -> Result<SizePolicyView> {
        let result: EffectivePolicy = typed_call(self, POLICY, &PolicyParams { id }).await?;
        Ok(result.effective.into())
    }

    /// Sets a terminal's policy, or the computer default when `id` is none.
    ///
    /// A `policy` of none clears the terminal's own policy.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the policy.
    pub async fn term_size_set_policy(
        &self,
        id: Option<u32>,
        policy: Option<SizePolicyView>,
    ) -> Result<()> {
        let params = SetPolicyParams {
            id,
            policy: policy.map(SizePolicy::from),
        };
        typed_call_unit(self, SET_POLICY, &params).await
    }
}

#[cfg(all(test, unix))]
mod tests {
    use serde_json::json;

    use super::SizePolicyView;
    use crate::api::rpc::tests::run;

    #[test]
    fn policy_reads_only_the_effective_policy() {
        let view = run(Ok(json!({"effective": {}})), async |session| {
            session.term_size_policy(Some(3)).await.unwrap()
        })
        .unwrap();
        assert_eq!(
            view,
            SizePolicyView {
                restore_after_minutes: None
            }
        );
        let view = run(
            Ok(json!({"effective": {"restore_after_minutes": 5}})),
            async |session| session.term_size_policy(None).await.unwrap(),
        )
        .unwrap();
        assert_eq!(view.restore_after_minutes, Some(5));
    }
}
