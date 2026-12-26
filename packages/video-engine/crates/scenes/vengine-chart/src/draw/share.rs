use tiny_skia::Pixmap;
use vengine_core::effects::{ease, ease_out_back, prog};
use vengine_core::{DrawCtx, TextBox, Theme};
use vengine_text::{Align, Layout, Weight};

use crate::geo::{Geo, edge_fit, pr, priority, tile_grid};
use crate::paint::{
    fill_circle, fill_rect, fill_round_rect, mix, rel_luminance, stroke_line, stroke_rect,
    stroke_round_rect,
};
use crate::ready::{Item, Ready, declutter, fmt_num, layout, stack_rows, table_top, text_bottom};
use crate::{
    DIVERGE_GROW_MAX, DIVERGE_ROW_PX, GROW, LABEL_PX, PANEL_DARKEN_LUMA, TILE_LINE_GAP,
    TIMELINE_X0, TIMELINE_X1, VALUE_PX,
};

pub(crate) fn draw_share(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let total: f64 = r.items.iter().map(|i| i.value).sum();
    let total = if total > 0.0 { total } else { 1.0 };
    let (top, band_h, gap) = (g.oy + g.h * 0.38, 150.0 * g.s, 4.0 * g.s);
    let mut x = g.x0;
    let width = g.x1 - g.x0;
    if g.tight {
        return draw_share_tight(pm, r, ctx, g, log, total);
    }
    for (i, it) in r.items.iter().enumerate() {
        let seg = width * (it.value / total) as f32;
        let u = ease(pr(ctx.t, it.at, GROW));
        let color = if it.highlight {
            ctx.theme.color.highlight
        } else if it.empty {
            ctx.theme.color.muted
        } else if i % 2 == 0 {
            ctx.theme.color.ink
        } else {
            ctx.theme.color.muted
        };
        if u > 0.0 {
            if it.empty {
                stroke_rect(
                    pm,
                    (x, top, (seg * u - gap).max(0.5), band_h),
                    (3.0 * g.s).max(1.0),
                    color,
                    1.0,
                );
            } else {
                fill_rect(pm, x, top, (seg * u - gap).max(0.5), band_h, color, 1.0);
            }
            let a = pr(ctx.t, it.at + 0.2, 0.3);
            let pct = format!("{}%", fmt_num((it.value / total * 1000.0).round() / 10.0));
            let pl = layout(&r.te, &pct, VALUE_PX * g.s, Weight::Bold, color, 1.0e6);
            log.push(r.te.draw(
                pm,
                &pl,
                g.fit(x + seg / 2.0, pl.width),
                top - 16.0 * g.s - pl.height,
                Align::Center,
                a,
                0.0,
            ));
            let row = if i % 2 == 0 { 0.0 } else { 56.0 * g.s };
            log.push(r.te.draw(
                pm,
                &it.name,
                g.fit(x + seg / 2.0, it.name.width),
                top + band_h + 20.0 * g.s + row,
                Align::Center,
                a,
                0.0,
            ));
        }
        x += seg;
    }
}

