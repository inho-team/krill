mod scales;
#[cfg(test)]
mod tests;
mod validate;
mod waffle;

use scales::{scale_arc, scale_clock, scale_line};
pub(crate) use validate::validate;
use validate::{parse_hhmm, transfer_progress, transfer_range};
pub(crate) use waffle::draw_waffle;

use serde_json::Value;
use tiny_skia::{FillRule, Mask, Path, PathBuilder, Pixmap, Rect, Stroke, Transform};
use vengine_core::{DrawCtx, TextBox, draw::parse_hex};
use vengine_text::{Align, Run, TextEngine, Weight};

use crate::draw::seats::{draw_legend_entry, legend_width, seat_pop};
use crate::geo::{Geo, pr, title_y};
use crate::paint::{fill_circle, fill_rect, mix, paint, polar, stroke_circle, stroke_line};
use crate::ready::{Ready, format_value};

fn string<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}
fn num(v: &Value, key: &str) -> Option<f64> {
    v[key].as_f64().filter(|x| x.is_finite())
}
fn rows<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v[key].as_array().map(Vec::as_slice).unwrap_or(&[])
}
fn domain(v: &Value) -> (f64, f64) {
    (num(v, "min").unwrap_or(0.0), num(v, "max").unwrap_or(100.0))
}
fn fraction(value: f64, min: f64, max: f64) -> f32 {
    ((value.clamp(min, max) - min) / (max - min)) as f32
}

type Point = (f32, f32);

struct Canvas<'a, 'b> {
    pm: &'a mut Pixmap,
    te: &'a TextEngine,
    log: &'a mut Vec<TextBox>,
    ctx: &'a DrawCtx<'b>,
    g: Geo,
}

impl Canvas<'_, '_> {
    fn x(&self, u: f32) -> f32 {
        self.g.x0 + (self.g.x1 - self.g.x0) * u
    }
    fn y(&self, u: f32) -> f32 {
        self.g.oy + self.g.h * u
    }
    fn line(&mut self, a: Point, b: Point, width: f32, color: [u8; 4]) {
        stroke_line(self.pm, a, b, (width * self.g.s).max(0.75), color);
    }
    fn text(&mut self, text: &str, at: Point, align: Align, px: f32, width: f32) {
        if text.is_empty() {
            return;
        }
        let px = px * self.g.s;
        let run = Run {
            text: text.into(),
            color: self.ctx.theme.color.ink,
        };
        let layout = self.te.layout(
            &[run],
            px,
            if px > 40.0 * self.g.s {
                Weight::Bold
            } else {
                Weight::Medium
            },
            width.max(px),
        );
        self.log
            .push(self.te.draw(self.pm, &layout, at.0, at.1, align, 1.0, 0.0));
    }
    fn value(&self, v: &Value, value: f64) -> String {
        format!(
            "{}{}",
            format_value(value, v["decimals"].as_u64().map(|x| x as usize), true),
            string(v, "unit")
        )
    }
    fn ink(&self, weight: f32) -> [u8; 4] {
        mix(self.ctx.theme.color.bg, self.ctx.theme.color.ink, weight)
    }
    fn item_color(&self, v: &Value, item: &Value) -> [u8; 4] {
        parse_hex(string(item, "color")).unwrap_or_else(|| {
            let c = &self.ctx.theme.color;
            let selected = string(v, "highlight");
            if selected.is_empty() {
                c.accent
            } else if selected == string(item, "label") {
                c.highlight
            } else {
                c.muted
            }
        })
    }
}

