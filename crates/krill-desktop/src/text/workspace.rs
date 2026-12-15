//! Strings of the workspace: settings, machines, overlays and daemon notices.

use std::fmt::Display;

use super::{T, pick};

// workspace.rs

/// Error when a terminal to reveal is not placed in any tab.
pub const TERMINAL_NOT_IN_TAB: T = T {
    ko: "이 터미널은 어느 탭에도 놓여 있지 않습니다.",
    en: "This terminal is not in any tab.",
};
/// Status while the first connection to the daemon is being made.
pub const CONNECTING_TO_DAEMON: T = T {
    ko: "krill 데몬에 연결하는 중입니다…",
    en: "Connecting to the krill daemon…",
};
/// Status after the daemon connection dropped and is being retried.
pub const RECONNECTING_TO_DAEMON: T = T {
    ko: "krill 데몬과 연결이 끊겨 다시 연결하는 중입니다…",
    en: "Lost the krill daemon; reconnecting…",
};
/// Pane notice when its terminal no longer exists.
pub const TERMINAL_NOT_FOUND: T = T {
    ko: "터미널을 찾을 수 없습니다",
    en: "Terminal not found",
};
/// Notice shown when the daemon connection is down.
pub const DISCONNECTED: T = T {
    ko: "연결 끊김",
    en: "Disconnected",
};
/// Placeholder in the empty area while connecting.
pub const CONNECTING: T = T {
    ko: "연결 중…",
    en: "Connecting…",
};
/// Button in the empty area that adds a space.
pub const NEW_SPACE: T = T {
    ko: "새 공간",
    en: "New space",
};
/// Button in the empty area that adds a tab.
pub const NEW_TAB: T = T {
    ko: "새 탭",
    en: "New tab",
};
/// Button that retries the daemon connection.
pub const RECONNECT: T = T {
    ko: "다시 연결",
    en: "Reconnect",
};

/// Shown when the daemon speaks another protocol version.
#[must_use]
pub fn daemon_version_mismatch(error: &str) -> String {
    pick(
        format!("데몬 버전이 맞지 않습니다: {error}"),
        format!("Daemon version mismatch: {error}"),
    )
}

// workspace/commands.rs

/// Close prompt detail when closing one pane.
pub const CLOSE_PANE_DETAIL: T = T {
    ko: "이 칸과 그 터미널을 닫습니다.",
    en: "This closes the pane and its terminal.",
};
/// Close prompt detail when closing a whole tab.
pub const CLOSE_TAB_DETAIL: T = T {
    ko: "이 탭과 그 안의 터미널을 모두 닫습니다.",
    en: "This closes the tab and every terminal in it.",
};
/// Close prompt question.
pub const CLOSE_PROMPT: T = T {
    ko: "닫을까요?",
    en: "Close?",
};
/// Button that closes something.
pub const CLOSE: T = T {
    ko: "닫기",
    en: "Close",
};
/// Button that cancels a prompt or form.
pub const CANCEL: T = T {
    ko: "취소",
    en: "Cancel",
};
/// Error when an action needs the daemon but none is connected.
pub const NOT_CONNECTED_TO_DAEMON: T = T {
    ko: "krill 데몬에 연결되어 있지 않습니다.",
    en: "Not connected to the krill daemon.",
};

// workspace/machines.rs

