//! Bot records and their lifecycle.

use std::path::{Path, PathBuf};
use std::str::FromStr;

use krill_protocol::errors;
use rusqlite::{ErrorCode, OptionalExtension, Row, Transaction};

use krill_core::store::StoreError;

/// Error code for a bot name that breaks the naming rule.
pub const BOT_NAME_INVALID: &str = "bot_name_invalid";
/// Error code for a bot name that is already taken.
pub const BOT_EXISTS: &str = "bot_exists";
/// Error code for a bot that does not exist or is already archived.
pub const BOT_NOT_FOUND: &str = "bot_not_found";
/// Error code for a second live secretary.
pub const SECRETARY_EXISTS: &str = "secretary_exists";

const MAX_NAME_LEN: usize = 64;
/// Stands for the human user in tickets and messages, so no bot may take it.
const RESERVED_NAME: &str = "me";

const COLUMNS: &str = "id, name, display_name, role, agent, model, home, home_terminal, \
                       home_session, env, created_at, archived_at";

fn rejected(code: &'static str, message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code,
        message: message.into(),
    }
}

fn not_found(name: &str) -> StoreError {
    rejected(BOT_NOT_FOUND, format!("bot {name} was not found"))
}

/// The part a bot plays.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BotRole {
    /// The single coordinating bot.
    Secretary,
    /// An ordinary bot.
    Member,
}

impl BotRole {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Secretary => "secretary",
            Self::Member => "member",
        }
    }
}

impl FromStr for BotRole {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "secretary" => Ok(Self::Secretary),
            "member" => Ok(Self::Member),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown bot role {other}"),
            )),
        }
    }
}

/// The agent program a bot runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BotAgent {
    /// Claude Code.
    Claude,
    /// Codex.
    Codex,
}

impl BotAgent {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }
}

impl FromStr for BotAgent {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "claude" => Ok(Self::Claude),
            "codex" => Ok(Self::Codex),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown bot agent {other}"),
            )),
        }
    }
}

/// A registered bot.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Bot {
    /// Database identifier.
    pub id: i64,
    /// Unique lowercase name used in addresses and paths.
    pub name: String,
    /// Name shown to people.
    pub display_name: String,
    /// The part the bot plays.
    pub role: BotRole,
    /// The agent program it runs.
    pub agent: BotAgent,
    /// Optional model override.
    pub model: Option<String>,
    /// Home folder.
    pub home: PathBuf,
    /// Home Chat terminal, if one is running.
    pub home_terminal: Option<i64>,
    /// Agent conversation id to resume for Home Chat.
    pub home_session: Option<String>,
    /// Captured launch environment, if any.
    pub env: Option<Vec<(String, String)>>,
    /// Creation timestamp.
    pub created_at: i64,
    /// Archive timestamp, if archived.
    pub archived_at: Option<i64>,
}

/// Fields for a new bot.
#[derive(Debug, Clone, Copy)]
pub struct NewBot<'a> {
    /// Unique name; see [`validate_name`].
    pub name: &'a str,
    /// Name shown to people.
    pub display_name: &'a str,
    /// The part the bot plays.
    pub role: BotRole,
    /// The agent program it runs.
    pub agent: BotAgent,
    /// Optional model override.
    pub model: Option<&'a str>,
    /// Home folder.
    pub home: &'a Path,
    /// Captured launch environment.
    pub env: Option<&'a [(String, String)]>,
}

/// Fields to change on an existing bot; `None` leaves a field as is.
#[derive(Debug, Clone, Copy, Default)]
pub struct BotPatch<'a> {
    /// New display name.
    pub display_name: Option<&'a str>,
    /// New agent.
    pub agent: Option<BotAgent>,
    /// New model override.
    pub model: Option<&'a str>,
    /// New launch environment.
    pub env: Option<&'a [(String, String)]>,
}

fn conversion(
    column: usize,
    error: impl std::error::Error + Send + Sync + 'static,
) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(column, rusqlite::types::Type::Text, Box::new(error))
}

