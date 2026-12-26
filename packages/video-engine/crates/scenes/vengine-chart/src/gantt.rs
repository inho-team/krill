use serde::Deserialize;
use serde_json::Value;
use tiny_skia::Pixmap;
use vengine_core::effects::ease;
use vengine_core::{DrawCtx, TextBox, TimeRef};
use vengine_text::{Align, Layout, Weight};

use crate::body::Body;
use crate::geo::{Geo, pr};
use crate::paint::{fill_rect, fill_round_rect};
use crate::ready::{Ready, fit, fmt_num, layout};
use crate::{Fonts, GROW, LABEL_PX};
use vengine_core::draw::parse_hex;

/// Maximum number of rows, row height (px at 1080p) and the largest factor for growing rows into free space
pub(crate) const MAX_ROWS: usize = 14;
const ROW_PX: f32 = 72.0;
const GROW_MAX: f32 = 1.6;
/// Lower limit of the name font size (px at 1080p). Shrinks from 32px down to this when rows are narrow.
const NAME_MIN_PX: f32 = 28.0;
/// Target number of axis ticks (landscape, portrait)
const TICKS_WIDE: usize = 6;
const TICKS_TALL: usize = 4;
/// Time for marker text to appear (seconds)
const MARK_FADE: f32 = 0.4;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RowSpec {
    label: String,
    start: Value,
    end: Value,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    at: Option<TimeRef>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MarkSpec {
    at_value: Value,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    at: Option<TimeRef>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Axis {
    Date,
    Num,
}

/// Resolved row
pub(crate) struct Row {
    pub label: String,
    pub start: f64,
    pub end: f64,
    pub color: Option<[u8; 4]>,
    pub at: Option<TimeRef>,
}

/// Resolved marker (milestone or today)
pub(crate) struct Mark {
    pub v: f64,
    pub label: String,
    pub at: Option<TimeRef>,
    pub today: bool,
}

pub(crate) struct Parsed {
    axis: Axis,
    pub rows: Vec<Row>,
    pub marks: Vec<Mark>,
}

/// Gregorian date → days since 1970-01-01 (Howard Hinnant's days_from_civil)
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// Number of days → (year, month, day)
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

fn parse_date(s: &str) -> Option<f64> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let num = |r: std::ops::Range<usize>| {
        s.get(r)
            .filter(|t| t.bytes().all(|c| c.is_ascii_digit()))?
            .parse::<i64>()
            .ok()
    };
    let (y, m, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    if !(1..=12).contains(&m) || d < 1 {
        return None;
    }
    let next = if m == 12 {
        days_from_civil(y + 1, 1, 1)
    } else {
        days_from_civil(y, m + 1, 1)
    };
    let len = next - days_from_civil(y, m, 1);
    if d > len {
        return None;
    }
    Some(days_from_civil(y, m, d) as f64)
}

/// Axis value: a "YYYY-MM-DD" date or a finite number
fn axis_value(v: &Value) -> Option<(Axis, f64)> {
    match v {
        Value::String(s) => parse_date(s.trim()).map(|d| (Axis::Date, d)),
        Value::Number(n) => n.as_f64().filter(|x| x.is_finite()).map(|x| (Axis::Num, x)),
        _ => None,
    }
}

/// Resolves a gantt body. `rows` is the `data` taken out of the body. Collects and returns all errors.
pub(crate) fn parse(rows: Option<&Value>, b: &Body) -> Result<Parsed, Vec<String>> {
    let mut e = Vec::new();
    if b.data_file.is_some() {
        e.push("gantt does not use data_file (put start and end in data)".to_string());
    }
    let list: Vec<Value> = match rows {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(a)) => a.clone(),
        Some(other) => {
            e.push(format!("gantt data must be an array (now: {other})"));
            Vec::new()
        }
    };
    if list.is_empty() {
        e.push("gantt data is empty (at least one row)".to_string());
    }
    if list.len() > MAX_ROWS {
        e.push(format!(
            "gantt takes up to {MAX_ROWS} rows (now {})",
            list.len()
        ));
    }
    let mut axis: Option<(Axis, String)> = None;
    let mut check_axis = |k: Axis, who: String, e: &mut Vec<String>| match &axis {
        None => axis = Some((k, who)),
        Some((a, first)) if *a != k => {
            let name = |x: Axis| if x == Axis::Date { "date" } else { "number" };
            e.push(format!(
                "{who}: cannot mix dates and numbers ({first} is a {}, this is a {})",
                name(*a),
                name(k)
            ));
        }
        _ => {}
    };
    let bad = |who: &str, key: &str, v: &Value| {
        format!("{who}: {key} {v} must be a \"YYYY-MM-DD\" date or a number")
    };
    let mut out_rows = Vec::new();
    for (i, v) in list.iter().enumerate() {
        let r: RowSpec = match serde_json::from_value(v.clone()) {
            Ok(r) => r,
            Err(err) => {
                e.push(format!("item {i}: {err}"));
                continue;
            }
        };
        let who = format!("item {i}({})", r.label);
        let (s, en) = (axis_value(&r.start), axis_value(&r.end));
        if s.is_none() {
            e.push(bad(&who, "start", &r.start));
        }
        if en.is_none() {
            e.push(bad(&who, "end", &r.end));
        }
        let color = match &r.color {
            Some(h) => match parse_hex(h) {
                Some(c) => Some(c),
                None => {
                    e.push(format!("{who}: color \"{h}\" must be #RRGGBB"));
                    None
                }
            },
            None => None,
        };
        if let (Some((ks, vs)), Some((ke, ve))) = (s, en) {
            check_axis(ks, format!("{who} start"), &mut e);
            check_axis(ke, format!("{who} end"), &mut e);
            if ks == ke && ve < vs {
                e.push(format!("{who}: end is earlier than start"));
            }
            out_rows.push(Row {
                label: r.label,
                start: vs,
                end: ve,
                color,
                at: r.at,
            });
        }
    }
    let mut marks = Vec::new();
    let mut mark = |v: &Value,
                    who: String,
                    today: bool,
                    e: &mut Vec<String>,
                    check_axis: &mut dyn FnMut(Axis, String, &mut Vec<String>)| {
        let spec: MarkSpec = match v {
            Value::Object(_) => match serde_json::from_value(v.clone()) {
                Ok(m) => m,
                Err(err) => {
                    e.push(format!("{who}: {err}"));
                    return;
                }
            },
            _ if today => MarkSpec {
                at_value: v.clone(),
                label: None,
                at: None,
            },
            _ => {
                e.push(format!("{who}: must be an object {{at_value, label}}"));
                return;
            }
        };
        let label = match spec.label {
            Some(l) if !l.trim().is_empty() => l,
            _ if today => "오늘".to_string(),
            _ => {
                e.push(format!("{who}: label is empty"));
                return;
            }
        };
        match axis_value(&spec.at_value) {
            Some((k, x)) => {
                check_axis(k, who.clone(), e);
                marks.push(Mark {
                    v: x,
                    label,
                    at: spec.at,
                    today,
                });
            }
            None => e.push(bad(&who, "at_value", &spec.at_value)),
        }
    };
    for (k, v) in b.milestones.iter().enumerate() {
        mark(
            v,
            format!("milestones[{k}]"),
            false,
            &mut e,
            &mut check_axis,
        );
    }
    if let Some(v) = &b.today {
        mark(v, "today".to_string(), true, &mut e, &mut check_axis);
    }
    if let Some(h) = &b.highlight {
        if !out_rows.is_empty() && !out_rows.iter().any(|r| &r.label == h) {
            e.push(format!("no item has the label of highlight \"{h}\""));
        }
    }
    if !e.is_empty() {
        return Err(e);
    }
    Ok(Parsed {
        axis: axis.map_or(Axis::Num, |a| a.0),
        rows: out_rows,
        marks,
    })
}

pub(crate) struct GRow {
    name: Layout,
    start: f64,
    end: f64,
    fill: [u8; 4],
    at: f32,
}

pub(crate) struct GMark {
    v: f64,
    label: Layout,
    at: f32,
    today: bool,
}

pub(crate) struct GanttReady {
    rows: Vec<GRow>,
    marks: Vec<GMark>,
    lo: f64,
    hi: f64,
    ticks: Vec<(f64, Layout)>,
}

/// Ticks of a number axis: about `target` ticks at 1, 2 or 5×10^k intervals
fn num_ticks(lo: f64, hi: f64, target: usize) -> Vec<f64> {
    let span = hi - lo;
    if span.is_nan() || span <= 0.0 {
        return vec![lo];
    }
    let raw = span / target as f64;
    let mag = 10f64.powf(raw.log10().floor());
    let step = [1.0, 2.0, 5.0, 10.0]
        .iter()
        .map(|k| k * mag)
        .find(|s| *s >= raw - 1e-12)
        .unwrap_or(10.0 * mag);
    let mut v = (lo / step).ceil() * step;
    let mut out = Vec::new();
    while v <= hi + step * 1e-9 {
        out.push(if v.abs() < step * 1e-9 { 0.0 } else { v });
        v += step;
    }
    out
}

/// Ticks and text of a date axis: years when longer than three years ("2025"), months when longer than two months ("2025.1", "3월"), and days otherwise ("3.15")
fn date_ticks(lo: f64, hi: f64, target: usize) -> Vec<(f64, String)> {
    let (lo_d, hi_d) = (lo.ceil() as i64, hi.floor() as i64);
    let span = (hi - lo).max(1.0);
    let (y0, m0, _) = civil_from_days(lo_d);
    let (y1, _, _) = civil_from_days(hi_d);
    let mut out = Vec::new();
    if span > 365.0 * 3.0 {
        let years = (span / 365.25).ceil() as i64;
        let k = [1i64, 2, 5, 10, 20, 50]
            .into_iter()
            .find(|k| years / k <= target as i64)
            .unwrap_or(100);
        for y in y0..=y1 + 1 {
            let d = days_from_civil(y, 1, 1);
            if y % k == 0 && d >= lo_d && d <= hi_d {
                out.push((d as f64, format!("{y}")));
            }
        }
    } else if span > 60.0 {
        let months = (span / 30.44).ceil() as i64;
        let k = [1i64, 2, 3, 6, 12]
            .into_iter()
            .find(|k| months / k <= target as i64)
            .unwrap_or(12);
        let multi_year = y0 != y1;
        let (mut y, mut m) = (y0, m0);
        loop {
            let d = days_from_civil(y, m, 1);
            if d > hi_d {
                break;
            }
            if d >= lo_d && (m - 1) % k == 0 {
                let year = multi_year && (out.is_empty() || m == 1);
                out.push((
                    d as f64,
                    if year {
                        format!("{y}.{m}")
                    } else {
                        format!("{m}월")
                    },
                ));
            }
            m += 1;
            if m > 12 {
                m = 1;
                y += 1;
            }
        }
    } else {
        let k = [1i64, 2, 7, 14, 28]
            .into_iter()
            .find(|k| (span as i64) / k <= target as i64)
            .unwrap_or(28);
        let mut d = lo_d;
        while d <= hi_d {
            let (_, m, dd) = civil_from_days(d);
            out.push((d as f64, format!("{m}.{dd}")));
            d += k;
        }
    }
    out
}

/// Prepares for drawing. `times` is the default reveal time of each row (reveal, or one after another), and `resolve` resolves time references.
#[allow(clippy::too_many_arguments)]
pub(crate) fn ready(
    p: Parsed,
    b: &Body,
    te: &Fonts,
    theme: &vengine_core::Theme,
    size: (u32, u32),
    g: &Geo,
    times: &[f32],
    start: f32,
    resolve: &dyn Fn(&TimeRef) -> f32,
) -> Result<GanttReady, String> {
    let c = &theme.color;
    let s = g.s;
    let n = p.rows.len();
    let (top, bottom) = band(g, size);
    let est_row = (bottom - top) * 0.72 / n.max(1) as f32;
    let name_px = (est_row / 1.3 * 0.92).clamp(NAME_MIN_PX * s, LABEL_PX * s);
    let name_w = size.0 as f32 * if g.tall { 0.3 } else { 0.24 };
    let rows: Vec<GRow> = p
        .rows
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let hl = b.highlight.as_deref() == Some(r.label.as_str());
            let fill = r.color.unwrap_or(if hl { c.highlight } else { c.ink });
            let (nc, nw) = if hl {
                (c.highlight, Weight::Bold)
            } else {
                (c.ink, Weight::Medium)
            };
            GRow {
                name: if g.tight {
                    fit(te, &r.label, name_px, nw, nc, name_w, 1)
                } else {
                    layout(te, &r.label, name_px, nw, nc, name_w)
                },
                start: r.start,
                end: r.end,
                fill,
                at: r.at.as_ref().map_or(times[i], resolve),
            }
        })
        .collect();
    let marks: Vec<GMark> = p
        .marks
        .iter()
        .map(|m| GMark {
            v: m.v,
            label: {
                let color = if m.today { c.highlight } else { c.ink };
                if g.tight {
                    fit(
                        te,
                        &m.label,
                        LABEL_PX * s,
                        Weight::Bold,
                        color,
                        size.0 as f32 * 0.3,
                        1,
                    )
                } else {
                    layout(
                        te,
                        &m.label,
                        LABEL_PX * s,
                        Weight::Bold,
                        color,
                        size.0 as f32 * 0.3,
                    )
                }
            },
            at: m.at.as_ref().map_or(start, resolve),
            today: m.today,
        })
        .collect();
    let lo = p
        .rows
        .iter()
        .map(|r| r.start)
        .chain(p.marks.iter().map(|m| m.v))
        .fold(f64::INFINITY, f64::min);
    let mut hi = p
        .rows
        .iter()
        .map(|r| r.end)
        .chain(p.marks.iter().map(|m| m.v))
        .fold(f64::NEG_INFINITY, f64::max);
    if hi.is_nan() || hi <= lo {
        hi = lo + 1.0;
    }
    let target = if g.tall { TICKS_TALL } else { TICKS_WIDE };
    let tick_text: Vec<(f64, String)> = match p.axis {
        Axis::Date => date_ticks(lo, hi, target),
        Axis::Num => num_ticks(lo, hi, target)
            .into_iter()
            .map(|v| (v, format!("{}{}", fmt_num(v), b.unit)))
            .collect(),
    };
    let ticks: Vec<(f64, Layout)> = tick_text
        .into_iter()
        .map(|(v, t)| {
            (
                v,
                layout(te, &t, LABEL_PX * s, Weight::Medium, c.muted, 1.0e6),
            )
        })
        .collect();
    if g.tight {
        let name_h = rows
            .iter()
            .map(|r: &GRow| r.name.height)
            .fold(0.0, f32::max);
        let mark_h = marks.iter().map(|m| m.label.height).fold(0.0, f32::max);
        let mark_room = if marks.is_empty() {
            0.0
        } else {
            mark_h + 16.0 * s
        };
        let tick_h = ticks.iter().map(|t| t.1.height).fold(0.0, f32::max);
        let avail = bottom - top - mark_room - tick_h - 14.0 * s;
        let max = (avail / (name_h + 2.0 * s)).floor().max(0.0) as usize;
        if n > max {
            return Err(format!(
                "gantt with {n} rows does not fit this canvas ({}×{}) at the minimum font size {:.0}px (at most {max} rows). Use fewer rows or fewer panels",
                size.0, size.1, te.floor
            ));
        }
    }
    Ok(GanttReady {
        rows,
        marks,
        lo,
        hi,
        ticks,
    })
}

