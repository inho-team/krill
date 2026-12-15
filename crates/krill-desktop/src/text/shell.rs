//! Strings of the window frame: sidebar, panes, picker, keys and status bar.

use std::fmt::Display;

use super::{Lang, T, lang, pick};

// sidebar.rs

/// Sidebar tab listing running agents.
pub const AGENTS_TAB: T = T {
    ko: "에이전트",
    en: "Agents",
};
/// Sidebar tab listing spaces.
pub const SPACES_TAB: T = T {
    ko: "공간",
    en: "Spaces",
};
/// Sidebar hint when no agent runs.
pub const NO_AGENTS: T = T {
    ko: "실행 중인 에이전트가 없습니다.",
    en: "No agents running.",
};
/// Sidebar section heading above the terminal list.
pub const TERMINALS_SECTION: T = T {
    ko: "터미널",
    en: "Terminals",
};
/// Sidebar hint when the repository has no managed worktrees.
pub const NO_WORKTREES: T = T {
    ko: "관리 워크트리가 없습니다.",
    en: "No managed worktrees.",
};
/// Sidebar worktree row note when a space already uses the worktree.
pub const HAS_SPACE: T = T {
    ko: "공간 있음",
    en: "Has a space",
};

/// Sidebar heading over the worktrees of `repo`.
#[must_use]
pub fn repo_worktrees(repo: &str) -> String {
    pick(format!("{repo} 워크트리"), format!("{repo} worktrees"))
}

// pane.rs

/// Pane header of a pane without a terminal.
pub const EMPTY_PANE: T = T {
    ko: "빈 칸",
    en: "Empty pane",
};
/// Pane strip while the phone drives the terminal size and input.
pub const PHONE_DRIVING: T = T {
    ko: "폰이 조작 중이에요 · 데스크톱 입력은 멈췄어요",
    en: "Phone is in control · desktop input paused",
};
/// Pane strip button that takes control back from the phone.
pub const RECLAIM: T = T {
    ko: "되찾기",
    en: "Take back",
};
/// Pane strip while the terminal keeps the phone's size.
pub const PHONE_SIZED: T = T {
    ko: "폰 크기로 맞춰져 있어요",
    en: "Sized to the phone",
};
/// Pane strip button that restores this terminal to desktop size.
pub const DESKTOP_SIZE: T = T {
    ko: "데스크톱 크기로",
    en: "Desktop size",
};
/// Pane strip button that restores every terminal of this computer to desktop size.
pub const RESTORE_ALL: T = T {
    ko: "이 컴퓨터 전부 데스크톱 크기로",
    en: "Restore all on this computer",
};
/// Pane mode button that switches from the chat to the raw terminal.
pub const SHOW_TERMINAL: T = T {
    ko: "터미널로 보기",
    en: "View terminal",
};
/// Pane mode button that switches from the raw terminal to the chat.
pub const SHOW_CHAT: T = T {
    ko: "대화로 보기",
    en: "View chat",
};

// picker.rs

/// Palette section of recently run commands.
pub const GROUP_RECENT: T = T {
    ko: "최근",
    en: "Recent",
};
/// Palette section of tabs.
pub const GROUP_TAB: T = T {
    ko: "탭",
    en: "Tabs",
};
/// Palette section of panes.
pub const GROUP_PANE: T = T {
    ko: "칸",
    en: "Panes",
};
/// Palette section of spaces.
pub const GROUP_SPACE: T = T {
    ko: "공간",
    en: "Spaces",
};
/// Palette section of agents.
pub const GROUP_AGENT: T = T {
    ko: "에이전트",
    en: "Agents",
};
/// Palette section of app commands.
pub const GROUP_APP: T = T {
    ko: "앱",
    en: "App",
};
/// Palette command that opens the Go to picker.
pub const GO_TO: T = T {
    ko: "이동…",
    en: "Go to…",
};
/// Palette and picker command that opens a new tab.
pub const NEW_TAB: T = T {
    ko: "새 탭",
    en: "New tab",
};
/// Palette and picker command that adds a new space.
pub const NEW_SPACE: T = T {
    ko: "새 공간",
    en: "New space",
};
/// Palette command that folds or unfolds the sidebar.
pub const TOGGLE_SIDEBAR: T = T {
    ko: "사이드바 접기·펴기",
    en: "Toggle sidebar",
};
/// Palette command that opens settings.
pub const SETTINGS: T = T {
    ko: "설정…",
    en: "Settings…",
};