/// Error when no machine is chosen to connect to.
pub const NO_MACHINE_TO_CONNECT: T = T {
    ko: "연결할 기계가 없습니다",
    en: "No machine to connect to",
};
/// Error when the folder that stores machines cannot be found.
pub const NO_MACHINE_DIR: T = T {
    ko: "기계 저장 폴더를 찾지 못했습니다",
    en: "Could not find the folder that stores machines",
};
/// Pairing form error when the folder that stores machines cannot be found.
pub const NO_MACHINE_DIR_SENTENCE: T = T {
    ko: "기계 저장 폴더를 찾지 못했습니다.",
    en: "Could not find the folder that stores machines.",
};
/// Placeholder of the pairing address field.
pub const PAIRING_URI_PLACEHOLDER: T = T {
    ko: "krill://pair?… 페어링 주소",
    en: "krill://pair?… pairing address",
};
/// Placeholder of the machine name field.
pub const MACHINE_NAME_PLACEHOLDER: T = T {
    ko: "기계 이름 (예: 맥미니)",
    en: "Machine name (e.g. Mac mini)",
};
/// Label and placeholder of this device's name field.
pub const DEVICE_NAME: T = T {
    ko: "이 기기 이름",
    en: "This device's name",
};
/// Pairing form error when the address is empty.
pub const PASTE_PAIRING_URI: T = T {
    ko: "페어링 주소를 붙여 넣으세요.",
    en: "Paste the pairing address.",
};
/// Pairing form error when the machine name is empty.
pub const ENTER_MACHINE_NAME: T = T {
    ko: "기계 이름을 입력하세요.",
    en: "Enter a machine name.",
};
/// Pairing form error when this device's name is empty.
pub const ENTER_DEVICE_NAME: T = T {
    ko: "이 기기 이름을 입력하세요.",
    en: "Enter a name for this device.",
};
/// Menu row and button that opens the pairing form.
pub const ADD_MACHINE_MENU: T = T {
    ko: "기계 추가…",
    en: "Add machine…",
};
/// Menu row and button that opens machine management.
pub const MANAGE_MENU: T = T {
    ko: "관리…",
    en: "Manage…",
};
/// Pairing button while pairing runs.
pub const PAIRING_BUSY: T = T {
    ko: "페어링 중…",
    en: "Pairing…",
};
/// Pairing submit button.
pub const PAIR: T = T {
    ko: "페어링",
    en: "Pair",
};
/// Pairing form title when no machine exists yet.
pub const PAIR_REQUIRED_TITLE: T = T {
    ko: "연결할 기계를 페어링하세요",
    en: "Pair a machine to connect to",
};
/// Pairing form title when adding another machine.
pub const ADD_MACHINE_TITLE: T = T {
    ko: "기계 추가",
    en: "Add machine",
};
/// Pairing form help text.
pub const PAIRING_HELP: T = T {
    ko: "원격 기계에서 krill remote pair를 실행해 받은 주소를 붙여 넣으세요.",
    en: "Run krill remote pair on the remote machine and paste the address it prints.",
};
/// Label of the pairing address field.
pub const PAIRING_URI_LABEL: T = T {
    ko: "페어링 주소",
    en: "Pairing address",
};
/// Label of the machine name field.
pub const MACHINE_NAME_LABEL: T = T {
    ko: "기계 이름",
    en: "Machine name",
};
/// Manage list note when no remote machine is paired.
pub const NO_REMOTE_MACHINES: T = T {
    ko: "페어링한 원격 기계가 없습니다.",
    en: "No paired remote machines.",
};
/// Title of the machine management dialog.
pub const MANAGE_MACHINES_TITLE: T = T {
    ko: "기계 관리",
    en: "Manage machines",
};
/// Forget button once armed, asking to confirm.
pub const CONFIRM_FORGET: T = T {
    ko: "지우기 확인",
    en: "Confirm remove",
};
/// Button that forgets a paired machine.
pub const FORGET: T = T {
    ko: "지우기",
    en: "Remove",
};
/// Explains what forgetting a machine removes.
pub const FORGET_DETAIL: T = T {
    ko: "페어링 정보와 기기 키를 지웁니다",
    en: "Removes the pairing and the device key",
};

/// Shown when the saved machines cannot be read.
#[must_use]
pub fn machines_not_read(error: &impl Display) -> String {
    pick(
        format!("저장된 기계를 읽지 못했습니다: {error}"),
        format!("Could not read saved machines: {error}"),
    )
}

/// Shown when a paired machine cannot be forgotten.
#[must_use]
pub fn machine_not_removed(error: &impl Display) -> String {
    pick(
        format!("기계를 지우지 못했습니다: {error}"),
        format!("Could not remove the machine: {error}"),
    )
}

// workspace/navigate.rs, notify.rs, settings.rs

/// Machine name shown when no machine is chosen.
pub const NO_MACHINE: T = T {
    ko: "기계 없음",
    en: "No machine",
};
/// Error when an agent is started with no space chosen.
pub const PICK_SPACE_FIRST: T = T {
    ko: "에이전트를 열 공간을 먼저 고르세요.",
    en: "Choose a space for the agent first.",
};

/// Shown when the worktree list cannot be read.
#[must_use]
pub fn worktrees_not_read(error: &impl Display) -> String {
    pick(
        format!("워크트리 목록을 읽지 못했습니다: {error}"),
        format!("Could not read the worktree list: {error}"),
    )
}