/// share on a tight canvas: when the share text (%) overlaps in the single row above the band, keeps the highlighted and larger shares first; names go into several rows
/// below the band so that they do not overlap (left out when there is no room). The band uses the height left after the text.
pub(crate) fn draw_share_tight(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
    total: f64,
) {
    let s = g.s;
    let width = g.x1 - g.x0;
    let gap = 4.0 * s;
    let pct: Vec<Layout> = r
        .items
        .iter()
        .enumerate()
        .map(|(i, it)| {
            let color = share_color(ctx.theme, it, i);
            layout(
                &r.te,
                &format!("{}%", fmt_num((it.value / total * 1000.0).round() / 10.0)),
                VALUE_PX * r.ts,
                Weight::Bold,
                color,
                1.0e6,
            )
        })
        .collect();
    let pct_h = pct.iter().map(|l| l.height).fold(0.0, f32::max);
    let name_h = r.items.iter().map(|it| it.name.height).fold(0.0, f32::max);
    let top_lim = if g.top > 0.0 {
        g.top
    } else {
        g.oy + g.h * 0.08
    };
    let bottom = text_bottom(g, ctx.size);
    let rows = 3usize.min(r.items.len());
    let names_h = rows as f32 * (name_h + 4.0 * s);
    let band_h =
        (bottom - top_lim - pct_h - 12.0 * s - 14.0 * s - names_h).clamp(24.0 * s, 150.0 * s);
    let band_top = top_lim + pct_h + 12.0 * s;
    let name_top = band_top + band_h + 14.0 * s;
    let max_rows = (((bottom - name_top) / (name_h + 4.0 * s)).floor().max(0.0) as usize).max(1);
    let mut xs = Vec::new();
    let mut x = g.x0;
    for it in &r.items {
        let seg = width * (it.value / total) as f32;
        xs.push((x, seg));
        x += seg;
    }
    let order = priority(r);
    let pct_rects: Vec<_> = pct
        .iter()
        .zip(&xs)
        .map(|(l, &(x, seg))| {
            (
                edge_fit(g, x + seg / 2.0, l.width) - l.width / 2.0,
                band_top - 12.0 * s - l.height,
                l.width,
                l.height,
            )
        })
        .collect();
    let keep_pct = declutter(&pct_rects, &order, 6.0 * s);
    let name_items: Vec<(f32, f32)> = r
        .items
        .iter()
        .zip(&xs)
        .map(|(it, &(x, seg))| (edge_fit(g, x + seg / 2.0, it.name.width), it.name.width))
        .collect();
    let name_rows = stack_rows(&name_items, &order, max_rows, 12.0 * s);
    for (i, it) in r.items.iter().enumerate() {
        let (x, seg) = xs[i];
        let u = ease(pr(ctx.t, it.at, GROW));
        if u <= 0.0 {
            continue;
        }
        let color = share_color(ctx.theme, it, i);
        if it.empty {
            stroke_rect(
                pm,
                (x, band_top, (seg * u - gap).max(0.5), band_h),
                (3.0 * s).max(1.0),
                color,
                1.0,
            );
        } else {
            fill_rect(
                pm,
                x,
                band_top,
                (seg * u - gap).max(0.5),
                band_h,
                color,
                1.0,
            );
        }
        let a = pr(ctx.t, it.at + 0.2, 0.3);
        if keep_pct[i] {
            let (px, py, pw, _) = pct_rects[i];
            log.push(r.te.draw(pm, &pct[i], px + pw / 2.0, py, Align::Center, a, 0.0));
        }
        if let Some(row) = name_rows[i] {
            log.push(r.te.draw(
                pm,
                &it.name,
                name_items[i].0,
                name_top + row as f32 * (name_h + 4.0 * s),
                Align::Center,
                a,
                0.0,
            ));
        }
    }
}

/// share color: the accent, the empty share (muted), and ink and muted colors in turn for the rest
pub(crate) fn share_color(theme: &Theme, it: &Item, i: usize) -> [u8; 4] {
    if it.highlight {
        theme.color.highlight
    } else if it.empty || i % 2 == 1 {
        theme.color.muted
    } else {
        theme.color.ink
    }
}

pub(crate) fn draw_table(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let n = r.items.len() as f32;
    let (row_h, x0, x1, top) = if g.tight {
        let top = table_top(g);
        let need = r
            .items
            .iter()
            .map(|it| it.name.height.max(it.value_text.height))
            .fold(0.0, f32::max)
            + 4.0 * g.s;
        (
            need.max(96.0 * g.s)
                .min((text_bottom(g, ctx.size) - top) / n),
            g.x0,
            g.x1,
            top,
        )
    } else {
        (
            (96.0 * g.s).min(g.h * 0.62 / n),
            g.w * 0.1,
            g.w * 0.9,
            g.oy + g.h * 0.16,
        )
    };
    let change_w = r
        .items
        .iter()
        .filter_map(|it| it.change.as_ref())
        .map(|l| l.width)
        .fold(-1.0, f32::max);
    let value_right = if change_w >= 0.0 {
        x1 - change_w - 56.0 * g.s
    } else {
        x1
    };
    for (i, it) in r.items.iter().enumerate() {
        let u = pr(ctx.t, it.at, 0.4);
        if u <= 0.0 {
            continue;
        }
        let a = ease(u);
        let y = top + row_h * i as f32 + (1.0 - a) * 20.0 * g.s;
        let ty = y + (row_h - it.name.height) / 2.0;
        log.push(r.te.draw(pm, &it.name, x0, ty, Align::Left, a, 0.0));
        log.push(r.te.draw(
            pm,
            &it.value_text,
            value_right,
            y + (row_h - it.value_text.height) / 2.0,
            Align::Right,
            a,
            0.0,
        ));
        if let Some(ch) = &it.change {
            log.push(r.te.draw(
                pm,
                ch,
                x1,
                y + (row_h - ch.height) / 2.0,
                Align::Right,
                a,
                0.0,
            ));
        }
        fill_rect(
            pm,
            x0,
            y + row_h - 2.0 * g.s,
            x1 - x0,
            2.0 * g.s,
            ctx.theme.color.muted,
            0.4 * a,
        );
    }
}

