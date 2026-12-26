use std::sync::Arc;
use vengine_core::{Error, Theme};
use vengine_text::{Layout, Run, Weight};

use crate::annot;
use crate::body::Datum;
use crate::draw::share::diverge_band;
use crate::gantt;
use crate::geo::Geo;
use crate::icon;
use crate::morph;
use crate::{Fonts, LABEL_PX, Result};

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Kind {
    Bar,
    Line,
    Share,
    Table,
    Timeline,
    Hemicycle,
    Waffle,
    Donut,
    Diverge,
    Tiles,
    Gantt,
}

pub(crate) struct Item {
    pub(crate) value: f64,
    /// Time when this item appears (seconds). Infinite when it is not revealed.
    pub(crate) at: f32,
    pub(crate) highlight: bool,
    /// Category name (below for bars and lines, on the left for tables)
    pub(crate) name: Layout,
    /// Value text
    pub(crate) value_text: Layout,
    /// hemicycle, waffle: cell color, whether to draw only the outline, legend text ("name value+unit")
    pub(crate) fill: [u8; 4],
    pub(crate) empty: bool,
    pub(crate) legend: Layout,
    /// line: whether this point gets value text (`labels`)
    pub(crate) label: bool,
    /// table, tiles: signed change text (up/down color)
    pub(crate) change: Option<Layout>,
    /// waffle cell shape
    pub(crate) icon: icon::Icon,
}

/// Sub-item of a donut drill-down
pub(crate) struct Kid {
    pub(crate) value: f64,
    /// Time when it appears (seconds)
    pub(crate) at: f32,
    /// "name value+unit"
    pub(crate) legend: Layout,
}

pub(crate) struct DrillReady {
    /// The slice to split (items number)
    pub(crate) slice: usize,
    pub(crate) kids: Vec<Kid>,
}

pub(crate) struct ZoomReady {
    pub(crate) at: f32,
    pub(crate) from: usize,
    pub(crate) to: usize,
    pub(crate) dur: f32,
}

/// Seat (unit half-circle coordinates, center at the origin, negative is up) and its order within the group (0–1, from the left)
pub(crate) struct Seat {
    pub(crate) ux: f32,
    pub(crate) uy: f32,
    pub(crate) group: usize,
    pub(crate) delay: f32,
}

pub(crate) struct Ev {
    pub(crate) at: f32,
    pub(crate) date: String,
    pub(crate) label: String,
    pub(crate) highlight: bool,
}

pub(crate) struct Ready {
    pub(crate) kind: Kind,
    pub(crate) te: Arc<Fonts>,
    /// A canvas (panel) where the minimum font size makes text larger than the scale of the plot. The layout changes to prevent overlap and clipping.
    pub(crate) tight: bool,
    /// Text scale (short side of the canvas / 1080). Used for font sizes, unlike `Geo::s` (1) on a portrait canvas.
    pub(crate) ts: f32,
    /// Height kept free before the title when the credit goes in the row above the title on a tight 16:9 canvas (credit height + gap). Otherwise 0.
    pub(crate) lead: f32,
    pub(crate) items: Vec<Item>,
    pub(crate) events: Vec<Ev>,
    pub(crate) source: Layout,
    /// hemicycle seats and the seat radius (relative to an outer radius of 1)
    pub(crate) seats: Vec<Seat>,
    pub(crate) seat_r: f32,
    pub(crate) center: Option<Layout>,
    /// Number of waffle columns
    pub(crate) cols: usize,
    /// waffle dot moves
    pub(crate) moves: Vec<crate::moves::MoveReady>,
    /// Whether highlight is set (waffle fades the rest)
    pub(crate) any_highlight: bool,
    /// line, bar baseline value
    pub(crate) y_min: Option<f64>,
    /// line, bar name spacing
    pub(crate) x_every: Option<usize>,
    pub(crate) zoom: Option<ZoomReady>,
    pub(crate) drill: Option<DrillReady>,
    pub(crate) title: Option<Layout>,
    pub(crate) subtitle: Option<Layout>,
    /// line reference line: value, name text, and colors above and below (only with color_by_baseline)
    pub(crate) baseline: Option<(f64, Option<Layout>)>,
    pub(crate) side_colors: Option<([u8; 4], [u8; 4])>,
    /// Color of the line and points of the first line series (ink color without series)
    pub(crate) line_color: [u8; 4],
    /// line series from the second on
    pub(crate) extra: Vec<SeriesReady>,
    /// Legend for several line series: (name text, color, time of appearing). Empty without series.
    pub(crate) legend: Vec<(Layout, [u8; 4], f32)>,
    /// line, bar annotations
    pub(crate) annots: Vec<annot::Annot>,
    /// gantt rows and markers
    pub(crate) gantt: Option<gantt::GanttReady>,
    /// Morph steps of steps (None when absent)
    pub(crate) morph: Option<morph::Morph>,
    /// Title and subtitle heights used to compute the plot area (with steps, room is reserved for the largest value of all steps)
    pub(crate) head_h: Vec<f32>,
    /// diverge factor for row height and text
    pub(crate) diverge_k: f32,
}

