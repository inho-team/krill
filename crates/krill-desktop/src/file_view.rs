//! File viewer: one daemon document shown read-only with line numbers and syntax colors.
//!
//! The document is opened with `doc.open` when the view is made and closed with
//! `doc.close` when it is dropped. Only the lines on screen are drawn, and syntax
//! spans are asked for those lines (with a margin) only when the visible range
//! leaves the lines already asked for, so scrolling within them costs no request.

mod lines;

use std::ops::Range;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use gpui::{
    AnyElement, App, BackgroundExecutor, Context, HighlightStyle, IntoElement,
    ListHorizontalSizingBehavior, Overflow, Pixels, Render, SharedString, StyledText, Subscription,
    UniformListScrollHandle, Window, div, prelude::*, px, rgb, uniform_list,
};
use krill_client::{Client, ClientError};
use krill_editor::highlight::{Highlighter, MAX_HIGHLIGHT_BYTES, MAX_HIGHLIGHT_LINES, Spans};
use krill_protocol::api::Empty;
use krill_protocol::editor::{DOC_CLOSE, DOC_OPEN, DocDiskStatus, DocOpenResult, DocPathParams};
use krill_protocol::errors::{FS_FORBIDDEN, FS_TOO_LARGE, NOT_FOUND};
use krill_protocol::text::LineIndex;

use crate::font_size::{self, TerminalFont};
use crate::git_panel;
use crate::terminal_view::mono_family;
use crate::text;
use crate::theme;

use self::lines::{MAX_LINE_BYTES, Painting};

/// How long `doc.open` may take; a large file crosses the connection once.
const OPEN_TIMEOUT: Duration = Duration::from_secs(30);
/// How long `doc.close` may take.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(10);
/// Line height as a multiple of the font size, as terminals use.
const LINE_HEIGHT: f32 = 1.35;

/// Whether the daemon has the document open for this view and whether the view is gone.
///
/// Both sides check the other's flag after setting their own, so an open that
/// finishes after the view was dropped is still closed.
#[derive(Debug, Default)]
struct Life {
    opened: AtomicBool,
    closed: AtomicBool,
}

/// What the viewer shows.
enum State {
    Loading,
    Ready(Box<Doc>),
    Failed(String),
}

/// An opened document split into lines.
struct Doc {
    text: String,
    lines: LineIndex,
    line_count: u32,
    /// Width of the line number column, in digits.
    digits: usize,
    /// Line that sets the scroll width: the longest one drawn.
    longest: usize,
    /// Why the text shown is not what is on disk.
    notice: Option<String>,
    /// `None` for files without a grammar or over the highlight limits.
    highlighter: Option<Arc<Highlighter>>,
    painting: Painting,
}

impl Doc {
    /// Splits the opened text into lines and prepares highlighting when the file allows it.
    fn new(path: &str, opened: DocOpenResult) -> Self {
        let text = opened.text;
        let lines = LineIndex::new(&text);
        let line_count = lines.line_count();
        let highlightable = text.len() <= MAX_HIGHLIGHT_BYTES && line_count <= MAX_HIGHLIGHT_LINES;
        let highlighter = highlightable
            .then(|| Highlighter::for_path(path, text.clone()))
            .flatten()
            .map(Arc::new);
        let longest = (0..line_count)
            .max_by_key(|line| {
                lines
                    .line_span(&text, *line)
                    .map_or(0, |span| span.len().min(MAX_LINE_BYTES))
            })
            .and_then(|line| usize::try_from(line).ok())
            .unwrap_or(0);
        let notice = opened.disk_status.map(|status| match status {
            DocDiskStatus::Binary => text::editor::DISK_BINARY.get().to_owned(),
            DocDiskStatus::TooLarge { size_bytes, .. } => text::editor::disk_too_large(size_bytes),
        });
        Self {
            digits: line_count.to_string().len(),
            text,
            lines,
            line_count,
            longest,
            notice,
            highlighter,
            painting: Painting::default(),
        }
    }

    /// The text of `line` without its line break.
    fn line(&self, line: u32) -> &str {
        self.lines
            .line_span(&self.text, line)
            .and_then(|span| self.text.get(span))
            .unwrap_or_default()
    }
}

