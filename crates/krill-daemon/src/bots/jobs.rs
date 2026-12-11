//! Scheduled job runner: starts due job sessions, watches them and records how they end.
//!
//! The clock calls [`run_due`] when a job is due. Claimed runs wait in a queue until one of
//! the `config.toml [jobs] max_parallel` slots is free, and each launch runs on its own
//! short-lived thread so the clock thread never waits for `krill agent launch`. A single
//! watch thread follows the running job terminals; it exists only while at least one job
//! session is running.

mod finish;
mod watch;

use std::collections::{BTreeMap, VecDeque};
use std::io;
use std::mem;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError, Weak};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use krill_core::bots::config::{self, BotsConfig};
use krill_core::bots::jobs::{self, Claim, Recovery};
use krill_core::bots::registry::{self, Bot, BotRole};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::agent::AgentSession;
use krill_protocol::rpc::RpcError;

use super::home;
use super::home_chat::session_env;
use super::launcher::{self, LaunchError, LaunchSpec};
use super::look_around::{self, LookKind};
use super::memory;
use crate::platform::TERMINATE_SIGNAL;
use crate::runtime::{DomainEvent, JOB_RUN_ENV, TermId, TermState, diagnostic};
use crate::server::Server;
use crate::wiki::curate::{self, CURATE_JOB, Prepared};

pub(crate) use finish::{Outcome, SILENT};

/// Text put before every job prompt.
pub(crate) const JOB_PREAMBLE: &str = "This is a scheduled krill job. When you finish, write a one-paragraph summary as your final message and stop. If there is nothing worth reporting, reply with exactly [SILENT].\n\n";

/// Shortens the job timings in integration tests only, as `grace_ms,inactivity_ms`.
const TEST_TIMINGS: &str = "KRILL_TEST_JOB_TIMINGS";

/// How long a job session may sit finished or silent before the daemon ends it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct JobTimings {
    /// Time after the agent turns done or idle before it is sent SIGTERM.
    pub(crate) grace: Duration,
    /// Time without output or status change after which the run fails.
    pub(crate) inactivity: Duration,
}

impl Default for JobTimings {
    fn default() -> Self {
        Self {
            grace: Duration::from_secs(30),
            inactivity: Duration::from_mins(30),
        }
    }
}

impl JobTimings {
    /// Returns the defaults, or the test override when one is set.
    pub(crate) fn from_env() -> Self {
        parse_timings(std::env::var(TEST_TIMINGS).ok().as_deref()).unwrap_or_default()
    }
}

fn parse_timings(text: Option<&str>) -> Option<JobTimings> {
    let (grace, inactivity) = text?.split_once(',')?;
    Some(JobTimings {
        grace: Duration::from_millis(grace.trim().parse().ok()?),
        inactivity: Duration::from_millis(inactivity.trim().parse().ok()?),
    })
}

/// Queue, slots and watch state of the job runner.
pub(crate) struct Runner {
    server: Weak<Server>,
    home: PathBuf,
    timings: JobTimings,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    /// Claimed runs waiting for a free slot.
    queue: VecDeque<Claim>,
    recovery: Option<RecoveryCursor>,
    /// Launch threads that have not reported back yet.
    launching: usize,
    /// Running job terminals by run id.
    watched: BTreeMap<i64, watch::Watched>,
    watcher: Option<JoinHandle<()>>,
    watching: bool,
    launches: Vec<JoinHandle<()>>,
    stopping: bool,
}

#[derive(Clone, Copy)]
struct RecoveryCursor {
    after: i64,
    through: i64,
}

impl State {
    /// Reads at most one page and only when the regular launch queue can accept it.
    fn read_recovery(&mut self, server: &Server, limit: usize) {
        if self.launching + self.watched.len() >= limit || !self.queue.is_empty() {
            return;
        }
        let Some(cursor) = self.recovery else {
            return;
        };
        match queued_recovery(server, cursor) {
            Ok((cursor, claims)) => {
                self.recovery = cursor;
                self.queue.extend(claims);
            }
            Err(error) => diagnostic(format_args!("cannot recover queued jobs: {error}")),
        }
    }

