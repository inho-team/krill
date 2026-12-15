//! File editor: one daemon document shown with line numbers and syntax colors, and edited.
//!
//! The document is opened with `doc.open` when the view is made and closed with
//! `doc.close` when it is dropped. Only the lines on screen are drawn, and syntax
//! spans are asked for those lines (with a margin) only when the visible range
//! leaves the lines already asked for or the text changed.
//!
//! Edits change the local text at once and reach the daemon through the `sync` module:
//! the editing lease is taken on the first edit, and changes go out in order as
//! `doc.change` batches. The caret blinks only for a while after input, so an
//! idle editor asks for no frames.
//!
//! The workspace routes the daemon's document events here (`FileView::doc_event`):
//! other devices' edits, lease moves, and disk changes show without a call of our own.
//! Language server diagnostics come the same way; hover, definitions, and
//! completion are asked for in the `lsp` module.

mod blink;
mod buffer;
mod editing;
mod find;
mod find_bar;
mod history;
mod input;
mod keymap;
mod lines;
mod lsp;
mod motion;
mod notices;
mod remote;
mod selection;
mod sync;

use std::ops::Range;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use gpui::{
    AnyElement, App, BackgroundExecutor, Context, EventEmitter, FocusHandle, HighlightStyle,
    IntoElement, ListHorizontalSizingBehavior, MouseButton, Overflow, Pixels, Render, ShapedLine,
    SharedString, StyledText, Subscription, TextRun, UnderlineStyle, UniformListScrollHandle,
    Window, canvas, combine_highlights, div, prelude::*, px, rgb, uniform_list,
};
use krill_client::{Client, ClientError};
use krill_editor::highlight::{Highlighter, MAX_HIGHLIGHT_BYTES, MAX_HIGHLIGHT_LINES, Spans};
use krill_protocol::api::Empty;
use krill_protocol::editor::{DOC_CLOSE, DOC_OPEN, DocDiskStatus, DocOpenResult, DocPathParams};
use krill_protocol::errors::{FS_FORBIDDEN, FS_TOO_LARGE, NOT_FOUND};
use krill_protocol::text::Change;

use crate::font_size::{self, TerminalFont};
use crate::git_panel;
use crate::terminal_view::{mono_family, mono_font};
use crate::text;
use crate::theme;

use self::blink::Blink;
use self::buffer::split_lines;
use self::editing::Editing;
use self::lines::{MAX_LINE_BYTES, Painting};
use self::selection::Selection;
use self::sync::{SaveState, Sync};

pub use self::find::Jump;
pub(crate) use self::find_bar::refill;
pub(crate) use self::lsp::{server_status, stop_server};
pub(crate) use self::sync::{Closing, DocEvent};

/// How long `doc.open` may take; a large file crosses the connection once.
const OPEN_TIMEOUT: Duration = Duration::from_secs(30);
/// How long `doc.close` may take.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(10);
/// Line height as a multiple of the font size, as terminals use.
const LINE_HEIGHT: f32 = 1.35;
/// Space above the first line and below the last, in pixels.
const LIST_PAD: f32 = 4.0;
/// Padding left and right of the line numbers, in pixels.
const GUTTER_PAD: (f32, f32) = (12.0, 16.0);
/// Width of the caret, in pixels.
const CARET_WIDTH: f32 = 2.0;
/// Left offset and size of the diagnostic mark in the gutter's left padding, in pixels.
const GUTTER_MARK: (f32, f32) = (3.0, 6.0);

/// Whether the daemon has the document open for this view and whether the view is gone.
///
/// Both sides check the other's flag after setting their own, so an open that
/// finishes after the view was dropped is still closed.
#[derive(Debug, Default)]
struct Life {
    opened: AtomicBool,
    closed: AtomicBool,
}

/// What the view shows.
enum State {
    /// `doc.open` runs; `missed` notes document events that came meanwhile, so its
    /// answer may be older than they are.
    Loading {
        missed: bool,
    },
    Ready(Box<Doc>),
    Failed(String),
}

/// An opened document with its editing and sync state.
struct Doc {
    editing: Editing,
    sync: Sync,
    /// Width of the line number column, in digits.
    digits: usize,
    /// Line that sets the scroll width: the longest one drawn.
    longest: usize,
    /// The daemon's spelling of the path, which its document events use.
    canonical: String,
    /// `None` for files without a grammar or over the highlight limits.
    highlighter: Option<Arc<Highlighter>>,
    /// Version handed to the highlighter with each edit; it only needs to grow.
    highlight_version: i64,
    /// Bumped whenever the text changes, so find results know when they are stale.
    revision: u64,
    painting: Painting,
}

