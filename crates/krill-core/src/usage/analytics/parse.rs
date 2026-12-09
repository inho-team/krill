//! Turning session log lines into aggregate increments.

use std::collections::BTreeMap;

use krill_protocol::usage::UsageProvider;
use serde_json::Value;

const HOUR_MS: i64 = 3_600_000;

/// Per-file context carried between lines and between index passes.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(super) struct Context {
    pub(super) project: String,
    pub(super) session: String,
    pub(super) last_message: String,
    /// Model named by the session settings, for logs whose token records omit it.
    pub(super) model: String,
}

/// A tool call whose result has not been seen yet.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Pending {
    pub(super) tool: String,
    pub(super) at_ms: i64,
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(super) struct TokenKey {
    pub(super) hour: i64,
    pub(super) project: String,
    pub(super) model: String,
    pub(super) session: String,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(super) struct TokenSum {
    pub(super) input: u64,
    pub(super) cache_write: u64,
    pub(super) cache_read: u64,
    pub(super) output: u64,
    pub(super) reasoning: u64,
    pub(super) responses: u64,
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(super) struct ToolKey {
    pub(super) hour: i64,
    pub(super) project: String,
    pub(super) tool: String,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub(super) struct CallSum {
    pub(super) calls: u64,
    pub(super) failures: u64,
    pub(super) total_ms: u64,
    pub(super) max_ms: u64,
}

impl CallSum {
    fn add(&mut self, failed: bool, ms: u64) {
        self.calls += 1;
        self.failures += u64::from(failed);
        self.total_ms = self.total_ms.saturating_add(ms);
        self.max_ms = self.max_ms.max(ms);
    }
}

#[derive(Clone, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(super) struct HookKey {
    pub(super) hour: i64,
    pub(super) project: String,
    pub(super) hook: String,
    pub(super) event: String,
}

/// Increments collected from one file before they are written together.
#[derive(Debug, Default)]
pub(super) struct Totals {
    pub(super) tokens: BTreeMap<TokenKey, TokenSum>,
    pub(super) tools: BTreeMap<ToolKey, CallSum>,
    pub(super) hooks: BTreeMap<HookKey, CallSum>,
}

/// Parser state for one file.
pub(super) struct FileScan<'a> {
    pub(super) agent: UsageProvider,
    pub(super) context: &'a mut Context,
    pub(super) pending: &'a mut BTreeMap<String, Pending>,
    pub(super) totals: &'a mut Totals,
}

/// Substrings a line must contain to be worth parsing.
const CLAUDE_MARKERS: [&str; 4] = [
    "\"usage\"",
    "\"tool_use\"",
    "\"tool_result\"",
    "\"hookName\"",
];
const CODEX_MARKERS: [&str; 6] = [
    "\"token_usage_record\"",
    "\"thread_settings_applied\"",
    "\"turn_context\"",
    "\"session_meta\"",
    "call\"",
    "call_output\"",
];

impl FileScan<'_> {
    pub(super) fn line(&mut self, line: &str) {
        let markers: &[&str] = match self.agent {
            UsageProvider::Claude => &CLAUDE_MARKERS,
            UsageProvider::Codex => &CODEX_MARKERS,
        };
        if !markers.iter().any(|marker| line.contains(marker)) {
            return;
        }
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return;
        };
        let Some(at_ms) = value
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(timestamp_ms)
        else {
            return;
        };
        match self.agent {
            UsageProvider::Claude => self.claude(&value, at_ms),
            UsageProvider::Codex => self.codex(&value, at_ms),
        }
    }

    fn claude(&mut self, value: &Value, at_ms: i64) {
        if let Some(cwd) = value.get("cwd").and_then(Value::as_str) {
            cwd.clone_into(&mut self.context.project);
        }
        if let Some(session) = value.get("sessionId").and_then(Value::as_str) {
            session.clone_into(&mut self.context.session);
        }
        if let Some(hook) = value
            .get("attachment")
            .filter(|a| a.get("hookName").is_some())
        {
            self.claude_hook(hook, at_ms);
            return;
        }
        let Some(message) = value.get("message") else {
            return;
        };
        match value.get("type").and_then(Value::as_str) {
            Some("assistant") => self.claude_response(message, at_ms),
            Some("user") => self.claude_results(message, at_ms),
            _ => {}
        }
    }

    fn claude_response(&mut self, message: &Value, at_ms: i64) {
        for block in content(message) {
            if block.get("type").and_then(Value::as_str) == Some("tool_use")
                && let (Some(id), Some(name)) = (text(block, "id"), text(block, "name"))
            {
                let _previous = self.pending.insert(
                    id.to_owned(),
                    Pending {
                        tool: name.to_owned(),
                        at_ms,
                    },
                );
            }
        }
        let id = text(message, "id").unwrap_or_default();
        let Some(usage) = message.get("usage") else {
            return;
        };
        // A streamed response repeats its id and usage on every content line.
        if !id.is_empty() && id == self.context.last_message {
            return;
        }
        id.clone_into(&mut self.context.last_message);
        let model = text(message, "model").unwrap_or("unknown");
        if model == "<synthetic>" {
            return;
        }
        let sum = self.token_sum(at_ms, model);
        sum.input += number(usage, "input_tokens");
        sum.cache_write += number(usage, "cache_creation_input_tokens");
        sum.cache_read += number(usage, "cache_read_input_tokens");
        sum.output += number(usage, "output_tokens");
        sum.responses += 1;
    }

    fn claude_results(&mut self, message: &Value, at_ms: i64) {
        for block in content(message) {
            if block.get("type").and_then(Value::as_str) == Some("tool_result")
                && let Some(id) = text(block, "tool_use_id")
            {
                let failed = block.get("is_error").and_then(Value::as_bool) == Some(true);
                self.finish_call(id, failed, at_ms);
            }
        }
    }

    fn claude_hook(&mut self, hook: &Value, at_ms: i64) {
        let kind = text(hook, "type").unwrap_or_default();
        let exit = hook.get("exitCode").and_then(Value::as_i64).unwrap_or(0);
        let failed = exit != 0 || kind.contains("error");
        let key = HookKey {
            hour: at_ms.div_euclid(HOUR_MS),
            project: self.context.project.clone(),
            hook: text(hook, "hookName").unwrap_or_default().to_owned(),
            event: text(hook, "hookEvent").unwrap_or_default().to_owned(),
        };
        self.totals
            .hooks
            .entry(key)
            .or_default()
            .add(failed, number(hook, "durationMs"));
    }

    fn codex(&mut self, value: &Value, at_ms: i64) {
        let Some(payload) = value.get("payload") else {
            return;
        };
        match value.get("type").and_then(Value::as_str) {
            Some("session_meta") => {
                if let Some(cwd) = text(payload, "cwd") {
                    cwd.clone_into(&mut self.context.project);
                }
                if let Some(id) = text(payload, "session_id").or_else(|| text(payload, "id")) {
                    id.clone_into(&mut self.context.session);
                }
            }
            Some("turn_context") => {
                if let Some(cwd) = text(payload, "cwd") {
                    cwd.clone_into(&mut self.context.project);
                }
                if let Some(model) = text(payload, "model") {
                    model.clone_into(&mut self.context.model);
                }
            }
            Some("event_msg") => {
                if let Some(model) = payload
                    .get("thread_settings")
                    .and_then(|settings| text(settings, "model"))
                {
                    model.clone_into(&mut self.context.model);
                }
            }
            Some("token_usage_record") => self.codex_tokens(payload, at_ms),
            Some("response_item") => self.codex_item(payload, at_ms),
            _ => {}
        }
    }

    fn codex_tokens(&mut self, payload: &Value, at_ms: i64) {
        let Some(usage) = payload.get("usage") else {
            return;
        };
        if let Some(session) = text(payload, "session_id") {
            session.clone_into(&mut self.context.session);
        }
        // Older Codex builds left the model out of token records.
        let fallback = (!self.context.model.is_empty()).then_some(self.context.model.as_str());
        let model = text(payload, "model")
            .or(fallback)
            .unwrap_or("unknown")
            .to_owned();
        let cached = number(usage, "cached_input_tokens");
        let sum = self.token_sum(at_ms, &model);
        sum.input += number(usage, "input_tokens").saturating_sub(cached);
        sum.cache_read += cached;
        sum.cache_write += number(usage, "cache_write_input_tokens");
        sum.output += number(usage, "output_tokens");
        sum.reasoning += number(usage, "reasoning_output_tokens");
        sum.responses += 1;
    }

    fn codex_item(&mut self, payload: &Value, at_ms: i64) {
        let kind = text(payload, "type").unwrap_or_default();
        let Some(call) = text(payload, "call_id") else {
            return;
        };
        if kind.ends_with("call_output") {
            self.finish_call(call, false, at_ms);
        } else if kind.ends_with("call")
            && let Some(name) = text(payload, "name")
        {
            let _previous = self.pending.insert(
                call.to_owned(),
                Pending {
                    tool: name.to_owned(),
                    at_ms,
                },
            );
        }
    }

    fn token_sum(&mut self, at_ms: i64, model: &str) -> &mut TokenSum {
        let key = TokenKey {
            hour: at_ms.div_euclid(HOUR_MS),
            project: self.context.project.clone(),
            model: model.to_owned(),
            session: self.context.session.clone(),
        };
        self.totals.tokens.entry(key).or_default()
    }

    fn finish_call(&mut self, id: &str, failed: bool, at_ms: i64) {
        let Some(started) = self.pending.remove(id) else {
            return;
        };
        let elapsed = u64::try_from(at_ms.saturating_sub(started.at_ms)).unwrap_or(0);
        let key = ToolKey {
            hour: started.at_ms.div_euclid(HOUR_MS),
            project: self.context.project.clone(),
            tool: started.tool,
        };
        self.totals
            .tools
            .entry(key)
            .or_default()
            .add(failed, elapsed);
    }
}

