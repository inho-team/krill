//! Strings of the chat view, agents and usage meter.

use std::fmt::Display;

use super::{Lang, T, lang, pick};

// chat_view.rs

/// Placeholder of the reply field.
pub const REPLY_PLACEHOLDER: T = T {
    ko: "답장 입력… (Shift+Enter 줄바꿈)",
    en: "Reply… (Shift+Enter for a new line)",
};
/// Note above the oldest row when older rows were dropped to save memory.
pub const OLDER_CAPPED: T = T {
    ko: "더 이전 대화는 메모리 한도로 숨겼어요. 터미널로 보면 전체를 볼 수 있어요.",
    en: "Older messages are hidden to save memory. Open the terminal to see everything.",
};
/// Button above the oldest row that loads older rows.
pub const LOAD_EARLIER: T = T {
    ko: "이전 대화 불러오기",
    en: "Load earlier messages",
};
/// Shown while older rows load.
pub const LOADING_EARLIER: T = T {
    ko: "이전 대화를 불러오는 중…",
    en: "Loading earlier messages…",
};

/// Shown when older rows failed to load; clicking retries.
#[must_use]
pub fn earlier_failed(error: &str) -> String {
    pick(
        format!("이전 대화를 불러오지 못했어요 ({error}) · 다시 시도"),
        format!("Could not load earlier messages ({error}) · Retry"),
    )
}

/// Status line of a conversation with no rows yet.
pub const NO_MESSAGES: T = T {
    ko: "아직 대화가 없어요.",
    en: "No messages yet.",
};
/// Status line while the conversation loads.
pub const LOADING_CHAT: T = T {
    ko: "대화를 불러오는 중…",
    en: "Loading conversation…",
};

/// Status line when the conversation could not be fetched.
#[must_use]
pub fn chat_failed(error: &str) -> String {
    pick(
        format!("대화를 받지 못했어요 ({error})"),
        format!("Could not load the conversation ({error})"),
    )
}

/// Button that reconnects a failed conversation.
pub const RECONNECT: T = T {
    ko: "다시 연결",
    en: "Reconnect",
};
/// Marks a row whose text was cut short.
pub const TRUNCATED: T = T {
    ko: "(일부 생략)",
    en: "(truncated)",
};
/// Name of a tool result that carries no tool name.
pub const RESULT: T = T {
    ko: "결과",
    en: "Result",
};
/// Error when the transcript changed under the view.
pub const STALE_HISTORY: T = T {
    ko: "대화 기록이 바뀌었어요",
    en: "The conversation history changed",
};
/// Error when the session has no transcript.
pub const NO_TRANSCRIPT: T = T {
    ko: "이 세션의 대화 기록을 찾지 못했어요",
    en: "Could not find this session's conversation history",
};
/// Error when the daemon answered too late.
pub const TIMEOUT: T = T {
    ko: "응답이 늦어요",
    en: "The response is taking too long",
};
/// Error when the terminal is briefly unavailable.
pub const UNAVAILABLE: T = T {
    ko: "터미널을 잠시 쓸 수 없어요",
    en: "The terminal is unavailable for now",
};

// chat_view/reply.rs

/// Refusal of a reply over the size limit.
pub const REPLY_TOO_LONG: T = T {
    ko: "답장은 16 KiB까지 보낼 수 있어요",
    en: "Replies can be up to 16 KiB",
};
/// Refusal of a reply while a prompt card waits for an answer.
pub const ANSWER_CARD_FIRST: T = T {
    ko: "위 카드에서 먼저 답해 주세요.",
    en: "Answer the card above first.",
};
/// Refusal of a reply while the previous one is still being sent.
pub const STILL_SENDING: T = T {
    ko: "앞의 답장을 보내는 중이에요",
    en: "Still sending the previous reply",
};
/// Notice when the prompt's options changed before the answer arrived.
pub const OPTIONS_CHANGED: T = T {
    ko: "선택지가 바뀌었어요",
    en: "The options changed",
};