fn read(row: &Row<'_>) -> rusqlite::Result<Bot> {
    let role: String = row.get(3)?;
    let agent: String = row.get(4)?;
    let home: String = row.get(6)?;
    let env: Option<String> = row.get(9)?;
    let env = env
        .map(|text| serde_json::from_str(&text))
        .transpose()
        .map_err(|error| conversion(9, error))?;
    Ok(Bot {
        id: row.get(0)?,
        name: row.get(1)?,
        display_name: row.get(2)?,
        role: role.parse().map_err(|error| conversion(3, error))?,
        agent: agent.parse().map_err(|error| conversion(4, error))?,
        model: row.get(5)?,
        home: PathBuf::from(home),
        home_terminal: row.get(7)?,
        home_session: row.get(8)?,
        env,
        created_at: row.get(10)?,
        archived_at: row.get(11)?,
    })
}

/// Checks a bot name against `^[a-z0-9][a-z0-9-]{0,63}$`.
///
/// # Errors
///
/// Returns `bot_name_invalid` when the name is empty, too long, reserved (`me`), or has other
/// characters.
pub fn validate_name(name: &str) -> Result<(), StoreError> {
    let mut bytes = name.bytes();
    let head_ok = bytes
        .next()
        .is_some_and(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit());
    let rest_ok =
        bytes.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
    if head_ok && rest_ok && name.len() <= MAX_NAME_LEN && name != RESERVED_NAME {
        Ok(())
    } else {
        Err(rejected(
            BOT_NAME_INVALID,
            format!("bot name {name:?} must match [a-z0-9][a-z0-9-]{{0,63}}"),
        ))
    }
}

fn env_json(env: Option<&[(String, String)]>) -> Result<Option<String>, StoreError> {
    Ok(env.map(serde_json::to_string).transpose()?)
}

fn constraint_to_code(error: rusqlite::Error, name: &str) -> StoreError {
    let violation = matches!(
        &error,
        rusqlite::Error::SqliteFailure(failure, _) if failure.code == ErrorCode::ConstraintViolation
    );
    let text = error.to_string();
    if violation && text.contains("bots.role") {
        rejected(SECRETARY_EXISTS, "a live secretary already exists")
    } else if violation && text.contains("bots.name") {
        rejected(BOT_EXISTS, format!("bot {name} already exists"))
    } else {
        StoreError::Sqlite(error)
    }
}

/// Registers a new bot.
///
/// # Errors
///
/// Returns `bot_name_invalid`, `bot_exists`, or `secretary_exists` when the request breaks
/// those rules, or a database error.
pub fn create(tx: &Transaction<'_>, new: &NewBot<'_>, now: i64) -> Result<Bot, StoreError> {
    validate_name(new.name)?;
    let sql = format!(
        "INSERT INTO bots (name, display_name, role, agent, model, home, env, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) RETURNING {COLUMNS}"
    );
    tx.query_row(
        &sql,
        (
            new.name,
            new.display_name,
            new.role.as_str(),
            new.agent.as_str(),
            new.model,
            new.home.to_string_lossy(),
            env_json(new.env)?,
            now,
        ),
        read,
    )
    .map_err(|error| constraint_to_code(error, new.name))
}

/// Looks a bot up by name, including archived bots.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, name: &str) -> Result<Option<Bot>, StoreError> {
    Ok(tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM bots WHERE name = ?1"),
            [name],
            read,
        )
        .optional()?)
}

/// Lists bots by creation order, hiding archived ones unless requested.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn list(tx: &Transaction<'_>, include_archived: bool) -> Result<Vec<Bot>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM bots WHERE ?1 OR archived_at IS NULL ORDER BY id"
    ))?;
    let bots = query
        .query_map([include_archived], read)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(bots)
}

/// Returns a bounded page of bots, including archived bots, in creation order.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn page_after(tx: &Transaction<'_>, after: i64) -> Result<Vec<Bot>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM bots WHERE id > ?1 ORDER BY id LIMIT 32"
    ))?;
    Ok(query
        .query_map([after], read)?
        .collect::<rusqlite::Result<_>>()?)
}

/// Returns the live secretary, if one exists.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn secretary(tx: &Transaction<'_>) -> Result<Option<Bot>, StoreError> {
    Ok(tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM bots WHERE role = 'secretary' AND archived_at IS NULL"),
            [],
            read,
        )
        .optional()?)
}

