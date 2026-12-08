use std::fs;
use std::io::{self, Read};
use std::path::{self, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use clap::{Args, Subcommand};
use krill_client::Client;
use krill_protocol::api::{Empty, TermId};
use krill_protocol::browser::{
    BROWSER_CLOSE, BROWSER_EXEC, BrowserCloseParams, BrowserExecParams, BrowserExecResult,
    TIMEOUT_MS,
};
use krill_protocol::errors;

use super::{Error, options, terminal};
use crate::output;

const SCREENSHOT_MAX_AGE: Duration = Duration::from_hours(24);
const RPC_MARGIN_MS: u64 = 15_000;

#[derive(Args)]
pub(super) struct Browser {
    #[arg(long, global = true, value_name = "ID")]
    terminal: Option<TermId>,
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    Tab {
        #[command(subcommand)]
        action: Tab,
    },
    Goto {
        url: String,
    },
    Back,
    Reload,
    Snapshot {
        #[arg(short = 'i', long)]
        interactive: bool,
        #[arg(long)]
        selector: Option<String>,
        #[arg(long)]
        depth: Option<u32>,
    },
    Screenshot {
        #[arg(long)]
        full: bool,
        #[arg(long)]
        annotate: bool,
    },
    Click {
        selector: String,
    },
    Fill {
        selector: String,
        #[arg(allow_hyphen_values = true, required_unless_present = "value_stdin")]
        value: Option<String>,
        #[arg(long, conflicts_with = "value")]
        value_stdin: bool,
    },
    Type {
        selector: String,
        text: String,
    },
    Press {
        key: String,
    },
    Select {
        selector: String,
        #[arg(required = true)]
        values: Vec<String>,
    },
    Check {
        selector: String,
    },
    Hover {
        selector: String,
    },
    Scroll {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    Wait {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true, required = true)]
        args: Vec<String>,
    },
    Eval {
        expression: String,
    },
    Dialog {
        #[command(subcommand)]
        action: Dialog,
    },
    Upload {
        selector: String,
        #[arg(required = true)]
        files: Vec<PathBuf>,
    },
    #[command(
        after_help = "Krill 옵션은 exec 앞에 지정하세요. 예: krill --json browser exec get text @e1"
    )]
    Exec {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true, required = true)]
        tokens: Vec<String>,
    },
    Close,
}

#[derive(Subcommand)]
enum Tab {
    List,
    New { url: Option<String> },
    Close { tab: Option<String> },
    Switch { tab: String },
}

#[derive(Subcommand)]
enum Dialog {
    Accept { text: Option<String> },
    Dismiss,
}

pub(super) fn execute(args: Browser, json: bool) -> Result<(), Error> {
    let terminal = terminal::resolve(args.terminal)?;
    let options = options()?;
    let client = Client::connect(&options)?;
    let deadline = Duration::from_millis(TIMEOUT_MS + RPC_MARGIN_MS);
    if matches!(args.action, Action::Close) {
        let result: Empty =
            client.call_with_timeout(BROWSER_CLOSE, &BrowserCloseParams { terminal }, deadline)?;
        return output::ok(&result, json);
    }
    let home = options.paths.root.join("../..");
    let (tokens, screenshot) = match args.action {
        Action::Screenshot { full, annotate } => {
            let path = screenshot_path(&home)?;
            let mut tokens = vec!["screenshot".into(), path_text(&path)?];
            add_flag(&mut tokens, "--full", full);
            add_flag(&mut tokens, "--annotate", annotate);
            (tokens, Some(path))
        }
        action => (action.tokens()?, None),
    };
    let params = BrowserExecParams {
        terminal,
        commands: vec![tokens],
        timeout_ms: None,
    };
    let result: BrowserExecResult = client.call_with_timeout(BROWSER_EXEC, &params, deadline)?;
    if json {
        output::ok(&result, true)
    } else if let Some(path) = screenshot {
        output::line(format_args!("{}", path.display()))
    } else {
        for value in result.results {
            if let Some(snapshot) = value.get("snapshot").and_then(serde_json::Value::as_str) {
                output::line(format_args!("{snapshot}"))?;
            } else {
                output::line(format_args!("{value}"))?;
            }
        }
        Ok(())
    }
}