/// Notice when a prompt answer could not be sent.
#[must_use]
pub fn send_failed(error: &dyn Display) -> String {
    pick(
        format!("보내지 못했어요 ({error})"),
        format!("Could not send ({error})"),
    )
}

/// Notice when the stop request could not be sent.
#[must_use]
pub fn stop_failed(error: &dyn Display) -> String {
    pick(
        format!("중지를 보내지 못했어요 ({error})"),
        format!("Could not send stop ({error})"),
    )
}

/// Button that interrupts the agent.
pub const STOP: T = T {
    ko: "중지",
    en: "Stop",
};
/// Button that sends the reply.
pub const SEND: T = T {
    ko: "보내기",
    en: "Send",
};
/// Shown on a prompt card whose options could not be read.
pub const OPTIONS_UNREADABLE: T = T {
    ko: "선택지를 읽지 못했어요. 터미널로 보기에서 답해 주세요.",
    en: "Could not read the options. Answer in the terminal view.",
};
/// Button that puts a prompt card off.
pub const LATER: T = T {
    ko: "나중에",
    en: "Later",
};
/// Button that sends an unsent reply again.
pub const RESEND: T = T {
    ko: "다시 보내기",
    en: "Resend",
};
/// Button that copies an unsent reply.
pub const COPY: T = T {
    ko: "복사",
    en: "Copy",
};
/// Button that drops an unsent reply.
pub const FORGET: T = T {
    ko: "지우기",
    en: "Discard",
};
/// Warning under a reply whose delivery is unknown.
pub const CHECK_BEFORE_RESEND: T = T {
    ko: "다시 보내기 전에 터미널에 입력된 내용이 있는지 확인하세요.",
    en: "Before resending, check whether the terminal already has the input.",
};

// chat.rs

/// Delivery state: the reply is on its way.
pub const DELIVERY_SENDING: T = T {
    ko: "보내는 중…",
    en: "Sending…",
};
/// Delivery state: whether the reply arrived is unknown.
pub const DELIVERY_UNCONFIRMED: T = T {
    ko: "전송 여부를 확인하지 못했어요",
    en: "Could not confirm delivery",
};
/// Delivery state: the daemon refused the reply.
pub const DELIVERY_REJECTED: T = T {
    ko: "메시지를 보내지 못했어요",
    en: "Could not send the message",
};
/// Delivery state: the terminal's input queue was full.
pub const DELIVERY_QUEUE_FULL: T = T {
    ko: "터미널 입력 대기열이 가득 찼어요",
    en: "The terminal input queue is full",
};
/// Delivery state: the terminal no longer takes input.
pub const DELIVERY_CLOSED: T = T {
    ko: "터미널 입력이 닫혔어요",
    en: "The terminal input is closed",
};
/// Delivery state: writing to the terminal failed.
pub const DELIVERY_WRITE_FAILED: T = T {
    ko: "터미널에 메시지를 쓰지 못했어요",
    en: "Could not write the message to the terminal",
};

// agents.rs

/// Group of agents that belong to no space.
pub const UNPLACED: T = T {
    ko: "배치 안 됨",
    en: "Unassigned",
};
/// Agent state badge: working.
pub const STATE_WORKING: T = T {
    ko: "작업 중",
    en: "Working",
};
/// Agent state badge: waiting for the user.
pub const STATE_BLOCKED: T = T {
    ko: "확인 필요",
    en: "Needs input",
};
/// Agent state badge: finished.
pub const STATE_DONE: T = T {
    ko: "완료",
    en: "Done",
};
/// Agent state badge: idle.
pub const STATE_IDLE: T = T {
    ko: "유휴",
    en: "Idle",
};

// meter_model.rs

/// Name of a one-week usage window.
pub const WINDOW_WEEK: T = T {
    ko: "주간",
    en: "Weekly",
};
/// Name of a one-day usage window.
pub const WINDOW_DAY: T = T {
    ko: "하루",
    en: "Daily",
};

/// Name of a usage window lasting whole days.
#[must_use]
pub fn window_days(days: u32) -> String {
    pick(format!("{days}일"), format!("{days}-day"))
}

