//! Browser tab model: tab ids, what the address field accepts, tab titles, which
//! web views stay alive, and when a web view must hide.
//!
//! A browser tab is presentation state of this client: it sits among a space's
//! file tabs and shows a page in an OS web view of its own. It is not tied to
//! the daemon's browser use, which drives a separate headless browser per
//! terminal.

use crate::text;
use crate::toasts;

/// Start of every browser tab id; never a daemon path, a wiki key, or the Inbox.
pub const TAB_PREFIX: &str = "browser:";
/// Web views kept alive at once: the one on screen and the one hidden last.
///
/// Every live web view holds a web content process, so the rest keep only their
/// address and load it again when shown.
pub const LIVE_LIMIT: usize = 2;
/// Longest page title kept, in characters.
const MAX_TITLE_CHARS: usize = 200;
/// The page a new tab starts on.
pub const BLANK: &str = "about:blank";

/// Returns whether tab id `id` is a browser tab.
#[must_use]
pub fn is_tab(id: &str) -> bool {
    id.starts_with(TAB_PREFIX)
}

/// The tab id of the `seq`th browser tab opened in this window.
#[must_use]
pub fn tab_id(seq: u64) -> String {
    format!("{TAB_PREFIX}{seq}")
}

/// Why typed text is not an address the tab opens.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AddressError {
    /// Nothing typed.
    Empty,
    /// Words with spaces; searching is not offered.
    Spaces,
    /// A scheme other than `http` and `https`, such as `file:` or `javascript:`.
    Scheme,
    /// Text that reads as neither a host nor a URL.
    NotAddress,
}

impl AddressError {
    /// The line shown under the address field.
    #[must_use]
    pub fn message(self) -> &'static str {
        match self {
            Self::Empty => text::browser::ADDRESS_EMPTY.get(),
            Self::Spaces => text::browser::ADDRESS_SPACES.get(),
            Self::Scheme => text::browser::ADDRESS_SCHEME.get(),
            Self::NotAddress => text::browser::ADDRESS_INVALID.get(),
        }
    }
}

/// Turns what the user typed into a URL to load.
///
/// `http://` and `https://` URLs and `about:blank` pass as typed. A bare host
/// gets `https://`, except local hosts (`localhost`, IP literals) which get
/// `http://` because development servers rarely speak TLS.
///
/// # Errors
///
/// Returns why the text is not loaded: empty, containing spaces (there is no
/// search), another scheme, or no recognisable host.
pub fn normalize(input: &str) -> Result<String, AddressError> {
    let typed = input.trim();
    if typed.is_empty() {
        return Err(AddressError::Empty);
    }
    if typed.chars().any(char::is_whitespace) {
        return Err(AddressError::Spaces);
    }
    if let Some((scheme, rest)) = typed.split_once("://") {
        let web = scheme.eq_ignore_ascii_case("http") || scheme.eq_ignore_ascii_case("https");
        return match (web, host(rest)) {
            (false, _) => Err(AddressError::Scheme),
            (true, "") => Err(AddressError::NotAddress),
            (true, _) => Ok(typed.to_owned()),
        };
    }
    if typed.eq_ignore_ascii_case(BLANK) {
        return Ok(BLANK.to_owned());
    }
    // `name:` not followed by a port number is a scheme such as `mailto:` or `data:`.
    if !typed.starts_with('[')
        && let Some((_, after)) = typed.split_once(':')
        && !after.starts_with(|c: char| c.is_ascii_digit())
    {
        return Err(AddressError::Scheme);
    }
    let host = host(typed);
    if is_local(host) {
        return Ok(format!("http://{typed}"));
    }
    if is_domain(host) {
        return Ok(format!("https://{typed}"));
    }
    Err(AddressError::NotAddress)
}

/// The host of `rest`, the part of a URL after `scheme://`, without port or user.
fn host(rest: &str) -> &str {
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let authority = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    if let Some(inner) = authority.strip_prefix('[') {
        return inner.split_once(']').map_or(authority, |(ip, _)| ip);
    }
    match authority.rsplit_once(':') {
        Some((host, port)) if port.chars().all(|c| c.is_ascii_digit()) => host,
        _ => authority,
    }
}

/// Whether `host` is this machine or an IP literal.
fn is_local(host: &str) -> bool {
    let lower = host.to_ascii_lowercase();
    lower == "localhost"
        || lower.ends_with(".localhost")
        || host.parse::<std::net::IpAddr>().is_ok()
}

/// Whether `host` reads as a domain name such as `example.com`, internationalized ones included.
fn is_domain(host: &str) -> bool {
    let labels: Vec<&str> = host.split('.').collect();
    let well_formed = labels.iter().all(|label| {
        !label.is_empty()
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label.chars().all(|c| c == '-' || c.is_alphanumeric())
    });
    let top = labels.last().copied().unwrap_or_default();
    labels.len() >= 2
        && well_formed
        && top.chars().count() >= 2
        && !top.chars().all(|c| c.is_ascii_digit())
}

