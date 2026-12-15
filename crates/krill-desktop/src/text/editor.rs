//! Strings of the file editor and its tabs.

use std::fmt::Display;

use super::{T, pick};

/// Shown while `doc.open` runs.
pub const OPENING: T = T {
    ko: "파일을 여는 중…",
    en: "Opening file…",
};
/// Shown for a file that is not text.
pub const BINARY: T = T {
    ko: "바이너리 파일이라 열 수 없어요",
    en: "This is a binary file and cannot be shown",
};
/// Shown for a file over the daemon's limit when the daemon gives no sizes.
pub const TOO_LARGE: T = T {
    ko: "파일이 너무 커서 열 수 없어요",
    en: "This file is too large to open",
};
/// Shown when the path no longer exists.
pub const NOT_FOUND: T = T {
    ko: "파일을 찾을 수 없어요",
    en: "File not found",
};
/// Shown when the daemon does not allow reading the path.
pub const FORBIDDEN: T = T {
    ko: "등록한 저장소·워크트리 안의 파일만 열 수 있어요. `krill repo add <폴더>`로 등록하세요",
    en: "Only files inside a registered repository or worktree can be opened. Register the folder with `krill repo add <folder>`",
};
/// Badge in the viewer header.
pub const READ_ONLY: T = T {
    ko: "읽기 전용",
    en: "Read only",
};
/// Header note when a file is too big or unknown for syntax colors.
pub const PLAIN_TEXT: T = T {
    ko: "구문 강조 없음",
    en: "No syntax colors",
};
/// Notice when the disk file turned binary while another client keeps its text open.
pub const DISK_BINARY: T = T {
    ko: "디스크의 파일이 텍스트가 아니어서 열려 있던 내용을 보여 줘요",
    en: "The file on disk is no longer text; showing the open contents",
};

/// Header note while `doc.save` runs.
pub const SAVING: T = T {
    ko: "저장 중…",
    en: "Saving…",
};
/// Header note after a save succeeded, until the next edit.
pub const SAVED: T = T {
    ko: "저장했어요",
    en: "Saved",
};
/// Header note when the file on disk changed since it was opened or saved.
pub const SAVE_CONFLICT: T = T {
    ko: "디스크의 파일이 바뀌어 저장하지 못했어요",
    en: "Not saved: the file on disk changed",
};
/// Header note when another connection holds the editing lease.
pub const SAVE_ELSEWHERE: T = T {
    ko: "다른 곳에서 편집 중이라 저장하지 못했어요",
    en: "Not saved: the file is being edited elsewhere",
};
/// Name for a lease holder on this machine.
pub const THIS_COMPUTER: T = T {
    ko: "이 컴퓨터의 다른 창",
    en: "Another window on this computer",
};
/// Button that takes the editing lease from another connection.
pub const TAKE_OVER: T = T {
    ko: "편집 가져오기",
    en: "Take over editing",
};
/// Notice after the text was replaced by the daemon's.
pub const RELOADED: T = T {
    ko: "다른 곳에서 바뀐 내용을 불러왔어요. 보내지 못한 편집은 버렸어요",
    en: "Loaded changes made elsewhere; edits not yet sent were dropped",
};
/// Notice after another connection took the editing lease.
pub const LEASE_LOST: T = T {
    ko: "다른 곳에서 편집을 가져갔어요. 보내지 못한 편집은 버렸어요",
    en: "Editing was taken over elsewhere; edits not yet sent were dropped",
};
/// Notice while the text is reloaded from the daemon.
pub const RELOADING: T = T {
    ko: "파일을 다시 불러오는 중…",
    en: "Reloading the file…",
};
/// Notice when the file on disk changed while this buffer has unsaved changes.
pub const DISK_CHANGED: T = T {
    ko: "디스크의 파일이 바뀌었어요",
    en: "The file changed on disk",
};
/// Button that loads the file on disk and drops the unsaved changes.
pub const USE_DISK: T = T {
    ko: "디스크 내용으로 되돌리기",
    en: "Use the disk version",
};
/// Button that saves the buffer over the changed file on disk.
pub const OVERWRITE: T = T {
    ko: "내 내용으로 덮어쓰기",
    en: "Overwrite with mine",
};
/// Notice when the file was deleted from disk.
pub const DISK_DELETED: T = T {
    ko: "디스크에서 파일이 지워졌어요. 저장하면 다시 만들어요",
    en: "The file was deleted from disk; saving creates it again",
};
/// Button that saves a deleted file back to disk.
pub const SAVE_AGAIN: T = T {
    ko: "저장해서 다시 만들기",
    en: "Save to create it again",
};
/// Notice when the daemon restored unsaved text an earlier session left.
pub const DRAFT_RESTORED: T = T {
    ko: "저장하지 않은 편집 초안을 불러왔어요",
    en: "Restored an unsaved draft of this file",
};
/// Button that saves the file.
pub const SAVE: T = T {
    ko: "저장",
    en: "Save",
};
/// Button that drops a restored draft for the file on disk.
pub const DISCARD_DRAFT: T = T {
    ko: "버리기",
    en: "Discard",
};
/// Button that closes without saving.
pub const DONT_SAVE: T = T {
    ko: "저장하지 않음",
    en: "Don't save",
};
/// Button that keeps the file open.
pub const CANCEL: T = T {
    ko: "취소",
    en: "Cancel",
};
/// Shown while unsaved files are saved or discarded before closing.
pub const CLOSING: T = T {
    ko: "닫는 중…",
    en: "Closing…",
};

