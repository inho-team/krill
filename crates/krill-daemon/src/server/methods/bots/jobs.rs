//! Scheduled job RPC handlers.
//!
//! The person and the secretary may change any bot's jobs; any other bot only its own. A job
//! session may not create jobs, so a job cannot schedule more of itself.

use krill_core::bots::Party;
use krill_core::bots::jobs::{self, JOB_FORBIDDEN, JOB_NOT_FOUND, Job, NewJob, Notify};
use krill_core::bots::registry::{self, Bot, BotRole};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::bots::{
    self as wire, Empty, JobListResult, JobPauseAllResult, JobResult, JobRunResult, JobRunsResult,
};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::live;
use crate::bots::convert::{core_notify, wire_job, wire_job_run};
use crate::server::Server;
use crate::server::methods::orch::{Receipt, now, read, reject};
use crate::server::methods::{params, rpc_error};

/// Runs listed by `bots.job_runs` when the request gives no limit.
const DEFAULT_RUNS: u32 = 20;

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        wire::JOB_CREATE => create(server, &params(args)?),
        wire::JOB_LIST => list(server, &params(args)?),
        wire::JOB_SHOW => show(server, &params(args)?),
        wire::JOB_PAUSE => set_enabled(server, &params(args)?, false),
        wire::JOB_RESUME => set_enabled(server, &params(args)?, true),
        wire::JOB_RUN => run_now(server, &params(args)?),
        wire::JOB_RM => remove(server, &params(args)?),
        wire::JOB_RUNS => runs(server, &params(args)?),
        wire::JOB_PAUSE_ALL => pause_all(server, &params(args)?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

/// The party behind a caller terminal, as far as jobs are concerned.
struct Caller {
    /// The bot whose Home Chat or job session calls; `None` for the person.
    bot: Option<Bot>,
    /// Whether the caller is a running job session.
    in_job: bool,
}

impl Caller {
    fn party(&self) -> Party {
        self.bot
            .as_ref()
            .map_or(Party::Me, |bot| Party::Bot(bot.name.clone()))
    }

    fn is_member(&self) -> bool {
        self.bot
            .as_ref()
            .is_some_and(|bot| bot.role == BotRole::Member)
    }

    fn may_manage(&self, owner: &str) -> Result<(), StoreError> {
        match &self.bot {
            Some(bot) if bot.role == BotRole::Member && bot.name != owner => Err(reject(
                JOB_FORBIDDEN,
                format!("bot {} may only change its own jobs", bot.name),
            )),
            _ => Ok(()),
        }
    }
}

/// Resolves a caller terminal the way ticket actors are resolved.
///
/// Terminal `0` and terminals that are neither a Home Chat nor a job session stand for the
/// person.
fn caller(tx: &Transaction<'_>, terminal: u32) -> Result<Caller, StoreError> {
    let person = Caller {
        bot: None,
        in_job: false,
    };
    if terminal == 0 {
        return Ok(person);
    }
    let terminal = i64::from(terminal);
    if let Some(bot) = registry::by_home_terminal(tx, terminal)? {
        return Ok(Caller {
            bot: Some(bot),
            in_job: false,
        });
    }
    for (_run, job, run_terminal) in jobs::running(tx)? {
        if run_terminal == Some(terminal)
            && let Some(job) = jobs::get(tx, job)?
        {
            return Ok(Caller {
                bot: registry::get(tx, &job.bot)?,
                in_job: true,
            });
        }
    }
    Ok(person)
}

fn missing(id: i64) -> StoreError {
    reject(JOB_NOT_FOUND, format!("job {id} was not found"))
}

/// Loads a job the caller may change.
fn owned(tx: &Transaction<'_>, terminal: u32, id: i64) -> Result<Job, StoreError> {
    let job = jobs::get(tx, id)?.ok_or_else(|| missing(id))?;
    caller(tx, terminal)?.may_manage(&job.bot)?;
    Ok(job)
}

fn result(job: Job, next: &str) -> Result<Value, StoreError> {
    serde_json::to_value(JobResult {
        job: wire_job(job),
        next: Some(next.into()),
    })
    .map_err(StoreError::from)
}

fn create(server: &Server, request: &wire::JobCreate) -> Result<Value, RpcError> {
    let timezone = server.jobs.config().timezone;
    let outcome =
        Receipt::for_user(wire::JOB_CREATE, &request.key, request)?.mutate(server, |tx| {
            let caller = caller(tx, request.key.caller.terminal)?;
            if caller.in_job {
                return Err(reject(
                    JOB_FORBIDDEN,
                    "a scheduled job session cannot create jobs",
                ));
            }
            let bot = match (&request.bot, &caller.bot) {
                (Some(name), _) => name.clone(),
                (None, Some(bot)) => bot.name.clone(),
                (None, None) => {
                    return Err(reject(
                        errors::INVALID_PARAMS,
                        "name the bot that runs the job",
                    ));
                }
            };
            let _live = live(tx, &bot)?;
            caller.may_manage(&bot)?;
            let job = jobs::create(
                tx,
                &NewJob {
                    bot: &bot,
                    name: &request.name,
                    schedule: &request.schedule,
                    prompt: &request.prompt,
                    cwd: request.cwd.as_deref(),
                    catch_up: request.catch_up,
                    notify: request.notify.map_or(Notify::OnFailure, core_notify),
                    created_by: &caller.party(),
                },
                now(),
                &timezone,
            )?;
            result(job, "Run it now with krill job run ID.")
        });
    server.clock.rearm();
    outcome
}

fn list(server: &Server, request: &wire::JobList) -> Result<Value, RpcError> {
    read(server, |tx| {
        let found = jobs::list(tx, request.bot.as_deref())?;
        serde_json::to_value(JobListResult {
            jobs: found.into_iter().map(wire_job).collect(),
            next: Some("Show one with krill job show ID.".into()),
        })
        .map_err(StoreError::from)
    })
}

fn show(server: &Server, request: &wire::JobId) -> Result<Value, RpcError> {
    read(server, |tx| {
        let job = jobs::get(tx, request.id)?.ok_or_else(|| missing(request.id))?;
        result(job, "See its runs with krill job runs ID.")
    })
}

fn set_enabled(server: &Server, request: &wire::JobId, enabled: bool) -> Result<Value, RpcError> {
    let (method, next) = if enabled {
        (wire::JOB_RESUME, "Pause it with krill job pause ID.")
    } else {
        (wire::JOB_PAUSE, "Resume it with krill job resume ID.")
    };
    let timezone = server.jobs.config().timezone;
    let outcome = Receipt::for_user(method, &request.key, request)?.mutate(server, |tx| {
        let job = owned(tx, request.key.caller.terminal, request.id)?;
        result(
            jobs::set_enabled(tx, job.id, enabled, now(), &timezone)?,
            next,
        )
    });
    server.clock.rearm();
    outcome
}

fn run_now(server: &Server, request: &wire::JobId) -> Result<Value, RpcError> {
    let mut started = None;
    let outcome = Receipt::for_user(wire::JOB_RUN, &request.key, request)?.mutate(server, |tx| {
        let job = owned(tx, request.key.caller.terminal, request.id)?;
        let claim = jobs::start_now(tx, job.id, now())?;
        let value = serde_json::to_value(JobRunResult {
            run_id: claim.run_id,
            next: Some("Follow it with krill job runs ID.".into()),
        })
        .map_err(StoreError::from)?;
        started = Some(claim);
        Ok(value)
    });
    // A replayed request started nothing, so there is nothing to launch.
    if outcome.is_ok()
        && let Some(claim) = started
    {
        server.jobs.start(server, vec![claim]);
    }
    outcome
}

fn remove(server: &Server, request: &wire::JobId) -> Result<Value, RpcError> {
    let mut removed = None;
    let outcome = Receipt::for_user(wire::JOB_RM, &request.key, request)?.mutate(server, |tx| {
        let job = owned(tx, request.key.caller.terminal, request.id)?;
        jobs::remove(tx, job.id)?;
        removed = Some(job.id);
        serde_json::to_value(Empty {
            next: Some("List the rest with krill job list.".into()),
        })
        .map_err(StoreError::from)
    });
    if outcome.is_ok()
        && let Some(id) = removed
    {
        server.jobs.cancel_job(server, id);
    }
    server.clock.rearm();
    outcome
}

fn runs(server: &Server, request: &wire::JobRuns) -> Result<Value, RpcError> {
    read(server, |tx| {
        let found = jobs::runs(tx, request.id, request.limit.unwrap_or(DEFAULT_RUNS))?;
        serde_json::to_value(JobRunsResult {
            runs: found.into_iter().map(wire_job_run).collect(),
            next: Some("Start one now with krill job run ID.".into()),
        })
        .map_err(StoreError::from)
    })
}

fn pause_all(server: &Server, request: &wire::JobPauseAll) -> Result<Value, RpcError> {
    let outcome =
        Receipt::for_user(wire::JOB_PAUSE_ALL, &request.key, request)?.mutate(server, |tx| {
            if caller(tx, request.key.caller.terminal)?.is_member() {
                return Err(reject(
                    JOB_FORBIDDEN,
                    "only the person or the secretary may pause every job",
                ));
            }
            let paused = jobs::pause_all(tx)?;
            serde_json::to_value(JobPauseAllResult {
                paused: u32::try_from(paused).unwrap_or(u32::MAX),
                next: Some("Resume one with krill job resume ID.".into()),
            })
            .map_err(StoreError::from)
        });
    server.clock.rearm();
    outcome
}
