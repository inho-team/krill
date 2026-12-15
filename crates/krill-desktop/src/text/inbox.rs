//! Strings of the Inbox tab: the item list, item details, and the reviews.

use std::fmt::Display;

use super::{T, pick};

/// Title of the Inbox tab and its list.
pub const TITLE: T = T {
    ko: "Inbox",
    en: "Inbox",
};
/// Palette command that opens the Inbox.
pub const OPEN: T = T {
    ko: "Inbox 열기",
    en: "Open Inbox",
};
/// Toggle that lists finished items too.
pub const SHOW_DONE: T = T {
    ko: "완료 보기",
    en: "Show done",
};
/// Toggle that hides finished items again.
pub const HIDE_DONE: T = T {
    ko: "완료 숨기기",
    en: "Hide done",
};
/// The list is being read.
pub const LOADING: T = T {
    ko: "Inbox를 불러오고 있어요",
    en: "Loading the Inbox…",
};
/// No open items.
pub const EMPTY: T = T {
    ko: "열린 항목이 없어요",
    en: "Nothing waiting for you",
};
/// No items at all, finished ones included.
pub const EMPTY_ALL: T = T {
    ko: "항목이 없어요",
    en: "No items",
};
/// Nothing chosen on the right yet.
pub const PICK_ONE: T = T {
    ko: "왼쪽에서 항목을 고르세요",
    en: "Choose an item on the left",
};
/// Opening the Inbox needs a space for its tab.
pub const NO_SPACE: T = T {
    ko: "Inbox를 열 공간이 없어요. 공간을 먼저 만드세요",
    en: "There is no space to open the Inbox in. Create a space first",
};
/// The item details are being read.
pub const ITEM_LOADING: T = T {
    ko: "항목을 불러오고 있어요",
    en: "Loading the item…",
};
/// Button that marks an item done.
pub const DONE: T = T {
    ko: "완료",
    en: "Done",
};
/// Mark of a finished item.
pub const DONE_MARK: T = T {
    ko: "완료했어요",
    en: "Done",
};
/// Mark of an item that waits for a review below.
pub const NEEDS_REVIEW: T = T {
    ko: "검토가 필요해요",
    en: "Needs your review",
};
/// Retry button after a failed read.
pub const RETRY: T = T {
    ko: "다시 읽기",
    en: "Retry",
};
/// Button that cancels a confirmation.
pub const CANCEL: T = T {
    ko: "취소",
    en: "Cancel",
};
/// Button that refreshes the list.
pub const REFRESH: T = T {
    ko: "새로 고침",
    en: "Refresh",
};

// Kinds of items.

/// A bot notification.
pub const KIND_NOTIFY: T = T {
    ko: "알림",
    en: "Notice",
};
/// A ticket became blocked.
pub const KIND_TICKET_BLOCKED: T = T {
    ko: "티켓 막힘",
    en: "Ticket blocked",
};
/// A ticket was handed to the user.
pub const KIND_TICKET_TO_ME: T = T {
    ko: "나에게 온 티켓",
    en: "Ticket for you",
};
/// An agenda reminder.
pub const KIND_REMINDER: T = T {
    ko: "일정",
    en: "Reminder",
};
/// A job run failed.
pub const KIND_JOB_FAILED: T = T {
    ko: "작업 실패",
    en: "Job failed",
};
/// A job was turned off after failing again and again.
pub const KIND_JOB_DISABLED: T = T {
    ko: "작업 꺼짐",
    en: "Job turned off",
};
/// A job could not run.
pub const KIND_JOB_BLOCKED: T = T {
    ko: "작업 못 함",
    en: "Job blocked",
};
/// A message between bots went too far.
pub const KIND_HOP_REFUSED: T = T {
    ko: "봇 메시지 멈춤",
    en: "Bot message stopped",
};
/// Environment variables are missing.
pub const KIND_ENV_MISSING: T = T {
    ko: "환경 변수 없음",
    en: "Missing variables",
};
/// A wiki change batch waits for review.
pub const KIND_WIKI_BATCH: T = T {
    ko: "위키 묶음",
    en: "Wiki batch",
};
/// Some wiki changes conflicted.
pub const KIND_WIKI_CONFLICT: T = T {
    ko: "위키 충돌",
    en: "Wiki conflict",
};
/// Bot memory proposals wait for review.
pub const KIND_BOT_MEMORY: T = T {
    ko: "봇 메모리",
    en: "Bot memory",
};
/// A bot memory file is broken.
pub const KIND_BOT_MEMORY_BROKEN: T = T {
    ko: "봇 메모리 깨짐",
    en: "Bot memory broken",
};
/// Questions wait for the user's answers.
pub const KIND_DECISION: T = T {
    ko: "결정",
    en: "Decision",
};

