//! Shared wiki and host settings for Flutter.

use std::fmt::Write as _;
use std::path::Path;

use anyhow::{Result, anyhow, ensure};
use krill_protocol::api::Empty;
use krill_protocol::hosts::{
    HOSTS_JOIN, HOSTS_LIST, HOSTS_OFFER, HOSTS_REMOVE, HostSummary, HostsJoinParams,
    HostsListResult, HostsRemoveParams, ListenerState, MAX_HOSTS,
};
use krill_protocol::wiki::{
    CuratorHandoverParams, CuratorShowResult, CuratorTakeoverParams, ShareStatus,
    WIKI_CURATOR_HANDOVER, WIKI_CURATOR_SHOW, WIKI_CURATOR_TAKEOVER, WIKI_SHARE_STATUS,
};
use qrcode::{Color, QrCode};
use serde::Deserialize;
use sha2::{Digest as _, Sha256};

use super::machines::{LOCAL_ID, machine_for_daemon};
use super::rpc::{typed_call, typed_call_unit};
use super::session::Session;
use super::wiki::views::WikiBranch;

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;

/// Review action available on the current wiki connection.
#[derive(Debug, PartialEq, Eq)]
pub enum BannerState {
    /// There is no pending review to display.
    None,
    /// The current daemon can open the batch.
    CuratorHere {
        /// Batch ID on the current daemon.
        batch: i64,
    },
    /// Review on the paired curator machine.
    ReviewOnCurator {
        /// Published host name.
        curator_name: String,
        /// Age of the observed batch in whole hours.
        as_of_hours: i64,
        /// Machine registry ID to use for the review.
        machine_id: Option<String>,
    },
    /// The curator is currently unreachable from the replica.
    CuratorAsleep {
        /// Published host name.
        curator_name: String,
    },
    /// The app needs to be paired to the curator.
    PairCurator {
        /// Published host name.
        curator_name: String,
    },
}

/// One host branch in the picker, with the selector to pass to `wiki_list`.
#[derive(Debug, PartialEq, Eq)]
pub struct BranchChoice {
    /// Stable host identifier.
    pub id: String,
    /// Published host name.
    pub name: String,
    /// Whether this is the connected host.
    pub local: bool,
    /// Branch selector for `wiki_list` and `wiki_show`.
    pub branch: WikiBranch,
    /// Age of the current outage in whole days.
    pub offline_days: Option<i64>,
}

/// Presentation state for one connected wiki.
pub struct WikiShareView {
    /// Whether this daemon is participating in sharing.
    pub enabled: bool,
    /// Review banner for the current connection.
    pub banner: BannerState,
    /// All host branches in the active roster.
    pub branches: Vec<BranchChoice>,
    /// Name of the current curator.
    pub curator_name: Option<String>,
    /// Age of the last successful exchange with the curator.
    pub sync_minutes: Option<i64>,
    /// The pending batch ID scoped to the banner's selected daemon.
    pub review_batch: Option<i64>,
}

/// Listener state to render for a host.
pub enum HostListener {
    /// The host reports an enabled listener.
    Enabled,
    /// The host reports a disabled listener.
    Disabled,
    /// No listener status is known.
    Unknown,
}

/// One host settings row.
pub struct HostRow {
    /// Stable host identifier.
    pub id: String,
    /// Published host name.
    pub name: String,
    /// Whether this host is the current curator.
    pub curator: bool,
    /// Last known listener state.
    pub listener: HostListener,
    /// Age of the last exchange in minutes.
    pub sync_minutes: Option<i64>,
    /// Age of the current outage in whole days.
    pub offline_days: Option<i64>,
    /// Whether the connected daemon can remove this host.
    pub can_remove: bool,
    /// Whether this host can be selected for a handover request.
    pub can_handover: bool,
}

/// Pairing actions for the current connection.
pub enum HostPairing {
    /// This daemon accepts host pairing RPCs over its local connection.
    Local,
    /// Host pairing must be performed in the local CLI.
    Cli,
    /// The server does not advertise host pairing.
    Unavailable,
}

/// Presentation state for host settings.
pub struct HostsView {
    /// Display rows for the current roster.
    pub hosts: Vec<HostRow>,
    /// Which host pairing controls are supported.
    pub pairing: HostPairing,
    /// Whether the local listener is known to be off.
    pub listener_off: bool,
    /// Whether an offer can be issued on this connection.
    pub can_offer: bool,
    /// Whether the connected host can request a takeover.
    pub can_takeover: bool,
}

