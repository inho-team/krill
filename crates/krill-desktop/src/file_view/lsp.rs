//! Language server features of the [`FileView`]: diagnostics, hover, definitions, completion.
//!
//! The daemon is the only client of each server and keeps the server in step
//! with its document buffer (`didOpen`, `didChange`) itself, so the view only
//! asks questions with `lsp.request`. A question waits until the view's edits
//! have reached the daemon, so its position points into the text the server
//! sees, and a newer question of the same kind cancels the older one.
//!
//! Diagnostics arrive as `lsp` events on the workspace's document subscription,
//! already parsed, and move with the text when it is edited. Nothing here runs a
//! timer while idle: hover waits once after the pointer settles on a word, and
//! completion once after a typed letter.

mod call;
mod complete;
mod diags;
mod hover;
mod inflight;
mod popups;
mod server;
mod snippet;

use std::ops::Range;
use std::sync::Arc;
use std::time::Duration;

use gpui::{Context, HighlightStyle, MouseMoveEvent, UnderlineStyle, Window, px, rgb};
use krill_editor::lsp::diagnostics::{Diagnostic, Severity, shift_items};
use krill_editor::lsp::request;
use krill_editor::lsp::response::{
    Location, parse_completion, parse_completion_item, parse_hover, parse_locations,
};
use krill_protocol::lsp::{Lang, lang_of};
use krill_protocol::text::{Change, Position};

use self::call::{Call, LspFailure};
use self::complete::Session;
use self::inflight::{Inflight, Kind};
use self::server::{Availability, Caps};
use super::buffer::Pos;
use super::find::Jump;
use super::{FileView, FileViewEvent, State, lines};
use crate::keys::KeyInput;
use crate::text;
use crate::theme;

pub(super) use self::call::cancel;
pub(crate) use self::call::{status as server_status, stop as stop_server};

/// How long the pointer rests on a word before its hover is asked for.
const HOVER_WAIT: Duration = Duration::from_millis(500);
/// How long typing in a word pauses before completion is asked for.
const TYPING_WAIT: Duration = Duration::from_millis(120);
/// Definition targets kept for the chooser.
const MAX_TARGETS: usize = 50;
/// Daemon reasons for an unavailable server that will not pass by themselves.
const LASTING_REASONS: [&str; 4] = [
    "failed",
    "spawn_failed",
    "config_invalid",
    "unsupported_platform",
];

/// A place to go to: a file and a range in it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Target {
    pub(crate) path: String,
    pub(crate) jump: Jump,
}

/// Where a definition location goes: its file, with its start line selected up to its end.
fn target_of(location: Location) -> Target {
    let range = location.range;
    let end = if range.end.line == range.start.line {
        range.end.character
    } else {
        range.start.character
    };
    Target {
        path: location.path,
        jump: Jump {
            line: range.start.line,
            start: range.start.character,
            end,
        },
    }
}

/// The word under the pointer that a hover waits for or shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Pointed {
    pos: Pos,
    word: (Pos, Pos),
}

/// An open hover popover.
struct Card {
    word: (Pos, Pos),
    problems: Vec<(Severity, String)>,
    lines: Vec<hover::Line>,
}

/// The chooser of several definition targets.
struct Choices {
    targets: Vec<Target>,
    selected: usize,
}

/// A request that waits until the view's edits have reached the daemon.
#[derive(Clone, Debug, PartialEq, Eq)]
enum Parked {
    Probe,
    Hover { pos: Pos, generation: u64 },
    Completion { trigger: Option<String> },
    Definition { pos: Pos },
}

impl Parked {
    fn same_kind(&self, other: &Self) -> bool {
        std::mem::discriminant(self) == std::mem::discriminant(other)
    }
}

