//! Editor search against small disposable directory trees.

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use krill_ide::search::{BATCH_HITS, MAX_HITS, SearchError, TextQuery, files, text};
use krill_protocol::editor::{SearchEnd, SearchEndStatus, SearchHit};

struct Tree(PathBuf);

impl Tree {
    #[expect(
        clippy::unwrap_used,
        reason = "Fixture setup must create its private directory"
    )]
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!("krill-search-{}-{id}", std::process::id()));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    #[expect(
        clippy::unwrap_used,
        reason = "Fixture files are required for assertions"
    )]
    fn put(&self, name: &str, bytes: impl AsRef<[u8]>) {
        let path = self.0.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    fn query(&self, query: &str) -> TextQuery {
        TextQuery {
            root: self.0.clone(),
            query: query.into(),
            regex: false,
            case: true,
            word: false,
            include: Vec::new(),
            exclude: Vec::new(),
        }
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        let _cleanup = fs::remove_dir_all(&self.0);
    }
}

#[expect(
    clippy::unwrap_used,
    reason = "Only successful searches are collected by this helper"
)]
fn collect(query: &TextQuery) -> (Vec<SearchHit>, Vec<usize>, SearchEnd) {
    let mut hits = Vec::new();
    let mut sizes = Vec::new();
    let end = text(query, &AtomicBool::new(false), &mut |mut batch| {
        sizes.push(batch.len());
        hits.append(&mut batch);
        true
    })
    .unwrap();
    (hits, sizes, end)
}

#[test]
fn respects_gitignore_and_skips_git_dir() {
    let tree = Tree::new();
    tree.put(".gitignore", "target/\n");
    tree.put("target/file", "needle");
    tree.put(".git/private", "needle");
    tree.put(".github/service", "needle");
    let (hits, _, _) = collect(&tree.query("needle"));
    assert_eq!(hits.len(), 1);
    assert_eq!(PathBuf::from(&hits[0].path), tree.0.join(".github/service"));
}

#[test]
fn reports_utf16_range_and_zero_based_line() {
    let tree = Tree::new();
    tree.put("a", "line one\r\n가나 foo\r😀foo");
    let (hits, _, _) = collect(&tree.query("foo"));
    assert_eq!(
        hits.iter()
            .map(|hit| (hit.line, hit.character, hit.end_character))
            .collect::<Vec<_>>(),
        [(1, 3, 6), (2, 2, 5)]
    );
}

#[test]
fn multiline_match_is_clipped_to_line_end() {
    let tree = Tree::new();
    tree.put("a", "한글a\nb");
    let mut query = tree.query(r"a\nb");
    query.regex = true;
    let (hits, _, _) = collect(&query);
    assert_eq!(hits.len(), 1);
    assert_eq!(
        (hits[0].line, hits[0].character, hits[0].end_character),
        (0, 2, 3)
    );
}

#[test]
fn word_and_case_flags() {
    let tree = Tree::new();
    tree.put("a", "foobar Foo foo FOO");
    let mut query = tree.query("foo");
    query.word = true;
    query.case = false;
    let (hits, _, _) = collect(&query);
    assert_eq!(
        hits.iter().map(|hit| hit.character).collect::<Vec<_>>(),
        [7, 11, 15]
    );
}

#[test]
fn include_exclude_globs() {
    let tree = Tree::new();
    tree.put("src/a.rs", "needle");
    tree.put("src/a.md", "needle");
    tree.put("gen/a.rs", "needle");
    let mut query = tree.query("needle");
    query.include = vec!["*.rs".into()];
    query.exclude = vec!["gen/**".into()];
    let (hits, _, _) = collect(&query);
    assert_eq!(hits.len(), 1);
    assert_eq!(PathBuf::from(&hits[0].path), tree.0.join("src/a.rs"));
}

#[test]
fn stops_at_ten_thousand_hits_and_bounds_batches() {
    let tree = Tree::new();
    tree.put("sample", "foo\n".repeat(MAX_HITS + 1));
    let (hits, batches, end) = collect(&tree.query("foo"));
    assert_eq!(hits.len(), MAX_HITS);
    assert_eq!(end.status, SearchEndStatus::ResultCap);
    assert!(batches.iter().all(|batch| *batch <= BATCH_HITS));
}

#[test]
fn cancel_flag_stops_walk() {
    let tree = Tree::new();
    tree.put("sample", "foo\n".repeat(2 * BATCH_HITS));
    let cancel = AtomicBool::new(false);
    let mut batches = 0;
    let end = text(&tree.query("foo"), &cancel, &mut |_| {
        batches += 1;
        cancel.store(true, Ordering::Release);
        true
    })
    .unwrap();
    assert_eq!(end.status, SearchEndStatus::Cancelled);
    assert_eq!(batches, 1);
}

#[test]
fn long_line_preview_is_windowed() {
    let tree = Tree::new();
    tree.put(
        "sample",
        format!("{}needle{}", "😀".repeat(5000), "z".repeat(5000)),
    );
    let (hits, _, _) = collect(&tree.query("needle"));
    assert_eq!(hits[0].character, 10_000);
    assert!(hits[0].preview.contains("needle"));
    assert!(hits[0].preview.chars().count() <= 200);
}

#[test]
fn binary_files_are_skipped() {
    let tree = Tree::new();
    tree.put("nul", b"foo\n\0\nfoo");
    tree.put("utf8", b"foo\n\xff");
    let (hits, _, _) = collect(&tree.query("foo"));
    assert_eq!(hits, []);
}

#[test]
fn invalid_regex_is_invalid() {
    let tree = Tree::new();
    let mut query = tree.query("(");
    query.regex = true;
    assert!(matches!(
        text(&query, &AtomicBool::new(false), &mut |_| true),
        Err(SearchError::Invalid(_))
    ));
}

#[test]
fn files_lists_sorted_relative_paths() {
    let tree = Tree::new();
    tree.put("src/b.rs", "b");
    tree.put("a.rs", "a");
    let files = files(&tree.0).unwrap();
    assert_eq!(files.paths, ["a.rs", "src/b.rs"]);
    assert!(!files.truncated);
}
