//! Split tree layout and divider dragging.

use gpui::{
    AnyElement, Context, DragMoveEvent, EmptyView, MouseButton, MouseUpEvent, SharedString, Window,
    canvas, div, prelude::*, px, relative, rgb,
};
use krill_client::layout::PanePath;
use krill_protocol::api::TermId;
use krill_protocol::layout::{Node, SplitDir};

use crate::pane::{self, Pane};
use crate::workspace::Workspace;

/// Lowest split ratio a divider can be dragged to.
const MIN_RATIO: f32 = 0.1;
/// Highest split ratio a divider can be dragged to.
const MAX_RATIO: f32 = 0.9;
/// Thickness of the grab area around a divider.
const DIVIDER: f32 = 6.0;
const DIVIDER_HOVER: u32 = 0x0034_3740;

/// An axis-aligned rectangle in window pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    /// Left edge.
    pub x: f32,
    /// Top edge.
    pub y: f32,
    /// Width.
    pub width: f32,
    /// Height.
    pub height: f32,
}

/// Splits `rect` into the `a` and `b` parts of a split with `ratio` along `dir`.
#[must_use]
pub fn split_bounds(rect: Rect, dir: SplitDir, ratio: f32) -> (Rect, Rect) {
    match dir {
        SplitDir::Row => {
            let first = rect.width * ratio;
            (
                Rect {
                    width: first,
                    ..rect
                },
                Rect {
                    x: rect.x + first,
                    width: rect.width - first,
                    ..rect
                },
            )
        }
        SplitDir::Column => {
            let first = rect.height * ratio;
            (
                Rect {
                    height: first,
                    ..rect
                },
                Rect {
                    y: rect.y + first,
                    height: rect.height - first,
                    ..rect
                },
            )
        }
    }
}

/// Converts a pointer position on a split's axis into a ratio kept within 0.1–0.9.
///
/// Returns `None` when the split has no positive length to divide.
#[must_use]
pub fn drag_ratio(pointer: f32, start: f32, extent: f32) -> Option<f32> {
    if extent.is_nan() || extent <= 0.0 {
        return None;
    }
    let ratio = (pointer - start) / extent;
    (!ratio.is_nan()).then(|| ratio.clamp(MIN_RATIO, MAX_RATIO))
}

/// The divider being dragged: which split of which tab.
#[derive(Clone, Debug)]
pub struct DividerDrag {
    tab: String,
    path: PanePath,
}

/// A split ratio shown in place of the layout's while its divider is dragged or saved.
#[derive(Clone, Debug, PartialEq)]
pub struct RatioOverride {
    /// Tab holding the split.
    pub tab: String,
    /// Path of the split node.
    pub path: PanePath,
    /// Ratio on screen.
    pub ratio: f32,
    /// Whether the ratio is being saved; a new drag starts a fresh override.
    pub saving: bool,
}

/// Builds the drawing state of the pane at a path, given its terminal and on-screen width.
pub type PaneBuilder<'a> = dyn Fn(&PanePath, Option<TermId>, Option<f32>) -> Pane + 'a;

/// What the sheet needs from the workspace to draw one tab.
pub struct Sheet<'a> {
    /// Identifier of the tab being drawn.
    pub tab: &'a str,
    /// Ratio of the divider being dragged, if any.
    pub ratio: Option<&'a RatioOverride>,
    /// Builds the drawing state of the pane at a path, given its terminal and on-screen width.
    pub pane: &'a PaneBuilder<'a>,
}

/// Draws `root` filling its parent and measures it so panes know their widths.
///
/// `size` is the sheet size measured on the previous frame. When `zoomed` names a pane,
/// only that pane is drawn.
pub fn render(
    sheet: &Sheet<'_>,
    root: &Node,
    zoomed: Option<(&PanePath, Option<TermId>)>,
    size: Option<(f32, f32)>,
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    let rect = size.map(|(width, height)| Rect {
        x: 0.0,
        y: 0.0,
        width,
        height,
    });
    let content = match zoomed {
        Some((path, term)) => {
            pane::render((sheet.pane)(path, term, rect.map(|rect| rect.width)), cx)
        }
        None => node(sheet, root, PanePath::new(), rect, cx),
    };
    let workspace = cx.entity();
    div()
        .relative()
        .flex_1()
        .min_w_0()
        .min_h_0()
        .child(content)
        .child(
            canvas(
                move |bounds, _, cx| {
                    let size = (f32::from(bounds.size.width), f32::from(bounds.size.height));
                    workspace.update(cx, |this, cx| this.measure_sheet(size, cx));
                },
                |_, (), _, _| {},
            )
            .absolute()
            .size_full(),
        )
        .into_any_element()
}

fn node(
    sheet: &Sheet<'_>,
    tree: &Node,
    path: PanePath,
    rect: Option<Rect>,
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    match tree {
        Node::Pane { term } => {
            pane::render((sheet.pane)(&path, *term, rect.map(|rect| rect.width)), cx)
        }
        Node::Split { dir, ratio, a, b } => {
            let ratio = sheet
                .ratio
                .filter(|local| local.tab == sheet.tab && local.path == path)
                .map_or(*ratio, |local| local.ratio);
            let parts = rect.map(|rect| split_bounds(rect, *dir, ratio));
            let mut first = path.clone();
            first.push(0);
            let mut second = path.clone();
            second.push(1);
            let a = node(sheet, a, first, parts.map(|(a, _)| a), cx);
            let b = node(sheet, b, second, parts.map(|(_, b)| b), cx);
            split(sheet.tab, path, *dir, ratio, (a, b), cx)
        }
    }
}

