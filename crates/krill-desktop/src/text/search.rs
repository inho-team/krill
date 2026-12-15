//! Strings of quick open, the project search panel, and the find bar of the editor.

use std::fmt::Display;

use super::{T, pick};

/// Palette command that opens quick open.
pub const OPEN_FILE: T = T {
    ko: "파일 열기…",
    en: "Open file…",
};
/// Palette command that opens the project search.
pub const FIND_IN_PROJECT: T = T {
    ko: "프로젝트에서 찾기…",
    en: "Find in project…",
};
/// Placeholder of the quick open picker.
pub const OPEN_FILE_PLACEHOLDER: T = T {
    ko: "파일 이름으로 열기 (경로:줄 도 돼요)…",
    en: "Open a file by name (path:line works too)…",
};
/// Shown in quick open before anything is typed.
pub const OPEN_FILE_HINT: T = T {
    ko: "파일 이름 일부를 입력하세요",
    en: "Type part of a file name",
};
/// Shown in quick open while the daemon looks for files.
pub const SEARCHING: T = T {
    ko: "찾는 중…",
    en: "Searching…",
};
/// Shown when nothing matched.
pub const NO_FILES: T = T {
    ko: "맞는 파일이 없어요",
    en: "No matching files",
};
/// Shown in quick open without a selected space.
pub const NO_SPACE: T = T {
    ko: "공간을 먼저 고르세요",
    en: "Pick a space first",
};
/// Footer of quick open when more files matched than were listed.
pub const MORE_FILES: T = T {
    ko: "더 많은 파일이 맞아요. 이름을 더 입력하세요",
    en: "More files match; keep typing",
};
/// Section heading of quick open results.
pub const FILES: T = T {
    ko: "파일",
    en: "Files",
};

/// Label of the search tab in the right panel.
pub const TAB_SEARCH: T = T {
    ko: "검색",
    en: "Search",
};
/// Placeholder of the project search field.
pub const QUERY_PLACEHOLDER: T = T {
    ko: "프로젝트에서 찾기…",
    en: "Find in project…",
};
/// Shown while the panel has no folder to search.
pub const NO_ROOT: T = T {
    ko: "터미널을 고르면 그 폴더에서 찾아요",
    en: "Focus a terminal to search its folder",
};
/// Shown before a query is typed.
pub const SEARCH_HINT: T = T {
    ko: "찾을 글을 입력하세요",
    en: "Type text to find",
};
/// Shown when a finished search found nothing.
pub const NO_RESULTS: T = T {
    ko: "찾은 결과가 없어요",
    en: "No results",
};
/// Notice when the daemon stopped at its result cap.
pub const TRUNCATED: T = T {
    ko: "결과가 너무 많아 일부만 보여요. 검색어를 더 좁히세요",
    en: "Too many results; only some are shown. Narrow the query",
};
/// Notice when the search ran out of time.
pub const TIMED_OUT: T = T {
    ko: "시간 제한에 걸려 일부만 찾았어요",
    en: "The search hit its time limit; results are partial",
};
/// Notice when some results were dropped on the way.
pub const MISSED: T = T {
    ko: "결과 일부를 받지 못해 검색을 멈췄어요. 다시 찾으려면 검색어를 고치세요",
    en: "Some results were lost, so the search stopped. Edit the query to search again",
};
/// Notice when the search stopped before covering everything.
pub const INCOMPLETE: T = T {
    ko: "일부 파일을 읽지 못해 결과가 빠졌을 수 있어요",
    en: "Some files could not be read; results may be missing",
};
/// Shown when the event subscription the results arrive on is closed.
pub const NO_EVENTS: T = T {
    ko: "결과를 받을 이벤트 구독이 없어 찾을 수 없어요. 패널을 닫았다 여세요",
    en: "No event subscription to receive results; close and reopen the panel",
};
/// Shown when the daemon already runs its maximum number of searches.
pub const TOO_MANY: T = T {
    ko: "검색이 이미 여러 개 실행 중이에요. 잠시 뒤 다시 해 보세요",
    en: "Too many searches are running; try again shortly",
};

/// Explains a query the daemon rejected, such as a bad regular expression.
#[must_use]
pub fn invalid_query(detail: &str) -> String {
    pick(
        format!("검색어를 쓸 수 없어요: {detail}"),
        format!("The query cannot be used: {detail}"),
    )
}

/// Explains why a search or file listing failed.
#[must_use]
pub fn search_failed(reason: impl Display) -> String {
    pick(
        format!("찾지 못했어요: {reason}"),
        format!("Search failed: {reason}"),
    )
}

/// Summary line of the project search.
#[must_use]
pub fn summary(hits: usize, files: usize, running: bool) -> String {
    let more = if running { "…" } else { "" };
    pick(
        format!("결과 {hits}개 · 파일 {files}개{more}"),
        format!(
            "{hits} {} in {files} {}{more}",
            if hits == 1 { "result" } else { "results" },
            if files == 1 { "file" } else { "files" },
        ),
    )
}

/// Files the search passed over, when any were.
#[must_use]
pub fn skipped(too_large: u64, binary: u64) -> String {
    pick(
        format!("건너뛴 파일: 큰 파일 {too_large}개, 바이너리 {binary}개"),
        format!("Skipped: {too_large} large, {binary} binary"),
    )
}

/// Placeholder of the find bar.
pub const FIND_PLACEHOLDER: T = T {
    ko: "파일에서 찾기",
    en: "Find in file",
};
/// Match count of the find bar when there is none.
pub const FIND_NONE: T = T {
    ko: "없음",
    en: "No results",
};

/// Match count of the find bar: the chosen match, if any, of all found.
#[must_use]
pub fn find_count(current: Option<usize>, total: usize, capped: bool) -> String {
    let plus = if capped { "+" } else { "" };
    match current {
        Some(index) => format!("{}/{total}{plus}", index + 1),
        None => pick(format!("{total}{plus}개"), format!("{total}{plus} found")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 찾기_개수는_현재_위치와_잘림을_보인다() {
        assert_eq!(find_count(Some(2), 10, false), "3/10");
        assert_eq!(find_count(Some(0), 10_000, true), "1/10000+");
        assert_eq!(find_count(None, 4, false), "4개");
    }

    #[test]
    fn 요약은_결과와_파일_수를_센다() {
        assert_eq!(summary(3, 2, false), "결과 3개 · 파일 2개");
        assert_eq!(summary(3, 2, true), "결과 3개 · 파일 2개…");
    }
}
