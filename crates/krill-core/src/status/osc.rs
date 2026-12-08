//! Streaming recognition and body parsing for OSC 7501 status reports.

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};

use super::{BlockedKind, Report, ReportedState};

const OSC_NUMBER: &[u8] = b"7501";
const MAX_BODY: usize = 4_096;
const ESC: u8 = 0x1b;
const BEL: u8 = 0x07;

#[derive(Default)]
enum State {
    #[default]
    Ground,
    Esc,
    OscNum(usize),
    Body,
    BodyEsc,
    Discard,
    DiscardEsc,
}

/// Recognizes status reports in successive chunks of terminal output.
#[derive(Default)]
pub struct Scanner {
    state: State,
    body: Vec<u8>,
}

impl Scanner {
    /// Creates a scanner with no pending input.
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns complete reports in order and retains any partial sequence.
    ///
    /// The input remains available to forward unchanged. Only OSC 7501
    /// sequences ending in BEL or in ESC followed by a backslash produce
    /// reports. Bodies over 4,096 bytes are discarded. An ESC followed by
    /// any other byte aborts the string and starts a new escape sequence.
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<Report> {
        self.feed_raw(bytes)
            .into_iter()
            .filter_map(|body| parse_body(&body))
            .collect()
    }

    /// Returns complete OSC 7501 bodies in order and retains any partial sequence.
    ///
    /// Bodies exclude the OSC number and terminator, are limited to 4,096
    /// bytes, and can be validated with [`parse_body`].
    pub fn feed_raw(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        let mut reports = Vec::new();
        for &byte in bytes {
            self.state = match (&self.state, byte) {
                (State::Ground, ESC) => State::Esc,
                (State::OscNum(offset), b';') if *offset == OSC_NUMBER.len() => State::Body,
                (State::OscNum(offset), _) if OSC_NUMBER.get(*offset) == Some(&byte) => {
                    State::OscNum(offset + 1)
                }
                (State::Body, BEL) | (State::BodyEsc, b'\\') => {
                    reports.push(std::mem::take(&mut self.body));
                    State::Ground
                }
                (State::Body, ESC) => State::BodyEsc,
                (State::Body, _) if self.body.len() < MAX_BODY => {
                    self.body.push(byte);
                    State::Body
                }
                (State::Body, _) => {
                    self.body.clear();
                    State::Discard
                }
                (State::BodyEsc, _) => {
                    self.body.clear();
                    escape_byte(byte)
                }
                (State::DiscardEsc, b'\\') | (State::Ground, _) => State::Ground,
                (State::Esc | State::DiscardEsc, _) => escape_byte(byte),
                (State::OscNum(_) | State::Discard, _) => discard_byte(byte),
            };
        }
        reports
    }
}

fn escape_byte(byte: u8) -> State {
    match byte {
        ESC => State::Esc,
        b']' => State::OscNum(0),
        _ => State::Ground,
    }
}

fn discard_byte(byte: u8) -> State {
    match byte {
        BEL => State::Ground,
        ESC => State::DiscardEsc,
        _ => State::Discard,
    }
}

/// Parses the body of an OSC 7501 report, after the number and before its terminator.
///
/// Returns `None` for a body over 4,096 bytes, invalid UTF-8, invalid
/// base64 text, control characters, or a missing or unrecognized state.
/// Support queries yield no report. Unknown keys and pairs without an
/// equals sign are ignored. Repeated fields use their last value.
pub fn parse_body(body: &[u8]) -> Option<Report> {
    if body.len() > MAX_BODY {
        return None;
    }
    let body = str::from_utf8(body).ok()?;
    if body.chars().any(char::is_control) {
        return None;
    }
    let mut state = None;
    let mut id = None;
    let mut app = None;
    let mut kind = None;
    let mut progress = None;
    let mut title = None;
    let mut msg = None;
    for (key, value) in body.split(':').filter_map(|pair| pair.split_once('=')) {
        match key {
            "state" => state = Some(value),
            "id" => id = Some(value),
            "app" => app = Some(value),
            "kind" => kind = Some(value),
            "progress" => progress = Some(value),
            "title" => title = Some(value),
            "msg" => msg = Some(value),
            _ => {}
        }
    }
    let state = reported_state(state?)?;
    let kind = match (state, kind) {
        (ReportedState::Blocked, Some("permission")) => Some(BlockedKind::Permission),
        (ReportedState::Blocked, Some("question")) => Some(BlockedKind::Question),
        (ReportedState::Blocked, Some("auth")) => Some(BlockedKind::Auth),
        _ => None,
    };
    let progress = match state {
        ReportedState::Working | ReportedState::Blocked => progress.and_then(parse_progress),
        _ => None,
    };
    Some(Report {
        state,
        id: id.map(str::to_owned),
        app: app.map(str::to_owned),
        kind,
        progress,
        title: match title {
            Some(value) => Some(decode_text(value)?),
            None => None,
        },
        msg: match msg {
            Some(value) => Some(decode_text(value)?),
            None => None,
        },
    })
}

fn reported_state(value: &str) -> Option<ReportedState> {
    match value {
        "working" => Some(ReportedState::Working),
        "blocked" => Some(ReportedState::Blocked),
        "done" => Some(ReportedState::Done),
        "idle" => Some(ReportedState::Idle),
        "error" => Some(ReportedState::Error),
        "clear" => Some(ReportedState::Clear),
        _ => None,
    }
}

fn parse_progress(value: &str) -> Option<u8> {
    if !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse::<u8>().ok().filter(|&percent| percent <= 100)
}

fn decode_text(value: &str) -> Option<String> {
    let engine = if value.ends_with('=') {
        &STANDARD
    } else {
        &STANDARD_NO_PAD
    };
    let text = String::from_utf8(engine.decode(value).ok()?).ok()?;
    (!text.chars().any(char::is_control)).then_some(text)
}
