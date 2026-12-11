use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::time::Duration;
use std::{fs, io};

use rustix::process::{Pid, test_kill_process};

use super::{CommandResult, CommandSpec, OUTPUT_TAIL, run};

struct Workdir(PathBuf);

impl Workdir {
    fn new(name: &str) -> io::Result<Self> {
        let path = std::env::temp_dir().join(format!("krill-verify-{name}-{}", std::process::id()));
        fs::create_dir(&path)?;
        Ok(Self(path))
    }

    fn run(
        &self,
        command: &str,
        env: &[(String, String)],
        timeout: Duration,
    ) -> io::Result<CommandResult> {
        run(&CommandSpec {
            command,
            cwd: &self.0,
            env,
            timeout,
        })
    }
}

impl Drop for Workdir {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

#[test]
fn env_excludes_krill_terminal_id() {
    let workdir = Workdir::new("env").unwrap();
    let env = [
        ("KRILL_TERMINAL_ID".into(), "7".into()),
        ("FOO".into(), "bar".into()),
    ];
    let result = workdir
        .run("/usr/bin/env", &env, Duration::from_secs(3))
        .unwrap();
    assert_eq!(result.exit_code, Some(0));
    assert!(result.tail.contains("FOO=bar"));
    assert!(!result.tail.contains("KRILL_TERMINAL_ID"));
}

#[test]
fn check_inherits_missing_base_env_and_preserves_recorded_values() {
    let workdir = Workdir::new("base-env").unwrap();
    let env = [("USER".into(), "worker-user".into())];
    let result = workdir
        .run("/usr/bin/env", &env, Duration::from_secs(3))
        .unwrap();
    assert_eq!(result.exit_code, Some(0));
    assert!(result.tail.lines().any(|line| line == "USER=worker-user"));
    for name in ["HOME", "LOGNAME", "SHELL", "PATH", "TMPDIR"] {
        if let Ok(value) = std::env::var(name) {
            let expected = format!("{name}={value}");
            assert!(
                result.tail.lines().any(|line| line == expected),
                "missing {name}"
            );
        }
    }
}

#[test]
fn uses_given_path() {
    let workdir = Workdir::new("path").unwrap();
    let command = workdir.0.join("verify-from-path");
    fs::write(&command, "#!/bin/sh\nprintf 'from worker PATH'\n").unwrap();
    fs::set_permissions(&command, fs::Permissions::from_mode(0o700)).unwrap();
    let env = [("PATH".into(), workdir.0.to_str().unwrap().into())];
    let result = workdir
        .run("verify-from-path", &env, Duration::from_secs(3))
        .unwrap();
    assert_eq!(result.tail, "from worker PATH");
}

#[test]
fn output_is_capped_to_tail() {
    let workdir = Workdir::new("tail").unwrap();
    let result = workdir
        .run(
            "printf 'first line\\n'; /bin/dd if=/dev/zero bs=1000 count=200 2>/dev/null; \
         printf 'last stdout\\n'; printf 'last stderr\\n' >&2; printf 'last line\\n'",
            &[],
            Duration::from_secs(3),
        )
        .unwrap();
    assert_eq!(result.tail.len(), OUTPUT_TAIL);
    assert!(!result.tail.contains("first line"));
    assert!(
        result
            .tail
            .ends_with("last stdout\nlast stderr\nlast line\n")
    );
}

#[test]
fn timeout_kills_the_process_group() {
    let workdir = Workdir::new("timeout").unwrap();
    let result = workdir
        .run(
            "trap 'wait \"$child\"; exit' TERM; /bin/sleep 100 & child=$!; \
         printf '%s' \"$child\" > child.pid; /bin/sleep 100",
            &[],
            Duration::from_secs(1),
        )
        .unwrap();
    assert!(result.timed_out);
    assert!(result.duration < Duration::from_secs(3));
    let child = fs::read_to_string(workdir.0.join("child.pid")).unwrap();
    let child = Pid::from_raw(child.parse().unwrap()).unwrap();
    assert_eq!(test_kill_process(child), Err(rustix::io::Errno::SRCH));
}

#[test]
fn nonzero_exit_is_reported() {
    let workdir = Workdir::new("exit-code").unwrap();
    let result = workdir.run("exit 23", &[], Duration::from_secs(3)).unwrap();
    assert_eq!(result.exit_code, Some(23));
    assert!(!result.timed_out);
}
