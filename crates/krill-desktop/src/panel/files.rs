//! Files tab: the folder tree of the focused terminal's worktree.
//!
//! Only expanded directories are listed, a page at a time, and the daemon is
//! told which ones are open so `fs_changed` names just those. Leaving the tab
//! releases the daemon's watch and forgets the tree.

use std::collections::{BTreeMap, BTreeSet};

use gpui::{ClipboardItem, Context};
use krill_client::ClientError;
use krill_protocol::fs::{
    FS_LIST, FS_WATCH, FsEntry, FsListParams, FsListResult, FsWatchParams, FsWatchResult,
    MAX_EXPANDED_DIRS,
};

use super::{Load, Panel, Tab, View};
use crate::files_panel::{self, Marks};
use crate::git_panel;

/// The tree shown in the Files tab.
#[derive(Default)]
pub(super) struct Files {
    /// Root as the panel asked for it.
    root: Option<String>,
    /// Root as the daemon spells it in `fs_changed`.
    canonical: Option<String>,
    /// Listed directories by path relative to the root, `""` being the root.
    dirs: BTreeMap<String, Dir>,
    /// Open directories below the root.
    expanded: BTreeSet<String>,
    /// Bumped when the tree is replaced, so replies about the old one are dropped.
    epoch: u64,
    /// Whether some open directories could not be watched.
    pub(super) incomplete: bool,
}

/// One listed directory.
#[derive(Default)]
struct Dir {
    entries: Vec<FsEntry>,
    next: Option<String>,
    state: DirState,
}

#[derive(Default)]
enum DirState {
    #[default]
    Loading,
    Ready,
    Failed(String),
}

/// One line of the drawn tree.
pub(super) enum Row {
    Entry {
        path: String,
        name: String,
        dir: bool,
        open: bool,
        depth: usize,
    },
    More {
        dir: String,
        depth: usize,
    },
    Loading {
        depth: usize,
    },
    Failed {
        reason: String,
        depth: usize,
    },
}

impl Files {
    /// Root being shown, as the panel asked for it.
    pub(super) fn root(&self) -> Option<&str> {
        self.root.as_deref()
    }

    /// The tree as lines, open directories followed by their children.
    pub(super) fn rows(&self) -> Vec<Row> {
        let mut rows = Vec::new();
        // Each frame is a directory, its depth, and the first child not yet drawn.
        let mut stack = vec![(String::new(), 0_usize, 0_usize)];
        while let Some((dir, depth, start)) = stack.pop() {
            if let Some(opened) = self.push_dir(&dir, depth, start, &mut rows) {
                // The rest of `dir` resumes after the children of the opened subdirectory.
                stack.push((dir, depth, opened.1));
                stack.push((opened.0, depth + 1, 0));
            }
        }
        rows
    }

    /// Draws `dir`'s children from `start`, stopping after an open subdirectory.
    ///
    /// Returns that subdirectory and the index to resume `dir` at.
    fn push_dir(
        &self,
        dir: &str,
        depth: usize,
        start: usize,
        rows: &mut Vec<Row>,
    ) -> Option<(String, usize)> {
        let listing = self.dirs.get(dir)?;
        for (index, entry) in listing.entries.iter().enumerate().skip(start) {
            let path = if dir.is_empty() {
                entry.name.clone()
            } else {
                format!("{dir}/{}", entry.name)
            };
            let open = entry.dir && self.expanded.contains(&path);
            rows.push(Row::Entry {
                path: path.clone(),
                name: entry.name.clone(),
                dir: entry.dir,
                open,
                depth,
            });
            if open {
                return Some((path, index + 1));
            }
        }
        rows.push(match &listing.state {
            DirState::Loading => Row::Loading { depth },
            DirState::Failed(reason) => Row::Failed {
                reason: reason.clone(),
                depth,
            },
            DirState::Ready if listing.next.is_some() => Row::More {
                dir: dir.to_owned(),
                depth,
            },
            DirState::Ready => return None,
        });
        None
    }
}