// workspace/new_space.rs

/// Confirm button of the system folder dialog.
pub const PICK: T = T {
    ko: "고르기",
    en: "Choose",
};
/// Button that creates the new space.
pub const CREATE: T = T {
    ko: "만들기",
    en: "Create",
};
/// Button that opens the system folder dialog.
pub const PICK_FOLDER: T = T {
    ko: "폴더 고르기",
    en: "Choose folder",
};
/// Label above the new space folder field.
pub const NEW_SPACE_FOLDER: T = T {
    ko: "새 공간 폴더",
    en: "New space folder",
};

// workspace/notify.rs

/// Notification kind: an agent waits for an answer.
pub const PUSH_BLOCKED: T = T {
    ko: "에이전트가 답을 기다릴 때",
    en: "When an agent waits for an answer",
};
/// Notification kind: a decision is needed.
pub const PUSH_DECISION: T = T {
    ko: "결정이 필요할 때",
    en: "When a decision is needed",
};
/// Notification kind: an agent finished.
pub const PUSH_DONE: T = T {
    ko: "에이전트가 끝났을 때",
    en: "When an agent finishes",
};
/// Notification kind: a new Inbox item arrived.
pub const PUSH_INBOX: T = T {
    ko: "Inbox에 새 항목이 올 때",
    en: "When a new item arrives in Inbox",
};
/// Notifications page error when no machine is connected.
pub const PUSH_NOT_CONNECTED: T = T {
    ko: "기계에 연결되어 있지 않아요.",
    en: "Not connected to a machine.",
};
/// Placeholder while a settings page loads.
pub const LOADING: T = T {
    ko: "읽는 중…",
    en: "Loading…",
};
/// Notifications page note when no push gateway is set.
pub const NO_PUSH_GATEWAY: T = T {
    ko: "푸시 게이트웨이가 설정되어 있지 않아 알림이 나가지 않아요. `krill remote push-gateway`로 정합니다.",
    en: "No push gateway is set, so no notifications go out. Set one with `krill remote push-gateway`.",
};
/// Title of the Notifications page and its settings nav row.
pub const NOTIFICATIONS: T = T {
    ko: "알림",
    en: "Notifications",
};
/// Start of the quiet hours.
pub const QUIET_START: T = T {
    ko: "시작",
    en: "Start",
};
/// End of the quiet hours.
pub const QUIET_END: T = T {
    ko: "끝",
    en: "End",
};
/// Switch that turns phone notifications on.
pub const SEND_PHONE_NOTIFICATIONS: T = T {
    ko: "폰 알림 보내기",
    en: "Send phone notifications",
};
/// Switch that turns quiet hours on.
pub const QUIET_HOURS: T = T {
    ko: "방해 금지 시간 (이 기계의 시간대)",
    en: "Do not disturb (this machine's time zone)",
};

/// Shown when the notification settings cannot be read.
#[must_use]
pub fn push_not_read(error: &impl Display) -> String {
    pick(
        format!("알림 설정을 읽지 못했어요 ({error})"),
        format!("Could not read notification settings ({error})"),
    )
}

/// Shown when the notification settings cannot be saved.
#[must_use]
pub fn push_not_saved(error: &impl Display) -> String {
    pick(
        format!("알림 설정을 저장하지 못했어요 ({error})"),
        format!("Could not save notification settings ({error})"),
    )
}

/// Shown when `machine`'s daemon cannot send phone notifications.
#[must_use]
pub fn push_unsupported(machine: &str) -> String {
    pick(
        format!(
            "{machine}의 데몬은 폰 알림을 보내지 않아요. 폰 알림은 macOS·Linux 데몬에서만 됩니다."
        ),
        format!(
            "The daemon on {machine} does not send phone notifications. Only macOS and Linux daemons do."
        ),
    )
}

/// Names the push gateway notifications go through.
#[must_use]
pub fn push_gateway(url: &str) -> String {
    pick(
        format!("푸시 게이트웨이: {url}"),
        format!("Push gateway: {url}"),
    )
}

