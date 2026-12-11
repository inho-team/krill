//! Executable entry points for the daemon and terminal holder.

use std::env;
use std::error::Error;
use std::ffi::OsString;
use std::io::{self, Write};
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use krill_core::holder::{self, HolderConfig};
use krill_core::platform::Listener;
use krill_core::terminal_archive::Archive;
use krill_protocol::paths::SessionPaths;

fn main() -> ExitCode {
    if let Err(error) = run() {
        let mut stderr = io::stderr().lock();
        if error.is::<krill_protocol::socket::SocketPathTooLong>() {
            let code = krill_protocol::errors::SOCKET_PATH_TOO_LONG;
            drop(writeln!(stderr, "krill-daemon: {code}: {error}"));
        } else {
            drop(writeln!(stderr, "krill-daemon: {error}"));
        }
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

fn run() -> Result<(), Box<dyn Error>> {
    let mut args = env::args_os().skip(1);
    match args.next().as_deref().and_then(|arg| arg.to_str()) {
        Some("serve") => serve(args),
        Some("hold") => hold(args),
        Some("service") => Ok(krill_daemon::service::run(args)?),
        Some("measure") => krill_daemon::memory::measure(args),
        _ => Err(
            "usage: krill-daemon serve | hold --socket <path> | service install|uninstall|status"
                .into(),
        ),
    }
}

fn serve(mut args: impl Iterator<Item = OsString>) -> Result<(), Box<dyn Error>> {
    let build_id = match (args.next(), args.next(), args.next()) {
        (None, None, None) => None,
        (Some(flag), Some(id), None) if flag == "--build-id" => {
            Some(id.into_string().map_err(|_| "build ID must be UTF-8")?)
        }
        _ => return Err("usage: krill-daemon serve".into()),
    };
    krill_daemon::server::serve(build_id)
}

fn hold(mut args: impl Iterator<Item = OsString>) -> Result<(), Box<dyn Error>> {
    let socket = match (args.next(), args.next(), args.next()) {
        (Some(flag), Some(path), None) if flag == "--socket" => PathBuf::from(path),
        _ => return Err("usage: krill-daemon hold --socket <path>".into()),
    };
    krill_protocol::socket::validate_path(&socket)?;
    let archive = Archive::new(&SessionPaths::resolve()?);
    let listener = Listener::bind(&socket)?;
    let _exit = holder::run(
        listener,
        HolderConfig {
            build_id: env::var("KRILL_HOLDER_BUILD_ID")
                .unwrap_or_else(|_| env!("CARGO_PKG_VERSION").into()),
            socket_path: socket,
            grace: Duration::from_secs(5),
            // Based on herdr-core v0.1.23 (d214843) crates/herdr-core/src/restart.rs, Apache-2.0.
            // Service managers own core restart. Unmanaged automatic restart is inactive as well.
            restart_core: None,
            archive: Some(archive),
        },
    )?;
    Ok(())
}