/// Language server state of one view.
#[derive(Default)]
pub(super) struct Intel {
    lang: Option<Lang>,
    availability: Availability,
    caps: Option<Caps>,
    /// Whether a status call for the capabilities runs or found them.
    caps_asked: bool,
    /// Whether the user closed the line about a missing server.
    notice_closed: bool,
    inflight: Inflight,
    diagnostics: Vec<Diagnostic>,
    /// Whether the diagnostics list under the header is open.
    list_open: bool,
    pointed: Option<Pointed>,
    hover: Option<Card>,
    /// Bumped whenever the hover target changes, so late waits and answers drop.
    hover_generation: u64,
    completion: Option<Session>,
    /// Bumped on each typed letter, so only the last pause asks.
    typing_generation: u64,
    choices: Option<Choices>,
    parked: Vec<Parked>,
    /// A short note in the header, such as that no definition was found.
    note: Option<String>,
}

impl Intel {
    /// Moves the diagnostics with `changes` made to the text, here or elsewhere.
    pub(super) fn edited(&mut self, changes: &[Change]) {
        shift_items(&mut self.diagnostics, changes);
        self.note = None;
    }

    /// The identifiers of every request still waiting, to cancel when the view goes.
    pub(super) fn cancel_all(&mut self) -> Vec<String> {
        self.inflight.cancel_all()
    }
}

/// Adds wavy underlines for the diagnostics on `line` of `source` to `marks`.
pub(super) fn underline_marks(
    intel: &Intel,
    line: usize,
    source: &str,
    marks: &mut Vec<(Range<usize>, HighlightStyle)>,
) {
    let line = u32::try_from(line).unwrap_or(u32::MAX);
    for (range, severity) in diags::underlines(&intel.diagnostics, line, source) {
        let drawn = lines::drawn_col(source, range.start)..lines::drawn_col(source, range.end);
        if !drawn.is_empty() {
            let style = HighlightStyle {
                underline: Some(UnderlineStyle {
                    thickness: px(1.0),
                    color: Some(rgb(severity_color(severity)).into()),
                    wavy: true,
                }),
                ..HighlightStyle::default()
            };
            marks.push((drawn, style));
        }
    }
}

/// The color of the gutter mark of `line`, if a diagnostic touches it.
pub(super) fn gutter_mark(intel: &Intel, line: usize) -> Option<u32> {
    let line = u32::try_from(line).ok()?;
    diags::worst(&intel.diagnostics, line).map(severity_color)
}

fn severity_color(severity: Severity) -> u32 {
    match severity {
        Severity::Error => theme::RED_TEXT,
        Severity::Warning => theme::AMBER,
        Severity::Information => theme::BLUE,
        Severity::Hint => theme::MUTED,
    }
}

/// The word holding the character at byte `col` of `line`, if that character is in one.
fn word_around(line: &str, col: usize) -> Option<(usize, usize)> {
    let here = line.get(col..)?.chars().next()?;
    if !complete::is_word_char(here) {
        return None;
    }
    Some((
        complete::word_start(line, col),
        complete::word_end(line, col),
    ))
}

impl FileView {
    /// Whether the daemon's text is this view's: no edit waits to be sent or is on its way.
    fn settled(&self) -> bool {
        !self.pump_scheduled && matches!(&self.state, State::Ready(doc) if doc.sync.settled())
    }

    /// Notes the language once `doc.open` answered and asks whether its server runs.
    pub(super) fn lsp_opened(&mut self, cx: &mut Context<'_, Self>) {
        let State::Ready(doc) = &self.state else {
            return;
        };
        self.intel.lang = lang_of(&doc.canonical);
        if self.intel.lang.is_some()
            && self.intel.availability == Availability::Unknown
            && !self.intel.inflight.busy(Kind::Probe)
        {
            self.when_settled(Parked::Probe, cx);
        }
    }

    /// Takes diagnostics the server published for this document.
    pub(crate) fn diagnostics(&mut self, items: Vec<Diagnostic>, cx: &mut Context<'_, Self>) {
        if self.intel.diagnostics != items {
            self.intel.diagnostics = items;
            cx.notify();
        }
    }

    /// Sends `parked` now if the daemon has every edit, else once it has.
    fn when_settled(&mut self, parked: Parked, cx: &mut Context<'_, Self>) {
        if self.settled() {
            self.fire(parked, cx);
            return;
        }
        self.intel.parked.retain(|old| !old.same_kind(&parked));
        self.intel.parked.push(parked);
    }