pub(crate) fn draw_timeline(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let n = r.events.len();
    let tall = g.tall;
    let k = n.max(2) as f32 - 1.0;
    let max_w = if tall {
        (0.9 * (g.x1 - g.x0) / (k + 0.9)).min(g.w * 0.4)
    } else {
        (g.w * (TIMELINE_X1 - TIMELINE_X0) / k * 0.9).min(g.w * 0.4)
    };
    let xs = |i: usize| {
        let f = if n > 1 {
            i as f32 / (n - 1) as f32
        } else {
            0.5
        };
        if tall {
            let (a, b) = (g.x0 + max_w / 2.0, g.x1 - max_w / 2.0);
            a + (b - a) * f
        } else {
            g.w * (TIMELINE_X0 + (TIMELINE_X1 - TIMELINE_X0) * f)
        }
    };
    let fit = |x: f32, w: f32| g.fit(x, w);
    let y = g.oy + g.h * 0.5;
    let c = &ctx.theme.color;
    let newest = r
        .events
        .iter()
        .enumerate()
        .filter(|(_, e)| e.at <= ctx.t)
        .map(|(i, _)| i)
        .next_back();
    let Some(newest) = newest else { return };
    let from = if newest > 0 { xs(newest - 1) } else { xs(0) };
    let end = from
        + (xs(newest) - from) * ease(prog(ctx.t, r.events[newest].at, r.events[newest].at + 0.4));
    stroke_line(pm, (xs(0), y), (end, y), 6.0 * g.s, c.muted);
    for (i, e) in r.events.iter().enumerate().take(newest + 1) {
        let color = if e.highlight {
            c.highlight
        } else if i == newest {
            c.ink
        } else {
            c.muted
        };
        let u = prog(ctx.t, e.at, e.at + 0.3);
        fill_circle(pm, xs(i), y, 16.0 * g.s * ease_out_back(u), color);
        if g.tight {
            continue;
        }
        let date = layout(&r.te, &e.date, VALUE_PX * g.s, Weight::Bold, color, max_w);
        let label = layout(
            &r.te,
            &e.label,
            LABEL_PX * g.s,
            Weight::Medium,
            color,
            max_w,
        );
        log.push(r.te.draw(
            pm,
            &date,
            fit(xs(i), date.width),
            y - 40.0 * g.s - date.height,
            Align::Center,
            u,
            0.0,
        ));
        log.push(r.te.draw(
            pm,
            &label,
            fit(xs(i), label.width),
            y + 40.0 * g.s,
            Align::Center,
            u,
            0.0,
        ));
    }
    if g.tight {
        let w = (g.x1 - g.x0) * 0.45;
        let mut texts: Vec<(Layout, f32, f32, f32)> = Vec::new();
        let mut keys: Vec<(bool, bool, usize)> = Vec::new();
        for (i, e) in r.events.iter().enumerate().take(newest + 1) {
            let color = if e.highlight {
                c.highlight
            } else if i == newest {
                c.ink
            } else {
                c.muted
            };
            let u = prog(ctx.t, e.at, e.at + 0.3);
            let date =
                crate::ready::fit(&r.te, &e.date, VALUE_PX * r.ts, Weight::Bold, color, w, 1);
            let label = crate::ready::fit(
                &r.te,
                &e.label,
                LABEL_PX * r.ts,
                Weight::Medium,
                color,
                w,
                2,
            );
            let (dx, lx) = (
                edge_fit(g, fit(xs(i), date.width), date.width),
                edge_fit(g, fit(xs(i), label.width), label.width),
            );
            let dy = y - 24.0 * g.s - date.height;
            texts.push((date, dx, dy, u));
            keys.push((i == newest, e.highlight, i));
            texts.push((label, lx, y + 24.0 * g.s, u));
            keys.push((i == newest, e.highlight, i));
        }
        let rects: Vec<_> = texts
            .iter()
            .map(|(l, x, y, _)| (x - l.width / 2.0, *y, l.width, l.height))
            .collect();
        let mut order: Vec<usize> = (0..texts.len()).collect();
        order.sort_by(|&a, &b| keys[b].cmp(&keys[a]));
        let keep = declutter(&rects, &order, 8.0 * g.s);
        for ((l, x, y, u), k) in texts.iter().zip(keep) {
            if k {
                log.push(r.te.draw(pm, l, *x, *y, Align::Center, *u, 0.0));
            }
        }
    }
}

