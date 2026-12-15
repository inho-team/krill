//! File tabs: which files each space has open and whether one is on screen.
//!
//! File tabs are presentation state of this client, so they live here rather
//! than in the daemon's layout. They are drawn after the space's daemon tabs;
//! while a file tab is shown, the space's active daemon tab stays selected in
//! [`crate::model::View`] and comes back when the file tab is left.

use std::collections::HashMap;

/// Open files of one space.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct SpaceFiles {
    /// Full daemon paths in tab order.
    paths: Vec<String>,
    /// The file tab on screen, or `None` while a daemon tab is.
    shown: Option<String>,
}

/// Open file tabs of every space.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct FileTabs {
    spaces: HashMap<String, SpaceFiles>,
}

impl FileTabs {
    /// Opens `path` in `space`, or goes to its tab when it is already open, and shows it.
    ///
    /// Returns whether a new tab was added.
    pub fn open(&mut self, space: &str, path: &str) -> bool {
        let files = self.spaces.entry(space.to_owned()).or_default();
        let added = !files.paths.iter().any(|open| open == path);
        if added {
            files.paths.push(path.to_owned());
        }
        files.shown = Some(path.to_owned());
        added
    }

    /// Shows the tab of `path` in `space`; returns `false` when it is not open there.
    pub fn select(&mut self, space: &str, path: &str) -> bool {
        let Some(files) = self.spaces.get_mut(space) else {
            return false;
        };
        if !files.paths.iter().any(|open| open == path) {
            return false;
        }
        files.shown = Some(path.to_owned());
        true
    }

    /// Goes back to the space's active daemon tab.
    pub fn show_daemon(&mut self, space: &str) {
        if let Some(files) = self.spaces.get_mut(space) {
            files.shown = None;
        }
    }

    /// Closes the tab of `path` in `space`.
    ///
    /// A shown tab hands the screen to the file tab now at its place, else the one
    /// before it, else the daemon tab. Returns whether `path` is now open in no space,
    /// so its document can be closed.
    pub fn close(&mut self, space: &str, path: &str) -> bool {
        if let Some(files) = self.spaces.get_mut(space)
            && let Some(index) = files.paths.iter().position(|open| open == path)
        {
            let _closed = files.paths.remove(index);
            if files.shown.as_deref() == Some(path) {
                files.shown = files
                    .paths
                    .get(index)
                    .or_else(|| files.paths.last())
                    .cloned();
            }
            if files.paths.is_empty() {
                let _gone = self.spaces.remove(space);
            }
        }
        !self.is_open(path)
    }

    /// The file tab shown in `space`, if any.
    #[must_use]
    pub fn shown(&self, space: &str) -> Option<&str> {
        self.spaces.get(space)?.shown.as_deref()
    }

    /// The files open in `space`, in tab order.
    #[must_use]
    pub fn paths(&self, space: &str) -> &[String] {
        self.spaces
            .get(space)
            .map_or(&[], |files| files.paths.as_slice())
    }

    /// Whether any space has `path` open.
    #[must_use]
    pub fn is_open(&self, path: &str) -> bool {
        self.spaces
            .values()
            .any(|files| files.paths.iter().any(|open| open == path))
    }

    /// Forgets the spaces for which `keep` is false.
    ///
    /// Returns the paths that are now open in no space.
    pub fn retain_spaces(&mut self, keep: impl Fn(&str) -> bool) -> Vec<String> {
        let mut dropped: Vec<String> = Vec::new();
        self.spaces.retain(|space, files| {
            let kept = keep(space);
            if !kept {
                dropped.append(&mut files.paths);
            }
            kept
        });
        dropped.sort();
        dropped.dedup();
        dropped.retain(|path| !self.is_open(path));
        dropped
    }
}