    /// Sends the requests that waited for the edits, once the daemon has them all.
    pub(super) fn fire_parked(&mut self, cx: &mut Context<'_, Self>) {
        if self.intel.parked.is_empty() || !self.settled() {
            return;
        }
        for parked in std::mem::take(&mut self.intel.parked) {
            self.fire(parked, cx);
        }
    }

    fn fire(&mut self, parked: Parked, cx: &mut Context<'_, Self>) {
        match parked {
            Parked::Probe => self.probe(cx),
            Parked::Hover { pos, generation } => self.hover_now(pos, generation, cx),
            Parked::Completion { trigger } => self.complete_now(trigger.as_deref(), cx),
            Parked::Definition { pos } => self.definition_now(pos, cx),
        }
    }

    /// Asks a cheap question at the start of the file, to learn whether a server answers.
    ///
    /// The daemon starts the server when the document opens; the answer, or its
    /// `lsp_not_installed` error, tells the editor what to show.
    fn probe(&mut self, cx: &mut Context<'_, Self>) {
        let origin = Position {
            line: 0,
            character: 0,
        };
        let Some(call) = self.request("textDocument/hover", |path| {
            request::position_params(path, origin)
        }) else {
            return;
        };
        self.lsp_call(Kind::Probe, call, cx, |_, _, _| {});
    }

    /// A request of `method` about this document, or `None` before it is open.
    fn request(&self, method: &'static str, params: impl FnOnce(&str) -> String) -> Option<Call> {
        let State::Ready(doc) = &self.state else {
            return None;
        };
        Some(Call {
            id: call::request_id(),
            path: doc.canonical.clone(),
            method,
            params: params(&doc.canonical),
        })
    }

    /// The protocol position of `pos` in the text.
    fn position(&self, pos: Pos) -> Option<Position> {
        match &self.state {
            State::Ready(doc) => Some(doc.editing.buffer().position(pos)),
            State::Loading { .. } | State::Failed(_) => None,
        }
    }

