//! The wiki as plain data: page keys, list rows, front matter, and the add form.
//!
//! The panel's Wiki tab and the centre's wiki page tabs draw from these types;
//! nothing here touches gpui, so the rules are tested without a window.

pub mod links;
pub mod markdown;

use std::time::Duration;

use krill_client::ClientError;
use krill_protocol::errors;
use krill_protocol::orch::{Caller, RequestKey};
use krill_protocol::wiki::{AddParams, Branch, MAX_RAW_BYTES, PageSummary, RawKind, SearchHit};

use crate::git_panel;
use crate::text;

/// Pause after typing before the wiki is searched.
pub const DEBOUNCE: Duration = Duration::from_millis(250);
/// Hits asked of `wiki.search`; the daemon allows up to 100.
pub const SEARCH_LIMIT: u32 = 50;
/// Most pages the list keeps; the rest are counted.
pub const MAX_PAGES: usize = 2000;
/// Characters a title or excerpt keeps in a list row.
const MAX_ROW_CHARS: usize = 200;
/// Characters a name made from a memo or link keeps.
const MAX_NAME_CHARS: usize = 40;
/// Terminal number the daemon treats as the user rather than an agent.
const USER: u32 = 0;

/// Tab id prefix of a shared wiki page.
const SHARED_PREFIX: &str = "wiki:";
/// Tab id prefix of a page in one host's wiki: the host name, a NUL, then the path.
const HOST_PREFIX: &str = "wiki@";

/// A page of the wiki: which branch it is on and its wiki-relative path.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PageRef {
    /// Wiki-relative path such as `pages/profile.md`.
    pub path: String,
    /// Branch holding the page; the shared wiki unless a search hit said otherwise.
    pub branch: Branch,
}

impl PageRef {
    /// A page of the shared (or only) wiki.
    #[must_use]
    pub fn shared(path: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            branch: Branch::Shared,
        }
    }

    /// The same branch's page at `path`, for a link followed from this page.
    #[must_use]
    pub fn sibling(&self, path: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            branch: self.branch.clone(),
        }
    }

    /// The id of this page's tab among the file tabs.
    ///
    /// File tabs use absolute daemon paths, which never start with these prefixes.
    #[must_use]
    pub fn key(&self) -> String {
        match &self.branch {
            Branch::Shared => format!("{SHARED_PREFIX}{}", self.path),
            Branch::Host { name } => format!("{HOST_PREFIX}{name}\0{}", self.path),
        }
    }

    /// Reads a tab id made by [`Self::key`]; any other id is `None`.
    #[must_use]
    pub fn from_key(key: &str) -> Option<Self> {
        if let Some(path) = key.strip_prefix(SHARED_PREFIX) {
            return Some(Self::shared(path));
        }
        let (name, path) = key.strip_prefix(HOST_PREFIX)?.split_once('\0')?;
        Some(Self {
            path: path.to_owned(),
            branch: Branch::Host {
                name: name.to_owned(),
            },
        })
    }

    /// Whether `id` names a wiki page tab rather than a file.
    #[must_use]
    pub fn is_key(id: &str) -> bool {
        id.starts_with(SHARED_PREFIX) || id.starts_with(HOST_PREFIX)
    }

    /// The file name without `.md`, for a page whose title is not known yet.
    #[must_use]
    pub fn file_title(&self) -> &str {
        let name = self.path.rsplit('/').next().unwrap_or(&self.path);
        name.strip_suffix(".md").unwrap_or(name)
    }

    /// Where the page lives, as a header line: the path, after the host for a host page.
    #[must_use]
    pub fn location(&self) -> String {
        match &self.branch {
            Branch::Shared => self.path.clone(),
            Branch::Host { name } => format!("{name} · {}", self.path),
        }
    }
}

/// One line of the Wiki tab's list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    /// The page the line opens.
    pub page: PageRef,
    /// Page title.
    pub title: String,
    /// The summary or search excerpt, else where the page lives.
    pub detail: String,
}

