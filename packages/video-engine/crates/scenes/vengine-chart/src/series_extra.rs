mod flows;
mod parse;
#[cfg(test)]
mod tests;
mod trends;

use flows::{sankey, waterfall};
use parse::parse;
pub(crate) use parse::validate;
use trends::{area, race, trace};

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{FillRule, PathBuilder, Pixmap, Transform};
use vengine_core::{DrawCtx, TextBox, draw::parse_hex, effects::source_anchor};
use vengine_text::{Align, Weight};

use crate::Fonts;
use crate::paint::{fill_circle, fill_rect, fill_round_rect, mix, paint, stroke_line, stroke_poly};
use crate::ready::{fit, fmt_num};

type Ink = [u8; 4];
type Check<T> = Result<T, String>;

const COLORS: [Ink; 6] = [
    [80, 174, 216, 255],
    [242, 158, 76, 255],
    [95, 188, 147, 255],
    [193, 148, 226, 255],
    [229, 117, 139, 255],
    [224, 202, 99, 255],
];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Point {
    label: String,
    x: f64,
    y: f64,
    color: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    label: String,
    value: f64,
    #[serde(default)]
    total: bool,
    color: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Node {
    id: String,
    label: String,
    color: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Link {
    source: String,
    target: String,
    value: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Series {
    label: String,
    values: Vec<f64>,
    color: Option<String>,
}

struct Flow {
    nodes: Vec<Node>,
    links: Vec<(usize, usize, f64)>,
    levels: Vec<usize>,
    sizes: Vec<f64>,
}

enum Chart {
    Scatter(Vec<Point>),
    Waterfall(Vec<Step>),
    Sankey(Flow),
    Series(Vec<String>, Vec<Series>),
}

#[derive(Clone, Copy)]
struct Plot {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

#[derive(Clone, Copy)]
struct Axis {
    lo: f64,
    hi: f64,
    ticks: usize,
}

impl Axis {
    fn new(lo: f64, hi: f64) -> Self {
        let (lo, hi) = if lo == hi {
            if lo == 0.0 {
                (0.0, 1.0)
            } else {
                let pad = (lo.abs() * 0.2).max(f64::MIN_POSITIVE);
                (lo - pad, hi + pad)
            }
        } else {
            (lo, hi)
        };
        let raw = ((hi - lo) / 4.0).max(f64::MIN_POSITIVE);
        let mag = 10_f64.powf(raw.log10().floor());
        let step = [1.0, 2.0, 2.5, 5.0, 10.0]
            .into_iter()
            .map(|v| v * mag)
            .find(|&v| v >= raw)
            .unwrap_or(raw);
        let lo = (lo / step).floor() * step;
        let ticks = ((hi - lo) / step - 1e-10).ceil().clamp(1.0, 8.0) as usize;
        Self {
            lo,
            hi: lo + ticks as f64 * step,
            ticks,
        }
    }

    fn ratio(self, v: f64) -> f32 {
        ((v - self.lo) / (self.hi - self.lo)).clamp(0.0, 1.0) as f32
    }

    fn ticks(self) -> impl Iterator<Item = (f32, f64)> {
        (0..=self.ticks).map(move |i| {
            let r = i as f64 / self.ticks as f64;
            let span = self.hi - self.lo;
            let value = self.lo + r * span;
            (
                r as f32,
                if value.abs() < span * 1e-14 {
                    0.0
                } else {
                    value
                },
            )
        })
    }
}

fn range(values: impl Iterator<Item = f64>) -> (f64, f64) {
    values.fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| {
        (lo.min(v), hi.max(v))
    })
}

fn num(v: f64) -> String {
    if v != 0.0 && (v.abs() < 0.01 || v.abs() >= 1e9) {
        format!("{v:.2e}")
    } else {
        fmt_num(v)
    }
}

fn series_color(color: Option<&str>, i: usize) -> Ink {
    color
        .and_then(parse_hex)
        .unwrap_or(COLORS[i % COLORS.len()])
}

struct Canvas<'a> {
    reveal: f32,
    pm: &'a mut Pixmap,
    te: &'a Fonts,
    log: &'a mut Vec<TextBox>,
    ink: Ink,
    muted: Ink,
    grid: Ink,
    bg: Ink,
    accent: Ink,
    s: f32,
}

impl Canvas<'_> {
    #[allow(clippy::too_many_arguments)]
    fn text(
        &mut self,
        text: &str,
        x: f32,
        y: f32,
        width: f32,
        px: f32,
        align: Align,
        strong: bool,
    ) -> f32 {
        if text.is_empty() {
            return 0.0;
        }
        let l = fit(
            self.te,
            text,
            px * self.s,
            if strong { Weight::Bold } else { Weight::Medium },
            if strong { self.ink } else { self.muted },
            width.max(1.0),
            1,
        );
        self.log
            .push(self.te.draw(self.pm, &l, x, y, align, 1.0, 0.0));
        l.height
    }

    fn line(&mut self, a: (f32, f32), b: (f32, f32), color: Ink, width: f32) {
        stroke_line(self.pm, a, b, width * self.s, color);
    }

    fn y_axis(&mut self, p: Plot, axis: Axis, unit: &str) {
        for (r, v) in axis.ticks() {
            let y = p.y + p.h * (1.0 - r);
            self.line((p.x, y), (p.x + p.w, y), self.grid, 1.6);
            self.text(
                &format!("{}{unit}", num(v)),
                p.x - 14.0 * self.s,
                y - 16.0 * self.s,
                p.x - 40.0 * self.s,
                25.0,
                Align::Right,
                false,
            );
        }
    }

    fn categories(&mut self, p: Plot, labels: &[String]) {
        let intervals = (labels.len() - 1).min(5);
        for j in 0..=intervals {
            let i = j * (labels.len() - 1) / intervals;
            let x = p.x + p.w * i as f32 / (labels.len() - 1) as f32;
            self.text(
                &labels[i],
                x,
                p.y + p.h + 12.0 * self.s,
                p.w / 6.0,
                28.0,
                Align::Center,
                false,
            );
        }
    }

    fn fill(&mut self, pb: PathBuilder, c: Ink, alpha: f32) {
        if let Some(path) = pb.finish() {
            self.pm.fill_path(
                &path,
                &paint(c, alpha),
                FillRule::Winding,
                Transform::identity(),
                None,
            );
        }
    }
}

fn scatter(c: &mut Canvas, p: Plot, body: &Value, data: &[Point]) {
    let (lo, hi) = range(data.iter().map(|d| d.x));
    let xa = Axis::new(lo, hi);
    let (lo, hi) = range(data.iter().map(|d| d.y));
    let ya = Axis::new(lo, hi);
    c.y_axis(p, ya, "");
    for (r, v) in xa.ticks() {
        let x = p.x + p.w * r;
        c.line((x, p.y), (x, p.y + p.h), c.grid, 1.6);
        c.text(
            &num(v),
            x,
            p.y + p.h + 12.0 * c.s,
            p.w / 8.0,
            26.0,
            Align::Center,
            false,
        );
    }
    c.text(
        body["y_label"].as_str().unwrap_or(""),
        p.x,
        p.y - 52.0 * c.s,
        p.w,
        30.0,
        Align::Left,
        true,
    );
    c.text(
        body["x_label"].as_str().unwrap_or(""),
        p.x + p.w,
        p.y + p.h + 55.0 * c.s,
        p.w,
        30.0,
        Align::Right,
        true,
    );
    let highlight = body["highlight"].as_str();
    let positions: Vec<_> = data
        .iter()
        .map(|d| (p.x + p.w * xa.ratio(d.x), p.y + p.h * (1.0 - ya.ratio(d.y))))
        .collect();
    let mut occupied = Vec::<(f32, f32, f32, f32)>::new();
    for bright in [true, false] {
        for (i, (d, &(x, y))) in data.iter().zip(&positions).enumerate() {
            if (highlight == Some(d.label.as_str())) != bright {
                continue;
            }
            let color = d.color.as_deref().and_then(parse_hex).unwrap_or(if bright {
                c.accent
            } else {
                COLORS[0]
            });
            let delay = if bright {
                0.0
            } else {
                0.8 * i as f32 / data.len() as f32
            };
            let appear = vengine_core::effects::ease((c.reveal - delay) / 0.2);
            if appear == 0.0 {
                continue;
            }
            if bright {
                fill_circle(c.pm, x, y, 23.0 * c.s * appear, mix(color, c.bg, 0.70));
            }
            fill_circle(
                c.pm,
                x,
                y,
                (if bright { 12.0 } else { 8.0 }) * c.s * appear,
                color,
            );
            let label_w = 180.0 * c.s;
            let layout = fit(
                c.te,
                &d.label,
                26.0 * c.s,
                if bright { Weight::Bold } else { Weight::Medium },
                if bright { c.ink } else { c.muted },
                label_w,
                1,
            );
            for (left, above) in [(false, true), (true, true), (false, false), (true, false)] {
                let lx = if left {
                    x - layout.width - 15.0 * c.s
                } else {
                    x + 15.0 * c.s
                };
                let ly = if above {
                    y - layout.height - 7.0 * c.s
                } else {
                    y + 7.0 * c.s
                };
                let box_ = (lx, ly, lx + layout.width, ly + layout.height);
                let hits = occupied
                    .iter()
                    .any(|&(a, b, e, f)| lx < e && box_.2 > a && ly < f && box_.3 > b);
                let hits_point = positions.iter().enumerate().any(|(j, &(xx, yy))| {
                    i != j
                        && lx < xx + 9.0 * c.s
                        && box_.2 > xx - 9.0 * c.s
                        && ly < yy + 9.0 * c.s
                        && box_.3 > yy - 9.0 * c.s
                });
                if lx < p.x
                    || box_.2 > p.x + p.w
                    || ly < p.y
                    || box_.3 > p.y + p.h
                    || hits
                    || hits_point
                {
                    continue;
                }
                c.log
                    .push(c.te.draw(c.pm, &layout, lx, ly, Align::Left, 1.0, 0.0));
                occupied.push(box_);
                break;
            }
        }
    }
}

fn multiples(c: &mut Canvas, p: Plot, labels: &[String], lines: &[Series], unit: &str) {
    let cols = if lines.len() <= 4 {
        2
    } else if lines.len() <= 9 {
        3
    } else {
        4
    };
    let rows = lines.len().div_ceil(cols);
    let cell_w = p.w / cols as f32;
    let cell_h = p.h / rows as f32;
    let (lo, hi) = range(lines.iter().flat_map(|s| s.values.iter().copied()));
    let axis = Axis::new(lo, hi);
    for (i, series) in lines.iter().enumerate() {
        let x = p.x + (i % cols) as f32 * cell_w;
        let y = p.y + (i / cols) as f32 * cell_h;
        let axis_w = 88.0 * c.s;
        let inset = 20.0 * c.s;
        fill_round_rect(
            c.pm,
            x + inset,
            y,
            cell_w - 2.0 * inset,
            cell_h - inset,
            12.0 * c.s,
            c.grid,
            0.28,
        );
        let panel = Plot {
            x: x + axis_w + inset,
            y: y + 57.0 * c.s,
            w: cell_w - axis_w - 3.0 * inset,
            h: cell_h - 105.0 * c.s,
        };
        c.text(
            &series.label,
            x + 2.0 * inset,
            y + 6.0 * c.s,
            cell_w * 0.5,
            28.0,
            Align::Left,
            true,
        );
        let last = *series.values.last().unwrap_or(&0.0);
        c.text(
            &format!("{}{unit}", num(last)),
            x + cell_w - 2.0 * inset,
            y + 6.0 * c.s,
            cell_w * 0.36,
            27.0,
            Align::Right,
            true,
        );
        for (r, v) in [
            (0.0, axis.lo),
            (0.5, (axis.lo + axis.hi) / 2.0),
            (1.0, axis.hi),
        ] {
            let yy = panel.y + panel.h * (1.0 - r);
            c.line((panel.x, yy), (panel.x + panel.w, yy), c.grid, 1.3);
            if r != 0.5 {
                c.text(
                    &num(v),
                    panel.x - 10.0 * c.s,
                    yy - 14.0 * c.s,
                    axis_w - 8.0 * c.s,
                    22.0,
                    Align::Right,
                    false,
                );
            }
        }
        let pts: Vec<_> = series
            .values
            .iter()
            .enumerate()
            .map(|(j, &v)| {
                (
                    panel.x + panel.w * j as f32 / (labels.len() - 1) as f32,
                    panel.y + panel.h * (1.0 - axis.ratio(v)),
                )
            })
            .collect();
        let color = series_color(series.color.as_deref(), i);
        let pts = trace(pts, c.reveal);
        stroke_poly(c.pm, &pts, 4.0 * c.s, color, 1.0);
        if let Some(&(xx, yy)) = pts.last() {
            fill_circle(c.pm, xx, yy, 5.5 * c.s, color);
        }
        for (label, xx, align) in [
            (&labels[0], panel.x, Align::Left),
            (&labels[labels.len() - 1], panel.x + panel.w, Align::Right),
        ] {
            c.text(
                label,
                xx,
                panel.y + panel.h + 5.0 * c.s,
                panel.w * 0.47,
                22.0,
                align,
                false,
            );
        }
    }
}

pub(crate) fn draw(
    body: &Value,
    pm: &mut Pixmap,
    ctx: &DrawCtx,
    log: &mut Vec<TextBox>,
    te: &Fonts,
) {
    let Ok(chart) = parse(body) else { return };
    let theme = &ctx.theme.color;
    let (w, h) = (pm.width() as f32, pm.height() as f32);
    let s = w.min(h * 16.0 / 9.0) / 1920.0;
    let duration = ((ctx.span.1 - ctx.span.0) * 0.65).clamp(0.01, 1.8);
    let mut c = Canvas {
        reveal: ((ctx.t - ctx.span.0) / duration).clamp(0.0, 1.0),
        pm,
        te,
        log,
        ink: theme.ink,
        muted: theme.muted,
        grid: mix(theme.muted, theme.bg, 0.74),
        bg: theme.bg,
        accent: theme.highlight,
        s,
    };
    let source = body["source"].as_str().unwrap_or("");
    let title = body["title"].as_str().unwrap_or("");
    let subtitle = body["subtitle"].as_str().unwrap_or("");
    let credit = fit(te, source, 28.0 * s, Weight::Medium, c.muted, w * 0.43, 1);
    let (sx, sy, right) = source_anchor(ctx.size, credit.height);
    c.log.push(te.draw_credit(
        c.pm,
        &credit,
        sx,
        sy,
        if right { Align::Right } else { Align::Left },
        1.0,
    ));
    let y = if right {
        (sy + credit.height + 6.0 * s).max(64.0 * s)
    } else {
        110.0 * s
    };
    let head = c.text(title, 96.0 * s, y, w - 192.0 * s, 64.0, Align::Left, true);
    let sub = c.text(
        subtitle,
        96.0 * s,
        y + head + 5.0 * s,
        w - 192.0 * s,
        34.0,
        Align::Left,
        false,
    );
    let top = (y + head + sub + 87.0 * s).max(200.0 * s);
    let bottom = if right { h - 285.0 * s } else { h * 0.54 };
    if bottom - top < 120.0 * s {
        return;
    }
    let p = Plot {
        x: 215.0 * s,
        y: top,
        w: w - 330.0 * s,
        h: bottom - top,
    };
    let unit = body["unit"].as_str().unwrap_or("");
    match chart {
        Chart::Scatter(data) => scatter(&mut c, p, body, &data),
        Chart::Waterfall(data) => waterfall(&mut c, p, &data, unit),
        Chart::Sankey(flow) => sankey(
            &mut c,
            Plot {
                x: w * 0.235,
                w: w * 0.53,
                ..p
            },
            &flow,
            unit,
        ),
        Chart::Series(labels, lines) => match body["type"].as_str() {
            Some("area") => area(
                &mut c,
                p,
                &labels,
                &lines,
                unit,
                body["percent"].as_bool().unwrap_or(false),
            ),
            Some("race") => race(
                &mut c,
                Plot {
                    x: w * 0.235,
                    w: w * 0.63,
                    ..p
                },
                &labels,
                &lines,
                body,
                ctx,
            ),
            _ => multiples(
                &mut c,
                Plot {
                    x: 77.0 * s,
                    w: w - 154.0 * s,
                    ..p
                },
                &labels,
                &lines,
                unit,
            ),
        },
    }
}
