use clap::ValueEnum;
use krill_client::Client;
use krill_protocol::api::Empty;
use krill_protocol::power::{self, PowerMode, PowerStatus, SetModeParams};

use super::{Error, call, options};
use crate::output;

#[derive(Clone, Copy, ValueEnum)]
pub(super) enum Mode {
    #[value(help = "데몬이 도는 동안 항상 잠들지 않게 합니다.")]
    On,
    #[value(help = "작업 중인 에이전트가 있을 때만 잠들지 않게 합니다.")]
    Agent,
    #[value(help = "절전을 막지 않습니다.")]
    Off,
}

impl From<Mode> for PowerMode {
    fn from(mode: Mode) -> Self {
        match mode {
            Mode::On => Self::On,
            Mode::Agent => Self::Agent,
            Mode::Off => Self::Off,
        }
    }
}

pub(super) fn execute(mode: Option<Mode>, json: bool) -> Result<(), Error> {
    let client = Client::connect(&options()?)?;
    let status: PowerStatus = match mode {
        Some(mode) => call(
            &client,
            power::SET_MODE,
            &SetModeParams { mode: mode.into() },
        )?,
        None => call(&client, power::STATUS, &Empty {})?,
    };
    if json {
        return output::ok(&status, true);
    }
    show(&status)
}

fn show(status: &PowerStatus) -> Result<(), Error> {
    if !status.supported {
        return output::line(format_args!(
            "모드 {} · 이 OS에서는 절전 방지를 지원하지 않습니다",
            output::power_mode(status.mode)
        ));
    }
    let state = if status.active {
        "잠들지 않게 하는 중"
    } else {
        "절전 허용"
    };
    output::line(format_args!(
        "모드 {} · {state} · 작업 중인 에이전트 {}개",
        output::power_mode(status.mode),
        status.working
    ))?;
    if let Some(error) = &status.error {
        output::line(format_args!("절전 방지를 시작하지 못했습니다: {error}"))?;
    }
    Ok(())
}