/// List lines with the number left out by the cap.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Rows {
    /// Lines in the daemon's order.
    pub rows: Vec<Row>,
    /// Entries past the cap that are not kept.
    pub more: usize,
}

/// Lines of a `wiki.list` answer, capped at [`MAX_PAGES`].
#[must_use]
pub fn page_rows(pages: Vec<PageSummary>) -> Rows {
    let more = pages.len().saturating_sub(MAX_PAGES);
    let rows = pages
        .into_iter()
        .take(MAX_PAGES)
        .map(|page| {
            let detail = if page.summary.trim().is_empty() {
                page.path.clone()
            } else {
                one_line(&page.summary)
            };
            Row {
                title: title_or_path(&page.title, &page.path),
                page: PageRef::shared(page.path),
                detail,
            }
        })
        .collect();
    Rows { rows, more }
}

/// Lines of a `wiki.search` answer, best match first, capped at [`SEARCH_LIMIT`].
#[must_use]
pub fn hit_rows(hits: Vec<SearchHit>) -> Rows {
    let limit = usize::try_from(SEARCH_LIMIT).unwrap_or(usize::MAX);
    let more = hits.len().saturating_sub(limit);
    let rows = hits
        .into_iter()
        .take(limit)
        .map(|hit| {
            let page = PageRef {
                path: hit.path,
                branch: hit.branch,
            };
            let excerpt = one_line(&hit.snippet);
            let detail = match (&page.branch, excerpt.is_empty()) {
                (Branch::Shared, false) => excerpt,
                (Branch::Shared, true) => page.path.clone(),
                (Branch::Host { name }, false) => format!("{name} · {excerpt}"),
                (Branch::Host { .. }, true) => page.location(),
            };
            Row {
                title: title_or_path(&hit.title, &page.path),
                page,
                detail,
            }
        })
        .collect();
    Rows { rows, more }
}

fn title_or_path(title: &str, path: &str) -> String {
    let title = one_line(title);
    if title.is_empty() {
        PageRef::shared(path).file_title().to_owned()
    } else {
        title
    }
}

/// Folds `text` onto one line and cuts it at [`MAX_ROW_CHARS`].
fn one_line(text: &str) -> String {
    let joined = text.split_whitespace().collect::<Vec<_>>().join(" ");
    cut(&joined, MAX_ROW_CHARS)
}

/// Cuts `text` after `max` characters, marking the cut with `…`.
fn cut(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((at, _)) => format!("{}…", text.get(..at).unwrap_or_default()),
        None => text.to_owned(),
    }
}

/// The title and summary of a page's `+++` front matter.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Front {
    /// The `title` value, if set.
    pub title: Option<String>,
    /// The `summary` value, if set.
    pub summary: Option<String>,
}

/// Splits a page into its front matter and the body after it.
///
/// Like the daemon, only a first line of `+++` opens the block, and a page whose
/// block never closes is all body.
#[must_use]
pub fn split_front(content: &str) -> (Front, &str) {
    let Some((first, rest)) = content.split_once('\n') else {
        return (Front::default(), content);
    };
    if first.trim_end_matches('\r') != "+++" {
        return (Front::default(), content);
    }
    let mut offset = 0;
    let mut front = Front::default();
    for line in rest.split_inclusive('\n') {
        let bare = line.trim_end_matches(['\r', '\n']);
        if bare == "+++" {
            let body = rest.get(offset + line.len()..).unwrap_or_default();
            return (front, body);
        }
        if let Some((key, value)) = bare.split_once('=') {
            let value = toml_string(value.trim());
            match key.trim() {
                "title" => front.title = value.filter(|title| !title.is_empty()),
                "summary" => front.summary = value.filter(|summary| !summary.is_empty()),
                _ => {}
            }
        }
        offset += line.len();
    }
    (Front::default(), content)
}