// Replica edits.

/// Keeps the local wiki edit the owner rejected.
pub const EDIT_KEEP: T = T {
    ko: "계속 보관",
    en: "Keep my edit",
};
/// Restores the owner's version of the file.
pub const EDIT_REVERT: T = T {
    ko: "주인 쪽 내용으로 되돌리기",
    en: "Restore the owner's version",
};
/// Asks before restoring the owner's version.
pub const EDIT_REVERT_CONFIRM: T = T {
    ko: "편집한 파일을 주인 쪽 내용으로 되돌릴까요? 내 편집은 사라져요",
    en: "Restore the owner's version of the file? Your edit will be lost",
};
/// The local edit was kept.
pub const EDIT_KEPT: T = T {
    ko: "내 편집을 그대로 두었어요",
    en: "Kept your edit",
};
/// The owner's version was restored.
pub const EDIT_REVERTED: T = T {
    ko: "주인 쪽 내용으로 되돌렸어요",
    en: "Restored the owner's version",
};

// Wiki batches.

/// The batch is being read.
pub const BATCH_LOADING: T = T {
    ko: "위키 묶음을 불러오고 있어요",
    en: "Loading the wiki batch…",
};
/// Button that rejects a whole batch.
pub const BATCH_REJECT: T = T {
    ko: "거절",
    en: "Reject",
};
/// Asks before rejecting a batch.
pub const BATCH_REJECT_CONFIRM: T = T {
    ko: "묶음 전체를 버려요. 근거 노트도 다시 제안되지 않아요",
    en: "The whole batch is dropped, and its notes are not proposed again",
};
/// Every change was left out.
pub const BATCH_ALL_EXCLUDED: T = T {
    ko: "모두 뺐어요. 거절할까요?",
    en: "Everything is left out. Reject instead?",
};
/// Changes that conflicted were not applied.
pub const BATCH_CONFLICT_NOTE: T = T {
    ko: "그사이 파일이 바뀌어 적용하지 않았어요. 다음 정리 때 다시 제안돼요",
    en: "Files changed meanwhile, so those were not applied. They come back at the next curation",
};
/// The batch was applied.
pub const BATCH_APPLIED: T = T {
    ko: "묶음을 적용했어요",
    en: "Applied the batch",
};
/// Part of the batch was applied.
pub const BATCH_PARTIAL: T = T {
    ko: "묶음의 일부를 적용했어요",
    en: "Applied part of the batch",
};
/// The batch was rejected.
pub const BATCH_REJECTED: T = T {
    ko: "묶음을 거절했어요",
    en: "Rejected the batch",
};
/// Change that creates a page.
pub const OP_CREATE: T = T {
    ko: "만들기",
    en: "Create",
};
/// Change that rewrites a page.
pub const OP_UPDATE: T = T {
    ko: "고치기",
    en: "Update",
};
/// Change that removes a page.
pub const OP_DELETE: T = T {
    ko: "지우기",
    en: "Delete",
};
/// A change that was applied.
pub const CHANGE_APPLIED: T = T {
    ko: "적용됨",
    en: "Applied",
};
/// A change the reviewer left out.
pub const CHANGE_EXCLUDED: T = T {
    ko: "뺌",
    en: "Left out",
};
/// A change that conflicted.
pub const CHANGE_CONFLICT: T = T {
    ko: "충돌",
    en: "Conflict",
};
/// A change passed to its host.
pub const CHANGE_FORWARDED: T = T {
    ko: "넘김",
    en: "Forwarded",
};
/// Button that shows a change's diff.
pub const SHOW_DIFF: T = T {
    ko: "변경 내용 보기",
    en: "Show changes",
};
/// Button that hides a change's diff.
pub const HIDE_DIFF: T = T {
    ko: "변경 내용 접기",
    en: "Hide changes",
};
/// A change without a diff.
pub const NO_DIFF: T = T {
    ko: "변경 내용이 없어요",
    en: "No changes to show",
};
/// A diff cut short.
pub const DIFF_CUT: T = T {
    ko: "길어서 앞부분만 보여요",
    en: "Too long; showing the start",
};

// Bot memory.

