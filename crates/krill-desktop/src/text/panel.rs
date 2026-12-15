//! Strings of the right panel: git, files, history and tickets.

use std::fmt::Display;

use super::{T, pick};

// panel.rs

/// Placeholder of the commit message field.
pub const COMMIT_PLACEHOLDER: T = T {
    ko: "커밋 메시지 (Enter 커밋, Shift+Enter 줄바꿈)",
    en: "Commit message (Enter to commit, Shift+Enter for new line)",
};

/// Notice when the panel's event subscription cannot start.
#[must_use]
pub fn watch_open_failed(error: impl Display) -> String {
    pick(
        format!("변경 알림을 열지 못했어요 ({error})"),
        format!("Could not open change notifications ({error})"),
    )
}

/// Notice when the panel's event subscription ends.
#[must_use]
pub fn watch_ended(reason: impl Display) -> String {
    pick(
        format!("변경 알림이 끊겼어요 ({reason})"),
        format!("Change notifications stopped ({reason})"),
    )
}

// panel/files.rs

/// Notice when the expanded folder limit is reached.
#[must_use]
pub fn too_many_dirs(max: usize) -> String {
    pick(
        format!("폴더는 {max}개까지 펼칠 수 있어요"),
        format!("You can expand up to {max} folders"),
    )
}

// panel/git.rs

/// Notice when a git action starts while another is still running.
pub const PREVIOUS_GIT_BUSY: T = T {
    ko: "앞의 git 작업이 끝난 뒤 다시 해 주세요",
    en: "Try again after the previous git task finishes",
};
/// Notice when committing without a message.
pub const COMMIT_MESSAGE_MISSING: T = T {
    ko: "커밋 메시지를 써 주세요",
    en: "Write a commit message",
};
/// Notice when a stopped operation finished.
pub const DONE: T = T {
    ko: "마쳤어요",
    en: "Done",
};
/// Notice when a stopped operation was aborted.
pub const ABORTED: T = T {
    ko: "중단했어요",
    en: "Aborted",
};
/// Placeholder of a title field (pull request and ticket forms).
pub const TITLE: T = T {
    ko: "제목",
    en: "Title",
};
/// Placeholder of the pull request description field.
pub const PR_BODY_PLACEHOLDER: T = T {
    ko: "본문 (선택)",
    en: "Description (optional)",
};
/// Notice when creating a pull request without a title.
pub const PR_TITLE_MISSING: T = T {
    ko: "PR 제목을 써 주세요",
    en: "Enter a PR title",
};

/// Notice when conflicts remain after continuing an operation.
#[must_use]
pub fn conflicts_left(files: &str) -> String {
    pick(
        format!("충돌이 남았어요: {files}"),
        format!("Conflicts remain: {files}"),
    )
}

// panel/history.rs

/// Placeholder of the new branch name field.
pub const NEW_BRANCH_PLACEHOLDER: T = T {
    ko: "새 브랜치 이름",
    en: "New branch name",
};

/// Notice after a cherry-pick or revert succeeded; `action` is its name.
#[must_use]
pub fn picked(action: &str) -> String {
    pick(format!("{action}했어요"), format!("{action} done"))
}

/// Notice when a cherry-pick or revert stopped on conflicts.
#[must_use]
pub fn pick_conflicted(files: &str) -> String {
    pick(
        format!("충돌이 났어요: {files}"),
        format!("Conflicts: {files}"),
    )
}

// panel/history_view.rs

/// Git tab switch to the working tree changes.
pub const VIEW_CHANGES: T = T {
    ko: "변경",
    en: "Changes",
};
/// Git tab switch to the commit history.
pub const VIEW_HISTORY: T = T {
    ko: "기록",
    en: "History",
};
/// Shown while the branch list loads.
pub const LOADING_BRANCHES: T = T {
    ko: "브랜치를 읽는 중…",
    en: "Loading branches…",
};
/// The checked-out branch, in the history selector and the switch menu.
pub const CURRENT_BRANCH: T = T {
    ko: "현재 브랜치",
    en: "Current branch",
};
/// Label of the history branch selector.
pub const VIEWED_BRANCH: T = T {
    ko: "보는 브랜치",
    en: "Viewing branch",
};
/// Shown while the history loads.
pub const LOADING_HISTORY: T = T {
    ko: "기록을 읽는 중…",
    en: "Loading history…",
};
/// Shown while more history or files load.
pub const LOADING_MORE: T = T {
    ko: "더 읽는 중…",
    en: "Loading more…",
};
/// Button that loads more rows.
pub const SHOW_MORE: T = T {
    ko: "더 보기",
    en: "Show more",
};
/// Shown when the branch has no commits.
pub const NO_COMMITS: T = T {
    ko: "아직 커밋이 없어요.",
    en: "No commits yet.",
};
/// Shown while a commit loads.
pub const LOADING_COMMIT: T = T {
    ko: "커밋을 읽는 중…",
    en: "Loading commit…",
};
/// Button that creates a branch at the selected commit.
pub const BRANCH_HERE: T = T {
    ko: "여기서 브랜치 만들기",
    en: "Create branch here",
};
/// Shown under a patch that was cut short.
pub const TRUNCATED: T = T {
    ko: "(일부 생략)",
    en: "(truncated)",
};