/// Vertical range of the up/down bars. Portrait screens also use the space above the composition box. The lower limit is above the subtitle band, like the other charts.
pub(crate) fn diverge_band(g: &Geo, size: (u32, u32)) -> (f32, f32) {
    let top = if g.tall {
        (size.1 as f32 * 0.16).max(g.top)
    } else {
        g.oy + g.h * 0.08
    };
    if g.tight {
        return (if g.top > 0.0 { g.top } else { top }, text_bottom(g, size));
    }
    (top, g.oy + g.h * 0.78)
}

/// diverge row height: normally on a 72px scale (with the enlarging factor when there are few rows), and at least the text height when tight (as long as all rows fit in the band).
pub(crate) fn diverge_row_h(g: &Geo, r: &Ready, n: f32, band: f32, text_h: f32) -> f32 {
    if g.tight {
        (band / n).min((text_h + 2.0 * g.s) * 1.5)
    } else {
        (DIVERGE_ROW_PX * g.s * r.diverge_k).min(band / n)
    }
}

/// Factor for row height and text when there are few rows (1–DIVERGE_GROW_MAX). 1 when there are so many rows that even the default height does not fit.
pub(crate) fn diverge_grow(g: &Geo, size: (u32, u32), n: usize) -> f32 {
    let (top, bottom) = diverge_band(g, size);
    ((bottom - top) / n.max(1) as f32 / (DIVERGE_ROW_PX * g.s)).clamp(1.0, DIVERGE_GROW_MAX)
}

