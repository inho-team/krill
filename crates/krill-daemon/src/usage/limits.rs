//! One bounded observation per provider, with source-scoped fallback.

use std::fs::{self, File};
use std::io::{self, BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use krill_ai::usage::codex_limits;
use krill_protocol::usage::{
    LimitFailure, LimitSource, LimitSourceKind, ProviderLimits, ReportParams, UsageProvider,
};
use serde::Deserialize;

use crate::runtime::now_ms;

const MAX_CONFIG_BYTES: u64 = 8 * 1024 * 1024;
const MAX_RUNTIME_BYTES: usize = 4096;
const MAX_WINDOWS: usize = 16;
const MAX_LABEL_BYTES: usize = 128;

pub(super) struct LatestLimits {
    value: ProviderLimits,
    earliest_log_ms: Option<u64>,
}

impl LatestLimits {
    pub(super) fn new(provider: UsageProvider) -> Self {
        Self {
            value: empty(provider, None),
            earliest_log_ms: None,
        }
    }

    pub(super) fn claude(&mut self, config: &Path) -> ProviderLimits {
        let ready = self.claude_source(config);
        self.view(ready)
    }

    pub(super) fn report(&mut self, config: &Path, mut report: ReportParams) -> bool {
        let before = self.value.clone();
        if self.claude_source(config) {
            if report.unavailable {
                self.value.failure = Some(LimitFailure::ReportUnavailable);
            } else {
                report.windows.sort_by_key(|window| window.window_minutes);
                report.windows.truncate(MAX_WINDOWS);
                self.value.windows = report.windows.into_boxed_slice().into_vec();
                self.value.plan = report.plan.filter(|plan| plan.len() <= MAX_LABEL_BYTES);
                self.value.observed_ms = (!self.value.windows.is_empty()).then(now_ms);
                self.value.failure = self
                    .value
                    .observed_ms
                    .is_none()
                    .then_some(LimitFailure::NoReport);
            }
        }
        before.source != self.value.source
            || before.windows != self.value.windows
            || before.plan != self.value.plan
            || before.failure != self.value.failure
    }

    pub(super) fn codex(&mut self, config: &Path) -> ProviderLimits {
        let auth = config.join("auth.json");
        let source = resolve(config, LimitSourceKind::CodexLocalLog, &auth);
        if !self.sync_source(&source) {
            return self.view(false);
        }
        let read = codex_limits(&config.join("sessions"), self.earliest_log_ms);
        let after = resolve(config, LimitSourceKind::CodexLocalLog, &auth);
        if !self.sync_source(&after) {
            return self.view(false);
        }
        if !source.same_scope(&after) {
            self.value.failure = Some(LimitFailure::NoLogLimits);
            return self.view(true);
        }
        match read {
            Ok(Some(mut latest)) if latest.observed_ms >= self.value.observed_ms => {
                latest.plan = latest.plan.filter(|plan| plan.len() <= MAX_LABEL_BYTES);
                latest.source = self.value.source.take();
                self.value = latest;
            }
            Ok(_) => self.value.failure = Some(LimitFailure::NoLogLimits),
            Err(_) => self.value.failure = Some(LimitFailure::LogUnreadable),
        }
        self.view(true)
    }

    fn claude_source(&mut self, config: &Path) -> bool {
        let settings = std::env::home_dir()
            .filter(|home| home.join(".claude") == config)
            .map_or_else(
                || config.join(".claude.json"),
                |home| home.join(".claude.json"),
            );
        self.sync_source(&resolve(config, LimitSourceKind::ClaudeHook, &settings))
    }

    fn sync_source(&mut self, identity: &Identity) -> bool {
        let same_runtime = self
            .value
            .source
            .as_ref()
            .is_some_and(|source| source.runtime == identity.runtime);
        let Ok(account) = &identity.account else {
            if !same_runtime {
                self.earliest_log_ms = None;
                self.reset(identity, None);
            }
            return false;
        };
        let changed = !same_runtime
            || self
                .value
                .source
                .as_ref()
                .and_then(|source| source.account_id.as_ref())
                != account.id.as_ref();
        if changed {
            if self.value.provider == UsageProvider::Codex {
                self.earliest_log_ms = match (same_runtime, account.modified_ms) {
                    (true, modified) => Some(
                        modified
                            .unwrap_or_else(now_ms)
                            .max(self.value.observed_ms.map_or(0, |ms| ms.saturating_add(1))),
                    ),
                    (false, modified) => modified,
                };
            }
            self.reset(identity, account.id.clone());
        }
        true
    }

    fn reset(&mut self, identity: &Identity, account_id: Option<String>) {
        self.value = empty(
            self.value.provider,
            Some(LimitSource {
                kind: identity.kind,
                runtime: identity.runtime.clone(),
                account_id,
            }),
        );
    }

    fn view(&self, source_ready: bool) -> ProviderLimits {
        let mut result = self.value.clone();
        if let Some(observed) = result.observed_ms {
            let now = now_ms();
            result.windows.retain(|window| {
                let expires = window.resets_at.map_or_else(
                    || observed.saturating_add(u64::from(window.window_minutes) * 60_000),
                    |reset| reset.saturating_mul(1000),
                );
                now < expires
            });
            if result.windows.is_empty() && result.failure.is_none() {
                result.failure = Some(LimitFailure::Expired);
            }
        }
        if !source_ready {
            result.failure = Some(LimitFailure::SourceUnreadable);
        }
        result
    }
}

fn empty(provider: UsageProvider, source: Option<LimitSource>) -> ProviderLimits {
    ProviderLimits {
        provider,
        windows: Vec::new(),
        plan: None,
        observed_ms: None,
        source,
        failure: Some(match provider {
            UsageProvider::Claude => LimitFailure::NoReport,
            UsageProvider::Codex => LimitFailure::NoLogLimits,
        }),
    }
}

struct Identity {
    kind: LimitSourceKind,
    runtime: Option<String>,
    account: Result<Account, ()>,
}

impl Identity {
    fn same_scope(&self, other: &Self) -> bool {
        self.runtime == other.runtime
            && self.account.as_ref().map(|account| &account.id)
                == other.account.as_ref().map(|account| &account.id)
    }
}

#[derive(Default)]
struct Account {
    id: Option<String>,
    modified_ms: Option<u64>,
}

#[derive(Deserialize)]
struct AccountConfig {
    tokens: Option<CodexTokens>,
    #[serde(rename = "oauthAccount")]
    oauth_account: Option<ClaudeAccount>,
}

#[derive(Deserialize)]
struct CodexTokens {
    account_id: Option<String>,
}

#[derive(Deserialize)]
struct ClaudeAccount {
    #[serde(rename = "accountUuid")]
    account_id: Option<String>,
}

pub(super) fn report_runtime(runtime: Option<&str>) -> Option<PathBuf> {
    runtime
        .filter(|path| path.len() <= MAX_RUNTIME_BYTES)
        .map(Path::new)
        .filter(|path| path.is_absolute())
        .map(Path::to_path_buf)
}

fn resolve(config: &Path, kind: LimitSourceKind, auth: &Path) -> Identity {
    let runtime = fs::canonicalize(config)
        .ok()
        .or_else(|| {
            let parent = fs::canonicalize(config.parent()?).ok()?;
            Some(parent.join(config.file_name()?))
        })
        .unwrap_or_else(|| config.to_path_buf());
    Identity {
        kind,
        runtime: runtime
            .to_str()
            .filter(|path| !path.is_empty() && path.len() <= MAX_RUNTIME_BYTES)
            .map(str::to_owned),
        account: account(auth, kind).map_err(|_| ()),
    }
}

fn account(path: &Path, kind: LimitSourceKind) -> io::Result<Account> {
    let metadata = match fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Account::default()),
        Err(error) => return Err(error),
    };
    if !metadata.is_file() || metadata.len() > MAX_CONFIG_BYTES {
        return Err(io::Error::other("invalid account configuration file"));
    }
    let file = File::open(path)?;
    let metadata = file.metadata()?;
    let config: AccountConfig =
        serde_json::from_reader(BufReader::new(file.take(MAX_CONFIG_BYTES)))?;
    let id = match kind {
        LimitSourceKind::ClaudeHook => config.oauth_account.and_then(|account| account.account_id),
        LimitSourceKind::CodexLocalLog => config.tokens.and_then(|tokens| tokens.account_id),
    }
    .filter(|id| {
        !id.is_empty()
            && id.len() <= MAX_LABEL_BYTES
            && id
                .bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || b"-_".contains(&ch))
    });
    let modified_ms = id.as_ref().and_then(|_| {
        metadata
            .modified()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()
            .and_then(|age| u64::try_from(age.as_millis()).ok())
    });
    Ok(Account { id, modified_ms })
}
