// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/platform/systemd.rs, Apache-2.0.
//! systemd user unit configuration.

use std::io::{self, Write};
use std::path::Path;
use std::process::Command;

use super::{Action, command, install_file, uid, uninstall_file};

const UNIT: &str = "krill.service";

/// Renders the fixed systemd user unit for an executable.
pub fn unit(exe: &Path) -> String {
    let exe = exe
        .to_string_lossy()
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('%', "%%")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
        .replace('\t', "\\t");
    format!(
        r#"[Unit]
Description=Krill daemon

[Service]
ExecStart=":{exe}" serve
Restart=on-failure
KillMode=process
Environment=KRILL_MANAGED=1

[Install]
WantedBy=default.target
"#
    )
}

pub(crate) fn run(action: Action, exe: &Path, home: &Path, dry_run: bool) -> io::Result<()> {
    let path = home.join(format!(".config/systemd/user/{UNIT}"));
    match action {
        Action::Install => {
            install_file(&path, &unit(exe), dry_run)?;
            systemctl(&["daemon-reload"], dry_run)?;
            systemctl(&["enable", "--now", UNIT], dry_run)?;
            advise_linger(dry_run)
        }
        Action::Uninstall => {
            if dry_run || path.try_exists()? {
                systemctl(&["disable", "--now", UNIT], dry_run)?;
                uninstall_file(&path, dry_run)?;
            }
            systemctl(&["daemon-reload"], dry_run)
        }
        Action::Status => systemctl(&["status", UNIT, "--no-pager"], dry_run),
    }
}

fn systemctl(args: &[&str], dry_run: bool) -> io::Result<()> {
    command(Command::new("systemctl").arg("--user").args(args), dry_run)
}

fn advise_linger(dry_run: bool) -> io::Result<()> {
    let uid = uid()?.to_string();
    let mut query = Command::new("loginctl");
    let _configured = query.args(["show-user", &uid, "--property=Name", "--property=Linger"]);
    if dry_run {
        return command(&mut query, true);
    }
    if let Ok(output) = query.output()
        && output.status.success()
    {
        let properties = String::from_utf8_lossy(&output.stdout);
        if properties.lines().any(|line| line == "Linger=no") {
            let user = properties
                .lines()
                .find_map(|line| line.strip_prefix("Name="))
                .unwrap_or(&uid);
            writeln!(
                io::stderr().lock(),
                "로그아웃 후에도 서비스를 유지하려면 loginctl enable-linger {user}를 실행하세요."
            )?;
        }
    }
    Ok(())
}
