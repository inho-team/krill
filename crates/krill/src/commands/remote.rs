use std::io::{self, IsTerminal};

use clap::Subcommand;
use krill_client::Client;
use krill_protocol::api::{
    self, Empty, RemoteDevicesResult, RemoteEnableParams, RemotePairOfferResult,
    RemoteRevokeParams, RemoteStatusResult,
};
use krill_protocol::push::{PUSH_GATEWAY_SET, PUSH_INFO, PushGatewaySetParams, PushInfoResult};
use qrcode::{QrCode, render::unicode::Dense1x2};
use serde::Serialize;

use super::{Error, call, options};
use crate::output;

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "원격 연결을 켭니다.")]
    Enable {
        #[arg(
            long,
            help = "수신 주소와 포트를 지정합니다. 기본 주소는 0.0.0.0:7731입니다."
        )]
        listen: Option<String>,
    },
    #[command(about = "원격 연결을 끄고 접속 중인 기기를 연결 해제합니다.")]
    Disable,
    #[command(about = "리스너 주소와 연결 상태를 표시합니다.")]
    Status,
    #[command(about = "일회용 페어링 QR과 URI를 발급합니다.")]
    Pair,
    #[command(about = "페어링한 기기와 접속 상태를 표시합니다.")]
    Devices,
    #[command(about = "기기의 페어링을 해제하고 연결을 끊습니다.")]
    Revoke { id: String },
    #[command(about = "Android 푸시 게이트웨이 주소를 설정하거나 지웁니다.")]
    PushGateway {
        #[arg(value_name = "URL", required_unless_present = "clear")]
        url: Option<String>,
        #[arg(long, conflicts_with = "url")]
        clear: bool,
    },
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    let client = Client::connect(&options()?)?;
    match action {
        Action::Enable { listen } => show_status(
            &call(&client, api::REMOTE_ENABLE, &RemoteEnableParams { listen })?,
            json,
        ),
        Action::Disable => {
            let result: Empty = call(&client, api::REMOTE_DISABLE, &Empty {})?;
            if json {
                return output::ok(&result, true);
            }
            output::line(format_args!("원격 연결을 껐습니다."))
        }
        Action::Status => status(&client, json),
        Action::Pair => show_offer(&call(&client, api::REMOTE_PAIR_OFFER, &Empty {})?, json),
        Action::Devices => show_devices(&call(&client, api::REMOTE_DEVICES, &Empty {})?, json),
        Action::Revoke { id } => {
            let params = RemoteRevokeParams { id };
            let result: Empty = call(&client, api::REMOTE_REVOKE, &params)?;
            if json {
                return output::ok(&result, true);
            }
            output::line(format_args!("{} 기기의 페어링을 해제했습니다.", params.id))
        }
        Action::PushGateway { url, .. } => set_push_gateway(&client, url, json),
    }
}

fn status(client: &Client, json: bool) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Status<'a> {
        #[serde(flatten)]
        remote: &'a RemoteStatusResult,
        push_gateway: Option<&'a str>,
    }

    let remote = call(client, api::REMOTE_STATUS, &Empty {})?;
    let push: PushInfoResult = call(client, PUSH_INFO, &Empty {})?;
    let gateway = push.gateway.as_deref();
    if json {
        return output::ok(
            &Status {
                remote: &remote,
                push_gateway: gateway,
            },
            true,
        );
    }
    show_status(&remote, false)?;
    output::line(format_args!("푸시 게이트웨이 {}", gateway.unwrap_or("-")))
}

fn set_push_gateway(client: &Client, url: Option<String>, json: bool) -> Result<(), Error> {
    if url
        .as_deref()
        .is_some_and(|url| !url.starts_with("https://"))
    {
        return Err(Error::usage("푸시 게이트웨이 주소는 HTTPS여야 합니다."));
    }
    let params = PushGatewaySetParams { url };
    let result: Empty = call(client, PUSH_GATEWAY_SET, &params)?;
    if json {
        return output::ok(&result, true);
    }
    if let Some(url) = params.url {
        output::line(format_args!("푸시 게이트웨이를 {url}(으)로 설정했습니다."))
    } else {
        output::line(format_args!("푸시 게이트웨이 주소를 지웠습니다."))
    }
}

fn show_status(status: &RemoteStatusResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(status, true);
    }
    let state = if status.enabled { "켜짐" } else { "꺼짐" };
    output::line(format_args!(
        "원격 연결 {state}\t수신 주소 {}\t연결 {}개\t기기 {}개",
        status.listen.as_deref().unwrap_or("-"),
        status.connections,
        status.devices
    ))
}

fn show_offer(offer: &RemotePairOfferResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(offer, true);
    }
    let code = QrCode::new(offer.uri.as_bytes())
        .map_err(|error| Error::failure(format!("페어링 QR을 만들 수 없습니다 ({error})")))?;
    let rendered = code.render::<Dense1x2>().build();
    if io::stdout().is_terminal() {
        for row in rendered.lines() {
            output::line(format_args!("\x1b[30;47m{row}\x1b[0m"))?;
        }
    } else {
        output::line(format_args!("{rendered}"))?;
    }
    output::line(format_args!("{}", offer.uri))?;
    output::line(format_args!("만료 시각(Unix 초) {}", offer.expires_at))
}

fn show_devices(result: &RemoteDevicesResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    output::line(format_args!("ID\t이름\t마지막 접속(Unix 초)\t연결\t푸시"))?;
    for device in &result.devices {
        let name = terminal_name(&device.name);
        let last_seen = device
            .last_seen_at
            .map_or_else(|| "-".into(), |time| time.to_string());
        let connected = if device.connected {
            "연결됨"
        } else {
            "연결 안 됨"
        };
        let push = if device.push {
            "등록됨"
        } else {
            "미등록"
        };
        output::line(format_args!(
            "{}\t{name}\t{last_seen}\t{connected}\t{push}",
            device.id
        ))?;
    }
    Ok(())
}

fn terminal_name(name: &str) -> String {
    let mut safe = String::with_capacity(name.len());
    for character in name.chars() {
        if character.is_control() {
            safe.extend(character.escape_default());
        } else {
            safe.push(character);
        }
    }
    safe
}
