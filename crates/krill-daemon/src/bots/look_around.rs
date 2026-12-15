//! The secretary's look-around and briefing jobs.
//!
//! Both are ordinary scheduled jobs of the secretary, created with it. Before either starts, the
//! daemon gathers the state of tickets, agenda, bots and job results into `look-around.md` in
//! the secretary's home, and the prompt tells the agent to read it. A look-around is skipped
//! during quiet hours, and when nothing it would read has changed since the last look-around
//! and nothing is on the agenda soon; that keeps an idle day from spending tokens. The
//! briefing always runs.

use std::fs;
use std::io;
use std::path::Path;

use jiff::Timestamp;
use jiff::tz::TimeZone;
use krill_ai::bots::Party;
use krill_ai::bots::agenda::{self, AgendaItem};
use krill_ai::bots::config::QuietHours;
use krill_ai::bots::jobs::{self, Claim, Job, JobRunSummary, NewJob, Notify};
use krill_ai::bots::registry::{self, Bot, BotRole};
use krill_ai::bots::tickets::{self, Ticket, TicketFilter, TicketStatus};
use krill_core::status::AgentState;
use krill_core::store::{StoreError, Transaction};
use sha2::{Digest, Sha256};

use super::clock::wall_ms;
use super::jobs::{Outcome, SILENT};
use crate::runtime::{TermId, TermState, diagnostic};
use crate::server::Server;
use crate::wiki::curate::curate_job;

/// Name of the secretary's hourly look-around job.
pub(crate) const LOOK_AROUND: &str = "look-around";
/// Name of the secretary's daily briefing job.
pub(crate) const BRIEFING: &str = "briefing";

const LOOK_AROUND_PROMPT: &str = "Read look-around.md in your home folder and act on it.";
const BRIEFING_PROMPT: &str = "Read look-around.md in your home folder and write today's \
                               briefing for the user with krill notify.";
const MATERIAL_FILE: &str = "look-around.md";
const DIGEST_FILE: &str = ".look-around.digest";

const MINUTE: i64 = 60 * 1000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
/// An `in_progress` ticket untouched for longer than this is stalled.
const STALE_AFTER: i64 = DAY;
/// An agenda item starting within this time keeps a look-around from being skipped.
const AGENDA_SOON: i64 = 2 * HOUR;
/// Characters of a job summary copied into the material.
const SUMMARY_CHARS: usize = 300;

/// The person, who creates the secretary and so its default jobs.
static USER: Party = Party::Me;

/// The three jobs every secretary gets when it is created.
///
/// The look-around runs hourly and reports only its failures; a missed hour is not caught up
/// because the next one comes soon. The briefing runs daily at 08:30 in the user's time zone,
/// is caught up after sleep, and is never notified because the secretary sends it itself. The
/// wiki curation is [`curate_job`].
pub(crate) fn default_jobs(secretary: &str) -> [NewJob<'_>; 3] {
    [
        NewJob {
            bot: secretary,
            name: LOOK_AROUND,
            schedule: "every 60m",
            prompt: LOOK_AROUND_PROMPT,
            cwd: None,
            catch_up: false,
            notify: Notify::OnFailure,
            created_by: &USER,
        },
        NewJob {
            bot: secretary,
            name: BRIEFING,
            schedule: "30 8 * * *",
            prompt: BRIEFING_PROMPT,
            cwd: None,
            catch_up: true,
            notify: Notify::Never,
            created_by: &USER,
        },
        curate_job(secretary),
    ]
}

/// Which of the secretary's own jobs a run belongs to.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum LookKind {
    /// The hourly look-around, which may be skipped.
    LookAround,
    /// The daily briefing, which always runs.
    Briefing,
}

impl LookKind {
    /// Returns the kind when `job` is the secretary `bot`'s look-around or briefing.
    pub(crate) fn of(bot: &Bot, job: &Job) -> Option<Self> {
        if bot.role != BotRole::Secretary || job.bot != bot.name {
            return None;
        }
        match job.name.as_str() {
            LOOK_AROUND => Some(Self::LookAround),
            BRIEFING => Some(Self::Briefing),
            _ => None,
        }
    }
}

