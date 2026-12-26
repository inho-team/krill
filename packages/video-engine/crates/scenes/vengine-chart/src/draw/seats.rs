use tiny_skia::Pixmap;
use vengine_core::effects::{ease_out_back, prog};
use vengine_core::{DrawCtx, TextBox};
use vengine_text::Align;

use crate::geo::{Geo, pr};
use crate::icon;
use crate::paint::{fill_circle, fill_rect, stroke_circle, stroke_rect};
use crate::ready::{Item, Ready, Seat, text_bottom};
use crate::{CELL_GAP, DIMMED, HEMI_INNER, POP, SWEEP};

/// Half-circle seat layout of the National Assembly. Places concentric half-circle rows from the inner radius HEMI_INNER to 1 at the outside,
/// and picks the smallest number of rows that lets seats be placed at the same spacing as the rows. Seats are divided among the rows in proportion to their radius, and all seats are lined up by angle (left→right) and assigned to groups from the front (each group becomes a wedge). Returns the seats and the seat radius (relative to an outer radius of 1)
pub(crate) fn hemicycle(counts: &[usize]) -> (Vec<Seat>, f32) {
    let n: usize = counts.iter().sum();
    let pi = std::f32::consts::PI;
    let radii = |k: usize| -> Vec<f32> {
        (0..k)
            .map(|i| HEMI_INNER + (1.0 - HEMI_INNER) * i as f32 / (k - 1) as f32)
            .collect()
    };
    let mut k = 2;
    loop {
        let d = (1.0 - HEMI_INNER) / (k - 1) as f32;
        let cap: usize = radii(k)
            .iter()
            .map(|r| (pi * r / d).floor() as usize + 1)
            .sum();
        if cap >= n || k >= 60 {
            break;
        }
        k += 1;
    }
    let rs = radii(k);
    let d = (1.0 - HEMI_INNER) / (k - 1) as f32;
    let sum_r: f32 = rs.iter().sum();
    let exact: Vec<f32> = rs.iter().map(|r| n as f32 * r / sum_r).collect();
    let mut per: Vec<usize> = exact.iter().map(|e| e.floor() as usize).collect();
    let mut left = n - per.iter().sum::<usize>();
    let mut order: Vec<usize> = (0..k).collect();
    order.sort_by(|&a, &b| {
        (exact[b] - exact[b].floor())
            .total_cmp(&(exact[a] - exact[a].floor()))
            .then(b.cmp(&a))
    });
    for &i in order.iter().cycle() {
        if left == 0 {
            break;
        }
        per[i] += 1;
        left -= 1;
    }
    let mut all: Vec<(f32, usize, f32, f32)> = Vec::with_capacity(n);
    for (row, (&r, &m)) in rs.iter().zip(&per).enumerate() {
        for j in 0..m {
            let th = if m == 1 {
                pi / 2.0
            } else {
                pi - pi * j as f32 / (m - 1) as f32
            };
            all.push((th, row, r * th.cos(), -r * th.sin()));
        }
    }
    all.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    let mut seats = Vec::with_capacity(n);
    let mut it = all.into_iter();
    for (g, &m) in counts.iter().enumerate() {
        for j in 0..m {
            let Some((_, _, x, y)) = it.next() else { break };
            seats.push(Seat {
                ux: x,
                uy: y,
                group: g,
                delay: if m > 1 {
                    j as f32 / (m - 1) as f32
                } else {
                    0.0
                },
            });
        }
    }
    (seats, d * 0.42)
}

/// How far one seat or cell has popped out (0–1+, ease_out_back). They start one after another over SWEEP seconds from the group's reveal time.
pub(crate) fn seat_pop(t: f32, at: f32, delay: f32) -> f32 {
    if !at.is_finite() {
        return 0.0;
    }
    let u = prog(t, at + SWEEP * delay, at + SWEEP * delay + POP);
    if u <= 0.0 { 0.0 } else { ease_out_back(u) }
}