/// A read-only view of one file on the daemon's machine.
pub struct FileView {
    client: Arc<Client>,
    executor: BackgroundExecutor,
    path: String,
    state: State,
    life: Arc<Life>,
    scroll: UniformListScrollHandle,
    font_size: f32,
    _font: Subscription,
}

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
            drop(this.update(cx, |this, cx| {
                this.state = state;
                cx.notify();
            }));
        })
        .detach();
        let font = cx.observe_global::<TerminalFont>(|_, cx| cx.notify());
        Self {
            client,
            executor,
            path,
            state: State::Loading,
            life,
            scroll: UniformListScrollHandle::new(),
            font_size: font_size::DEFAULT,
            _font: font,
        }
    }

    fn line_height(&self) -> Pixels {
        px(self.font_size * LINE_HEIGHT)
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
        let visible = lines::visible(top, height, line_height, doc.line_count);
        let Some((seq, asked)) = doc.painting.want(&visible, doc.line_count) else {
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
        let height = self.line_height();
        range
            .filter_map(|index| u32::try_from(index).ok())
            .map(|line| row(doc, line, height))
            .collect()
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
        let count = usize::try_from(doc.line_count).unwrap_or(0);
        let mut list = uniform_list(
            "file-lines",
            count,
            cx.processor(|this, range: Range<usize>, _window, _cx| this.rows(range)),
        );
        // Long lines scroll sideways; the list itself only scrolls vertically.
        list.style().overflow.x = Some(Overflow::Scroll);
        list.track_scroll(&self.scroll)
            .with_horizontal_sizing_behavior(ListHorizontalSizingBehavior::Unconstrained)
            .with_width_from_item(Some(doc.longest))
            .flex_1()
            .min_h_0()
            .py_1()
            .font_family(mono_family())
            .text_size(px(self.font_size))
            .line_height(self.line_height())
            .text_color(rgb(theme::CODE))
            .into_any_element()
    }

    fn render_header(&self) -> impl IntoElement + use<> {
        let plain = matches!(&self.state, State::Ready(doc) if doc.highlighter.is_none());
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
            .children(plain.then(|| badge(text::editor::PLAIN_TEXT.get())))
            .child(badge(text::editor::READ_ONLY.get()))
    }
}

impl Render for FileView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        self.font_size = terminal_font_size(cx);
        self.request_spans(window, cx);
        let (notice, body) = match &self.state {
            State::Loading => (None, hint(text::editor::OPENING.get().to_owned())),
            State::Failed(reason) => (None, hint(reason.clone())),
            State::Ready(doc) => (doc.notice.clone(), self.render_lines(doc, cx)),
        };
        div()
            .flex()
            .flex_col()
            .size_full()
            .min_h_0()
            .bg(rgb(theme::BG))
            .child(self.render_header())
            .children(notice.map(|notice| {
                div()
                    .px_3()
                    .py_1()
                    .text_xs()
                    .bg(rgb(theme::TAG_AMBER))
                    .text_color(rgb(theme::AMBER))
                    .child(notice)
            }))
            .child(body)
    }
}

impl Drop for FileView {
    fn drop(&mut self) {
        self.life.closed.store(true, Ordering::SeqCst);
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
                return State::Loading;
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

/// Returns the app-wide terminal font size, which file lines share.
fn terminal_font_size(cx: &App) -> f32 {
    cx.try_global::<TerminalFont>()
        .map_or(font_size::DEFAULT, |font| font.0)
}

/// Draws one line: its number and its colored text.
fn row(doc: &Doc, line: u32, height: Pixels) -> AnyElement {
    let painted = lines::paint_line(doc.line(line), doc.painting.line(line));
    let highlights: Vec<(Range<usize>, HighlightStyle)> = painted
        .runs
        .into_iter()
        .map(|(range, kind)| {
            let style = HighlightStyle {
                color: Some(rgb(theme::syntax(kind)).into()),
                ..HighlightStyle::default()
            };
            (range, style)
        })
        .collect();
    let number = format!("{:>width$}", line + 1, width = doc.digits);
    div()
        .flex()
        .h(height)
        .whitespace_nowrap()
        .child(
            div()
                .flex_none()
                .pl_3()
                .pr_4()
                .text_color(rgb(theme::GUTTER))
                .child(SharedString::from(number)),
        )
        .child(StyledText::new(SharedString::from(painted.text)).with_highlights(highlights))
        .into_any_element()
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
        assert_eq!(doc.line_count, 3);
        assert_eq!(doc.line(0), "fn main() {}");
        assert_eq!(doc.line(1), "\tlet 한 = 1;");
        assert_eq!(doc.line(2), "");
        assert_eq!(doc.line(9), "");
        assert_eq!(doc.digits, 1);
        assert_eq!(doc.longest, 1);
        assert!(doc.highlighter.is_some());
        assert!(doc.notice.is_none());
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
        assert_eq!(doc.line_count, 10_001);
        let (seq, lines) = doc.painting.want(&(5_000..5_040), doc.line_count).unwrap();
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
}