impl Doc {
    /// Splits the opened text into lines and prepares highlighting when the file allows it.
    fn new(path: &str, opened: DocOpenResult) -> Self {
        let sync = Sync::new(&opened);
        let editing = Editing::new(&opened.text);
        let line_count = editing.buffer().line_count();
        let highlightable = opened.text.len() <= MAX_HIGHLIGHT_BYTES
            && u32::try_from(line_count).is_ok_and(|count| count <= MAX_HIGHLIGHT_LINES);
        let canonical = if opened.path.is_empty() {
            path.to_owned()
        } else {
            opened.path.clone()
        };
        let highlighter = highlightable
            .then(|| Highlighter::for_path(path, opened.text))
            .flatten()
            .map(Arc::new);
        let mut doc = Self {
            editing,
            sync,
            digits: 1,
            longest: 0,
            canonical,
            highlighter,
            highlight_version: 0,
            revision: 0,
            painting: Painting::default(),
        };
        doc.measure();
        doc
    }

    fn line_count(&self) -> u32 {
        u32::try_from(self.editing.buffer().line_count()).unwrap_or(u32::MAX)
    }

    /// The text of `line` without its line break.
    fn line(&self, line: usize) -> &str {
        self.editing.buffer().line(line)
    }

    /// Finds the number width and the longest line after the text changed.
    fn measure(&mut self) {
        let buffer = self.editing.buffer();
        self.digits = buffer.line_count().to_string().len();
        self.longest = (0..buffer.line_count())
            .max_by_key(|line| buffer.line(*line).len().min(MAX_LINE_BYTES))
            .unwrap_or(0);
    }

    /// Updates highlighting after `changes` were made to the text.
    fn changed(&mut self, changes: &[Change]) {
        self.revision += 1;
        if let Some(highlighter) = &self.highlighter {
            self.highlight_version += 1;
            highlighter.edit(changes, self.highlight_version);
        }
        for change in changes {
            if let Some(range) = change.range {
                let added = u32::try_from(split_lines(&change.text).len().saturating_sub(1))
                    .unwrap_or(u32::MAX);
                let new_last = range.start.line.saturating_add(added);
                self.painting
                    .shift(range.start.line, range.end.line, new_last);
            }
        }
        self.painting.invalidate();
        self.measure();
    }

    /// Applies another connection's `changes` to the text.
    fn apply_remote(&mut self, changes: &[Change]) {
        self.editing.apply_remote(changes);
        self.changed(changes);
    }

    /// Replaces the text with the daemon's `text`.
    fn reset(&mut self, text: String) {
        self.revision += 1;
        self.editing.reset(&text);
        if let Some(highlighter) = &self.highlighter {
            self.highlight_version += 1;
            let whole = Change { range: None, text };
            highlighter.edit(std::slice::from_ref(&whole), self.highlight_version);
        }
        self.painting.invalidate();
        self.measure();
    }
}

/// What a [`FileView`] tells its owner.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FileViewEvent {
    /// The document gained or lost unsaved changes.
    DirtyChanged,
    /// A close the user chose (save or discard) finished; the tab may close.
    CloseReady,
    /// Saving before a close failed; the tab stays open with the reason on screen.
    CloseStopped,
    /// `doc.open` spelled the tab's path `from` as the daemon's path `to`, such as
    /// through a symbolic link; the owner should key the tab by `to`.
    Canonical {
        /// The path the tab was opened with.
        from: String,
        /// The daemon's path of the same document.
        to: String,
        /// A place that was waiting to be shown, for whichever view the tab keeps.
        jump: Option<Jump>,
    },
    /// The document moved on disk from the tab's path `from` to `to`.
    Renamed {
        /// The path the tab was opened with.
        from: String,
        /// The new path.
        to: String,
    },
    /// A definition is in another file: open `path` and show `jump` in it.
    Open {
        /// The daemon's path of the file.
        path: String,
        /// Where in it.
        jump: Jump,
    },
    /// No language server is installed for `lang` on the daemon's machine.
    LspMissing {
        /// Server language identifier, such as `rust`.
        lang: String,
        /// How to install one, as the daemon says.
        install: String,
    },
}