/// A one-time host pairing offer to show the user.
pub struct HostOfferView {
    /// Host pairing URI containing a one-time secret.
    pub uri: String,
    /// Offer expiration in Unix seconds, when the daemon sent one.
    pub expires_at: Option<i64>,
}

/// A flat, row-major matrix of QR modules for an offer.
pub struct HostQr {
    /// Matrix width, excluding the quiet zone.
    pub width: u32,
    /// Whether each module should be drawn dark.
    pub dark: Vec<u8>,
}

/// The `hosts.offer` fields the screen reads; Dart read `expires_at` as
/// optional and never read `addresses`.
#[derive(Deserialize)]
struct OfferReply {
    uri: String,
    expires_at: Option<u64>,
}

/// The roster used when sharing is off: no hosts and no self ID.
fn empty_roster() -> HostsListResult {
    HostsListResult {
        self_id: String::new(),
        hosts: Vec::new(),
    }
}

/// Whether `error` is the daemon's "method not found" reply.
///
/// The bridge keeps RPC failures as `rpc:<code>:<message>` text, so the code
/// can only be read back from that prefix.
fn method_not_found(error: &anyhow::Error) -> bool {
    error.to_string().starts_with("rpc:-32601:")
}

impl Session {
    /// Reads the share status, treating a daemon without shared wiki support
    /// as sharing off.
    async fn share_status(&self) -> Result<ShareStatus> {
        match typed_call(self, WIKI_SHARE_STATUS, &Empty {}).await {
            Err(error) if method_not_found(&error) => Ok(ShareStatus::default()),
            other => other,
        }
    }

    async fn hosts_list(&self) -> Result<HostsListResult> {
        typed_call(self, HOSTS_LIST, &Empty {}).await
    }

    /// Reads the share status and roster and produces the wiki banner and
    /// branches. The roster is read only while sharing is on.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects a read,
    /// `decode:<method>:<error>` for a malformed reply, or an error when the
    /// machine registry under `app_dir` cannot be read.
    pub async fn wiki_share_load(&self, app_dir: String, now: i64) -> Result<WikiShareView> {
        let status = self.share_status().await?;
        let roster = if status.enabled {
            self.hosts_list().await?
        } else {
            empty_roster()
        };
        share_view(&status, &roster, Path::new(&app_dir), now)
    }

    /// Reads the share status and roster and produces the host settings
    /// controls for the connection `machine_id`.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects a read, or
    /// `decode:<method>:<error>` for a malformed reply.
    pub async fn hosts_load(
        &self,
        machine_id: String,
        pairing_supported: bool,
        now: i64,
    ) -> Result<HostsView> {
        let status = self.share_status().await?;
        let roster = self.hosts_list().await?;
        Ok(hosts_view(
            &status,
            &roster,
            &machine_id,
            pairing_supported,
            now,
        ))
    }

    /// Checks that the connected daemon is the current curator.
    ///
    /// # Errors
    /// Returns `rpc:-32000:wiki_review_curator_changed` when another host is
    /// the curator, and `rpc:<code>:<message>` when a read fails.
    pub async fn wiki_curator_ensure_local(&self) -> Result<()> {
        let curator: CuratorShowResult = typed_call(self, WIKI_CURATOR_SHOW, &Empty {}).await?;
        let roster = self.hosts_list().await?;
        ensure!(
            curator.host_id == roster.self_id,
            "rpc:-32000:wiki_review_curator_changed"
        );
        Ok(())
    }

    /// Issues a one-time host pairing offer.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon cannot issue an offer,
    /// and `range:expires_at:<value>` for an expiry past `i64`.
    pub async fn hosts_offer(&self) -> Result<HostOfferView> {
        let offer: OfferReply = typed_call(self, HOSTS_OFFER, &Empty {}).await?;
        let expires_at = offer
            .expires_at
            .map(|at| i64::try_from(at).map_err(|_| anyhow!("range:expires_at:{at}")))
            .transpose()?;
        Ok(HostOfferView {
            uri: offer.uri,
            expires_at,
        })
    }

    /// Redeems another daemon's host pairing offer.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the offer is invalid or expired.
    pub async fn hosts_join(&self, uri: String) -> Result<()> {
        typed_call_unit(self, HOSTS_JOIN, &HostsJoinParams { uri, caller: None }).await
    }

