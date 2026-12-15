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

impl SpaceFiles {
    /// Gives this space's tab of `from` the path `to`, or drops it when `to` has a tab.
    fn adopt(&mut self, from: &str, to: &str) {
        let has_to = self.paths.iter().any(|open| open == to);
        let index = self.paths.iter().position(|open| open == from);
        match index {
            Some(index) if has_to => {
                let _dropped = self.paths.remove(index);
            }
            Some(index) => {
                if let Some(path) = self.paths.get_mut(index) {
                    to.clone_into(path);
                }
            }
            None => {}
        }
        if self.shown.as_deref() == Some(from) {
            self.shown = Some(to.to_owned());
        }
    }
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

    /// Whether no space has a file tab open.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.spaces.is_empty()
    }

    /// Whether any space has a tab whose id passes `test`.
    #[must_use]
    pub fn any(&self, test: impl Fn(&str) -> bool) -> bool {
        self.spaces
            .values()
            .any(|files| files.paths.iter().any(|path| test(path)))
    }

    /// Whether closing `path` in `space` would leave it open in no space.
    #[must_use]
    pub fn is_last(&self, space: &str, path: &str) -> bool {
        self.spaces
            .iter()
            .all(|(id, files)| id == space || !files.paths.iter().any(|open| open == path))
    }

    /// Points every tab of `from` at `to` after the file moved.
    ///
    /// Returns `false` and changes nothing when `to` is already open somewhere,
    /// so two tabs never share a path.
    pub fn rename(&mut self, from: &str, to: &str) -> bool {
        if self.is_open(to) {
            return false;
        }
        self.spaces
            .values_mut()
            .flat_map(|files| files.paths.iter_mut().chain(files.shown.iter_mut()))
            .filter(|path| *path == from)
            .for_each(|path| to.clone_into(path));
        true
    }

    /// Moves every tab of `from` to `to`, the daemon's spelling of the same file.
    ///
    /// Unlike [`Self::rename`], a space that already has `to` open keeps that tab and
    /// drops the one of `from`, so one file never has two tabs. A shown `from` shows
    /// `to`. Returns whether `to` was open somewhere before, so its tabs were merged.
    pub fn adopt(&mut self, from: &str, to: &str) -> bool {
        let merged = self.is_open(to);
        if from == to {
            return merged;
        }
        for files in self.spaces.values_mut() {
            files.adopt(from, to);
        }
        merged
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

/// What closing waits for once unsaved files are saved or discarded.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CloseTarget {
    /// The tab of `path` in `space`.
    Tab {
        /// The space whose tab closes.
        space: String,
        /// The file whose tab closes.
        path: String,
    },
    /// The whole window.
    Window,
}

/// A close waiting for the user to save, discard, or cancel unsaved files.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CloseConfirm {
    target: CloseTarget,
    /// Files with unsaved changes that are not yet saved or discarded.
    waiting: Vec<String>,
    /// Whether the user chose and the files are being saved or discarded.
    started: bool,
}

impl CloseConfirm {
    /// Asks before closing `target` when `unsaved` names files; `None` closes at once.
    #[must_use]
    pub fn new(target: CloseTarget, unsaved: Vec<String>) -> Option<Self> {
        (!unsaved.is_empty()).then_some(Self {
            target,
            waiting: unsaved,
            started: false,
        })
    }

    /// What closes once the files are dealt with.
    #[must_use]
    pub fn target(&self) -> &CloseTarget {
        &self.target
    }

    /// The files still waiting, in the order they were found.
    #[must_use]
    pub fn waiting(&self) -> &[String] {
        &self.waiting
    }

    /// Whether the user chose and saving or discarding runs.
    #[must_use]
    pub fn started(&self) -> bool {
        self.started
    }

    /// Records that the user chose; returns the files to save or discard.
    pub fn start(&mut self) -> Vec<String> {
        self.started = true;
        self.waiting.clone()
    }

    /// Marks `path` as saved or discarded; returns whether every file is now done.
    pub fn done(&mut self, path: &str) -> bool {
        self.waiting.retain(|waiting| waiting != path);
        self.waiting.is_empty()
    }

