//! 실행 파일 `pitter-trade`. 명령을 받아 다른 crate로 넘긴다.

use std::process::ExitCode;

use pitter_trade_core::{Result, TradeError};

const USAGE: &str = "usage: pitter-trade <command>\n\ncommands:\n  version   엔진 버전을 보인다";

fn run(args: &[String]) -> Result<String> {
    match args.first().map(String::as_str) {
        Some("version" | "--version" | "-V") => Ok(format!("pitter-trade {}", env!("CARGO_PKG_VERSION"))),
        Some("help" | "--help" | "-h") => Ok(USAGE.to_string()),
        Some(other) => Err(TradeError::Usage(format!("모르는 명령: {other}\n\n{USAGE}"))),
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
    fn 버전을_보인다() {
        assert_eq!(run(&args(&["version"])).unwrap(), "pitter-trade 0.0.0");
    }

    #[test]
    fn 모르는_명령은_받은_이름을_담아_거절한다() {
        let e = run(&args(&["nope"])).unwrap_err();
        assert!(e.to_string().starts_with("모르는 명령: nope"));
    }
}