/// Sizes measured in the last frame, for pointer hits and the IME window.
#[derive(Clone, Copy, Debug, Default)]
struct Geometry {
    /// Width of the line number column with its padding.
    gutter: Pixels,
    /// Distance of the caret from the start of its line's text.
    caret_x: Pixels,
    /// Advance of one digit of the code font.
    char_width: Pixels,
}

/// An editor of one file on the daemon's machine.
pub struct FileView {
    client: Arc<Client>,
    executor: BackgroundExecutor,
    path: String,
    state: State,
    life: Arc<Life>,
    scroll: UniformListScrollHandle,
    font_size: f32,
    focus: FocusHandle,
    /// IME composing text drawn at the caret; it is not in the document yet.
    marked: Option<String>,
    blink: Blink,
    /// Whether the view had focus in the last frame; blinking stops without it.
    focused: bool,
    /// Whether a mouse drag is extending the selection.
    dragging: bool,
    /// Whether a short wait to batch edits before sending them is under way.
    pump_scheduled: bool,
    /// The close the user chose, while its save or revert runs.
    closing: Option<Closing>,
    geometry: Geometry,
    /// The find bar, while it is open.
    find: Option<find_bar::FindBar>,
    /// A place to show once `doc.open` answers.
    pending_jump: Option<Jump>,
    /// Frames left to scroll the selection into view sideways once the list has a size.
    reveal_x: u8,
    /// Diagnostics, hover, definitions, and completion.
    intel: lsp::Intel,
    _font: Subscription,
}

impl EventEmitter<FileViewEvent> for FileView {}

impl FileView {
    /// Opens `path` with `doc.open` on `client` and shows it once it arrives.
    pub fn new(client: Arc<Client>, path: String, cx: &mut Context<'_, Self>) -> Self {
        let life = Arc::new(Life::default());
        let executor = cx.background_executor().clone();
        let task = {
            let (client, path, life) = (Arc::clone(&client), path.clone(), Arc::clone(&life));
            executor.spawn(async move { open(&client, &path, &life) })
        };
        cx.spawn(async move |this, cx| {
            let state = task.await;
            drop(this.update(cx, |this, cx| this.opened(state, cx)));
        })
        .detach();
        let font = cx.observe_global::<TerminalFont>(|_, cx| cx.notify());
        Self {
            client,
            executor,
            path,
            state: State::Loading { missed: false },
            life,
            scroll: UniformListScrollHandle::new(),
            font_size: font_size::DEFAULT,
            focus: cx.focus_handle(),
            marked: None,
            blink: Blink::default(),
            focused: false,
            dragging: false,
            pump_scheduled: false,
            closing: None,
            geometry: Geometry::default(),
            find: None,
            pending_jump: None,
            reveal_x: 0,
            intel: lsp::Intel::default(),
            _font: font,
        }
    }

    /// Whether the document has changes not yet saved to disk.
    pub fn is_dirty(&self) -> bool {
        matches!(&self.state, State::Ready(doc) if doc.sync.dirty())
    }

    /// Shows the `doc.open` answer, and reads the document again if events came meanwhile.
    fn opened(&mut self, state: State, cx: &mut Context<'_, Self>) {
        let missed = matches!(self.state, State::Loading { missed: true });
        let canonical = match &state {
            State::Ready(doc) if doc.canonical != self.path => Some(doc.canonical.clone()),
            _ => None,
        };
        self.state = state;
        cx.emit(FileViewEvent::DirtyChanged);
        cx.notify();
        if let Some(to) = canonical {
            // The owner may keep another view of this document, so the jump goes along.
            let jump = self.pending_jump.take();
            let from = self.path.clone();
            cx.emit(FileViewEvent::Canonical { from, to, jump });
        } else if let Some(jump) = self.pending_jump.take() {
            self.jump(jump, cx);
        }
        if missed {
            self.resync(cx);
        }
        self.lsp_opened(cx);
    }

    /// The path the view was opened with, or moved to.
    #[must_use]
    pub fn path(&self) -> &str {
        &self.path
    }

    /// Keys the view by the daemon's spelling `path` of its document.
    pub fn set_path(&mut self, path: &str) {
        path.clone_into(&mut self.path);
    }

    /// Leaves the document open when the view is dropped.
    ///
    /// The daemon keeps one document per connection however often it is opened,
    /// so a duplicate view of a document another view shows must not close it.
    pub fn keep_document_open(&self) {
        self.life.opened.store(false, Ordering::SeqCst);
    }

    /// Whether `path` names this view's document, in either the tab's or the daemon's spelling.
    #[must_use]
    pub fn has_path(&self, path: &str) -> bool {
        self.path == path || matches!(&self.state, State::Ready(doc) if doc.canonical == path)
    }

