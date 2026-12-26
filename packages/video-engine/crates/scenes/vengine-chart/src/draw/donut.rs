use tiny_skia::{FillRule, LineJoin, Pixmap, Stroke, Transform};
use vengine_core::effects::ease;
use vengine_core::{DrawCtx, TextBox};
use vengine_text::{Align, Layout};

use crate::geo::{Geo, pr};
use crate::paint::{mix, paint, polar, sector_path, stroke_poly};
use crate::ready::{Ready, text_bottom};
use crate::{DIMMED, DONUT_CY, DONUT_HOLE, DONUT_R, DRILL_GROW, PULL, SWEEP};

#[allow(clippy::too_many_arguments)]
pub(crate) fn draw_sector(
    pm: &mut Pixmap,
    cx: f32,
    cy: f32,
    r0: f32,
    r1: f32,
    a0: f32,
    a1: f32,
    c: [u8; 4],
    alpha: f32,
    empty: bool,
    s: f32,
) {
    let Some(p) = sector_path(cx, cy, r0, r1, a0, a1) else {
        return;
    };
    if empty {
        let st = Stroke {
            width: 3.0 * s,
            line_join: LineJoin::Round,
            ..Stroke::default()
        };
        pm.stroke_path(&p, &paint(c, alpha), &st, Transform::identity(), None);
    } else {
        pm.fill_path(
            &p,
            &paint(c, alpha),
            FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
}

/// Tint of sub-slice k (of m): how far the parent color is mixed toward the ink
pub(crate) fn kid_tint(k: usize, m: usize) -> f32 {
    if m <= 1 {
        0.35
    } else {
        0.25 + 0.45 * k as f32 / (m - 1) as f32
    }
}

/// Resolves vertical overlap of the outer text on the same side. `ys`: (center y, height), must be sorted by center y.
pub(crate) fn spread(ys: &mut [(f32, f32)], gap: f32, top: f32, bottom: f32) {
    for k in 1..ys.len() {
        let min = ys[k - 1].0 + ys[k - 1].1 / 2.0 + gap + ys[k].1 / 2.0;
        ys[k].0 = ys[k].0.max(min);
    }
    if let Some(&(y, h)) = ys.last() {
        let over = y + h / 2.0 - bottom;
        if over > 0.0 {
            let n = ys.len();
            ys[n - 1].0 -= over;
            for k in (0..n - 1).rev() {
                let max = ys[k + 1].0 - ys[k + 1].1 / 2.0 - gap - ys[k].1 / 2.0;
                ys[k].0 = ys[k].0.min(max);
            }
        }
    }
    if let Some(&(y, h)) = ys.first() {
        let under = top - (y - h / 2.0);
        if under > 0.0 {
            for v in ys.iter_mut() {
                v.0 += under;
            }
        }
    }
}

/// One text outside the donut
pub(crate) struct DonutLabel<'a> {
    pub(crate) text: &'a Layout,
    /// Angle of the middle of the slice
    pub(crate) ang: f32,
    /// true for the split slice and its sub-slices (they move along with the pulled-out distance)
    pub(crate) pulled: bool,
    pub(crate) alpha: f32,
    pub(crate) right: bool,
    /// Center y after resolving overlap (before pulling out)
    pub(crate) y: f32,
}

pub(crate) fn draw_donut(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let c = &ctx.theme.color;
    let tau = std::f32::consts::TAU;
    let (cx, mut cy) = (g.w / 2.0, g.oy + g.h * DONUT_CY);
    let mut ro = g.h * DONUT_R;
    if g.tight {
        let widest = r
            .items
            .iter()
            .map(|it| it.legend.width)
            .chain(
                r.drill
                    .iter()
                    .flat_map(|d| d.kids.iter().map(|k| k.legend.width)),
            )
            .fold(0.0, f32::max);
        let top = (if g.top > 0.0 { g.top } else { g.oy }) + 8.0 * g.s;
        let bottom = text_bottom(g, ctx.size);
        ro = ro
            .min((g.x1 - cx) - 58.0 * g.s - widest)
            .min((bottom - top) / 2.0 - 30.0 * g.s)
            .max(g.h * 0.1);
        cy = cy.clamp(
            top + ro + 20.0 * g.s,
            (bottom - ro - 20.0 * g.s).max(top + ro),
        );
    }
    let ri = ro * DONUT_HOLE;
    let n = r.items.len();
    let total: f64 = r.items.iter().map(|i| i.value).sum();
    let total = if total > 0.0 { total } else { 1.0 };
    let mut a0s = Vec::with_capacity(n);
    let mut acc = 0.0;
    for it in &r.items {
        a0s.push(tau * (acc / total) as f32);
        acc += it.value;
    }
    let spans: Vec<f32> = r
        .items
        .iter()
        .map(|it| tau * (it.value / total) as f32)
        .collect();
    let mut vis = vec![0.0f32; n];
    let mut i = 0;
    while i < n {
        let mut j = i;
        while j + 1 < n && r.items[j + 1].at == r.items[i].at {
            j += 1;
        }
        let (a, b) = (a0s[i], a0s[j] + spans[j]);
        let front = a + (b - a) * ease(pr(ctx.t, r.items[i].at, SWEEP));
        for k in i..=j {
            vis[k] = (front - a0s[k]).clamp(0.0, spans[k]);
        }
        i = j + 1;
    }
    let (dp, dslice) = match &r.drill {
        Some(d) => {
            let first = d.kids.iter().map(|k| k.at).fold(f32::INFINITY, f32::min);
            (ease(pr(ctx.t, first, DRILL_GROW)), Some(d.slice))
        }
        None => (0.0, None),
    };
    let pull = match dslice {
        Some(p) => {
            let m = a0s[p] + spans[p] / 2.0;
            (PULL * ro * dp * m.sin(), -PULL * ro * dp * m.cos())
        }
        None => (0.0, 0.0),
    };
    let off = |i: usize| if Some(i) == dslice { pull } else { (0.0, 0.0) };
    let gap = if r.items.iter().filter(|i| i.value > 0.0).count() > 1 {
        3.0 * g.s / ro
    } else {
        0.0
    };
    for (i, it) in r.items.iter().enumerate() {
        if vis[i] <= 0.0 {
            continue;
        }
        let alpha = if dslice.is_some() && Some(i) != dslice {
            1.0 - (1.0 - DIMMED) * dp
        } else {
            1.0
        };
        let (dx, dy) = off(i);
        let a = a0s[i] + gap / 2.0;
        let b = (a0s[i] + vis[i]).min(a0s[i] + spans[i] - gap / 2.0);
        draw_sector(
            pm,
            cx + dx,
            cy + dy,
            ri,
            ro,
            a,
            b,
            it.fill,
            alpha,
            it.empty,
            g.s,
        );
    }
    let mut kid_angles = Vec::new();
    if let Some(d) = &r.drill {
        let p = d.slice;
        let pv = r.items[p].value;
        let (dx, dy) = pull;
        let m = d.kids.len();
        let mut acc = 0.0;
        for (k, kid) in d.kids.iter().enumerate() {
            let (k0, ks) = if pv > 0.0 {
                (
                    a0s[p] + spans[p] * (acc / pv) as f32,
                    spans[p] * (kid.value / pv) as f32,
                )
            } else {
                (a0s[p], 0.0)
            };
            acc += kid.value;
            kid_angles.push(k0 + ks / 2.0);
            let u = ease(pr(ctx.t, kid.at, DRILL_GROW));
            if u <= 0.0 || ks <= 0.0 {
                continue;
            }
            let tint = mix(r.items[p].fill, c.ink, kid_tint(k, m));
            let a = if k == 0 { k0 + gap / 2.0 } else { k0 };
            let end = k0 + ks;
            let lim = (a0s[p] + vis[p]).min(a0s[p] + spans[p] - gap / 2.0);
            let b = (k0 + ks * u).min(lim);
            draw_sector(pm, cx + dx, cy + dy, ri, ro, a, b, tint, 1.0, false, g.s);
            for edge in [k0, end] {
                if edge > a0s[p] + gap
                    && edge < a0s[p] + spans[p] - gap
                    && edge <= k0 + ks * u + 1e-4
                {
                    stroke_poly(
                        pm,
                        &[
                            polar(cx + dx, cy + dy, ri - 1.0, edge),
                            polar(cx + dx, cy + dy, ro + 1.0, edge),
                        ],
                        3.0 * g.s,
                        c.bg,
                        u,
                    );
                }
            }
        }
    }
    let mut labels: Vec<DonutLabel> = Vec::new();
    let natural = |ang: f32| cy - (ro + 28.0 * g.s) * ang.cos();
    for (i, it) in r.items.iter().enumerate() {
        if spans[i] <= 0.0 {
            continue;
        }
        let ang = a0s[i] + spans[i] / 2.0;
        let alpha = (vis[i] / spans[i]).clamp(0.0, 1.0);
        labels.push(DonutLabel {
            text: &it.legend,
            ang,
            pulled: Some(i) == dslice,
            alpha,
            right: ang.sin() >= -1e-3,
            y: natural(ang),
        });
    }
    if let Some(d) = &r.drill {
        for (kid, &ang) in d.kids.iter().zip(&kid_angles) {
            if kid.value <= 0.0 {
                continue;
            }
            let alpha = pr(ctx.t, kid.at, DRILL_GROW);
            labels.push(DonutLabel {
                text: &kid.legend,
                ang,
                pulled: true,
                alpha,
                right: ang.sin() >= -1e-3,
                y: natural(ang),
            });
        }
    }
    let src_bottom = if g.tall { 0.0 } else { 84.0 * g.s };
    let (top, bottom) = (
        (g.oy + 8.0 * g.s).max(g.top).max(src_bottom),
        g.oy + g.h * 0.79,
    );
    let bottom = if g.tight {
        bottom.min(text_bottom(g, ctx.size))
    } else {
        bottom
    };
    for side in [true, false] {
        let mut idx: Vec<usize> = (0..labels.len())
            .filter(|&k| labels[k].right == side)
            .collect();
        idx.sort_by(|&a, &b| labels[a].y.total_cmp(&labels[b].y));
        let mut ys: Vec<(f32, f32)> = idx
            .iter()
            .map(|&k| (labels[k].y, labels[k].text.height))
            .collect();
        spread(&mut ys, 8.0 * g.s, top, bottom);
        for (&k, &(y, _)) in idx.iter().zip(&ys) {
            labels[k].y = y;
        }
    }
    for l in &labels {
        if l.alpha <= 0.0 {
            continue;
        }
        let (ox, oy) = if l.pulled { pull } else { (0.0, 0.0) };
        let p0 = polar(cx + ox, cy + oy, ro + 8.0 * g.s, l.ang);
        let x1 = cx + ox + (ro + 28.0 * g.s) * l.ang.sin();
        let y = l.y + oy;
        let x2 = if l.right {
            x1 + 22.0 * g.s
        } else {
            x1 - 22.0 * g.s
        };
        stroke_poly(pm, &[p0, (x1, y), (x2, y)], 2.5 * g.s, c.muted, l.alpha);
        let w = l.text.width;
        let (tx, align) = if l.right {
            ((x2 + 8.0 * g.s).min(g.x1 - w), Align::Left)
        } else {
            ((x2 - 8.0 * g.s).max(g.x0 + w), Align::Right)
        };
        log.push(r.te.draw(pm, l.text, tx, y - l.text.height / 2.0, align, l.alpha, 0.0));
    }
    if let Some(t) = &r.center {
        let last = r
            .items
            .iter()
            .map(|i| i.at)
            .filter(|a| a.is_finite())
            .fold(f32::NEG_INFINITY, f32::max);
        let a = if last.is_finite() {
            pr(ctx.t, last + SWEEP, 0.4)
        } else {
            0.0
        };
        let fits = !g.tight || (t.width <= ri * 1.9 && t.height <= ri * 1.6);
        if a > 0.0 && fits {
            log.push(r.te.draw(pm, t, cx, cy - t.height / 2.0, Align::Center, a, 0.0));
        }
    }
}
