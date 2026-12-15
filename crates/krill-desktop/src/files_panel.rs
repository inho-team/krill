//! Files tab model: tree paths, expansion, and Git marks.
//!
//! The panel entity in [`crate::panel`] lists directories through the daemon;
//! this module keeps the path arithmetic and marking testable without one.
//! Directories are keyed by their path relative to the tree root, `""` being
//! the root, so the canonical root the daemon reports can differ from the
//! spelling the panel asked with.

use std::collections::{BTreeMap, BTreeSet};

use krill_protocol::git::GitStatus;

use crate::git_panel::Changes;

/// Joins `relative` under `root` with `/`, the daemon's separator on every platform it lists.
#[must_use]
pub fn join(root: &str, relative: &str) -> String {
    if relative.is_empty() {
        return root.to_owned();
    }
    format!("{}/{relative}", root.trim_end_matches('/'))
}

/// The path of `path` under `root`, `""` for the root itself, or `None` outside it.
#[must_use]
pub fn relative(root: &str, path: &str) -> Option<String> {
    let root = root.trim_end_matches('/');
    if path == root {
        return Some(String::new());
    }
    path.strip_prefix(root)?
        .strip_prefix('/')
        .map(str::to_owned)
}

/// Removes `dir` and every directory below it from `expanded`.
pub fn collapse(expanded: &mut BTreeSet<String>, dir: &str) {
    let below = format!("{dir}/");
    expanded.retain(|kept| kept != dir && !kept.starts_with(&below));
}

/// What the Files tab shows beside a file, read from the worktree status.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Marks {
    /// Letter and whether the diff to open is the staged one, by file path.
    ///
    /// Git lists a wholly untracked directory once, as its path with a trailing
    /// `/`; such a key marks every file below it.
    files: BTreeMap<String, (char, bool)>,
}

impl Marks {
    /// Marks the changed files of `status`; `prefix` is the tree root's path in the worktree.
    #[must_use]
    pub fn of(status: &GitStatus, prefix: &str) -> Self {
        let changes = Changes::of(status);
        let mut files = BTreeMap::new();
        let mut mark = |path: &str, value: (char, bool)| {
            if let Some(path) = under(prefix, path) {
                let _first = files.entry(path).or_insert(value);
            }
        };
        for path in &changes.conflicts {
            mark(path, ('U', false));
        }
        // Working-tree changes win, as the diff a reader most likely wants.
        for change in &changes.unstaged {
            mark(&change.path, (change.letter, false));
        }
        for change in &changes.staged {
            mark(&change.path, (change.letter, true));
        }
        Self { files }
    }

    /// The letter shown beside file `path`.
    #[must_use]
    pub fn letter(&self, path: &str) -> Option<char> {
        self.find(path).map(|(letter, _)| letter)
    }

    /// Whether the diff of changed file `path` is the staged one, or `None` when unchanged.
    #[must_use]
    pub fn staged(&self, path: &str) -> Option<bool> {
        self.find(path).map(|(_, staged)| staged)
    }

    /// Whether any changed file lies below directory `dir`.
    #[must_use]
    pub fn inside(&self, dir: &str) -> bool {
        let below = format!("{dir}/");
        let listed_below = self
            .files
            .range(below.clone()..)
            .next()
            .is_some_and(|(path, _)| path.starts_with(&below));
        listed_below || self.find(&below).is_some()
    }

    /// The mark of `path` itself, or of the untracked directory holding it.
    fn find(&self, path: &str) -> Option<(char, bool)> {
        if let Some(mark) = self.files.get(path) {
            return Some(*mark);
        }
        path.match_indices('/')
            .find_map(|(end, _)| path.get(..=end).and_then(|dir| self.files.get(dir)))
            .copied()
    }
}

fn under(prefix: &str, path: &str) -> Option<String> {
    if prefix.is_empty() {
        return Some(path.to_owned());
    }
    path.strip_prefix(prefix)?
        .strip_prefix('/')
        .map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use krill_protocol::git::{GitEntry, GitStatus};

    use super::*;

    fn entry(path: &str, index: char, worktree: char) -> GitEntry {
        GitEntry {
            path: path.to_owned(),
            orig_path: None,
            index,
            worktree,
        }
    }

    fn status(entries: Vec<GitEntry>) -> GitStatus {
        GitStatus {
            root: "/r".to_owned(),
            branch: Some("main".to_owned()),
            ahead: 0,
            behind: 0,
            entries,
            truncated: false,
            operation: None,
            conflicts: Vec::new(),
        }
    }

    #[test]
    fn paths_join_and_split_under_the_root() {
        assert_eq!(join("/r", ""), "/r");
        assert_eq!(join("/r/", "src/a.rs"), "/r/src/a.rs");
        assert_eq!(relative("/r", "/r"), Some(String::new()));
        assert_eq!(relative("/r/", "/r/src"), Some("src".to_owned()));
        assert_eq!(relative("/r", "/rx/src"), None);
    }

    #[test]
    fn collapsing_drops_the_directories_below() {
        let mut expanded: BTreeSet<String> = ["src", "src/a", "src/a/b", "srcx", "docs"]
            .map(str::to_owned)
            .into();
        collapse(&mut expanded, "src");
        assert_eq!(expanded, ["docs", "srcx"].map(str::to_owned).into());
    }

    #[test]
    fn marks_prefer_the_working_tree_and_follow_the_prefix() {
        let status = status(vec![
            entry("app/a.rs", 'M', 'M'),
            entry("app/new.rs", 'A', '.'),
            entry("app/sub/x.rs", '?', '?'),
            entry("app/fresh/", '?', '?'),
            entry("other.rs", '.', 'M'),
        ]);
        let marks = Marks::of(&status, "app");
        assert_eq!(marks.letter("a.rs"), Some('M'));
        assert_eq!(marks.staged("a.rs"), Some(false));
        assert_eq!(marks.staged("new.rs"), Some(true));
        assert_eq!(marks.letter("sub/x.rs"), Some('?'));
        assert_eq!(marks.letter("other.rs"), None);
        assert!(marks.inside("sub"));
        assert!(!marks.inside("su"));
        assert_eq!(marks.letter("fresh/deep/y.rs"), Some('?'));
        assert_eq!(marks.staged("fresh/y.rs"), Some(false));
        assert!(marks.inside("fresh"));
        assert!(marks.inside("fresh/deep"));
        assert_eq!(marks.letter("freshy.rs"), None);
        let whole = Marks::of(&status, "");
        assert_eq!(whole.letter("other.rs"), Some('M'));
        assert!(whole.inside("app"));
    }
}