    /// Sends `call` as the current request of `kind` and runs `then` on its answer.
    ///
    /// The request it supersedes is cancelled; an answer that is no longer current is dropped.
    fn lsp_call(
        &mut self,
        kind: Kind,
        call: Call,
        cx: &mut Context<'_, Self>,
        then: impl FnOnce(&mut Self, &str, &mut Context<'_, Self>) + 'static,
    ) {
        let (ticket, superseded) = self.intel.inflight.begin(kind, call.id.clone());
        if let Some(id) = superseded {
            self.cancel_request(id);
        }
        let client = Arc::clone(&self.client);
        let task = self
            .executor
            .spawn(async move { call::request(&client, &call, kind.timeout()) });
        cx.spawn(async move |this, cx| {
            let answer = task.await;
            drop(this.update(cx, |this, cx| {
                this.lsp_answered((kind, ticket), answer, cx, then);
            }));
        })
        .detach();
    }

    /// Runs `then` on the answer of request `ticket` of `kind`, unless it was superseded.
    fn lsp_answered(
        &mut self,
        (kind, ticket): (Kind, u64),
        answer: Result<String, LspFailure>,
        cx: &mut Context<'_, Self>,
        then: impl FnOnce(&mut Self, &str, &mut Context<'_, Self>),
    ) {
        if !self.intel.inflight.finish(kind, ticket) {
            return;
        }
        match answer {
            Ok(response) => {
                self.server_answered(cx);
                then(self, &response, cx);
            }
            Err(failure) => self.lsp_failed(kind, failure, cx),
        }
    }

    /// Cancels the daemon request `id` without waiting.
    fn cancel_request(&self, id: String) {
        let client = Arc::clone(&self.client);
        self.executor
            .spawn(async move { cancel(&client, id) })
            .detach();
    }

    /// Drops the current request of `kind` and cancels it.
    fn cancel_kind(&mut self, kind: Kind) {
        if let Some(id) = self.intel.inflight.cancel(kind) {
            self.cancel_request(id);
        }
    }

    /// Notes that the server answers, and reads its capabilities the first time.
    fn server_answered(&mut self, cx: &mut Context<'_, Self>) {
        if self.intel.availability != Availability::Ready {
            let was_shown = self.intel.availability != Availability::Unknown;
            self.intel.availability = Availability::Ready;
            if was_shown {
                cx.notify();
            }
        }
        if self.intel.caps.is_none() && !self.intel.caps_asked {
            self.ask_caps(cx);
        }
    }

    /// Reads the trigger characters and resolve support of the server from `lsp.status`.
    fn ask_caps(&mut self, cx: &mut Context<'_, Self>) {
        let (Some(lang), State::Ready(doc)) = (self.intel.lang, &self.state) else {
            return;
        };
        self.intel.caps_asked = true;
        let path = doc.canonical.clone();
        let client = Arc::clone(&self.client);
        let task = self.executor.spawn(async move {
            call::status(&client)
                .ok()
                .and_then(|servers| server::caps_for(&servers, lang, &path))
        });
        cx.spawn(async move |this, cx| {
            let caps = task.await;
            drop(this.update(cx, |this, _| match caps {
                Some(caps) => this.intel.caps = Some(caps),
                // The server may not be listed yet; the next answer asks again.
                None => this.intel.caps_asked = false,
            }));
        })
        .detach();
    }

    /// Shows what a failed request means for the user, if anything.
    fn lsp_failed(&mut self, kind: Kind, failure: LspFailure, cx: &mut Context<'_, Self>) {
        match failure {
            LspFailure::NotInstalled { install } => self.server_missing(install, cx),
            LspFailure::Unavailable(reason) if LASTING_REASONS.contains(&reason.as_str()) => {
                let failed = Availability::Failed(reason);
                if self.intel.availability != failed {
                    self.intel.availability = failed;
                    cx.notify();
                }
            }
            LspFailure::Failed(reason) if kind == Kind::Definition => {
                self.note(text::editor::definition_failed(reason), cx);
            }
            LspFailure::Unsupported if kind == Kind::Definition => {
                self.note(text::editor::NO_DEFINITION.get().to_owned(), cx);
            }
            _ => {}
        }
    }

    /// Notes that no server is installed for the language and tells the owner once.
    fn server_missing(&mut self, install: String, cx: &mut Context<'_, Self>) {
        let missing = Availability::NotInstalled {
            install: install.clone(),
        };
        if self.intel.availability == missing {
            return;
        }
        self.intel.availability = missing;
        if let Some(lang) = self.intel.lang {
            cx.emit(FileViewEvent::LspMissing {
                lang: lang.server_lang().id().to_owned(),
                install,
            });
        }
        cx.notify();
    }

    /// Puts `words` in the header until the next edit or click.
    fn note(&mut self, words: String, cx: &mut Context<'_, Self>) {
        self.intel.note = Some(words);
        cx.notify();
    }

    /// Hides the line about a missing or failed server.
    pub(super) fn close_lsp_notice(&mut self, cx: &mut Context<'_, Self>) {
        self.intel.notice_closed = true;
        cx.notify();
    }

    /// Opens or closes the diagnostics list.
    pub(super) fn toggle_problems(&mut self, cx: &mut Context<'_, Self>) {
        self.intel.list_open = !self.intel.list_open;
        cx.notify();
    }

    /// Closes hover, completion, the definition chooser, and the header note.
    pub(super) fn dismiss_popups(&mut self, cx: &mut Context<'_, Self>) {
        self.dismiss_hover(cx);
        self.dismiss_completion(cx);
        if self.intel.choices.take().is_some() || self.intel.note.take().is_some() {
            cx.notify();
        }
    }

    // Hover.

    /// Follows the pointer over the text: a new word waits, then asks for its hover.
    pub(super) fn pointer_moved(
        &mut self,
        event: &MouseMoveEvent,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        if self.dragging || event.pressed_button.is_some() {
            return;
        }
        let target = self
            .pos_under(event.position, window)
            .and_then(|pos| self.hover_target(pos));
        if target.map(|target| target.word) == self.intel.pointed.map(|pointed| pointed.word) {
            return;
        }
        self.dismiss_hover(cx);
        self.intel.pointed = target;
        let Some(target) = target else {
            return;
        };
        let generation = self.intel.hover_generation;
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(HOVER_WAIT).await;
            drop(this.update(cx, |this, cx| this.hover_waited(target.pos, generation, cx)));
        })
        .detach();
    }