impl Panel {
    /// The folder the Files tab shows: the worktree root, or the terminal's folder outside Git.
    fn files_target(&self) -> Option<String> {
        match &self.status {
            Load::Ready(status) => Some(status.root.clone()),
            Load::Outside | Load::Failed(_) => self.cwd.clone(),
            Load::Idle | Load::Loading => None,
        }
    }

    /// Opens the tree of the current folder when the Files tab shows another one.
    pub(super) fn sync_files(&mut self, cx: &mut Context<'_, Self>) {
        let target = self.files_target();
        if self.files.root == target {
            return;
        }
        self.release_files(cx);
        self.files.root = target;
        if self.files.root.is_some() {
            self.list_dir(String::new(), false, cx);
            self.watch_files(cx);
        }
    }

    /// Releases the daemon's watch and forgets the tree.
    pub(super) fn release_files(&mut self, cx: &mut Context<'_, Self>) {
        if self.files.root.is_some() {
            let params = FsWatchParams {
                root: None,
                expanded: Vec::new(),
            };
            self.call(
                FS_WATCH,
                serde_json::to_value(params),
                serde_json::from_value,
                cx,
                |_, _: Result<FsWatchResult, ClientError>, _| {},
            );
        }
        self.files = Files {
            epoch: self.files.epoch + 1,
            ..Files::default()
        };
    }

    fn watch_files(&mut self, cx: &mut Context<'_, Self>) {
        let Some(root) = self.files.root.clone() else {
            return;
        };
        let expanded = self
            .files
            .expanded
            .iter()
            .map(|dir| files_panel::join(&root, dir))
            .collect();
        let params = FsWatchParams {
            root: Some(root),
            expanded,
        };
        let epoch = self.files.epoch;
        self.call(
            FS_WATCH,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<FsWatchResult, ClientError>, cx| {
                if this.files.epoch != epoch {
                    return;
                }
                match result {
                    Ok(watched) => {
                        this.files.canonical = watched.root;
                        this.files.incomplete = !watched.failed.is_empty();
                    }
                    Err(error) => {
                        this.files.incomplete = true;
                        this.say(git_panel::error_text(&error), true);
                    }
                }
                cx.notify();
            },
        );
    }

    /// Lists directory `dir`, or its next page when `more`.
    pub(super) fn list_dir(&mut self, dir: String, more: bool, cx: &mut Context<'_, Self>) {
        let Some(root) = self.files.root.as_deref() else {
            return;
        };
        let listing = self.files.dirs.entry(dir.clone()).or_default();
        let cursor = if more { listing.next.clone() } else { None };
        listing.state = DirState::Loading;
        let params = FsListParams {
            path: files_panel::join(root, &dir),
            cursor,
            hide_dotfiles: true,
            hide_ignored: true,
        };
        let epoch = self.files.epoch;
        self.call(
            FS_LIST,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<FsListResult, ClientError>, cx| {
                if this.files.epoch == epoch {
                    this.dir_listed(&dir, more, result);
                    cx.notify();
                }
            },
        );
    }

    fn dir_listed(&mut self, dir: &str, more: bool, result: Result<FsListResult, ClientError>) {
        let wanted = dir.is_empty() || self.files.expanded.contains(dir);
        let Some(listing) = self.files.dirs.get_mut(dir).filter(|_| wanted) else {
            return;
        };
        match result {
            Ok(page) => {
                if !more {
                    listing.entries.clear();
                }
                listing.entries.extend(page.entries);
                listing.next = page.next_cursor;
                listing.state = DirState::Ready;
            }
            Err(error) => listing.state = DirState::Failed(git_panel::error_text(&error)),
        }
    }

