//! Strings of the panel's Wiki tab and the wiki page tabs.

use std::fmt::Display;

use super::{T, pick};

/// Label of the wiki tab in the right panel.
pub const TAB_WIKI: T = T {
    ko: "위키",
    en: "Wiki",
};
/// Placeholder of the wiki search field.
pub const SEARCH_PLACEHOLDER: T = T {
    ko: "위키 검색…",
    en: "Search the wiki…",
};
/// Button that opens the add form.
pub const ADD: T = T {
    ko: "넣기",
    en: "Add",
};
/// Heading of the add form.
pub const ADD_TITLE: T = T {
    ko: "위키에 넣기",
    en: "Add to the wiki",
};
/// Add form choice for a short text.
pub const MEMO: T = T {
    ko: "메모",
    en: "Memo",
};
/// Add form choice for a web address.
pub const LINK: T = T {
    ko: "링크",
    en: "Link",
};
/// Placeholder of the add form's name field.
pub const NAME_PLACEHOLDER: T = T {
    ko: "이름 (비우면 첫 줄이나 주소로)",
    en: "Name (optional)",
};
/// Placeholder of the add form's memo field.
pub const MEMO_PLACEHOLDER: T = T {
    ko: "메모 내용 (Shift+Enter로 줄 바꿈)",
    en: "Memo (Shift+Enter for a new line)",
};
/// Placeholder of the add form's link field.
pub const URL_PLACEHOLDER: T = T {
    ko: "https://…",
    en: "https://…",
};
/// Send button of the add form while the request runs.
pub const ADDING: T = T {
    ko: "넣는 중…",
    en: "Adding…",
};
/// Shown after a source was added.
pub const ADDED: T = T {
    ko: "넣었어요. 정리 담당이 다음 정리 때 반영해요",
    en: "Added. The curator takes it in at the next curation",
};
/// Shown when the add form is sent empty.
pub const ADD_EMPTY: T = T {
    ko: "넣을 내용을 입력하세요",
    en: "Write something to add",
};
/// Shown for a link that is not a web address.
pub const URL_INVALID: T = T {
    ko: "http:// 또는 https://로 시작하는 주소를 입력해 주세요",
    en: "Enter an address starting with http:// or https://",
};
/// Shown for a memo over the daemon's limit.
pub const TOO_LARGE: T = T {
    ko: "12 MB까지 넣을 수 있어요",
    en: "Up to 12 MB can be added",
};
/// Shown while the list, a search, or a page loads.
pub const LOADING: T = T {
    ko: "불러오고 있어요…",
    en: "Loading…",
};
/// Shown while a search runs.
pub const SEARCHING: T = T {
    ko: "찾는 중…",
    en: "Searching…",
};
/// Shown when the wiki has no pages.
pub const NO_PAGES: T = T {
    ko: "아직 위키 페이지가 없어요",
    en: "The wiki has no pages yet",
};
/// Shown when a search found nothing.
pub const NO_HITS: T = T {
    ko: "검색 결과가 없어요",
    en: "No results",
};
/// Tooltip-free label of the refresh buttons.
pub const REFRESH: T = T {
    ko: "새로 고침",
    en: "Refresh",
};
/// Shown above a page that was cut to its first part.
pub const PAGE_CUT: T = T {
    ko: "페이지가 길어 앞부분만 보여요",
    en: "The page is long; only its first part is shown",
};
/// Shown for a page without content.
pub const EMPTY_PAGE: T = T {
    ko: "빈 페이지예요",
    en: "This page is empty",
};
/// Shown when a wiki page is opened without a selected space.
pub const NO_SPACE: T = T {
    ko: "위키 페이지를 열 공간을 먼저 고르세요",
    en: "Pick a space to open the wiki page in",
};
/// The page does not exist.
pub const ERR_NOT_FOUND: T = T {
    ko: "페이지가 없어요. 지워졌거나 옮겨졌을 수 있어요",
    en: "The page is gone; it may have been removed or moved",
};
/// The path is not a wiki page.
pub const ERR_PATH_INVALID: T = T {
    ko: "위키 페이지 경로가 아니에요",
    en: "Not a wiki page path",
};
/// The daemon refused the caller.
pub const ERR_FORBIDDEN: T = T {
    ko: "이 연결에서는 위키에 넣을 수 없어요",
    en: "This connection may not add to the wiki",
};
/// The search index failed.
pub const ERR_INDEX: T = T {
    ko: "위키 검색 색인에 문제가 있어요. 잠시 뒤 다시 해 보세요",
    en: "The wiki search index failed; try again shortly",
};
/// The wiki folder could not be read or written.
pub const ERR_IO: T = T {
    ko: "위키 폴더를 읽거나 쓰지 못했어요",
    en: "Could not read or write the wiki folder",
};
/// A host page's wiki is not available.
pub const ERR_HOST_NOT_FOUND: T = T {
    ko: "그 컴퓨터의 위키를 찾지 못했어요",
    en: "That computer's wiki is not available",
};

/// Footer of a list that left entries out.
#[must_use]
pub fn more(count: usize) -> String {
    pick(
        format!("외 {count}개는 보이지 않아요. 검색으로 찾으세요"),
        format!("{count} more not shown; search to find them"),
    )
}

/// Link after the waiting batch notice that opens it in the Inbox.
pub const REVIEW_BATCH: T = T {
    ko: "Inbox에서 검토하기",
    en: "Review in Inbox",
};

/// Notice about a change batch waiting for review.
#[must_use]
pub fn pending_batch(id: i64) -> String {
    pick(
        format!("승인을 기다리는 위키 묶음 #{id}이 있어요"),
        format!("Wiki batch #{id} is waiting for review"),
    )
}

/// Explains why the page list could not be read.
#[must_use]
pub fn list_failed(reason: impl Display) -> String {
    pick(
        format!("위키 목록을 읽지 못했어요: {reason}"),
        format!("Could not read the wiki: {reason}"),
    )
}

/// Explains why a search failed.
#[must_use]
pub fn search_failed(reason: impl Display) -> String {
    pick(
        format!("위키를 찾지 못했어요: {reason}"),
        format!("Wiki search failed: {reason}"),
    )
}

/// Explains why a page could not be read.
#[must_use]
pub fn page_failed(reason: impl Display) -> String {
    pick(
        format!("페이지를 읽지 못했어요: {reason}"),
        format!("Could not read the page: {reason}"),
    )
}

/// Explains why adding failed.
#[must_use]
pub fn add_failed(reason: impl Display) -> String {
    pick(
        format!("넣지 못했어요: {reason}"),
        format!("Could not add: {reason}"),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 위키_문구는_개수와_묶음_번호를_넣는다() {
        assert_eq!(more(3), "외 3개는 보이지 않아요. 검색으로 찾으세요");
        assert_eq!(pending_batch(7), "승인을 기다리는 위키 묶음 #7이 있어요");
        assert_eq!(page_failed("x"), "페이지를 읽지 못했어요: x");
    }
}