/// The title of a tab: the page's title, else its host, else "New tab".
#[must_use]
pub fn tab_title(title: Option<&str>, url: &str) -> String {
    if let Some(title) = title.map(str::trim).filter(|title| !title.is_empty()) {
        return title.chars().take(MAX_TITLE_CHARS).collect();
    }
    let host = url
        .split_once("://")
        .map(|(_, rest)| host(rest))
        .filter(|host| !host.is_empty());
    host.map_or_else(|| text::browser::NEW_TAB.get().to_owned(), str::to_owned)
}

/// Text shown in the address field for `url`; the blank page shows nothing.
#[must_use]
pub fn shown_address(url: &str) -> &str {
    if url.eq_ignore_ascii_case(BLANK) {
        ""
    } else {
        url
    }
}

/// Message the page script posts when the user presses inside the page.
pub const PAGE_PRESSED: &str = "krill:page-pressed";

/// Script run in every page and frame that reports presses inside the page.
///
/// A press on the web view goes to the OS view and never reaches the app, so
/// the page tells the app that the keys moved to it. The listener is added
/// before any page script runs, so the page cannot stop it first.
pub const PAGE_PRESS_SCRIPT: &str = "window.addEventListener('pointerdown', () => { \
     if (window.ipc) { window.ipc.postMessage('krill:page-pressed'); } }, true);";

/// Whether the address field keeps its text when the page goes to another address.
///
/// It keeps it only while the user edits it: the field has the keys and its text
/// differs from `url`, the address the tab showed before.
#[must_use]
pub fn keeps_typed(focused: bool, typed: &str, url: &str) -> bool {
    focused && typed != shown_address(url)
}

/// Browser tabs whose web view is alive, most recently shown first.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Live {
    recent: Vec<String>,
}

impl Live {
    /// Records that tab `id` is on screen; returns the tabs whose web views to release.
    pub fn show(&mut self, id: &str) -> Vec<String> {
        self.recent.retain(|live| live != id);
        self.recent.insert(0, id.to_owned());
        if self.recent.len() > LIVE_LIMIT {
            self.recent.split_off(LIVE_LIMIT)
        } else {
            Vec::new()
        }
    }

    /// Forgets tab `id`, after it closed or its web view was released.
    pub fn forget(&mut self, id: &str) {
        self.recent.retain(|live| live != id);
    }

    /// Whether tab `id` may keep its web view.
    #[must_use]
    pub fn is_live(&self, id: &str) -> bool {
        self.recent.iter().any(|live| live == id)
    }
}

/// What the window draws above the middle area that a native web view would hide.
///
/// A web view is a native child view drawn over everything the app draws, so
/// it hides while anything of the app's should be seen on top of it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Cover {
    /// A picker, settings, or a machine menu or window is open.
    pub modal: bool,
    /// Corner notices are on screen.
    pub toasts: bool,
}