    /// Removes a host's access to the shared wiki.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon refuses the removal.
    pub async fn hosts_remove(&self, name: String) -> Result<()> {
        typed_call_unit(
            self,
            HOSTS_REMOVE,
            &HostsRemoveParams { name, caller: None },
        )
        .await
    }

    /// Hands the curator role to the host `to`.
    ///
    /// # Errors
    /// Returns `rpc:<code>:wiki_share_pending_batch` while a batch waits for
    /// review and `drop_pending` is false, and `rpc:<code>:<message>` for
    /// other refusals.
    pub async fn wiki_curator_handover(&self, to: String, drop_pending: bool) -> Result<()> {
        let params = CuratorHandoverParams {
            to,
            drop_pending,
            caller: None,
        };
        typed_call_unit(self, WIKI_CURATOR_HANDOVER, &params).await
    }

    /// Takes the curator role from an unreachable curator. The user has
    /// confirmed the takeover before this is called.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon refuses the takeover.
    pub async fn wiki_curator_takeover(&self) -> Result<()> {
        let params = CuratorTakeoverParams {
            confirm: true,
            caller: None,
        };
        typed_call_unit(self, WIKI_CURATOR_TAKEOVER, &params).await
    }
}

/// Produces the wiki banner and branches from daemon replies and paired machines.
fn share_view(
    status: &ShareStatus,
    roster: &HostsListResult,
    app_dir: &Path,
    now: i64,
) -> Result<WikiShareView> {
    let curator = roster
        .hosts
        .iter()
        .find(|host| !host.removed && Some(host.id.as_str()) == status.curator_id.as_deref());
    let machine = match status.curator_id.as_deref() {
        Some(id) if status.enabled && id != roster.self_id && status.pending_batch.is_some() => {
            machine_for_daemon(app_dir, |key| host_id_from_daemon_key(key) == id)?
        }
        _ => None,
    };
    let unavailable = curator.is_some_and(|host| host.unreachable_since.is_some());
    let sync = match curator {
        Some(host) if host.id == roster.self_id => active_hosts(roster)
            .filter(|host| host.id != roster.self_id)
            .filter_map(|host| host.last_sync_at)
            .max(),
        Some(host) => host.last_sync_at,
        None => None,
    };
    Ok(WikiShareView {
        enabled: status.enabled,
        banner: wiki_share_banner(status, now, &roster.self_id, machine, unavailable),
        branches: if status.enabled {
            branch_choices(roster, now)
        } else {
            Vec::new()
        },
        curator_name: status.curator_name.clone(),
        sync_minutes: elapsed(sync, now, MINUTE),
        review_batch: status.pending_batch.as_ref().map(|batch| batch.id),
    })
}

fn wiki_share_banner(
    status: &ShareStatus,
    now: i64,
    self_id: &str,
    machine_id: Option<String>,
    unavailable: bool,
) -> BannerState {
    let Some(batch) = status.pending_batch.as_ref().filter(|_| status.enabled) else {
        return BannerState::None;
    };
    if status.curator_id.as_deref() == Some(self_id) {
        return BannerState::CuratorHere { batch: batch.id };
    }
    let Some(curator_name) = status.curator_name.clone() else {
        return BannerState::None;
    };
    if machine_id.is_none() {
        BannerState::PairCurator { curator_name }
    } else if unavailable {
        BannerState::CuratorAsleep { curator_name }
    } else {
        BannerState::ReviewOnCurator {
            curator_name,
            as_of_hours: elapsed(Some(batch.as_of), now, HOUR).unwrap_or_default(),
            machine_id,
        }
    }
}

fn host_id_from_daemon_key(key: &[u8; 32]) -> String {
    let mut id = String::from("h_");
    for byte in Sha256::digest(key).iter().take(6) {
        let _formatted = write!(id, "{byte:02x}");
    }
    id
}

fn active_hosts(roster: &HostsListResult) -> impl Iterator<Item = &HostSummary> {
    roster
        .hosts
        .iter()
        .filter(|host| !host.removed)
        .take(MAX_HOSTS)
}

fn branch_choices(roster: &HostsListResult, now: i64) -> Vec<BranchChoice> {
    active_hosts(roster)
        .map(|host| BranchChoice {
            id: host.id.clone(),
            name: host.name.clone(),
            local: host.id == roster.self_id,
            offline_days: elapsed(host.unreachable_since, now, DAY),
            branch: WikiBranch::Host {
                name: host.name.clone(),
            },
        })
        .collect()
}

fn elapsed(at: Option<i64>, now: i64, unit: i64) -> Option<i64> {
    at.map(|at| now.saturating_sub(at).max(0) / unit)
}