/// Heading of the bot memory review.
pub const MEMORY_HEADING: T = T {
    ko: "봇 메모리 변경 제안",
    en: "Bot memory proposals",
};
/// The memory is being read.
pub const MEMORY_LOADING: T = T {
    ko: "봇 메모리를 불러오고 있어요",
    en: "Loading bot memory…",
};
/// No proposals wait.
pub const MEMORY_EMPTY: T = T {
    ko: "검토할 봇 메모리 제안이 없어요",
    en: "No bot memory proposals to review",
};
/// The memory file is valid again.
pub const MEMORY_REPAIRED: T = T {
    ko: "MEMORY.md 형식이 올바르게 돌아왔어요",
    en: "MEMORY.md is valid again",
};
/// Section of work preferences.
pub const MEMORY_PREF: T = T {
    ko: "업무 선호도",
    en: "Preferences",
};
/// Section of work processes.
pub const MEMORY_PROCESS: T = T {
    ko: "업무 프로세스",
    en: "Processes",
};
/// Proposal that adds an item.
pub const MEMORY_ADD: T = T {
    ko: "추가",
    en: "Add",
};
/// Proposal that changes an item.
pub const MEMORY_REPLACE: T = T {
    ko: "바꾸기",
    en: "Replace",
};
/// Proposal that removes an item.
pub const MEMORY_REMOVE: T = T {
    ko: "지우기",
    en: "Remove",
};
/// Approves a proposal.
pub const MEMORY_APPROVE: T = T {
    ko: "승인",
    en: "Approve",
};
/// Rejects a proposal.
pub const MEMORY_REJECT: T = T {
    ko: "거절",
    en: "Reject",
};
/// Marks every proposal for approval.
pub const MEMORY_APPROVE_ALL: T = T {
    ko: "모두 승인",
    en: "Approve all",
};
/// A proposal that was applied.
pub const MEMORY_APPROVED: T = T {
    ko: "승인됨",
    en: "Approved",
};
/// A proposal that was dismissed.
pub const MEMORY_REJECTED: T = T {
    ko: "거절됨",
    en: "Rejected",
};
/// A proposal that could not apply.
pub const MEMORY_CONFLICT: T = T {
    ko: "충돌",
    en: "Conflict",
};

// Decisions.

/// The decision is being read.
pub const DECISION_LOADING: T = T {
    ko: "결정을 불러오고 있어요",
    en: "Loading the decision…",
};
/// Button that shows a question's background.
pub const DECISION_CONTEXT: T = T {
    ko: "배경",
    en: "Background",
};
/// Mark of the recommended option.
pub const DECISION_RECOMMENDED: T = T {
    ko: "추천",
    en: "Recommended",
};
/// Choice that answers in the user's own words.
pub const DECISION_CUSTOM: T = T {
    ko: "직접 입력",
    en: "Write my own",
};
/// Placeholder of the own-words field.
pub const DECISION_CUSTOM_PLACEHOLDER: T = T {
    ko: "답을 적으세요 (Shift+Enter 줄바꿈)",
    en: "Write your answer (Shift+Enter for new line)",
};
/// Sends the chosen answers.
pub const DECISION_SEND: T = T {
    ko: "답변 보내기",
    en: "Send answers",
};
/// Answers every remaining question with its recommendation.
pub const DECISION_USE_RECOMMENDED: T = T {
    ko: "추천대로 답하기",
    en: "Use recommendations",
};
/// Every question is answered.
pub const DECISION_ANSWERED: T = T {
    ko: "모든 답변을 저장했어요",
    en: "All answers are saved",
};
/// The coordinator withdrew the decision.
pub const DECISION_CANCELLED: T = T {
    ko: "이 결정은 취소됐어요",
    en: "This decision was cancelled",
};
/// The decision changed while the answer was being sent.
pub const DECISION_CHANGED: T = T {
    ko: "그사이 결정이 바뀌어 다시 읽었어요. 확인한 뒤 다시 보내세요",
    en: "The decision changed meanwhile and was read again. Check it and send again",
};

// Errors.

/// This connection may not approve.
pub const ERR_FORBIDDEN: T = T {
    ko: "이 연결에서는 승인할 수 없어요. Krill 앱이나 페어링한 기기에서 열어 주세요",
    en: "This connection can't approve. Open it in the Krill app or on a paired device",
};
/// A wiki batch still waits for review.
pub const ERR_BATCH_PENDING: T = T {
    ko: "검토를 기다리는 위키 묶음이 있어요. 묶음을 적용하거나 거절한 뒤 다시 해 주세요",
    en: "A wiki batch is waiting for review. Apply or reject it first",
};
/// The batch was already decided.
pub const ERR_BATCH_CLOSED: T = T {
    ko: "이미 처리한 묶음이에요",
    en: "This batch was already decided",
};
/// The batch does not exist.
pub const ERR_BATCH_NOT_FOUND: T = T {
    ko: "묶음을 찾지 못했어요",
    en: "The batch was not found",
};
/// The item does not exist.
pub const ERR_ITEM_NOT_FOUND: T = T {
    ko: "항목을 찾지 못했어요. 목록을 새로 고치세요",
    en: "The item was not found. Refresh the list",
};
/// The decision was closed.
pub const ERR_DECISION_CLOSED: T = T {
    ko: "이미 닫힌 결정이에요",
    en: "This decision is closed",
};
/// The decision needs a newer app or daemon.
pub const ERR_DECISION_VERSION: T = T {
    ko: "결정 묶음의 버전을 확인할 수 없어요. Krill 앱과 데몬을 업데이트하세요",
    en: "The decision version is unknown. Update the Krill app and daemon",
};
/// The bot does not exist.
pub const ERR_BOT_NOT_FOUND: T = T {
    ko: "봇을 찾지 못했어요",
    en: "The bot was not found",
};