fn is_own_job(secretary: &str, bot: &str, name: &str) -> bool {
    bot == secretary && (name == LOOK_AROUND || name == BRIEFING)
}

/// What a bot's Home Chat is doing.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HomeState {
    /// No live Home Chat terminal.
    Off,
    /// Running, waiting for work or done.
    Idle,
    /// Working.
    Working,
    /// Waiting for an answer.
    Blocked,
}

impl HomeState {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Idle => "idle",
            Self::Working => "working",
            Self::Blocked => "blocked",
        }
    }
}

/// One bot as the secretary sees it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct BotState {
    name: String,
    role: BotRole,
    home_terminal: Option<i64>,
    home: HomeState,
    /// Names of the bot's jobs running now, apart from the secretary's own two.
    running_jobs: Vec<String>,
}

/// Whose material to gather, and over which time.
pub(crate) struct Scope<'a> {
    secretary: &'a str,
    /// Start of the last session of the same job; changes are reported from here.
    since: i64,
    now: i64,
    timezone: &'a TimeZone,
}

/// Everything written to `look-around.md`.
#[derive(Clone, Debug)]
pub(crate) struct Material {
    timezone: TimeZone,
    since: i64,
    now: i64,
    unassigned: Vec<Ticket>,
    stale: Vec<Ticket>,
    blocked: Vec<Ticket>,
    agenda: Vec<AgendaItem>,
    bots: Vec<BotState>,
    job_results: Vec<JobRunSummary>,
    changed: Vec<Ticket>,
}

impl Material {
    fn empty(timezone: TimeZone, since: i64, now: i64) -> Self {
        Self {
            timezone,
            since,
            now,
            unassigned: Vec::new(),
            stale: Vec::new(),
            blocked: Vec::new(),
            agenda: Vec::new(),
            bots: Vec::new(),
            job_results: Vec::new(),
            changed: Vec::new(),
        }
    }

    fn classify(&mut self, ticket: Ticket) {
        if !ticket.status.is_closed() {
            if ticket.assignee.is_none() {
                self.unassigned.push(ticket.clone());
            }
            if ticket.status == TicketStatus::InProgress
                && ticket.updated_at < self.now - STALE_AFTER
            {
                self.stale.push(ticket.clone());
            }
            if ticket.status == TicketStatus::Blocked {
                self.blocked.push(ticket.clone());
            }
        }
        if ticket.updated_at >= self.since {
            self.changed.push(ticket);
        }
    }

    /// The start of the earliest agenda item that has not started yet.
    fn next_agenda_at(&self) -> Option<i64> {
        self.agenda
            .iter()
            .map(|item| item.starts_at)
            .filter(|&at| at >= self.now)
            .min()
    }

    /// Fills in each live Home Chat's state; `state_of` gets the terminal id.
    fn set_home_states(&mut self, state_of: impl Fn(i64) -> HomeState) {
        for bot in &mut self.bots {
            bot.home = bot.home_terminal.map_or(HomeState::Off, &state_of);
        }
    }
}

/// Returns local midnight today and two days later, as Unix milliseconds.
fn today_and_tomorrow(now: i64, tz: &TimeZone) -> Option<(i64, i64)> {
    let start = tz
        .to_datetime(Timestamp::from_millisecond(now).ok()?)
        .start_of_day();
    let end = start.tomorrow().ok()?.tomorrow().ok()?;
    Some((
        tz.to_timestamp(start).ok()?.as_millisecond(),
        tz.to_timestamp(end).ok()?.as_millisecond(),
    ))
}

