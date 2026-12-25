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

fn list<T: serde::de::DeserializeOwned>(
    body: &Value,
    key: &str,
    min: usize,
    max: usize,
) -> Check<Vec<T>> {
    let rows = body[key]
        .as_array()
        .ok_or_else(|| format!("{key}에 배열을 써야 합니다"))?;
    if !(min..=max).contains(&rows.len()) {
        return Err(format!("{key}의 항목 수는 {min}~{max}개여야 합니다"));
    }
    rows.iter()
        .enumerate()
        .map(|(i, row)| T::deserialize(row).map_err(|err| format!("{key}[{i}]: {err}")))
        .collect()
}

fn name(s: &str, color: Option<&str>) -> Check<()> {
    if s.trim().is_empty() || s.contains(['\n', '\r']) {
        return Err("label에는 한 줄의 이름을 써야 합니다".into());
    }
    if color.is_some_and(|c| parse_hex(c).is_none()) {
        return Err(format!("{s}: color에 #RRGGBB 색을 써야 합니다"));
    }
    Ok(())
}

fn number(value: f64) -> Check<()> {
    if value.is_finite() && value.abs() <= 1e100 {
        Ok(())
    } else {
        Err("숫자의 절댓값은 10^100 이하여야 합니다".into())
    }
}

fn flow(body: &Value) -> Check<Flow> {
    let nodes: Vec<Node> = list(body, "nodes", 2, 20)?;
    let raw: Vec<Link> = list(body, "links", 1, 80)?;
    let mut ids = std::collections::HashMap::new();
    for (i, node) in nodes.iter().enumerate() {
        name(&node.label, node.color.as_deref())?;
        if node.id.trim().is_empty() || ids.insert(node.id.as_str(), i).is_some() {
            return Err(format!("nodes[{i}].id는 비어 있거나 중복될 수 없습니다"));
        }
    }
    let (mut incoming, mut outgoing) = (vec![0.0_f64; nodes.len()], vec![0.0_f64; nodes.len()]);
    let mut indegree = vec![0; nodes.len()];
    let mut links = Vec::new();
    let mut pairs = std::collections::HashSet::new();
    for (i, link) in raw.iter().enumerate() {
        let (Some(&a), Some(&b)) = (ids.get(link.source.as_str()), ids.get(link.target.as_str()))
        else {
            return Err(format!(
                "links[{i}]의 source와 target은 nodes의 id를 사용해야 합니다"
            ));
        };
        number(link.value)?;
        if link.value <= 0.0 || !pairs.insert((a, b)) {
            return Err(format!(
                "links[{i}]에는 중복되지 않는 두 노드와 양수를 써야 합니다"
            ));
        }
        outgoing[a] += link.value;
        incoming[b] += link.value;
        indegree[b] += 1;
        links.push((a, b, link.value));
    }
    let sizes: Vec<_> = incoming
        .into_iter()
        .zip(outgoing)
        .map(|(a, b)| a.max(b))
        .collect();
    if sizes.contains(&0.0) {
        return Err("모든 노드가 하나 이상의 링크에 연결되어야 합니다".into());
    }
    let mut queue: std::collections::VecDeque<_> =
        (0..nodes.len()).filter(|&i| indegree[i] == 0).collect();
    let mut levels = vec![0; nodes.len()];
    let mut visited = 0;
    while let Some(i) = queue.pop_front() {
        visited += 1;
        for &(_, b, _) in links.iter().filter(|&&(a, _, _)| a == i) {
            levels[b] = levels[b].max(levels[i] + 1);
            indegree[b] -= 1;
            if indegree[b] == 0 {
                queue.push_back(b);
            }
        }
    }
    if visited != nodes.len() {
        return Err("생키 링크가 순환합니다".into());
    }
    if levels.iter().any(|&level| level >= 5) {
        return Err("생키는 5단계까지 그릴 수 있습니다".into());
    }
    for i in 0..nodes.len() {
        if links.iter().any(|&(_, b, _)| b == i) && links.iter().any(|&(a, _, _)| a == i) {
            let input: f64 = links
                .iter()
                .filter(|&&(_, b, _)| b == i)
                .map(|link| link.2)
                .sum();
            let output: f64 = links
                .iter()
                .filter(|&&(a, _, _)| a == i)
                .map(|link| link.2)
                .sum();
            if (input - output).abs() > sizes[i] * 1e-9 {
                return Err(format!(
                    "중간 노드 {}의 유입량과 유출량이 다릅니다",
                    nodes[i].label
                ));
            }
        }
    }
    links.sort_by_key(|&(a, b, _)| (a, b));
    Ok(Flow {
        nodes,
        links,
        levels,
        sizes,
    })
}