/// Shown when the history cannot be loaded.
#[must_use]
pub fn history_failed(reason: &str) -> String {
    pick(
        format!("기록을 읽지 못했어요 ({reason})"),
        format!("Could not load history ({reason})"),
    )
}

/// Shown when a commit cannot be loaded.
#[must_use]
pub fn commit_failed(reason: &str) -> String {
    pick(
        format!("커밋을 읽지 못했어요 ({reason})"),
        format!("Could not load commit ({reason})"),
    )
}

/// Confirm button for applying `action` onto `branch`.
#[must_use]
pub fn confirm_pick(branch: &str, action: &str) -> String {
    pick(
        format!("{branch}에 {action} 확인"),
        format!("Confirm {action} onto {branch}"),
    )
}

// panel/side_view.rs

/// Panel tab with the file tree.
pub const TAB_FILES: T = T {
    ko: "파일",
    en: "Files",
};
/// Panel tab and heading of the ticket list.
pub const TAB_TICKETS: T = T {
    ko: "티켓",
    en: "Tickets",
};
/// Shown while a folder loads.
pub const LOADING_FOLDER: T = T {
    ko: "폴더를 읽는 중…",
    en: "Loading folder…",
};
/// Shown in the Files tab before a terminal is picked.
pub const FILES_IDLE: T = T {
    ko: "터미널을 고르면 그 폴더의 파일을 보여 줘요",
    en: "Select a terminal to see the files in its folder",
};
/// Shown when some expanded folders are not watched.
pub const FILES_UNWATCHED: T = T {
    ko: "일부 폴더는 변경을 감시하지 못해요. 다시 펼치면 새로 읽어요.",
    en: "Some folders can't be watched for changes. Expand them again to reload.",
};
/// Button that opens the new ticket form.
pub const NEW_TICKET: T = T {
    ko: "+ 새 티켓",
    en: "+ New ticket",
};
/// Shown while tickets load.
pub const LOADING_TICKETS: T = T {
    ko: "티켓을 읽는 중…",
    en: "Loading tickets…",
};
/// Button that reloads after a failure.
pub const RETRY: T = T {
    ko: "다시 읽기",
    en: "Retry",
};
/// Shown when there are no tickets.
pub const NO_TICKETS: T = T {
    ko: "티켓이 없어요",
    en: "No tickets",
};
/// Create button while the request runs.
pub const CREATING: T = T {
    ko: "만드는 중…",
    en: "Creating…",
};
/// Create button of the ticket and pull request forms.
pub const CREATE: T = T {
    ko: "만들기",
    en: "Create",
};
/// Cancel button of a form.
pub const CANCEL: T = T {
    ko: "취소",
    en: "Cancel",
};
/// Shown while a folder's entries load.
pub const LOADING: T = T {
    ko: "읽는 중…",
    en: "Loading…",
};

/// Shown when tickets cannot be loaded.
#[must_use]
pub fn tickets_failed(reason: &str) -> String {
    pick(
        format!("티켓을 읽지 못했어요 ({reason})"),
        format!("Could not load tickets ({reason})"),
    )
}

/// Shown when a folder cannot be loaded.
#[must_use]
pub fn load_failed(reason: impl Display) -> String {
    pick(
        format!("읽지 못했어요 ({reason})"),
        format!("Could not load ({reason})"),
    )
}

// panel/tickets.rs

/// Placeholder of the ticket details field.
pub const TICKET_BODY_PLACEHOLDER: T = T {
    ko: "내용 (선택, Shift+Enter 줄바꿈)",
    en: "Details (optional, Shift+Enter for new line)",
};
/// Notice when creating a ticket without a title.
pub const TICKET_TITLE_MISSING: T = T {
    ko: "제목을 적어 주세요",
    en: "Enter a title",
};

