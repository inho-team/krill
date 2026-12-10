use std::collections::{BTreeSet, HashMap};
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

use super::{SESSION_CAP, Source};

const ENTRY_CAP: usize = 10_000;

type Names = HashMap<OsString, PathBuf>;

/// Built only if a recorded Codex path cannot be opened.
#[derive(Default)]
pub(super) struct Archives(Option<HashMap<PathBuf, Names>>);

impl Archives {
    pub(super) fn find(&mut self, previous: &Path, sources: &[Source]) -> Option<PathBuf> {
        let home = codex_home(previous)?;
        let names = self.0.get_or_insert_with(|| index(sources));
        let candidate = names.get(home)?.get(previous.file_name()?)?;
        let home = home.canonicalize().ok()?;
        let actual = candidate.canonicalize().ok()?;
        let root = home.join("archived_sessions");
        (regular_jsonl(candidate) && actual.starts_with(root)).then_some(actual)
    }
}

pub(super) fn regular_jsonl(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext == "jsonl")
        && path.symlink_metadata().is_ok_and(|meta| meta.is_file())
}

fn codex_home(path: &Path) -> Option<&Path> {
    if !path.is_absolute() {
        return None;
    }
    path.ancestors().skip(1).find_map(|dir| {
        let name = dir.file_name()?;
        (name == "sessions" || name == "archived_sessions")
            .then(|| dir.parent())
            .flatten()
    })
}

fn index(sources: &[Source]) -> HashMap<PathBuf, Names> {
    let homes: BTreeSet<_> = sources
        .iter()
        .take(SESSION_CAP)
        .filter(|source| source.session.agent == "codex")
        .filter_map(|source| codex_home(Path::new(source.session.transcript.as_deref()?)))
        .collect();
    let mut indexed = HashMap::new();
    let mut remaining = ENTRY_CAP;
    for home in homes {
        let dir = home.join("archived_sessions");
        // Do not traverse a symlink or accept an archive redirected outside its home.
        if !dir.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
            continue;
        }
        let mut names = Names::new();
        index_dir(dir, &mut remaining, &mut names);
        let _previous = indexed.insert(home.to_owned(), names);
        if remaining == 0 {
            break;
        }
    }
    indexed
}

fn index_dir(dir: PathBuf, remaining: &mut usize, names: &mut Names) {
    let mut pending = vec![dir];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.take(*remaining) {
            *remaining -= 1;
            if let Ok(entry) = entry {
                index_entry(&entry, &mut pending, names);
            }
        }
        if *remaining == 0 {
            break;
        }
    }
}

fn index_entry(entry: &fs::DirEntry, pending: &mut Vec<PathBuf>, names: &mut Names) {
    let Ok(kind) = entry.file_type() else { return };
    let path = entry.path();
    if kind.is_dir() {
        pending.push(path);
    } else if kind.is_file() && path.extension().is_some_and(|ext| ext == "jsonl") {
        let _existing = names.entry(entry.file_name()).or_insert(path);
    }
}