    /// Asks for the hover once the pointer stayed on its word.
    fn hover_waited(&mut self, pos: Pos, generation: u64, cx: &mut Context<'_, Self>) {
        if self.intel.hover_generation == generation {
            self.when_settled(Parked::Hover { pos, generation }, cx);
        }
    }

    /// The word or diagnostic at `pos` worth a hover, if any.
    fn hover_target(&self, pos: Pos) -> Option<Pointed> {
        let State::Ready(doc) = &self.state else {
            return None;
        };
        let source = doc.line(pos.line);
        if let Some((start, end)) = word_around(source, pos.col) {
            return Some(Pointed {
                pos,
                word: (Pos::new(pos.line, start), Pos::new(pos.line, end)),
            });
        }
        let position = doc.editing.buffer().position(pos);
        let flagged =
            !diags::at(&self.intel.diagnostics, position.line, position.character).is_empty();
        flagged.then_some(Pointed {
            pos,
            word: (pos, pos),
        })
    }

    /// Hides the hover and forgets the word it was for.
    pub(super) fn dismiss_hover(&mut self, cx: &mut Context<'_, Self>) {
        self.intel.hover_generation += 1;
        self.intel.pointed = None;
        self.intel
            .parked
            .retain(|parked| !matches!(parked, Parked::Hover { .. }));
        self.cancel_kind(Kind::Hover);
        if self.intel.hover.take().is_some() {
            cx.notify();
        }
    }

    /// Shows the diagnostics at `pos` at once and asks the server for the rest.
    fn hover_now(&mut self, pos: Pos, generation: u64, cx: &mut Context<'_, Self>) {
        let (Some(pointed), Some(position)) = (self.intel.pointed, self.position(pos)) else {
            return;
        };
        if generation != self.intel.hover_generation {
            return;
        }
        let problems: Vec<_> =
            diags::at(&self.intel.diagnostics, position.line, position.character)
                .into_iter()
                .map(|item| (item.severity, item.message.clone()))
                .collect();
        if !problems.is_empty() {
            self.intel.hover = Some(Card {
                word: pointed.word,
                problems,
                lines: Vec::new(),
            });
            cx.notify();
        }
        let asks = self.intel.lang.is_some() && self.intel.availability.wants_automatic();
        let Some(call) = asks
            .then(|| {
                self.request("textDocument/hover", |path| {
                    request::position_params(path, position)
                })
            })
            .flatten()
        else {
            return;
        };
        self.lsp_call(Kind::Hover, call, cx, move |this, response, cx| {
            let lines = parse_hover(response)
                .ok()
                .flatten()
                .map_or_else(Vec::new, |hover| hover::lines(&hover.markdown));
            if lines.is_empty() || this.intel.hover_generation != generation {
                return;
            }
            let problems = this
                .intel
                .hover
                .take()
                .map_or_else(Vec::new, |card| card.problems);
            this.intel.hover = Some(Card {
                word: pointed.word,
                problems,
                lines,
            });
            cx.notify();
        });
    }

    // Go to definition.

    /// Goes to the definition of the symbol at `pos` (F12, ⌘-click).
    pub(super) fn go_to_definition(&mut self, pos: Pos, cx: &mut Context<'_, Self>) {
        self.intel.choices = None;
        if self.intel.lang.is_none() {
            self.note(text::editor::NO_LANGUAGE_SERVER.get().to_owned(), cx);
            return;
        }
        self.when_settled(Parked::Definition { pos }, cx);
    }

