//! Isolated Git repositories for curator flow tests.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

use base64::{Engine, engine::general_purpose::STANDARD};
use krill_ai::wiki::share::format::{CuratorFile, HostEntry, HostsFile};
use krill_ai::wiki::share::names::host_id;
use krill_ai::wiki::share::rules::{Acceptance, EpochPair, RefKind, Tip, accept};
use krill_core::store::Store;
use krill_ide::git::commit::{commit_all, init_if_missing};
use krill_ide::git::sync::{
    checkout_detached, is_ancestor, rev_parse, update_ref, worktree_add_detached,
};

use super::super::SharedWiki;

static NEXT: AtomicUsize = AtomicUsize::new(0);

pub(super) struct TwoRepos {
    base: PathBuf,
    a: PathBuf,
    b: PathBuf,
}

pub(super) fn a_id() -> String {
    host_id(&[1; 32])
}

pub(super) fn b_id() -> String {
    host_id(&[2; 32])
}

pub(super) fn c_id() -> String {
    host_id(&[3; 32])
}

fn entry(name: &str, key: [u8; 32]) -> HostEntry {
    HostEntry {
        id: host_id(&key),
        name: name.into(),
        public_key: STANDARD.encode(key),
    }
}

pub(super) fn git(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(root)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap().trim().into()
}

impl TwoRepos {
    pub(super) fn new() -> Self {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let base = PathBuf::from(format!("/tmp/k4f-{}-{n}", std::process::id()));
        fs::create_dir(&base).unwrap();
        let base = base.canonicalize().unwrap();
        let a = base.join("a");
        let b = base.join("b");
        for root in [&a, &b] {
            fs::create_dir(root).unwrap();
            assert!(init_if_missing(root).unwrap());
        }
        fs::create_dir(a.join(".krill")).unwrap();
        fs::write(
            a.join(".krill/curator.toml"),
            CuratorFile {
                host: a_id(),
                epoch: 1,
            }
            .render()
            .unwrap(),
        )
        .unwrap();
        fs::write(
            a.join(".krill/hosts.toml"),
            HostsFile {
                hosts: vec![
                    entry("alpha", [1; 32]),
                    entry("beta", [2; 32]),
                    entry("charlie", [3; 32]),
                ],
            }
            .render()
            .unwrap(),
        )
        .unwrap();
        fs::write(a.join("index.md"), "# Shared").unwrap();
        let sha = commit_all(&a, "share init").unwrap().unwrap();
        let _result = git(&b, &["fetch", a.to_str().unwrap(), "main"]);
        let _result = git(&b, &["reset", "--hard", "FETCH_HEAD"]);
        for (repo, id) in [(&a, a_id()), (&b, b_id())] {
            update_ref(repo, &format!("refs/krill/hosts/{id}"), &sha, None).unwrap();
            let own = SharedWiki::load(repo, repo.with_extension("hosts"), id)
                .unwrap()
                .unwrap();
            let work = own.own_worktree().unwrap();
            fs::write(work.join("index.md"), "# Host index").unwrap();
            own.commit_host(&work, "host init").unwrap();
        }
        Self { base, a, b }
    }

    pub(super) fn wiki(&self, curator: bool) -> SharedWiki {
        let (root, id) = if curator {
            (&self.a, a_id())
        } else {
            (&self.b, b_id())
        };
        SharedWiki::load(root, root.with_extension("hosts"), id)
            .unwrap()
            .unwrap()
    }

    pub(super) fn store(&self) -> Store {
        Store::open(&self.base.join("store.db")).unwrap()
    }

    /// Fetches one owned ref and moves the receiver's ref using the shared ref rules.
    pub(super) fn replicate(&self, from_a: bool, reference: &str) -> String {
        let (from, to, self_id) = if from_a {
            (&self.a, &self.b, b_id())
        } else {
            (&self.b, &self.a, a_id())
        };
        let _result = git(to, &["fetch", from.to_str().unwrap(), reference]);
        let commit = git(to, &["rev-parse", "FETCH_HEAD"]);
        let before = rev_parse(to, reference).unwrap();
        let old = before.as_ref().map(|commit| Tip {
            name: reference.into(),
            commit: commit.clone(),
        });
        let new = Tip {
            name: reference.into(),
            commit: commit.clone(),
        };
        let ff = before
            .as_ref()
            .is_some_and(|old| is_ancestor(to, old, &commit).unwrap());
        let epochs = EpochPair {
            self_id: &self_id,
            old: 1,
            new: 1,
        };
        assert!(matches!(
            accept(
                RefKind::classify(reference, &self_id),
                old.as_ref(),
                &new,
                ff,
                epochs
            ),
            Acceptance::Create | Acceptance::FastForward
        ));
        update_ref(to, reference, &commit, before.as_deref()).unwrap();
        if reference == "refs/heads/main" {
            let _result = git(to, &["reset", "--hard", &commit]);
        }
        commit
    }

    pub(super) fn refresh_copy(&self, tip: &str) -> PathBuf {
        let path = self.wiki(true).worktree(&b_id()).unwrap();
        if path.exists() {
            checkout_detached(&path, tip).unwrap();
        } else {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            worktree_add_detached(&self.a, &path, tip).unwrap();
        }
        path
    }
}

impl Drop for TwoRepos {
    fn drop(&mut self) {
        let _result = fs::remove_dir_all(&self.base);
    }
}