pub(crate) fn draw(
    v: &Value,
    pm: &mut Pixmap,
    ctx: &DrawCtx,
    log: &mut Vec<TextBox>,
    te: &TextEngine,
) {
    let g = Geo::new(ctx.size);
    let mut c = Canvas {
        pm,
        te,
        log,
        ctx,
        g,
    };
    let w = c.g.x1 - c.g.x0;
    let source = te.layout(
        &[Run {
            text: string(v, "source").into(),
            color: ctx.theme.color.ink,
        }],
        28.0 * c.g.s,
        Weight::Medium,
        w,
    );
    let (x, y, right) = vengine_core::effects::source_anchor(ctx.size, source.height);
    let mut heading_y = title_y(&c.g, ctx.size);
    if right {
        let heading = te.layout(
            &[Run {
                text: string(v, "title").into(),
                color: ctx.theme.color.ink,
            }],
            60.0 * c.g.s,
            Weight::Bold,
            w,
        );
        if c.g.x0 + heading.width + 24.0 * c.g.s > x - source.width {
            heading_y = heading_y.max(y + source.height + 10.0 * c.g.s);
        }
    }
    c.text(
        string(v, "title"),
        (c.g.x0, heading_y),
        Align::Left,
        60.0,
        w,
    );
    c.text(
        string(v, "subtitle"),
        (
            c.g.x0,
            heading_y
                + if string(v, "title").is_empty() {
                    0.0
                } else {
                    77.0 * c.g.s
                },
        ),
        Align::Left,
        31.0,
        w,
    );
    c.log.push(te.draw(
        c.pm,
        &source,
        x,
        y,
        if right { Align::Right } else { Align::Left },
        1.0,
        0.0,
    ));
    let progress = pr(ctx.t, ctx.span.0, 0.85);
    let body_top = heading_y
        + if string(v, "title").is_empty() {
            0.0
        } else {
            77.0 * c.g.s
        }
        + if string(v, "subtitle").is_empty() {
            0.0
        } else {
            45.0 * c.g.s
        }
        + 30.0 * c.g.s;
    match string(v, "type") {
        "scale" => scale(v, &mut c, progress, body_top),
        "fill" => fill(v, &mut c, progress),
        "bubble" => bubble(v, &mut c, progress),
        "slope" | "dumbbell" => paired(v, &mut c, progress),
        _ => {}
    }
}

fn moving_value(v: &Value, u: f32) -> f64 {
    let start = num(v, "from").unwrap_or(domain(v).0);
    let end = num(v, "value").unwrap_or(start);
    if u >= 1.0 {
        end
    } else {
        (end - start) * f64::from(u) + start
    }
}

fn scale(v: &Value, c: &mut Canvas, u: f32, top: f32) {
    match string(v, "shape") {
        "arc" => scale_arc(v, c, u, top),
        "clock" => scale_clock(v, c, top),
        _ => scale_line(v, c, u, top),
    }
}

/// Lower end of the vertical range used by the arc, clock and vertical scale. Stays above the subtitle band (the bottom 22% at 16:9, 55–70% of the height at 9:16).
fn area_bottom(c: &Canvas) -> f32 {
    let h = c.ctx.size.1 as f32;
    h * if c.g.tall { 0.53 } else { 0.74 }
}

/// One marker: moves from `from` to `to` over `dur` seconds from `at`.
struct Mark {
    label: String,
    from: f64,
    to: f64,
    at: f32,
    dur: f32,
}

impl Mark {
    fn value(&self, t: f32) -> f64 {
        let u = pr(t, self.at, self.dur);
        if u >= 1.0 {
            self.to
        } else {
            (self.to - self.from) * f64::from(u) + self.from
        }
    }
}

fn marks(v: &Value, c: &Canvas) -> Vec<Mark> {
    let (min, _) = domain(v);
    let start = c.ctx.span.0;
    if v.get("markers").is_none() {
        let from = num(v, "from").unwrap_or(min);
        let to = num(v, "value").unwrap_or(from);
        return vec![Mark {
            label: String::new(),
            from,
            to,
            at: start,
            dur: 0.85,
        }];
    }
    rows(v, "markers")
        .iter()
        .map(|m| {
            let to = num(m, "value").unwrap_or(min);
            let at = m
                .get("at")
                .and_then(|a| serde_json::from_value::<vengine_core::TimeRef>(a.clone()).ok())
                .map_or(start, |r| c.ctx.timeline.resolve(&r));
            Mark {
                label: string(m, "label").into(),
                from: num(m, "from").unwrap_or(min),
                to,
                at,
                dur: num(m, "dur").unwrap_or(1.0) as f32,
            }
        })
        .collect()
}

fn mark_color(c: &Canvas, i: usize) -> [u8; 4] {
    let t = &c.ctx.theme.color;
    let mut colors: Vec<[u8; 4]> = Vec::new();
    for color in [t.highlight, t.accent, t.ink, t.muted] {
        if !colors.contains(&color) {
            colors.push(color);
        }
    }
    colors[i % colors.len()]
}

fn polygon(points: &[Point]) -> Option<Path> {
    let mut pb = PathBuilder::new();
    let &(x, y) = points.first()?;
    pb.move_to(x, y);
    for &(x, y) in &points[1..] {
        pb.line_to(x, y);
    }
    pb.close();
    pb.finish()
}

