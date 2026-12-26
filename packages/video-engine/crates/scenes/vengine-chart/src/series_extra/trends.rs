//! Area and race charts

use super::*;

// Interpolates between points in time. Stacked bands use the same x on their upper and lower edges.
pub(super) fn trace(mut points: Vec<(f32, f32)>, progress: f32) -> Vec<(f32, f32)> {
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

pub(super) fn area(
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

pub(super) fn ranks(lines: &[Series], at: usize) -> Vec<usize> {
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

pub(super) fn race(
    c: &mut Canvas,
    p: Plot,
    labels: &[String],
    lines: &[Series],
    body: &Value,
    ctx: &DrawCtx,
) {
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
