// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli.rs, Apache-2.0.
//! Executable entry point for the Krill command line.

use std::io::{self, Write};
use std::process::ExitCode;

use clap::Parser;
use clap::error::ErrorKind;

mod commands;
mod output;
mod platform;

fn main() -> ExitCode {
    match commands::Cli::try_parse() {
        Ok(cli) => match commands::execute(cli) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                drop(writeln!(io::stderr().lock(), "krill: {}", error.message));
                ExitCode::from(error.code)
            }
        },
        Err(error)
            if matches!(
                error.kind(),
                ErrorKind::DisplayHelp | ErrorKind::DisplayVersion
            ) =>
        {
            match write!(io::stdout().lock(), "{error}") {
                Ok(()) => ExitCode::SUCCESS,
                Err(error) => {
                    drop(writeln!(
                        io::stderr().lock(),
                        "krill: 출력을 쓰지 못했습니다 ({error})"
                    ));
                    ExitCode::FAILURE
                }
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
