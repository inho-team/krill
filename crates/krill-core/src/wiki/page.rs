//! Wiki page parsing, path validation and directory scanning.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Deserialize;

use super::WikiError;

/// Metadata block at the top of a page, delimited by `+++` lines.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Default)]
pub struct FrontMatter {
    /// Human-readable page title.
    #[serde(default)]
    pub title: String,
    /// One-line description shown in the index.
    #[serde(default)]
    pub summary: String,
    /// Last update time as Unix milliseconds.
    #[serde(default)]
    pub updated: i64,
    /// Where the page's facts came from.
    #[serde(default)]
    pub sources: Vec<String>,
}

/// A wiki page split into front matter and body.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Page {
    /// Path relative to the wiki root, such as `pages/people/kim.md`.
    pub path: String,
    /// Parsed front matter, if the page has a valid one.
    pub front: Option<FrontMatter>,
    /// The page text after the front matter (the whole text without one).
    pub body: String,
}

/// Splits `text` into the TOML block and the body after it.
fn split_front(text: &str) -> Option<(&str, &str)> {
    let (first, rest) = text.split_once('\n')?;
    if first.trim_end_matches('\r') != "+++" {
        return None;
    }
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end_matches(['\r', '\n']) == "+++" {
            let toml = rest.get(..offset)?;
            let body = rest.get(offset + line.len()..)?;
            return Some((toml, body));
        }
        offset += line.len();
    }
    None
}

/// Parses a page; a missing or malformed front matter yields `front: None`.
///
/// This never fails. When the front matter is unusable, the whole text is
/// kept as the body so no content is lost.
pub fn parse(path: &str, text: &str) -> Page {
    let parsed = split_front(text)
        .and_then(|(toml, body)| toml::from_str::<FrontMatter>(toml).ok().map(|f| (f, body)));
    match parsed {
        Some((front, body)) => Page {
            path: path.to_owned(),
            front: Some(front),
            body: body.to_owned(),
        },
        None => Page {
            path: path.to_owned(),
            front: None,
            body: text.to_owned(),
        },
    }
}

/// Returns the front matter title, or the file name without `.md`.
pub fn title_of(page: &Page) -> String {
    let title = page
        .front
        .as_ref()
        .map(|front| front.title.as_str())
        .filter(|title| !title.is_empty());
    if let Some(title) = title {
        return title.to_owned();
    }
    let name = page.path.rsplit('/').next().unwrap_or(&page.path);
    name.strip_suffix(".md").unwrap_or(name).to_owned()
}

/// Checks that `path` is a safe wiki page path.
///
/// # Errors
///
/// Returns [`WikiError::PathInvalid`] unless the path starts with `pages/`,
/// ends with `.md`, uses only `/` separators and has no empty, `.`-prefixed
/// (including `..`) or NUL-containing component. Windows-reserved characters
/// (`<>:"|?*`) are rejected too, which also blocks drive prefixes and NTFS
/// alternate data streams. Each component must be a single normal path component.
pub fn validate_path(path: &str) -> Result<(), WikiError> {
    let invalid = || WikiError::PathInvalid(path.to_owned());
    let reserved = |c: char| c == '\\' || c == '\0' || "<>:\"|?*".contains(c);
    if path.contains(reserved) || path.strip_suffix(".md").is_none() {
        return Err(invalid());
    }
    let mut parts = path.split('/');
    if parts.next() != Some("pages") {
        return Err(invalid());
    }
    let mut count = 0;
    for part in parts {
        let mut components = Path::new(part).components();
        let single_normal =
            matches!(components.next(), Some(Component::Normal(_))) && components.next().is_none();
        if part.is_empty() || part.starts_with('.') || !single_normal {
            return Err(invalid());
        }
        count += 1;
    }
    if count == 0 {
        return Err(invalid());
    }
    Ok(())
}