/// Explains where the notification settings apply and are kept.
#[must_use]
pub fn push_scope(machine: &str) -> String {
    pick(
        format!("{machine}에 등록된 모든 폰에 적용되고 {machine}에 저장됩니다."),
        format!("Applies to every phone registered with {machine} and is saved on {machine}."),
    )
}

// workspace/overlay.rs

/// Placeholder of the command palette.
pub const PALETTE_PLACEHOLDER: T = T {
    ko: "명령 입력…",
    en: "Type a command…",
};
/// Placeholder of the go-to picker.
pub const GO_TO_PLACEHOLDER: T = T {
    ko: "탭, 공간, 에이전트로 이동…",
    en: "Go to a tab, space or agent…",
};
/// Detail of the toast for a blocked agent.
pub const BLOCKED_TOAST_DETAIL: T = T {
    ko: "누르면 그 에이전트로 갑니다",
    en: "Click to go to the agent",
};

/// Title of the toast for an agent that needs attention.
#[must_use]
pub fn blocked_toast(title: &str) -> String {
    pick(
        format!("확인 필요 · {title}"),
        format!("Needs attention · {title}"),
    )
}

/// Number of picker results.
#[must_use]
pub fn result_count(count: usize) -> String {
    pick(
        format!("결과 {count}개"),
        if count == 1 {
            "1 result".to_owned()
        } else {
            format!("{count} results")
        },
    )
}

// workspace/settings.rs

/// Restore policy that keeps the phone size.
pub const KEEP_PHONE_SIZE: T = T {
    ko: "폰 크기 유지",
    en: "Keep phone size",
};
/// Explains the policy that keeps the phone size.
pub const KEEP_PHONE_SIZE_DETAIL: T = T {
    ko: "직접 되돌릴 때까지 데스크톱 터미널은 좁은 채로 있고, 칸 위에 되돌리는 버튼이 보여요",
    en: "Desktop terminals stay narrow until you restore them; a restore button shows above the pane",
};
/// Failure prefix when the restore policy cannot be read.
pub const POLICY_NOT_READ: T = T {
    ko: "복원 설정을 읽지 못했습니다",
    en: "Could not read the restore setting",
};
/// Failure prefix when the restore policy cannot be changed.
pub const POLICY_NOT_SAVED: T = T {
    ko: "복원 설정을 바꾸지 못했습니다",
    en: "Could not change the restore setting",
};
/// Failure prefix when one terminal cannot return to desktop size.
pub const RECLAIM_FAILED: T = T {
    ko: "데스크톱 크기로 되돌리지 못했습니다",
    en: "Could not restore the desktop size",
};
/// Failure prefix when phone sizes cannot all be restored.
pub const RESTORE_ALL_FAILED: T = T {
    ko: "폰 크기를 모두 되돌리지 못했습니다",
    en: "Could not restore all phone sizes",
};
/// Error when a size action runs without a daemon.
pub const RETRY_WHEN_CONNECTED: T = T {
    ko: "데몬에 연결되면 다시 시도하세요.",
    en: "Try again once the daemon is connected.",
};
/// Settings nav row: General.
pub const GENERAL: T = T {
    ko: "일반",
    en: "General",
};
/// Settings nav row and title: AI usage.
pub const AI_USAGE: T = T {
    ko: "AI 사용량",
    en: "AI usage",
};
/// Settings nav row and title: Daemons.
pub const DAEMONS: T = T {
    ko: "데몬",
    en: "Daemons",
};
/// Settings page of the language servers.
pub const LANGUAGE_SERVERS: T = T {
    ko: "언어 서버",
    en: "Language servers",
};
/// Note on the Language servers page.
pub const LANGUAGE_SERVERS_NOTE: T = T {
    ko: "연결한 기계에서 도는 언어 서버예요. 파일을 열면 켜지고, 열린 파일 없이 10분이 지나면 꺼져요. 동시에 3개까지 켜 두고, 끈 서버는 다음 요청 때 다시 켜져요.",
    en: "Language servers on the connected machine. They start when a file opens and stop after 10 idle minutes with no open file; at most 3 run at once, and a stopped server starts again on the next request.",
};
/// Shown when no language server runs.
pub const NO_SERVERS: T = T {
    ko: "켜진 언어 서버가 없어요",
    en: "No language server is running",
};
/// Button that reads the server list again.
pub const REFRESH: T = T {
    ko: "새로 고침",
    en: "Refresh",
};
/// Button that stops a language server.
pub const STOP_SERVER: T = T {
    ko: "끄기",
    en: "Stop",
};
/// State of a language whose server is not installed.
pub const NOT_INSTALLED: T = T {
    ko: "설치되지 않음",
    en: "Not installed",
};
/// Prefix of a failed status read.
pub const SERVERS_NOT_READ: T = T {
    ko: "언어 서버 상태를 읽지 못했어요",
    en: "Could not read the language servers",
};
/// Prefix of a failed stop.
pub const SERVER_NOT_STOPPED: T = T {
    ko: "언어 서버를 끄지 못했어요",
    en: "Could not stop the language server",
};
/// Server state: initializing.
pub const SERVER_STARTING: T = T {
    ko: "켜는 중",
    en: "Starting",
};
/// Server state: ready.
pub const SERVER_RUNNING: T = T {
    ko: "실행 중",
    en: "Running",
};
/// Server state: waiting to start again after it exited.
pub const SERVER_RESTARTING: T = T {
    ko: "다시 켜는 중",
    en: "Restarting",
};
/// Server state: gave up restarting.
pub const SERVER_FAILED: T = T {
    ko: "실패",
    en: "Failed",
};
/// Server state: shutting down.
pub const SERVER_STOPPING: T = T {
    ko: "끄는 중",
    en: "Stopping",
};