fn bot_states(tx: &Transaction<'_>, secretary: &str) -> Result<Vec<BotState>, StoreError> {
    let mut bots: Vec<BotState> = registry::list(tx, false)?
        .into_iter()
        .map(|bot| BotState {
            name: bot.name,
            role: bot.role,
            home_terminal: bot.home_terminal,
            home: HomeState::Off,
            running_jobs: Vec::new(),
        })
        .collect();
    for (_run, job_id, _terminal) in jobs::running(tx)? {
        let Some(job) = jobs::get(tx, job_id)? else {
            continue;
        };
        if is_own_job(secretary, &job.bot, &job.name) {
            continue;
        }
        if let Some(bot) = bots.iter_mut().find(|bot| bot.name == job.bot) {
            bot.running_jobs.push(job.name);
        }
    }
    Ok(bots)
}

/// Reads the material for a run of the secretary's jobs.
///
/// Home Chats are reported as off until [`Material::set_home_states`] fills them in, so this
/// needs no terminal state and can run inside a store transaction.
///
/// # Errors
///
/// Returns a database error if a query fails.
pub(crate) fn gather(tx: &Transaction<'_>, scope: &Scope<'_>) -> Result<Material, StoreError> {
    let mut material = Material::empty(scope.timezone.clone(), scope.since, scope.now);
    let all = TicketFilter {
        include_closed: true,
        ..TicketFilter::default()
    };
    for ticket in tickets::list(tx, &all)? {
        material.classify(ticket);
    }
    let (from, to) = today_and_tomorrow(scope.now, scope.timezone)
        .unwrap_or((scope.now, scope.now.saturating_add(2 * DAY)));
    material.agenda = agenda::range(tx, from, to)?;
    material.bots = bot_states(tx, scope.secretary)?;
    material.job_results = jobs::ended_since(tx, scope.since)?
        .into_iter()
        .filter(|result| !is_own_job(scope.secretary, &result.bot, &result.name))
        .filter(|result| result.run.summary.as_deref() != Some(SILENT))
        .collect();
    Ok(material)
}

fn local(at: i64, tz: &TimeZone) -> String {
    Timestamp::from_millisecond(at).map_or_else(
        |_| at.to_string(),
        |stamp| tz.to_datetime(stamp).strftime("%Y-%m-%d %H:%M").to_string(),
    )
}

/// Flattens text to one line of at most [`SUMMARY_CHARS`] characters, marking a cut with `…`.
pub(crate) fn one_line(text: &str) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= SUMMARY_CHARS {
        return flat;
    }
    let mut short: String = flat.chars().take(SUMMARY_CHARS).collect();
    short.push('…');
    short
}

fn ticket_line(ticket: &Ticket, tz: &TimeZone) -> String {
    let assignee = ticket
        .assignee
        .as_ref()
        .map_or_else(|| "nobody".to_owned(), ToString::to_string);
    let mut details = vec![
        format!("assignee: {assignee}"),
        format!("priority: {}", ticket.priority.as_str()),
        format!("updated: {}", local(ticket.updated_at, tz)),
    ];
    details.extend(ticket.due_at.map(|due| format!("due: {}", local(due, tz))));
    details.extend(
        ticket
            .blocked_reason
            .as_deref()
            .map(|reason| format!("blocked: {}", one_line(reason))),
    );
    format!(
        "- #{} [{}] {} ({})",
        ticket.id,
        ticket.status.as_str(),
        one_line(&ticket.title),
        details.join(", ")
    )
}

fn agenda_line(item: &AgendaItem, tz: &TimeZone) -> String {
    let end = item
        .ends_at
        .map_or_else(String::new, |end| format!(" to {}", local(end, tz)));
    let mut notes = Vec::new();
    if item.all_day {
        notes.push("all day".to_owned());
    }
    notes.extend(item.id.map(|id| format!("agenda #{id}")));
    notes.extend(item.ticket_id.map(|ticket| format!("ticket #{ticket}")));
    let notes = if notes.is_empty() {
        String::new()
    } else {
        format!(" ({})", notes.join(", "))
    };
    format!(
        "- {}{end} [{}] {}{notes}",
        local(item.starts_at, tz),
        item.kind.as_str(),
        one_line(&item.title)
    )
}