    /// Whether closing should ask first: this view made changes that are not saved.
    #[must_use]
    pub fn needs_close_confirm(&self) -> bool {
        matches!(&self.state, State::Ready(doc) if doc.sync.needs_close_confirm())
    }

    /// Gives keyboard focus to the editor.
    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        self.focus.focus(window, cx);
    }

    fn line_height(&self) -> Pixels {
        px(self.font_size * LINE_HEIGHT)
    }

    /// Measures the digit width, the line number column, and the caret position.
    fn measure(&mut self, window: &Window) {
        let font_size = px(self.font_size);
        let system = window.text_system();
        self.geometry.char_width = system
            .advance(system.resolve_font(&mono_font()), font_size, '0')
            .map_or(px(self.font_size * 0.6), |advance| advance.width);
        let State::Ready(doc) = &self.state else {
            return;
        };
        let digits = u16::try_from(doc.digits).map_or(f32::from(u16::MAX), f32::from);
        self.geometry.gutter = px(GUTTER_PAD.0 + GUTTER_PAD.1) + self.geometry.char_width * digits;
        let (line, index) = caret_line(doc, self.marked.as_deref());
        self.geometry.caret_x = shape(window, line, font_size).x_for_index(index);
    }

    /// Asks for the syntax spans of the lines on screen unless the last request covers them.
    ///
    /// The lines on screen are worked out from the scroll position rather than from
    /// the list's item callback, because the list also calls that callback for the
    /// single line it measures, which would make requests flip between two ranges.
    fn request_spans(&mut self, window: &Window, cx: &mut Context<'_, Self>) {
        let line_height = f32::from(self.line_height());
        let (top, mut height) = {
            let state = self.scroll.0.borrow();
            let base = &state.base_handle;
            (
                -f32::from(base.offset().y),
                f32::from(base.bounds().size.height),
            )
        };
        // Before the first layout the list has no size; the window bounds it.
        if height <= 0.0 {
            height = f32::from(window.viewport_size().height);
        }
        let State::Ready(doc) = &mut self.state else {
            return;
        };
        let Some(highlighter) = &doc.highlighter else {
            return;
        };
        let visible = lines::visible(top, height, line_height, doc.line_count());
        let Some((seq, asked)) = doc.painting.want(&visible, doc.line_count()) else {
            return;
        };
        let highlighter = Arc::clone(highlighter);
        let task = cx
            .background_executor()
            .spawn(async move { highlighter.spans(seq, asked.start, asked.end.saturating_sub(1)) });
        cx.spawn(async move |this, cx| {
            let spans = task.await;
            drop(this.update(cx, |this, cx| this.painted(spans, cx)));
        })
        .detach();
    }

    /// Draws lines `range`.
    fn rows(&self, range: Range<usize>) -> Vec<AnyElement> {
        let State::Ready(doc) = &self.state else {
            return Vec::new();
        };
        let look = RowLook {
            height: self.line_height(),
            digits: doc.digits,
            selection: doc.editing.selection(),
            marked: self.marked.as_deref(),
            caret: (self.focused && self.blink.visible()).then_some(self.geometry.caret_x),
            matches: self.find.as_ref().map(find_bar::FindBar::matches),
            intel: &self.intel,
        };
        range.map(|line| row(doc, line, &look)).collect()
    }

    /// Keeps highlight spans that answer the newest request and redraws once.
    fn painted(&mut self, spans: Spans, cx: &mut Context<'_, Self>) {
        if let State::Ready(doc) = &mut self.state
            && doc.painting.receive(spans)
        {
            cx.notify();
        }
    }

    fn render_lines(&self, doc: &Doc, cx: &mut Context<'_, Self>) -> AnyElement {
        let count = usize::try_from(doc.line_count()).unwrap_or(0);
        let mut list = uniform_list(
            "file-lines",
            count,
            cx.processor(|this, range: Range<usize>, _window, _cx| this.rows(range)),
        );
        // Long lines scroll sideways; the list itself only scrolls vertically.
        list.style().overflow.x = Some(Overflow::Scroll);
        let list = list
            .track_scroll(&self.scroll)
            .with_horizontal_sizing_behavior(ListHorizontalSizingBehavior::Unconstrained)
            .with_width_from_item(Some(doc.longest))
            .flex_1()
            .min_h_0()
            .py(px(LIST_PAD))
            .font_family(mono_family())
            .text_size(px(self.font_size))
            .line_height(self.line_height())
            .text_color(rgb(theme::CODE));
        let view = cx.entity();
        let focus = self.focus.clone();
        let dragging = self.dragging;
        div()
            .flex()
            .flex_col()
            .flex_1()
            .min_h_0()
            .cursor_text()
            .on_mouse_down(MouseButton::Left, cx.listener(Self::mouse_down))
            .on_mouse_move(cx.listener(Self::pointer_moved))
            .on_scroll(cx.listener(|this, _, _, cx| this.dismiss_hover(cx)))
            .child(list)
            .child(
                canvas(
                    |_, _, _| {},
                    move |bounds, (), window, cx| {
                        if dragging {
                            input::track_drag(&view, window);
                        }
                        window.handle_input(
                            &focus,
                            gpui::ElementInputHandler::new(bounds, view),
                            cx,
                        );
                    },
                )
                .size_0(),
            )
            .into_any_element()
    }

    fn render_header(&self, cx: &mut Context<'_, Self>) -> impl IntoElement + use<> {
        let doc = match &self.state {
            State::Ready(doc) => Some(doc),
            State::Loading { .. } | State::Failed(_) => None,
        };
        let plain = doc.is_some_and(|doc| doc.highlighter.is_none());
        let read_only = doc.is_none_or(|doc| doc.sync.read_only());
        let status = doc.and_then(|doc| save_status(doc.sync.save_state()));
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap_2()
            .px_3()
            .py_1()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .text_xs()
            .text_color(rgb(theme::MUTED))
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .truncate()
                    .child(SharedString::from(self.path.clone())),
            )
            .children(self.lsp_note())
            .children(self.problem_counts(cx))
            .children(
                status.map(|(words, color)| div().flex_none().text_color(rgb(color)).child(words)),
            )
            .children(plain.then(|| badge(text::editor::PLAIN_TEXT.get())))
            .children(read_only.then(|| badge(text::editor::READ_ONLY.get())))
    }
}