/// Reads a one-line TOML string: a basic string like JSON, or a literal one.
fn toml_string(value: &str) -> Option<String> {
    if value.starts_with('"') {
        return serde_json::from_str(value).ok();
    }
    value
        .strip_prefix('\'')
        .and_then(|rest| rest.strip_suffix('\''))
        .map(str::to_owned)
}

/// What the add form puts into the wiki.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum AddKind {
    /// A short text, stored as `memo.md`.
    #[default]
    Memo,
    /// A web address the curator reads later, stored as `link.md`.
    Link,
}

/// Why the add form cannot be sent.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AddError {
    /// Nothing was written.
    Empty,
    /// The link is not an `http` or `https` address.
    BadUrl,
    /// The memo is over the daemon's limit.
    TooLarge,
}

impl AddError {
    /// Words for the form.
    #[must_use]
    pub fn text(self) -> &'static str {
        match self {
            Self::Empty => text::wiki::ADD_EMPTY.get(),
            Self::BadUrl => text::wiki::URL_INVALID.get(),
            Self::TooLarge => text::wiki::TOO_LARGE.get(),
        }
    }
}

/// Builds the `wiki.add` request of the add form, as the user.
///
/// An empty `name` takes the memo's first line or the link's host.
///
/// # Errors
///
/// Returns [`AddError`] when the content is empty, the link is not a web
/// address, or the memo is over [`MAX_RAW_BYTES`].
pub fn add_params(
    kind: AddKind,
    name: &str,
    content: &str,
    request_id: String,
) -> Result<AddParams, AddError> {
    let (raw, url, text, fallback) = match kind {
        AddKind::Memo => {
            if content.trim().is_empty() {
                return Err(AddError::Empty);
            }
            if content.len() > MAX_RAW_BYTES {
                return Err(AddError::TooLarge);
            }
            let first = content
                .lines()
                .map(str::trim)
                .find(|line| !line.is_empty())
                .unwrap_or_default();
            (RawKind::Text, None, Some(content.to_owned()), first)
        }
        AddKind::Link => {
            let url = content.trim();
            if url.is_empty() {
                return Err(AddError::Empty);
            }
            let host = web_host(url).ok_or(AddError::BadUrl)?;
            (RawKind::Url, Some(url.to_owned()), None, host)
        }
    };
    let name = match name.trim() {
        "" => cut(fallback, MAX_NAME_CHARS),
        name => name.to_owned(),
    };
    Ok(AddParams {
        key: RequestKey {
            caller: Caller { terminal: USER },
            request_id,
            replay_only: false,
        },
        kind: raw,
        name,
        content_b64: None,
        url,
        text,
    })
}

/// The host of an `http` or `https` address without spaces, or `None`.
fn web_host(url: &str) -> Option<&str> {
    let rest = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))?;
    if url.chars().any(|ch| ch.is_whitespace() || ch.is_control()) {
        return None;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let host = authority.rsplit('@').next().unwrap_or_default();
    let host = host.split(':').next().unwrap_or_default();
    (!host.is_empty()).then_some(host)
}

/// Words for a failed wiki call.
#[must_use]
pub fn error_text(error: &ClientError) -> String {
    let ClientError::Rpc(rpc) = error else {
        return git_panel::error_text(error);
    };
    match rpc.message.as_str() {
        errors::NOT_FOUND => text::wiki::ERR_NOT_FOUND.get(),
        errors::WIKI_PATH_INVALID => text::wiki::ERR_PATH_INVALID.get(),
        errors::WIKI_TOO_LARGE => text::wiki::TOO_LARGE.get(),
        errors::WIKI_SOURCE_INVALID => text::wiki::URL_INVALID.get(),
        errors::WIKI_FORBIDDEN => text::wiki::ERR_FORBIDDEN.get(),
        errors::WIKI_INDEX => text::wiki::ERR_INDEX.get(),
        errors::WIKI_IO => text::wiki::ERR_IO.get(),
        errors::HOST_NOT_FOUND => text::wiki::ERR_HOST_NOT_FOUND.get(),
        _ => return git_panel::error_text(error),
    }
    .to_owned()
}