/// Notice when the ticket request cannot be built.
#[must_use]
pub fn request_failed(error: impl Display) -> String {
    pick(
        format!("요청을 만들지 못했어요 ({error})"),
        format!("Could not build the request ({error})"),
    )
}

/// Notice after a ticket was confirmed.
#[must_use]
pub fn ticket_confirmed(id: impl Display) -> String {
    pick(
        format!("티켓을 확인했어요 · #{id}"),
        format!("Confirmed ticket · #{id}"),
    )
}

/// Notice after a ticket was created.
#[must_use]
pub fn ticket_created(id: impl Display) -> String {
    pick(
        format!("티켓을 만들었어요 · #{id}"),
        format!("Created ticket · #{id}"),
    )
}

// panel/view.rs

/// Shown in the Git tab before a terminal is picked.
pub const GIT_IDLE: T = T {
    ko: "터미널을 고르면 그 폴더의 Git 상태를 보여 줘요",
    en: "Select a terminal to see the Git status of its folder",
};
/// Shown while the Git status loads.
pub const LOADING_GIT: T = T {
    ko: "Git 상태를 읽는 중…",
    en: "Loading Git status…",
};
/// Shown when the terminal's folder is not in a repository.
pub const OUTSIDE_REPOSITORY: T = T {
    ko: "이 터미널의 폴더는 Git 저장소가 아니에요",
    en: "This terminal's folder is not a Git repository",
};
/// Shown when some folders of the repository are not watched.
pub const GIT_UNWATCHED: T = T {
    ko: "일부 폴더는 변경을 감시하지 못해요. 바뀐 것이 안 보이면 ↻를 누르세요.",
    en: "Some folders can't be watched for changes. If a change is missing, press ↻.",
};
/// Heading of the staged changes, and the side of a staged diff.
pub const STAGED: T = T {
    ko: "스테이지됨",
    en: "Staged",
};
/// Heading of the unstaged changes.
pub const UNSTAGED: T = T {
    ko: "변경",
    en: "Changes",
};
/// Shown when the change list was cut short.
pub const TOO_MANY_CHANGES: T = T {
    ko: "변경이 너무 많아 일부만 보여요. 터미널에서 git status를 보세요.",
    en: "Too many changes to show them all. Run git status in the terminal.",
};
/// Branch label when HEAD is detached.
pub const DETACHED_HEAD: T = T {
    ko: "분리된 HEAD",
    en: "Detached HEAD",
};
/// Push button and status while pushing.
pub const PUSHING: T = T {
    ko: "푸시 중…",
    en: "Pushing…",
};
/// Status while committing.
pub const COMMITTING: T = T {
    ko: "커밋 중…",
    en: "Committing…",
};
/// Status while creating a pull request.
pub const PR_CREATING: T = T {
    ko: "PR 만드는 중…",
    en: "Creating PR…",
};
/// Title of the box listing conflicts without a stopped operation.
pub const CONFLICT: T = T {
    ko: "충돌",
    en: "Conflict",
};
/// Shown when a stopped operation must be finished in the terminal.
pub const FINISH_IN_TERMINAL: T = T {
    ko: "터미널에서 끝내 주세요.",
    en: "Finish this in the terminal.",
};
/// Abort button after the first press.
pub const ABORT_CONFIRM: T = T {
    ko: "정말 중단",
    en: "Confirm abort",
};
/// Abort button of a stopped operation.
pub const ABORT: T = T {
    ko: "중단",
    en: "Abort",
};
/// Continue button of a stopped operation.
pub const CONTINUE: T = T {
    ko: "이어가기",
    en: "Continue",
};
/// Skip button of a stopped operation.
pub const SKIP: T = T {
    ko: "건너뛰기",
    en: "Skip",
};
/// Button that unstages every staged change.
pub const UNSTAGE_ALL: T = T {
    ko: "모두 빼기",
    en: "Unstage all",
};
/// Button that stages every change.
pub const STAGE_ALL: T = T {
    ko: "모두 담기",
    en: "Stage all",
};
/// Shown while the pull request state loads.
pub const CHECKING_PR: T = T {
    ko: "PR을 확인하는 중…",
    en: "Checking PR…",
};
/// Draft toggle of the pull request form, on.
pub const DRAFT_ON: T = T {
    ko: "☑ 초안",
    en: "☑ Draft",
};
/// Draft toggle of the pull request form, off.
pub const DRAFT_OFF: T = T {
    ko: "☐ 초안",
    en: "☐ Draft",
};
/// Side of an unstaged diff.
pub const WORKING_TREE: T = T {
    ko: "작업 중",
    en: "Working tree",
};
/// Button that closes the diff.
pub const CLOSE: T = T {
    ko: "닫기",
    en: "Close",
};
/// Shown while a diff loads.
pub const LOADING_DIFF: T = T {
    ko: "diff를 읽는 중…",
    en: "Loading diff…",
};
/// Shown for a binary file's diff.
pub const BINARY_FILE: T = T {
    ko: "이진 파일이에요",
    en: "Binary file",
};
/// Shown when a diff is empty.
pub const NO_DIFF: T = T {
    ko: "보여 줄 차이가 없어요",
    en: "No differences to show",
};

