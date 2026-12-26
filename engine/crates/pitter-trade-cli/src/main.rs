//! The `pitter-trade` executable. Takes commands and passes them to other crates.

use std::process::ExitCode;

use pitter_trade_core::{Result, TradeError};

const USAGE: &str = "usage: pitter-trade <command>\n\ncommands:\n  version   show the engine version";

fn run(args: &[String]) -> Result<String> {
    match args.first().map(String::as_str) {
        Some("version" | "--version" | "-V") => Ok(format!("pitter-trade {}", env!("CARGO_PKG_VERSION"))),
        Some("help" | "--help" | "-h") => Ok(USAGE.to_string()),
        Some(other) => Err(TradeError::Usage(format!("unknown command: {other}\n\n{USAGE}"))),
        None => Err(TradeError::Usage(USAGE.to_string())),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(out) => {
            println!("{out}");
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            ExitCode::from(2)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn shows_the_version() {
        assert_eq!(run(&args(&["version"])).unwrap(), "pitter-trade 0.0.0");
    }

    #[test]
    fn rejects_an_unknown_command_with_the_name_it_got() {
        let e = run(&args(&["nope"])).unwrap_err();
        assert!(e.to_string().starts_with("unknown command: nope"));
    }
}