    /// Opens or closes directory `dir`.
    pub(super) fn toggle_dir(&mut self, dir: String, cx: &mut Context<'_, Self>) {
        if self.files.expanded.contains(&dir) {
            files_panel::collapse(&mut self.files.expanded, &dir);
            let expanded = &self.files.expanded;
            self.files
                .dirs
                .retain(|kept, _| kept.is_empty() || expanded.contains(kept));
        } else if self.files.expanded.len() >= MAX_EXPANDED_DIRS {
            self.say(
                format!("폴더는 {MAX_EXPANDED_DIRS}개까지 펼칠 수 있어요"),
                true,
            );
            cx.notify();
            return;
        } else {
            let _added = self.files.expanded.insert(dir.clone());
            self.list_dir(dir, false, cx);
        }
        self.watch_files(cx);
        cx.notify();
    }

    /// Lists again the directories an outside change touched.
    pub(super) fn files_changed(
        &mut self,
        root: &str,
        paths: &[String],
        overflow: bool,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(canonical) = self.files.canonical.clone().filter(|known| known == root) else {
            return;
        };
        let dirs: Vec<String> = if overflow {
            std::iter::once(String::new())
                .chain(self.files.expanded.iter().cloned())
                .collect()
        } else {
            paths
                .iter()
                .filter_map(|path| files_panel::relative(&canonical, path))
                .filter(|dir| dir.is_empty() || self.files.expanded.contains(dir))
                .collect()
        };
        for dir in dirs {
            self.list_dir(dir, false, cx);
        }
    }

    /// Shows the diff of changed file `path`, or copies the full path of any other file.
    pub(super) fn open_file(&mut self, path: &str, cx: &mut Context<'_, Self>) {
        let staged = match &self.status {
            Load::Ready(status) => Marks::of(status, "").staged(path),
            _ => None,
        };
        if let Some(staged) = staged {
            self.tab = Tab::Git;
            self.view = View::Changes;
            self.notice = None;
            self.release_files(cx);
            if self.diff.as_ref().is_none_or(|diff| diff.file != path) {
                self.show_diff(path.to_owned(), staged, cx);
            }
            cx.notify();
            return;
        }
        let Some(root) = self.files.root.as_deref() else {
            return;
        };
        let full = files_panel::join(root, path);
        cx.write_to_clipboard(ClipboardItem::new_string(full.clone()));
        self.say(format!("경로를 복사했어요 · {full}"), false);
        cx.notify();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listing(entries: &[(&str, bool)], state: DirState, next: Option<&str>) -> Dir {
        Dir {
            entries: entries
                .iter()
                .map(|(name, dir)| FsEntry {
                    name: (*name).to_owned(),
                    dir: *dir,
                })
                .collect(),
            next: next.map(str::to_owned),
            state,
        }
    }

    fn describe(rows: &[Row]) -> Vec<String> {
        rows.iter()
            .map(|row| match row {
                Row::Entry { path, depth, .. } => format!("{depth}:{path}"),
                Row::More { dir, depth } => format!("{depth}:more({dir})"),
                Row::Loading { depth } => format!("{depth}:loading"),
                Row::Failed { depth, .. } => format!("{depth}:failed"),
            })
            .collect()
    }

    #[test]
    fn open_directories_are_followed_by_their_children() {
        let mut files = Files::default();
        let _root = files.dirs.insert(
            String::new(),
            listing(
                &[("a", true), ("b", true), ("z.txt", false)],
                DirState::Ready,
                None,
            ),
        );
        let _a = files.dirs.insert(
            "a".to_owned(),
            listing(
                &[("in", true), ("x.rs", false)],
                DirState::Ready,
                Some("x.rs"),
            ),
        );
        let _in = files
            .dirs
            .insert("a/in".to_owned(), listing(&[], DirState::Loading, None));
        files.expanded = ["a", "a/in"].map(str::to_owned).into();
        assert_eq!(
            describe(&files.rows()),
            [
                "0:a",
                "1:a/in",
                "2:loading",
                "1:a/x.rs",
                "1:more(a)",
                "0:b",
                "0:z.txt",
            ]
        );
    }
}