impl Render for FileView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        self.font_size = terminal_font_size(cx);
        self.focused = self.focus.is_focused(window);
        self.measure(window);
        self.request_spans(window, cx);
        let _changed = self.refresh_find(cx);
        self.reveal_sideways(window);
        let (mut notices, body) = match &self.state {
            State::Loading { .. } => (Vec::new(), hint(text::editor::OPENING.get().to_owned())),
            State::Failed(reason) => (Vec::new(), hint(reason.clone())),
            State::Ready(doc) => (notices::render(doc, cx), self.render_lines(doc, cx)),
        };
        notices.extend(self.lsp_notice(cx));
        let popups = self.render_popups(window, cx);
        div()
            .flex()
            .flex_col()
            .size_full()
            .min_h_0()
            .bg(rgb(theme::BG))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .child(self.render_header(cx))
            .children(self.render_find(cx))
            .children(self.render_problems(cx))
            .children(notices)
            .child(body)
            .children(popups)
    }
}

impl Drop for FileView {
    fn drop(&mut self) {
        self.life.closed.store(true, Ordering::SeqCst);
        for id in self.intel.cancel_all() {
            let client = Arc::clone(&self.client);
            self.executor
                .spawn(async move { lsp::cancel(&client, id) })
                .detach();
        }
        if self.life.opened.load(Ordering::SeqCst) {
            let (client, path) = (Arc::clone(&self.client), std::mem::take(&mut self.path));
            self.executor
                .spawn(async move { close(&client, path) })
                .detach();
        }
    }
}

/// Opens `path`; closes it again at once when the view went away meanwhile.
fn open(client: &Client, path: &str, life: &Life) -> State {
    let params = DocPathParams {
        path: path.to_owned(),
    };
    match client.call_with_timeout::<_, DocOpenResult>(DOC_OPEN, &params, OPEN_TIMEOUT) {
        Ok(opened) => {
            life.opened.store(true, Ordering::SeqCst);
            if life.closed.load(Ordering::SeqCst) {
                close(client, params.path);
                return State::Loading { missed: false };
            }
            State::Ready(Box::new(Doc::new(path, opened)))
        }
        Err(error) => State::Failed(open_error(&error)),
    }
}

/// Closes `path` for this connection; a failure leaves it to the daemon's disconnect cleanup.
fn close(client: &Client, path: String) {
    drop(client.call_with_timeout::<_, Empty>(DOC_CLOSE, &DocPathParams { path }, CLOSE_TIMEOUT));
}