/// Reads every `.md` file under `root/pages`, sorted by path.
///
/// Symbolic links are skipped, not followed. A missing `pages` directory
/// yields an empty list.
///
/// # Errors
///
/// Returns [`WikiError::Io`] when a directory or file cannot be read.
pub fn scan(root: &Path) -> Result<Vec<Page>, WikiError> {
    let mut pages = Vec::new();
    let mut pending: Vec<(PathBuf, String)> = vec![(root.join("pages"), "pages".to_owned())];
    while let Some((dir, prefix)) = pending.pop() {
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && prefix == "pages" => {
                continue;
            }
            Err(error) => return Err(error.into()),
        };
        for entry in entries {
            let entry = entry?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let kind = entry.file_type()?;
            let rel = format!("{prefix}/{name}");
            if kind.is_dir() {
                pending.push((entry.path(), rel));
            } else if kind.is_file() && name.strip_suffix(".md").is_some() {
                let text = fs::read_to_string(entry.path())?;
                pages.push(parse(&rel, &text));
            }
        }
    }
    pages.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(pages)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_toml_front_matter() {
        let text = "+++\ntitle = \"Kim\"\nsummary = \"Owner\"\nupdated = 42\nsources = [\"a\", \"b\"]\n+++\n# Body\n";
        let page = parse("pages/kim.md", text);
        let front = page.front.expect("front matter");
        assert_eq!(front.title, "Kim");
        assert_eq!(front.summary, "Owner");
        assert_eq!(front.updated, 42);
        assert_eq!(front.sources, vec!["a".to_owned(), "b".to_owned()]);
        assert_eq!(page.body, "# Body\n");
    }

    #[test]
    fn malformed_or_missing_front_matter_is_none() {
        let bad = parse("pages/a.md", "+++\ntitle = = x\n+++\nbody\n");
        assert!(bad.front.is_none());
        assert_eq!(bad.body, "+++\ntitle = = x\n+++\nbody\n");
        let open = parse("pages/b.md", "+++\ntitle = \"x\"\nbody\n");
        assert!(open.front.is_none());
        assert!(parse("pages/c.md", "plain\n").front.is_none());
    }

    #[test]
    fn title_falls_back_to_file_name() {
        let page = parse("pages/people/kim.md", "no front");
        assert_eq!(title_of(&page), "kim");
    }

    #[test]
    fn validate_path_cases() {
        for ok in ["pages/profile.md", "pages/people/kim.md"] {
            assert!(validate_path(ok).is_ok(), "{ok}");
        }
        for bad in [
            "../x.md",
            "/etc/x.md",
            "pages/../index.md",
            "index.md",
            "pages/a.txt",
            "pages/.hidden.md",
            "pages\\a.md",
            "pages/.md",
            "pages//a.md",
            "pages/C:/x.md",
            "pages/a.md:s.md",
            "pages/a?.md",
            "pages/",
        ] {
            assert!(
                matches!(validate_path(bad), Err(WikiError::PathInvalid(_))),
                "{bad}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn scan_skips_symlinks() {
        let root = std::env::temp_dir().join(format!("krill-wiki-scan-{}", std::process::id()));
        drop(fs::remove_dir_all(&root));
        fs::create_dir_all(root.join("pages/people")).expect("mkdir");
        fs::write(root.join("pages/profile.md"), "hello").expect("write");
        fs::write(root.join("pages/people/kim.md"), "kim").expect("write");
        fs::write(root.join("pages/note.txt"), "x").expect("write");
        fs::write(root.join("outside.md"), "secret").expect("write");
        std::os::unix::fs::symlink(root.join("outside.md"), root.join("pages/link.md"))
            .expect("symlink file");
        std::os::unix::fs::symlink(&root, root.join("pages/loop")).expect("symlink dir");
        let pages = scan(&root).expect("scan");
        let paths: Vec<&str> = pages.iter().map(|p| p.path.as_str()).collect();
        assert_eq!(paths, ["pages/people/kim.md", "pages/profile.md"]);
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn scan_without_pages_dir_is_empty() {
        let root = std::env::temp_dir().join(format!("krill-wiki-empty-{}", std::process::id()));
        assert!(scan(&root).expect("scan").is_empty());
    }
}