/// One legend entry: color swatch + text. Returns the full width including the swatch and the gap to the text.
pub(crate) fn legend_width(it: &Item, s: f32) -> f32 {
    28.0 * s + 14.0 * s + it.legend.width
}

pub(crate) fn draw_swatch(
    pm: &mut Pixmap,
    it: &Item,
    x: f32,
    y: f32,
    size: f32,
    s: f32,
    alpha: f32,
) {
    if it.icon != icon::Icon::Square {
        icon::draw(
            pm,
            it.icon,
            x + size / 2.0,
            y + size / 2.0,
            size,
            it.fill,
            alpha,
            it.empty,
            3.0 * s,
        );
    } else if it.empty {
        stroke_rect(pm, (x, y, size, size), 3.0 * s, it.fill, alpha);
    } else {
        fill_rect(pm, x, y, size, size, it.fill, alpha);
    }
}

/// Draws one legend entry at (x, top y of the text line). `swatch_alpha` applies only to the swatch (the text is not faded, to keep its contrast).
pub(crate) fn draw_legend_entry(
    pm: &mut Pixmap,
    r: &Ready,
    it: &Item,
    (x, y, s): (f32, f32, f32),
    alpha: f32,
    swatch_alpha: f32,
    log: &mut Vec<TextBox>,
) {
    let sw = 28.0 * s;
    draw_swatch(
        pm,
        it,
        x,
        y + (it.legend.height - sw) / 2.0,
        sw,
        s,
        alpha * swatch_alpha,
    );
    log.push(r.te.draw(
        pm,
        &it.legend,
        x + sw + 14.0 * s,
        y,
        Align::Left,
        alpha,
        0.0,
    ));
}

/// Splits the legend entries into rows within the width `avail` (lists of entry numbers)
pub(crate) fn legend_rows_of(r: &Ready, s: f32, gap: f32, avail: f32) -> Vec<Vec<usize>> {
    let mut rows: Vec<Vec<usize>> = vec![Vec::new()];
    let mut wsum = 0.0;
    for (i, it) in r.items.iter().enumerate() {
        let w = legend_width(it, s);
        match rows.last_mut() {
            Some(row) if row.is_empty() => {
                row.push(i);
                wsum = w;
            }
            Some(row) if wsum + gap + w <= avail => {
                row.push(i);
                wsum += gap + w;
            }
            _ => {
                rows.push(vec![i]);
                wsum = w;
            }
        }
    }
    rows
}

pub(crate) fn draw_hemicycle(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let cx = g.w / 2.0;
    let (mut cy, mut rad) = (g.oy + g.h * 0.60, g.h * 0.47);
    if g.tight {
        let line_h = r.items.iter().map(|i| i.legend.height).fold(0.0, f32::max) + 16.0 * g.s;
        let rows = legend_rows_of(r, g.s, 48.0 * g.s, g.x1 - g.x0).len() as f32;
        let top = (if g.top > 0.0 { g.top } else { g.oy }) + 8.0 * g.s;
        let room = text_bottom(g, ctx.size) - top - 40.0 * g.s - rows * line_h + 16.0 * g.s;
        rad = rad.min(room / (1.0 + r.seat_r)).max(g.h * 0.08);
        cy = top + rad;
    }
    let sr = r.seat_r * rad;
    for seat in &r.seats {
        let it = &r.items[seat.group];
        let u = seat_pop(ctx.t, it.at, seat.delay);
        if u <= 0.0 {
            continue;
        }
        let (x, y) = (cx + seat.ux * rad, cy + seat.uy * rad);
        if it.empty {
            stroke_circle(pm, x, y, sr * u * 0.9, 2.5 * g.s, it.fill, u.min(1.0));
        } else {
            fill_circle(pm, x, y, sr * u, it.fill);
        }
    }
    if let Some(c) = &r.center {
        let a = r
            .items
            .iter()
            .map(|i| i.at)
            .fold(f32::NEG_INFINITY, f32::max);
        let a = if a.is_finite() {
            pr(ctx.t, a + SWEEP, 0.4)
        } else {
            0.0
        };
        log.push(r.te.draw(pm, c, cx, cy + sr - c.height, Align::Center, a, 0.0));
    }
    let gap = 48.0 * g.s;
    let rows = legend_rows_of(r, g.s, gap, g.x1 - g.x0);
    let line_h = r.items.iter().map(|i| i.legend.height).fold(0.0, f32::max) + 16.0 * g.s;
    let mut y = cy + sr + 40.0 * g.s;
    for row in rows {
        let total: f32 = row
            .iter()
            .map(|&i| legend_width(&r.items[i], g.s))
            .sum::<f32>()
            + gap * (row.len() as f32 - 1.0);
        let mut x = cx - total / 2.0;
        for i in row {
            let it = &r.items[i];
            let a = pr(ctx.t, it.at, 0.3);
            if a > 0.0 {
                draw_legend_entry(pm, r, it, (x, y, g.s), a, 1.0, log);
            }
            x += legend_width(it, g.s) + gap;
        }
        y += line_h;
    }
}

