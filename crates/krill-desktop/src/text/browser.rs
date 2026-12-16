//! Strings of the browser tab: the address bar, its errors, and how it opens.

use std::fmt::Display;

use super::{T, pick};

/// Title of a tab before its page has a title or host.
pub const NEW_TAB: T = T {
    ko: "새 탭",
    en: "New tab",
};
/// Palette command that opens a browser tab.
pub const OPEN: T = T {
    ko: "브라우저 열기",
    en: "Open browser",
};
/// Hint in the empty address field.
pub const ADDRESS_PLACEHOLDER: T = T {
    ko: "주소 입력 (예: example.com)",
    en: "Enter an address (e.g. example.com)",
};
/// Nothing typed in the address field.
pub const ADDRESS_EMPTY: T = T {
    ko: "주소를 입력하세요",
    en: "Enter an address",
};
/// Words were typed; there is no search.
pub const ADDRESS_SPACES: T = T {
    ko: "주소에 빈칸이 있어요. 검색은 지원하지 않아요",
    en: "The address has spaces. Searching is not supported",
};
/// A scheme the tab does not open.
pub const ADDRESS_SCHEME: T = T {
    ko: "http·https 주소만 열 수 있어요",
    en: "Only http and https addresses open here",
};
/// Text that is not an address.
pub const ADDRESS_INVALID: T = T {
    ko: "주소로 읽을 수 없어요 (예: example.com)",
    en: "Not an address (e.g. example.com)",
};
/// Opening a browser tab needs a selected space.
pub const NO_SPACE: T = T {
    ko: "공간을 고른 뒤 브라우저를 열 수 있어요",
    en: "Select a space to open a browser",
};

/// Explains why the web view could not be made.
#[must_use]
pub fn build_failed(reason: impl Display) -> String {
    pick(
        format!("웹 보기를 만들지 못했어요: {reason}"),
        format!("Could not create the web view: {reason}"),
    )
}

/// Explains why the web view refused a request.
#[must_use]
pub fn web_failed(reason: impl Display) -> String {
    pick(
        format!("웹 보기가 요청을 처리하지 못했어요: {reason}"),
        format!("The web view could not do that: {reason}"),
    )
}