    /// Moves queued runs into free slots and returns the ones whose thread could not start.
    fn fill(
        &mut self,
        limit: usize,
        mut spawn: impl FnMut(&Claim) -> Option<JoinHandle<()>>,
    ) -> Vec<Claim> {
        let mut unstarted = Vec::new();
        while self.launching + self.watched.len() < limit
            && let Some(claim) = self.queue.pop_front()
        {
            match spawn(&claim) {
                Some(handle) => {
                    self.launching += 1;
                    self.launches.push(handle);
                }
                None => unstarted.push(claim),
            }
        }
        unstarted
    }
}

impl Runner {
    /// Creates an idle runner; `home` is the krill home that holds `config.toml`.
    pub(crate) fn new(server: Weak<Server>, home: PathBuf, timings: JobTimings) -> Self {
        Self {
            server,
            home,
            timings,
            state: Mutex::new(State::default()),
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Reads the bot settings, falling back to the defaults when the file is unusable.
    pub(crate) fn config(&self) -> BotsConfig {
        config::load(&self.home).unwrap_or_else(|error| {
            diagnostic(format_args!("cannot read config.toml for jobs: {error}"));
            BotsConfig::default()
        })
    }

    /// Announces claimed runs and launches as many as the free slots allow.
    pub(crate) fn start(&self, server: &Server, claims: Vec<Claim>) {
        for claim in &claims {
            server.runtime.publish_domain(DomainEvent::Job {
                id: claim.job.id,
                run: claim.run_id,
                status: jobs::RunStatus::Running.as_str().into(),
            });
        }
        self.lock().queue.extend(claims);
        self.pump(server);
    }

    /// Starts queued runs while slots are free.
    fn pump(&self, server: &Server) {
        let limit = self.config().max_parallel;
        let unstarted;
        let finished = {
            let mut state = self.lock();
            if state.stopping {
                return;
            }
            let (finished, running) = mem::take(&mut state.launches)
                .into_iter()
                .partition(JoinHandle::is_finished);
            state.launches = running;
            state.read_recovery(server, limit);
            unstarted = state.fill(limit, |claim| self.spawn_launch(claim));
            finished
        };
        for handle in finished {
            drop(handle.join());
        }
        let failed = Outcome::failed("cannot start a launch thread");
        for claim in unstarted {
            finish::close(server, claim.run_id, claim.job.id, &failed);
        }
    }

    fn spawn_launch(&self, claim: &Claim) -> Option<JoinHandle<()>> {
        let server = self.server.upgrade()?;
        let moved = claim.clone();
        thread::Builder::new()
            .name("bots-job-launch".into())
            .spawn(move || launch_run(&server, &moved))
            .inspect_err(|error| {
                diagnostic(format_args!(
                    "cannot start launch thread for job {} run {}: {error}",
                    claim.job.id, claim.run_id
                ));
            })
            .ok()
    }

    /// Starts following a job terminal, starting the watch thread when needed.
    fn watch(&self, run: i64, job: i64, terminal: TermId, launched: bool) {
        let mut state = self.lock();
        if launched {
            state.launching = state.launching.saturating_sub(1);
        }
        let _previous = state
            .watched
            .insert(run, watch::Watched::new(job, terminal, self.timings));
        if state.watching || state.stopping {
            return;
        }
        if let Some(finished) = state.watcher.take() {
            // The previous thread cleared `watching` under this lock and returned right after.
            drop(finished.join());
        }
        let Some(server) = self.server.upgrade() else {
            return;
        };
        match thread::Builder::new()
            .name("bots-job-watch".into())
            .spawn(move || watch::run(&server))
        {
            Ok(handle) => {
                state.watcher = Some(handle);
                state.watching = true;
            }
            Err(error) => diagnostic(format_args!("cannot start the job watch: {error}")),
        }
    }

    /// Gives back the slot of a launch that produced no terminal.
    fn launch_failed(&self) {
        let mut state = self.lock();
        state.launching = state.launching.saturating_sub(1);
    }

    /// Drops queued runs of a removed job and ends its running sessions.
    pub(crate) fn cancel_job(&self, server: &Server, job: i64) {
        let mut state = self.lock();
        state.queue.retain(|claim| claim.job.id != job);
        for watched in state
            .watched
            .values_mut()
            .filter(|watched| watched.job == job)
        {
            watched.stop(&server.runtime, watch::Stop::Removed);
        }
    }

    /// Ends an archived bot's work: queued runs close as skipped, running sessions stop.
    ///
    /// `owned` lists the bot's job ids, read before the call so no store lock is taken here.
    pub(crate) fn cancel_bot(&self, server: &Server, owned: &[i64]) {
        let dropped: VecDeque<Claim> = {
            let mut state = self.lock();
            let (dropped, kept) = mem::take(&mut state.queue)
                .into_iter()
                .partition(|claim| owned.contains(&claim.job.id));
            state.queue = kept;
            for watched in state
                .watched
                .values_mut()
                .filter(|watched| owned.contains(&watched.job))
            {
                watched.stop(&server.runtime, watch::Stop::Removed);
            }
            dropped
        };
        let skipped = Outcome::skipped("bot archived");
        for claim in dropped {
            finish::close(server, claim.run_id, claim.job.id, &skipped);
        }
    }

    /// Stops the watch thread and waits for launches in progress.
    ///
    /// A launch can take up to the launcher's 30-second limit.
    ///
    /// Runs still waiting for a slot never started, so they end as skipped.
    pub(crate) fn shutdown(&self) {
        let (watcher, launches) = {
            let mut state = self.lock();
            state.stopping = true;
            (state.watcher.take(), mem::take(&mut state.launches))
        };
        if let Some(watcher) = watcher {
            drop(watcher.join());
        }
        for launch in launches {
            drop(launch.join());
        }
        let queued = mem::take(&mut self.lock().queue);
        if let Some(server) = self.server.upgrade() {
            let skipped = Outcome::skipped("daemon stopping");
            for claim in queued {
                finish::close(&server, claim.run_id, claim.job.id, &skipped);
            }
        }
    }
}

/// Returns the krill home that holds `config.toml` for a session root.
pub(crate) fn krill_home(session_root: &Path) -> PathBuf {
    session_root
        .parent()
        .and_then(Path::parent)
        .unwrap_or(session_root)
        .to_path_buf()
}

/// Claims every job due by `now` and starts its run.
///
/// Called from the clock thread; launches happen on their own threads.
pub(crate) fn run_due(server: &Server, now: i64) {
    let timezone = server.jobs.config().timezone;
    let claimed = server
        .store
        .with(|store| store.write(|tx| jobs::claim_due(tx, now, &timezone)));
    match claimed {
        Ok(claims) => server.jobs.start(server, claims),
        Err(error) => diagnostic(format_args!("cannot claim due jobs: {error}")),
    }
    server.clock.rearm();
}

/// Time after a claim during which a run that certainly never launched may be started.
const RECOVERY_GRACE_MS: i64 = 5 * 60 * 1000;

/// Adopts launched terminals and submits known queued runs that are still within the grace period.
pub(crate) fn recover(server: &Server) {
    match recover_terminals(server) {
        Ok(through) => {
            server.jobs.lock().recovery = Some(RecoveryCursor { after: 0, through });
            server.jobs.pump(server);
        }
        Err(error) => diagnostic(format_args!("cannot recover jobs: {error}")),
    }
}

fn recover_terminals(server: &Server) -> Result<i64, StoreError> {
    let through = read(server, jobs::recovery_bound)?;
    let mut after = 0;
    // Adopt existing terminals first so recovered queued runs obey the normal slot limit.
    loop {
        let page = read(server, |tx| jobs::recovery_page(tx, after, through, false))?;
        if page.is_empty() {
            return Ok(through);
        }
        for run in page {
            after = run.id;
            recover_terminal(server, &run)?;
        }
    }
}

fn queued_recovery(
    server: &Server,
    cursor: RecoveryCursor,
) -> Result<(Option<RecoveryCursor>, Vec<Claim>), StoreError> {
    read(server, |tx| {
        let page = jobs::recovery_page(tx, cursor.after, cursor.through, true)?;
        let next = page.last().map(|run| RecoveryCursor {
            after: run.id,
            ..cursor
        });
        let claims = page
            .iter()
            .map(|run| recover_claim(tx, run))
            .collect::<Result<_, _>>()?;
        Ok((next, claims))
    })
}

fn recover_claim(tx: &Transaction<'_>, run: &Recovery) -> Result<Claim, StoreError> {
    let job = jobs::get(tx, run.job_id)?.ok_or_else(|| StoreError::Orchestration {
        code: jobs::JOB_NOT_FOUND,
        message: format!("job {} could not be recovered", run.job_id),
    })?;
    Ok(Claim {
        job,
        run_id: run.id,
        missed: 0,
        manual: run.manual,
        recover_before: Some(run.started_at.saturating_add(RECOVERY_GRACE_MS)),
    })
}

fn recover_terminal(server: &Server, run: &Recovery) -> Result<(), StoreError> {
    let terminal = match run.terminal {
        Some(id) => u32::try_from(id)
            .ok()
            .and_then(|id| server.runtime.terminal(TermId(id)).ok()),
        None => server.runtime.job_terminal(run.id),
    };
    let outcome = match terminal {
        Some(info)
            if matches!(info.state, TermState::Running | TermState::Unreachable)
                && info.pid != 0 =>
        {
            write(server, |tx| {
                jobs::set_run_terminal(tx, run.id, i64::from(info.id.0))
            })?;
            persist_session(server, info.id);
            server.jobs.watch(run.id, run.job_id, info.id, false);
            return Ok(());
        }
        Some(info) if matches!(info.state, TermState::Exited(exit) if exit.code.is_some() || exit.signal.is_some()) =>
        {
            write(server, |tx| {
                jobs::set_run_terminal(tx, run.id, i64::from(info.id.0))
            })?;
            Outcome::failed("daemon restarted")
        }
        _ => Outcome::uncertain("daemon restarted before launch could be verified"),
    };
    finish::close(server, run.id, run.job_id, &outcome);
    Ok(())
}

/// Where a job session starts: an absolute path, a home-relative `~/` path, or a worktree
/// selector that the CLI resolves. No `cwd` means the bot's home.
fn place(cwd: Option<&str>, bot_home: &Path) -> (PathBuf, Option<String>) {
    let Some(cwd) = cwd.map(str::trim).filter(|cwd| !cwd.is_empty()) else {
        return (bot_home.to_path_buf(), None);
    };
    if Path::new(cwd).is_absolute() {
        return (PathBuf::from(cwd), None);
    }
    if let Some(rest) = cwd.strip_prefix("~/")
        && let Some(user_home) = std::env::home_dir()
    {
        return (user_home.join(rest), None);
    }
    (bot_home.to_path_buf(), Some(cwd.to_owned()))
}

fn prompt(cwd: Option<&str>, home: &Path, task: &str) -> io::Result<String> {
    if cwd.is_none_or(|cwd| cwd.trim().is_empty()) {
        return Ok(format!("{JOB_PREAMBLE}{task}"));
    }
    let path = std::path::absolute(home.join(home::MEMORY_FILE))?;
    Ok(format!(
        "{JOB_PREAMBLE}Your memory file is {}; read it if the task needs your earlier work.\nLog what you did with `krill bot memory log \"<text>\"` and search earlier work with `krill bot recall \"<query>\"`.\n\n{task}",
        path.display(),
    ))
}

fn spec(bot: &Bot, claim: &Claim) -> io::Result<LaunchSpec> {
    let (cwd, worktree) = place(claim.job.cwd.as_deref(), &bot.home);
    let mut extra_env = session_env();
    extra_env.push(("KRILL_JOB_ID".into(), claim.job.id.to_string()));
    extra_env.push((JOB_RUN_ENV.into(), claim.run_id.to_string()));
    Ok(LaunchSpec {
        agent: bot.agent,
        cwd,
        worktree,
        label: format!("job:{}:{}", bot.name, claim.job.name),
        resume: None,
        prompt: Some(prompt(
            claim.job.cwd.as_deref(),
            &bot.home,
            &claim.job.prompt,
        )?),
        model: bot.model.clone(),
        extra_env,
    })
}

fn read<T>(
    server: &Server,
    op: impl FnOnce(&Transaction<'_>) -> Result<T, StoreError>,
) -> Result<T, StoreError> {
    server.store.with(|store| store.tx(op))
}

fn write<T>(
    server: &Server,
    op: impl FnOnce(&Transaction<'_>) -> Result<T, StoreError>,
) -> Result<T, StoreError> {
    server.store.with(|store| store.write(op))
}

/// Records a session report once the terminal belongs to a running job.
pub(crate) fn persist_session(server: &Server, terminal: TermId) {
    let Some(session) = server
        .runtime
        .terminal(terminal)
        .ok()
        .and_then(|term| term.session)
    else {
        return;
    };
    let saved = write(server, |tx| {
        let Some((run, job, _)) = jobs::running(tx)?
            .into_iter()
            .find(|&(_, _, id)| id == Some(i64::from(terminal.0)))
        else {
            return Ok(());
        };
        record_session(tx, run, job, &session)
    });
    if let Err(error) = saved {
        diagnostic(format_args!(
            "cannot save job session for terminal {}: {error}",
            terminal.0
        ));
    }
}

fn record_session(
    tx: &Transaction<'_>,
    run: i64,
    job: i64,
    session: &AgentSession,
) -> Result<(), StoreError> {
    if let Some(job) = jobs::get(tx, job)?
        && let Some(bot) = registry::get(tx, &job.bot)?
    {
        memory::record_session(tx, bot.id, session, Some(run))?;
    }
    Ok(())
}

/// Starts the agent session for one run.
fn start_session(server: &Server, claim: &Claim) -> Result<i64, Outcome> {
    let bot = read(server, |tx| registry::get(tx, &claim.job.bot))
        .map_err(|error| Outcome::failed(error.to_string()))?
        .filter(|bot| bot.archived_at.is_none())
        .ok_or_else(|| Outcome::failed(format!("bot {} was not found", claim.job.bot)))?;
    home::ensure_home(&bot)
        .and_then(|()| home::write_instructions(&bot))
        .map_err(|error| Outcome::failed(format!("bot home files: {error}")))?;
    // The secretary's own jobs read material the daemon writes first, and may be skipped.
    if is_curate(&bot, claim) {
        match curate::prepare(server, &bot) {
            Ok(Prepared::Launch) => {}
            Ok(Prepared::Skip(reason)) => return Err(Outcome::skipped(reason)),
            Err(error) => return Err(Outcome::failed(wiki_failure(&error))),
        }
    }
    let digest = match LookKind::of(&bot, &claim.job) {
        Some(kind) => look_around::prepare(server, &bot, claim, kind)?,
        None => None,
    };
    let env = bot.env.as_deref().unwrap_or_default();
    let launch_spec = spec(&bot, claim)
        .map_err(|error| Outcome::failed(format!("cannot resolve job memory path: {error}")))?;
    let terminal = launcher::launch(&launch_spec, env).map_err(|error| match error {
        LaunchError::EnvMissing => Outcome::env_missing(),
        error => Outcome::failed(error.to_string()),
    })?;
    // Saved only once a session exists, so a failed launch never makes the next one skip.
    if let Some(digest) = digest {
        look_around::save_digest(&bot.home, &digest);
    }
    Ok(terminal)
}

/// The run summary for a curate run whose preparation failed: the error code and its detail.
fn wiki_failure(error: &RpcError) -> String {
    let detail = error
        .data
        .as_ref()
        .and_then(|data| data.get("detail"))
        .and_then(|detail| detail.as_str());
    match detail {
        Some(detail) => format!("wiki: {} ({detail})", error.message),
        None => format!("wiki: {}", error.message),
    }
}

/// Whether the run is the secretary's own wiki curation; `bot` is the job's own bot.
fn is_curate(bot: &Bot, claim: &Claim) -> bool {
    bot.role == BotRole::Secretary && claim.job.name == CURATE_JOB
}

/// Body of a launch thread.
fn launch_run(server: &Server, claim: &Claim) {
    let run = claim.run_id;
    let job = claim.job.id;
    if claim
        .recover_before
        .is_some_and(|deadline| super::clock::wall_ms() > deadline)
    {
        let skipped = Outcome::skipped("daemon restarted after the launch grace period");
        finish::close(server, run, job, &skipped);
        server.jobs.launch_failed();
        server.jobs.pump(server);
        return;
    }
    if let Err(error) = write(server, |tx| jobs::begin_launch(tx, run)) {
        diagnostic(format_args!("cannot begin job {job} run {run}: {error}"));
        server.jobs.launch_failed();
        server.jobs.pump(server);
        return;
    }
    let result =
        start_session(server, claim).or_else(|outcome| match server.runtime.job_terminal(run) {
            Some(info) if info.pid != 0 => Ok(i64::from(info.id.0)),
            Some(_) => Err(Outcome::uncertain(
                "the launcher did not confirm the terminal",
            )),
            None => Err(outcome),
        });
    match result {
        Ok(terminal) => {
            let recorded = write(server, |tx| jobs::set_run_terminal(tx, run, terminal));
            match (recorded, u32::try_from(terminal)) {
                (Ok(()), Ok(id)) => {
                    let terminal = TermId(id);
                    // The agent may have reported before the launcher returned its terminal.
                    persist_session(server, terminal);
                    server.jobs.watch(run, job, terminal, true);
                }
                (recorded, id) => {
                    diagnostic(format_args!(
                        "job {job} run {run} cannot use terminal {terminal}: {:?}",
                        recorded.as_ref().err()
                    ));
                    if let Ok(id) = id {
                        drop(server.runtime.signal(TermId(id), TERMINATE_SIGNAL));
                    }
                    server.jobs.launch_failed();
                    // A removed run has nothing left to close; any other failure would leave
                    // the row `running` until the next restart.
                    if !matches!(recorded, Err(StoreError::Orchestration { code, .. })
                        if code == jobs::JOB_NOT_FOUND)
                    {
                        let reason = format!("cannot record terminal {terminal} for the run");
                        finish::close(server, run, job, &Outcome::failed(reason));
                    }
                }
            }
        }
        Err(outcome) => {
            server.jobs.launch_failed();
            finish::close(server, run, job, &outcome);
        }
    }
    server.jobs.pump(server);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timings_default_and_test_override() {
        assert_eq!(
            JobTimings::default(),
            JobTimings {
                grace: Duration::from_secs(30),
                inactivity: Duration::from_mins(30),
            }
        );
        assert_eq!(
            parse_timings(Some("1000, 60000")),
            Some(JobTimings {
                grace: Duration::from_secs(1),
                inactivity: Duration::from_mins(1),
            })
        );
        assert_eq!(parse_timings(Some("1000")), None);
        assert_eq!(parse_timings(None), None);
    }

    #[test]
    fn place_reads_paths_and_worktree_selectors() {
        let home = Path::new("/bots/web");
        let absolute = if cfg!(windows) {
            r"C:\src\app"
        } else {
            "/src/app"
        };
        assert_eq!(place(None, home), (home.to_path_buf(), None));
        assert_eq!(place(Some("  "), home), (home.to_path_buf(), None));
        assert_eq!(place(Some(absolute), home), (PathBuf::from(absolute), None));
        assert_eq!(
            place(Some("branch:fix"), home),
            (home.to_path_buf(), Some("branch:fix".into()))
        );
        let (path, worktree) = place(Some("~/src"), home);
        assert!(path.ends_with("src") && path.is_absolute());
        assert_eq!(worktree, None);
    }

    #[test]
    fn krill_home_is_two_levels_above_session_root() {
        assert_eq!(
            krill_home(Path::new("/k/sessions/default")),
            PathBuf::from("/k")
        );
    }

    #[test]
    fn job_with_cwd_gets_memory_pointer() {
        let home = std::env::temp_dir().join("bots").join("web");
        let body = prompt(Some("branch:fix"), &home, "Run the checks.").unwrap();
        assert_eq!(
            body,
            format!(
                "{JOB_PREAMBLE}Your memory file is {}; read it if the task needs your earlier work.\nLog what you did with `krill bot memory log \"<text>\"` and search earlier work with `krill bot recall \"<query>\"`.\n\nRun the checks.",
                home.join("MEMORY.md").display(),
            )
        );
    }

    #[test]
    fn job_in_home_gets_no_pointer() {
        let home = std::env::temp_dir().join("bots").join("web");
        for cwd in [None, Some("  ")] {
            let body = prompt(cwd, &home, "Run the checks.").unwrap();
            assert_eq!(body, format!("{JOB_PREAMBLE}Run the checks."));
        }
    }

    #[test]
    fn preamble_asks_for_summary_or_silent() {
        assert!(JOB_PREAMBLE.ends_with("[SILENT].\n\n"));
    }
}