/// How to install a missing language server.
#[must_use]
pub fn install_with(command: &str) -> String {
    pick(format!("설치: {command}"), format!("Install: {command}"))
}

/// Memory of a language server and its subprocesses, in whole megabytes.
#[must_use]
pub fn server_memory(bytes: u64) -> String {
    let megabytes = bytes / (1024 * 1024);
    pick(
        format!("메모리 {megabytes} MB"),
        format!("{megabytes} MB memory"),
    )
}

/// When a language server was last used.
#[must_use]
pub fn used_ago(minutes: i64) -> String {
    if minutes <= 0 {
        return pick("방금 사용".to_owned(), "Used just now".to_owned());
    }
    pick(
        format!("{minutes}분 전 사용"),
        format!("Used {minutes} min ago"),
    )
}

/// Title of the settings panel.
pub const SETTINGS: T = T {
    ko: "설정",
    en: "Settings",
};
/// Button that restores every pane left at a phone size.
pub const RESTORE_ALL_SIZES: T = T {
    ko: "폰 크기로 남은 칸 모두 되돌리기",
    en: "Restore all phone-sized panes",
};
/// Heading of the phone size restore section.
pub const PHONE_SIZE_RESTORE: T = T {
    ko: "폰 크기 복원",
    en: "Phone size restore",
};
/// Explains where the usage limits come from.
pub const USAGE_NOTE: T = T {
    ko: "연결한 기계에서 본 구독 한도예요. Claude는 Claude Code 상태줄, Codex는 세션 기록에서 읽습니다.",
    en: "Subscription limits as seen on the connected machine. Claude is read from the Claude Code status line, Codex from session logs.",
};
/// State of the shown machine on the Daemons page.
pub const CONNECTED: T = T {
    ko: "연결됨",
    en: "Connected",
};
/// Explains the Daemons page.
pub const DAEMONS_NOTE: T = T {
    ko: "이 창이 연결할 기계를 고릅니다.",
    en: "Choose the machine this window connects to.",
};
/// Detail of the local machine on the Daemons page.
pub const LOCAL_DAEMON: T = T {
    ko: "이 컴퓨터의 데몬",
    en: "Daemon on this computer",
};

/// Policy that restores the desktop size after `minutes`.
#[must_use]
pub fn restore_after(minutes: impl Display) -> String {
    pick(
        format!("{minutes}분 뒤 복원"),
        format!("Restore in {minutes} min"),
    )
}

/// Explains the policy that restores after `minutes`.
#[must_use]
pub fn restore_after_detail(minutes: impl Display) -> String {
    pick(
        format!("폰이 떠나고 {minutes}분 뒤에 데스크톱이 원래 크기로 돌아와요"),
        format!("{minutes} min after the phone leaves, the desktop returns to its size"),
    )
}

