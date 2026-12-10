//! The secretary's daily `wiki-curate` job.
//!
//! The job belongs to the secretary and is created with it, or added at daemon start for a
//! secretary made before the wiki existed. Before a run starts, the daemon commits the user's
//! direct edits, then writes `wiki-curate.md` into the secretary's home with the open notes,
//! the new sources and the current index. A run is skipped while a batch waits for review or
//! when there is nothing to fold in, so an idle day spends no tokens.

use std::fs;
use std::path::Path;

use jiff::tz::TimeZone;
use krill_core::bots::Party;
use krill_core::bots::jobs::{self, NewJob, Notify};
use krill_core::bots::registry::{self, Bot};
use krill_core::store::{StoreError, Transaction};
use krill_core::wiki::WikiError;
use krill_core::wiki::ledger::{self, Material, Note, Raw};
use krill_protocol::rpc::RpcError;

use super::{io_error, readable, wiki_error};
use crate::bots::clock::wall_ms;
use crate::server::{Server, store_error};

/// Name of the secretary's daily wiki curation job.
pub(crate) const CURATE_JOB: &str = "wiki-curate";
const CURATE_PROMPT: &str = "Read wiki-curate.md in your home folder, then submit one change \
                             batch with krill wiki propose --file <path>.";
/// Daily at 21:00 in the user's time zone.
const CURATE_SCHEDULE: &str = "0 21 * * *";
const MATERIAL_FILE: &str = "wiki-curate.md";

/// The person, who creates the secretary and so its curate job.
static USER: Party = Party::Me;

const BATCH_FORMAT: &str = r#"Write the batch as a JSON file and submit it with `krill wiki propose --file <path>`:

```json
{"changes": [
  {"path": "pages/people/kim.md", "op": "create", "base_hash": null,
   "content": "+++\ntitle = \"Kim\"\nsummary = \"One line\"\nupdated = 0\nsources = [\"note:1\"]\n+++\nBody\n",
   "reason": "Why this change", "notes": [1], "raw": []}
]}
```

- `path` is a page under `pages/` ending in `.md`. Each path appears once per batch.
- `op` is `create`, `update` or `delete`.
- `create` has `content` and `base_hash: null`. `update` has `content` and `base_hash`. `delete` has `base_hash` and no `content`.
- `base_hash` is the page's hash from `krill wiki show <path> --hash`, taken just before you write the batch.
- `content` is the whole page: TOML front matter between `+++` lines (`title`, `summary`, `updated` in Unix milliseconds, `sources` such as `note:<id>` and `raw:<id>`), then the body.
- `notes` and `raw` list the ids of every note and source the change is based on.
- Never write `index.md` or `log.md`; the daemon regenerates them."#;

/// What to do with a curate run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Prepared {
    /// Record the run as skipped with this reason and start no session.
    Skip(&'static str),
    /// The material is written; start the session.
    Launch,
}

/// The curate job every secretary gets.
pub(crate) fn curate_job(secretary: &str) -> NewJob<'_> {
    NewJob {
        bot: secretary,
        name: CURATE_JOB,
        schedule: CURATE_SCHEDULE,
        prompt: CURATE_PROMPT,
        cwd: None,
        catch_up: false,
        notify: Notify::OnFailure,
        created_by: &USER,
    }
}

/// Creates the secretary's curate job when it has none.
///
/// Returns `true` when the job was created. A job named [`CURATE_JOB`] that already exists is
/// left as it is, even if the user changed its schedule or paused it.
///
/// # Errors
///
/// Returns `bot_not_found` for an unknown secretary, or a database error.
pub(crate) fn ensure_curate_job(
    tx: &Transaction<'_>,
    secretary: &str,
    now: i64,
    tz: &TimeZone,
) -> Result<bool, StoreError> {
    let exists = jobs::list(tx, Some(secretary))?
        .iter()
        .any(|job| job.name == CURATE_JOB);
    if exists {
        return Ok(false);
    }
    let _job = jobs::create(tx, &curate_job(secretary), now, tz)?;
    Ok(true)
}

/// Adds the curate job to a live secretary made before the wiki existed.
///
/// Returns `true` when a job was added, so the caller can rearm the clock.
///
/// # Errors
///
/// Returns a database error.
pub(crate) fn ensure_on_start(server: &Server) -> Result<bool, StoreError> {
    let tz = server.jobs.config().timezone;
    let now = wall_ms();
    server.store.with(|store| {
        store.write(|tx| match registry::secretary(tx)? {
            Some(secretary) => ensure_curate_job(tx, &secretary.name, now, &tz),
            None => Ok(false),
        })
    })
}

/// Gets a curate run ready to launch, or decides to skip it.
///
/// Direct edits are committed first, also on days that are skipped, so the index never goes
/// stale while a batch waits for review. On [`Prepared::Launch`] the secretary's home holds a
/// fresh `wiki-curate.md`.
///
/// # Errors
///
/// Returns `wiki_io`, a Git error code or a database error when a step fails.
pub(crate) fn prepare(server: &Server, secretary: &Bot) -> Result<Prepared, RpcError> {
    let tz = server.jobs.config().timezone;
    let wiki = server.wiki.open()?;
    let _synced = wiki.sync_direct_edits(wall_ms(), &tz)?;
    let (batch, material) = server
        .store
        .with(|store| {
            store.tx(|tx| Ok((ledger::pending_batch(tx)?, ledger::pending_material(tx)?)))
        })
        .map_err(store_error)?;
    if batch.is_some() {
        return Ok(Prepared::Skip("batch pending"));
    }
    if material.notes.is_empty() && material.raw.is_empty() {
        return Ok(Prepared::Skip("no material"));
    }
    let index = readable(&wiki.root, "index.md")
        .and_then(|path| fs::read_to_string(path).map_err(WikiError::Io))
        .map_err(wiki_error)?;
    let text = render_curate(&material, &index, &wiki.root);
    fs::write(secretary.home.join(MATERIAL_FILE), text)
        .map_err(|error| store_error(io_error(&error)))?;
    Ok(Prepared::Launch)
}