impl Action {
    fn tokens(self) -> Result<Vec<String>, Error> {
        Ok(match self {
            Self::Tab { action } => action.tokens(),
            Self::Goto { url } => command("goto", [url]),
            Self::Back => command("back", []),
            Self::Reload => command("reload", []),
            Self::Snapshot {
                interactive,
                selector,
                depth,
            } => snapshot(interactive, selector, depth),
            Self::Click { selector } => command("click", [selector]),
            Self::Fill {
                selector,
                value,
                value_stdin,
            } => {
                let value = if value_stdin {
                    read_value()?
                } else {
                    value.unwrap_or_default()
                };
                command("fill", [selector, "--".into(), value])
            }
            Self::Type { selector, text } => command("type", [selector, "--".into(), text]),
            Self::Press { key } => command("press", [key]),
            Self::Select { selector, values } => {
                command("select", std::iter::once(selector).chain(values))
            }
            Self::Check { selector } => command("check", [selector]),
            Self::Hover { selector } => command("hover", [selector]),
            Self::Scroll { args } => command("scroll", args),
            Self::Wait { args } => command("wait", args),
            Self::Eval { expression } => command("eval", [expression]),
            Self::Dialog {
                action: Dialog::Accept { text },
            } => command("dialog", std::iter::once("accept".into()).chain(text)),
            Self::Dialog {
                action: Dialog::Dismiss,
            } => command("dialog", ["dismiss".into()]),
            Self::Upload { selector, files } => {
                let mut tokens = command("upload", [selector]);
                for file in files {
                    tokens.push(path_text(&path::absolute(file)?)?);
                }
                tokens
            }
            Self::Exec { tokens } => command("exec", tokens),
            Self::Screenshot { .. } | Self::Close => {
                return Err(Error::failure("브라우저 명령을 처리할 수 없습니다"));
            }
        })
    }
}

impl Tab {
    fn tokens(self) -> Vec<String> {
        let (operation, target) = match self {
            Self::List => ("list", None),
            Self::New { url } => ("new", url),
            Self::Close { tab } => ("close", tab),
            Self::Switch { tab } => ("switch", Some(tab)),
        };
        command("tab", std::iter::once(operation.into()).chain(target))
    }
}

fn command(name: &str, args: impl IntoIterator<Item = String>) -> Vec<String> {
    std::iter::once(name.into()).chain(args).collect()
}

fn snapshot(interactive: bool, selector: Option<String>, depth: Option<u32>) -> Vec<String> {
    let mut tokens = command("snapshot", []);
    add_flag(&mut tokens, "-i", interactive);
    if let Some(selector) = selector {
        tokens.extend(["--selector".into(), selector]);
    }
    if let Some(depth) = depth {
        tokens.extend(["--depth".into(), depth.to_string()]);
    }
    tokens
}

fn add_flag(tokens: &mut Vec<String>, flag: &str, enabled: bool) {
    if enabled {
        tokens.push(flag.into());
    }
}

fn read_value() -> Result<String, Error> {
    let mut value = String::new();
    let _bytes = io::stdin()
        .take(krill_protocol::wire::MAX_PAYLOAD as u64 + 1)
        .read_to_string(&mut value)?;
    if value.len() > krill_protocol::wire::MAX_PAYLOAD {
        return Err(Error::failure("표준 입력이 너무 큽니다"));
    }
    if value.ends_with('\n') {
        let _newline = value.pop();
        if value.ends_with('\r') {
            let _newline = value.pop();
        }
    }
    Ok(value)
}

fn path_text(path: &Path) -> Result<String, Error> {
    path.to_str().map(str::to_owned).ok_or_else(|| Error {
        kind: errors::INVALID_PARAMS.into(),
        ..Error::failure("경로를 UTF-8로 변환할 수 없습니다")
    })
}

fn screenshot_path(home: &Path) -> Result<PathBuf, Error> {
    let directory = home.join("tmp/screenshots");
    fs::create_dir_all(&directory)?;
    let directory = directory.canonicalize()?;
    let now = SystemTime::now();
    for entry in fs::read_dir(&directory)?.flatten() {
        let expired = entry.file_type().is_ok_and(|kind| kind.is_file())
            && entry
                .metadata()
                .and_then(|metadata| metadata.modified())
                .is_ok_and(|modified| {
                    now.duration_since(modified)
                        .is_ok_and(|age| age > SCREENSHOT_MAX_AGE)
                });
        if expired {
            drop(fs::remove_file(entry.path()));
        }
    }
    let timestamp = now
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    Ok(directory.join(format!("browser-{}-{timestamp}.png", std::process::id())))
}
