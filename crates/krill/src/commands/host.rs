use clap::Subcommand;
use krill_client::Client;
use krill_protocol::api::Empty;
use krill_protocol::hosts::{
    HOSTS_JOIN, HOSTS_LIST, HOSTS_OFFER, HOSTS_REMOVE, HostsJoinParams, HostsJoinResult,
    HostsListResult, HostsOfferResult, HostsRemoveParams, HostsRemoveResult,
};

use super::{Error, call, options, request};
use crate::output;

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "이 호스트의 일회용 페어링 URI를 발급합니다.")]
    Offer,
    #[command(about = "페어링 URI를 사용해 두 호스트를 연결합니다.")]
    Join { uri: String },
    #[command(about = "등록된 호스트와 접근 상태를 표시합니다.")]
    List,
    #[command(about = "등록된 호스트의 접근 권한을 해제합니다.")]
    Remove { name: String },
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    let client = Client::connect(&options()?)?;
    match action {
        Action::Offer => {
            let offer: HostsOfferResult = call(&client, HOSTS_OFFER, &Empty {})?;
            if json {
                return output::ok(&offer, true);
            }
            output::line(format_args!("{}", offer.uri))?;
            output::line(format_args!("만료 시각(Unix 초) {}", offer.expires_at))
        }
        Action::Join { uri } => {
            let joined: HostsJoinResult = call(
                &client,
                HOSTS_JOIN,
                &HostsJoinParams {
                    uri,
                    caller: Some(request::key().caller),
                },
            )?;
            if json {
                return output::ok(&joined, true);
            }
            output::line(format_args!(
                "{}({}) 호스트와 페어링했습니다.",
                joined.host.name, joined.host.id
            ))
        }
        Action::List => list(&client, json),
        Action::Remove { name } => {
            let params = HostsRemoveParams {
                name,
                caller: Some(request::key().caller),
            };
            let removed: HostsRemoveResult = call(&client, HOSTS_REMOVE, &params)?;
            if json {
                return output::ok(&removed, true);
            }
            output::line(format_args!(
                "{} 호스트의 접근 권한을 해제했습니다.",
                params.name
            ))
        }
    }
}

fn list(client: &Client, json: bool) -> Result<(), Error> {
    let roster: HostsListResult = call(client, HOSTS_LIST, &Empty {})?;
    if json {
        return output::ok(&roster, true);
    }
    output::line(format_args!("이 호스트의 ID는 {}입니다.", roster.self_id))?;
    for host in roster.hosts {
        let state = if host.removed {
            "해제됨"
        } else {
            "등록됨"
        };
        output::line(format_args!("{}\t{}\t{state}", host.id, host.name))?;
    }
    Ok(())
}
