//! Routes computer calls to the platform helper.

#[cfg(target_os = "macos")]
pub(crate) use crate::platform::Computer;

#[cfg(not(target_os = "macos"))]
pub(crate) use unsupported::Computer;

#[cfg(any(test, not(target_os = "macos")))]
mod unsupported {
    use std::path::Path;

    use krill_protocol::computer::{ComputerCall, ComputerResult};
    use krill_protocol::rpc::RpcError;

    pub(crate) struct Computer;

    impl Computer {
        pub(crate) fn new(_session: &Path) -> Self {
            Self
        }

        #[expect(
            clippy::unused_self,
            reason = "matches the stateful macOS implementation"
        )]
        pub(crate) fn call(&self, _call: &ComputerCall) -> Result<ComputerResult, RpcError> {
            Err(RpcError::with_next(
                -32003,
                krill_protocol::errors::COMPUTER_UNSUPPORTED,
                "macOS에서 실행 중인 Krill 데몬에 연결하세요.",
            ))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::unsupported::Computer;
    use krill_protocol::computer::ComputerCall;
    use krill_protocol::errors::COMPUTER_UNSUPPORTED;
    use std::path::Path;

    #[test]
    fn unsupported_platform_returns_computer_unsupported() {
        let error = Computer::new(Path::new("unused"))
            .call(&ComputerCall {
                method: "handshake".into(),
                params: serde_json::Map::new(),
            })
            .expect_err("macOS helper must be unavailable");
        assert_eq!(error.message, COMPUTER_UNSUPPORTED);
    }
}