/// A line series after the first
pub(crate) struct SeriesReady {
    pub(crate) values: Vec<f64>,
    /// Reveal time of each point
    pub(crate) at: Vec<f32>,
    pub(crate) color: [u8; 4],
    pub(crate) value_text: Vec<Layout>,
}

/// Default colors for several series (theme): ink, accent, muted, highlight in that order
pub(crate) fn series_color(theme: &Theme, k: usize) -> [u8; 4] {
    let c = &theme.color;
    [c.ink, c.accent, c.muted, c.highlight][k % 4]
}

/// Signed value text: positive "+1.8%", negative "−2.1%" (the U+2212 minus sign), "0%" for 0.
pub fn signed_label(v: f64, unit: &str) -> String {
    let sign = if v > 0.0 {
        "+"
    } else if v < 0.0 {
        "\u{2212}"
    } else {
        ""
    };
    format!("{sign}{}{unit}", fmt_num(v.abs()))
}

/// Value text. With `decimals`, fixed to that many digits (rounded); without it, uses up to two decimals and drops trailing zeros as before.
/// With `group`, puts a comma every three digits in the integer part. Negative values use the U+2212 minus sign.
pub fn format_value(v: f64, decimals: Option<usize>, group: bool) -> String {
    let a = v.abs();
    let body = match decimals {
        Some(d) => format!("{a:.d$}"),
        None => fmt_num(a),
    };
    let body = if group { group_thousands(&body) } else { body };
    let zero = body.chars().all(|c| matches!(c, '0' | '.' | ','));
    if v < 0.0 && !zero {
        format!("\u{2212}{body}")
    } else {
        body
    }
}

/// Signed value text (with `decimals` applied). No sign when the rounded text is 0.
pub fn signed_value(v: f64, unit: &str, decimals: Option<usize>) -> String {
    let body = format_value(v.abs(), decimals, false);
    let zero = body.chars().all(|c| matches!(c, '0' | '.'));
    let sign = if zero {
        ""
    } else if v > 0.0 {
        "+"
    } else {
        "\u{2212}"
    };
    format!("{sign}{body}{unit}")
}

