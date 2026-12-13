use krill_protocol::hosts::{HostsJoinResult, HostsListResult, HostsOfferResult};
use krill_protocol::remote::{OfferRole, PairOffer};

use super::fixture::{Fixture, json_result, text};

#[test]
fn host_cli_offers_joins_lists_and_removes() {
    let issuer = Fixture::new();
    let guest = Fixture::new();
    let _enabled = command(&issuer, &["remote", "enable", "--listen", "127.0.0.1:0"]);
    let offer: HostsOfferResult = json_result(&command(&issuer, &["host", "offer", "--json"]));
    assert_eq!(PairOffer::parse(&offer.uri).unwrap().role, OfferRole::Host);
    let joined: HostsJoinResult =
        json_result(&command(&guest, &["host", "join", &offer.uri, "--json"]));
    let before: HostsListResult = json_result(&command(&guest, &["host", "list", "--json"]));
    assert_eq!(
        before.hosts.iter().find(|host| host.id != before.self_id),
        Some(&joined.host)
    );
    let _removed = command(&guest, &["host", "remove", &joined.host.name]);
    let after: HostsListResult = json_result(&command(&guest, &["host", "list", "--json"]));
    assert!(
        after
            .hosts
            .iter()
            .find(|host| host.id == joined.host.id)
            .unwrap()
            .removed
    );
}

fn command(fixture: &Fixture, args: &[&str]) -> String {
    text(
        fixture
            .cli()
            .env("KRILL_WIKI_DIR", fixture.home.join("wiki"))
            .env("KRILL_HOSTS_DIR", fixture.home.join("hosts"))
            .env("KRILL_BOTS_DIR", fixture.home.join("bots"))
            .env_remove("KRILL_TERMINAL_ID")
            .args(args)
            .output()
            .unwrap(),
    )
}
