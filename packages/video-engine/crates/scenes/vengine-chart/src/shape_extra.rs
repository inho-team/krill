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

fn transfer_range(v: &Value) -> Result<std::ops::Range<usize>, String> {
    let spec = &v["transfer"];
    if string(v, "layout") != "disc" || v.get("mask").is_some() {
        return Err("transfer는 layout: disc일 때만 쓸 수 있습니다".into());
    }
    let count = spec["count"]
        .as_u64()
        .filter(|n| (1..=2000).contains(n))
        .ok_or("transfer.count는 1부터 2000까지의 정수여야 합니다")? as usize;
    let group = spec
        .get("group")
        .map(|value| {
            value
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or("transfer.group에는 이동할 묶음의 label을 적어야 합니다")
        })
        .transpose()?;
    let mut offset = 0usize;
    let mut available = 0usize;
    for item in rows(v, "data") {
        let n = num(item, "value")
            .filter(|n| *n >= 0.0 && *n <= 2000.0 && n.fract() == 0.0)
            .ok_or("transfer는 칸 수가 정수인 인라인 data가 필요합니다")? as usize;
        if group.is_none() {
            available += n;
        }
        if group == Some(string(item, "label")) {
            available = n;
            break;
        }
        if group.is_some() {
            offset += n;
        }
    }
    if count > available {
        return Err("transfer.count는 이동 대상 묶음의 칸 수 이하여야 합니다".into());
    }
    for (key, minimum) in [("at", 0.0), ("dur", 0.1)] {
        if spec.get(key).is_some()
            && !num(spec, key).is_some_and(|x| (minimum..=3600.0).contains(&x))
        {
            return Err(format!(
                "transfer.{key}의 범위는 {minimum}초부터 3600초까지입니다"
            ));
        }
    }
    for key in ["from_label", "to_label"] {
        if spec.get(key).is_some() && spec[key].as_str().is_none() {
            return Err(format!("transfer.{key}는 문자열이어야 합니다"));
        }
    }
    Ok(offset..offset + count)
}

fn transfer_progress(time: f32, start: f32, duration: f32, index: usize, len: usize) -> f32 {
    let offset = duration * 0.38 * index as f32 / len.saturating_sub(1).max(1) as f32;
    vengine_core::effects::ease(pr(time, start + offset, duration * 0.62))
}

