//! Where a link on a wiki page leads: another page of the wiki, or the web.
//!
//! The daemon writes `index.md` links from the wiki root (`pages/a.md`), and
//! pages may link relative to their own folder (`../b.md`, `c.md`). Only paths
//! the daemon will show are pages: `index.md`, `log.md`, and `.md` files under
//! `pages/`. Anything else, such as a raw source, is not followed.

/// What following a link does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Target {
    /// Opens this wiki-relative page on the same branch.
    Page(String),
    /// Opens this address in the system browser.
    Web(String),
}

/// Resolves `target` written on the page at `from`; `None` when the link is not followed.
#[must_use]
pub fn resolve(from: &str, target: &str) -> Option<Target> {
    let target = target.trim();
    if target.starts_with("http://")
        || target.starts_with("https://")
        || target.starts_with("mailto:")
    {
        return (!target.contains(char::is_whitespace)).then(|| Target::Web(target.to_owned()));
    }
    // Other schemes (`file:`, `javascript:` …) are not followed.
    if target
        .split(['/', '#', '?'])
        .next()
        .is_some_and(|head| head.contains(':'))
    {
        return None;
    }
    let path = target.split(['#', '?']).next().unwrap_or_default();
    if path.is_empty() {
        return None;
    }
    let path = percent_decode(path)?;
    let joined = if let Some(rooted) = path.strip_prefix('/') {
        rooted.to_owned()
    } else if ["pages/", "raw/"].iter().any(|root| path.starts_with(root))
        || path == "index.md"
        || path == "log.md"
    {
        path
    } else {
        let folder = from.rsplit_once('/').map_or("", |(folder, _)| folder);
        if folder.is_empty() {
            path
        } else {
            format!("{folder}/{path}")
        }
    };
    let normal = normalize(&joined)?;
    is_page(&normal).then_some(Target::Page(normal))
}

/// Folds `.` and `..` parts; `None` when the path climbs out of the wiki root.
fn normalize(path: &str) -> Option<String> {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                let _parent = parts.pop()?;
            }
            part => parts.push(part),
        }
    }
    Some(parts.join("/"))
}

/// Whether the daemon shows `path` with `wiki.show`.
fn is_page(path: &str) -> bool {
    if path == "index.md" || path == "log.md" {
        return true;
    }
    let reserved = |ch: char| ch == '\\' || ch == '\0' || "<>:\"|?*".contains(ch);
    path.starts_with("pages/")
        && path
            .strip_suffix(".md")
            .is_some_and(|stem| stem.len() > "pages/".len())
        && !path.contains(reserved)
        && !path.split('/').any(|part| part.starts_with('.'))
}

/// Decodes `%XX` escapes as UTF-8; `None` for a broken escape or invalid UTF-8.
fn percent_decode(text: &str) -> Option<String> {
    if !text.contains('%') {
        return Some(text.to_owned());
    }
    let mut bytes = Vec::with_capacity(text.len());
    let mut rest = text.as_bytes().iter();
    while let Some(&byte) = rest.next() {
        if byte == b'%' {
            let high = hex(*rest.next()?)?;
            let low = hex(*rest.next()?)?;
            bytes.push((high << 4) | low);
        } else {
            bytes.push(byte);
        }
    }
    String::from_utf8(bytes).ok()
}

fn hex(byte: u8) -> Option<u8> {
    char::from(byte)
        .to_digit(16)
        .and_then(|digit| u8::try_from(digit).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(path: &str) -> Target {
        Target::Page(path.to_owned())
    }

    #[test]
    fn 목차의_링크는_뿌리에서_찾는다() {
        assert_eq!(
            resolve("index.md", "pages/profile.md"),
            Some(page("pages/profile.md"))
        );
        assert_eq!(
            resolve("index.md", "./pages/a.md#요약"),
            Some(page("pages/a.md"))
        );
        // A page may also write root paths.
        assert_eq!(
            resolve("pages/people/kim.md", "pages/b.md"),
            Some(page("pages/b.md"))
        );
        assert_eq!(
            resolve("pages/people/kim.md", "/pages/c.md"),
            Some(page("pages/c.md"))
        );
        assert_eq!(resolve("pages/a.md", "../index.md"), Some(page("index.md")));
    }

    #[test]
    fn 상대_링크는_페이지_폴더에서_찾는다() {
        assert_eq!(
            resolve("pages/people/kim.md", "lee.md"),
            Some(page("pages/people/lee.md"))
        );
        assert_eq!(
            resolve("pages/people/kim.md", "../topics/mac.md"),
            Some(page("pages/topics/mac.md"))
        );
        assert_eq!(
            resolve("pages/a.md", "%EB%A9%94%EB%AA%A8%20%EB%AA%A9%EB%A1%9D.md"),
            Some(page("pages/메모 목록.md"))
        );
    }

    #[test]
    fn 웹_주소는_브라우저로_보낸다() {
        assert_eq!(
            resolve("pages/a.md", " https://example.com/x?y#z "),
            Some(Target::Web("https://example.com/x?y#z".to_owned()))
        );
        assert_eq!(
            resolve("pages/a.md", "mailto:me@example.com"),
            Some(Target::Web("mailto:me@example.com".to_owned()))
        );
    }

    #[test]
    fn 위키_밖이나_페이지가_아닌_곳은_따라가지_않는다() {
        for target in [
            "#요약",
            "",
            "../../x.md",
            "../../../etc/passwd",
            "raw/2026/12/1-memo.md",
            "pages/a.txt",
            "pages/.krill/notes.md",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "%ZZ.md",
            "%FF.md",
        ] {
            assert_eq!(resolve("pages/a.md", target), None, "{target}");
        }
    }
}
