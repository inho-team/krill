//! gpui view of one attached daemon terminal.

mod input;

use std::ops::Range;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use futures::StreamExt;
use futures::channel::mpsc::UnboundedReceiver;
use gpui::{
    App, AsyncApp, Bounds, Context, DispatchPhase, ElementInputHandler, Entity, EntityInputHandler,
    FocusHandle, Font, FontWeight, Hsla, IntoElement, MouseButton, MouseMoveEvent, MouseUpEvent,
    Pixels, Render, ShapedLine, SharedString, Subscription, Task, TextAlign, TextRun,
    UTF16Selection, WeakEntity, Window, canvas, div, fill, font, point, prelude::*, px, rgb, size,
};
use krill_client::Client;
use krill_client::attach::Stream;
use krill_protocol::api::TermId;

use crate::daemon::DesktopError;
use crate::feed::{self, Feed, FeedState};
use crate::font_size::{self, TerminalFont};
use crate::grid::color::{BACKGROUND, FOREGROUND, Rgb};
use crate::grid::selection::Selection;
use crate::grid::{Run, TermGrid};
use crate::input::Writer;
use crate::metrics;
use crate::text;
use crate::wheel::WheelState;

/// Opacity of the selection highlight drawn over cell backgrounds.
const SELECTION_ALPHA: f32 = 0.28;
const LINE_HEIGHT: f32 = 1.35;
const START_COLS: u16 = 80;
const START_ROWS: u16 = 24;

/// The fixed-width font terminals and code are drawn with.
pub(crate) fn mono_font() -> Font {
    font(mono_family())
}

/// Family of the fixed-width font terminals and patches are drawn with.
pub(crate) const fn mono_family() -> &'static str {
    if cfg!(target_os = "macos") {
        "Menlo"
    } else if cfg!(windows) {
        "Consolas"
    } else {
        "monospace"
    }
}

fn hsla(color: Rgb) -> Hsla {
    rgb(color.0).into()
}

/// Returns the app-wide terminal font size, or the default before one is set.
fn terminal_font_size(cx: &App) -> f32 {
    cx.try_global::<TerminalFont>()
        .map_or(font_size::DEFAULT, |font| font.0)
}

/// Cell size measured for one font size.
#[derive(Clone, Copy)]
struct Cell {
    width: Pixels,
    height: Pixels,
    font_size: Pixels,
}

/// One attached terminal: draws its screen and sends keys and IME text to it.
pub struct TerminalView {
    stream: Detach,
    feed: Feed,
    focus: FocusHandle,
    marked: Option<String>,
    cell: Option<Cell>,
    grid_size: (u16, u16),
    writer: Writer,
    queue_error: Option<String>,
    /// Pane bounds from the last layout, for mapping the pointer to cells.
    bounds: Option<Bounds<Pixels>>,
    selection: Option<Selection>,
    /// [`TermGrid::generation`] when the selection started; another value means its lines are gone.
    selection_generation: u64,
    /// Whether the left button went down in this pane and is still held.
    dragging: bool,
    wheel: WheelState,
    _redraw: Task<()>,
    _font: Subscription,
}

/// An attached terminal whose output is already flowing into a screen grid.
///
/// Dropping it unused detaches the stream, so the reader thread ends even if the
/// terminal prints nothing more.
pub struct Attachment {
    stream: Detach,
    feed: Feed,
    writer: Writer,
    changes: UnboundedReceiver<()>,
}

/// Owns the attached stream and detaches it once, when the owner goes away.
///
/// It moves from an [`Attachment`] into its [`TerminalView`], so exactly one of them detaches.
struct Detach(Arc<Stream>);

impl Drop for Detach {
    fn drop(&mut self) {
        // Detaching wakes the reader thread so it can end.
        drop(self.0.detach());
    }
}

