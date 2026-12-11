//! Storage operations for registered repositories and managed worktrees.

use std::path::Path;

use krill_protocol::worktree::{Repo, Worktree, WorktreeSetParams};
use rusqlite::{OptionalExtension, Row, params};

use super::{Store, StoreError};

const REPOS: &str = "SELECT id, path, name, default_branch, base_ref FROM repos";
const WORKTREES: &str = "SELECT id, repo_id, path, name, branch, base_ref, parent_id,
                         display_name, comment, status FROM worktrees";

impl Store {
    /// Lists registered repositories in identifier order.
    ///
    /// # Errors
    ///
    /// Returns a database error if the query fails.
    pub fn repos(&mut self) -> Result<Vec<Repo>, StoreError> {
        self.tx(|tx| {
            let mut query = tx.prepare(&format!("{REPOS} ORDER BY id"))?;
            Ok(query.query_map([], repo)?.collect::<Result<_, _>>()?)
        })
    }

    /// Registers a repository, returning its existing record if already registered.
    ///
    /// # Errors
    ///
    /// Returns a database error if registration fails.
    pub fn add_repo(&mut self, path: &str, name: &str, branch: &str) -> Result<Repo, StoreError> {
        self.tx(|tx| {
            let _ = tx.execute(
                "INSERT INTO repos (path, name, default_branch) VALUES (?1, ?2, ?3)
                 ON CONFLICT(path) DO NOTHING",
                params![path, name, branch],
            )?;
            Ok(tx.query_row(&format!("{REPOS} WHERE path = ?1"), [path], repo)?)
        })
    }

    /// Sets a repository's base reference and returns its new record.
    ///
    /// # Errors
    ///
    /// Returns a database error if the update fails.
    pub fn set_repo_base(&mut self, id: i64, base: &str) -> Result<Repo, StoreError> {
        self.tx(|tx| {
            let _ = tx.execute(
                "UPDATE repos SET base_ref = ?2 WHERE id = ?1",
                params![id, base],
            )?;
            Ok(tx.query_row(&format!("{REPOS} WHERE id = ?1"), [id], repo)?)
        })
    }

    /// Lists managed worktrees in identifier order.
    ///
    /// # Errors
    ///
    /// Returns a database error if the query fails.
    pub fn worktrees(&mut self) -> Result<Vec<Worktree>, StoreError> {
        self.tx(|tx| {
            let mut query = tx.prepare(&format!("{WORKTREES} ORDER BY id"))?;
            Ok(query.query_map([], worktree)?.collect::<Result<_, _>>()?)
        })
    }

    /// Finds the innermost managed worktree containing an absolute directory.
    ///
    /// # Errors
    ///
    /// Returns a database error if a path cannot be queried.
    pub fn containing_worktree(&mut self, cwd: &Path) -> Result<Option<i64>, StoreError> {
        self.tx(|tx| {
            let mut query = tx.prepare("SELECT id FROM worktrees WHERE path = ?1")?;
            let mut matches = cwd
                .ancestors()
                .filter_map(Path::to_str)
                .map(|path| query.query_row([path], |row| row.get(0)).optional());
            matches
                .find_map(Result::transpose)
                .transpose()
                .map_err(StoreError::from)
        })
    }

    /// Inserts a newly created worktree and returns its assigned ID.
    ///
    /// # Errors
    ///
    /// Returns a database error if insertion fails.
    pub fn add_worktree(&mut self, row: &Worktree) -> Result<i64, StoreError> {
        self.add_worktree_with(row, |_, _| Ok(()))
    }

    /// Inserts a worktree together with additional registration metadata.
    ///
    /// # Errors
    ///
    /// Returns a database or callback error, leaving neither change committed.
    pub fn add_worktree_with(
        &mut self,
        row: &Worktree,
        write_metadata: impl FnOnce(&rusqlite::Transaction<'_>, i64) -> Result<(), StoreError>,
    ) -> Result<i64, StoreError> {
        self.tx(|tx| {
            let id = tx.query_row(
                "INSERT INTO worktrees (repo_id, path, name, branch, base_ref, parent_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
                params![
                    row.repo_id,
                    row.path.to_str(),
                    row.name,
                    row.branch,
                    row.base,
                    row.parent_id,
                ],
                |row| row.get(0),
            )?;
            write_metadata(tx, id)?;
            Ok(id)
        })
    }

    /// Updates supplied worktree metadata fields and returns the updated record.
    ///
    /// # Errors
    ///
    /// Returns a database error if the update fails.
    pub fn set_worktree(
        &mut self,
        id: i64,
        patch: &WorktreeSetParams,
    ) -> Result<Worktree, StoreError> {
        self.tx(|tx| {
            let _ = tx.execute(
                "UPDATE worktrees SET display_name = COALESCE(?2, display_name),
                 comment = COALESCE(?3, comment), status = COALESCE(?4, status) WHERE id = ?1",
                params![id, patch.display_name, patch.comment, patch.status],
            )?;
            Ok(tx.query_row(&format!("{WORKTREES} WHERE id = ?1"), [id], worktree)?)
        })
    }

    /// Removes a managed worktree record.
    ///
    /// # Errors
    ///
    /// Returns a database error if deletion fails.
    pub fn remove_worktree(&mut self, id: i64) -> Result<(), StoreError> {
        self.remove_worktree_with(id, |_| Ok(()))
    }

    /// Removes a worktree together with additional registration metadata.
    ///
    /// # Errors
    ///
    /// Returns a database or callback error, leaving neither change committed.
    pub fn remove_worktree_with(
        &mut self,
        id: i64,
        remove_metadata: impl FnOnce(&rusqlite::Transaction<'_>) -> Result<(), StoreError>,
    ) -> Result<(), StoreError> {
        self.tx(|tx| {
            let _ = tx.execute("DELETE FROM worktrees WHERE id = ?1", [id])?;
            remove_metadata(tx)
        })
    }
}

fn repo(row: &Row<'_>) -> rusqlite::Result<Repo> {
    Ok(Repo {
        id: row.get(0)?,
        path: row.get::<_, String>(1)?.into(),
        name: row.get(2)?,
        default_branch: row.get(3)?,
        base: row.get(4)?,
    })
}

fn worktree(row: &Row<'_>) -> rusqlite::Result<Worktree> {
    Ok(Worktree {
        id: row.get(0)?,
        repo_id: row.get(1)?,
        path: row.get::<_, String>(2)?.into(),
        name: row.get(3)?,
        branch: row.get(4)?,
        base: row.get(5)?,
        parent_id: row.get(6)?,
        display_name: row.get(7)?,
        comment: row.get(8)?,
        status: row.get(9)?,
    })
}
