//! Per-space Git branch cache for the sidebar and pane headers.

use std::collections::{HashMap, HashSet};

/// Branch of each space's folder, asked of the daemon once per space.
///
/// A failed `git.status` is stored as no branch, since a space may be a plain folder.
#[derive(Clone, Debug, Default)]
pub struct Branches {
    requested: HashSet<String>,
    known: HashMap<String, Option<String>>,
}

impl Branches {
    /// Returns `path` the first time `space_id` is seen, so the caller asks for its status.
    ///
    /// Later calls return `None` until [`Branches::clear`].
    pub fn wanted(&mut self, space_id: &str, path: &str) -> Option<String> {
        if self.requested.contains(space_id) {
            return None;
        }
        let _: bool = self.requested.insert(space_id.to_owned());
        Some(path.to_owned())
    }

    /// Stores the branch of `space_id`; a reply for a space not requested since the last
    /// [`Branches::clear`] is ignored.
    pub fn set(&mut self, space_id: &str, branch: Option<String>) {
        if self.requested.contains(space_id) {
            drop(self.known.insert(space_id.to_owned(), branch));
        }
    }

    /// Returns the known branch of `space_id`.
    #[must_use]
    pub fn get(&self, space_id: &str) -> Option<&str> {
        self.known.get(space_id)?.as_deref()
    }

    /// Asks for every branch again, keeping the known ones until the replies arrive.
    pub fn refresh(&mut self) {
        self.requested.clear();
    }

    /// Forgets every branch; called on reconnect, when branches may have changed.
    pub fn clear(&mut self) {
        self.requested.clear();
        self.known.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refresh_asks_again_but_keeps_the_label() {
        let mut branches = Branches::default();
        assert!(branches.wanted("a", "/p/a").is_some());
        branches.set("a", Some("main".to_owned()));
        branches.refresh();
        assert_eq!(branches.get("a"), Some("main"));
        assert_eq!(branches.wanted("a", "/p/a"), Some("/p/a".to_owned()));
        branches.set("a", Some("topic".to_owned()));
        assert_eq!(branches.get("a"), Some("topic"));
    }

    #[test]
    fn branches_requested_once_per_space_until_cleared() {
        let mut branches = Branches::default();
        assert_eq!(branches.wanted("a", "/p/a"), Some("/p/a".to_owned()));
        assert_eq!(branches.wanted("a", "/p/a"), None);
        assert_eq!(branches.wanted("b", "/p/b"), Some("/p/b".to_owned()));
        branches.set("a", Some("main".to_owned()));
        branches.set("b", None);
        assert_eq!(branches.get("a"), Some("main"));
        assert_eq!(branches.get("b"), None);
        assert_eq!(branches.wanted("a", "/p/a"), None);
        branches.clear();
        assert_eq!(branches.get("a"), None);
        // A reply from before the reset does not come back.
        branches.set("a", Some("old".to_owned()));
        assert_eq!(branches.get("a"), None);
        assert_eq!(branches.wanted("a", "/p/a"), Some("/p/a".to_owned()));
        assert_eq!(branches.wanted("a", "/p/a"), None);
    }
}
