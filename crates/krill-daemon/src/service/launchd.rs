// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/platform/macos_launchd.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/platform/macos_session.rs, Apache-2.0.
//! `LaunchAgent` configuration for the user's Aqua session.

use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::process::Command;

use super::{Action, command, install_file, quiet_success, uid, uninstall_file};

const LABEL: &str = "dev.krill.daemon";

/// Renders the fixed `LaunchAgent` for an executable and a user's home directory.
pub fn plist(exe: &Path, home: &Path) -> String {
    let exe = xml(exe);
    let log = xml(&log_dir(home).join("daemon.log"));
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>{LABEL}</string>
    <key>ProgramArguments</key><array><string>{exe}</string><string>serve</string></array>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
    <key>LimitLoadToSessionType</key><string>Aqua</string>
    <key>ProcessType</key><string>Interactive</string>
    <key>AbandonProcessGroup</key><true/>
    <key>EnvironmentVariables</key><dict><key>KRILL_MANAGED</key><string>1</string></dict>
    <key>StandardOutPath</key><string>{log}</string>
    <key>StandardErrorPath</key><string>{log}</string>
</dict>
</plist>
"#
    )
}

fn log_dir(home: &Path) -> std::path::PathBuf {
    home.join(".krill/logs")
}

fn xml(path: &Path) -> String {
    path.to_string_lossy()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub(crate) fn run(action: Action, exe: &Path, home: &Path, dry_run: bool) -> io::Result<()> {
    let path = home.join(format!("Library/LaunchAgents/{LABEL}.plist"));
    let domain = format!("gui/{}", uid()?);
    let target = format!("{domain}/{LABEL}");
    let mut query = Command::new("launchctl");
    let _configured = query.args(["print", &target]);
    if action == Action::Status {
        return status(&mut query, dry_run);
    }
    let loaded = !dry_run && quiet_success(&mut query)?;
    let mut bootout = Command::new("launchctl");
    let _configured = bootout.args(["bootout", &target]);
    match action {
        Action::Install => {
            let contents = plist(exe, home);
            if loaded && fs::read_to_string(&path).is_ok_and(|old| old == contents) {
                return Ok(());
            }
            if loaded {
                command(&mut bootout, false)?;
            }
            if !dry_run {
                fs::create_dir_all(log_dir(home))?;
            }
            install_file(&path, &contents, dry_run)?;
            command(
                Command::new("launchctl")
                    .args(["bootstrap", &domain])
                    .arg(path),
                dry_run,
            )
        }
        Action::Uninstall => {
            if loaded || dry_run {
                command(&mut bootout, dry_run)?;
            }
            uninstall_file(&path, dry_run)
        }
        Action::Status => Ok(()),
    }
}

fn status(query: &mut Command, dry_run: bool) -> io::Result<()> {
    if dry_run {
        return command(query, true);
    }
    let output = query.output()?;
    if !output.status.success() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            "LaunchAgent is not registered in the Aqua session",
        ));
    }
    let details = String::from_utf8_lossy(&output.stdout);
    let state = details
        .lines()
        .find_map(|line| line.trim().strip_prefix("state = "));
    writeln!(
        io::stdout().lock(),
        "{LABEL}: {}",
        state.unwrap_or("registered")
    )
}