/// Vertical range: at 9:16 from the 16% point of the screen (below the title) to 90px above the subtitles (62%), at 16:9 from 8% to 80% of the composition box (the limit 224px above the subtitle band).
fn band(g: &Geo, size: (u32, u32)) -> (f32, f32) {
    let (top, bottom) = if g.tall {
        (
            (size.1 as f32 * 0.16).max(g.top),
            size.1 as f32 * 0.62 - 90.0,
        )
    } else {
        (
            (g.oy + g.h * 0.08).max(g.top),
            (g.oy + g.h * 0.80).min(size.1 as f32 - 224.0 * g.s),
        )
    };
    if g.tight {
        (top, crate::ready::text_bottom(g, size))
    } else {
        (top, bottom)
    }
}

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
        fill_rect(pm, x - width / 2.0, y, width, dash.min(y1 - y), c, a);
        y += dash + gap;
    }
}

pub(crate) fn draw(pm: &mut Pixmap, r: &Ready, ctx: &DrawCtx, g: &Geo, log: &mut Vec<TextBox>) {
    let Some(gr) = &r.gantt else { return };
    let c = &ctx.theme.color;
    let s = g.s;
    let n = gr.rows.len().max(1) as f32;
    let (top, bottom) = band(g, ctx.size);
    let name_w = gr.rows.iter().map(|r| r.name.width).fold(0.0, f32::max);
    let name_right = g.x0 + name_w;
    let (x0, x1) = (name_right + 24.0 * s, g.x1);
    let x_of = |v: f64| x0 + ((v - gr.lo) / (gr.hi - gr.lo)) as f32 * (x1 - x0);
    let gap = 16.0 * s;
    let mut order: Vec<usize> = (0..gr.marks.len()).collect();
    order.sort_by(|&a, &b| gr.marks[a].v.total_cmp(&gr.marks[b].v));
    let mut placed: Vec<(usize, f32, usize)> = Vec::new();
    let mut lines_used = 0;
    for &k in &order {
        let l = &gr.marks[k].label;
        let lx = (x_of(gr.marks[k].v) - l.width / 2.0).clamp(g.x0, g.x1 - l.width);
        let clash = |line: usize, x: f32| {
            placed
                .iter()
                .filter(|&&(j, px, pl)| {
                    pl == line && x < px + gr.marks[j].label.width + gap && px < x + l.width + gap
                })
                .map(|&(j, px, _)| px + gr.marks[j].label.width)
                .fold(None, |m: Option<f32>, r| Some(m.map_or(r, |m| m.max(r))))
        };
        let mut line = 0;
        let lx = loop {
            match clash(line, lx) {
                None => break lx,
                Some(right) => {
                    let shifted = right + gap;
                    if shifted + l.width <= g.x1 && clash(line, shifted).is_none() {
                        break shifted;
                    }
                }
            }
            line += 1;
        };
        lines_used = lines_used.max(line + 1);
        placed.push((k, lx, line));
    }
    let mark_h = gr.marks.iter().map(|m| m.label.height).fold(0.0, f32::max);
    let mark_room = if lines_used > 0 {
        lines_used as f32 * (mark_h + 6.0 * s) + 10.0 * s
    } else {
        0.0
    };
    let tick_h = gr.ticks.iter().map(|t| t.1.height).fold(0.0, f32::max);
    let axis_room = tick_h + 14.0 * s;
    let (rtop, rbottom) = (top + mark_room, bottom - axis_room);
    let avail = (rbottom - rtop).max(0.0);
    let row_h = (ROW_PX * s * (avail / n / (ROW_PX * s)).clamp(1.0, GROW_MAX)).min(avail / n);
    let y0 = rtop + (avail - row_h * n) / 2.0;
    let yb = y0 + row_h * n;
    let mut last_right = f32::NEG_INFINITY;
    for (v, l) in &gr.ticks {
        let x = x_of(*v);
        fill_rect(pm, x - 1.0 * s, y0, 2.0 * s, row_h * n, c.muted, 0.3);
        let lx = (x - l.width / 2.0).clamp(g.x0, g.x1 - l.width);
        if lx < last_right + gap {
            continue;
        }
        last_right = lx + l.width;
        log.push(r.te.draw(pm, l, lx, yb + 14.0 * s, Align::Left, 1.0, 0.0));
    }
    fill_rect(pm, x0, yb, x1 - x0, 3.0 * s, c.muted, 0.8);
    let thick = row_h * 0.6;
    for (i, row) in gr.rows.iter().enumerate() {
        let a = pr(ctx.t, row.at, 0.3);
        if a <= 0.0 {
            continue;
        }
        let ry = y0 + row_h * i as f32;
        log.push(r.te.draw(
            pm,
            &row.name,
            name_right,
            ry + (row_h - row.name.height) / 2.0,
            Align::Right,
            a,
            0.0,
        ));
        let (xs, xe) = (x_of(row.start), x_of(row.end));
        let len = (xe - xs).max(8.0 * s) * ease(pr(ctx.t, row.at, GROW));
        if len > 0.5 {
            fill_round_rect(
                pm,
                xs,
                ry + (row_h - thick) / 2.0,
                len,
                thick,
                (8.0 * s).min(thick / 2.0),
                row.fill,
                1.0,
            );
        }
    }
    for &(k, lx, line) in &placed {
        let m = &gr.marks[k];
        let a = pr(ctx.t, m.at, MARK_FADE);
        if a <= 0.0 {
            continue;
        }
        let x = x_of(m.v);
        let ly = y0 - 10.0 * s - (line as f32 + 1.0) * mark_h - line as f32 * 6.0 * s;
        let line_top = ly + mark_h + 4.0 * s;
        if m.today {
            fill_rect(
                pm,
                x - 2.0 * s,
                line_top,
                4.0 * s,
                yb - line_top,
                c.highlight,
                a,
            );
        } else {
            dashed_vline(pm, x, line_top, yb, 3.0 * s, 12.0 * s, 9.0 * s, c.muted, a);
        }
        log.push(r.te.draw(pm, &m.label, lx, ly, Align::Left, a, 0.0));
    }
}