/// Attaches terminal `id` and starts its reader thread.
///
/// # Errors
/// Returns [`DesktopError::Attach`] when the terminal cannot be attached or
/// its reader thread cannot start.
pub fn attach(client: &Client, id: TermId) -> Result<Attachment, DesktopError> {
    let stream = Arc::new(
        Stream::open(client, id, START_COLS, START_ROWS)
            .map_err(|error| DesktopError::Attach(error.to_string()))?,
    );
    let grid = Arc::new(Mutex::new(TermGrid::new(START_ROWS, START_COLS)));
    let (notify, changes) = futures::channel::mpsc::unbounded();
    let feed = feed::start(Arc::clone(&stream), grid, notify.clone())
        .map_err(|error| DesktopError::Attach(error.to_string()))?;
    let writer = crate::input::start(Arc::clone(&stream), notify)
        .map_err(|error| DesktopError::Attach(error.to_string()))?;
    Ok(Attachment {
        stream: Detach(stream),
        feed,
        writer,
        changes,
    })
}

impl Attachment {
    /// Returns the screen grid and stream state the reader thread updates.
    #[must_use]
    pub fn feed(&self) -> &Feed {
        &self.feed
    }
}

impl TerminalView {
    /// Shows `attachment` and redraws whenever output arrives.
    pub fn new(attachment: Attachment, cx: &mut Context<'_, Self>) -> Self {
        let Attachment {
            stream,
            feed,
            writer,
            changes,
        } = attachment;
        let redraw = cx.spawn(async move |this, cx| redraw_on_change(this, changes, cx).await);
        let font = cx.observe_global::<TerminalFont>(|_, cx| cx.notify());
        Self {
            stream,
            feed,
            focus: cx.focus_handle(),
            marked: None,
            cell: None,
            grid_size: (START_COLS, START_ROWS),
            writer,
            queue_error: None,
            bounds: None,
            selection: None,
            selection_generation: 0,
            dragging: false,
            wheel: WheelState::default(),
            _redraw: redraw,
            _font: font,
        }
    }

    /// Gives keyboard focus to the terminal.
    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        self.focus.focus(window, cx);
    }

    fn ended(&self) -> Option<String> {
        match &*self
            .feed
            .state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
        {
            FeedState::Live => None,
            FeedState::Ended(reason) => Some(reason.clone()),
        }
    }

    fn send(&mut self, bytes: &[u8], cx: &mut Context<'_, Self>) {
        let error = self.writer.send(bytes.to_vec()).err();
        if error != self.queue_error {
            self.queue_error = error;
            cx.notify();
        }
    }

    fn grid(&self) -> MutexGuard<'_, TermGrid> {
        self.feed
            .grid
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Returns the cell size for `size`, measuring again when the font size changed.
    fn cell(&mut self, window: &Window, size: f32) -> Cell {
        let font_size = px(size);
        if let Some(cell) = self.cell
            && cell.font_size == font_size
        {
            return cell;
        }
        let text = window.text_system();
        let width = text
            .advance(text.resolve_font(&mono_font()), font_size, 'm')
            .map_or(px(size * 0.6), |advance| advance.width);
        let cell = Cell {
            width,
            height: px((size * LINE_HEIGHT).round()),
            font_size,
        };
        self.cell = Some(cell);
        cell
    }

    fn fit(&mut self, bounds: Bounds<Pixels>, cell: Cell) {
        self.bounds = Some(bounds);
        let (cols, rows) = metrics::grid_size(
            f32::from(bounds.size.width),
            f32::from(bounds.size.height),
            f32::from(cell.width),
            f32::from(cell.height),
        );
        if (cols, rows) == self.grid_size {
            return;
        }
        self.grid_size = (cols, rows);
        // Rows rewrap on resize, so selected line numbers no longer match.
        self.selection = None;
        self.grid().resize(rows, cols);
        // A failed resize leaves the old size; the next layout tries again.
        if self.stream.0.resize(cols, rows).is_err() {
            self.grid_size = (0, 0);
        }
    }

    fn cursor_bounds(&self, origin: gpui::Point<Pixels>) -> Option<Bounds<Pixels>> {
        let cell = self.cell?;
        let (row, col) = self.grid().cursor()?;
        Some(Bounds::new(
            point(
                origin.x + cell.width * f32::from(col),
                origin.y + cell.height * f32::from(row),
            ),
            size(cell.width, cell.height),
        ))
    }
}