fn bot_line(bot: &BotState) -> String {
    let jobs = if bot.running_jobs.is_empty() {
        "none".to_owned()
    } else {
        bot.running_jobs.join(", ")
    };
    format!(
        "- {} ({}): Home Chat {}; running jobs: {jobs}",
        bot.name,
        bot.role.as_str(),
        bot.home.as_str()
    )
}

fn result_line(result: &JobRunSummary, tz: &TimeZone) -> String {
    let ended = result
        .run
        .ended_at
        .map_or_else(String::new, |at| format!(", ended {}", local(at, tz)));
    let summary = result
        .run
        .summary
        .as_deref()
        .map_or_else(|| "(no summary)".to_owned(), one_line);
    format!(
        "- {}/{} run #{} {}{ended}: {summary}",
        result.bot,
        result.name,
        result.run.id,
        result.run.status.as_str()
    )
}

fn section(text: &mut String, title: &str, lines: Vec<String>) {
    text.push_str("\n## ");
    text.push_str(title);
    text.push_str("\n\n");
    if lines.is_empty() {
        text.push_str("- none\n");
    }
    for line in lines {
        text.push_str(&line);
        text.push('\n');
    }
}

/// Writes the material as Markdown with a fixed set of section headings.
pub(crate) fn render(material: &Material) -> String {
    let tz = &material.timezone;
    let tickets = |list: &[Ticket]| list.iter().map(|t| ticket_line(t, tz)).collect();
    let mut text = format!(
        "# Look around\n\nWritten by krill at {} ({}). Changes are listed since {}.\n",
        local(material.now, tz),
        tz.iana_name().unwrap_or("local time"),
        local(material.since, tz),
    );
    section(
        &mut text,
        "Unassigned tickets",
        tickets(&material.unassigned),
    );
    section(&mut text, "Stalled tickets", tickets(&material.stale));
    section(&mut text, "Blocked tickets", tickets(&material.blocked));
    let agenda = material.agenda.iter().map(|i| agenda_line(i, tz)).collect();
    section(&mut text, "Agenda", agenda);
    section(
        &mut text,
        "Bots",
        material.bots.iter().map(bot_line).collect(),
    );
    let results = material.job_results.iter().map(|r| result_line(r, tz));
    section(&mut text, "Job results", results.collect());
    section(&mut text, "Changed tickets", tickets(&material.changed));
    text
}

/// Hashes the standing state in the material: which tickets need attention, the agenda and
/// the bots.
///
/// Changed tickets, job results and the clock are left out. They describe what happened since
/// the last run, so they differ on every run even when nothing new needs doing; a new job result
/// instead keeps a look-around from being skipped through [`Check::new_results`].
pub(crate) fn digest(material: &Material) -> [u8; 32] {
    let mut lines = Vec::new();
    for (tag, list) in [
        ("unassigned", &material.unassigned),
        ("stale", &material.stale),
        ("blocked", &material.blocked),
    ] {
        lines.extend(
            list.iter()
                .map(|t| format!("{tag} {} {}", t.id, t.status.as_str())),
        );
    }
    lines.extend(material.agenda.iter().map(|item| {
        format!(
            "agenda {:?} {:?} {} {}",
            item.id, item.ticket_id, item.starts_at, item.title
        )
    }));
    lines.extend(material.bots.iter().map(|bot| {
        format!(
            "bot {} {} {}",
            bot.name,
            bot.home.as_str(),
            bot.running_jobs.join(",")
        )
    }));
    lines.sort();
    Sha256::digest(lines.join("\n").as_bytes()).into()
}

/// What decides whether a look-around is skipped.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Check {
    digest: [u8; 32],
    /// Digest saved by the last look-around that started a session.
    last_digest: Option<[u8; 32]>,
    next_agenda_at: Option<i64>,
    /// Whether another job finished since the last look-around.
    new_results: bool,
    now: i64,
}