fn fill(v: &Value, c: &mut Canvas, u: f32) {
    let (min, max) = domain(v);
    let value = moving_value(v, u);
    let (top, bottom) = (c.y(0.27), c.y(0.73));
    let (left, right) = (c.x(0.34), c.x(0.66));
    let mid = (top + bottom) * 0.5;
    let center = (left + right) * 0.5;
    let lip = 0.035 * (right - left);
    let hourglass = string(v, "vessel") == "hourglass";
    let points = if hourglass {
        vec![
            (left, top),
            (right, top),
            (center + lip, mid),
            (right, bottom),
            (left, bottom),
            (center - lip, mid),
        ]
    } else {
        vec![
            (left, top),
            (right, top),
            (right - 2.0 * lip, bottom),
            (left + 2.0 * lip, bottom),
        ]
    };
    let Some(path) = polygon(&points) else { return };
    let tr = Transform::identity();
    let water = bottom - (bottom - top) * fraction(value, min, max);
    if let Some(mut mask) = Mask::new(c.pm.width(), c.pm.height()) {
        mask.fill_path(&path, FillRule::Winding, true, tr);
        if let Some(rect) = Rect::from_ltrb(left, water, right, bottom) {
            c.pm.fill_rect(
                rect,
                &paint(c.ctx.theme.color.accent, 0.82),
                tr,
                Some(&mask),
            );
        }
    }
    c.pm.stroke_path(
        &path,
        &paint(c.ink(0.75), 1.0),
        &Stroke {
            width: (4.0 * c.g.s).max(1.0),
            ..Stroke::default()
        },
        tr,
        None,
    );
    let w = (c.g.x1 - c.g.x0) * 0.24;
    let arrow = |c: &mut Canvas, key, a: f32, b: f32, height: f32| {
        let label = string(v, key);
        if label.is_empty() {
            return;
        }
        let (x1, x2, y) = (c.x(a), c.x(b), c.y(height));
        let tip = (x2, y);
        let back = x2 - 15.0 * c.g.s;
        c.line((x1, y), tip, 3.0, c.ink(0.8));
        c.line((back, y - 9.0 * c.g.s), tip, 3.0, c.ink(0.8));
        c.line((back, y + 9.0 * c.g.s), tip, 3.0, c.ink(0.8));
        c.text(
            label,
            ((x1 + x2) * 0.5, y - 49.0 * c.g.s),
            Align::Center,
            26.0,
            w,
        );
    };
    arrow(c, "inflow", 0.07, 0.31, 0.40);
    arrow(c, "outflow", 0.69, 0.93, 0.63);
    c.text(
        &c.value(v, value),
        (center, c.y(0.76)),
        Align::Center,
        59.0,
        c.g.w * 0.6,
    );
}

fn bubble(v: &Value, c: &mut Canvas, u: f32) {
    let data = rows(v, "data");
    let n = data.len() as f32;
    let largest = data
        .iter()
        .filter_map(|it| num(it, "value"))
        .fold(0.0, f64::max);
    if largest <= 0.0 {
        return;
    }
    let w = c.g.x1 - c.g.x0;
    let nested = string(v, "layout") == "nested" && data.len() == 2;
    let slot = w / n;
    let max_r = (if nested { w * 0.24 } else { slot * 0.42 }).min(c.g.h * 0.24);
    let mut items: Vec<_> = data.iter().enumerate().collect();
    if nested {
        items.sort_by(|(_, a), (_, b)| {
            num(b, "value")
                .unwrap_or(0.0)
                .total_cmp(&num(a, "value").unwrap_or(0.0))
        });
    }
    for (layer, (i, it)) in items.into_iter().enumerate() {
        let value = num(it, "value").unwrap_or(0.0);
        let r = max_r * (value / largest).sqrt() as f32 * u.sqrt();
        let x = c.x((i as f32 + 0.5) / n);
        let color = c.item_color(v, it);
        if nested {
            let color = if layer == 0 {
                mix(c.ctx.theme.color.bg, color, 0.48)
            } else {
                c.ctx.theme.color.highlight
            };
            fill_circle(c.pm, c.x(0.5), c.y(0.51), r, color);
        } else {
            fill_circle(c.pm, x, c.y(0.71) - r, r, color);
        }
        c.text(
            string(it, "label"),
            (x, c.y(0.76)),
            Align::Center,
            30.0,
            slot * 0.93,
        );
        c.text(
            &c.value(v, value),
            (x, c.y(0.81)),
            Align::Center,
            43.0,
            slot * 0.93,
        );
    }
}