/// Shown when the Git status cannot be loaded.
#[must_use]
pub fn git_failed(reason: &str) -> String {
    pick(
        format!("Git 상태를 읽지 못했어요 ({reason})"),
        format!("Could not load Git status ({reason})"),
    )
}

/// Title of a stopped operation such as a cherry-pick.
#[must_use]
pub fn operation_stopped(name: &str) -> String {
    pick(format!("{name} 멈춤"), format!("{name} stopped"))
}

/// Shown when the pull request state cannot be loaded.
#[must_use]
pub fn pr_failed(reason: &str) -> String {
    pick(
        format!("PR을 확인하지 못했어요 ({reason})"),
        format!("Could not check PR ({reason})"),
    )
}

/// Shown when a diff cannot be loaded.
#[must_use]
pub fn diff_failed(reason: &str) -> String {
    pick(
        format!("diff를 읽지 못했어요 ({reason})"),
        format!("Could not load diff ({reason})"),
    )
}

// git_panel.rs

/// A Git request timed out.
pub const TIMEOUT: T = T {
    ko: "응답이 늦어요. 잠시 뒤 다시 해 주세요",
    en: "No response yet. Try again in a moment",
};
/// The connection to the daemon dropped.
pub const DISCONNECTED: T = T {
    ko: "연결이 끊겼어요",
    en: "Disconnected",
};
/// Error code: another git task holds the repository.
pub const ERR_GIT_BUSY: T = T {
    ko: "다른 git 작업이 끝난 뒤 다시 해 주세요",
    en: "Try again after the other git task finishes",
};
/// Error code: nothing staged to commit.
pub const ERR_NOTHING_TO_COMMIT: T = T {
    ko: "스테이지된 변경 사항이 없어요. 커밋할 변경 사항을 스테이지해 주세요",
    en: "No staged changes. Stage the changes you want to commit",
};
/// Error code: the branch must be pushed before opening a pull request.
pub const ERR_BRANCH_NOT_PUSHED: T = T {
    ko: "풀 리퀘스트를 열기 전에 현재 브랜치를 푸시해 주세요",
    en: "Push the current branch before opening a pull request",
};
/// Error code: a git operation is in progress.
pub const ERR_OPERATION_IN_PROGRESS: T = T {
    ko: "진행 중인 git 작업을 완료하거나 중단한 뒤 다시 해 주세요",
    en: "Finish or abort the git operation in progress, then try again",
};
/// Error code: GitHub CLI is missing.
pub const ERR_GH_UNAVAILABLE: T = T {
    ko: "연결된 기기에 GitHub CLI(gh)를 설치한 뒤 다시 해 주세요",
    en: "Install GitHub CLI (gh) on the connected machine, then try again",
};
/// Error code: GitHub CLI is not signed in.
pub const ERR_GH_AUTH: T = T {
    ko: "연결된 기기에서 gh auth login을 실행해 GitHub에 로그인한 뒤 다시 해 주세요",
    en: "Run gh auth login on the connected machine to sign in to GitHub, then try again",
};
/// Error code: the repository's host is not GitHub.
pub const ERR_UNSUPPORTED_FORGE: T = T {
    ko: "이 저장소의 호스팅 서비스에서 풀 리퀘스트를 열어 주세요",
    en: "Open the pull request on this repository's hosting service",
};
/// Error code: the folder is not a repository.
pub const ERR_NOT_A_REPOSITORY: T = T {
    ko: "Git 저장소가 아니에요",
    en: "Not a Git repository",
};
/// Error code: the item was not found.
pub const ERR_NOT_FOUND: T = T {
    ko: "찾을 수 없어요",
    en: "Not found",
};
/// A push was rejected because the remote is ahead.
pub const PUSH_REJECTED: T = T {
    ko: "원격이 앞서 있어요. 터미널에서 pull 후 다시 올려 주세요.",
    en: "The remote is ahead. Pull in the terminal, then push again.",
};
/// Pull request state: draft.
pub const PR_DRAFT: T = T {
    ko: "초안",
    en: "Draft",
};
/// Pull request state: open.
pub const PR_OPEN: T = T {
    ko: "열림",
    en: "Open",
};
/// Pull request state: merged.
pub const PR_MERGED: T = T {
    ko: "병합됨",
    en: "Merged",
};
/// Pull request state: closed.
pub const PR_CLOSED: T = T {
    ko: "닫힘",
    en: "Closed",
};
/// Pull request state the desktop does not know.
pub const PR_UNKNOWN: T = T {
    ko: "알 수 없음",
    en: "Unknown",
};

