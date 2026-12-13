//! Generation of the wiki index and log entries.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::fs;
use std::io::{self, Read as _};
use std::path::Path;

use ignore::WalkBuilder;
use krill_protocol::wire::MAX_PAYLOAD;

use super::WikiError;
use super::page::{Page, parse, title_of, validate_path};
use super::share::names::is_internal;

/// Reports whether a wiki-relative path is a page eligible for the contents and search.
pub fn is_indexed_page(path: &str) -> bool {
    !is_internal(path) && validate_path(path).is_ok()
}

/// Visits safe page paths without following symbolic links or retaining page bodies.
///
/// # Errors
/// Returns an error from the walk or visitor.
pub fn visit_page_paths(
    root: &Path,
    mut visit: impl FnMut(&str) -> Result<(), WikiError>,
) -> Result<(), WikiError> {
    let pages = root.join("pages");
    match pages.symlink_metadata() {
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => return Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    }
    let walk = WalkBuilder::new(pages)
        .standard_filters(false)
        .filter_entry(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .build();
    for entry in walk {
        let entry = entry.map_err(io::Error::other)?;
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        if let Ok(path) = entry.path().strip_prefix(root)
            && let Some(path) = path.to_str()
        {
            #[cfg(windows)]
            let normalized = path.replace('\\', "/");
            #[cfg(windows)]
            let path = normalized.as_str();
            if is_indexed_page(path) {
                visit(path)?;
            }
        }
    }
    Ok(())
}

/// Reads and parses one page using at most one RPC frame of input.
///
/// Files larger than the frame limit are omitted from indexing.
///
/// # Errors
/// Returns an error when the path is invalid or the file cannot be opened or read as UTF-8.
pub fn read_indexed_page(root: &Path, path: &str) -> Result<Option<Page>, WikiError> {
    validate_path(path)?;
    let file = fs::File::open(root.join(path))?;
    if file.metadata()?.len() > MAX_PAYLOAD as u64 {
        return Ok(None);
    }
    let mut text = String::new();
    let bytes = file
        .take(MAX_PAYLOAD as u64 + 1)
        .read_to_string(&mut text)?;
    Ok((bytes <= MAX_PAYLOAD).then(|| parse(path, &text)))
}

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
    for page in pages.iter().filter(|page| is_indexed_page(&page.path)) {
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
    fn internal_and_bot_copies_not_in_contents() {
        let out = render_index(&[
            page(".krill/outbox/notes.md", "internal"),
            page("bots/web/MEMORY.md", "memory copy"),
            page("pages/.krill/notes.md", "hidden page"),
            page("pages/guide.md", "visible page"),
        ]);
        assert!(out.contains("[guide](pages/guide.md)"), "{out}");
        assert!(
            !out.contains(".krill") && !out.contains("MEMORY.md"),
            "{out}"
        );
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
