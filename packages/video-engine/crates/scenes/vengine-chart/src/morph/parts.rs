//! Changes of left/right comparisons and shares

use super::*;

/// diverge dimensions of a step: (name width, margin for negative value text, margin for positive value text, smallest value (≤0), largest value (≥0))
fn div_dims(s: &State, gap: f32) -> (f32, f32, f32, f64, f64) {
    let name_w = s.entries.iter().map(|e| e.name.width).fold(0.0, f32::max);
    let pad = |neg: bool| {
        let w = s
            .entries
            .iter()
            .filter(|e| (e.value < 0.0) == neg)
            .map(|e| e.value_w)
            .fold(-1.0, f32::max);
        if w < 0.0 { 0.0 } else { w + gap }
    };
    let lo = s.entries.iter().map(|e| e.value).fold(0.0, f64::min);
    let hi = s.entries.iter().map(|e| e.value).fold(0.0, f64::max);
    (name_w, pad(true), pad(false), lo, hi)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn diverge(
    pm: &mut Pixmap,
    r: &Ready,
    m: &Morph,
    ctx: &DrawCtx,
    g: &Geo,
    sa: &State,
    sb: &State,
    u: f32,
    log: &mut Vec<TextBox>,
) {
    let s = g.s;
    let st = stage(sa, sb, u);
    let u = st.uv;
    let n = st.n().max(1.0);
    let (top, bottom) = diverge_band(g, ctx.size);
    let text_h = sa
        .entries
        .iter()
        .chain(&sb.entries)
        .map(|e| e.name.height)
        .fold(0.0, f32::max)
        .max(layout(&r.te, "0", m.value_px, Weight::Bold, [0, 0, 0, 255], 1.0e6).height);
    let row_h = crate::draw::share::diverge_row_h(g, r, n, bottom - top, text_h);
    let y0 = top + (bottom - top - row_h * n) / 2.0;
    let bar_t = row_h * 0.6;
    let gap = 16.0 * s;
    let (wa, nla, pra, loa, hia) = div_dims(sa, gap);
    let (wb, nlb, prb, lob, hib) = div_dims(sb, gap);
    let name_right = g.x0 + lerp(wa, wb, u);
    let plot_left = name_right + 24.0 * s;
    let value_col = sa
        .entries
        .iter()
        .chain(&sb.entries)
        .map(|e| e.value_w)
        .fold(0.0, f32::max);
    let (bl, br) = if g.tight {
        (plot_left, g.x1 - value_col - gap)
    } else {
        (plot_left + lerp(nla, nlb, u), g.x1 - lerp(pra, prb, u))
    };
    let (lo, hi) = (lerp64(loa, lob, u), lerp64(hia, hib, u));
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
    let ps = pairs(sa, sb);
    for (p, pos) in ps.iter().zip(st.slots(&ps)) {
        let ry = y0 + row_h * pos;
        let va = p.0.map_or(0.0, |(_, e)| e.value);
        let vb = p.1.map_or(0.0, |(_, e)| e.value);
        let v = lerp64(va, vb, u);
        let (ga, ta) = alphas(p, u);
        let (up_c, down_c, zero_c) = m.sign_colors;
        let color = if v > 0.0 {
            up_c
        } else if v < 0.0 {
            down_c
        } else {
            zero_c
        };
        let len = span * (v.abs() / range) as f32;
        let by = ry + (row_h - bar_t) / 2.0;
        if v > 0.0 {
            fill_rect(pm, zx, by, len, bar_t, color, ga);
        } else if v < 0.0 {
            fill_rect(pm, zx - len, by, len, bar_t, color, ga);
        }
        let (nl, na_) = name_of(p, u);
        if na_ > 0.0 {
            let nx = name_right.max(g.x0 + nl.width);
            log.push(r.te.draw(
                pm,
                nl,
                nx,
                ry + (row_h - nl.height) / 2.0,
                Align::Right,
                na_,
                0.0,
            ));
        }
        let shown = if p.0.is_some() && p.1.is_some() {
            v
        } else {
            p.0.or(p.1).map_or(0.0, |(_, e)| e.value)
        };
        if ta > 0.0 {
            let vt = layout(
                &r.te,
                &fmt(m, Kind::Diverge, shown),
                m.value_px,
                Weight::Bold,
                color,
                1.0e6,
            );
            let vy = ry + (row_h - vt.height) / 2.0;
            let (vx, align) = if g.tight {
                (g.x1, Align::Right)
            } else if v < 0.0 {
                ((zx - len - gap).max(plot_left + vt.width), Align::Right)
            } else {
                ((zx + len + gap).min(g.x1 - vt.width), Align::Left)
            };
            log.push(r.te.draw(pm, &vt, vx, vy, align, ta, 0.0));
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn share(
    pm: &mut Pixmap,
    r: &Ready,
    m: &Morph,
    ctx: &DrawCtx,
    g: &Geo,
    sa: &State,
    sb: &State,
    u: f32,
    log: &mut Vec<TextBox>,
) {
    let _ = m;
    let c = &ctx.theme.color;
    let total = |s: &State| {
        let t: f64 = s.entries.iter().map(|e| e.value).sum();
        if t > 0.0 { t } else { 1.0 }
    };
    let (ta_, tb_) = (total(sa), total(sb));
    let (mut top, mut band_h, gap) = (g.oy + g.h * 0.38, 150.0 * g.s, 4.0 * g.s);
    let name_h = sa
        .entries
        .iter()
        .chain(&sb.entries)
        .map(|e| e.name.height)
        .fold(0.0, f32::max);
    let mut name_top = 0.0;
    let mut max_rows = 1;
    if g.tight {
        let pct_h = layout(&r.te, "0%", VALUE_PX * r.ts, Weight::Bold, c.ink, 1.0e6).height;
        let top_lim = if g.top > 0.0 {
            g.top
        } else {
            g.oy + g.h * 0.08
        };
        let bottom = text_bottom(g, ctx.size);
        let rows = 3usize.min(sa.entries.len().max(sb.entries.len()));
        band_h = (bottom - top_lim - pct_h - 26.0 * g.s - rows as f32 * (name_h + 4.0 * g.s))
            .clamp(24.0 * g.s, 150.0 * g.s);
        top = top_lim + pct_h + 12.0 * g.s;
        name_top = top + band_h + 14.0 * g.s;
        max_rows = (((bottom - name_top) / (name_h + 4.0 * g.s))
            .floor()
            .max(0.0) as usize)
            .max(1);
    }
    let mut held: Vec<(Txt, f32, f32, f32, bool)> = Vec::new();
    let width = g.x1 - g.x0;
    let color_at = |e: &Entry, i: usize| {
        if e.hl {
            c.highlight
        } else if e.empty {
            c.muted
        } else if i % 2 == 0 {
            c.ink
        } else {
            c.muted
        }
    };
    let st = stage(sa, sb, u);
    let (u, up) = (st.uv, st.up);
    let pl = pairs(sa, sb);
    let mut ps: Vec<(f32, Pair)> = st.slots(&pl).into_iter().zip(pl).collect();
    ps.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut x = g.x0;
    for (_, p) in &ps {
        let fa = p.0.map_or(0.0, |(_, e)| e.value / ta_);
        let fb = p.1.map_or(0.0, |(_, e)| e.value / tb_);
        let frac = lerp64(fa, fb, u);
        let seg = width * frac as f32;
        let (ga, ta) = alphas(p, u);
        let ca = p.0.map(|(i, e)| color_at(e, i));
        let cb = p.1.map(|(i, e)| color_at(e, i));
        let cu = if st.nmid == st.na && st.na == st.nb && up >= 1.0 {
            u
        } else {
            up
        };
        let color = match (ca, cb) {
            (Some(a), Some(b)) => mix_c(a, b, cu),
            (Some(a), None) | (None, Some(a)) => a,
            _ => unreachable!(),
        };
        let empty = p.1.or(p.0).is_some_and(|(_, e)| e.empty);
        if ga > 0.0 && seg > 0.0 {
            if empty {
                stroke_rect(
                    pm,
                    (x, top, (seg - gap).max(0.5), band_h),
                    (3.0 * g.s).max(1.0),
                    color,
                    ga,
                );
            } else {
                fill_rect(pm, x, top, (seg - gap).max(0.5), band_h, color, ga);
            }
        }
        if ta > 0.0 {
            let shown = if p.0.is_some() && p.1.is_some() {
                frac
            } else if p.0.is_some() {
                fa
            } else {
                fb
            };
            let pct = format!("{}%", fmt_num((shown * 1000.0).round() / 10.0));
            let pl = layout(
                &r.te,
                &pct,
                VALUE_PX * if g.tight { r.ts } else { g.s },
                Weight::Bold,
                color,
                1.0e6,
            );
            if g.tight {
                let px = edge_fit(g, x + seg / 2.0, pl.width);
                let py = top - 12.0 * g.s - pl.height;
                held.push((Txt::Owned(pl), px, py, ta, false));
            } else {
                log.push(r.te.draw(
                    pm,
                    &pl,
                    g.fit(x + seg / 2.0, pl.width),
                    top - 16.0 * g.s - pl.height,
                    Align::Center,
                    ta,
                    0.0,
                ));
            }
        }
        let row =
            |e: Option<(usize, &Entry)>| e.map(|(i, _)| if i % 2 == 0 { 0.0 } else { 56.0 * g.s });
        let (ra, rb) = (row(p.0), row(p.1));
        let ry = lerp(ra.or(rb).unwrap_or(0.0), rb.or(ra).unwrap_or(0.0), up);
        let (nl, na_) = name_of(p, u);
        if na_ > 0.0 {
            if g.tight {
                held.push((
                    Txt::Fixed(nl),
                    edge_fit(g, x + seg / 2.0, nl.width),
                    name_top,
                    na_,
                    true,
                ));
            } else {
                log.push(r.te.draw(
                    pm,
                    nl,
                    g.fit(x + seg / 2.0, nl.width),
                    top + band_h + 20.0 * g.s + ry,
                    Align::Center,
                    na_,
                    0.0,
                ));
            }
        }
        x += seg;
    }
    if g.tight {
        let mut order: Vec<usize> = (0..held.len()).collect();
        order.sort_by(|&a, &b| held[b].3.total_cmp(&held[a].3).then(a.cmp(&b)));
        let pct_rects: Vec<_> = held
            .iter()
            .map(|(l, x, y, _, name)| {
                if *name {
                    (0.0, 0.0, 0.0, 0.0)
                } else {
                    (x - l.get().width / 2.0, *y, l.get().width, l.get().height)
                }
            })
            .collect();
        let pct_order: Vec<usize> = order.iter().copied().filter(|&k| !held[k].4).collect();
        let keep = declutter(&pct_rects, &pct_order, 6.0 * g.s);
        let items: Vec<(f32, f32)> = held
            .iter()
            .map(|(l, x, _, _, _)| (*x, l.get().width))
            .collect();
        let name_order: Vec<usize> = order.iter().copied().filter(|&k| held[k].4).collect();
        let rows = stack_rows(&items, &name_order, max_rows, 12.0 * g.s);
        for (k, (l, x, y, a, name)) in held.iter().enumerate() {
            if *name {
                if let Some(row) = rows[k] {
                    log.push(r.te.draw(
                        pm,
                        l.get(),
                        *x,
                        *y + row as f32 * (name_h + 4.0 * g.s),
                        Align::Center,
                        *a,
                        0.0,
                    ));
                }
            } else if keep[k] {
                log.push(r.te.draw(pm, l.get(), *x, *y, Align::Center, *a, 0.0));
            }
        }
    }
}