fn parse(body: &Value) -> Check<Chart> {
    let kind = body["type"].as_str().unwrap_or_default();
    for key in [
        "source",
        "title",
        "subtitle",
        "unit",
        "x_label",
        "y_label",
        "highlight",
    ] {
        if body.get(key).is_some_and(|v| v.as_str().is_none()) {
            return Err(format!("{key}에 문자열을 써야 합니다"));
        }
    }
    if body["source"].as_str().is_none_or(|s| s.trim().is_empty()) {
        return Err("출처(source)를 써야 합니다".into());
    }
    match kind {
        "scatter" => {
            let data: Vec<Point> = list(body, "data", 2, 60)?;
            for point in &data {
                name(&point.label, point.color.as_deref())?;
                number(point.x)?;
                number(point.y)?;
            }
            if let Some(label) = body["highlight"].as_str() {
                if data.iter().filter(|p| p.label == label).count() != 1 {
                    return Err("highlight는 산점도의 항목 하나를 가리켜야 합니다".into());
                }
            }
            Ok(Chart::Scatter(data))
        }
        "waterfall" => {
            let data: Vec<Step> = list(body, "data", 2, 10)?;
            for step in &data {
                name(&step.label, step.color.as_deref())?;
                number(step.value)?;
            }
            Ok(Chart::Waterfall(data))
        }
        "sankey" => flow(body).map(Chart::Sankey),
        "area" | "race" | "multiples" => {
            let labels: Vec<String> = list(body, "labels", 2, 240)?;
            for label in &labels {
                name(label, None)?;
            }
            let limit = match kind {
                "area" => 6,
                "race" => 20,
                _ => 12,
            };
            let series: Vec<Series> = list(body, "series", 2, limit)?;
            let mut names = std::collections::HashSet::new();
            for line in &series {
                name(&line.label, line.color.as_deref())?;
                if !names.insert(&line.label) || line.values.len() != labels.len() {
                    return Err(format!(
                        "{}: 이름은 고유해야 하며 values의 개수는 labels와 같아야 합니다",
                        line.label
                    ));
                }
                for &value in &line.values {
                    number(value)?;
                    if kind != "multiples" && value < 0.0 {
                        return Err(format!("{}: values에 음수를 쓸 수 없습니다", line.label));
                    }
                }
            }
            if kind == "race"
                && body.get("top").is_some_and(|v| {
                    v.as_u64()
                        .is_none_or(|n| !(1..=8).contains(&n) || n > series.len() as u64)
                })
            {
                return Err("top에 1~8 사이에서 계열 수 이하인 정수를 써야 합니다".into());
            }
            if kind == "area" && body.get("percent").is_some_and(|v| !v.is_boolean()) {
                return Err("percent에 true 또는 false를 써야 합니다".into());
            }
            Ok(Chart::Series(labels, series))
        }
        _ => Err(format!("지원하지 않는 차트 종류입니다: {kind}")),
    }
}