/// Notice after a commit.
#[must_use]
pub fn committed(short: &str, subject: &str) -> String {
    pick(
        format!("커밋했어요 · {short} {subject}"),
        format!("Committed · {short} {subject}"),
    )
}

/// Appends a Git warning to a finished commit's notice.
#[must_use]
pub fn with_warning(done: &str, warning: &str) -> String {
    pick(
        format!("{done} (경고: {warning})"),
        format!("{done} (warning: {warning})"),
    )
}

/// Notice after a push; `created` marks a branch new on the remote.
#[must_use]
pub fn pushed(remote: &str, branch: &str, created: bool) -> String {
    let new = if created {
        pick(" (새 브랜치)", " (new branch)")
    } else {
        ""
    };
    pick(
        format!("푸시했어요 · {remote}/{branch}{new}"),
        format!("Pushed · {remote}/{branch}{new}"),
    )
}

/// Notice after a pull request was created.
#[must_use]
pub fn pr_created(number: impl Display, title: &str) -> String {
    pick(
        format!("PR #{number}을 만들었어요 · {title}"),
        format!("Created PR #{number} · {title}"),
    )
}

/// Notice after a branch switch.
#[must_use]
pub fn switched_branch(branch: &str) -> String {
    pick(
        format!("브랜치를 전환했어요 · {branch}"),
        format!("Switched branch · {branch}"),
    )
}

/// Where a branch switch kept the commits HEAD left behind.
#[must_use]
pub fn detached_saved(saved: &str) -> String {
    pick(
        format!("분리된 커밋은 {saved}에 남겨 두었어요"),
        format!("Detached commits were kept at {saved}"),
    )
}

/// A Git warning shown after a branch switch.
#[must_use]
pub fn warning(text: &str) -> String {
    pick(format!("경고: {text}"), format!("Warning: {text}"))
}

/// Why a branch cannot be switched to: another worktree has it.
#[must_use]
pub fn used_in_worktree(worktree: &str) -> String {
    pick(
        format!("다른 워크트리에서 사용 중 · {worktree}"),
        format!("In use by another worktree · {worktree}"),
    )
}

// tickets_panel.rs

/// Ticket section: in progress.
pub const GROUP_WORKING: T = T {
    ko: "진행 중",
    en: "In progress",
};
/// Ticket section: to do.
pub const GROUP_TODO: T = T {
    ko: "할 일",
    en: "To do",
};
/// Ticket section: blocked.
pub const GROUP_BLOCKED: T = T {
    ko: "막힘",
    en: "Blocked",
};
/// Ticket section: done or cancelled.
pub const GROUP_CLOSED: T = T {
    ko: "완료",
    en: "Done",
};
/// High priority badge.
pub const PRIORITY_HIGH: T = T {
    ko: "높음",
    en: "High",
};
/// Low priority badge.
pub const PRIORITY_LOW: T = T {
    ko: "낮음",
    en: "Low",
};
/// Evidence badge: the daemon ran the fence checks and they passed.
pub const EVIDENCE_VERIFIED: T = T {
    ko: "검증됨",
    en: "Verified",
};
/// Evidence badge: a bot said it was done and nobody checked.
pub const EVIDENCE_REPORTED: T = T {
    ko: "보고만 됨",
    en: "Reported only",
};
/// Evidence badge: the user marked it done or confirmed it.
pub const EVIDENCE_USER: T = T {
    ko: "사용자 확인",
    en: "Confirmed by you",
};
/// Evidence badge: done before evidence was recorded.
pub const EVIDENCE_NONE: T = T {
    ko: "확인 정보 없음",
    en: "No evidence",
};
/// Button that confirms a done ticket as the user.
pub const CONFIRM: T = T {
    ko: "확인함",
    en: "Confirm",
};
/// Mark of a cancelled ticket in the closed section.
pub const CANCELLED: T = T {
    ko: "취소",
    en: "Cancelled",
};
