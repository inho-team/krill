//! Shared wiki and host settings for Flutter.

use std::fmt::Write as _;
use std::path::Path;

use anyhow::{Result, ensure};
use krill_protocol::hosts::{HostSummary, HostsListResult, ListenerState, MAX_HOSTS};
use krill_protocol::wiki::{Branch, ShareStatus};
use qrcode::{Color, QrCode};
use serde_json::json;
use sha2::{Digest as _, Sha256};

use super::machines::{LOCAL_ID, machine_for_daemon};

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

/// One host branch in the picker, with its encoded RPC selector.
#[derive(Debug, PartialEq, Eq)]
pub struct BranchChoice {
    /// Stable host identifier.
    pub id: String,
    /// Published host name.
    pub name: String,
    /// Whether this is the connected host.
    pub local: bool,
    /// A serialized daemon branch selector.
    pub branch_json: String,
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

/// A flat, row-major matrix of QR modules for an offer.
pub struct HostQr {
    /// Matrix width, excluding the quiet zone.
    pub width: u32,
    /// Whether each module should be drawn dark.
    pub dark: Vec<u8>,
}

/// Produces the wiki banner and branches from daemon responses and paired machines.
///
/// # Errors
/// Returns an error if a response is malformed or the machine registry cannot be read.
#[expect(
    clippy::needless_pass_by_value,
    reason = "Flutter passes owned JSON and paths"
)]
pub fn wiki_share_view(
    status_json: String,
    roster_json: String,
    app_dir: String,
    now: i64,
) -> Result<WikiShareView> {
    let status: ShareStatus = serde_json::from_str(&status_json)?;
    let roster: HostsListResult = serde_json::from_str(&roster_json)?;
    let curator = roster
        .hosts
        .iter()
        .find(|host| !host.removed && Some(host.id.as_str()) == status.curator_id.as_deref());
    let machine = match status.curator_id.as_deref() {
        Some(id) if status.enabled && id != roster.self_id && status.pending_batch.is_some() => {
            machine_for_daemon(Path::new(&app_dir), |key| {
                host_id_from_daemon_key(key) == id
            })?
        }
        _ => None,
    };
    let unavailable = curator.is_some_and(|host| host.unreachable_since.is_some());
    let sync = match curator {
        Some(host) if host.id == roster.self_id => active_hosts(&roster)
            .filter(|host| host.id != roster.self_id)
            .filter_map(|host| host.last_sync_at)
            .max(),
        Some(host) => host.last_sync_at,
        None => None,
    };
    Ok(WikiShareView {
        enabled: status.enabled,
        banner: wiki_share_banner(&status, now, &roster.self_id, machine, unavailable),
        branches: if status.enabled {
            branch_choices(&roster, now)
        } else {
            Vec::new()
        },
        curator_name: status.curator_name,
        sync_minutes: elapsed(sync, now, MINUTE),
        review_batch: status.pending_batch.map(|batch| batch.id),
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
            branch_json: json!(Branch::Host {
                name: host.name.clone()
            })
            .to_string(),
        })
        .collect()
}

fn elapsed(at: Option<i64>, now: i64, unit: i64) -> Option<i64> {
    at.map(|at| now.saturating_sub(at).max(0) / unit)
}

/// Produces the host settings controls for a connection.
///
/// # Errors
/// Returns an error if either daemon response is malformed.
#[expect(
    clippy::needless_pass_by_value,
    reason = "Flutter passes owned JSON and IDs"
)]
pub fn hosts_view(
    status_json: String,
    roster_json: String,
    machine_id: String,
    pairing_supported: bool,
    now: i64,
) -> Result<HostsView> {
    let status: ShareStatus = serde_json::from_str(&status_json)?;
    let roster: HostsListResult = serde_json::from_str(&roster_json)?;
    let is_curator = status.enabled && status.curator_id.as_deref() == Some(&roster.self_id);
    let hosts = active_hosts(&roster)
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
    Ok(HostsView {
        hosts,
        pairing,
        listener_off,
        can_offer,
        can_takeover: status.enabled && status.curator_id.is_some() && !is_curator,
    })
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

/// Encodes a replica edit resolution without exposing protocol types to Flutter.
///
/// # Errors
/// Returns an error if the edit ID is malformed.
#[flutter_rust_bridge::frb(sync)]
pub fn edit_resolution(id: String, revert: bool) -> Result<String> {
    use krill_protocol::wiki::{EditResolveChoice, EditResolveParams};

    ensure!(
        id.parse::<i64>().is_ok_and(|number| number > 0),
        "invalid edit ID"
    );
    let choice = if revert {
        EditResolveChoice::Revert
    } else {
        EditResolveChoice::Keep
    };
    Ok(serde_json::to_string(&EditResolveParams {
        id,
        choice,
        caller: None,
    })?)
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
    fn edit_resolution_uses_the_daemon_choice_and_validates_the_id() {
        let payload = super::edit_resolution("12".into(), true).unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&payload).unwrap(),
            serde_json::json!({"id": "12", "choice": "revert"}),
        );
        assert!(super::edit_resolution("0".into(), false).is_err());
    }

    #[test]
    fn host_id_from_daemon_key_matches_daemon() {
        assert_eq!(host_id_from_daemon_key(&[0; 32]), "h_66687aadf862");
        assert_eq!(host_id_from_daemon_key(&[255; 32]), "h_af9613760f72");
    }
}