fn split(
    tab: &str,
    path: PanePath,
    dir: SplitDir,
    ratio: f32,
    (a, b): (AnyElement, AnyElement),
    cx: &mut Context<'_, Workspace>,
) -> AnyElement {
    let row = dir == SplitDir::Row;
    let part = |child: AnyElement, share: f32| {
        div()
            .flex_none()
            .min_w_0()
            .min_h_0()
            .overflow_hidden()
            .when(row, |part| part.w(relative(share)).h_full())
            .when(!row, |part| part.h(relative(share)).w_full())
            .child(child)
    };
    let key = pane::path_key(&path);
    let drag = DividerDrag {
        tab: tab.to_owned(),
        path: path.clone(),
    };
    let tab = tab.to_owned();
    div()
        .id(SharedString::from(format!("split-{key}")))
        .relative()
        .flex()
        .when(!row, Styled::flex_col)
        .size_full()
        .min_w_0()
        .min_h_0()
        .child(part(a, ratio))
        .child(part(b, 1.0 - ratio))
        .child(divider(&key, dir, ratio, drag, cx))
        .on_drag_move(
            cx.listener(move |this, event: &DragMoveEvent<DividerDrag>, _, cx| {
                let ours = {
                    let drag = event.drag(cx);
                    drag.tab == tab && drag.path == path
                };
                let (pointer, start, extent) = if row {
                    (
                        event.event.position.x,
                        event.bounds.origin.x,
                        event.bounds.size.width,
                    )
                } else {
                    (
                        event.event.position.y,
                        event.bounds.origin.y,
                        event.bounds.size.height,
                    )
                };
                let ratio = drag_ratio(f32::from(pointer), f32::from(start), f32::from(extent));
                if let Some(ratio) = ratio.filter(|_| ours) {
                    this.drag_divider(&tab, &path, ratio, cx);
                }
            }),
        )
        .into_any_element()
}

fn finish(
    workspace: &mut Workspace,
    _: &MouseUpEvent,
    window: &mut Window,
    cx: &mut Context<'_, Workspace>,
) {
    workspace.finish_drag(window, cx);
}

fn divider(
    key: &str,
    dir: SplitDir,
    ratio: f32,
    drag: DividerDrag,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement {
    let row = dir == SplitDir::Row;
    div()
        .id(SharedString::from(format!("divider-{key}")))
        .absolute()
        .when(row, |line| {
            line.top_0()
                .bottom_0()
                .left(relative(ratio))
                .ml(px(-DIVIDER / 2.0))
                .w(px(DIVIDER))
                .cursor_col_resize()
        })
        .when(!row, |line| {
            line.left_0()
                .right_0()
                .top(relative(ratio))
                .mt(px(-DIVIDER / 2.0))
                .h(px(DIVIDER))
                .cursor_row_resize()
        })
        .hover(|line| line.bg(rgb(DIVIDER_HOVER)))
        .on_drag(drag, |_, _, _, cx| cx.new(|_| EmptyView))
        // The drag ends wherever the button is released, on the divider or not.
        .on_mouse_up(MouseButton::Left, cx.listener(finish))
        .on_mouse_up_out(MouseButton::Left, cx.listener(finish))
}

#[cfg(test)]
mod tests {
    use super::*;
    use krill_protocol::layout::SplitDir;

    #[test]
    fn split_bounds_follow_ratio_and_direction() {
        let rect = Rect {
            x: 10.0,
            y: 20.0,
            width: 1000.0,
            height: 500.0,
        };
        let (a, b) = split_bounds(rect, SplitDir::Row, 0.3);
        assert!((a.width - 300.0).abs() < 1e-3);
        assert!((b.width - 700.0).abs() < 1e-3);
        assert!((b.x - 310.0).abs() < 1e-3);
        assert!((a.height - 500.0).abs() < 1e-3 && (b.height - 500.0).abs() < 1e-3);
        let (top, bottom) = split_bounds(rect, SplitDir::Column, 0.3);
        assert!((top.height - 150.0).abs() < 1e-3);
        assert!((bottom.height - 350.0).abs() < 1e-3);
        assert!((bottom.y - 170.0).abs() < 1e-3);
        assert!((top.width - 1000.0).abs() < 1e-3);
    }

    #[test]
    fn drag_ratio_clamps_to_bounds() {
        assert_eq!(drag_ratio(50.0, 0.0, 1000.0), Some(0.1));
        assert_eq!(drag_ratio(950.0, 0.0, 1000.0), Some(0.9));
        let middle = drag_ratio(600.0, 100.0, 1000.0).unwrap_or(0.0);
        assert!((middle - 0.5).abs() < 1e-6);
        assert_eq!(drag_ratio(10.0, 0.0, 0.0), None);
    }
}