fn content(message: &Value) -> impl Iterator<Item = &Value> {
    message
        .get("content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

fn number(value: &Value, key: &str) -> u64 {
    value.get(key).and_then(Value::as_u64).unwrap_or(0)
}

/// Parses an RFC 3339 UTC timestamp such as `2026-12-09T13:18:52.678Z` to Unix milliseconds.
pub(super) fn timestamp_ms(text: &str) -> Option<i64> {
    let (date, time) = text.split_once('T')?;
    let days = days_from_date(date)?;
    let time = time.strip_suffix('Z')?;
    let (clock, fraction) = time.split_once('.').unwrap_or((time, "0"));
    let mut parts = clock.split(':').map(str::parse::<i64>);
    let (hour, minute, second) = (
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    let millis: i64 = fraction.get(..3.min(fraction.len()))?.parse().ok()?;
    let scale = match fraction.len() {
        1 => 100,
        2 => 10,
        _ => 1,
    };
    Some(((days * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + millis * scale)
}

/// Days since 1970-01-01 for a `YYYY-MM-DD` date, using Howard Hinnant's civil algorithm.
pub(super) fn days_from_date(date: &str) -> Option<i64> {
    let mut parts = date.split('-').map(str::parse::<i64>);
    let (year, month, day) = (
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || parts.next().is_some() {
        return None;
    }
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let month_index = if month > 2 { month - 3 } else { month + 9 };
    let day_of_year = (153 * month_index + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    Some(era * 146_097 + day_of_era - 719_468)
}
