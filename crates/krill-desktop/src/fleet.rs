//! Machines the desktop can show: where their registry lives and how they are named.

use std::ffi::OsString;
use std::path::PathBuf;
use std::time::Duration;

use krill_client::machines::{self, MachineInfo, MachineKind, PairingError};
use krill_client::watch::Connector;
use krill_client::{ClientError, machines::MachineError};

/// Windows has no local daemon, so only paired machines are listed there.
pub const REMOTE_ONLY: bool = cfg!(windows);
/// Time allowed to pair with or reach a remote daemon.
pub const REMOTE_TIMEOUT: Duration = Duration::from_secs(5);

/// Returns the registry directory shared with the Flutter desktop app.
///
/// `KRILL_APP_DIR` wins; otherwise macOS uses `~/Library/Application Support/dev.krill.app`
/// and other systems `%APPDATA%/krill` (or `$HOME/krill`).
#[must_use]
pub fn app_dir(
    override_dir: Option<OsString>,
    home: Option<OsString>,
    appdata: Option<OsString>,
) -> Option<PathBuf> {
    if let Some(dir) = override_dir.filter(|dir| !dir.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    if cfg!(target_os = "macos") {
        return home
            .map(|home| PathBuf::from(home).join("Library/Application Support/dev.krill.app"));
    }
    appdata
        .or(home)
        .map(|base| PathBuf::from(base).join("krill"))
}

/// Returns the registry directory from the process environment.
#[must_use]
pub fn env_app_dir() -> Option<PathBuf> {
    app_dir(
        std::env::var_os("KRILL_APP_DIR"),
        std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")),
        std::env::var_os("APPDATA"),
    )
}

/// Returns the machines to list: the local one first unless [`REMOTE_ONLY`].
#[must_use]
pub fn visible(paired: Vec<MachineInfo>, remote_only: bool) -> Vec<MachineInfo> {
    let local = (!remote_only).then(MachineInfo::local);
    local.into_iter().chain(paired).collect()
}

/// Returns the name a machine is shown under.
#[must_use]
pub fn display_name(info: &MachineInfo) -> String {
    match info.kind {
        MachineKind::Local => "이 컴퓨터".to_owned(),
        MachineKind::Remote => info.name.clone(),
    }
}

/// Returns the device name offered when pairing: the computer name if known.
#[must_use]
pub fn default_device_name(computer: Option<OsString>, host: Option<OsString>) -> String {
    computer
        .or(host)
        .and_then(|name| name.into_string().ok())
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| "krill 데스크톱".to_owned())
}

/// Explains a pairing failure to the user.
#[must_use]
pub const fn pairing_message(error: PairingError) -> &'static str {
    match error {
        PairingError::InvalidUri => {
            "페어링 주소가 올바르지 않습니다. krill remote pair로 받은 주소를 그대로 붙여 넣으세요."
        }
        PairingError::UnknownOffer => {
            "데몬이 이 페어링 주소를 모릅니다. 새 주소를 받아 다시 시도하세요."
        }
        PairingError::InvalidDeviceName => "기기 이름을 확인하고 다시 시도하세요.",
        PairingError::Used => "이미 쓴 페어링 주소입니다. 새 주소를 받아 다시 시도하세요.",
        PairingError::Expired => {
            "페어링 주소의 유효 시간이 지났습니다. 새 주소를 받아 다시 시도하세요."
        }
        PairingError::RateLimited => "시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.",
        PairingError::Unreachable => "데몬에 연결하지 못했습니다. 주소와 네트워크를 확인하세요.",
        PairingError::RegisteredLocalStoreFailed => {
            "데몬에는 등록했지만 이 컴퓨터에 저장하지 못했습니다. 저장 폴더 권한을 확인하세요."
        }
    }
}

/// Returns a watch connector for paired machine `id` saved in `app_dir`.
pub fn remote_connector(app_dir: PathBuf, id: String) -> Connector {
    Box::new(move || {
        machines::connect_remote(&app_dir, &id, None, REMOTE_TIMEOUT).map_err(|error| match error {
            MachineError::Connect(error) => error,
            other => ClientError::Io(std::io::Error::other(other.to_string())),
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn remote(name: &str) -> MachineInfo {
        MachineInfo {
            id: "ab".repeat(32),
            name: name.to_owned(),
            kind: MachineKind::Remote,
            addresses: Vec::new(),
        }
    }

    #[test]
    fn the_override_directory_wins() {
        assert_eq!(
            app_dir(Some("/x".into()), Some("/home".into()), None),
            Some(PathBuf::from("/x"))
        );
        let fallback = app_dir(Some("".into()), Some("/home".into()), Some("/data".into()));
        let expected = if cfg!(target_os = "macos") {
            PathBuf::from("/home/Library/Application Support/dev.krill.app")
        } else {
            PathBuf::from("/data/krill")
        };
        assert_eq!(fallback, Some(expected));
    }

    #[test]
    fn remote_only_lists_hide_the_local_machine() {
        let both = visible(vec![remote("mini")], false);
        assert_eq!(
            both.iter().map(display_name).collect::<Vec<_>>(),
            ["이 컴퓨터", "mini"]
        );
        assert_eq!(visible(vec![remote("mini")], true).len(), 1);
    }

    #[test]
    fn device_names_fall_back_to_a_default() {
        assert_eq!(default_device_name(Some(" PC ".into()), None), "PC");
        assert_eq!(default_device_name(None, Some("mac".into())), "mac");
        assert_eq!(default_device_name(None, Some("".into())), "krill 데스크톱");
    }
}