/// Words for a `doc.open` failure.
fn open_error(error: &ClientError) -> String {
    match error.document_disk_status() {
        Some(DocDiskStatus::Binary) => return text::editor::BINARY.get().to_owned(),
        Some(DocDiskStatus::TooLarge {
            size_bytes,
            limit_bytes,
        }) => return text::editor::too_large(size_bytes, limit_bytes),
        None => {}
    }
    let code = match error {
        ClientError::Rpc(rpc) => rpc.message.as_str(),
        _ => "",
    };
    match code {
        FS_TOO_LARGE => text::editor::TOO_LARGE.get().to_owned(),
        NOT_FOUND => text::editor::NOT_FOUND.get().to_owned(),
        FS_FORBIDDEN => text::editor::FORBIDDEN.get().to_owned(),
        _ => text::editor::open_failed(git_panel::error_text(error)),
    }
}

/// Words and color for where the last save stands, or `None` when there is nothing to say.
fn save_status(state: &SaveState) -> Option<(String, u32)> {
    let amber = |words: &str| (words.to_owned(), theme::AMBER);
    Some(match state {
        SaveState::Idle => return None,
        SaveState::Saving => (text::editor::SAVING.get().to_owned(), theme::MUTED),
        SaveState::Saved => (text::editor::SAVED.get().to_owned(), theme::GREEN),
        SaveState::Conflict => amber(text::editor::SAVE_CONFLICT.get()),
        SaveState::Elsewhere => amber(text::editor::SAVE_ELSEWHERE.get()),
        SaveState::Failed(reason) => (text::editor::save_failed(reason), theme::RED_TEXT),
    })
}

/// Returns the app-wide terminal font size, which file lines share.
fn terminal_font_size(cx: &App) -> f32 {
    cx.try_global::<TerminalFont>()
        .map_or(font_size::DEFAULT, |font| font.0)
}

/// Lays out `text` in the code font, to measure positions in a drawn line.
fn shape(window: &Window, text: String, font_size: Pixels) -> ShapedLine {
    let runs = [TextRun {
        len: text.len(),
        font: mono_font(),
        color: rgb(theme::CODE).into(),
        background_color: None,
        underline: None,
        strikethrough: None,
    }];
    window
        .text_system()
        .shape_line(SharedString::from(text), font_size, &runs, None)
}

/// The drawn text of the caret's line, with any composing text, and the caret's byte in it.
fn caret_line(doc: &Doc, marked: Option<&str>) -> (String, usize) {
    let head = doc.editing.selection().head;
    let source = doc.line(head.line);
    let painted = lines::paint_line(source, &[]);
    let at = lines::drawn_col(source, head.col);
    match marked {
        Some(marked) => {
            let (painted, range) = lines::with_marked(painted, at, marked);
            (painted.text, range.end)
        }
        None => (painted.text, at),
    }
}

/// What every drawn line shares.
struct RowLook<'a> {
    height: Pixels,
    digits: usize,
    selection: Selection,
    marked: Option<&'a str>,
    /// Caret position in its line, when the caret is drawn this frame.
    caret: Option<Pixels>,
    /// Matches of the open find bar.
    matches: Option<&'a find::Matches>,
    /// Diagnostics to underline and mark in the gutter.
    intel: &'a lsp::Intel,
}