/// Asks before closing files with unsaved changes; names the file when there is one.
#[must_use]
pub fn unsaved_close(names: &[&str]) -> String {
    match names {
        [name] => pick(
            format!("{name}에 저장하지 않은 변경이 있어요"),
            format!("{name} has unsaved changes"),
        ),
        _ => pick(
            format!("저장하지 않은 파일이 {}개 있어요", names.len()),
            format!("{} files have unsaved changes", names.len()),
        ),
    }
}

/// Notice when loading the file on disk into the buffer failed.
#[must_use]
pub fn revert_failed(reason: impl Display) -> String {
    pick(
        format!("디스크 내용으로 되돌리지 못했어요 ({reason})"),
        format!("Could not load the disk version ({reason})"),
    )
}

/// Shown for a file over the daemon's limit.
#[must_use]
pub fn too_large(size_bytes: u64, limit_bytes: u64) -> String {
    let (size, limit) = (megabytes(size_bytes), megabytes(limit_bytes));
    pick(
        format!("파일이 너무 커서 열 수 없어요 ({size}, 최대 {limit})"),
        format!("This file is too large to open ({size}, limit {limit})"),
    )
}

/// Notice when the disk file grew past the limit while another client keeps it open.
#[must_use]
pub fn disk_too_large(size_bytes: u64) -> String {
    let size = megabytes(size_bytes);
    pick(
        format!("디스크의 파일이 너무 커져서({size}) 열려 있던 내용을 보여 줘요"),
        format!("The file on disk grew too large ({size}); showing the open contents"),
    )
}

/// Shown when the file could not be opened for another reason.
#[must_use]
pub fn open_failed(reason: impl Display) -> String {
    pick(
        format!("파일을 열지 못했어요 ({reason})"),
        format!("Could not open the file ({reason})"),
    )
}

/// Notice naming who holds the editing lease.
#[must_use]
pub fn editing_elsewhere(device: &str) -> String {
    pick(
        format!("{device}에서 편집 중이에요. 여기서는 읽기만 할 수 있어요"),
        format!("{device} is editing this file; it is read-only here"),
    )
}

/// Header note when a save failed for another reason.
#[must_use]
pub fn save_failed(reason: impl Display) -> String {
    pick(
        format!("저장하지 못했어요 ({reason})"),
        format!("Not saved ({reason})"),
    )
}

/// Notice when the daemon refused an edit and the text is reloaded.
#[must_use]
pub fn edit_rejected(reason: impl Display) -> String {
    pick(
        format!("편집을 반영하지 못해 파일을 다시 불러왔어요 ({reason})"),
        format!("The edit was refused and the file was reloaded ({reason})"),
    )
}

/// Notice when reloading failed and editing stopped.
#[must_use]
pub fn reload_failed(reason: impl Display) -> String {
    pick(
        format!("파일을 다시 불러오지 못했어요 ({reason}). 탭을 닫고 다시 여세요"),
        format!("Could not reload the file ({reason}). Close the tab and open it again"),
    )
}