/// Applies a patch to a bot.
///
/// # Errors
///
/// Returns `bot_not_found` when the bot does not exist, or a database error.
pub fn update(tx: &Transaction<'_>, name: &str, patch: &BotPatch<'_>) -> Result<Bot, StoreError> {
    let sql = format!(
        "UPDATE bots SET display_name = COALESCE(?2, display_name),
             agent = COALESCE(?3, agent), model = COALESCE(?4, model), env = COALESCE(?5, env)
         WHERE name = ?1 RETURNING {COLUMNS}"
    );
    tx.query_row(
        &sql,
        (
            name,
            patch.display_name,
            patch.agent.map(BotAgent::as_str),
            patch.model,
            env_json(patch.env)?,
        ),
        read,
    )
    .optional()?
    .ok_or_else(|| not_found(name))
}

fn set_column(
    tx: &Transaction<'_>,
    column: &str,
    name: &str,
    value: impl rusqlite::ToSql,
) -> Result<(), StoreError> {
    let changed = tx.execute(
        &format!("UPDATE bots SET {column} = ?2 WHERE name = ?1"),
        (name, value),
    )?;
    if changed == 0 {
        return Err(not_found(name));
    }
    Ok(())
}

/// Sets or clears the Home Chat terminal.
///
/// # Errors
///
/// Returns `bot_not_found` when the bot does not exist, or a database error.
pub fn set_home_terminal(
    tx: &Transaction<'_>,
    name: &str,
    terminal: Option<i64>,
) -> Result<(), StoreError> {
    set_column(tx, "home_terminal", name, terminal)
}

/// Sets or clears the Home Chat conversation id.
///
/// # Errors
///
/// Returns `bot_not_found` when the bot does not exist, or a database error.
pub fn set_home_session(
    tx: &Transaction<'_>,
    name: &str,
    session: Option<&str>,
) -> Result<(), StoreError> {
    set_column(tx, "home_session", name, session)
}

/// Finds the live bot whose Home Chat is the terminal.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn by_home_terminal(tx: &Transaction<'_>, terminal: i64) -> Result<Option<Bot>, StoreError> {
    Ok(tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM bots WHERE home_terminal = ?1 AND archived_at IS NULL"),
            [terminal],
            read,
        )
        .optional()?)
}