/// Go to picker row that reveals `hidden` quiet spaces.
#[must_use]
pub fn more_quiet_spaces(hidden: usize) -> String {
    match lang() {
        Lang::Ko => format!("조용한 공간 {hidden}개 더 보기"),
        Lang::En if hidden == 1 => "Show 1 more quiet space".to_owned(),
        Lang::En => format!("Show {hidden} more quiet spaces"),
    }
}

// model.rs

/// Default tab title when the tab has no title and no terminal.
pub const TERMINAL: T = T {
    ko: "터미널",
    en: "Terminal",
};

/// Default name of terminal `id`, used in titles and the palette.
#[must_use]
pub fn terminal_name(id: impl Display) -> String {
    pick(format!("터미널 {id}"), format!("Terminal {id}"))
}

/// Pane note for a terminal that exited with `code`.
#[must_use]
pub fn exited_with_code(code: impl Display) -> String {
    pick(format!("완료 (코드 {code})"), format!("Done (code {code})"))
}

/// Pane note for a terminal ended by `signal`.
#[must_use]
pub fn exited_with_signal(signal: impl Display) -> String {
    pick(
        format!("완료 (신호 {signal})"),
        format!("Done (signal {signal})"),
    )
}

// top_bar.rs

/// Top bar badge counting `count` agents that wait for the user.
#[must_use]
pub fn needs_you(count: usize) -> String {
    pick(format!("확인 필요 {count}"), format!("Needs input {count}"))
}

// status_bar.rs

/// Status bar state while connected to the daemon.
pub const CONNECTED: T = T {
    ko: "연결됨",
    en: "Connected",
};
/// Status bar state while connecting to the daemon.
pub const CONNECTING: T = T {
    ko: "연결 중",
    en: "Connecting",
};
/// Status bar state while reconnecting to the daemon.
pub const RECONNECTING: T = T {
    ko: "다시 연결 중",
    en: "Reconnecting",
};

/// Status bar label counting `running` terminals.
#[must_use]
pub fn running_terminals(running: usize) -> String {
    pick(format!("터미널 {running}"), format!("Terminals {running}"))
}

// terminal_view.rs

/// Terminal notice after the terminal ended for `reason`.
#[must_use]
pub fn terminal_ended(reason: impl Display) -> String {
    pick(
        format!("터미널이 종료되었습니다: {reason}"),
        format!("Terminal exited: {reason}"),
    )
}

// input.rs

/// Terminal notice when the queue of typed input is full.
pub const INPUT_BACKED_UP: T = T {
    ko: "입력이 밀려 있어 일부를 보내지 못했습니다.",
    en: "Input is backed up; some of it was not sent.",
};
/// Terminal notice when the input writer has stopped.
pub const INPUT_DISCONNECTED: T = T {
    ko: "입력 연결이 끊겼습니다.",
    en: "Input connection lost.",
};

/// Terminal notice when input could not be delivered.
#[must_use]
pub fn input_not_sent(error: impl Display) -> String {
    pick(
        format!("입력을 보내지 못했습니다: {error}"),
        format!("Could not send input: {error}"),
    )
}

// actions.rs

/// New space field error when the typed folder is not absolute.
pub const NEED_ABSOLUTE_PATH: T = T {
    ko: "절대 경로를 입력하세요",
    en: "Enter an absolute path",
};
/// Error when the layout changed elsewhere before an edit was saved.
pub const LAYOUT_CONFLICT: T = T {
    ko: "레이아웃이 다른 곳에서 바뀌었습니다. 다시 시도하세요.",
    en: "The layout changed elsewhere. Try again.",
};

/// Error when a layout action failed for `error`.
#[must_use]
pub fn action_failed(error: impl Display) -> String {
    pick(
        format!("작업에 실패했습니다: {error}"),
        format!("Action failed: {error}"),
    )
}

/// Notice that `count` closed terminals are still ending.
#[must_use]
pub fn terminals_still_closing(count: usize) -> String {
    match lang() {
        Lang::Ko => format!("터미널 {count}개가 아직 종료 중입니다"),
        Lang::En if count == 1 => "1 terminal is still closing".to_owned(),
        Lang::En => format!("{count} terminals are still closing"),
    }
}