/// Name of a usage window lasting whole hours.
#[must_use]
pub fn window_hours(hours: u32) -> String {
    pick(format!("{hours}시간"), format!("{hours}-hour"))
}

/// Name of a usage window lasting minutes.
#[must_use]
pub fn window_minutes(minutes: u32) -> String {
    pick(format!("{minutes}분"), format!("{minutes}-min"))
}

/// Shown when a usage window resets within a minute.
pub const RESETS_SOON: T = T {
    ko: "곧 초기화",
    en: "Resets soon",
};

/// Says a usage window resets in `days`, `hours` and `minutes`; zero parts are left out.
#[must_use]
pub fn resets_after(days: u64, hours: u64, minutes: u64) -> String {
    match lang() {
        Lang::Ko => match (days, hours) {
            (0, 0) => format!("{minutes}분 뒤 초기화"),
            (0, _) => format!("{hours}시간 {minutes}분 뒤 초기화"),
            (_, 0) => format!("{days}일 뒤 초기화"),
            _ => format!("{days}일 {hours}시간 뒤 초기화"),
        },
        Lang::En => match (days, hours) {
            (0, 0) => format!("Resets in {minutes} min"),
            (0, _) => format!("Resets in {hours} h {minutes} min"),
            (_, 0) => format!("Resets in {days} d"),
            _ => format!("Resets in {days} d {hours} h"),
        },
    }
}

/// Limits missing: no report yet.
pub const LIMIT_NO_REPORT: T = T {
    ko: "아직 보고가 없어요. Claude Code를 한 번 실행하면 보입니다.",
    en: "No report yet. Run Claude Code once to see it.",
};
/// Limits missing: Claude Code did not report them.
pub const LIMIT_REPORT_UNAVAILABLE: T = T {
    ko: "Claude Code가 한도를 알려 주지 않았어요.",
    en: "Claude Code did not report its limits.",
};
/// Limits missing: recent Codex logs carry none.
pub const LIMIT_NO_LOG_LIMITS: T = T {
    ko: "최근 Codex 기록에 한도가 없어요.",
    en: "Recent Codex logs have no limits.",
};
/// Limits missing: the Codex logs could not be read.
pub const LIMIT_LOG_UNREADABLE: T = T {
    ko: "Codex 기록을 읽지 못했어요.",
    en: "Could not read the Codex logs.",
};
/// Limits missing: the account details could not be read.
pub const LIMIT_SOURCE_UNREADABLE: T = T {
    ko: "계정 정보를 읽지 못했어요.",
    en: "Could not read the account details.",
};
/// Limits stale: every window seen last has passed.
pub const LIMIT_EXPIRED: T = T {
    ko: "마지막으로 본 한도가 모두 지났어요.",
    en: "All limits seen last have expired.",
};
/// Sleep prevention chip: it failed.
pub const POWER_FAILED: T = T {
    ko: "잠자기 방지 실패",
    en: "Sleep prevention failed",
};
/// Sleep prevention chip: sleep is allowed.
pub const POWER_OFF: T = T {
    ko: "잠자기 허용",
    en: "Sleep allowed",
};
/// Sleep prevention chip: always awake.
pub const POWER_ON: T = T {
    ko: "늘 깨어 있음",
    en: "Always awake",
};

/// Sleep prevention chip: awake while `working` agents run.
#[must_use]
pub fn power_agents(working: u32) -> String {
    pick(
        format!("깨어 있음 · 에이전트 {working}"),
        format!("Awake · {working} agents"),
    )
}

/// Sleep prevention chip: awake only while agents work, none working now.
pub const POWER_AGENT_IDLE: T = T {
    ko: "에이전트 작업 때 깨어 있음",
    en: "Awake while agents work",
};

/// Status bar label counting remote connections.
#[must_use]
pub fn remote(connections: u32) -> String {
    pick(
        format!("원격 {connections}"),
        format!("Remote {connections}"),
    )
}