fn section(text: &mut String, title: &str, lines: &[String]) {
    text.push_str("\n## ");
    text.push_str(title);
    text.push_str("\n\n");
    if lines.is_empty() {
        text.push_str("- (none)\n");
    }
    for line in lines {
        text.push_str(line);
        text.push('\n');
    }
}

fn note_entry(note: &Note) -> String {
    let source = note
        .source
        .as_deref()
        .map(|source| format!(", from {source}"))
        .unwrap_or_default();
    format!(
        "### note:{} (by {}{source})\n\n{}\n",
        note.id,
        note.actor,
        note.body.trim_end()
    )
}

fn raw_line(raw: &Raw) -> String {
    format!(
        "- raw:{} ({}, {}): `{}`",
        raw.id,
        raw.kind.as_str(),
        raw.name,
        raw.path
    )
}

/// Renders `wiki-curate.md` from the open material and the current `index.md`.
pub(crate) fn render_curate(material: &Material, index_md: &str, root: &Path) -> String {
    let mut text = format!(
        "# Wiki curation\n\nThe wiki folder is `{}`. Paths below are relative to it.\n",
        root.display()
    );
    let notes: Vec<String> = material.notes.iter().map(note_entry).collect();
    section(&mut text, "Notes", &notes);
    let raw: Vec<String> = material.raw.iter().map(raw_line).collect();
    section(&mut text, "New sources", &raw);
    section(
        &mut text,
        "Current index",
        &[index_md.trim_end().to_owned()],
    );
    section(&mut text, "Batch file format", &[BATCH_FORMAT.to_owned()]);
    text
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use krill_core::bots::registry::{BotAgent, BotRole, NewBot};
    use krill_core::store::Store;
    use krill_core::wiki::ledger::RawKind;

    use super::*;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(fs::remove_dir_all(&self.0));
        }
    }

    fn setup() -> (TempDb, Store) {
        let dir = std::env::temp_dir().join(format!(
            "krill-curate-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut store = Store::open(&dir.join("krill.db")).unwrap();
        let home = dir.join("sec");
        store
            .write(|tx| {
                let _bot = registry::create(
                    tx,
                    &NewBot {
                        name: "sec",
                        display_name: "Sec",
                        role: BotRole::Secretary,
                        agent: BotAgent::Claude,
                        model: None,
                        home: &home,
                        env: None,
                    },
                    0,
                )?;
                Ok(())
            })
            .unwrap();
        (TempDb(dir), store)
    }

    #[test]
    fn curate_job_runs_daily_and_reports_failures() {
        let job = curate_job("sec");
        assert_eq!(
            (job.bot, job.name, job.schedule),
            ("sec", CURATE_JOB, "0 21 * * *")
        );
        assert_eq!(job.notify, Notify::OnFailure);
        assert!(job.prompt.contains("wiki-curate.md"));
        assert!(job.prompt.contains("krill wiki propose --file"));
    }

    #[test]
    fn ensure_curate_job_is_idempotent() {
        let (_dir, mut store) = setup();
        let tz = TimeZone::get("Asia/Seoul").unwrap();
        let created = store
            .write(|tx| {
                let first = ensure_curate_job(tx, "sec", 0, &tz)?;
                let second = ensure_curate_job(tx, "sec", 0, &tz)?;
                Ok((first, second, jobs::list(tx, Some("sec"))?))
            })
            .unwrap();
        assert!(created.0 && !created.1);
        let names: Vec<&str> = created.2.iter().map(|job| job.name.as_str()).collect();
        assert_eq!(names, [CURATE_JOB]);
    }

    #[test]
    fn render_curate_has_fixed_sections() {
        let material = Material {
            notes: vec![Note {
                id: 7,
                at: 0,
                actor: Party::Bot("web".into()),
                source: Some("terminal 3".into()),
                body: "Prefers tea.\n".into(),
            }],
            raw: vec![Raw {
                id: 2,
                path: "raw/2026/12/2-link.md".into(),
                kind: RawKind::Url,
                name: "article".into(),
                added_at: 0,
            }],
        };
        let text = render_curate(
            &material,
            "# Index\n\n- [Profile](pages/profile.md)\n",
            Path::new("/w"),
        );
        let order: Vec<usize> = [
            "## Notes",
            "## New sources",
            "## Current index",
            "## Batch file format",
        ]
        .iter()
        .map(|section| text.find(section).unwrap())
        .collect();
        assert!(order.windows(2).all(|pair| pair[0] < pair[1]), "{text}");
        assert!(text.contains("`/w`"), "{text}");
        assert!(
            text.contains("### note:7 (by web, from terminal 3)\n\nPrefers tea.\n"),
            "{text}"
        );
        assert!(
            text.contains("- raw:2 (url, article): `raw/2026/12/2-link.md`"),
            "{text}"
        );
        assert!(text.contains("- [Profile](pages/profile.md)"), "{text}");
        assert!(text.contains("krill wiki show <path> --hash"), "{text}");

        let empty = render_curate(
            &Material {
                notes: vec![],
                raw: vec![],
            },
            "",
            Path::new("/w"),
        );
        assert_eq!(empty.matches("- (none)").count(), 2, "{empty}");
    }
}