#[cfg(test)]
mod tests {
    use krill_protocol::rpc::RpcError;

    use super::*;

    fn summary(path: &str, title: &str, summary: &str) -> PageSummary {
        PageSummary {
            path: path.to_owned(),
            title: title.to_owned(),
            summary: summary.to_owned(),
        }
    }

    #[test]
    fn 페이지_키는_탭_id와_오간다() {
        let shared = PageRef::shared("pages/people/kim.md");
        assert_eq!(shared.key(), "wiki:pages/people/kim.md");
        assert_eq!(PageRef::from_key(&shared.key()), Some(shared.clone()));
        let host = PageRef {
            path: "pages/guide.md".to_owned(),
            branch: Branch::Host {
                name: "Jin's Mac: mini".to_owned(),
            },
        };
        assert_eq!(PageRef::from_key(&host.key()), Some(host.clone()));
        assert!(PageRef::is_key(&host.key()));
        // A file tab is an absolute daemon path and never reads as a page.
        assert!(!PageRef::is_key("/r/wiki:x.md"));
        assert_eq!(PageRef::from_key("/r/a.md"), None);
        assert_eq!(PageRef::from_key("wiki@no-separator"), None);
        assert_eq!(shared.file_title(), "kim");
        assert_eq!(host.location(), "Jin's Mac: mini · pages/guide.md");
        assert_eq!(host.sibling("pages/b.md").branch, host.branch);
    }

    #[test]
    fn 목록은_요약을_한_줄로_보이고_상한에서_자른다() {
        let rows = page_rows(vec![
            summary("pages/a.md", "A", "첫 줄\n  둘째 줄"),
            summary("pages/b.md", "", " "),
        ]);
        assert_eq!(rows.more, 0);
        assert_eq!(rows.rows[0].title, "A");
        assert_eq!(rows.rows[0].detail, "첫 줄 둘째 줄");
        // No title falls back to the file name, no summary to the path.
        assert_eq!(rows.rows[1].title, "b");
        assert_eq!(rows.rows[1].detail, "pages/b.md");
        let many = (0..MAX_PAGES + 3)
            .map(|index| summary(&format!("pages/{index}.md"), "t", ""))
            .collect();
        let capped = page_rows(many);
        assert_eq!(capped.rows.len(), MAX_PAGES);
        assert_eq!(capped.more, 3);
        let long = page_rows(vec![summary("pages/l.md", "t", &"가".repeat(300))]);
        assert_eq!(long.rows[0].detail.chars().count(), MAX_ROW_CHARS + 1);
    }

    #[test]
    fn 검색_결과는_갈래와_발췌를_줄로_바꾼다() {
        let hits = vec![
            SearchHit {
                path: "pages/guide.md".to_owned(),
                title: "안내".to_owned(),
                snippet: "공유 위키 안내".to_owned(),
                branch: Branch::Shared,
            },
            SearchHit {
                path: "pages/guide.md".to_owned(),
                title: "안내".to_owned(),
                snippet: String::new(),
                branch: Branch::Host {
                    name: "mini".to_owned(),
                },
            },
        ];
        let rows = hit_rows(hits);
        assert_eq!(rows.rows[0].detail, "공유 위키 안내");
        assert_eq!(rows.rows[0].page, PageRef::shared("pages/guide.md"));
        assert_eq!(rows.rows[1].detail, "mini · pages/guide.md");
        assert_eq!(
            rows.rows[1].page.key(),
            "wiki@mini\0pages/guide.md".to_owned()
        );
    }