    /// Whether `path` is one of the files this close waits for.
    #[must_use]
    pub fn concerns(&self, path: &str) -> bool {
        self.waiting.iter().any(|waiting| waiting == path)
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
    fn 마지막_탭인지와_이름_바꾸기를_안다() {
        let mut tabs = FileTabs::default();
        assert!(tabs.is_empty());
        assert!(!tabs.any(|_| true));
        let _added = tabs.open("s1", "/r/a.rs");
        assert!(tabs.any(|id| id == "/r/a.rs"));
        assert!(!tabs.any(|id| id.starts_with("wiki:")));
        let _added = tabs.open("s2", "/r/a.rs");
        let _added = tabs.open("s2", "/r/b.rs");
        assert!(!tabs.is_last("s1", "/r/a.rs"));
        assert!(tabs.is_last("s2", "/r/b.rs"));
        // A moved file keeps its tabs under the new path in every space.
        assert!(tabs.rename("/r/a.rs", "/r/c.rs"));
        assert_eq!(tabs.paths("s1"), ["/r/c.rs"]);
        assert_eq!(tabs.shown("s1"), Some("/r/c.rs"));
        assert_eq!(tabs.paths("s2"), ["/r/c.rs", "/r/b.rs"]);
        // A path already open is not doubled.
        assert!(!tabs.rename("/r/c.rs", "/r/b.rs"));
        assert_eq!(tabs.paths("s2"), ["/r/c.rs", "/r/b.rs"]);
    }

    #[test]
    fn 다른_철자의_같은_파일은_데몬_경로의_탭_하나로_모인다() {
        let mut tabs = FileTabs::default();
        // Search opened the daemon's spelling; quick open then opened the typed one.
        let _added = tabs.open("s1", "/private/tmp/r/a.rs");
        let _added = tabs.open("s1", "/r/b.rs");
        let _added = tabs.open("s1", "/tmp/r/a.rs");
        let _added = tabs.open("s2", "/tmp/r/a.rs");
        assert!(tabs.adopt("/tmp/r/a.rs", "/private/tmp/r/a.rs"));
        // The space that had both keeps the first tab and shows it.
        assert_eq!(tabs.paths("s1"), ["/private/tmp/r/a.rs", "/r/b.rs"]);
        assert_eq!(tabs.shown("s1"), Some("/private/tmp/r/a.rs"));
        // The other space's tab takes the daemon's spelling in place.
        assert_eq!(tabs.paths("s2"), ["/private/tmp/r/a.rs"]);
        assert_eq!(tabs.shown("s2"), Some("/private/tmp/r/a.rs"));
        assert!(!tabs.is_open("/tmp/r/a.rs"));
    }

    #[test]
    fn 처음_열린_다른_철자는_자리를_지키며_이름만_바꾼다() {
        let mut tabs = FileTabs::default();
        let _added = tabs.open("s1", "/r/x.rs");
        let _added = tabs.open("s1", "/tmp/r/a.rs");
        let _added = tabs.open("s1", "/r/y.rs");
        assert!(!tabs.adopt("/tmp/r/a.rs", "/private/tmp/r/a.rs"));
        assert_eq!(
            tabs.paths("s1"),
            ["/r/x.rs", "/private/tmp/r/a.rs", "/r/y.rs"]
        );
        assert_eq!(tabs.shown("s1"), Some("/r/y.rs"));
        // The same spelling changes nothing.
        assert!(tabs.adopt("/r/x.rs", "/r/x.rs"));
        assert_eq!(tabs.paths("s1").len(), 3);
    }

    #[test]
    fn 닫기_확인은_모든_파일이_끝나야_닫는다() {
        assert_eq!(CloseConfirm::new(CloseTarget::Window, Vec::new()), None);
        let mut confirm = CloseConfirm::new(
            CloseTarget::Window,
            vec!["/r/a.rs".to_owned(), "/r/b.rs".to_owned()],
        )
        .unwrap();
        assert!(!confirm.started());
        assert_eq!(confirm.start(), ["/r/a.rs", "/r/b.rs"]);
        assert!(confirm.concerns("/r/a.rs"));
        assert!(!confirm.done("/r/a.rs"));
        assert!(!confirm.concerns("/r/a.rs"));
        assert!(confirm.done("/r/b.rs"));
        assert_eq!(confirm.target(), &CloseTarget::Window);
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