async fn redraw_on_change(
    view: WeakEntity<TerminalView>,
    mut changes: UnboundedReceiver<()>,
    cx: &mut AsyncApp,
) {
    while changes.next().await.is_some() {
        // Draw once for a burst of output instead of once per batch.
        while changes.try_recv().is_ok() {}
        if view.update(cx, |_, cx| cx.notify()).is_err() {
            break;
        }
    }
}

struct Frame {
    lines: Vec<Vec<Run>>,
    cursor: Option<(u16, u16)>,
    marked: Option<String>,
    /// Selected `(row, columns)` ranges of the view.
    spans: Vec<(u16, Range<u16>)>,
    cell: Cell,
}

fn paint_frame(bounds: Bounds<Pixels>, frame: &Frame, window: &mut Window, cx: &mut App) {
    let origin = bounds.origin;
    let cell = frame.cell;
    for (row, runs) in (0u16..).zip(&frame.lines) {
        for run in runs.iter().filter(|run| run.bg != BACKGROUND) {
            window.paint_quad(fill(
                cell_bounds(origin, cell, (row, run.col), run.cells),
                hsla(run.bg),
            ));
        }
    }
    let mut highlight = hsla(FOREGROUND);
    highlight.a = SELECTION_ALPHA;
    for (row, cols) in &frame.spans {
        let width = cols.end.saturating_sub(cols.start);
        window.paint_quad(fill(
            cell_bounds(origin, cell, (*row, cols.start), width),
            highlight,
        ));
    }
    let base = mono_font();
    for (row, runs) in (0u16..).zip(&frame.lines) {
        for run in runs.iter().filter(|run| !run.text.trim().is_empty()) {
            let run_font = if run.bold {
                Font {
                    weight: FontWeight::BOLD,
                    ..base.clone()
                }
            } else {
                base.clone()
            };
            let place = Place {
                origin: cell_bounds(origin, cell, (row, run.col), 1).origin,
                line_height: cell.height,
                font_size: cell.font_size,
                wide: run.wide().then(|| cell.width * 2.0),
            };
            paint_text(&run.text, (run_font, hsla(run.fg)), &place, window, cx);
        }
    }
    if let Some((row, col)) = frame.cursor {
        let at = cell_bounds(origin, cell, (row, col), 1).origin;
        if let Some(marked) = &frame.marked {
            paint_marked(marked, at, cell, window, cx);
        } else {
            let mut block = hsla(FOREGROUND);
            block.a = 0.55;
            window.paint_quad(fill(Bounds::new(at, size(cell.width, cell.height)), block));
        }
    }
}

/// Returns the bounds of `cells` cells starting at `(row, col)`.
fn cell_bounds(
    origin: gpui::Point<Pixels>,
    cell: Cell,
    (row, col): (u16, u16),
    cells: u16,
) -> Bounds<Pixels> {
    Bounds::new(
        point(
            origin.x + cell.width * f32::from(col),
            origin.y + cell.height * f32::from(row),
        ),
        size(cell.width * f32::from(cells), cell.height),
    )
}