    #[test]
    fn 앞머리에서_제목과_요약만_꺼낸다() {
        let page =
            "+++\ntitle = \"맥 \\\"미니\\\"\"\nsummary = 'Home server'\nupdated = 1\n+++\n# 본문\n";
        let (front, body) = split_front(page);
        assert_eq!(front.title.as_deref(), Some("맥 \"미니\""));
        assert_eq!(front.summary.as_deref(), Some("Home server"));
        assert_eq!(body, "# 본문\n");
        // CRLF fences, as the daemon accepts them.
        let (front, body) = split_front("+++\r\ntitle = \"T\"\r\n+++\r\nx");
        assert_eq!(front.title.as_deref(), Some("T"));
        assert_eq!(body, "x");
        // An unclosed block or no block leaves the whole page as body.
        assert_eq!(
            split_front("+++\ntitle = \"T\"\n").1,
            "+++\ntitle = \"T\"\n"
        );
        assert_eq!(split_front("본문만").1, "본문만");
        assert_eq!(split_front("").0, Front::default());
    }

    #[test]
    fn 넣기_인자는_메모와_링크를_구분한다() {
        let memo = add_params(AddKind::Memo, "", "\n  회의 메모  \n둘째", "r1".into()).unwrap();
        assert_eq!(memo.kind, RawKind::Text);
        assert_eq!(memo.name, "회의 메모");
        assert_eq!(memo.text.as_deref(), Some("\n  회의 메모  \n둘째"));
        assert_eq!((memo.url, memo.content_b64), (None, None));
        assert_eq!(memo.key.caller.terminal, USER);
        assert_eq!(memo.key.request_id, "r1");
        let link = add_params(
            AddKind::Link,
            " 글 ",
            " https://user@example.com:8080/a?b ",
            "r2".into(),
        )
        .unwrap();
        assert_eq!(link.kind, RawKind::Url);
        assert_eq!(link.name, "글");
        assert_eq!(
            link.url.as_deref(),
            Some("https://user@example.com:8080/a?b")
        );
        let unnamed = add_params(AddKind::Link, "", "http://example.com", "r3".into()).unwrap();
        assert_eq!(unnamed.name, "example.com");
        let long = add_params(AddKind::Memo, "", &"가".repeat(50), "r4".into()).unwrap();
        assert_eq!(long.name.chars().count(), MAX_NAME_CHARS + 1);
    }

    #[test]
    fn 넣기_입력이_틀리면_보내지_않는다() {
        let add = |kind, content: &str| add_params(kind, "", content, "r".into()).map(|_| ());
        assert_eq!(add(AddKind::Memo, " \n "), Err(AddError::Empty));
        assert_eq!(add(AddKind::Link, ""), Err(AddError::Empty));
        assert_eq!(add(AddKind::Link, "example.com"), Err(AddError::BadUrl));
        assert_eq!(
            add(AddKind::Link, "ftp://example.com"),
            Err(AddError::BadUrl)
        );
        assert_eq!(add(AddKind::Link, "https://"), Err(AddError::BadUrl));
        assert_eq!(add(AddKind::Link, "https://a b.com"), Err(AddError::BadUrl));
        let big = "a".repeat(MAX_RAW_BYTES + 1);
        assert_eq!(add(AddKind::Memo, &big), Err(AddError::TooLarge));
    }

    #[test]
    fn 오류_코드는_위키_문구로_바꾼다() {
        let rpc = |code: &str| {
            ClientError::Rpc(RpcError {
                code: -32000,
                message: code.to_owned(),
                data: None,
            })
        };
        assert_eq!(
            error_text(&rpc(errors::NOT_FOUND)),
            text::wiki::ERR_NOT_FOUND.get()
        );
        assert_eq!(
            error_text(&rpc(errors::WIKI_TOO_LARGE)),
            text::wiki::TOO_LARGE.get()
        );
        assert_eq!(
            error_text(&rpc(errors::WIKI_FORBIDDEN)),
            text::wiki::ERR_FORBIDDEN.get()
        );
        // An unknown code is shown as the daemon wrote it.
        assert_eq!(error_text(&rpc("something_new")), "something_new");
        assert_eq!(AddError::BadUrl.text(), text::wiki::URL_INVALID.get());
    }
}