/// Returns why a run should be skipped, or `None` when it should start.
///
/// Only a look-around is ever skipped: during quiet hours, or when its digest matches the last
/// one, no job finished since, and nothing on the agenda starts within two hours.
pub(crate) fn should_skip(
    kind: LookKind,
    check: &Check,
    quiet: QuietHours,
    tz: &TimeZone,
) -> Option<&'static str> {
    if kind == LookKind::Briefing {
        return None;
    }
    if quiet.contains(check.now, tz) {
        return Some("quiet hours");
    }
    let agenda_soon = check
        .next_agenda_at
        .is_some_and(|at| at.saturating_sub(check.now) < AGENDA_SOON);
    let unchanged = check.last_digest == Some(check.digest);
    (unchanged && !check.new_results && !agenda_soon)
        .then_some("nothing changed since the last look-around")
}

fn hex(bytes: &[u8]) -> String {
    bytes
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0xf])
        .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
        .collect()
}

fn read_digest(home: &Path) -> Option<[u8; 32]> {
    let text = fs::read_to_string(home.join(DIGEST_FILE)).ok()?;
    let bytes = text
        .trim()
        .as_bytes()
        .chunks(2)
        .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok())
        .collect::<Option<Vec<u8>>>()?;
    bytes.try_into().ok()
}

/// Records the digest of a look-around that started its session.
///
/// A failure is only logged: the next look-around then runs rather than skips.
pub(crate) fn save_digest(home: &Path, digest: &[u8; 32]) {
    if let Err(error) = fs::write(home.join(DIGEST_FILE), hex(digest)) {
        diagnostic(format_args!(
            "cannot save the look-around digest in {}: {error}",
            home.display()
        ));
    }
}

fn home_state(server: &Server, terminal: i64) -> HomeState {
    let Some(info) = u32::try_from(terminal)
        .ok()
        .and_then(|id| server.runtime.terminal(TermId(id)).ok())
    else {
        return HomeState::Off;
    };
    match (info.state, info.status) {
        (TermState::Exited(_), _) => HomeState::Off,
        (_, Some(AgentState::Working)) => HomeState::Working,
        (_, Some(AgentState::Blocked)) => HomeState::Blocked,
        _ => HomeState::Idle,
    }
}

fn read_material(
    server: &Server,
    claim: &Claim,
    now: i64,
    timezone: &TimeZone,
) -> Result<Material, StoreError> {
    server.store.with(|store| {
        store.tx(|tx| {
            let since =
                jobs::last_session_start(tx, claim.job.id, claim.run_id)?.unwrap_or(now - DAY);
            let scope = Scope {
                secretary: &claim.job.bot,
                since,
                now,
                timezone,
            };
            gather(tx, &scope)
        })
    })
}

/// Gets a run of the secretary's job ready to launch, or decides to skip it.
///
/// A run started by hand with `krill job run` is never skipped. On success `look-around.md` is
/// written and, for a look-around, the digest to save with [`save_digest`] once the session has
/// started is returned.
///
/// # Errors
///
/// Returns a skipped outcome when the look-around should not run, and a failed one when the
/// material cannot be read or written.
pub(crate) fn prepare(
    server: &Server,
    bot: &Bot,
    claim: &Claim,
    kind: LookKind,
) -> Result<Option<[u8; 32]>, Outcome> {
    let now = wall_ms();
    let config = server.jobs.config();
    let mut material = read_material(server, claim, now, &config.timezone).map_err(|error| {
        Outcome::failed(format!("cannot read the look-around material: {error}"))
    })?;
    material.set_home_states(|terminal| home_state(server, terminal));
    let digest = digest(&material);
    let check = Check {
        digest,
        last_digest: read_digest(&bot.home),
        next_agenda_at: material.next_agenda_at(),
        new_results: !material.job_results.is_empty(),
        now,
    };
    if !claim.manual
        && let Some(reason) = should_skip(kind, &check, config.quiet_hours, &config.timezone)
    {
        return Err(Outcome::skipped(reason));
    }
    write_material(&bot.home, &render(&material))
        .map_err(|error| Outcome::failed(format!("cannot write {MATERIAL_FILE}: {error}")))?;
    Ok((kind == LookKind::LookAround).then_some(digest))
}