/// Draws IME composing text at the cursor, underlined.
fn paint_marked(
    marked: &str,
    origin: gpui::Point<Pixels>,
    cell: Cell,
    window: &mut Window,
    cx: &mut App,
) {
    let base = mono_font();
    let chars = u16::try_from(marked.chars().count()).unwrap_or(u16::MAX);
    let width = cell.width * 2.0 * f32::from(chars);
    window.paint_quad(fill(
        Bounds::new(origin, size(width, cell.height)),
        hsla(BACKGROUND),
    ));
    // Composing text is CJK, so each character takes two cells.
    let mut x = origin.x;
    for ch in marked.chars() {
        let place = Place {
            origin: point(x, origin.y),
            line_height: cell.height,
            font_size: cell.font_size,
            wide: Some(cell.width * 2.0),
        };
        let text = ch.to_string();
        paint_text(&text, (base.clone(), hsla(FOREGROUND)), &place, window, cx);
        x += cell.width * 2.0;
    }
    window.paint_quad(fill(
        Bounds::new(
            point(origin.x, origin.y + cell.height - px(1.0)),
            size(width, px(1.0)),
        ),
        hsla(FOREGROUND),
    ));
}

/// Where a text run is drawn.
struct Place {
    origin: gpui::Point<Pixels>,
    line_height: Pixels,
    font_size: Pixels,
    /// Slot width for a wide character, which is enlarged and centered to fill it.
    wide: Option<Pixels>,
}

fn shape(
    text: &str,
    (run_font, color): (Font, Hsla),
    font_size: Pixels,
    window: &Window,
) -> ShapedLine {
    let runs = [TextRun {
        len: text.len(),
        font: run_font,
        color,
        background_color: None,
        underline: None,
        strikethrough: None,
    }];
    window
        .text_system()
        .shape_line(SharedString::from(text.to_owned()), font_size, &runs, None)
}

fn paint_text(text: &str, style: (Font, Hsla), place: &Place, window: &mut Window, cx: &mut App) {
    let mut line = shape(text, style.clone(), place.font_size, window);
    let mut origin = place.origin;
    if let Some(slot) = place.wide {
        // Fallback CJK fonts are narrower than two monospace cells; without
        // this, wide characters drift left and leave a gap after each one.
        let scale = metrics::wide_scale(f32::from(line.width()), f32::from(slot));
        if scale > 1.0 {
            line = shape(text, style, place.font_size * scale, window);
        }
        origin.x += px(metrics::centered(f32::from(slot), f32::from(line.width())));
    }
    // A glyph that fails to paint leaves a gap; the next frame tries again.
    drop(line.paint(origin, place.line_height, TextAlign::Left, None, window, cx));
}

impl TerminalView {
    /// Fits the grid to the laid-out `bounds` and returns the selected ranges to draw.
    fn layout(&mut self, bounds: Bounds<Pixels>, cell: Cell) -> Vec<(u16, Range<u16>)> {
        // Fitting first clears a selection the new size invalidates.
        self.fit(bounds, cell);
        self.spans()
    }

    /// Returns the selected ranges of the current view.
    fn spans(&self) -> Vec<(u16, Range<u16>)> {
        let mut grid = self.grid();
        input::shown(input::live(
            self.selection,
            self.selection_generation,
            &grid,
        ))
        .map_or_else(Vec::new, |selection| grid.selected_spans(&selection))
    }
}

/// Follows a drag that started in `view` anywhere in the window until the button is released.
fn track_drag(view: &Entity<TerminalView>, window: &mut Window) {
    let moved = view.clone();
    window.on_mouse_event(move |event: &MouseMoveEvent, phase, _window, cx| {
        if phase != DispatchPhase::Bubble {
            return;
        }
        moved.update(cx, |this, cx| {
            if event.dragging() {
                this.drag_to(event.position, cx);
            } else {
                // The release happened where no listener saw it.
                this.dragging = false;
            }
        });
    });
    let released = view.clone();
    window.on_mouse_event(move |event: &MouseUpEvent, phase, _window, cx| {
        if phase == DispatchPhase::Bubble && event.button == MouseButton::Left {
            released.update(cx, |this, _| this.dragging = false);
        }
    });
}