/// Header note when the server found no definition.
pub const NO_DEFINITION: T = T {
    ko: "정의를 찾지 못했어요",
    en: "No definition found",
};
/// Header note when the file type has no language server at all.
pub const NO_LANGUAGE_SERVER: T = T {
    ko: "이 파일 형식에는 언어 서버가 없어요",
    en: "This file type has no language server",
};
/// Button that hides the line about the language server.
pub const CLOSE_NOTICE: T = T {
    ko: "닫기",
    en: "Dismiss",
};
/// Title of the chooser of several definitions.
pub const CHOOSE_DEFINITION: T = T {
    ko: "정의가 여러 곳에 있어요",
    en: "Several definitions",
};
/// Severity label of an error diagnostic.
pub const ERROR: T = T {
    ko: "오류",
    en: "Error",
};
/// Severity label of a warning diagnostic.
pub const WARNING: T = T {
    ko: "경고",
    en: "Warning",
};
/// Severity label of an information diagnostic.
pub const INFORMATION: T = T {
    ko: "정보",
    en: "Info",
};
/// Severity label of a hint diagnostic.
pub const HINT: T = T {
    ko: "힌트",
    en: "Hint",
};

/// Line saying the language has no installed server, with how to install one.
#[must_use]
pub fn lsp_missing(lang: &str, install: &str) -> String {
    if install.is_empty() {
        return pick(
            format!("{lang} 언어 서버가 설치되어 있지 않아 진단·자동 완성을 쓸 수 없어요"),
            format!("No {lang} language server is installed; diagnostics and completion are off"),
        );
    }
    pick(
        format!("{lang} 언어 서버가 설치되어 있지 않아요. 설치: {install}"),
        format!("No {lang} language server is installed. Install: {install}"),
    )
}

/// Line saying the language server could not start.
#[must_use]
pub fn lsp_failed(lang: &str, reason: &str) -> String {
    pick(
        format!(
            "{lang} 언어 서버를 켜지 못했어요 ({reason}). 설정의 언어 서버에서 상태를 볼 수 있어요"
        ),
        format!(
            "The {lang} language server could not start ({reason}). See Language servers in Settings"
        ),
    )
}

/// Header note when asking for a definition failed.
#[must_use]
pub fn definition_failed(reason: impl Display) -> String {
    pick(
        format!("정의를 찾지 못했어요 ({reason})"),
        format!("Could not find the definition ({reason})"),
    )
}

/// Header counts of the diagnostics; information and hints count only when nothing worse is there.
#[must_use]
pub fn problem_counts(errors: usize, warnings: usize, total: usize) -> String {
    let mut parts = Vec::with_capacity(2);
    if errors > 0 {
        parts.push(format!("{} {errors}", ERROR.get()));
    }
    if warnings > 0 {
        parts.push(format!("{} {warnings}", WARNING.get()));
    }
    if parts.is_empty() {
        parts.push(format!("{} {total}", INFORMATION.get()));
    }
    parts.join(" · ")
}

/// Last row of a cut diagnostics list.
#[must_use]
pub fn more_problems(count: usize) -> String {
    pick(format!("외 {count}개"), format!("{count} more"))
}

/// Formats a byte count as megabytes with one decimal.
fn megabytes(bytes: u64) -> String {
    let tenths = bytes.saturating_mul(10) / (1024 * 1024);
    format!("{}.{} MB", tenths / 10, tenths % 10)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_read_as_megabytes() {
        assert_eq!(megabytes(0), "0.0 MB");
        assert_eq!(megabytes(10 * 1024 * 1024), "10.0 MB");
        assert_eq!(megabytes(1024 * 1024 + 600 * 1024), "1.5 MB");
        assert_eq!(
            too_large(12 * 1024 * 1024, 10 * 1024 * 1024),
            "파일이 너무 커서 열 수 없어요 (12.0 MB, 최대 10.0 MB)"
        );
    }

    #[test]
    fn 진단_개수는_오류와_경고를_먼저_센다() {
        assert_eq!(problem_counts(2, 3, 9), "오류 2 · 경고 3");
        assert_eq!(problem_counts(0, 1, 1), "경고 1");
        assert_eq!(problem_counts(0, 0, 4), "정보 4");
        assert_eq!(
            lsp_missing("rust", "rustup component add rust-analyzer"),
            "rust 언어 서버가 설치되어 있지 않아요. 설치: rustup component add rust-analyzer"
        );
    }

    #[test]
    fn 닫기_확인은_파일_하나면_이름을_말한다() {
        assert_eq!(
            unsaved_close(&["a.rs"]),
            "a.rs에 저장하지 않은 변경이 있어요"
        );
        assert_eq!(
            unsaved_close(&["a.rs", "b.rs"]),
            "저장하지 않은 파일이 2개 있어요"
        );
    }
}
