//! Executable entry point for the terminal holder.

use std::env;
use std::error::Error;
use std::io::{self, Write};
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use krill_core::holder::{self, HolderConfig};
use krill_core::platform::Listener;

fn main() -> ExitCode {
    if let Err(error) = hold() {
        drop(writeln!(io::stderr().lock(), "krill-daemon: {error}"));
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

fn hold() -> Result<(), Box<dyn Error>> {
    let mut args = env::args_os().skip(1);
    let socket = match (args.next(), args.next(), args.next(), args.next()) {
        (Some(command), Some(flag), Some(path), None)
            if command == "hold" && flag == "--socket" =>
        {
            PathBuf::from(path)
        }
        _ => return Err("usage: krill-daemon hold --socket <path>".into()),
    };
    let listener = Listener::bind(&socket)?;
    let _exit = holder::run(
        listener,
        HolderConfig {
            build_id: env::var("KRILL_HOLDER_BUILD_ID")
                .unwrap_or_else(|_| env!("CARGO_PKG_VERSION").into()),
            socket_path: socket,
            grace: Duration::from_secs(5),
            restart_core: None,
        },
    )?;
    Ok(())
}