fn paired(v: &Value, c: &mut Canvas, u: f32) {
    let data = rows(v, "data");
    let (min, max) = data
        .iter()
        .flat_map(|item| [num(item, "before"), num(item, "after")])
        .flatten()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), x| {
            (a.min(x), b.max(x))
        });
    let f = |value| {
        if min == max {
            0.5
        } else {
            fraction(value, min, max)
        }
    };
    let before_label = v["before_label"].as_str().unwrap_or("이전");
    let after_label = v["after_label"].as_str().unwrap_or("이후");
    let w = c.g.x1 - c.g.x0;
    let slope = string(v, "type") == "slope";
    if slope {
        let (x1, x2) = (c.x(0.29), c.x(0.71));
        for (x, label) in [(x1, before_label), (x2, after_label)] {
            c.text(label, (x, c.y(0.235)), Align::Center, 35.0, w * 0.4);
            c.line((x, c.y(0.32)), (x, c.y(0.8)), 2.0, c.ink(0.35));
        }
    } else {
        let x = c.x(0.49);
        let y = c.y(0.225);
        draw_pair_dot(c, x, y + 18.0 * c.g.s, c.ctx.theme.color.ink, false);
        draw_pair_dot(
            c,
            c.x(0.75),
            y + 18.0 * c.g.s,
            c.ctx.theme.color.accent,
            true,
        );
        c.text(
            before_label,
            (x + 19.0 * c.g.s, y),
            Align::Left,
            27.0,
            w * 0.23,
        );
        c.text(
            after_label,
            (c.x(0.75) + 19.0 * c.g.s, y),
            Align::Left,
            27.0,
            w * 0.22,
        );
    }
    let mut ends = Vec::new();
    for (i, it) in data.iter().enumerate() {
        let a = num(it, "before").unwrap_or(0.0);
        let b = num(it, "after").unwrap_or(0.0);
        let color = c.item_color(v, it);
        let (p, q) = if slope {
            (
                (c.x(0.29), c.y(0.77 - 0.42 * f(a))),
                (c.x(0.71), c.y(0.77 - 0.42 * f(b))),
            )
        } else {
            let y = c.y(0.34 + 0.44 * (i as f32 + 0.5) / data.len() as f32);
            c.text(
                string(it, "label"),
                (c.g.x0, y - 17.0 * c.g.s),
                Align::Left,
                30.0,
                w * 0.24,
            );
            c.line((c.x(0.27), y), (c.x(0.95), y), 2.0, c.ink(0.19));
            ((c.x(0.33 + 0.56 * f(a)), y), (c.x(0.33 + 0.56 * f(b)), y))
        };
        let end = (p.0 + (q.0 - p.0) * u, p.1 + (q.1 - p.1) * u);
        c.line(p, end, 5.0, color);
        draw_pair_dot(c, p.0, p.1, c.ctx.theme.color.ink, false);
        if u > 0.0 {
            draw_pair_dot(c, end.0, end.1, color, true);
        }
        if slope {
            ends.push((
                p.1,
                q.1,
                format!("{}  {}", string(it, "label"), c.value(v, a)),
                format!("{}  {}", c.value(v, b), string(it, "label")),
            ));
        } else {
            let offset = if (p.0 - q.0).abs() < 0.095 * w {
                24.0 * c.g.s
            } else {
                0.0
            };
            c.text(
                &c.value(v, a),
                (p.0, p.1 - 32.0 * c.g.s - offset),
                Align::Center,
                21.0,
                w * 0.20,
            );
            if u >= 1.0 {
                c.text(
                    &c.value(v, b),
                    (q.0, q.1 - 32.0 * c.g.s),
                    Align::Center,
                    21.0,
                    w * 0.20,
                );
            }
        }
    }
    if slope {
        for side in [false, true] {
            if side && u < 1.0 {
                continue;
            }
            let y_of = |e: &(f32, f32, String, String)| if side { e.1 } else { e.0 };
            ends.sort_by(|a, b| y_of(a).total_cmp(&y_of(b)));
            let gap = 34.0 * c.g.s;
            let mut y = c.y(0.32) - gap;
            let n = ends.len();
            for (i, e) in ends.iter().enumerate() {
                let target = y_of(e);
                y = (y + gap)
                    .max(target)
                    .min(c.y(0.8) - gap * (n - 1 - i) as f32);
                let x = c.x(if side { 0.73 } else { 0.27 });
                let axis = c.x(if side { 0.71 } else { 0.29 });
                c.line((axis, target), (x, y), 1.5, c.ink(0.55));
                c.text(
                    if side { &e.3 } else { &e.2 },
                    (x, y - 16.0 * c.g.s),
                    if side { Align::Left } else { Align::Right },
                    28.0,
                    w * 0.25,
                );
            }
        }
    }
}

fn draw_pair_dot(c: &mut Canvas, x: f32, y: f32, color: [u8; 4], solid: bool) {
    fill_circle(c.pm, x, y, 9.0 * c.g.s, color);
    if !solid {
        fill_circle(c.pm, x, y, 5.0 * c.g.s, c.ctx.theme.color.bg);
    }
}