/// Archives a bot and releases its Home Chat terminal; the home folder is left alone.
///
/// # Errors
///
/// Returns `bot_not_found` when the bot does not exist or is already archived, or a database error.
pub fn archive(tx: &Transaction<'_>, name: &str, now: i64) -> Result<(), StoreError> {
    let changed = tx.execute(
        "UPDATE bots SET archived_at = ?2, home_terminal = NULL
         WHERE name = ?1 AND archived_at IS NULL",
        (name, now),
    )?;
    if changed == 0 {
        return Err(not_found(name));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;
    use krill_core::store::Store;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    fn test_store() -> (TempDb, Store) {
        let dir = std::env::temp_dir().join(format!(
            "krill-bots-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("session.db")).unwrap();
        (TempDb(dir), store)
    }

    fn new_bot(name: &str, role: BotRole) -> NewBot<'_> {
        NewBot {
            name,
            display_name: name,
            role,
            agent: BotAgent::Claude,
            model: None,
            home: Path::new("/home/krill/bots"),
            env: None,
        }
    }

    fn secretary_bot(name: &str) -> NewBot<'_> {
        new_bot(name, BotRole::Secretary)
    }

    fn member(name: &str) -> NewBot<'_> {
        new_bot(name, BotRole::Member)
    }

    fn assert_code<T: std::fmt::Debug>(result: Result<T, StoreError>, expected: &str) {
        match result {
            Err(StoreError::Orchestration { code, .. }) => assert_eq!(code, expected),
            other => panic!("expected {expected}, got {other:?}"),
        }
    }

    #[test]
    fn rejects_unsafe_bot_names() {
        for name in ["", "me", "../x", "a/b", "A", "x y", "-x", &"a".repeat(65)] {
            assert!(validate_name(name).is_err(), "{name}");
        }
        assert!(validate_name("secretary").is_ok());
        assert!(validate_name("web-2").is_ok());
        assert!(validate_name(&"a".repeat(64)).is_ok());
    }

    #[test]
    fn only_one_live_secretary() {
        let (_dir, mut store) = test_store();
        store
            .write(|tx| create(tx, &secretary_bot("s1"), 1).map(drop))
            .unwrap();
        let second = store.write(|tx| create(tx, &secretary_bot("s2"), 2).map(drop));
        assert_code(second, SECRETARY_EXISTS);
        store.write(|tx| archive(tx, "s1", 3)).unwrap();
        store
            .write(|tx| create(tx, &secretary_bot("s2"), 4).map(drop))
            .unwrap();
        let live = store.tx(secretary).unwrap().unwrap();
        assert_eq!(live.name, "s2");
    }

    #[test]
    fn duplicate_names_and_missing_bots_use_codes() {
        let (_dir, mut store) = test_store();
        store
            .write(|tx| create(tx, &member("web"), 1).map(drop))
            .unwrap();
        assert_code(
            store.write(|tx| create(tx, &member("web"), 2).map(drop)),
            BOT_EXISTS,
        );
        assert_code(
            store.write(|tx| create(tx, &member("Bad"), 2).map(drop)),
            BOT_NAME_INVALID,
        );
        assert_code(store.write(|tx| archive(tx, "nope", 3)), BOT_NOT_FOUND);
        assert_code(
            store.write(|tx| set_home_terminal(tx, "nope", Some(1))),
            BOT_NOT_FOUND,
        );
        assert_code(
            store.write(|tx| update(tx, "nope", &BotPatch::default()).map(drop)),
            BOT_NOT_FOUND,
        );
    }

    #[test]
    fn home_terminal_round_trips() {
        let (_dir, mut store) = test_store();
        store
            .write(|tx| create(tx, &member("web"), 1).map(drop))
            .unwrap();
        store
            .write(|tx| set_home_terminal(tx, "web", Some(7)))
            .unwrap();
        let bot = store.tx(|tx| by_home_terminal(tx, 7)).unwrap();
        assert_eq!(bot.map(|b| b.name), Some("web".into()));
        store
            .write(|tx| set_home_terminal(tx, "web", None))
            .unwrap();
        assert!(store.tx(|tx| by_home_terminal(tx, 7)).unwrap().is_none());
    }

    #[test]
    fn archive_releases_terminal_and_listing_hides_archived() {
        let (_dir, mut store) = test_store();
        store
            .write(|tx| create(tx, &member("web"), 1).map(drop))
            .unwrap();
        store
            .write(|tx| set_home_terminal(tx, "web", Some(7)))
            .unwrap();
        store.write(|tx| archive(tx, "web", 5)).unwrap();
        assert!(store.tx(|tx| by_home_terminal(tx, 7)).unwrap().is_none());
        assert_eq!(store.tx(|tx| list(tx, false)).unwrap(), []);
        let all = store.tx(|tx| list(tx, true)).unwrap();
        assert_eq!(all.len(), 1);
        assert_eq!(all[0].archived_at, Some(5));
        assert_code(store.write(|tx| archive(tx, "web", 6)), BOT_NOT_FOUND);
    }

    #[test]
    fn update_keeps_unpatched_fields_and_env_round_trips() {
        let (_dir, mut store) = test_store();
        let env = [("PATH".to_owned(), "/bin".to_owned())];
        let created = store
            .write(|tx| {
                create(
                    tx,
                    &NewBot {
                        env: Some(&env),
                        ..member("web")
                    },
                    1,
                )
            })
            .unwrap();
        assert_eq!(created.env.as_deref(), Some(&env[..]));
        let patch = BotPatch {
            display_name: Some("Web"),
            agent: Some(BotAgent::Codex),
            model: Some("m"),
            env: None,
        };
        let updated = store.write(|tx| update(tx, "web", &patch)).unwrap();
        assert_eq!(updated.display_name, "Web");
        assert_eq!(updated.agent, BotAgent::Codex);
        assert_eq!(updated.model.as_deref(), Some("m"));
        assert_eq!(updated.env.as_deref(), Some(&env[..]));
        store
            .write(|tx| set_home_session(tx, "web", Some("abc")))
            .unwrap();
        let fetched = store.tx(|tx| get(tx, "web")).unwrap().unwrap();
        assert_eq!(fetched.home_session.as_deref(), Some("abc"));
        assert_eq!(fetched.home, Path::new("/home/krill/bots"));
    }
}
