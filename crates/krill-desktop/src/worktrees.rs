//! Worktree list of the sidebar and the space a picked worktree goes to.

use std::path::Path;

use krill_protocol::layout::Space;
use krill_protocol::worktree::{Repo, Worktree};

/// Registered repositories and their managed worktrees, as last read from the daemon.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Catalog {
    /// Registered repositories.
    pub repos: Vec<Repo>,
    /// Managed worktrees of all repositories.
    pub worktrees: Vec<Worktree>,
    /// Why the last read failed, if it did.
    pub error: Option<String>,
}

impl Catalog {
    /// Returns the repository whose folder holds `path`, the most nested one first.
    #[must_use]
    pub fn repo_for(&self, path: &str) -> Option<&Repo> {
        let path = Path::new(path);
        self.repos
            .iter()
            .filter(|repo| path.starts_with(&repo.path))
            .max_by_key(|repo| repo.path.components().count())
    }

    /// Returns the repository of `space`: the one owning its worktree, else the one holding its folder.
    ///
    /// Managed worktrees live outside their repository's folder, so a worktree space is
    /// matched through the worktree it is bound to or sits on.
    #[must_use]
    pub fn repo_of_space(&self, space: &Space) -> Option<&Repo> {
        let owned = self
            .worktrees
            .iter()
            .find(|worktree| {
                space.worktree == Some(worktree.id) || Path::new(&space.path) == worktree.path
            })
            .and_then(|worktree| self.repos.iter().find(|repo| repo.id == worktree.repo_id));
        owned.or_else(|| self.repo_for(&space.path))
    }

    /// Returns the managed worktrees of repository `repo_id`, in identifier order.
    #[must_use]
    pub fn worktrees_of(&self, repo_id: i64) -> Vec<&Worktree> {
        let mut found: Vec<&Worktree> = self
            .worktrees
            .iter()
            .filter(|worktree| worktree.repo_id == repo_id)
            .collect();
        found.sort_by_key(|worktree| worktree.id);
        found
    }
}

/// Returns the name a worktree is shown and named by: its display name, else its name.
#[must_use]
pub fn label(worktree: &Worktree) -> &str {
    worktree
        .display_name
        .as_deref()
        .filter(|name| !name.trim().is_empty())
        .unwrap_or(&worktree.name)
}

/// Where picking a worktree leads.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Target {
    /// The space with this identifier already holds the worktree.
    Existing(String),
    /// No space holds it; a new one is made.
    New {
        /// Folder of the new space.
        path: String,
        /// Name of the new space.
        name: String,
        /// Worktree identifier stored on the space.
        worktree: i64,
    },
}

/// Finds the space for `worktree`: the one bound to it, else one on its folder, else a new one.
#[must_use]
pub fn target(spaces: &[Space], worktree: &Worktree) -> Target {
    let bound = spaces
        .iter()
        .find(|space| space.worktree == Some(worktree.id));
    let same_folder = || {
        spaces
            .iter()
            .find(|space| space.worktree.is_none() && Path::new(&space.path) == worktree.path)
    };
    match bound.or_else(same_folder) {
        Some(space) => Target::Existing(space.id.clone()),
        None => Target::New {
            path: worktree.path.display().to_string(),
            name: label(worktree).to_owned(),
            worktree: worktree.id,
        },
    }
}

/// Returns the identifier of the space bound to `worktree`, if any.
#[must_use]
pub fn bound_space(spaces: &[Space], worktree: &Worktree) -> Option<String> {
    match target(spaces, worktree) {
        Target::Existing(id) => Some(id),
        Target::New { .. } => None,
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    fn repo(id: i64, path: &str) -> Repo {
        Repo {
            id,
            path: PathBuf::from(path),
            name: format!("r{id}"),
            default_branch: "main".to_owned(),
            base: None,
        }
    }

    fn worktree(id: i64, path: &str, display: Option<&str>) -> Worktree {
        Worktree {
            id,
            repo_id: 1,
            path: PathBuf::from(path),
            name: format!("wt{id}"),
            branch: format!("feat/{id}"),
            base: "main".to_owned(),
            parent_id: None,
            display_name: display.map(str::to_owned),
            comment: None,
            status: None,
        }
    }

    fn space(id: &str, path: &str, worktree: Option<i64>) -> Space {
        Space {
            id: id.to_owned(),
            name: id.to_owned(),
            path: path.to_owned(),
            worktree,
            tabs: Vec::new(),
        }
    }

    #[test]
    fn repo_for_matches_whole_components() {
        let catalog = Catalog {
            repos: vec![repo(1, "/w/krill"), repo(2, "/w/krill/vendor/x")],
            ..Catalog::default()
        };
        assert_eq!(catalog.repo_for("/w/krill/app").map(|r| r.id), Some(1));
        assert_eq!(
            catalog.repo_for("/w/krill/vendor/x/src").map(|r| r.id),
            Some(2)
        );
        assert_eq!(catalog.repo_for("/w/krill-other").map(|r| r.id), None);
    }

    #[test]
    fn worktree_spaces_find_their_repository() {
        let catalog = Catalog {
            repos: vec![repo(1, "/w/krill")],
            worktrees: vec![worktree(5, "/w/wt/five", None)],
            error: None,
        };
        let of = |space: &Space| catalog.repo_of_space(space).map(|r| r.id);
        assert_eq!(of(&space("bound", "/w/moved", Some(5))), Some(1));
        assert_eq!(of(&space("folder", "/w/wt/five", None)), Some(1));
        assert_eq!(of(&space("main", "/w/krill", None)), Some(1));
        assert_eq!(of(&space("other", "/w/else", None)), None);
    }

    #[test]
    fn first_pick_makes_a_new_space() {
        let picked = worktree(5, "/w/wt/five", Some("Five"));
        assert_eq!(
            target(&[space("main", "/w/krill", None)], &picked),
            Target::New {
                path: "/w/wt/five".to_owned(),
                name: "Five".to_owned(),
                worktree: 5,
            }
        );
    }

    #[test]
    fn later_pick_goes_to_the_bound_space() {
        let picked = worktree(5, "/w/wt/five", None);
        let spaces = [
            space("same-folder", "/w/wt/five", None),
            space("bound", "/w/elsewhere", Some(5)),
        ];
        assert_eq!(
            target(&spaces, &picked),
            Target::Existing("bound".to_owned())
        );
    }

    #[test]
    fn a_space_on_the_same_folder_is_reused() {
        let picked = worktree(5, "/w/wt/five", None);
        let spaces = [space("plain", "/w/wt/five", None)];
        assert_eq!(
            target(&spaces, &picked),
            Target::Existing("plain".to_owned())
        );
        // A folder space bound to another worktree is not taken over.
        let other = [space("other", "/w/wt/five", Some(9))];
        assert!(matches!(target(&other, &picked), Target::New { .. }));
    }

    #[test]
    fn blank_display_names_fall_back_to_the_name() {
        assert_eq!(label(&worktree(1, "/w", Some("  "))), "wt1");
        assert_eq!(label(&worktree(1, "/w", Some("Nice"))), "Nice");
    }
}