fn write_material(home: &Path, text: &str) -> io::Result<()> {
    fs::write(home.join(MATERIAL_FILE), text)
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use jiff::tz::TimeZone;
    use krill_ai::bots::Party;
    use krill_ai::bots::agenda::{self, AgendaKind, NewAgenda};
    use krill_ai::bots::config::QuietHours;
    use krill_ai::bots::jobs::{self as core_jobs, RunStatus};
    use krill_ai::bots::registry::{self, BotAgent, BotRole, NewBot};
    use krill_ai::bots::tickets::{self, NewTicket, TicketPatch, TicketStatus};
    use krill_core::store::Store;

    use super::*;

    const MIN: i64 = 60_000;
    const HOUR: i64 = 60 * MIN;
    /// 2026-12-10 12:00 in Seoul.
    const NOON: i64 = 1_796_871_600_000;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(std::path::PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(fs::remove_dir_all(&self.0));
        }
    }

    fn setup() -> (TempDb, Store) {
        let dir = std::env::temp_dir().join(format!(
            "krill-look-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        let mut store = Store::open(&dir.join("session.db")).unwrap();
        store
            .write(|tx| {
                for (name, role) in [("sec", BotRole::Secretary), ("web", BotRole::Member)] {
                    drop(registry::create(
                        tx,
                        &NewBot {
                            name,
                            display_name: name,
                            role,
                            agent: BotAgent::Claude,
                            model: None,
                            home: Path::new("/home/krill/bots"),
                            env: None,
                        },
                        1,
                    )?);
                }
                Ok(())
            })
            .unwrap();
        (TempDb(dir), store)
    }

    fn seoul() -> TimeZone {
        TimeZone::get("Asia/Seoul").unwrap()
    }

    fn ticket(tx: &Transaction<'_>, title: &str, assignee: Option<&Party>, at: i64) -> i64 {
        let new = NewTicket {
            title,
            assignee,
            ..NewTicket::default()
        };
        tickets::create(tx, &new, &Party::Me, at).unwrap().ticket.id
    }

    fn set_status(tx: &Transaction<'_>, id: i64, status: TicketStatus, at: i64) {
        let patch = TicketPatch {
            status: Some(status),
            blocked_reason: (status == TicketStatus::Blocked).then_some("needs a key"),
            ..TicketPatch::default()
        };
        drop(tickets::update(tx, id, &patch, &Party::Me, at).unwrap());
    }

    fn event(title: &str, starts_at: i64) -> NewAgenda<'_> {
        NewAgenda {
            title,
            kind: AgendaKind::Event,
            starts_at,
            ends_at: None,
            all_day: false,
            reminders: &[],
            ticket_id: None,
            note: "",
            created_by: &Party::Me,
            source: "krill",
        }
    }

    fn ids(tickets: &[Ticket]) -> Vec<i64> {
        tickets.iter().map(|ticket| ticket.id).collect()
    }

    /// Runs `web/build` and `sec/look-around` to the end and leaves `web/lint` running.
    fn run_jobs(tx: &Transaction<'_>) -> Result<(), StoreError> {
        let utc = TimeZone::UTC;
        for (bot, name) in [("web", "build"), ("sec", LOOK_AROUND), ("web", "lint")] {
            let new = NewJob {
                bot,
                name,
                schedule: "every 60m",
                prompt: "p",
                cwd: None,
                catch_up: true,
                notify: Notify::Never,
                created_by: &Party::Me,
            };
            drop(core_jobs::create(tx, &new, NOON - 3 * HOUR, &utc)?);
        }
        let claims = core_jobs::claim_due(tx, NOON - 2 * HOUR + 1, &utc)?;
        assert_eq!(claims.len(), 3);
        let ended = NOON - 10 * MIN;
        for claim in claims.iter().filter(|claim| claim.job.name != "lint") {
            let _finish =
                core_jobs::finish_run(tx, claim.run_id, RunStatus::Ok, Some("green"), ended)?;
        }
        Ok(())
    }

    #[test]
    fn gather_classifies_tickets() {
        let (_dir, mut store) = setup();
        let tz = seoul();
        let since = NOON - HOUR;
        let web = Party::Bot("web".into());
        let material = store
            .write(|tx| {
                let unassigned = ticket(tx, "unassigned", None, NOON - 3 * HOUR);
                let stale = ticket(tx, "stale", Some(&web), NOON - 48 * HOUR);
                set_status(tx, stale, TicketStatus::InProgress, NOON - 30 * HOUR);
                let fresh = ticket(tx, "fresh", Some(&web), NOON - 2 * HOUR);
                set_status(tx, fresh, TicketStatus::InProgress, NOON - 2 * HOUR);
                let blocked = ticket(tx, "blocked", Some(&web), NOON - 5 * HOUR);
                set_status(tx, blocked, TicketStatus::Blocked, NOON - 30 * MIN);
                let closed = ticket(tx, "closed", Some(&web), NOON - 5 * HOUR);
                set_status(tx, closed, TicketStatus::Done, NOON - 10 * MIN);
                assert_eq!((unassigned, stale, fresh, blocked, closed), (1, 2, 3, 4, 5));
                // Today, tomorrow, and the day after tomorrow in Seoul.
                drop(agenda::add(tx, &event("standup", NOON + HOUR), NOON)?);
                drop(agenda::add(tx, &event("review", NOON + 24 * HOUR), NOON)?);
                drop(agenda::add(tx, &event("later", NOON + 48 * HOUR), NOON)?);
                run_jobs(tx)?;
                let scope = Scope {
                    secretary: "sec",
                    since,
                    now: NOON,
                    timezone: &tz,
                };
                gather(tx, &scope)
            })
            .unwrap();
        assert_eq!(ids(&material.unassigned), [1]);
        assert_eq!(ids(&material.stale), [2]);
        assert_eq!(ids(&material.blocked), [4]);
        assert_eq!(ids(&material.changed), [4, 5]);
        let titles: Vec<&str> = material
            .agenda
            .iter()
            .map(|item| item.title.as_str())
            .collect();
        assert_eq!(titles, ["standup", "review"]);
        let results: Vec<&str> = material
            .job_results
            .iter()
            .map(|result| result.name.as_str())
            .collect();
        assert_eq!(results, ["build"]);
        let bots: Vec<(&str, HomeState, Vec<String>)> = material
            .bots
            .iter()
            .map(|bot| (bot.name.as_str(), bot.home, bot.running_jobs.clone()))
            .collect();
        assert_eq!(
            bots,
            [
                ("sec", HomeState::Off, vec![]),
                ("web", HomeState::Off, vec!["lint".to_owned()]),
            ]
        );
    }

    fn sample() -> Material {
        let mut material = Material::empty(seoul(), NOON - HOUR, NOON);
        material.blocked.push(Ticket {
            id: 7,
            title: "Ship the release".into(),
            body: String::new(),
            status: TicketStatus::Blocked,
            assignee: Some(Party::Bot("web".into())),
            created_by: Party::Me,
            due_at: None,
            priority: tickets::Priority::Normal,
            blocked_reason: Some("needs a key".into()),
            watchers: Vec::new(),
            created_at: NOON - 5 * HOUR,
            updated_at: NOON - 30 * MIN,
            closed_at: None,
            evidence: None,
        });
        material
    }

    #[test]
    fn render_has_fixed_sections() {
        let text = render(&sample());
        let headings = [
            "## Unassigned tickets",
            "## Stalled tickets",
            "## Blocked tickets",
            "## Agenda",
            "## Bots",
            "## Job results",
            "## Changed tickets",
        ];
        let mut last = 0;
        for heading in headings {
            let at = text
                .find(heading)
                .unwrap_or_else(|| panic!("{heading}\n{text}"));
            assert!(at >= last, "{heading} out of order\n{text}");
            last = at;
        }
        assert!(text.contains("#7"), "{text}");
        assert!(text.contains("Ship the release"), "{text}");
        assert!(text.contains("needs a key"), "{text}");
        assert!(text.contains("2026-12-10 11:00"), "{text}");
        assert!(text.contains("- none"), "{text}");
    }

    fn check(digest: [u8; 32], last: Option<[u8; 32]>, next_agenda_at: Option<i64>) -> Check {
        Check {
            digest,
            last_digest: last,
            next_agenda_at,
            new_results: false,
            now: NOON,
        }
    }

    fn never() -> QuietHours {
        QuietHours::parse("00:00-00:00").unwrap()
    }

    #[test]
    fn same_digest_without_agenda_skips() {
        let tz = seoul();
        let first = sample();
        let mut later = sample();
        // Changed tickets and the clock are left out of the digest.
        later.changed.push(later.blocked[0].clone());
        later.now += HOUR;
        later.since += HOUR;
        let same = digest(&first);
        assert_eq!(digest(&later), same);
        let mut moved = sample();
        moved.blocked.clear();
        assert_ne!(digest(&moved), same);

        let skip = |check: &Check| should_skip(LookKind::LookAround, check, never(), &tz);
        assert!(skip(&check(same, Some(same), None)).is_some());
        assert!(skip(&check(same, Some(digest(&moved)), None)).is_none());
        assert!(skip(&check(same, None, None)).is_none());
        let mut results = check(same, Some(same), None);
        results.new_results = true;
        assert!(skip(&results).is_none());
    }

    #[test]
    fn upcoming_agenda_prevents_skip() {
        let tz = seoul();
        let same = digest(&sample());
        let skip = |at| {
            should_skip(
                LookKind::LookAround,
                &check(same, Some(same), Some(at)),
                never(),
                &tz,
            )
        };
        assert!(skip(NOON + HOUR).is_none());
        assert!(skip(NOON + 2 * HOUR - 1).is_none());
        assert!(skip(NOON + 3 * HOUR).is_some());
    }

    #[test]
    fn quiet_hours_skip_look_around_not_briefing() {
        let tz = seoul();
        let lunch = QuietHours::parse("11:30-13:00").unwrap();
        let same = digest(&sample());
        let changed = check(same, None, Some(NOON + HOUR));
        assert!(should_skip(LookKind::LookAround, &changed, lunch, &tz).is_some());
        assert!(should_skip(LookKind::LookAround, &changed, never(), &tz).is_none());
        let unchanged = check(same, Some(same), None);
        assert!(should_skip(LookKind::Briefing, &unchanged, lunch, &tz).is_none());
        assert!(should_skip(LookKind::Briefing, &unchanged, never(), &tz).is_none());
    }

    #[test]
    fn default_jobs_are_look_around_briefing_and_curate() {
        let [look, brief, curate] = default_jobs("sec");
        assert_eq!(curate.name, crate::wiki::curate::CURATE_JOB);
        assert_eq!(
            (look.bot, look.name, look.schedule),
            ("sec", LOOK_AROUND, "every 60m")
        );
        assert_eq!(look.notify, Notify::OnFailure);
        assert_eq!((brief.name, brief.schedule), (BRIEFING, "30 8 * * *"));
        assert_eq!(brief.notify, Notify::Never);
        assert!(look.prompt.contains("look-around.md"));
        assert!(brief.prompt.contains("krill notify"));
    }

    #[test]
    fn digest_file_round_trips() {
        let dir = std::env::temp_dir().join(format!(
            "krill-look-digest-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(read_digest(&dir), None);
        let value = digest(&sample());
        save_digest(&dir, &value);
        assert_eq!(read_digest(&dir), Some(value));
        fs::write(dir.join(DIGEST_FILE), "zz").unwrap();
        assert_eq!(read_digest(&dir), None);
        drop(fs::remove_dir_all(&dir));
    }
}
