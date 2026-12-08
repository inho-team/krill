// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli.rs, Apache-2.0.
//! Executable entry point for the Krill command line.

use std::io::{self, Write};
use std::process::ExitCode;

use clap::Parser;
use clap::error::ErrorKind;

mod agents;
mod commands;
mod output;
mod platform;

fn main() -> ExitCode {
    match commands::Cli::try_parse() {
        Ok(cli) => match commands::execute(cli) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => report(&error),
        },
        Err(error)
            if matches!(
                error.kind(),
                ErrorKind::DisplayHelp | ErrorKind::DisplayVersion
            ) =>
        {
            let mut out = io::stdout().lock();
            match write!(out, "{error}").and_then(|()| out.flush()) {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => report(&error.into()),
            }
        }
        Err(_) => {
            drop(writeln!(
                io::stderr().lock(),
                "krill: 명령 또는 인자가 올바르지 않습니다. 구문은 krill --help에서 확인하세요."
            ));
            ExitCode::from(2)
        }
    }
}

fn report(error: &commands::Error) -> ExitCode {
    if error.code != 0 {
        drop(writeln!(io::stderr().lock(), "krill: {}", error.message));
    }
    ExitCode::from(error.code)
}
