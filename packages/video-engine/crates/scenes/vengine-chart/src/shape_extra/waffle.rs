//! A grid that fills cells along a shape

use super::*;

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

pub(super) fn in_mask(mask: &str, p: Point) -> bool {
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

pub(super) fn masked_cells(mask: &str, count: usize) -> (Vec<Point>, f32) {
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

pub(super) fn radial_cells(count: usize, rings: bool) -> (Vec<Point>, f32) {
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