pub(crate) fn draw_waffle(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let total: usize = r.items.iter().map(|i| i.value as usize).sum();
    let cols = r.cols.max(1);
    let rows = total.div_ceil(cols).max(1);
    let (top, bottom) = (g.oy + g.h * 0.09, g.oy + g.h * 0.77);
    let legend_w = r
        .items
        .iter()
        .map(|it| legend_width(it, g.s))
        .fold(0.0, f32::max);
    let between = 80.0 * g.s;
    let cell = ((bottom - top) / rows as f32)
        .min((g.x1 - g.x0 - legend_w - between) / cols as f32)
        .max(2.0);
    if g.tight {
        let top = top.max(g.top);
        let bottom = bottom.min(text_bottom(g, ctx.size));
        let gap = 48.0 * g.s;
        let line_h = r.items.iter().map(|i| i.legend.height).fold(0.0, f32::max) + 16.0 * g.s;
        let lrows = legend_rows_of(r, g.s, gap, g.x1 - g.x0);
        let legend_h = lrows.len() as f32 * line_h;
        let right =
            ((bottom - top) / rows as f32).min((g.x1 - g.x0 - legend_w - between) / cols as f32);
        let lines_right = r.items.len() as f32 * (line_h + 8.0 * g.s);
        let below =
            ((bottom - top - legend_h - 24.0 * g.s) / rows as f32).min((g.x1 - g.x0) / cols as f32);
        if below > right * 1.2 || lines_right > bottom - top {
            return draw_waffle_below(
                pm,
                r,
                ctx,
                g,
                log,
                (top, bottom),
                below.max(2.0),
                &lrows,
                line_h,
            );
        }
        return draw_waffle_at(
            pm,
            r,
            ctx,
            g,
            log,
            (top, bottom),
            right.max(2.0),
            legend_w,
            between,
        );
    }
    draw_waffle_at(pm, r, ctx, g, log, (top, bottom), cell, legend_w, between);
}

/// Draws the grid cells from (x0, y0) (cell size `cell`).
pub(crate) fn waffle_cells(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    x0: f32,
    y0: f32,
    cell: f32,
) {
    let cols = r.cols.max(1);
    let gap = (CELL_GAP * g.s).min(cell * 0.25);
    let alpha_of = |it: &Item| {
        if r.any_highlight && !it.highlight {
            DIMMED
        } else {
            1.0
        }
    };
    let anim = crate::moves::Anim::new(r, ctx.t);
    anim.draw_boxes(pm, ctx, g);
    let mut k = 0usize;
    for it in &r.items {
        let m = it.value as usize;
        let a = alpha_of(it);
        for j in 0..m {
            let (col, row) = (k % cols, k / cols);
            let here = k;
            k += 1;
            if anim.vacated(here) || anim.filled(here) {
                continue;
            }
            let u = seat_pop(
                ctx.t,
                it.at,
                if m > 1 {
                    j as f32 / (m - 1) as f32
                } else {
                    0.0
                },
            );
            if u <= 0.0 {
                continue;
            }
            let size = (cell - gap) * u;
            let (cx, cy) = (
                x0 + col as f32 * cell + (cell - gap) / 2.0,
                y0 + row as f32 * cell + (cell - gap) / 2.0,
            );
            icon::draw(
                pm,
                it.icon,
                cx,
                cy,
                size,
                it.fill,
                a,
                it.empty,
                (2.0 * g.s).max(1.0),
            );
        }
    }
    anim.draw_cells(pm, ctx, g, x0, y0, cell);
}

