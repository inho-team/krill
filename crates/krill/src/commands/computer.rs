//! Computer-use command arguments and RPC dispatch.

use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};

use clap::{Args, Subcommand, ValueEnum};
use krill_client::{Client, ClientError};
use krill_protocol::computer::{COMPUTER_CALL, ComputerCall};
use krill_protocol::errors;
use serde_json::{Map, Value, json};

use super::{Error, options};
use crate::output;

mod screenshots;
mod view;

const RPC_TIMEOUT: Duration = Duration::from_secs(30);
const POLL_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Subcommand)]
pub(super) enum Action {
    Capabilities,
    ListApps,
    ListWindows(Target),
    GetAppState {
        #[command(flatten)]
        target: Target,
        #[arg(long)]
        query: Option<String>,
        #[arg(long)]
        element_index: Option<u32>,
        #[arg(long, value_parser = clap::value_parser!(u32).range(1..))]
        max_elements: Option<u32>,
    },
    Click {
        #[command(flatten)]
        target: Target,
        #[command(flatten)]
        location: Location,
    },
    SetValue {
        #[command(flatten)]
        target: Target,
        #[arg(long)]
        element_index: u32,
        #[arg(allow_hyphen_values = true)]
        value: String,
    },
    TypeText {
        #[command(flatten)]
        target: Target,
        #[arg(long)]
        element_index: Option<u32>,
        #[arg(allow_hyphen_values = true)]
        text: String,
    },
    PressKey(KeyAction),
    Hotkey(KeyAction),
    Scroll {
        #[command(flatten)]
        target: Target,
        #[command(flatten)]
        location: Location,
        #[arg(value_enum)]
        direction: Direction,
        #[arg(long, default_value_t = 1)]
        pages: u16,
    },
    Wait {
        #[command(flatten)]
        target: Target,
        #[arg(long)]
        query: String,
        #[arg(long, default_value_t = 10, value_parser = clap::value_parser!(u64).range(1..=3600))]
        timeout: u64,
    },
    Permissions,
}

#[derive(Args)]
pub(super) struct Target {
    #[arg(long, value_parser = app_selector, help = "앱 이름, 번들 ID 또는 pid:N을 지정합니다.")]
    app: String,
    #[arg(long, value_parser = clap::value_parser!(u32).range(1..))]
    window_id: Option<u32>,
    #[arg(long)]
    no_screenshot: bool,
}

#[derive(Args)]
pub(super) struct Location {
    #[arg(long, conflicts_with_all = ["x", "y"], required_unless_present = "x")]
    element_index: Option<u32>,
    #[arg(long, requires = "y")]
    x: Option<f64>,
    #[arg(long, requires = "x")]
    y: Option<f64>,
}

#[derive(Args)]
pub(super) struct KeyAction {
    #[command(flatten)]
    target: Target,
    key: String,
}

#[derive(Clone, ValueEnum)]
pub(super) enum Direction {
    Up,
    Down,
    Left,
    Right,
}

impl Direction {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Up => "up",
            Self::Down => "down",
            Self::Left => "left",
            Self::Right => "right",
        }
    }
}

impl Target {
    fn call(self, method: &str, extras: Value) -> ComputerCall {
        let mut params = object(extras);
        drop(params.insert("app".into(), json!(self.app)));
        if let Some(id) = self.window_id {
            drop(params.insert("windowId".into(), json!(id)));
        }
        drop(params.insert("noScreenshot".into(), json!(self.no_screenshot)));
        // JPEG keeps window captures within the daemon's framed reply budget.
        drop(params.insert("screenshotFormat".into(), json!("jpeg")));
        drop(params.insert("screenshotMaxEdge".into(), json!(800)));
        ComputerCall {
            method: method.into(),
            params,
        }
    }
}

impl Location {
    fn params(&self) -> Result<Map<String, Value>, Error> {
        match (self.element_index, self.x, self.y) {
            (Some(index), None, None) => Ok(object(json!({"elementIndex": index}))),
            (None, Some(x), Some(y)) if x.is_finite() && y.is_finite() => {
                Ok(object(json!({"x": x, "y": y})))
            }
            _ => Err(Error::usage(
                "--element-index 또는 유한한 --x, --y 좌표를 지정하세요.",
            )),
        }
    }
}

fn app_selector(value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() {
        return Err("앱 이름, 번들 ID 또는 pid:N을 지정하세요.".into());
    }
    if let Some(pid) = value.strip_prefix("pid:")
        && (!pid.bytes().all(|byte| byte.is_ascii_digit())
            || !pid.parse::<i32>().is_ok_and(|pid| pid > 0))
    {
        return Err("pid:N의 N에는 양의 프로세스 ID를 지정하세요.".into());
    }
    Ok(value.into())
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    let options = options()?;
    let client = Client::connect(&options)?;
    let root = &options.paths.root;
    match action {
        Action::GetAppState {
            target,
            query,
            element_index,
            max_elements,
        } => {
            let mut result = invoke(&client, &state_call(target, element_index), RPC_TIMEOUT)
                .map_err(computer_error)?;
            view::filter(&mut result, query.as_deref(), max_elements);
            show(root, result, json)
        }
        Action::Wait {
            target,
            query,
            timeout,
        } => wait(
            &client,
            root,
            target,
            &query,
            Duration::from_secs(timeout),
            json,
        ),
        Action::Permissions => view::permissions(
            &invoke(&client, &no_params("permissionStatus"), RPC_TIMEOUT)
                .map_err(computer_error)?,
            json,
        ),
        action => show(
            root,
            invoke(&client, &request(action)?, RPC_TIMEOUT).map_err(computer_error)?,
            json,
        ),
    }
}