/// Draws one line: its number, its colored text, the selection, and the caret.
fn row(doc: &Doc, line: usize, look: &RowLook<'_>) -> AnyElement {
    let source = doc.line(line);
    let spans = doc.painting.line(u32::try_from(line).unwrap_or(u32::MAX));
    let mut painted = lines::paint_line(source, spans);
    let head = look.selection.head;
    let mut marks: Vec<(Range<usize>, HighlightStyle)> = Vec::with_capacity(1);
    // Composing text shifts the drawn line, so its matches wait until it commits.
    let composing = look.marked.is_some() && head.line == line;
    if let Some(matches) = look.matches.filter(|_| !composing) {
        found_marks(source, matches.on_line(line), &mut marks);
    }
    if !composing {
        lsp::underline_marks(look.intel, line, source, &mut marks);
    }
    match look.marked {
        Some(marked) if head.line == line => {
            let (with, range) =
                lines::with_marked(painted, lines::drawn_col(source, head.col), marked);
            painted = with;
            marks.push((range, underline()));
        }
        _ => {
            if let Some(range) = selected(source, line, look.selection, &mut painted.text) {
                let style = HighlightStyle {
                    background_color: Some(rgb(theme::SELECTION).into()),
                    ..HighlightStyle::default()
                };
                marks.push((range, style));
            }
        }
    }
    let colors = painted.runs.into_iter().map(|(range, kind)| {
        let style = HighlightStyle {
            color: Some(rgb(theme::syntax(kind)).into()),
            ..HighlightStyle::default()
        };
        (range, style)
    });
    let highlights: Vec<_> = combine_highlights(colors, marks).collect();
    let caret = look.caret.filter(|_| head.line == line).map(|x| {
        div()
            .absolute()
            .top_0()
            .left(x)
            .w(px(CARET_WIDTH))
            .h(look.height)
            .bg(rgb(theme::TEXT))
    });
    let number = format!("{:>width$}", line + 1, width = look.digits);
    let mark = lsp::gutter_mark(look.intel, line).map(|color| {
        div()
            .absolute()
            .left(px(GUTTER_MARK.0))
            .top((look.height - px(GUTTER_MARK.1)) / 2.0)
            .size(px(GUTTER_MARK.1))
            .rounded_full()
            .bg(rgb(color))
    });
    div()
        .flex()
        .h(look.height)
        .whitespace_nowrap()
        .child(
            div()
                .relative()
                .flex_none()
                .pl(px(GUTTER_PAD.0))
                .pr(px(GUTTER_PAD.1))
                .text_color(rgb(theme::GUTTER))
                .child(SharedString::from(number))
                .children(mark),
        )
        .child(
            div()
                .relative()
                .child(
                    StyledText::new(SharedString::from(painted.text)).with_highlights(highlights),
                )
                .children(caret),
        )
        .into_any_element()
}

/// The drawn bytes of `line` inside the selection; a selected line break adds a space to `text`.
fn selected(
    source: &str,
    line: usize,
    selection: Selection,
    text: &mut String,
) -> Option<Range<usize>> {
    let (start, end) = selection.range();
    if start == end || line < start.line || line > end.line {
        return None;
    }
    let from = if line == start.line {
        lines::drawn_col(source, start.col)
    } else {
        0
    };
    let to = if line == end.line {
        lines::drawn_col(source, end.col)
    } else {
        text.push(' ');
        text.len()
    };
    (from < to).then_some(from..to)
}

/// Colors the find matches of a line; the selection drawn after them covers the chosen one.
fn found_marks(
    source: &str,
    found: &[find::Found],
    marks: &mut Vec<(Range<usize>, HighlightStyle)>,
) {
    let style = HighlightStyle {
        background_color: Some(rgb(theme::AMBER_LINE).into()),
        ..HighlightStyle::default()
    };
    marks.extend(found.iter().filter_map(|found| {
        let range = lines::drawn_col(source, found.start)..lines::drawn_col(source, found.end);
        (!range.is_empty()).then_some((range, style))
    }));
}

fn underline() -> HighlightStyle {
    HighlightStyle {
        underline: Some(UnderlineStyle {
            thickness: px(1.0),
            color: None,
            wavy: false,
        }),
        ..HighlightStyle::default()
    }
}

fn badge(label: &'static str) -> impl IntoElement {
    div()
        .flex_none()
        .px_2()
        .rounded_sm()
        .bg(rgb(theme::SURFACE))
        .child(label)
}

fn hint(message: String) -> AnyElement {
    div()
        .p_3()
        .text_sm()
        .text_color(rgb(theme::MUTED))
        .child(message)
        .into_any_element()
}

#[cfg(test)]
mod tests {
    use krill_protocol::errors::FS_BINARY;
    use krill_protocol::rpc::RpcError;

    use super::buffer::Pos;
    use super::*;

    fn rpc(message: &str, data: Option<serde_json::Value>) -> ClientError {
        ClientError::Rpc(RpcError {
            code: -32003,
            message: message.to_owned(),
            data,
        })
    }

    #[test]
    fn open_failures_explain_themselves() {
        assert_eq!(open_error(&rpc(FS_BINARY, None)), text::editor::BINARY.ko);
        let sized =
            serde_json::json!({ "size_bytes": 20 * 1024 * 1024, "limit_bytes": 10 * 1024 * 1024 });
        assert_eq!(
            open_error(&rpc(FS_TOO_LARGE, Some(sized))),
            "파일이 너무 커서 열 수 없어요 (20.0 MB, 최대 10.0 MB)"
        );
        assert_eq!(
            open_error(&rpc(FS_TOO_LARGE, None)),
            text::editor::TOO_LARGE.ko
        );
        assert_eq!(
            open_error(&rpc(NOT_FOUND, None)),
            text::editor::NOT_FOUND.ko
        );
        assert!(open_error(&ClientError::Timeout).starts_with("파일을 열지 못했어요"));
    }

