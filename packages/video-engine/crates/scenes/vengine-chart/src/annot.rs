use serde::Deserialize;
use serde_json::Value;
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, TextBox, TimeRef};
use vengine_text::{Align, Layout};

use crate::LABEL_PX;
use crate::geo::{Geo, View, pr};
use crate::paint::{fill_round_rect, rel_luminance, stroke_line, stroke_poly};
use crate::ready::{Kind, Ready};

/// Annotation font size (px at 1080p)
pub(crate) const ANNOT_PX: f32 = LABEL_PX;
/// Time for an annotation to appear (seconds)
const ANNOT_FADE: f32 = 0.4;
/// Panel opacity
const PANEL_ALPHA: f32 = 0.85;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EventSpec {
    label: String,
    text: String,
    at: TimeRef,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DeltaSpec {
    from: String,
    to: String,
    text: String,
    at: TimeRef,
    #[serde(default)]
    series: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BadgeSpec {
    target: String,
    text: String,
    at: TimeRef,
    #[serde(default)]
    series: Option<usize>,
}

/// Resolved annotation (by item number)
pub(crate) enum Spec {
    Event {
        i: usize,
    },
    Delta {
        from: usize,
        to: usize,
        series: usize,
    },
    Badge {
        i: usize,
        series: usize,
    },
}

/// One annotation: kind, text, time reference
pub(crate) struct Parsed {
    pub spec: Spec,
    pub text: String,
    pub at: TimeRef,
}

/// Resolves the annotation list. When `labels` is empty (not known yet because of data_file), skips the name check and uses number 0.
/// `n_series` is the number of series (1 without series). Error messages are `annotations[i]: …`.
pub(crate) fn parse(
    list: &[Value],
    labels: &[String],
    n_series: usize,
) -> Result<Vec<Parsed>, Vec<String>> {
    let mut out = Vec::new();
    let mut errs = Vec::new();
    for (k, v) in list.iter().enumerate() {
        let p = |m: String| format!("annotations[{k}]: {m}");
        let ty = v.get("type").and_then(Value::as_str).unwrap_or("");
        let mut body = v.clone();
        if let Some(o) = body.as_object_mut() {
            o.remove("type");
        }
        let find = |name: &str, errs: &mut Vec<String>| -> usize {
            if labels.is_empty() {
                return 0;
            }
            match labels.iter().position(|l| l == name) {
                Some(i) => i,
                None => {
                    errs.push(p(format!("no item has the label \"{name}\"")));
                    0
                }
            }
        };
        let series_ok = |s: Option<usize>, errs: &mut Vec<String>| -> usize {
            let s = s.unwrap_or(0);
            if s >= n_series {
                errs.push(p(format!(
                    "series {s} must be in 0..={} (series number, from 0)",
                    n_series - 1
                )));
            }
            s
        };
        let blank = |t: &str, errs: &mut Vec<String>| {
            if t.trim().is_empty() {
                errs.push(p("text is empty".into()));
            }
        };
        let parsed = match ty {
            "event" => serde_json::from_value::<EventSpec>(body).map(|e| {
                blank(&e.text, &mut errs);
                let i = find(&e.label, &mut errs);
                Parsed {
                    spec: Spec::Event { i },
                    text: e.text,
                    at: e.at,
                }
            }),
            "delta" => serde_json::from_value::<DeltaSpec>(body).map(|d| {
                blank(&d.text, &mut errs);
                let (from, to) = (find(&d.from, &mut errs), find(&d.to, &mut errs));
                if d.from == d.to {
                    errs.push(p(format!("from and to are the same (\"{}\")", d.from)));
                }
                let series = series_ok(d.series, &mut errs);
                Parsed {
                    spec: Spec::Delta { from, to, series },
                    text: d.text,
                    at: d.at,
                }
            }),
            "badge" => serde_json::from_value::<BadgeSpec>(body).map(|b| {
                blank(&b.text, &mut errs);
                let i = find(&b.target, &mut errs);
                let series = series_ok(b.series, &mut errs);
                Parsed {
                    spec: Spec::Badge { i, series },
                    text: b.text,
                    at: b.at,
                }
            }),
            other => {
                errs.push(p(format!(
                    "type \"{other}\" must be one of event, delta, badge"
                )));
                continue;
            }
        };
        match parsed {
            Ok(x) => out.push(x),
            Err(e) => errs.push(p(format!("{ty}: {e}"))),
        }
    }
    if errs.is_empty() { Ok(out) } else { Err(errs) }
}

/// Prepared annotation
pub(crate) struct Annot {
    pub spec: Spec,
    pub at: f32,
    pub text: Layout,
}

/// Value of item i in series k
fn value(r: &Ready, k: usize, i: usize) -> f64 {
    if k == 0 {
        r.items[i].value
    } else {
        r.extra.get(k - 1).map_or(0.0, |s| s.values[i])
    }
}

/// Pushes a text box (top left x, y, width, height) inside the plot area.
fn clamp_box(g: &Geo, x: f32, y: f32, w: f32, h: f32) -> (f32, f32) {
    let top = g.top.max(g.oy);
    let bottom = g.base - 8.0 * g.s;
    (
        x.clamp(g.x0, (g.x1 - w).max(g.x0)),
        y.clamp(top, (bottom - h).max(top)),
    )
}

/// Text on a panel (top left x, y measured at the outside of the panel)
#[allow(clippy::too_many_arguments)]
fn panel_text(
    pm: &mut Pixmap,
    r: &Ready,
    l: &Layout,
    x: f32,
    y: f32,
    pad: f32,
    fill: [u8; 4],
    fill_alpha: f32,
    a: f32,
) -> TextBox {
    let (w, h) = panel_size(l, pad);
    fill_round_rect(pm, x, y, w, h, h * 0.25, fill, fill_alpha * a);
    r.te.draw(pm, l, x + pad, y + pad * 0.6, Align::Left, a, 0.0)
}

/// Size including the panel
fn panel_size(l: &Layout, pad: f32) -> (f32, f32) {
    (l.width + 2.0 * pad, l.height + 2.0 * pad * 0.6)
}

/// Vertical dashed line (dash length dash, gap gap)
#[allow(clippy::too_many_arguments)]
fn dashed_vline(
    pm: &mut Pixmap,
    x: f32,
    y0: f32,
    y1: f32,
    width: f32,
    dash: f32,
    gap: f32,
    c: [u8; 4],
    a: f32,
) {
    let mut y = y0;
    while y < y1 {
        crate::paint::fill_rect(pm, x - width / 2.0, y, width, dash.min(y1 - y), c, a);
        y += dash + gap;
    }
}

#[allow(clippy::too_many_arguments)]
fn dashed_hline(
    pm: &mut Pixmap,
    x0: f32,
    x1: f32,
    y: f32,
    width: f32,
    dash: f32,
    gap: f32,
    c: [u8; 4],
    a: f32,
) {
    let (x0, x1) = (x0.min(x1), x0.max(x1));
    let mut x = x0;
    while x < x1 {
        crate::paint::fill_rect(pm, x, y - width / 2.0, dash.min(x1 - x), width, c, a);
        x += dash + gap;
    }
}

/// Box (x, y, width, height)
type Rect4 = (f32, f32, f32, f32);

fn hits(a: Rect4, b: Rect4) -> bool {
    a.0 < b.0 + b.2 && b.0 < a.0 + a.2 && a.1 < b.1 + b.3 && b.1 < a.1 + a.3
}

/// Final places of the value text (same rules as draw_bar and draw_line). Avoided when choosing places for annotations.
/// Uses only the final places regardless of reveal times (so annotations do not move as value text appears).
fn value_label_rects(r: &Ready, g: &Geo, v: &View) -> Vec<Rect4> {
    let s = g.s;
    let mut out = Vec::new();
    for (i, it) in r.items.iter().enumerate() {
        let x = v.x(g, i);
        let y0 = g.base - v.h(g, it.value);
        let l = &it.value_text;
        if r.kind == Kind::Bar {
            out.push((
                x - l.width / 2.0,
                y0 - 16.0 * s - l.height,
                l.width,
                l.height,
            ));
            continue;
        }
        if !it.label {
            continue;
        }
        let below = r.extra.iter().any(|sr| sr.values[i] > it.value);
        out.push((
            x - l.width / 2.0,
            if below {
                y0 + 28.0 * s
            } else {
                y0 - 32.0 * s - l.height
            },
            l.width,
            l.height,
        ));
        for sr in &r.extra {
            let y = g.base - v.h(g, sr.values[i]);
            let l = &sr.value_text[i];
            let below = sr.values[i] < it.value;
            out.push((
                x - l.width / 2.0,
                if below {
                    y + 28.0 * s
                } else {
                    y - 32.0 * s - l.height
                },
                l.width,
                l.height,
            ));
        }
    }
    out
}

/// The first candidate place that does not overlap an obstacle (the first candidate when all overlap). Candidates are pushed inside the plot area before checking.
/// On a tight canvas (minimum font size), None when there is no free place (that annotation is not drawn).
fn pick(g: &Geo, cands: &[(f32, f32)], w: f32, h: f32, taken: &[Rect4]) -> Option<(f32, f32)> {
    let boxes: Vec<(f32, f32)> = cands
        .iter()
        .map(|&(x, y)| clamp_box(g, x, y, w, h))
        .collect();
    match boxes
        .iter()
        .copied()
        .find(|&(x, y)| !taken.iter().any(|t| hits((x, y, w, h), *t)))
    {
        Some(b) => Some(b),
        None if g.tight => None,
        None => Some(boxes[0]),
    }
}

/// Draws line and bar annotations (on top, after all graphics and text). `bar_w` is the bar width (0 for line).
/// The text goes to the first of the candidate places (right, left, above, below) that does not overlap earlier annotations or value text.
pub(crate) fn draw(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    v: &View,
    bar_w: f32,
    log: &mut Vec<TextBox>,
) {
    let c = &ctx.theme.color;
    let s = g.s;
    let pad = 12.0 * s;
    let visible = |x: f32| !v.zooming || (x >= g.x0 - 0.5 && x <= g.x1 + 0.5);
    let top_y = |k: usize, i: usize| g.base - v.h(g, value(r, k, i));
    let label_room = |k: usize, i: usize| -> f32 {
        let it = &r.items[i];
        if r.kind == Kind::Bar {
            return 16.0 * s + it.value_text.height + 8.0 * s;
        }
        let v = value(r, k, i);
        let above = if k == 0 {
            !r.extra.iter().any(|sr| sr.values[i] > v)
        } else {
            v >= value(r, 0, i)
        };
        if it.label && above {
            32.0 * s + it.value_text.height + 8.0 * s
        } else {
            24.0 * s
        }
    };
    let label_half = |i: usize| -> f32 {
        let it = &r.items[i];
        if r.kind == Kind::Bar || it.label {
            it.value_text.width / 2.0
        } else {
            0.0
        }
    };
    let mut taken = value_label_rects(r, g, v);
    let gap = 8.0 * s;
    for an in &r.annots {
        let a = pr(ctx.t, an.at, ANNOT_FADE);
        let (w, h) = panel_size(&an.text, pad);
        match an.spec {
            Spec::Event { i } => {
                let x = v.x(g, i);
                if !visible(x) {
                    continue;
                }
                let y = g.top.max(g.oy + g.h * 0.06);
                let (rx, lx) = (x + 10.0 * s, x - 10.0 * s - w);
                let Some((bx, by)) = pick(
                    g,
                    &[(rx, y), (lx, y), (rx, y + h + gap), (lx, y + h + gap)],
                    w,
                    h,
                    &taken,
                ) else {
                    continue;
                };
                taken.push((bx, by, w, h));
                if a <= 0.0 {
                    continue;
                }
                let end = if r.kind == Kind::Bar {
                    top_y(0, i) - label_room(0, i)
                } else {
                    g.base
                };
                dashed_vline(
                    pm,
                    x,
                    by,
                    end.max(by),
                    3.0 * s,
                    12.0 * s,
                    9.0 * s,
                    c.muted,
                    a,
                );
                log.push(panel_text(
                    pm,
                    r,
                    &an.text,
                    bx,
                    by,
                    pad,
                    c.bg,
                    PANEL_ALPHA,
                    a,
                ));
            }
            Spec::Delta { from, to, series } => {
                let (xa, xb) = (v.x(g, from), v.x(g, to));
                if !visible(xa) || !visible(xb) {
                    continue;
                }
                let (ya, yb) = (top_y(series, from), top_y(series, to));
                let off = (if bar_w > 0.0 { bar_w / 2.0 } else { 16.0 * s }).max(label_half(to))
                    + 14.0 * s;
                let right = xb + off + 14.0 * s + w <= g.x1;
                let ax = if right { xb + off } else { xb - off };
                let bx0 = if right {
                    ax + 14.0 * s
                } else {
                    ax - 14.0 * s - w
                };
                let my = (ya + yb) / 2.0 - h / 2.0;
                let Some((bx, by)) = pick(
                    g,
                    &[(bx0, my), (bx0, my - h - gap), (bx0, my + h + gap)],
                    w,
                    h,
                    &taken,
                ) else {
                    continue;
                };
                taken.push((bx, by, w, h));
                if a <= 0.0 {
                    continue;
                }
                let ink = c.ink;
                dashed_hline(pm, xa, ax, ya, 3.0 * s, 12.0 * s, 9.0 * s, c.muted, a);
                if (ya - yb).abs() > 2.0 {
                    let head = (14.0 * s).min((ya - yb).abs() * 0.5);
                    stroke_line_a(pm, (ax, ya), (ax, yb), 4.0 * s, ink, a);
                    let dir = if yb < ya { 1.0 } else { -1.0 };
                    stroke_poly(
                        pm,
                        &[
                            (ax - head * 0.7, yb + head * dir),
                            (ax, yb),
                            (ax + head * 0.7, yb + head * dir),
                        ],
                        4.0 * s,
                        ink,
                        a,
                    );
                }
                log.push(panel_text(
                    pm,
                    r,
                    &an.text,
                    bx,
                    by,
                    pad,
                    c.bg,
                    PANEL_ALPHA,
                    a,
                ));
            }
            Spec::Badge { i, series } => {
                let x = v.x(g, i);
                if !visible(x) {
                    continue;
                }
                let room = label_room(series, i);
                let above = top_y(series, i) - room - h;
                let side = label_half(i).max(24.0 * s) + 12.0 * s;
                let lh = r.items[i].value_text.height;
                let cy = if room > 24.0 * s {
                    top_y(series, i) - 32.0 * s - lh / 2.0
                } else {
                    top_y(series, i)
                };
                let mut cands = Vec::new();
                if above >= g.top.max(g.oy) {
                    cands.push((x - w / 2.0, above));
                }
                cands.extend([(x + side, cy - h / 2.0), (x - side - w, cy - h / 2.0)]);
                let Some((bx, by)) = pick(g, &cands, w, h, &taken) else {
                    continue;
                };
                taken.push((bx, by, w, h));
                if a <= 0.0 {
                    continue;
                }
                fill_round_rect(pm, bx, by, w, h, h / 2.0, c.highlight, a);
                log.push(r.te.draw(pm, &an.text, bx + pad, by + pad * 0.6, Align::Left, a, 0.0));
            }
        }
    }
}

fn stroke_line_a(
    pm: &mut Pixmap,
    a: (f32, f32),
    b: (f32, f32),
    width: f32,
    c: [u8; 4],
    alpha: f32,
) {
    if alpha >= 1.0 {
        stroke_line(pm, a, b, width, c);
    } else {
        stroke_poly(pm, &[a, b], width, c, alpha);
    }
}

/// One legend entry: width of the swatch (a short thick line) and gap to the text
const SWATCH_W: f32 = 40.0;
const SWATCH_GAP: f32 = 12.0;
const ENTRY_GAP: f32 = 40.0;

/// Legend row height (text height) and number of rows
pub(crate) fn legend_height(r: &Ready, g: &Geo) -> f32 {
    let rows = legend_rows(r, g);
    let h = r.legend.iter().map(|e| e.0.height).fold(0.0, f32::max);
    rows.len() as f32 * h + (rows.len().saturating_sub(1)) as f32 * 8.0 * g.s
}

/// Splits the legend entries into rows that fit the plot width (lists of entry numbers)
fn legend_rows(r: &Ready, g: &Geo) -> Vec<Vec<usize>> {
    let mut rows: Vec<Vec<usize>> = Vec::new();
    let mut x = g.x0;
    for (k, (l, _, _)) in r.legend.iter().enumerate() {
        let w = (SWATCH_W + SWATCH_GAP) * g.s + l.width;
        match rows.last_mut() {
            Some(row) if x + w <= g.x1 => row.push(k),
            _ => {
                rows.push(vec![k]);
                x = g.x0;
            }
        }
        x += w + ENTRY_GAP * g.s;
    }
    rows
}

/// Draws the legend from `y` at the top left. Each entry appears when its series starts to appear.
pub(crate) fn draw_legend(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    y: f32,
    log: &mut Vec<TextBox>,
) {
    let lh = r.legend.iter().map(|e| e.0.height).fold(0.0, f32::max);
    for (row_i, row) in legend_rows(r, g).iter().enumerate() {
        let ry = y + row_i as f32 * (lh + 8.0 * g.s);
        let mut x = g.x0;
        for &k in row {
            let (l, color, at) = &r.legend[k];
            let a = pr(ctx.t, *at, ANNOT_FADE);
            let w = (SWATCH_W + SWATCH_GAP) * g.s + l.width;
            if a > 0.0 {
                let cy = ry + lh / 2.0;
                stroke_line_a(
                    pm,
                    (x + 4.0 * g.s, cy),
                    (x + (SWATCH_W - 4.0) * g.s, cy),
                    8.0 * g.s,
                    *color,
                    a,
                );
                log.push(r.te.draw(
                    pm,
                    l,
                    x + (SWATCH_W + SWATCH_GAP) * g.s,
                    ry,
                    Align::Left,
                    a,
                    0.0,
                ));
            }
            x += w + ENTRY_GAP * g.s;
        }
    }
}

/// Badge text color: the background color when the accent color is bright, the ink color when it is dark
pub(crate) fn badge_ink(c: &vengine_core::theme::ThemeColors) -> [u8; 4] {
    if rel_luminance(c.highlight) > 0.4 {
        c.bg
    } else {
        c.ink
    }
}
