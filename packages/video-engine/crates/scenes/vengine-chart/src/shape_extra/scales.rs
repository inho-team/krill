//! Ruler, vertical scale, gauge and clock

use super::*;

pub(super) fn scale_line(v: &Value, c: &mut Canvas, u: f32, top: f32) {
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

/// Number of decimals when writing the value as text (as in `fmt_num`)
fn decimals_of(value: f64) -> usize {
    format_value(value, None, false)
        .split_once('.')
        .map_or(0, |(_, d)| d.len())
}

/// Draws the vertical scale and markers of v below top on the canvas c.
/// When decimals is not set, uses the longer of the start and end values.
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

/// Half-circle gauge: min at the left end, max at the right end. The needle moves from from to value.
pub(super) fn scale_arc(v: &Value, c: &mut Canvas, u: f32, top: f32) {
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

/// Clock face: the hour and minute hands turn from `from` to `to` over the scene.
pub(super) fn scale_clock(v: &Value, c: &mut Canvas, top: f32) {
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