/// The name shown on a file tab: the last part of `path`.
#[must_use]
pub fn title(path: &str) -> &str {
    let trimmed = path.trim_end_matches(['/', '\\']);
    trimmed
        .rsplit(['/', '\\'])
        .next()
        .filter(|name| !name.is_empty())
        .unwrap_or(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opening_adds_once_and_shows_the_tab() {
        let mut tabs = FileTabs::default();
        assert!(tabs.open("s1", "/r/a.rs"));
        assert!(tabs.open("s1", "/r/b.rs"));
        assert_eq!(tabs.shown("s1"), Some("/r/b.rs"));
        // Opening a file already open goes to its tab instead of adding another.
        assert!(!tabs.open("s1", "/r/a.rs"));
        assert_eq!(tabs.paths("s1"), ["/r/a.rs", "/r/b.rs"]);
        assert_eq!(tabs.shown("s1"), Some("/r/a.rs"));
    }

    #[test]
    fn selecting_moves_between_file_and_daemon_tabs() {
        let mut tabs = FileTabs::default();
        let _added = tabs.open("s1", "/r/a.rs");
        tabs.show_daemon("s1");
        assert_eq!(tabs.shown("s1"), None);
        assert!(tabs.select("s1", "/r/a.rs"));
        assert_eq!(tabs.shown("s1"), Some("/r/a.rs"));
        assert!(!tabs.select("s1", "/r/missing.rs"));
        assert!(!tabs.select("s2", "/r/a.rs"));
        assert_eq!(tabs.shown("s1"), Some("/r/a.rs"));
    }

    #[test]
    fn closing_a_shown_tab_shows_a_neighbour_then_the_daemon_tab() {
        let mut tabs = FileTabs::default();
        for path in ["/a", "/b", "/c"] {
            let _added = tabs.open("s1", path);
        }
        assert!(tabs.select("s1", "/b"));
        assert!(tabs.close("s1", "/b"));
        assert_eq!(tabs.shown("s1"), Some("/c"));
        assert!(tabs.close("s1", "/c"));
        assert_eq!(tabs.shown("s1"), Some("/a"));
        // Closing a hidden tab leaves the shown one alone.
        let _added = tabs.open("s1", "/d");
        assert!(tabs.select("s1", "/a"));
        assert!(tabs.close("s1", "/d"));
        assert_eq!(tabs.shown("s1"), Some("/a"));
        assert!(tabs.close("s1", "/a"));
        assert_eq!(tabs.shown("s1"), None);
        assert_eq!(tabs.paths("s1"), [] as [String; 0]);
        // Closing what is not open changes nothing and reports it closed.
        assert!(tabs.close("s1", "/zzz"));
    }

    #[test]
    fn spaces_keep_their_own_tabs_and_share_documents() {
        let mut tabs = FileTabs::default();
        let _added = tabs.open("s1", "/r/a.rs");
        let _added = tabs.open("s2", "/r/a.rs");
        let _added = tabs.open("s2", "/r/b.rs");
        tabs.show_daemon("s1");
        assert_eq!(tabs.shown("s1"), None);
        assert_eq!(tabs.shown("s2"), Some("/r/b.rs"));
        // The document stays open while another space still shows it.
        assert!(!tabs.close("s1", "/r/a.rs"));
        assert!(tabs.is_open("/r/a.rs"));
        assert!(tabs.close("s2", "/r/a.rs"));
        assert!(!tabs.is_open("/r/a.rs"));
    }

    #[test]
    fn removed_spaces_release_their_files() {
        let mut tabs = FileTabs::default();
        let _added = tabs.open("s1", "/r/a.rs");
        let _added = tabs.open("s1", "/r/b.rs");
        let _added = tabs.open("s2", "/r/b.rs");
        let dropped = tabs.retain_spaces(|space| space == "s2");
        assert_eq!(dropped, ["/r/a.rs"]);
        assert_eq!(tabs.paths("s1"), [] as [String; 0]);
        assert_eq!(tabs.paths("s2"), ["/r/b.rs"]);
        assert_eq!(tabs.retain_spaces(|_| false), ["/r/b.rs"]);
    }

    #[test]
    fn titles_are_the_last_path_part() {
        assert_eq!(title("/r/src/main.rs"), "main.rs");
        assert_eq!(title("C:\\r\\한글.txt"), "한글.txt");
        assert_eq!(title("/r/dir/"), "dir");
        assert_eq!(title("plain"), "plain");
        assert_eq!(title("/"), "/");
    }
}
