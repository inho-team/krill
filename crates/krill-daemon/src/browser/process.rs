use std::io;
use std::process::Command;
use std::time::Duration;

#[derive(Debug)]
pub(super) struct Output {
    pub(super) stdout: Vec<u8>,
    pub(super) stderr: Vec<u8>,
    pub(super) success: bool,
}

#[cfg(unix)]
mod unix;

#[cfg(unix)]
pub(super) fn run(command: &mut Command, input: &[u8], timeout: Duration) -> io::Result<Output> {
    unix::run(command, input, timeout)
}

#[cfg(not(unix))]
pub(super) fn run(_: &mut Command, _: &[u8], _: Duration) -> io::Result<Output> {
    Err(io::ErrorKind::Unsupported.into())
}

#[cfg(all(unix, test))]
mod tests {
    use std::fs;
    use std::io;
    use std::process::Command;
    use std::thread;
    use std::time::{Duration, Instant};

    #[test]
    fn timeout_releases_reader_inherited_by_descendant() {
        let marker =
            std::env::temp_dir().join(format!("krill-browser-pipe-{}", std::process::id()));
        let mut command = Command::new("/bin/sh");
        let _command = command.env("RESULT_FILE", &marker).args([
            "-c",
            r#"(trap '' PIPE; sleep 0.25
                if /bin/dd if=/dev/zero bs=1024 count=200 2>/dev/null; then result=open; else result=closed; fi
                printf '%s' "$result" > "$RESULT_FILE") &"#,
        ]);
        let result = super::run(&mut command, &[], Duration::from_millis(75));
        assert_eq!(result.unwrap_err().kind(), io::ErrorKind::TimedOut);
        let deadline = Instant::now() + Duration::from_secs(3);
        let outcome = loop {
            if let Ok(text) = fs::read_to_string(&marker)
                && !text.is_empty()
            {
                break text;
            }
            assert!(
                Instant::now() < deadline,
                "descendant did not report pipe state"
            );
            thread::sleep(Duration::from_millis(10));
        };
        fs::remove_file(marker).unwrap();
        assert_eq!(outcome, "closed");
    }
}