/// Up/down bars: horizontal bars in the given order from the top. Names are right-aligned in the left column, and from a vertical zero line positive values grow to the right (up color) and negative ones to the left (down color) on the same scale. The value text sits outside the end of the bar, and that space (the left and right margins of the plot area) is kept free in advance so that it does not overlap the name column.
pub(crate) fn draw_diverge(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let n = r.items.len().max(1) as f32;
    let s = g.s;
    let (top, bottom) = diverge_band(g, ctx.size);
    let text_h = r
        .items
        .iter()
        .map(|it| it.name.height.max(it.value_text.height))
        .fold(0.0, f32::max);
    let row_h = diverge_row_h(g, r, n, bottom - top, text_h);
    let y0 = top + (bottom - top - row_h * n) / 2.0;
    let bar_t = row_h * 0.6;
    let gap = 16.0 * s;
    let name_w = r.items.iter().map(|it| it.name.width).fold(0.0, f32::max);
    let name_right = g.x0 + name_w;
    let plot_left = name_right + 24.0 * s;
    let pad = |pick: &dyn Fn(f64) -> bool| {
        let w = r
            .items
            .iter()
            .filter(|it| pick(it.value))
            .map(|it| it.value_text.width)
            .fold(-1.0, f32::max);
        if w < 0.0 { 0.0 } else { w + gap }
    };
    let value_col = r
        .items
        .iter()
        .map(|it| it.value_text.width)
        .fold(0.0, f32::max);
    let (bl, br) = if g.tight {
        (plot_left, g.x1 - value_col - gap)
    } else {
        (plot_left + pad(&|v| v < 0.0), g.x1 - pad(&|v| v >= 0.0))
    };
    let lo = r.items.iter().map(|it| it.value).fold(0.0, f64::min);
    let hi = r.items.iter().map(|it| it.value).fold(0.0, f64::max);
    let range = if hi - lo > 0.0 { hi - lo } else { 1.0 };
    let span = (br - bl).max(0.0);
    let zx = bl + span * (-lo / range) as f32;
    fill_rect(
        pm,
        zx - 1.5 * s,
        y0,
        3.0 * s,
        row_h * n,
        ctx.theme.color.muted,
        0.8,
    );
    for (i, it) in r.items.iter().enumerate() {
        let a = pr(ctx.t, it.at, 0.3);
        if a <= 0.0 {
            continue;
        }
        let ry = y0 + row_h * i as f32;
        let len = span * (it.value.abs() / range) as f32 * ease(pr(ctx.t, it.at, GROW));
        let by = ry + (row_h - bar_t) / 2.0;
        if it.value > 0.0 {
            fill_rect(pm, zx, by, len, bar_t, it.fill, 1.0);
        } else if it.value < 0.0 {
            fill_rect(pm, zx - len, by, len, bar_t, it.fill, 1.0);
        }
        log.push(r.te.draw(
            pm,
            &it.name,
            name_right,
            ry + (row_h - it.name.height) / 2.0,
            Align::Right,
            a,
            0.0,
        ));
        let vy = ry + (row_h - it.value_text.height) / 2.0;
        let (vx, align) = if g.tight {
            (g.x1, Align::Right)
        } else if it.value < 0.0 {
            (zx - len - gap, Align::Right)
        } else {
            (zx + len + gap, Align::Left)
        };
        log.push(r.te.draw(pm, &it.value_text, vx, vy, align, a, 0.0));
    }
}

/// Scoreboard: each tile stacks its name (muted), a large value and the change (up/down color), centered. A highlighted tile has an accent-colored border.
pub(crate) fn draw_tiles(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let c = &ctx.theme.color;
    let tg = tile_grid(g, ctx.size, r.items.len());
    let s = g.s;
    let panel = if rel_luminance(c.bg) > PANEL_DARKEN_LUMA {
        mix(c.bg, [0, 0, 0, 255], 0.3)
    } else {
        mix(c.bg, c.ink, 0.08)
    };
    for (i, it) in r.items.iter().enumerate() {
        let u = pr(ctx.t, it.at, 0.4);
        if u <= 0.0 {
            continue;
        }
        let a = ease(u);
        let (col, row) = (i % tg.cols, i / tg.cols);
        let in_row = (r.items.len() - row * tg.cols).min(tg.cols);
        let row_w = tg.cw * in_row as f32 + tg.gap * (in_row - 1) as f32;
        let full_w = tg.cw * tg.cols as f32 + tg.gap * (tg.cols - 1) as f32;
        let x = tg.x0 + (full_w - row_w) / 2.0 + col as f32 * (tg.cw + tg.gap);
        let y = tg.y0 + row as f32 * (tg.ch + tg.gap) + (1.0 - a) * 20.0 * s;
        fill_round_rect(pm, x, y, tg.cw, tg.ch, 16.0 * s, panel, a);
        if it.highlight {
            stroke_round_rect(pm, x, y, tg.cw, tg.ch, 16.0 * s, 4.0 * s, c.highlight, a);
        }
        let gap = TILE_LINE_GAP * s;
        let stack = it.name.height
            + gap
            + it.value_text.height
            + it.change.as_ref().map_or(0.0, |l| gap + l.height);
        let cx = x + tg.cw / 2.0;
        let mut ty = y + (tg.ch - stack) / 2.0;
        log.push(r.te.draw(pm, &it.name, cx, ty, Align::Center, a, 0.0));
        ty += it.name.height + gap;
        log.push(r.te.draw(pm, &it.value_text, cx, ty, Align::Center, a, 0.0));
        ty += it.value_text.height + gap;
        if let Some(ch) = &it.change {
            log.push(r.te.draw(pm, ch, cx, ty, Align::Center, a, 0.0));
        }
    }
}
