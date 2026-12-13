//! The error banner's rule: the last user operation decides what it shows.

/// Message of the last user operation, and the number of the newest one.
///
/// Every layout operation takes a number when it starts. Its result, failure or warning, shows
/// only while no newer operation has started, and a success clears what an older one left.
/// Background work such as attaching a terminal is not a user operation and never changes the
/// banner, so a warning stays until the user does something else.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Banner {
    message: Option<String>,
    last_op: u64,
}

impl Banner {
    /// Numbers a new operation; results of older operations no longer reach the banner.
    pub fn begin(&mut self) -> u64 {
        self.last_op += 1;
        self.last_op
    }

    /// Shows the result of operation `op`, `None` for a clean success, unless a newer one began.
    ///
    /// Returns whether the banner changed.
    pub fn finish(&mut self, op: u64, message: Option<String>) -> bool {
        if op != self.last_op || self.message == message {
            return false;
        }
        self.message = message;
        true
    }

    /// Shows the result of an operation that ended at once, without a daemon round trip.
    ///
    /// Returns whether the banner changed.
    pub fn now(&mut self, message: Option<String>) -> bool {
        let op = self.begin();
        self.finish(op, message)
    }

    /// Clears the banner after a user action that succeeds without being an operation.
    ///
    /// A selection is such an action. It does not take a number, so an operation still running
    /// can report its failure afterwards.
    pub fn dismiss(&mut self) -> bool {
        self.message.take().is_some()
    }

    /// The message to show, if any.
    #[must_use]
    pub fn message(&self) -> Option<&str> {
        self.message.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::Banner;

    const STILL_EXITING: &str = "터미널 1개가 아직 종료 중입니다";

    #[test]
    fn close_warning_stays_until_the_next_user_action() {
        let mut banner = Banner::default();
        let close = banner.begin();
        assert!(banner.finish(close, Some(STILL_EXITING.to_owned())));
        // Showing the neighbour tab attaches its terminals; none of that touches the banner.
        assert_eq!(banner.message(), Some(STILL_EXITING));
        let rename = banner.begin();
        assert!(banner.finish(rename, None));
        assert_eq!(banner.message(), None);
    }

    #[test]
    fn older_operation_cannot_replace_newer_result() {
        let mut banner = Banner::default();
        let drag = banner.begin();
        let rename = banner.begin();
        assert!(banner.finish(rename, Some("작업에 실패했습니다".to_owned())));
        assert!(!banner.finish(drag, None));
        assert_eq!(banner.message(), Some("작업에 실패했습니다"));
        assert!(!banner.finish(drag, Some("다른 실패".to_owned())));
        assert_eq!(banner.message(), Some("작업에 실패했습니다"));
    }

    #[test]
    fn dismiss_lets_a_running_operation_report_later() {
        let mut banner = Banner::default();
        assert!(banner.now(Some(
            "이 터미널은 어느 탭에도 놓여 있지 않습니다.".to_owned()
        )));
        let open = banner.begin();
        assert!(banner.dismiss());
        assert!(!banner.dismiss());
        assert!(banner.finish(open, Some("작업에 실패했습니다".to_owned())));
        assert_eq!(banner.message(), Some("작업에 실패했습니다"));
    }
}