/// Produces the host settings controls for a connection.
fn hosts_view(
    status: &ShareStatus,
    roster: &HostsListResult,
    machine_id: &str,
    pairing_supported: bool,
    now: i64,
) -> HostsView {
    let is_curator = status.enabled && status.curator_id.as_deref() == Some(&roster.self_id);
    let hosts = active_hosts(roster)
        .map(|host| host_row(host, &roster.self_id, status.enabled, is_curator, now))
        .collect::<Vec<_>>();
    let local = hosts.iter().find(|host| host.id == roster.self_id);
    let listener_off = local.is_some_and(|host| matches!(host.listener, HostListener::Disabled));
    let pairing_supported = pairing_supported && (machine_id != LOCAL_ID || cfg!(unix));
    let can_offer = pairing_supported
        && machine_id == LOCAL_ID
        && local.is_some_and(|host| matches!(host.listener, HostListener::Enabled));
    let pairing = if !pairing_supported {
        HostPairing::Unavailable
    } else if machine_id == LOCAL_ID {
        HostPairing::Local
    } else {
        HostPairing::Cli
    };
    HostsView {
        hosts,
        pairing,
        listener_off,
        can_offer,
        can_takeover: status.enabled && status.curator_id.is_some() && !is_curator,
    }
}

fn host_row(
    host: &HostSummary,
    self_id: &str,
    enabled: bool,
    is_curator: bool,
    now: i64,
) -> HostRow {
    let local = host.id == self_id;
    HostRow {
        id: host.id.clone(),
        name: host.name.clone(),
        curator: enabled && host.curator,
        listener: match host.listener {
            ListenerState::Enabled => HostListener::Enabled,
            ListenerState::Disabled => HostListener::Disabled,
            ListenerState::Unknown => HostListener::Unknown,
        },
        sync_minutes: elapsed(host.last_sync_at, now, MINUTE),
        offline_days: elapsed(host.unreachable_since, now, DAY),
        can_remove: !local && (!enabled || is_curator),
        can_handover: !local && is_curator,
    }
}