/// waffle on a tight canvas: the grid on top and the legend below it in centered rows
#[allow(clippy::too_many_arguments)]
pub(crate) fn draw_waffle_below(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
    band: (f32, f32),
    cell: f32,
    lrows: &[Vec<usize>],
    line_h: f32,
) {
    let total: usize = r.items.iter().map(|i| i.value as usize).sum();
    let cols = r.cols.max(1);
    let rows = total.div_ceil(cols).max(1);
    let gap = (CELL_GAP * g.s).min(cell * 0.25);
    let (grid_w, grid_h) = (cell * cols as f32 - gap, cell * rows as f32 - gap);
    let legend_h = lrows.len() as f32 * line_h;
    let block = grid_h + 24.0 * g.s + legend_h;
    let y0 = band.0 + ((band.1 - band.0 - block) / 2.0).max(0.0);
    waffle_cells(pm, r, ctx, g, (g.w - grid_w) / 2.0, y0, cell);
    let lgap = 48.0 * g.s;
    let alpha_of = |it: &Item| {
        if r.any_highlight && !it.highlight {
            DIMMED
        } else {
            1.0
        }
    };
    let mut y = y0 + grid_h + 24.0 * g.s;
    for row in lrows {
        let total: f32 = row
            .iter()
            .map(|&i| legend_width(&r.items[i], g.s))
            .sum::<f32>()
            + lgap * (row.len() as f32 - 1.0);
        let mut x = g.w / 2.0 - total / 2.0;
        for &i in row {
            let it = &r.items[i];
            let a = pr(ctx.t, it.at, 0.3);
            if a > 0.0 {
                draw_legend_entry(pm, r, it, (x, y, g.s), a, alpha_of(it), log);
            }
            x += legend_width(it, g.s) + lgap;
        }
        y += line_h;
    }
}

/// Default waffle layout: the grid on the left, the legend stacked on the right
#[allow(clippy::too_many_arguments)]
pub(crate) fn draw_waffle_at(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
    band: (f32, f32),
    cell: f32,
    legend_w: f32,
    between: f32,
) {
    let (top, bottom) = band;
    let total: usize = r.items.iter().map(|i| i.value as usize).sum();
    let cols = r.cols.max(1);
    let rows = total.div_ceil(cols).max(1);
    let gap = (CELL_GAP * g.s).min(cell * 0.25);
    let (grid_w, grid_h) = (cell * cols as f32 - gap, cell * rows as f32 - gap);
    let x0 = (g.w - (grid_w + between + legend_w)) / 2.0;
    let y0 = top + (bottom - top - grid_h) / 2.0;
    let alpha_of = |it: &Item| {
        if r.any_highlight && !it.highlight {
            DIMMED
        } else {
            1.0
        }
    };
    waffle_cells(pm, r, ctx, g, x0, y0, cell);
    let line_h = r.items.iter().map(|i| i.legend.height).fold(0.0, f32::max) + 24.0 * g.s;
    let lx = x0 + grid_w + between;
    let mut y = y0 + (grid_h - line_h * r.items.len() as f32) / 2.0 + 12.0 * g.s;
    for it in &r.items {
        let a = pr(ctx.t, it.at, 0.3);
        if a > 0.0 {
            draw_legend_entry(pm, r, it, (lx, y, g.s), a, alpha_of(it), log);
        }
        y += line_h;
    }
}