/// Button that applies the checked changes of a batch.
#[must_use]
pub fn batch_apply(count: usize) -> String {
    pick(format!("{count}건 적용하기"), format!("Apply {count}"))
}

/// Heading of a batch shown without its Inbox item.
#[must_use]
pub fn batch_heading(id: i64) -> String {
    pick(format!("위키 묶음 #{id}"), format!("Wiki batch #{id}"))
}

/// Result of applying a batch.
#[must_use]
pub fn batch_result(applied: u32, excluded: u32, conflict: u32) -> String {
    pick(
        format!("적용 {applied}건 · 제외 {excluded}건 · 충돌 {conflict}건"),
        format!("{applied} applied · {excluded} left out · {conflict} conflicted"),
    )
}

/// Notes and sources the batch drops.
#[must_use]
pub fn batch_dismiss(count: usize) -> String {
    pick(
        format!("버릴 노트 {count}건"),
        format!("{count} notes to drop"),
    )
}

/// Footer of a list that left items out.
#[must_use]
pub fn more(count: usize) -> String {
    pick(
        format!("외 {count}개는 보이지 않아요"),
        format!("{count} more not shown"),
    )
}

/// The bot an item came from.
#[must_use]
pub fn bot(name: &str) -> String {
    pick(format!("봇 {name}"), format!("Bot {name}"))
}

/// A related ticket.
#[must_use]
pub fn ticket(id: i64) -> String {
    pick(format!("티켓 #{id}"), format!("Ticket #{id}"))
}

/// A related job.
#[must_use]
pub fn job(id: i64) -> String {
    pick(format!("작업 #{id}"), format!("Job #{id}"))
}

/// A related agenda entry.
#[must_use]
pub fn agenda(id: i64) -> String {
    pick(format!("일정 #{id}"), format!("Agenda #{id}"))
}

/// A related message.
#[must_use]
pub fn message(id: i64) -> String {
    pick(format!("메시지 #{id}"), format!("Message #{id}"))
}

/// How long ago an item came, from a short span such as `5m`.
#[must_use]
pub fn ago(span: &str) -> String {
    pick(format!("{span} 전"), format!("{span} ago"))
}

/// The memory file is broken and cannot be approved.
#[must_use]
pub fn memory_broken(reason: impl Display) -> String {
    pick(
        format!("MEMORY.md 형식이 깨져 승인할 수 없어요: {reason}"),
        format!("MEMORY.md is malformed and cannot be approved: {reason}"),
    )
}

/// Sends the chosen memory decisions.
#[must_use]
pub fn memory_send(count: usize) -> String {
    pick(
        format!("결정 보내기({count}건)"),
        format!("Send decisions ({count})"),
    )
}

/// Questions without a recommendation.
#[must_use]
pub fn decision_missing(items: &str) -> String {
    pick(
        format!("{items}번 질문은 추천 답이 없어요"),
        format!("Question {items} has no recommendation"),
    )
}

/// Questions left after a partial draft.
#[must_use]
pub fn decision_pending(count: usize) -> String {
    pick(
        format!("{count}개 남았어요. 일부만 답해도 보낼 수 있어요"),
        format!("{count} left. You can send some answers now"),
    )
}

/// Questions left after some answers were saved.
#[must_use]
pub fn decision_remaining(count: usize) -> String {
    pick(
        format!("{count}개 남았어요. 지금까지 보낸 답변은 저장됐어요"),
        format!("{count} left. The answers sent so far are saved"),
    )
}

/// A saved answer.
#[must_use]
pub fn decision_saved(answer: &str) -> String {
    pick(
        format!("저장한 답변: {answer}"),
        format!("Saved answer: {answer}"),
    )
}

/// Explains why the list could not be read.
#[must_use]
pub fn list_failed(reason: impl Display) -> String {
    pick(
        format!("Inbox를 읽지 못했어요: {reason}"),
        format!("Could not read the Inbox: {reason}"),
    )
}

/// Explains why a read or an action failed.
#[must_use]
pub fn failed(reason: impl Display) -> String {
    pick(
        format!("하지 못했어요: {reason}"),
        format!("Could not do it: {reason}"),
    )
}