    fn definition_now(&mut self, pos: Pos, cx: &mut Context<'_, Self>) {
        let Some(position) = self.position(pos) else {
            return;
        };
        let Some(call) = self.request("textDocument/definition", |path| {
            request::position_params(path, position)
        }) else {
            return;
        };
        self.lsp_call(Kind::Definition, call, cx, |this, response, cx| {
            let locations = parse_locations(response).unwrap_or_default();
            this.show_targets(locations, cx);
        });
    }

    /// Goes to the only target, or offers a chooser for several.
    fn show_targets(&mut self, locations: Vec<Location>, cx: &mut Context<'_, Self>) {
        let mut targets: Vec<Target> = locations
            .into_iter()
            .take(MAX_TARGETS)
            .map(target_of)
            .collect();
        targets.dedup();
        match targets.len() {
            0 => self.note(text::editor::NO_DEFINITION.get().to_owned(), cx),
            1 => {
                if let Some(target) = targets.pop() {
                    self.go_to(target, cx);
                }
            }
            _ => {
                self.intel.choices = Some(Choices {
                    targets,
                    selected: 0,
                });
                cx.notify();
            }
        }
    }

    /// Shows `target`: here when it is in this file, else in its own tab.
    fn go_to(&mut self, target: Target, cx: &mut Context<'_, Self>) {
        if self.has_path(&target.path) {
            self.jump(target.jump, cx);
        } else {
            cx.emit(FileViewEvent::Open {
                path: target.path,
                jump: target.jump,
            });
        }
    }

    /// Goes to chooser row `row`.
    pub(super) fn choose_target(&mut self, row: usize, cx: &mut Context<'_, Self>) {
        let Some(mut choices) = self.intel.choices.take() else {
            return;
        };
        cx.notify();
        if row < choices.targets.len() {
            let target = choices.targets.swap_remove(row);
            self.go_to(target, cx);
        }
    }

    fn choices_key(&mut self, key: &str, cx: &mut Context<'_, Self>) -> bool {
        let Some(choices) = self.intel.choices.as_mut() else {
            return false;
        };
        let count = choices.targets.len().max(1);
        match key {
            "up" => choices.selected = (choices.selected + count - 1) % count,
            "down" => choices.selected = (choices.selected + 1) % count,
            "enter" => {
                let row = choices.selected;
                self.choose_target(row, cx);
                return true;
            }
            "escape" => {
                self.intel.choices = None;
            }
            _ => return false,
        }
        cx.notify();
        true
    }

    // Completion.