pub(crate) fn validate(body: &Value) -> Vec<String> {
    parse(body).err().into_iter().collect()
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

fn waterfall_bounds(data: &[Step]) -> Vec<(f64, f64)> {
    let mut prev = 0.0;
    data.iter()
        .map(|d| {
            let start = if d.total { 0.0 } else { prev };
            prev = start + d.value;
            (start, prev)
        })
        .collect()
}

fn waterfall(c: &mut Canvas, p: Plot, data: &[Step], unit: &str) {
    let bounds = waterfall_bounds(data);
    let (lo, hi) = range(bounds.iter().flat_map(|&(a, b)| [a, b]));
    let axis = Axis::new(lo.min(0.0), hi.max(0.0));
    c.y_axis(p, axis, unit);
    let y = |v| p.y + p.h * (1.0 - axis.ratio(v));
    let slot = p.w / data.len() as f32;
    let w = slot * 0.62;
    for (i, (d, &(start, end))) in data.iter().zip(&bounds).enumerate() {
        let x = p.x + slot * (i as f32 + 0.5);
        let f = vengine_core::effects::ease(c.reveal * data.len() as f32 - i as f32);
        if f <= 0.0 {
            break;
        }
        let tip = y(start) + (y(end) - y(start)) * f;
        let top = y(start).min(tip);
        let h = (y(start) - tip).abs().max(2.0 * c.s);
        let color = d
            .color
            .as_deref()
            .and_then(parse_hex)
            .unwrap_or(if d.total {
                c.accent
            } else if d.value < 0.0 {
                COLORS[4]
            } else {
                COLORS[2]
            });
        fill_rect(c.pm, x - w / 2.0, top, w, h, color, 1.0);
        if f >= 1.0
            && data
                .get(i + 1)
                .is_some_and(|next| !next.total || (bounds[i].1 - next.value).abs() < 1e-8)
        {
            c.line(
                (x + w / 2.0, y(end)),
                (x + slot - w / 2.0, y(end)),
                c.muted,
                1.8,
            );
        }
        let value = if !d.total && d.value > 0.0 {
            format!("+{}", num(d.value))
        } else {
            num(d.value)
        };
        c.text(&value, x, top - 42.0 * c.s, slot, 31.0, Align::Center, true);
        c.text(
            &d.label,
            x,
            p.y + p.h + 17.0 * c.s,
            slot - 8.0 * c.s,
            28.0,
            Align::Center,
            false,
        );
    }
}

fn sankey(c: &mut Canvas, p: Plot, flow: &Flow, unit: &str) {
    let Flow {
        nodes,
        links,
        levels,
        sizes,
    } = flow;
    let depth = *levels.iter().max().unwrap_or(&1);
    let columns: Vec<Vec<usize>> = (0..=depth)
        .map(|level| (0..nodes.len()).filter(|&i| levels[i] == level).collect())
        .collect();
    let gap = (34.0 * c.s).min(p.h * 0.6 / nodes.len() as f32);
    let scale = columns
        .iter()
        .map(|col| {
            f64::from(p.h - gap * (col.len() - 1) as f32)
                / col.iter().map(|&i| sizes[i]).sum::<f64>()
        })
        .fold(f64::INFINITY, f64::min);
    let width = 21.0 * c.s;
    let mut x = vec![0.0; nodes.len()];
    let mut y = vec![0.0; nodes.len()];
    let mut h = vec![0.0; nodes.len()];
    for (col, items) in columns.iter().enumerate() {
        let used = items
            .iter()
            .map(|&i| (sizes[i] * scale) as f32)
            .sum::<f32>()
            + gap * (items.len() - 1) as f32;
        let mut top = p.y + (p.h - used) / 2.0;
        for &i in items {
            x[i] = p.x + p.w * (col as f32 / depth as f32) - width / 2.0;
            y[i] = top;
            h[i] = (sizes[i] * scale) as f32;
            top += h[i] + gap;
        }
    }
    let mut input = y.clone();
    let mut output = y.clone();
    for &(a, b, v) in links {
        let (x0, x1) = (x[a] + width, x[b]);
        let mid = (x0 + x1) / 2.0;
        let (y0, y1) = (output[a], input[b]);
        let h = (v * scale) as f32;
        let mut path = PathBuilder::new();
        path.move_to(x0, y0);
        path.cubic_to(mid, y0, mid, y1, x1, y1);
        path.line_to(x1, y1 + h);
        path.cubic_to(mid, y1 + h, mid, y0 + h, x0, y0 + h);
        path.close();
        let u = vengine_core::effects::ease(c.reveal * depth as f32 - levels[a] as f32);
        c.fill(path, series_color(nodes[a].color.as_deref(), a), 0.48 * u);
        output[a] += h;
        input[b] += h;
    }
    for (i, node) in nodes.iter().enumerate() {
        let color = series_color(node.color.as_deref(), i);
        fill_rect(c.pm, x[i], y[i], width, h[i], color, 1.0);
        let label = format!("{} · {}{unit}", node.label, num(sizes[i]));
        let (at, align, top, max) = if levels[i] == 0 {
            (
                x[i] - 13.0 * c.s,
                Align::Right,
                y[i] + (h[i] - 35.0 * c.s) / 2.0,
                p.x - 50.0 * c.s,
            )
        } else if levels[i] == depth {
            (
                x[i] + width + 13.0 * c.s,
                Align::Left,
                y[i] + (h[i] - 35.0 * c.s) / 2.0,
                p.x - 50.0 * c.s,
            )
        } else {
            (
                x[i] + width / 2.0,
                Align::Center,
                y[i] - 34.0 * c.s,
                p.w / depth as f32 * 0.92,
            )
        };
        c.text(&label, at, top, max, 25.0, align, true);
    }
}

// 시점 사이를 보간한다. 누적 띠는 위·아래 경계에서 같은 x를 사용한다.
fn trace(mut points: Vec<(f32, f32)>, progress: f32) -> Vec<(f32, f32)> {
    if progress >= 1.0 || points.len() < 2 {
        return points;
    }
    let at = progress * (points.len() - 1) as f32;
    let i = (at.floor() as usize).min(points.len() - 2);
    let (x, y) = points[i];
    let (dx, dy) = points[i + 1];
    points[i + 1] = (x + (dx - x) * at.fract(), y + (dy - y) * at.fract());
    points.truncate(i + 2);
    points
}

fn area(
    c: &mut Canvas,
    mut p: Plot,
    labels: &[String],
    lines: &[Series],
    unit: &str,
    percent: bool,
) {
    let n = labels.len();
    let totals: Vec<f64> = (0..n)
        .map(|i| lines.iter().map(|line| line.values[i]).sum())
        .collect();
    let hi = if percent {
        100.0
    } else {
        totals.iter().copied().fold(0.0, f64::max)
    };
    let axis = if percent {
        Axis {
            lo: 0.0,
            hi,
            ticks: 4,
        }
    } else {
        Axis::new(0.0, hi)
    };
    let legend_y = p.y - 53.0 * c.s;
    let slot = p.w / lines.len() as f32;
    for (i, line) in lines.iter().enumerate() {
        let x = p.x + i as f32 * slot;
        fill_circle(
            c.pm,
            x + 7.0 * c.s,
            legend_y + 18.0 * c.s,
            7.0 * c.s,
            series_color(line.color.as_deref(), i),
        );
        c.text(
            &line.label,
            x + 23.0 * c.s,
            legend_y,
            slot - 30.0 * c.s,
            27.0,
            Align::Left,
            true,
        );
    }
    p.y += 10.0 * c.s;
    p.h -= 10.0 * c.s;
    c.y_axis(p, axis, if percent { "%" } else { unit });
    c.categories(p, labels);
    let mut bottom = vec![0.0; n];
    let xy = |i, v| {
        (
            p.x + p.w * i as f32 / (n - 1) as f32,
            p.y + p.h * (1.0 - axis.ratio(v)),
        )
    };
    for (row, line) in lines.iter().enumerate() {
        let top: Vec<_> = (0..n)
            .map(|i| {
                let v = if percent && totals[i] > 0.0 {
                    line.values[i] / totals[i] * 100.0
                } else {
                    line.values[i]
                };
                bottom[i] + v
            })
            .collect();
        let color = series_color(line.color.as_deref(), row);
        let mut pb = PathBuilder::new();
        let (x, y) = xy(0, top[0]);
        pb.move_to(x, y);
        let tops = trace(
            top.iter().enumerate().map(|(i, &v)| xy(i, v)).collect(),
            c.reveal,
        );
        for &(x, y) in tops.iter().skip(1) {
            pb.line_to(x, y);
        }
        for (x, y) in trace(
            bottom.iter().enumerate().map(|(i, &v)| xy(i, v)).collect(),
            c.reveal,
        )
        .into_iter()
        .rev()
        {
            pb.line_to(x, y);
        }
        pb.close();
        c.fill(pb, color, 0.70);
        stroke_poly(c.pm, &tops, 2.8 * c.s, color, 1.0);
        bottom = top;
    }
}

fn ranks(lines: &[Series], at: usize) -> Vec<usize> {
    let mut order: Vec<_> = (0..lines.len()).collect();
    order.sort_by(|&a, &b| {
        lines[b].values[at]
            .total_cmp(&lines[a].values[at])
            .then_with(|| a.cmp(&b))
    });
    let mut ranks = vec![0; lines.len()];
    for (position, i) in order.into_iter().enumerate() {
        ranks[i] = position;
    }
    ranks
}

fn race(c: &mut Canvas, p: Plot, labels: &[String], lines: &[Series], body: &Value, ctx: &DrawCtx) {
    let unit = body["unit"].as_str().unwrap_or("");
    let top = body["top"].as_u64().unwrap_or(lines.len().min(6) as u64) as usize;
    let duration = (ctx.span.1 - ctx.span.0).max(0.001);
    let hold = (duration * 0.12).min(0.65);
    let q = ((ctx.t - ctx.span.0) / (duration - hold)).clamp(0.0, 1.0) * (labels.len() - 1) as f32;
    let a = q.floor() as usize;
    let b = (a + 1).min(labels.len() - 1);
    let f = vengine_core::effects::ease(q.fract());
    let first = ranks(lines, a);
    let second = ranks(lines, b);
    let max = lines
        .iter()
        .flat_map(|s| s.values.iter())
        .copied()
        .fold(0.0_f64, f64::max);
    let axis = Axis::new(0.0, max);
    let row = (p.h / top as f32).min(100.0 * c.s);
    let bar_h = row * 0.64;
    let top_y = p.y + (p.h - row * top as f32) / 2.0;
    for (r, v) in axis.ticks() {
        let x = p.x + p.w * r;
        c.line((x, top_y), (x, top_y + row * top as f32), c.grid, 1.6);
        c.text(
            &num(v),
            x,
            top_y + row * top as f32 + 17.0 * c.s,
            p.w / 6.0,
            26.0,
            Align::Center,
            false,
        );
    }
    c.text(
        &labels[if f < 0.5 { a } else { b }],
        p.x + p.w,
        top_y - 70.0 * c.s,
        p.w * 0.45,
        43.0,
        Align::Right,
        true,
    );
    let mut rows = Vec::new();
    for (i, s) in lines.iter().enumerate() {
        let from = first[i].min(top) as f32;
        let to = second[i].min(top) as f32;
        let pos = from + (to - from) * f;
        let alpha = (top as f32 - pos).clamp(0.0, 1.0);
        if alpha > 0.01 {
            let value = s.values[a] + (s.values[b] - s.values[a]) * f as f64;
            rows.push((i, pos.min(top as f32 - 1.0), value, alpha));
        }
    }
    rows.sort_by(|a, b| a.2.total_cmp(&b.2));
    for (i, pos, value, alpha) in rows {
        let s = &lines[i];
        let y = top_y + row * pos + (row - bar_h) / 2.0;
        let w = p.w * axis.ratio(value);
        let color = series_color(s.color.as_deref(), i);
        if w > 0.0 {
            fill_round_rect(c.pm, p.x, y, w, bar_h, 5.0 * c.s, color, alpha);
        }
        let name_w = p.x - 110.0 * c.s;
        for (text, x, align, max) in [
            (s.label.clone(), p.x - 19.0 * c.s, Align::Right, name_w),
            (
                format!(
                    "{}{unit}",
                    num(if unit == "대" || unit == "명" {
                        value.round()
                    } else {
                        value
                    })
                ),
                p.x + w + 13.0 * c.s,
                Align::Left,
                165.0 * c.s,
            ),
        ] {
            let l = fit(c.te, &text, 30.0 * c.s, Weight::Bold, c.ink, max, 1);
            c.log
                .push(c.te.draw(c.pm, &l, x, y + (bar_h - l.height) / 2.0, align, alpha, 0.0));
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn waterfall_sets_total_and_continues_with_signed_changes() {
        let chart = parse(&json!({
            "type":"waterfall", "source":"예시",
            "data":[{"label":"시작","value":10,"total":true},{"label":"비용","value":-18},
                    {"label":"중간","value":-8,"total":true},{"label":"수익","value":4}]
        }))
        .unwrap();
        let Chart::Waterfall(steps) = chart else {
            panic!("expected waterfall")
        };
        assert_eq!(
            waterfall_bounds(&steps),
            [(0.0, 10.0), (10.0, -8.0), (0.0, -8.0), (-8.0, -4.0)]
        );
    }

    #[test]
    fn sankey_rejects_cycle_and_unbalanced_intermediate_node() {
        let mut body = json!({
            "type":"sankey", "source":"예시",
            "nodes":[{"id":"a","label":"A"},{"id":"b","label":"B"},{"id":"c","label":"C"}],
            "links":[{"source":"a","target":"b","value":2},{"source":"b","target":"c","value":2}]
        });
        let Chart::Sankey(parsed) = parse(&body).unwrap() else {
            panic!("expected sankey")
        };
        assert_eq!(parsed.levels, vec![0, 1, 2]);
        body["links"][1]["value"] = json!(3);
        assert!(validate(&body)[0].contains("유입량"));
        body["links"][1]["target"] = json!("a");
        body["links"]
            .as_array_mut()
            .unwrap()
            .push(json!({"source":"a","target":"c","value":2}));
        assert!(validate(&body)[0].contains("순환"));
    }

    #[test]
    fn race_rank_changes_and_ties_follow_input_order() {
        let series = [
            Series {
                label: "A".into(),
                color: None,
                values: vec![10.0, 12.0, 15.0],
            },
            Series {
                label: "B".into(),
                color: None,
                values: vec![8.0, 12.0, 20.0],
            },
        ];
        assert_eq!(ranks(&series, 0), vec![0, 1]);
        assert_eq!(ranks(&series, 1), vec![0, 1]);
        assert_eq!(ranks(&series, 2), vec![1, 0]);
    }
}