/// "HH:MM"(00:00~23:59)을 자정부터의 분으로 바꾼다.
fn parse_hhmm(v: &Value) -> Option<u32> {
    let (h, m) = v.as_str()?.split_once(':')?;
    let digits = |t: &str, n: usize| t.len() == n && t.bytes().all(|b| b.is_ascii_digit());
    if !(digits(h, 2) && digits(m, 2)) {
        return None;
    }
    let (h, m) = (h.parse::<u32>().ok()?, m.parse::<u32>().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

fn clock_errors(v: &Value) -> Vec<String> {
    ["from", "to"]
        .into_iter()
        .filter(|key| parse_hhmm(&v[*key]).is_none())
        .map(|key| format!("clock의 {key}는 \"HH:MM\"(00:00~23:59) 문자열이어야 합니다"))
        .collect()
}

/// scale의 shape·orient·markers 검사(숫자 범위 검사는 호출한 쪽이 한다).
fn scale_errors(v: &Value, min: f64, max: f64) -> Vec<String> {
    let mut errors = Vec::new();
    let shape = if v.get("shape").is_some() {
        string(v, "shape")
    } else {
        "line"
    };
    if !matches!(shape, "line" | "arc" | "clock") {
        errors.push("shape은 line·arc·clock 중 하나를 써야 합니다".into());
        return errors;
    }
    if v.get("orient").is_some() {
        if shape != "line" {
            errors.push("orient는 shape: line에서만 쓸 수 있습니다".into());
        } else if !matches!(string(v, "orient"), "horizontal" | "vertical") {
            errors.push("orient는 horizontal·vertical 중 하나를 써야 합니다".into());
        }
    }
    if let Some(list) = v.get("markers") {
        let rows = list.as_array().map(Vec::as_slice).unwrap_or(&[]);
        if shape != "line" {
            errors.push("markers는 shape: line에서만 쓸 수 있습니다".into());
        }
        if !(1..=4).contains(&rows.len()) {
            errors.push("markers에는 표지를 1개에서 4개까지 적어야 합니다".into());
        }
        let in_range = |x: Option<f64>| x.is_some_and(|x| (min..=max).contains(&x));
        for (i, m) in rows.iter().enumerate() {
            if string(m, "label").trim().is_empty() {
                errors.push(format!("markers[{i}].label에 이름표를 적어야 합니다"));
            }
            if !in_range(num(m, "value")) {
                errors.push(format!(
                    "markers[{i}].value는 min과 max 사이의 숫자여야 합니다"
                ));
            }
            if m.get("from").is_some() && !in_range(num(m, "from")) {
                errors.push(format!(
                    "markers[{i}].from은 min과 max 사이의 숫자여야 합니다"
                ));
            }
            if m.get("at").is_some()
                && serde_json::from_value::<vengine_core::TimeRef>(m["at"].clone()).is_err()
            {
                errors.push(format!("markers[{i}].at은 시각 참조여야 합니다"));
            }
            if m.get("dur").is_some() && !num(m, "dur").is_some_and(|x| (0.1..=3600.0).contains(&x))
            {
                errors.push(format!(
                    "markers[{i}].dur의 범위는 0.1초부터 3600초까지입니다"
                ));
            }
        }
    }
    errors
}

pub(crate) fn validate(v: &Value) -> Vec<String> {
    let ty = string(v, "type");
    let mut errors = Vec::new();
    if ty == "waffle" {
        if v.get("layout").is_some() && !matches!(string(v, "layout"), "grid" | "disc" | "rings") {
            errors.push("layout은 grid·disc·rings 중 하나를 써야 합니다".into());
        }
        if v.get("mask").is_some() {
            if !matches!(string(v, "mask"), "ship" | "stadium") {
                errors.push("mask는 ship·stadium 중 하나를 써야 합니다".into());
            }
            if matches!(string(v, "layout"), "disc" | "rings") {
                errors.push("mask는 disc·rings와 함께 쓸 수 없습니다".into());
            }
        }
        if v.get("transfer").is_some()
            && let Err(error) = transfer_range(v)
        {
            errors.push(error);
        }
        return errors;
    }
    if string(v, "source").trim().is_empty() {
        errors.push("source에 출처를 적어야 합니다".into());
    }
    for key in [
        "title",
        "subtitle",
        "unit",
        "highlight",
        "before_label",
        "after_label",
        "inflow",
        "outflow",
    ] {
        if v.get(key).is_some() && v[key].as_str().is_none() {
            errors.push(format!("{key}는 문자열이어야 합니다"));
        }
    }
    if v.get("decimals").is_some() && !matches!(v["decimals"].as_u64(), Some(0..=4)) {
        errors.push("decimals는 0부터 4까지의 정수여야 합니다".into());
    }
    if matches!(ty, "scale" | "fill") {
        let (min, max) = domain(v);
        let in_range = |value: Option<f64>| value.is_some_and(|x| (min..=max).contains(&x));
        if ["min", "max"]
            .into_iter()
            .any(|key| v.get(key).is_some() && num(v, key).is_none())
            || min >= max
            || !(max - min).is_finite()
        {
            errors.push("min과 max는 유한한 숫자여야 하며 min < max여야 합니다".into());
        }
        let clock = ty == "scale" && string(v, "shape") == "clock";
        let markers = ty == "scale" && v.get("markers").is_some();
        if clock {
            errors.extend(clock_errors(v));
        } else if markers {
            for key in ["value", "from"] {
                if v.get(key).is_some() {
                    errors.push(format!(
                        "markers와 {key}는 함께 쓸 수 없습니다(표지마다 from·value를 적습니다)"
                    ));
                }
            }
        } else {
            for key in ["value", "from"] {
                if (key == "value" || v.get(key).is_some()) && !in_range(num(v, key)) {
                    errors.push(format!("{key}는 min과 max 사이의 숫자여야 합니다"));
                }
            }
        }
        if ty == "fill" {
            for key in ["shape", "orient", "markers"] {
                if v.get(key).is_some() {
                    errors.push(format!("{key}는 scale에서만 쓸 수 있습니다"));
                }
            }
        }
        if ty == "scale" {
            errors.extend(scale_errors(v, min, max));
            if v.get("ticks").is_some() && !matches!(v["ticks"].as_u64(), Some(2..=10)) {
                errors.push("ticks는 2부터 10까지의 정수여야 합니다".into());
            }
            if v.get("segments").is_some() && v["segments"].as_array().is_none_or(|a| a.len() > 12)
            {
                errors.push("segments는 최대 12개 구간의 배열이어야 합니다".into());
            }
            let mut end = min;
            for (i, segment) in rows(v, "segments").iter().enumerate() {
                let (a, b) = (num(segment, "from"), num(segment, "to"));
                if !in_range(a)
                    || !in_range(b)
                    || a >= b
                    || a.is_some_and(|a| a < end)
                    || parse_hex(string(segment, "color")).is_none()
                {
                    errors.push(format!("segments[{i}]에는 오름차순의 겹치지 않는 범위 from·to와 #RRGGBB 색을 적어야 합니다"));
                }
                end = b.unwrap_or(end);
            }
        }
        if ty == "fill"
            && v.get("vessel").is_some()
            && !matches!(string(v, "vessel"), "beaker" | "hourglass")
        {
            errors.push("vessel은 beaker·hourglass 중 하나를 써야 합니다".into());
        }
    } else if matches!(ty, "bubble" | "slope" | "dumbbell") {
        let data = rows(v, "data");
        let max = match ty {
            "bubble" => 4,
            "slope" => 6,
            _ => 8,
        };
        if data.is_empty() || data.len() > max {
            errors.push(format!("data에 항목을 1개에서 {max}개까지 적어야 합니다"));
        }
        let mut labels = std::collections::HashSet::new();
        for (i, item) in data.iter().enumerate() {
            let label = string(item, "label").trim();
            if label.is_empty() || !labels.insert(label) {
                errors.push(format!("data[{i}].label은 비어 있거나 중복될 수 없습니다"));
            }
            if ty == "bubble" && !num(item, "value").is_some_and(|x| x > 0.0) {
                errors.push(format!("data[{i}].value는 양수여야 합니다"));
            }
            if ty != "bubble" && (num(item, "before").is_none() || num(item, "after").is_none()) {
                errors.push(format!("data[{i}]에 before·after 숫자를 적어야 합니다"));
            }
            if item.get("color").is_some() && parse_hex(string(item, "color")).is_none() {
                errors.push(format!("data[{i}].color는 #RRGGBB 색이어야 합니다"));
            }
        }
        if !string(v, "highlight").is_empty() && !labels.contains(string(v, "highlight")) {
            errors.push("highlight는 data의 label이어야 합니다".into());
        }
        if ty == "bubble" && v.get("layout").is_some() {
            match string(v, "layout") {
                "row" => {}
                "nested" if data.len() == 2 => {}
                _ => errors.push("layout은 row 또는 두 항목을 쓰는 nested여야 합니다".into()),
            }
        }
        if ty != "bubble" {
            let values = data
                .iter()
                .flat_map(|item| [num(item, "before"), num(item, "after")])
                .flatten();
            let (min, max) = values.fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), x| {
                (a.min(x), b.max(x))
            });
            if !data.is_empty() && min < max && !(max - min).is_finite() {
                errors.push("before·after 값의 범위가 너무 큽니다".into());
            }
        }
    }
    errors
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

/// 호·시계·세로 눈금이 쓰는 세로 범위의 아래 끝. 자막 띠(16:9는 아래 22%, 9:16은 세로 55~70%)의 위에 머문다.
fn area_bottom(c: &Canvas) -> f32 {
    let h = c.ctx.size.1 as f32;
    h * if c.g.tall { 0.53 } else { 0.74 }
}

/// 표지 하나: `from`에서 `to`로 `at`부터 `dur`초 동안 움직인다.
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

fn scale_line(v: &Value, c: &mut Canvas, u: f32, top: f32) {
    let vertical = string(v, "orient") == "vertical";
    if vertical {
        return scale_vertical(v, c, top);
    }
    let (min, max) = domain(v);
    let x = |value| 0.08 + 0.84 * fraction(value, min, max);
    let y = c.y(0.59);
    c.line((c.x(x(min)), y), (c.x(x(max)), y), 19.0, c.ink(0.30));
    for segment in rows(v, "segments") {
        let Some(color) = parse_hex(string(segment, "color")) else {
            continue;
        };
        let a = x(num(segment, "from").unwrap_or(min));
        let b = x(num(segment, "to").unwrap_or(max));
        fill_rect(
            c.pm,
            c.x(a),
            y - 9.0 * c.g.s,
            c.x(b) - c.x(a),
            18.0 * c.g.s,
            color,
            1.0,
        );
    }
    let ticks = v["ticks"].as_u64().unwrap_or(5).clamp(2, 10);
    for i in 0..ticks {
        let value = min + (max - min) * (i as f64 / (ticks - 1) as f64);
        let x = c.x(x(value));
        c.line(
            (x, y + 18.0 * c.g.s),
            (x, y + 39.0 * c.g.s),
            3.0,
            c.ink(0.75),
        );
        c.text(
            &c.value(v, value),
            (x, y + 50.0 * c.g.s),
            Align::Center,
            28.0,
            (c.g.x1 - c.g.x0) / ticks as f32,
        );
    }
    if v.get("markers").is_some() {
        let t = c.ctx.t;
        for (i, m) in marks(v, c).iter().enumerate() {
            let value = m.value(t);
            let x = c.x(x(value));
            let color = mark_color(c, i);
            let lane = c.y(0.52 - 0.085 * i as f32);
            c.line((x, lane), (x, y), 5.0, color);
            fill_circle(c.pm, x, y, 13.0 * c.g.s, color);
            let half = 150.0 * c.g.s;
            let at = x.clamp(c.g.x0 + half, c.g.x1 - half);
            c.text(
                &format!("{} {}", m.label, c.value(v, value)),
                (at, lane - 44.0 * c.g.s),
                Align::Center,
                32.0,
                half * 2.0,
            );
        }
        return;
    }
    let value = moving_value(v, u);
    let x = c.x(x(value));
    c.line((x, c.y(0.49)), (x, y), 5.0, c.ctx.theme.color.highlight);
    fill_circle(c.pm, x, y, 13.0 * c.g.s, c.ctx.theme.color.highlight);
    c.text(
        &c.value(v, value),
        (c.g.w / 2.0, c.y(0.27)),
        Align::Center,
        83.0,
        c.g.w * 0.7,
    );
}

/// 값을 글자로 쓸 때의 소수 자릿수(`fmt_num` 기준)
fn decimals_of(value: f64) -> usize {
    format_value(value, None, false)
        .split_once('.')
        .map_or(0, |(_, d)| d.len())
}

/// v의 세로 눈금과 표지를 캔버스 c의 top 아래에 그린다.
/// 소수 자릿수를 지정하지 않으면 시작값과 끝값 중 더 긴 쪽에 맞춘다.
fn scale_vertical(v: &Value, c: &mut Canvas, top: f32) {
    let (min, max) = domain(v);
    let (y_top, y_bot) = (top + 16.0 * c.g.s, area_bottom(c));
    let xb = c.x(0.56);
    let y_of = |value: f64| y_bot - (y_bot - y_top) * fraction(value, min, max);
    c.line((xb, y_top), (xb, y_bot), 19.0, c.ink(0.30));
    for segment in rows(v, "segments") {
        let Some(color) = parse_hex(string(segment, "color")) else {
            continue;
        };
        let a = y_of(num(segment, "from").unwrap_or(min));
        let b = y_of(num(segment, "to").unwrap_or(max));
        fill_rect(c.pm, xb - 9.0 * c.g.s, b, 18.0 * c.g.s, a - b, color, 1.0);
    }
    let ticks = v["ticks"].as_u64().unwrap_or(5).clamp(2, 10);
    let label_w = (c.g.x1 - xb - 50.0 * c.g.s).max(60.0);
    for i in 0..ticks {
        let value = min + (max - min) * (i as f64 / (ticks - 1) as f64);
        let y = y_of(value);
        c.line(
            (xb + 18.0 * c.g.s, y),
            (xb + 39.0 * c.g.s, y),
            3.0,
            c.ink(0.75),
        );
        c.text(
            &c.value(v, value),
            (xb + 50.0 * c.g.s, y - 23.0 * c.g.s),
            Align::Left,
            36.0,
            label_w,
        );
    }
    let t = c.ctx.t;
    let list = marks(v, c);
    let single = v.get("markers").is_none();
    let mut ys: Vec<(usize, f32)> = list
        .iter()
        .enumerate()
        .map(|(i, m)| (i, y_of(m.value(t))))
        .collect();
    let mut label_y: Vec<f32> = ys.iter().map(|p| p.1).collect();
    ys.sort_by(|a, b| a.1.total_cmp(&b.1));
    let gap = 68.0 * c.g.s;
    for k in 1..ys.len() {
        let (prev, cur) = (ys[k - 1].0, ys[k].0);
        label_y[cur] = label_y[cur].max(label_y[prev] + gap);
    }
    for (i, m) in list.iter().enumerate() {
        let y = ys.iter().find(|p| p.0 == i).map_or(0.0, |p| p.1);
        let color = mark_color(c, i);
        let digits = v["decimals"].as_u64().map_or_else(
            || decimals_of(m.from).max(decimals_of(m.to)),
            |d| d as usize,
        );
        let value = format!(
            "{}{}",
            format_value(m.value(t), Some(digits), true),
            string(v, "unit")
        );
        let text = if single {
            value
        } else {
            format!("{} {value}", m.label)
        };
        c.line((xb - 84.0 * c.g.s, y), (xb, y), 5.0, color);
        fill_circle(c.pm, xb, y, 13.0 * c.g.s, color);
        c.text(
            &text,
            (xb - 100.0 * c.g.s, label_y[i] - 31.0 * c.g.s),
            Align::Right,
            48.0,
            (xb - 100.0 * c.g.s - c.g.x0).max(60.0),
        );
    }
}

/// 반원 계기판: 왼쪽 끝이 min, 오른쪽 끝이 max. 바늘이 from에서 value로 움직인다.
fn scale_arc(v: &Value, c: &mut Canvas, u: f32, top: f32) {
    let (min, max) = domain(v);
    let s = c.g.s;
    let bottom = area_bottom(c);
    let r = ((c.g.x1 - c.g.x0) / 2.0 - 90.0 * s)
        .min(bottom - top - 210.0 * s)
        .max(60.0 * s);
    let (cx, cy) = (c.g.w / 2.0, top + 70.0 * s + r);
    let thick = 38.0 * s;
    let (r1, r0) = (r, r - thick);
    let angle = |value: f64| {
        -std::f32::consts::FRAC_PI_2 + std::f32::consts::PI * fraction(value, min, max)
    };
    let tr = Transform::identity();
    if let Some(path) = crate::paint::sector_path(cx, cy, r0, r1, angle(min), angle(max)) {
        c.pm.fill_path(&path, &paint(c.ink(0.30), 1.0), FillRule::Winding, tr, None);
    }
    for segment in rows(v, "segments") {
        let Some(color) = parse_hex(string(segment, "color")) else {
            continue;
        };
        let (a, b) = (
            num(segment, "from").unwrap_or(min),
            num(segment, "to").unwrap_or(max),
        );
        if let Some(path) = crate::paint::sector_path(cx, cy, r0, r1, angle(a), angle(b)) {
            c.pm.fill_path(&path, &paint(color, 1.0), FillRule::Winding, tr, None);
        }
    }
    let ticks = v["ticks"].as_u64().unwrap_or(5).clamp(2, 10);
    for i in 0..ticks {
        let value = min + (max - min) * (i as f64 / (ticks - 1) as f64);
        let a = angle(value);
        c.line(
            polar(cx, cy, r1 + 4.0 * s, a),
            polar(cx, cy, r1 + 22.0 * s, a),
            3.0,
            c.ink(0.75),
        );
        let label = c.value(v, value);
        if i == 0 || i == ticks - 1 {
            let x = cx + (r - thick / 2.0) * if i == 0 { -1.0 } else { 1.0 };
            c.text(&label, (x, cy + 24.0 * s), Align::Center, 28.0, 150.0 * s);
        } else {
            let (x, y) = polar(cx, cy, r1 + 40.0 * s, a);
            c.text(&label, (x, y - 20.0 * s), Align::Center, 28.0, 150.0 * s);
        }
    }
    let value = moving_value(v, u);
    let a = angle(value);
    let color = c.ctx.theme.color.highlight;
    c.line((cx, cy), polar(cx, cy, r1 - 6.0 * s, a), 8.0, color);
    fill_circle(c.pm, cx, cy, 17.0 * s, color);
    c.text(
        &c.value(v, value),
        (cx, cy + 44.0 * s),
        Align::Center,
        83.0,
        c.g.w * 0.7,
    );
}

/// 원판 시계: 장면이 흐르는 동안 `from`에서 `to`까지 시침·분침이 돈다.
fn scale_clock(v: &Value, c: &mut Canvas, top: f32) {
    let s = c.g.s;
    let from = f64::from(parse_hhmm(&v["from"]).unwrap_or(0));
    let to = f64::from(parse_hhmm(&v["to"]).unwrap_or(0));
    let total = (to - from).rem_euclid(1440.0);
    let (a, b) = c.ctx.span;
    let u = if b > a {
        ((c.ctx.t - a) / (b - a)).clamp(0.0, 1.0)
    } else {
        1.0
    };
    let minutes = from + total * f64::from(u);
    let bottom = area_bottom(c);
    let (cx, cy, r) = if c.g.tall {
        let r = ((c.g.x1 - c.g.x0) * 0.42)
            .min((bottom - top - 190.0 * s) / 2.0)
            .max(60.0 * s);
        (c.g.w / 2.0, top + 20.0 * s + r, r)
    } else {
        let r = ((bottom - top) / 2.0 - 10.0 * s)
            .min((c.g.x1 - c.g.x0) * 0.28)
            .max(60.0 * s);
        (c.x(0.34), (top + bottom) / 2.0, r)
    };
    fill_circle(
        c.pm,
        cx,
        cy,
        r,
        mix(c.ctx.theme.color.bg, c.ctx.theme.color.ink, 0.12),
    );
    stroke_circle(c.pm, cx, cy, r, (6.0 * s).max(1.0), c.ink(0.75), 1.0);
    for i in 0..60 {
        let a = std::f32::consts::TAU * i as f32 / 60.0;
        let (len, width) = if i % 5 == 0 { (24.0, 5.0) } else { (12.0, 2.0) };
        c.line(
            polar(cx, cy, r - 8.0 * s, a),
            polar(cx, cy, r - (8.0 + len) * s, a),
            width,
            c.ink(0.75),
        );
    }
    for (i, label) in ["12", "3", "6", "9"].into_iter().enumerate() {
        let (x, y) = polar(cx, cy, r * 0.70, std::f32::consts::FRAC_PI_2 * i as f32);
        c.text(label, (x, y - 20.0 * s), Align::Center, 38.0, 80.0 * s);
    }
    let hour_a = std::f32::consts::TAU * (minutes % 720.0) as f32 / 720.0;
    let min_a = std::f32::consts::TAU * (minutes % 60.0) as f32 / 60.0;
    c.line(
        (cx, cy),
        polar(cx, cy, r * 0.50, hour_a),
        13.0,
        c.ctx.theme.color.ink,
    );
    c.line(
        (cx, cy),
        polar(cx, cy, r * 0.78, min_a),
        8.0,
        c.ctx.theme.color.highlight,
    );
    fill_circle(c.pm, cx, cy, 14.0 * s, c.ctx.theme.color.ink);
    let now = minutes.floor() as u32 % 1440;
    let text = format!("{:02}:{:02}", now / 60, now % 60);
    let at = if c.g.tall {
        (c.g.w / 2.0, cy + r + 40.0 * s)
    } else {
        (c.x(0.74), cy - 60.0 * s)
    };
    c.text(&text, at, Align::Center, 110.0, c.g.w * 0.4);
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

const SHIP: &[Point] = &[
    (0.02, 0.30),
    (0.17, 0.26),
    (0.17, 0.10),
    (0.65, 0.10),
    (0.65, 0.25),
    (0.85, 0.25),
    (0.98, 0.48),
    (0.91, 0.61),
    (0.84, 0.85),
    (0.15, 0.85),
    (0.05, 0.71),
];

fn in_mask(mask: &str, p: Point) -> bool {
    if mask == "stadium" {
        let dx = (p.0 - 0.5).abs() - 0.23;
        let dy = (p.1 - 0.5) * 0.6;
        return dx.max(0.0).hypot(dy) <= 0.25;
    }
    let mut inside = false;
    for ((ax, ay), (bx, by)) in SHIP
        .iter()
        .copied()
        .zip(SHIP.iter().copied().cycle().skip(1))
    {
        if (ay > p.1) != (by > p.1) && p.0 < ax + (bx - ax) * (p.1 - ay) / (by - ay) {
            inside = !inside;
        }
    }
    inside
}

fn masked_cells(mask: &str, count: usize) -> (Vec<Point>, f32) {
    for cols in 4..=100 {
        let step = 1.0 / cols as f32;
        let dy = step / 0.6;
        let mut cells = Vec::new();
        for row in 0..(1.0 / dy).floor() as usize {
            for col in 0..cols {
                let (x, y) = ((col as f32 + 0.5) * step, (row as f32 + 0.5) * dy);
                if [-0.43, 0.43].into_iter().all(|dx| {
                    [-0.43, 0.43]
                        .into_iter()
                        .all(|ey| in_mask(mask, (x + dx * step, y + ey * dy)))
                }) {
                    cells.push((x, y));
                }
            }
        }
        if cells.len() >= count {
            if cells.len() > count {
                cells.sort_by(|a, b| (a.0 - 0.5).abs().total_cmp(&(b.0 - 0.5).abs()));
                cells.truncate(count);
                cells.sort_by(|a, b| a.1.total_cmp(&b.1).then(a.0.total_cmp(&b.0)));
            }
            return (cells, step * 0.68);
        }
    }
    (Vec::new(), 0.0)
}

fn radial_cells(count: usize, rings: bool) -> (Vec<Point>, f32) {
    let inner = if rings { 0.15 } else { 0.0 };
    for k in 1..=50 {
        let step = (0.49 - inner) / k as f32;
        let start = if rings { inner + step / 2.0 } else { 0.0 };
        let radii = (0..k).map(|i| start + step * i as f32).collect::<Vec<_>>();
        let capacity = radii
            .iter()
            .map(|r| (std::f32::consts::TAU * r / step).floor().max(1.0) as usize)
            .collect::<Vec<_>>();
        let total = capacity.iter().sum::<usize>();
        if total < count {
            continue;
        }
        let mut cells = Vec::with_capacity(count);
        let mut used = 0;
        let mut cumulative = 0;
        for (r, cap) in radii.into_iter().zip(capacity) {
            cumulative += cap;
            let target = (count * cumulative + total / 2) / total;
            let slots = target - used;
            used = target;
            for j in 0..slots {
                let angle = std::f32::consts::TAU * (j as f32 + 0.5) / slots as f32;
                cells.push((angle, polar(0.5, 0.5, r, angle)));
            }
        }
        cells.sort_by(|a, b| a.0.total_cmp(&b.0));
        return (
            cells.into_iter().map(|(_, p)| p).collect(),
            step.min(0.18) * 0.73,
        );
    }
    (Vec::new(), 0.0)
}

pub(crate) fn draw_waffle(
    v: &Value,
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let count = r.items.iter().map(|it| it.value as usize).sum();
    let mask = string(v, "mask");
    let rings = string(v, "layout") == "rings";
    let (points, cell) = if mask.is_empty() {
        radial_cells(count, rings)
    } else {
        masked_cells(mask, count)
    };
    let width = g.x1 - g.x0;
    let legend_w = r
        .items
        .iter()
        .map(|it| legend_width(it, g.s))
        .fold(0.0, f32::max);
    let reserve = (legend_w + 58.0 * g.s).min(width * 0.48);
    let transfer = v.get("transfer").and_then(|_| transfer_range(v).ok());
    let area = width - reserve;
    let split = transfer.is_some();
    let scale = (if split { area * 0.42 } else { area })
        .min(g.h * if mask.is_empty() { 0.62 } else { 0.95 });
    let cx = g.x0 + area * if split { 0.23 } else { 0.5 };
    let target_x = g.x0 + area * 0.77;
    let cy = g.oy + g.h * 0.44;
    let ys = scale * if mask.is_empty() { 1.0 } else { 0.6 };
    let map = |(x, y): Point| (cx + (x - 0.5) * scale, cy + (y - 0.5) * ys);
    if !mask.is_empty() {
        let path = if mask == "ship" {
            polygon(&SHIP.iter().copied().map(map).collect::<Vec<_>>())
        } else {
            let (left, top) = map((0.02, 0.5 - 0.25 / 0.6));
            crate::paint::round_rect_path(left, top, scale * 0.96, scale * 0.5, scale * 0.25)
        };
        if let Some(path) = path {
            pm.stroke_path(
                &path,
                &paint(ctx.theme.color.muted, 0.74),
                &Stroke {
                    width: (3.0 * g.s).max(1.0),
                    ..Stroke::default()
                },
                Transform::identity(),
                None,
            );
        }
    }
    let spec = &v["transfer"];
    let (targets, _) = radial_cells(transfer.as_ref().map_or(0, |range| range.len()), false);
    if split {
        for (x, key, default) in [(cx, "from_label", "출발"), (target_x, "to_label", "도착")] {
            stroke_circle(
                pm,
                x,
                cy,
                scale * 0.5,
                (2.0 * g.s).max(0.75),
                ctx.theme.color.muted,
                0.72,
            );
            let text = spec[key].as_str().unwrap_or(default);
            let label = crate::ready::fit(
                &r.te,
                text,
                30.0 * g.s,
                Weight::Medium,
                ctx.theme.color.ink,
                scale.max(1.0),
                1,
            );
            log.push(r.te.draw(
                pm,
                &label,
                x,
                cy + scale * 0.5 + 16.0 * g.s,
                Align::Center,
                1.0,
                0.0,
            ));
        }
    }
    let start = ctx.span.0 + num(spec, "at").unwrap_or(0.9) as f32;
    let duration = num(spec, "dur").unwrap_or(1.0) as f32;
    let mut ordinal = 0;
    let mut cells = points.into_iter();
    let band = (g.h * 0.60 / r.items.len().max(1) as f32).min(63.0 * g.s);
    let mut ly = cy - band * (r.items.len() as f32 - 1.0) / 2.0;
    let lx = if split { target_x } else { cx } + scale / 2.0 + 23.0 * g.s;
    for it in &r.items {
        let m = it.value as usize;
        let alpha = if r.any_highlight && !it.highlight {
            crate::DIMMED
        } else {
            1.0
        };
        for (j, point) in cells.by_ref().take(m).enumerate() {
            let u = seat_pop(ctx.t, it.at, j as f32 / m.saturating_sub(1).max(1) as f32);
            let (mut x, mut y) = map(point);
            if let Some(range) = transfer.as_ref().filter(|range| range.contains(&ordinal)) {
                let k = ordinal - range.start;
                let (tx, ty) = targets[k];
                let progress =
                    transfer_progress(ctx.t, start.max(it.at + 0.78), duration, k, range.len());
                x += (target_x + (tx - 0.5) * scale - x) * progress;
                y += (cy + (ty - 0.5) * scale - y) * progress;
                y -= 0.19 * scale * 4.0 * progress * (1.0 - progress);
            }
            ordinal += 1;
            crate::icon::draw(
                pm,
                it.icon,
                x,
                y,
                cell * scale * u,
                it.fill,
                alpha,
                it.empty,
                (1.8 * g.s).max(0.65),
            );
        }
        let u = pr(ctx.t, it.at, 0.3);
        if u > 0.0 {
            draw_legend_entry(
                pm,
                r,
                it,
                (lx, ly - it.legend.height * 0.5, g.s),
                u,
                alpha,
                log,
            );
        }
        ly += band;
    }
    if rings && let Some(center) = &r.center {
        log.push(r.te.draw(
            pm,
            center,
            cx,
            cy - center.height / 2.0,
            Align::Center,
            1.0,
            0.0,
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn detects_invalid_shape_inputs() {
        assert!(!validate(&json!({"type":"scale","source":"집계","max":12,"value":13})).is_empty());
        assert!(
            !validate(&json!({"type":"bubble","source":"집계","data":[{"label":"가","value":-2}]}))
                .is_empty()
        );
        assert!(
            !validate(&json!({"type":"slope","source":"집계","data":[{"label":"가","before":2}]}))
                .is_empty()
        );
        assert!(!validate(&json!({"type":"waffle","mask":"ship","layout":"disc"})).is_empty());
    }

    #[test]
    fn selects_a_group_subset_and_staggers_the_transfer() {
        let mut v = json!({
            "type": "waffle", "layout": "disc",
            "data": [{"label": "가", "value": 8}, {"label": "나", "value": 5}],
            "transfer": {"group": "나", "count": 3}
        });
        assert_eq!(transfer_range(&v).unwrap(), 8..11);
        assert!(validate(&v).is_empty());
        assert_eq!(transfer_progress(1.0, 1.0, 1.0, 0, 3), 0.0);
        assert!(transfer_progress(1.5, 1.0, 1.0, 0, 3) > transfer_progress(1.5, 1.0, 1.0, 2, 3));
        assert_eq!(transfer_progress(2.01, 1.0, 1.0, 2, 3), 1.0);
        v["transfer"]["count"] = json!(6);
        assert!(!validate(&v).is_empty());
        v["transfer"] = json!({"count": 6});
        assert_eq!(transfer_range(&v).unwrap(), 0..6);
    }

    #[test]
    fn packs_every_cell_in_radial_and_mask_layouts() {
        for count in [1, 2, 12, 100, 2000] {
            for rings in [false, true] {
                let (cells, size) = radial_cells(count, rings);
                assert_eq!(cells.len(), count);
                assert!(size > 0.0);
                assert!(cells.iter().all(|(x, y)| {
                    let r = (x - 0.5).hypot(y - 0.5);
                    r < 0.5 && (!rings || r > 0.15)
                }));
            }
            for mask in ["ship", "stadium"] {
                let (cells, _) = masked_cells(mask, count);
                assert_eq!(cells.len(), count);
                assert!(cells.iter().all(|&point| in_mask(mask, point)));
            }
        }
    }
}