impl Render for TerminalView {
    fn render(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let cell = self.cell(window, terminal_font_size(cx));
        let live = input::live(self.selection, self.selection_generation, &self.grid());
        if live.is_none() {
            self.selection = None;
        }
        let ended = self.ended();
        let view = cx.entity();
        let grid = Arc::clone(&self.feed.grid);
        let marked = self.marked.clone();
        let focus = self.focus.clone();
        let dragging = self.dragging;
        let show_cursor = ended.is_none() && focus.is_focused(window);
        let notice = ended
            .map(text::shell::terminal_ended)
            .or_else(|| self.queue_error.clone())
            .or_else(|| self.writer.error());
        div()
            .flex()
            .flex_col()
            .size_full()
            .bg(hsla(BACKGROUND))
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key_down))
            .on_mouse_down(MouseButton::Left, cx.listener(Self::mouse_down))
            .on_scroll(cx.listener(Self::scroll_wheel))
            .child(
                canvas(
                    {
                        let view = view.clone();
                        move |bounds, _window, cx| {
                            view.update(cx, |this, _| this.layout(bounds, cell))
                        }
                    },
                    move |bounds, spans, window, cx| {
                        let frame = {
                            let grid = grid.lock().unwrap_or_else(PoisonError::into_inner);
                            Frame {
                                lines: grid.lines(),
                                cursor: grid.cursor().filter(|_| show_cursor),
                                marked,
                                spans,
                                cell,
                            }
                        };
                        paint_frame(bounds, &frame, window, cx);
                        if dragging {
                            track_drag(&view, window);
                        }
                        window.handle_input(&focus, ElementInputHandler::new(bounds, view), cx);
                    },
                )
                .flex_1()
                .m_1(),
            )
            .children(notice.map(|text| {
                div()
                    .px_2()
                    .py_1()
                    .bg(rgb(crate::theme::RED_BG))
                    .text_color(hsla(FOREGROUND))
                    .child(text)
            }))
    }
}

impl EntityInputHandler for TerminalView {
    fn text_for_range(
        &mut self,
        range: Range<usize>,
        adjusted: &mut Option<Range<usize>>,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<String> {
        let units: Vec<u16> = self
            .marked
            .as_deref()
            .unwrap_or_default()
            .encode_utf16()
            .collect();
        let end = range.end.min(units.len());
        let start = range.start.min(end);
        *adjusted = Some(start..end);
        String::from_utf16(units.get(start..end)?).ok()
    }

    fn selected_text_range(
        &mut self,
        _ignore_disabled_input: bool,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<UTF16Selection> {
        let len = self
            .marked
            .as_deref()
            .map_or(0, |text| text.encode_utf16().count());
        Some(UTF16Selection {
            range: len..len,
            reversed: false,
        })
    }

    fn marked_text_range(
        &self,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<Range<usize>> {
        self.marked
            .as_deref()
            .map(|text| 0..text.encode_utf16().count())
    }

    fn unmark_text(&mut self, _window: &mut Window, cx: &mut Context<'_, Self>) {
        self.marked = None;
        cx.notify();
    }

    fn replace_text_in_range(
        &mut self,
        _range: Option<Range<usize>>,
        text: &str,
        _window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.marked = None;
        if !text.is_empty() && self.ended().is_none() {
            self.send_input(text.as_bytes(), cx);
        }
        cx.notify();
    }

    fn replace_and_mark_text_in_range(
        &mut self,
        _range: Option<Range<usize>>,
        text: &str,
        _selected: Option<Range<usize>>,
        _window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.marked = (!text.is_empty()).then(|| text.to_owned());
        cx.notify();
    }

    fn bounds_for_range(
        &mut self,
        _range: Range<usize>,
        element: Bounds<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<Bounds<Pixels>> {
        self.cursor_bounds(element.origin)
    }

    fn character_index_for_point(
        &mut self,
        _point: gpui::Point<Pixels>,
        _window: &mut Window,
        _cx: &mut Context<'_, Self>,
    ) -> Option<usize> {
        None
    }
}
