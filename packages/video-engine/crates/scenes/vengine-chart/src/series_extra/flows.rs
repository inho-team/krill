//! Waterfall and Sankey

use super::*;

pub(super) fn waterfall_bounds(data: &[Step]) -> Vec<(f64, f64)> {
    let mut prev = 0.0;
    data.iter()
        .map(|d| {
            let start = if d.total { 0.0 } else { prev };
            prev = start + d.value;
            (start, prev)
        })
        .collect()
}

pub(super) fn waterfall(c: &mut Canvas, p: Plot, data: &[Step], unit: &str) {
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

pub(super) fn sankey(c: &mut Canvas, p: Plot, flow: &Flow, unit: &str) {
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