/// Encodes a one-time host pairing offer for local display.
///
/// # Errors
/// Returns an error for an oversized offer or when QR encoding fails.
#[expect(
    clippy::needless_pass_by_value,
    reason = "Flutter passes the URI by value"
)]
pub fn host_offer_qr(uri: String) -> Result<HostQr> {
    ensure!(uri.len() <= 1024, "pairing URI is too large");
    let code = QrCode::new(uri.as_bytes())?;
    Ok(HostQr {
        width: u32::try_from(code.width())?,
        dark: code
            .into_colors()
            .into_iter()
            .map(|color| u8::from(color == Color::Dark))
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use krill_protocol::wiki::{PendingBatchHint, ShareStatus};

    use super::{BannerState, host_id_from_daemon_key, wiki_share_banner};

    const HOUR: i64 = 3_600_000;

    fn status() -> ShareStatus {
        ShareStatus {
            enabled: true,
            curator_id: Some("h_curator".into()),
            curator_name: Some("Laptop".into()),
            curator_last_seen_at: Some(HOUR),
            pending_batch: Some(PendingBatchHint {
                id: 23,
                as_of: HOUR,
            }),
        }
    }

    #[test]
    fn banner_review_on_curator_shows_hours() {
        assert_eq!(
            wiki_share_banner(
                &status(),
                3 * HOUR,
                "h_replica",
                Some("machine".into()),
                false
            ),
            BannerState::ReviewOnCurator {
                curator_name: "Laptop".into(),
                as_of_hours: 2,
                machine_id: Some("machine".into()),
            },
        );
    }

    #[test]
    fn banner_pair_when_curator_not_paired() {
        assert_eq!(
            wiki_share_banner(&status(), HOUR, "h_replica", None, false),
            BannerState::PairCurator {
                curator_name: "Laptop".into(),
            },
        );
    }

    #[test]
    fn banner_none_when_share_off() {
        let mut status = status();
        status.enabled = false;
        assert_eq!(
            wiki_share_banner(&status, HOUR, "h_curator", None, false),
            BannerState::None,
        );
    }

    #[test]
    fn banner_distinguishes_local_review_and_curator_outage() {
        assert_eq!(
            wiki_share_banner(&status(), HOUR, "h_curator", None, false),
            BannerState::CuratorHere { batch: 23 },
        );
        assert_eq!(
            wiki_share_banner(&status(), HOUR, "h_replica", Some("machine".into()), true),
            BannerState::CuratorAsleep {
                curator_name: "Laptop".into()
            },
        );
    }

    #[test]
    fn host_id_from_daemon_key_matches_daemon() {
        assert_eq!(host_id_from_daemon_key(&[0; 32]), "h_66687aadf862");
        assert_eq!(host_id_from_daemon_key(&[255; 32]), "h_af9613760f72");
    }
}

#[cfg(all(test, unix))]
mod session_tests {
    use krill_protocol::rpc::RpcError;
    use serde_json::{Value, json};

    use super::{BannerState, HostListener, HostPairing};
    use crate::api::machines::LOCAL_ID;
    use crate::api::rpc::tests::run_script;

    fn status_on() -> Value {
        json!({
            "enabled": true,
            "curator_id": "h_self",
            "curator_name": "Laptop",
            "curator_last_seen_at": 1,
            "pending_batch": {"id": 7, "as_of": 1},
        })
    }

    fn roster() -> Value {
        json!({
            "self_id": "h_self",
            "hosts": [
                {"id": "h_self", "name": "Laptop", "curator": true, "listener": "enabled",
                 "last_sync_at": null, "unreachable_since": null, "removed": false},
                {"id": "h_peer", "name": "Mini", "curator": false, "listener": "unknown",
                 "last_sync_at": 60000, "unreachable_since": null, "removed": false},
                {"id": "h_gone", "name": "Old", "curator": false, "listener": "unknown",
                 "last_sync_at": null, "unreachable_since": null, "removed": true},
            ],
        })
    }

    fn not_found() -> RpcError {
        RpcError {
            code: -32601,
            message: "method not found".into(),
            data: None,
        }
    }

    fn methods(sent: &[(String, Value)]) -> Vec<&str> {
        sent.iter().map(|(method, _)| method.as_str()).collect()
    }

    #[test]
    fn wiki_share_load_reads_the_roster_while_sharing() {
        let (view, sent) = run_script(vec![Ok(status_on()), Ok(roster())], async |session| {
            session
                .wiki_share_load("/nonexistent".into(), 120_000)
                .await
                .unwrap()
        })
        .unwrap();
        assert_eq!(methods(&sent), ["wiki.share_status", "hosts.list"]);
        assert_eq!(sent.first().unwrap().1, json!({}));
        assert!(view.enabled);
        assert_eq!(view.banner, BannerState::CuratorHere { batch: 7 });
        let names: Vec<_> = view.branches.iter().map(|b| b.name.as_str()).collect();
        assert_eq!(names, ["Laptop", "Mini"]);
        assert_eq!(view.sync_minutes, Some(1));
        assert_eq!(view.review_batch, Some(7));
    }

    #[test]
    fn wiki_share_load_skips_the_roster_when_sharing_is_off() {
        let (view, sent) = run_script(vec![Ok(json!({"enabled": false}))], async |session| {
            session
                .wiki_share_load("/nonexistent".into(), 0)
                .await
                .unwrap()
        })
        .unwrap();
        assert_eq!(methods(&sent), ["wiki.share_status"]);
        assert!(!view.enabled);
        assert_eq!(view.branches, []);
        assert_eq!(view.banner, BannerState::None);
    }

    #[test]
    fn share_status_not_found_means_sharing_is_off() {
        let (view, sent) = run_script(vec![Err(not_found())], async |session| {
            session
                .wiki_share_load("/nonexistent".into(), 0)
                .await
                .unwrap()
        })
        .unwrap();
        assert_eq!(methods(&sent), ["wiki.share_status"]);
        assert!(!view.enabled);

        let (hosts, sent) = run_script(vec![Err(not_found()), Ok(roster())], async |session| {
            session.hosts_load(LOCAL_ID.into(), true, 0).await.unwrap()
        })
        .unwrap();
        assert_eq!(methods(&sent), ["wiki.share_status", "hosts.list"]);
        assert!(!hosts.can_takeover);
        assert!(hosts.hosts.iter().all(|host| !host.curator));
    }

    #[test]
    fn share_status_keeps_other_rpc_errors() {
        let error = RpcError {
            code: -32000,
            message: "boom".into(),
            data: None,
        };
        let (failure, _) = run_script(vec![Err(error)], async |session| {
            session
                .wiki_share_load("/nonexistent".into(), 0)
                .await
                .err()
        })
        .unwrap();
        assert_eq!(failure.unwrap().to_string(), "rpc:-32000:boom");
    }

    #[test]
    fn hosts_load_builds_rows_for_the_curator() {
        let (view, _) = run_script(vec![Ok(status_on()), Ok(roster())], async |session| {
            session
                .hosts_load("remote-machine".into(), true, 120_000)
                .await
                .unwrap()
        })
        .unwrap();
        assert_eq!(view.hosts.len(), 2);
        let peer = view.hosts.iter().find(|row| row.id == "h_peer").unwrap();
        assert!(peer.can_remove && peer.can_handover);
        assert_eq!(peer.sync_minutes, Some(1));
        assert!(matches!(peer.listener, HostListener::Unknown));
        assert!(matches!(view.pairing, HostPairing::Cli));
        assert!(!view.can_offer && !view.can_takeover && !view.listener_off);
    }

    #[test]
    fn hosts_load_reports_a_malformed_roster() {
        let (failure, _) = run_script(
            vec![Ok(status_on()), Ok(json!({"hosts": []}))],
            async |session| session.hosts_load(LOCAL_ID.into(), true, 0).await.err(),
        )
        .unwrap();
        let failure = failure.unwrap().to_string();
        assert!(failure.starts_with("decode:hosts.list:"), "{failure}");
    }

    #[test]
    fn curator_ensure_local_compares_the_curator_with_self() {
        let curator = json!({"host_id": "h_self", "host_name": "Laptop", "epoch": 3});
        let (outcome, sent) = run_script(vec![Ok(curator), Ok(roster())], async |session| {
            session.wiki_curator_ensure_local().await
        })
        .unwrap();
        assert!(outcome.is_ok());
        assert_eq!(methods(&sent), ["wiki.curator_show", "hosts.list"]);

        let other = json!({"host_id": "h_peer", "host_name": "Mini", "epoch": 4});
        let (outcome, _) = run_script(vec![Ok(other), Ok(roster())], async |session| {
            session.wiki_curator_ensure_local().await
        })
        .unwrap();
        assert_eq!(
            outcome.unwrap_err().to_string(),
            "rpc:-32000:wiki_review_curator_changed"
        );
    }

    #[test]
    fn host_writes_send_the_json_the_screen_sent() {
        let (outcomes, sent) = run_script(
            vec![Ok(json!({})), Ok(Value::Null), Ok(json!({})), Ok(json!({}))],
            async |session| {
                [
                    session.hosts_remove("Mini".into()).await,
                    session.hosts_join("krill-host://x".into()).await,
                    session.wiki_curator_handover("h_peer".into(), false).await,
                    session.wiki_curator_takeover().await,
                ]
            },
        )
        .unwrap();
        assert!(outcomes.iter().all(Result::is_ok));
        assert_eq!(
            sent,
            [
                ("hosts.remove".to_owned(), json!({"name": "Mini"})),
                ("hosts.join".to_owned(), json!({"uri": "krill-host://x"})),
                (
                    "wiki.curator_handover".to_owned(),
                    json!({"to": "h_peer", "drop_pending": false})
                ),
                ("wiki.curator_takeover".to_owned(), json!({"confirm": true})),
            ]
        );
    }

    #[test]
    fn hosts_offer_reads_only_the_uri_and_an_optional_expiry() {
        for reply in [json!({"uri": "u"}), json!({"uri": "u", "expires_at": null})] {
            let (view, _) = run_script(vec![Ok(reply)], async |session| {
                session.hosts_offer().await.unwrap()
            })
            .unwrap();
            assert_eq!((view.uri.as_str(), view.expires_at), ("u", None));
        }
        let huge = json!({"uri": "u", "expires_at": u64::MAX});
        let (failure, _) = run_script(vec![Ok(huge)], async |session| {
            session.hosts_offer().await.err()
        })
        .unwrap();
        let failure = failure.unwrap().to_string();
        assert!(failure.starts_with("range:expires_at:"), "{failure}");
    }

    #[test]
    fn hosts_offer_returns_the_uri_and_expiry() {
        let offer = json!({"uri": "krill-host://x", "addresses": [], "expires_at": 1_700_000_000});
        let (view, sent) = run_script(vec![Ok(offer)], async |session| {
            session.hosts_offer().await.unwrap()
        })
        .unwrap();
        assert_eq!(sent, [("hosts.offer".to_owned(), json!({}))]);
        assert_eq!(view.uri, "krill-host://x");
        assert_eq!(view.expires_at, Some(1_700_000_000));
    }
}