fn request(action: Action) -> Result<ComputerCall, Error> {
    Ok(match action {
        Action::Capabilities => no_params("handshake"),
        Action::ListApps => no_params("listApps"),
        Action::ListWindows(target) => target.call("listWindows", Value::Null),
        Action::Click { target, location } => {
            target.call("click", Value::Object(location.params()?))
        }
        Action::SetValue {
            target,
            element_index,
            value,
        } => target.call(
            "setValue",
            json!({"elementIndex": element_index, "value": value}),
        ),
        Action::TypeText {
            target,
            element_index,
            text,
        } => target.call(
            "typeText",
            json!({"elementIndex": element_index, "text": text}),
        ),
        Action::PressKey(args) => args.target.call("pressKey", json!({"key": args.key})),
        Action::Hotkey(args) => args.target.call("hotkey", json!({"key": args.key})),
        Action::Scroll {
            target,
            location,
            direction,
            pages,
        } => {
            if pages == 0 {
                return Err(Error::usage("스크롤할 페이지 수는 1 이상이어야 합니다."));
            }
            let mut params = location.params()?;
            drop(params.insert("direction".into(), json!(direction.as_str())));
            drop(params.insert("pages".into(), json!(pages)));
            target.call("scroll", Value::Object(params))
        }
        Action::Wait { .. } | Action::GetAppState { .. } | Action::Permissions => {
            return Err(Error::usage(
                "krill computer --help에서 사용법을 확인하세요.",
            ));
        }
    })
}

fn invoke(
    client: &Client,
    request: &ComputerCall,
    timeout: Duration,
) -> Result<Value, ClientError> {
    client.call_with_timeout(COMPUTER_CALL, request, timeout)
}

fn state_call(target: Target, index: Option<u32>) -> ComputerCall {
    target.call("getAppState", json!({"rootElementIndex": index}))
}

fn no_params(method: &str) -> ComputerCall {
    ComputerCall {
        method: method.into(),
        params: Map::new(),
    }
}

fn object(value: Value) -> Map<String, Value> {
    match value {
        Value::Object(map) => map,
        _ => Map::new(),
    }
}

fn wait(
    client: &Client,
    root: &Path,
    target: Target,
    query: &str,
    timeout: Duration,
    json: bool,
) -> Result<(), Error> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Err(Error::usage("기다릴 요소의 검색어를 지정하세요."));
    }
    let mut call = state_call(target, None);
    let original = call.params.insert("noScreenshot".into(), Value::Bool(true));
    let deadline = Instant::now() + timeout;
    while let Some(remaining) = deadline.checked_duration_since(Instant::now()) {
        match invoke(client, &call, remaining.min(RPC_TIMEOUT)) {
            Ok(result) if view::tree_matches(&result, &query) => {
                if original == Some(Value::Bool(false)) {
                    drop(
                        call.params
                            .insert("noScreenshot".into(), Value::Bool(false)),
                    );
                    let result = invoke(client, &call, RPC_TIMEOUT).map_err(computer_error)?;
                    return show(root, result, json);
                }
                return show(root, result, json);
            }
            Ok(_) => {}
            Err(ref error) if transient_target_error(error) => {}
            Err(error) => return Err(computer_error(error)),
        }
        thread::sleep(POLL_INTERVAL.min(deadline.saturating_duration_since(Instant::now())));
    }
    Err(Error {
        kind: errors::TIMEOUT.into(),
        ..Error::failure("대기 시간 안에 일치하는 요소를 찾지 못했습니다.")
    })
}

fn transient_target_error(error: &ClientError) -> bool {
    matches!(error, ClientError::Rpc(rpc) if matches!(
        rpc.data.as_ref().and_then(|data| data.get("helper_code")).and_then(Value::as_str),
        Some("app_not_found" | "window_not_found" | "window_stale")
    ))
}

fn computer_error(error: ClientError) -> Error {
    let detail = match &error {
        ClientError::Rpc(rpc) => rpc
            .data
            .as_ref()
            .and_then(|data| data.get("detail"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        _ => None,
    };
    let mut error = Error::from(error);
    if let Some(detail) = detail {
        error.message = detail;
    }
    error
}

fn show(root: &Path, mut result: Value, json: bool) -> Result<(), Error> {
    screenshots::save(root, &mut result)?;
    if json {
        return output::ok(&result, true);
    }
    view::display(&result)
}

#[cfg(test)]
mod tests;