    fn opened(text: &str) -> DocOpenResult {
        serde_json::from_value(serde_json::json!({
            "path": "/r/a.rs",
            "version": 1,
            "text": text,
            "disk_hash": null,
            "dirty": false,
            "lease": null,
            "you": { "conn": "1", "device": "local" },
            "read_only": false,
        }))
        .unwrap()
    }

    #[test]
    fn documents_split_into_lines_and_pick_highlighting() {
        let doc = Doc::new("/r/a.rs", opened("fn main() {}\r\n\tlet 한 = 1;\n"));
        assert_eq!(doc.line_count(), 3);
        assert_eq!(doc.line(0), "fn main() {}");
        assert_eq!(doc.line(1), "\tlet 한 = 1;");
        assert_eq!(doc.line(2), "");
        assert_eq!(doc.line(9), "");
        assert_eq!(doc.digits, 1);
        assert_eq!(doc.longest, 1);
        assert!(doc.highlighter.is_some());
        assert!(doc.sync.disk_status().is_none());
        assert_eq!(doc.canonical, "/r/a.rs");
        // Files without a grammar and files over the limits stay plain.
        assert!(
            Doc::new("/r/notes.unknownext", opened("x"))
                .highlighter
                .is_none()
        );
        let many = "x\n".repeat(usize::try_from(MAX_HIGHLIGHT_LINES).unwrap() + 1);
        let big = Doc::new("/r/big.rs", opened(&many));
        assert!(big.highlighter.is_none());
        assert_eq!(big.digits, 5);
    }

    #[test]
    fn a_ten_thousand_line_file_highlights_only_the_asked_lines() {
        let source = "fn f() -> u32 { 1 }\n".repeat(10_000);
        let mut doc = Doc::new("/r/long.rs", opened(&source));
        assert_eq!(doc.line_count(), 10_001);
        let (seq, lines) = doc
            .painting
            .want(&(5_000..5_040), doc.line_count())
            .unwrap();
        let spans = doc
            .highlighter
            .as_ref()
            .unwrap()
            .spans(seq, lines.start, lines.end - 1);
        assert_eq!(spans.lines.len(), 120);
        assert!(doc.painting.receive(spans));
        assert_ne!(doc.painting.line(5_000), []);
        assert_eq!(doc.painting.line(100), []);
    }

    #[test]
    fn edits_reach_the_highlighter_incrementally() {
        let mut doc = Doc::new("/r/a.rs", opened("fn a() {}\n"));
        doc.editing.place(Pos::new(1, 0), false);
        let changes = doc.editing.insert(
            "let s = \"x\";",
            history::EditKind::Other,
            std::time::Instant::now(),
        );
        doc.changed(&changes);
        assert_eq!(doc.line_count(), 2);
        let (seq, lines) = doc.painting.want(&(0..2), doc.line_count()).unwrap();
        let spans = doc
            .highlighter
            .as_ref()
            .unwrap()
            .spans(seq, lines.start, lines.end - 1);
        assert_eq!(spans.version, 1);
        assert!(doc.painting.receive(spans));
        // The new line is colored: `let` is a keyword.
        assert_ne!(doc.painting.line(1), []);
        doc.reset("plain".to_owned());
        assert_eq!(doc.line(0), "plain");
        assert_eq!(doc.highlight_version, 2);
    }

    #[test]
    fn selections_mark_drawn_bytes_and_line_breaks() {
        let selection = Selection {
            anchor: Pos::new(0, 1),
            head: Pos::new(2, 1),
            goal: None,
        };
        // The text passed in is the drawn one, with the tab expanded.
        let mut first = "    ab".to_owned();
        assert_eq!(selected("\tab", 0, selection, &mut first), Some(4..7));
        assert_eq!(first, "    ab ");
        let mut middle = String::new();
        assert_eq!(selected("", 1, selection, &mut middle), Some(0..1));
        let mut last = "xyz".to_owned();
        assert_eq!(selected("xyz", 2, selection, &mut last), Some(0..1));
        assert_eq!(last, "xyz");
        let mut outside = "q".to_owned();
        assert_eq!(selected("q", 3, selection, &mut outside), None);
    }
}