pub(crate) fn group_thousands(s: &str) -> String {
    let (int, frac) = s.split_once('.').map_or((s, None), |(i, f)| (i, Some(f)));
    let mut out = String::new();
    for (k, ch) in int.chars().enumerate() {
        if k > 0 && (int.len() - k) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    if let Some(f) = frac {
        out.push('.');
        out.push_str(f);
    }
    out
}

pub(crate) fn fmt_num(v: f64) -> String {
    if (v - v.round()).abs() < 1e-9 {
        format!("{}", v.round() as i64)
    } else {
        let s = format!("{v:.2}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

/// `label,value` CSV. The first line must be the header. Line numbers start at 1.
pub(crate) fn read_csv(path: &std::path::Path, who: &str) -> Result<Vec<Datum>> {
    let name = path.file_name().map_or_else(
        || path.display().to_string(),
        |n| n.to_string_lossy().into_owned(),
    );
    let text = std::fs::read_to_string(path).map_err(|e| {
        Error::Scene(format!(
            "{who}: cannot read data_file {}: {e}",
            path.display()
        ))
    })?;
    let mut lines = text.lines().enumerate();
    let header = lines
        .next()
        .map_or("", |(_, l)| l.trim().trim_start_matches('\u{feff}'));
    if header != "label,value" {
        return Err(Error::Scene(format!(
            "{who}: the first line of {name} must be the header label,value (now: \"{header}\")"
        )));
    }
    let mut out = Vec::new();
    for (i, line) in lines {
        if line.trim().is_empty() {
            continue;
        }
        let n = i + 1;
        let Some((label, value)) = line.rsplit_once(',') else {
            return Err(Error::Scene(format!(
                "{who}: {name} line {n} has no comma: \"{line}\""
            )));
        };
        let value: f64 = value.trim().parse().map_err(|_| {
            Error::Scene(format!(
                "{who}: {name} line {n}: the value is not a number: \"{}\"",
                value.trim()
            ))
        })?;
        out.push(Datum {
            label: label.trim().to_string(),
            value,
            color: None,
            empty: false,
            children: Vec::new(),
            change: None,
            change_unit: None,
            change_decimals: None,
            icon: None,
        });
    }
    Ok(out)
}

pub(crate) fn layout(
    te: &Fonts,
    text: &str,
    px: f32,
    w: Weight,
    color: [u8; 4],
    max_w: f32,
) -> Layout {
    te.layout(
        &[Run {
            text: text.to_string(),
            color,
        }],
        px.max(te.floor),
        w,
        max_w,
    )
}

/// Same as `layout`, but when it exceeds `max_lines` lines, cuts the end and adds an ellipsis (…) (within the width `max_w` and at most `max_lines` lines).
#[allow(clippy::too_many_arguments)]
pub(crate) fn fit(
    te: &Fonts,
    text: &str,
    px: f32,
    w: Weight,
    color: [u8; 4],
    max_w: f32,
    max_lines: usize,
) -> Layout {
    let l = layout(te, text, px, w, color, max_w);
    if l.lines <= max_lines.max(1) {
        return l;
    }
    let chars: Vec<char> = text.chars().collect();
    let cut = |k: usize| format!("{}…", chars[..k].iter().collect::<String>().trim_end());
    let ok = |k: usize| layout(te, &cut(k), px, w, color, max_w).lines <= max_lines.max(1);
    let (mut lo, mut hi) = (0usize, chars.len());
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if ok(mid) { lo = mid } else { hi = mid }
    }
    layout(te, &cut(lo), px, w, color, max_w)
}

/// Two-line name: when one line exceeds the width `max_w`, breaks at a little over half the width so that the two lines have similar lengths (e.g. "국민/의힘").
/// When even two lines are not enough, cuts it with an ellipsis like `fit`.
#[allow(clippy::too_many_arguments)]
pub(crate) fn fit_two(
    te: &Fonts,
    text: &str,
    px: f32,
    w: Weight,
    color: [u8; 4],
    max_w: f32,
) -> Layout {
    let natural = layout(te, text, px, w, color, 1.0e6).width;
    if natural > max_w && natural <= 2.0 * max_w {
        let half = (natural / 2.0 + px.max(te.floor) * 0.6).min(max_w);
        let l = layout(te, text, px, w, color, half);
        if l.lines <= 2 && l.width <= max_w + 0.5 {
            return l;
        }
    }
    fit(te, text, px, w, color, max_w, 2)
}

/// Lower limit for placing text on a tight canvas: 78% of the canvas for 16:9 shapes (below that is room for the subtitle band), 82% for portrait.
pub(crate) fn text_bottom(g: &Geo, size: (u32, u32)) -> f32 {
    if g.tall {
        size.1 as f32 * 0.82
    } else {
        size.1 as f32 * 0.78
    }
}

/// Whether the boxes (x, y, width, height) overlap (touching is not overlapping)
pub(crate) fn boxes_hit(a: (f32, f32, f32, f32), b: (f32, f32, f32, f32)) -> bool {
    a.0 < b.0 + b.2 && b.0 < a.0 + a.2 && a.1 < b.1 + b.3 && b.1 < a.1 + a.3
}

/// Places the boxes in the priority `order` and removes those that overlap an earlier one (with the gap `gap`). Returns whether to keep each.
pub(crate) fn declutter(rects: &[(f32, f32, f32, f32)], order: &[usize], gap: f32) -> Vec<bool> {
    let mut keep = vec![false; rects.len()];
    let mut placed: Vec<(f32, f32, f32, f32)> = Vec::new();
    for &i in order {
        let r = rects[i];
        let grown = (r.0 - gap / 2.0, r.1 - gap / 2.0, r.2 + gap, r.3 + gap);
        if !placed.iter().any(|p| boxes_hit(grown, *p)) {
            placed.push(grown);
            keep[i] = true;
        }
    }
    keep
}

/// Places text with a given center x and width into rows (0, 1, …, `max_rows`−1). In the priority `order`, each goes to the topmost row where it does not overlap.
/// None when there is no room (not drawn).
pub(crate) fn stack_rows(
    items: &[(f32, f32)],
    order: &[usize],
    max_rows: usize,
    gap: f32,
) -> Vec<Option<usize>> {
    let mut out = vec![None; items.len()];
    let mut rows: Vec<Vec<(f32, f32)>> = vec![Vec::new(); max_rows];
    for &i in order {
        let (cx, w) = items[i];
        let (a, b) = (cx - w / 2.0 - gap / 2.0, cx + w / 2.0 + gap / 2.0);
        if let Some(k) = rows
            .iter()
            .position(|row| !row.iter().any(|&(p, q)| a < q && p < b))
        {
            rows[k].push((a, b));
            out[i] = Some(k);
        }
    }
    out
}

/// Width of the outer text of a tight donut: a width that fits in the right (left) margin while keeping the outer radius of the ring at 13% of the plot height or more
pub(crate) fn donut_label_w(g: &Geo) -> f32 {
    ((g.x1 - g.w / 2.0) - 58.0 * g.s - g.h * 0.13).max(80.0 * g.s)
}

/// Whether all rows of a row chart (diverge, table, gantt) fit on a tight canvas at the minimum font size. When not, reports the maximum number of rows.
pub(crate) fn check_rows(
    kind: Kind,
    te: &Fonts,
    g: &Geo,
    size: (u32, u32),
    s: f32,
    n: usize,
) -> std::result::Result<(), String> {
    let text_h = layout(te, "가", LABEL_PX * s, Weight::Bold, [0, 0, 0, 255], 1.0e6).height;
    let (name, top, bottom, row) = match kind {
        Kind::Diverge => {
            let (t, b) = diverge_band(g, size);
            ("diverge", t, b, text_h + 2.0 * s)
        }
        Kind::Table => (
            "table",
            table_top(g),
            text_bottom(g, size),
            text_h + 4.0 * s,
        ),
        _ => return Ok(()),
    };
    let max = ((bottom - top) / row).floor().max(0.0) as usize;
    if n > max {
        return Err(format!(
            "{name} with {n} rows does not fit this canvas ({}×{}) at the minimum font size {:.0}px (at most {max} rows). Use fewer rows or fewer panels",
            size.0, size.1, te.floor
        ));
    }
    Ok(())
}

/// Top y of the first table row
pub(crate) fn table_top(g: &Geo) -> f32 {
    let top = g.oy + g.h * 0.16;
    if g.tight {
        if g.top > 0.0 { g.top } else { top }
    } else {
        top
    }
}

/// Tight line and bar: lowers the baseline and the height so that the x names stay above the lower limit of the text area and the highest value text stays below the title (credit).
pub(crate) fn fit_axes(mut g: Geo, r: &Ready, size: (u32, u32)) -> Geo {
    let s = g.s;
    let mut name_h = r.items.iter().map(|i| i.name.height).fold(0.0, f32::max);
    let mut value_h = r
        .items
        .iter()
        .map(|i| i.value_text.height)
        .fold(0.0, f32::max);
    if let Some(m) = &r.morph {
        name_h = name_h.max(m.max_name_h());
        value_h = value_h.max(m.value_h(&r.te));
    }
    let above = if r.kind == Kind::Bar {
        16.0 * s
    } else {
        32.0 * s
    };
    let top_lim = if g.top > 0.0 { g.top } else { g.oy };
    let base = g
        .base
        .min(text_bottom(&g, size) - 18.0 * s - name_h - 2.0 * s);
    let max_h = (g.max_h - (g.base - base))
        .min(base - top_lim - above - value_h)
        .max(g.h * 0.08);
    g.base = base;
    g.max_h = max_h;
    g
}