    /// Follows typed `text`: completion is asked after a trigger character or a pause in a word.
    pub(super) fn typed(&mut self, text: &str, cx: &mut Context<'_, Self>) {
        if self.intel.lang.is_none() || !self.intel.availability.wants_automatic() {
            return;
        }
        if self
            .intel
            .caps
            .as_ref()
            .is_some_and(|caps| caps.triggers(text))
        {
            self.dismiss_completion(cx);
            let trigger = Some(text.to_owned());
            self.when_settled(Parked::Completion { trigger }, cx);
            return;
        }
        let mut chars = text.chars();
        let letter =
            matches!((chars.next(), chars.next()), (Some(ch), None) if complete::is_word_char(ch));
        if !letter {
            self.dismiss_completion(cx);
            return;
        }
        if self.refilter_completion(cx) {
            return;
        }
        self.intel.typing_generation += 1;
        let generation = self.intel.typing_generation;
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(TYPING_WAIT).await;
            drop(this.update(cx, |this, cx| this.typing_paused(generation, cx)));
        })
        .detach();
    }

    /// Asks for completion once typing paused, unless more was typed meanwhile.
    fn typing_paused(&mut self, generation: u64, cx: &mut Context<'_, Self>) {
        if self.intel.typing_generation == generation {
            self.when_settled(Parked::Completion { trigger: None }, cx);
        }
    }

    /// Asks for completion at the caret whatever was typed (⌃Space).
    pub(super) fn trigger_completion(&mut self, cx: &mut Context<'_, Self>) {
        self.dismiss_completion(cx);
        if self.intel.lang.is_none() {
            self.note(text::editor::NO_LANGUAGE_SERVER.get().to_owned(), cx);
            return;
        }
        self.when_settled(Parked::Completion { trigger: None }, cx);
    }

    fn complete_now(&mut self, trigger: Option<&str>, cx: &mut Context<'_, Self>) {
        let State::Ready(doc) = &self.state else {
            return;
        };
        if doc.sync.blocked().is_some() {
            return;
        }
        let position = doc.editing.buffer().position(doc.editing.selection().head);
        let Some(call) = self.request("textDocument/completion", |path| {
            request::completion_params(path, position, trigger)
        }) else {
            return;
        };
        self.lsp_call(Kind::Completion, call, cx, |this, response, cx| {
            if let Ok(list) = parse_completion(response) {
                this.show_completion(list, cx);
            }
        });
    }

    /// Opens the popup on `list`, filtered by the word typed up to the caret.
    fn show_completion(
        &mut self,
        list: krill_editor::lsp::response::CompletionList,
        cx: &mut Context<'_, Self>,
    ) {
        let State::Ready(doc) = &self.state else {
            return;
        };
        let head = doc.editing.selection().head;
        let source = doc.line(head.line);
        let start = complete::word_start(source, head.col);
        let query = source.get(start..head.col).unwrap_or_default();
        self.intel.completion = Session::new(list, head.line, start, query);
        cx.notify();
        self.resolve_selected(cx);
    }

    /// Filters the open popup by the word up to the caret.
    ///
    /// Returns whether that was enough: `false` when no popup is open, the caret
    /// left its word, or the server's list was incomplete and must be asked again.
    pub(super) fn refilter_completion(&mut self, cx: &mut Context<'_, Self>) -> bool {
        let (Some(session), State::Ready(doc)) = (self.intel.completion.as_mut(), &self.state)
        else {
            return false;
        };
        let head = doc.editing.selection().head;
        let source = doc.line(head.line);
        let start = complete::word_start(source, head.col);
        let same_word = head.line == session.line && start == session.word_start;
        let matched = same_word && session.filter(source.get(start..head.col).unwrap_or_default());
        let enough = matched && !session.incomplete();
        if matched {
            cx.notify();
            self.resolve_selected(cx);
        } else {
            self.dismiss_completion(cx);
        }
        enough
    }

    /// Closes the completion popup and forgets the requests for it.
    pub(super) fn dismiss_completion(&mut self, cx: &mut Context<'_, Self>) {
        self.intel.typing_generation += 1;
        self.intel
            .parked
            .retain(|parked| !matches!(parked, Parked::Completion { .. }));
        self.cancel_kind(Kind::Completion);
        self.cancel_kind(Kind::Resolve);
        if self.intel.completion.take().is_some() {
            cx.notify();
        }
    }

    /// Asks the server to fill in the selected candidate's details and extra edits.
    fn resolve_selected(&mut self, cx: &mut Context<'_, Self>) {
        if !self.intel.caps.as_ref().is_some_and(|caps| caps.resolve) {
            return;
        }
        let Some(session) = &self.intel.completion else {
            return;
        };
        let row = session.selected();
        if !session.needs_resolve(row) {
            return;
        }
        let Some(raw) = session.item(row).map(|item| item.raw_json.clone()) else {
            return;
        };
        let Some(call) = self.request("completionItem/resolve", |_| raw) else {
            return;
        };
        self.lsp_call(Kind::Resolve, call, cx, move |this, response, cx| {
            let Ok(item) = parse_completion_item(response) else {
                return;
            };
            if let Some(session) = this.intel.completion.as_mut()
                && session.resolved(row, item)
            {
                cx.notify();
            }
        });
    }

    /// Keys of the open completion popup; returns whether the key was taken.
    fn completion_key(
        &mut self,
        key: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> bool {
        let Some(session) = self.intel.completion.as_mut() else {
            return false;
        };
        let page = isize::try_from(complete::VISIBLE_ROWS).unwrap_or(1);
        match key {
            "up" => session.step(-1),
            "down" => session.step(1),
            "pageup" => session.step(-page),
            "pagedown" => session.step(page),
            "enter" | "tab" => {
                self.accept_completion(window, cx);
                return true;
            }
            "escape" => {
                self.dismiss_completion(cx);
                return true;
            }
            _ => return false,
        }
        cx.notify();
        self.resolve_selected(cx);
        true
    }

    /// Puts the candidate of row `row` in (a click on the popup).
    pub(super) fn accept_row(
        &mut self,
        row: usize,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        if let Some(session) = self.intel.completion.as_mut() {
            session.select(row);
        }
        self.accept_completion(window, cx);
        self.focus.focus(window, cx);
    }

    /// Puts the selected candidate in through the normal edit path, so undo and sync see it.
    fn accept_completion(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(session) = self.intel.completion.take() else {
            return;
        };
        self.dismiss_completion(cx);
        cx.notify();
        let State::Ready(doc) = &self.state else {
            return;
        };
        let head = doc.editing.selection().head;
        if head.line != session.line || head.col < session.word_start {
            return;
        }
        let Some(item) = session.item(session.selected()) else {
            return;
        };
        let buffer = doc.editing.buffer();
        let start = buffer.position(Pos::new(session.line, session.word_start));
        let accept = complete::accept(item, start, buffer.position(head));
        self.edit(window, cx, move |editing, _| {
            editing.apply_edits(&accept.edits, accept.caret)
        });
    }

    // Keys.

    /// Takes the keys of the open popups and the language server shortcuts.
    ///
    /// Returns whether the key was taken; the editor's own commands get the rest.
    pub(super) fn lsp_key(
        &mut self,
        input: &KeyInput<'_>,
        mac: bool,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) -> bool {
        let plain = !(input.ctrl || input.alt || input.platform || input.shift);
        if plain && self.intel.completion.is_some() && self.completion_key(input.key, window, cx) {
            return true;
        }
        if plain && self.intel.choices.is_some() && self.choices_key(input.key, cx) {
            return true;
        }
        if super::keymap::completion_trigger(input, mac) {
            self.trigger_completion(cx);
            return true;
        }
        if super::keymap::definition_key(input) {
            if let State::Ready(doc) = &self.state {
                let head = doc.editing.selection().head;
                self.go_to_definition(head, cx);
            }
            return true;
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::text::Range as TextRange;

    use super::*;

    #[test]
    fn 정의_위치는_파일과_줄_이동이_된다() {
        let location = Location {
            path: "/r/src/한.rs".to_owned(),
            range: TextRange {
                start: Position {
                    line: 9,
                    character: 4,
                },
                end: Position {
                    line: 9,
                    character: 7,
                },
            },
        };
        assert_eq!(
            target_of(location.clone()),
            Target {
                path: "/r/src/한.rs".to_owned(),
                jump: Jump {
                    line: 9,
                    start: 4,
                    end: 7
                }
            }
        );
        // A range over several lines selects nothing past its first line.
        let mut long = location;
        long.range.end.line = 12;
        assert_eq!(target_of(long).jump.end, 4);
    }

    #[test]
    fn 마우스_낱말은_그_글자가_낱말일_때만_잡는다() {
        assert_eq!(word_around("let 한글 = 1", 4), Some((4, 10)));
        assert_eq!(word_around("let 한글 = 1", 7), Some((4, 10)));
        // The space after a word is not the word.
        assert_eq!(word_around("let 한글 = 1", 10), None);
        assert_eq!(word_around("a = b", 2), None);
        assert_eq!(word_around("ab", 2), None);
    }

    #[test]
    fn 같은_종류의_대기_요청은_하나만_남는다() {
        assert!(Parked::Probe.same_kind(&Parked::Probe));
        assert!(
            Parked::Completion { trigger: None }.same_kind(&Parked::Completion {
                trigger: Some(".".to_owned())
            })
        );
        assert!(!Parked::Probe.same_kind(&Parked::Definition {
            pos: Pos::new(0, 0)
        }));
    }
}