/// Whether a web view whose right edge is at `right` should be seen.
///
/// `shown` says whether its tab is on screen and `viewport_width` is the
/// window's width. Corner notices only hide a web view that reaches under
/// their column at the right of the window.
#[must_use]
pub fn visible(shown: bool, cover: Cover, right: f32, viewport_width: f32) -> bool {
    let under_toasts = cover.toasts && right > viewport_width - toasts::COLUMN;
    shown && !cover.modal && !under_toasts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 주소_입력을_불러올_주소로_바꾼다() {
        assert_eq!(
            normalize("example.com"),
            Ok("https://example.com".to_owned())
        );
        assert_eq!(
            normalize("  docs.rs/wry?x=1#a "),
            Ok("https://docs.rs/wry?x=1#a".to_owned())
        );
        assert_eq!(normalize("한국.kr"), Ok("https://한국.kr".to_owned()));
        assert_eq!(
            normalize("example.com:8443/x"),
            Ok("https://example.com:8443/x".to_owned())
        );
        assert_eq!(
            normalize("HTTP://Example.com"),
            Ok("HTTP://Example.com".to_owned())
        );
        assert_eq!(normalize("https://a.b/c"), Ok("https://a.b/c".to_owned()));
        assert_eq!(normalize("about:blank"), Ok(BLANK.to_owned()));
    }

    #[test]
    fn 로컬_주소는_http로_연다() {
        assert_eq!(
            normalize("localhost:3000"),
            Ok("http://localhost:3000".to_owned())
        );
        assert_eq!(normalize("localhost"), Ok("http://localhost".to_owned()));
        assert_eq!(
            normalize("app.localhost/x"),
            Ok("http://app.localhost/x".to_owned())
        );
        assert_eq!(
            normalize("127.0.0.1:8080"),
            Ok("http://127.0.0.1:8080".to_owned())
        );
        assert_eq!(
            normalize("192.168.0.4"),
            Ok("http://192.168.0.4".to_owned())
        );
        assert_eq!(normalize("[::1]:5173"), Ok("http://[::1]:5173".to_owned()));
    }

    #[test]
    fn 주소가_아닌_입력은_까닭과_함께_거절한다() {
        assert_eq!(normalize("   "), Err(AddressError::Empty));
        assert_eq!(normalize("rust gpui"), Err(AddressError::Spaces));
        assert_eq!(normalize("file:///etc/hosts"), Err(AddressError::Scheme));
        assert_eq!(normalize("javascript:alert(1)"), Err(AddressError::Scheme));
        assert_eq!(normalize("mailto:a@b.com"), Err(AddressError::Scheme));
        assert_eq!(normalize("data:text/html,hi"), Err(AddressError::Scheme));
        assert_eq!(normalize("https://"), Err(AddressError::NotAddress));
        assert_eq!(normalize("gpui"), Err(AddressError::NotAddress));
        assert_eq!(normalize("a..b"), Err(AddressError::NotAddress));
        assert_eq!(normalize("1.2.3"), Err(AddressError::NotAddress));
        assert_eq!(normalize("-a.com"), Err(AddressError::NotAddress));
        assert_ne!(AddressError::Spaces.message(), "");
    }

    #[test]
    fn 탭_제목은_페이지_제목_호스트_새_탭_순이다() {
        assert_eq!(tab_title(Some("  Rust  "), "https://rust-lang.org"), "Rust");
        assert_eq!(
            tab_title(Some(""), "https://user@docs.rs:443/wry"),
            "docs.rs"
        );
        assert_eq!(tab_title(None, BLANK), "새 탭");
        assert_eq!(tab_title(None, ""), "새 탭");
        let long = "가".repeat(500);
        assert_eq!(tab_title(Some(&long), BLANK).chars().count(), 200);
        assert_eq!(shown_address(BLANK), "");
        assert_eq!(shown_address("https://a.b"), "https://a.b");
    }

    #[test]
    fn 주소_칸은_편집_중일_때만_페이지_주소를_막는다() {
        let url = "https://a.b/index.html";
        // Not focused: the page's new address always shows.
        assert!(!keeps_typed(false, url, url));
        assert!(!keeps_typed(false, "https://typed", url));
        // Focused but untouched: the field follows the page.
        assert!(!keeps_typed(true, url, url));
        assert!(!keeps_typed(true, "", BLANK));
        // Focused and edited: what the user typed stays.
        assert!(keeps_typed(true, "https://a.b/in", url));
        assert!(keeps_typed(true, "exa", BLANK));
    }

    #[test]
    fn 페이지_누름_스크립트는_보내는_메시지와_같다() {
        assert!(PAGE_PRESS_SCRIPT.contains(PAGE_PRESSED));
        assert!(PAGE_PRESS_SCRIPT.contains("true);"));
    }

    #[test]
    fn 탭_id는_다른_탭과_겹치지_않는다() {
        assert!(is_tab(&tab_id(3)));
        assert!(!is_tab("inbox:"));
        assert!(!is_tab("/r/browser:1"));
        assert!(!is_tab("wiki:pages/a.md"));
    }

    #[test]
    fn 웹_보기는_최근에_보인_두_탭만_살린다() {
        let mut live = Live::default();
        let none: [String; 0] = [];
        assert_eq!(live.show("browser:1"), none);
        assert_eq!(live.show("browser:2"), none);
        // Showing a live tab again keeps both.
        assert_eq!(live.show("browser:1"), none);
        assert_eq!(live.show("browser:3"), ["browser:2"]);
        assert!(live.is_live("browser:1"));
        assert!(!live.is_live("browser:2"));
        live.forget("browser:3");
        assert!(!live.is_live("browser:3"));
        assert_eq!(live.show("browser:2"), none);
    }

    #[test]
    fn 겹침이_뜨면_웹_보기를_숨긴다() {
        let none = Cover::default();
        assert!(visible(true, none, 900.0, 1200.0));
        assert!(!visible(false, none, 900.0, 1200.0));
        let modal = Cover {
            modal: true,
            toasts: false,
        };
        assert!(!visible(true, modal, 900.0, 1200.0));
        let toasts = Cover {
            modal: false,
            toasts: true,
        };
        // Notices sit in the right 312 px; a web view left of them stays.
        assert!(visible(true, toasts, 888.0, 1200.0));
        assert!(!visible(true, toasts, 889.0, 1200.0));
    }
}