/// Explains phone size and where the restore policy is kept.
#[must_use]
pub fn phone_size_note(machine: &str) -> String {
    pick(
        format!(
            "폰 크기는 데스크톱 터미널을 폰 화면에 맞춰 줄인 크기예요. 폰이 떠난 뒤 어떻게 할지 정합니다. {machine}에 저장됩니다."
        ),
        format!(
            "Phone size shrinks desktop terminals to fit the phone screen. Choose what happens after the phone leaves. Saved on {machine}."
        ),
    )
}

/// Share of a usage window already used.
#[must_use]
pub fn percent_used(percent: impl Display) -> String {
    pick(format!("{percent}% 사용"), format!("{percent}% used"))
}

/// Marks the default restore policy.
#[must_use]
pub fn default_policy(label: &str) -> String {
    pick(format!("{label} · 기본"), format!("{label} · Default"))
}

// fleet.rs

/// Name of the local machine.
pub const THIS_COMPUTER: T = T {
    ko: "이 컴퓨터",
    en: "This computer",
};
/// Name of the local machine inside a sentence.
pub const THIS_COMPUTER_IN_SENTENCE: T = T {
    ko: "이 컴퓨터",
    en: "this computer",
};
/// Device name offered when the computer name is unknown.
pub const DEFAULT_DEVICE_NAME: T = T {
    ko: "krill 데스크톱",
    en: "krill desktop",
};
/// Pairing error: the address is malformed.
pub const PAIR_INVALID_URI: T = T {
    ko: "페어링 주소가 올바르지 않습니다. krill remote pair로 받은 주소를 그대로 붙여 넣으세요.",
    en: "The pairing address is not valid. Paste the address from krill remote pair as is.",
};
/// Pairing error: the daemon does not know the offer.
pub const PAIR_UNKNOWN_OFFER: T = T {
    ko: "데몬이 이 페어링 주소를 모릅니다. 새 주소를 받아 다시 시도하세요.",
    en: "The daemon does not know this pairing address. Get a new one and try again.",
};
/// Pairing error: the device name was refused.
pub const PAIR_INVALID_DEVICE_NAME: T = T {
    ko: "기기 이름을 확인하고 다시 시도하세요.",
    en: "Check the device name and try again.",
};
/// Pairing error: the address was already used.
pub const PAIR_USED: T = T {
    ko: "이미 쓴 페어링 주소입니다. 새 주소를 받아 다시 시도하세요.",
    en: "This pairing address was already used. Get a new one and try again.",
};
/// Pairing error: the address expired.
pub const PAIR_EXPIRED: T = T {
    ko: "페어링 주소의 유효 시간이 지났습니다. 새 주소를 받아 다시 시도하세요.",
    en: "The pairing address has expired. Get a new one and try again.",
};
/// Pairing error: too many attempts.
pub const PAIR_RATE_LIMITED: T = T {
    ko: "시도가 너무 많습니다. 잠시 뒤 다시 시도하세요.",
    en: "Too many attempts. Try again in a moment.",
};
/// Pairing error: the daemon could not be reached.
pub const PAIR_UNREACHABLE: T = T {
    ko: "데몬에 연결하지 못했습니다. 주소와 네트워크를 확인하세요.",
    en: "Could not reach the daemon. Check the address and the network.",
};
/// Pairing error: registered with the daemon but not saved locally.
pub const PAIR_NOT_SAVED: T = T {
    ko: "데몬에는 등록했지만 이 컴퓨터에 저장하지 못했습니다. 저장 폴더 권한을 확인하세요.",
    en: "Registered with the daemon but could not save on this computer. Check the folder's permissions.",
};

// daemon.rs

/// Failure prefix when the session paths cannot be resolved.
pub const SESSION_PATHS_FAILED: T = T {
    ko: "krill 세션 경로를 찾지 못했습니다",
    en: "Could not find the krill session paths",
};
/// Failure prefix when the daemon cannot be reached.
pub const DAEMON_CONNECT_FAILED: T = T {
    ko: "krill 데몬에 연결하지 못했습니다",
    en: "Could not connect to the krill daemon",
};
/// Failure prefix when a daemon request fails.
pub const DAEMON_REQUEST_FAILED: T = T {
    ko: "krill 데몬 요청이 실패했습니다",
    en: "krill daemon request failed",
};
/// Failure prefix when a terminal cannot be attached.
pub const ATTACH_FAILED: T = T {
    ko: "터미널에 연결하지 못했습니다",
    en: "Could not attach to the terminal",
};
