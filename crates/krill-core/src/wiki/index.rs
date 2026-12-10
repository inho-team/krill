//! Generation of the wiki index and log entries.

use std::collections::BTreeMap;
use std::fmt::Write as _;

use super::page::{Page, title_of};

/// Returns the folder heading for a page path: the folder below `pages/`, or `pages` at top level.
fn folder_of(path: &str) -> &str {
    let inner = path.strip_prefix("pages/").unwrap_or(path);
    match inner.rsplit_once('/') {
        Some((folder, _)) => folder,
        None => "pages",
    }
}

/// Renders `index.md`: pages grouped by folder, sorted by path.
///
/// The top-level group (`pages`) comes first, then sub-folders in name order.
pub fn render_index(pages: &[Page]) -> String {
    let mut groups: BTreeMap<(bool, &str), Vec<&Page>> = BTreeMap::new();
    for page in pages {
        let folder = folder_of(&page.path);
        groups
            .entry((folder != "pages", folder))
            .or_default()
            .push(page);
    }
    let mut out = String::from("<!-- krill이 만든 파일입니다. 고치지 마세요. -->\n# Wiki index\n");
    for ((_, folder), mut group) in groups {
        group.sort_by(|a, b| a.path.cmp(&b.path));
        let _ = write!(out, "\n## {folder}\n\n");
        for page in group {
            let _ = write!(out, "- [{}]({})", title_of(page), page.path);
            let summary = page
                .front
                .as_ref()
                .map(|front| front.summary.as_str())
                .filter(|summary| !summary.is_empty());
            if let Some(summary) = summary {
                let _ = write!(out, " — {summary}");
            }
            out.push('\n');
        }
    }
    out
}

/// Renders one `log.md` entry.
///
/// `stamp` is a preformatted local time such as `2026-12-09 14:30`. The result
/// is a `## <stamp> · <heading>` line followed by each of `lines` on its own line.
pub fn log_entry(stamp: &str, heading: &str, lines: &[String]) -> String {
    let mut out = format!("## {stamp} · {heading}\n");
    for line in lines {
        out.push_str(line);
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wiki::page::parse;

    fn page(path: &str, front: &str) -> Page {
        parse(path, front)
    }

    #[test]
    fn index_tolerates_missing_front_matter() {
        let out = render_index(&[page("pages/people/kim.md", "just text")]);
        assert!(out.contains("- [kim](pages/people/kim.md)\n"), "{out}");
        assert!(!out.contains(" — "));
    }

    #[test]
    fn index_groups_by_folder_sorted() {
        let pages = [
            page(
                "pages/people/lee.md",
                "+++\ntitle = \"Lee\"\nsummary = \"Dev\"\n+++\n",
            ),
            page(
                "pages/profile.md",
                "+++\ntitle = \"Profile\"\nsummary = \"Me\"\n+++\n",
            ),
            page("pages/people/kim.md", "+++\ntitle = \"Kim\"\n+++\n"),
        ];
        let expected = "<!-- krill이 만든 파일입니다. 고치지 마세요. -->\n\
# Wiki index\n\
\n\
## pages\n\
\n\
- [Profile](pages/profile.md) — Me\n\
\n\
## people\n\
\n\
- [Kim](pages/people/kim.md)\n\
- [Lee](pages/people/lee.md) — Dev\n";
        assert_eq!(render_index(&pages), expected);
    }

    #[test]
    fn log_entry_format() {
        let lines = vec!["- a".to_owned(), "- b".to_owned()];
        assert_eq!(
            log_entry("2026-12-09 14:30", "ingest", &lines),
            "## 2026-12-09 14:30 · ingest\n- a\n- b\n"
        );
    }
}
