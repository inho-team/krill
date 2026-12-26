use tiny_skia::Pixmap;
use vengine_core::effects::{ease, ease_out_back};
use vengine_core::{DrawCtx, TextBox};
use vengine_text::{Align, Layout};

use crate::GROW;
use crate::annot;
use crate::geo::{
    Geo, Pending, View, axis, clip_onto, draw_pending, edge_fit, item_color, pr, priority,
};
use crate::paint::{fill_circle, fill_rect, stroke_line};
use crate::ready::{Ready, declutter};

pub(crate) fn draw_bar(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
    media: &crate::media::Media,
) {
    let v = View::new(r, ctx.t);
    let bar_w = (v.slot(g) * 0.6).min(220.0 * g.s);
    let every = r.x_every.unwrap_or(1);
    let mut layer = if v.zooming {
        Pixmap::new(pm.width(), pm.height())
    } else {
        None
    };
    let mut texts: Pending = Vec::new();
    let keep = if g.tight {
        let rects: Vec<_> = r
            .items
            .iter()
            .enumerate()
            .map(|(i, it)| {
                let l = &it.value_text;
                (
                    v.x(g, i) - l.width / 2.0,
                    g.base - v.h(g, it.value) - 16.0 * g.s - l.height,
                    l.width,
                    l.height,
                )
            })
            .collect();
        declutter(&rects, &priority(r), 6.0 * g.s)
    } else {
        vec![true; r.items.len()]
    };
    {
        let gp: &mut Pixmap = match layer.as_mut() {
            Some(l) => l,
            None => &mut *pm,
        };
        for (i, it) in r.items.iter().enumerate() {
            let u = pr(ctx.t, it.at, GROW);
            if u <= 0.0 {
                continue;
            }
            let cx = v.x(g, i);
            let hgt = v.h(g, it.value) * ease_out_back(u);
            if !media.silhouette {
                fill_rect(
                    gp,
                    cx - bar_w / 2.0,
                    g.base - hgt,
                    bar_w,
                    hgt,
                    item_color(ctx.theme, it),
                    1.0,
                );
            }
            let a = pr(ctx.t, it.at, 0.3);
            let mut top = g.base - hgt;
            if media.silhouette {
                if let Some(pic) = media.icons.get(i).filter(|_| hgt > 0.) {
                    let sy = hgt / pic.height() as f32;
                    let sx = sy.min(bar_w / pic.width() as f32);
                    let paint = tiny_skia::PixmapPaint {
                        opacity: a,
                        quality: tiny_skia::FilterQuality::Bilinear,
                        ..Default::default()
                    };
                    let tr = tiny_skia::Transform::from_row(
                        sx,
                        0.,
                        0.,
                        sy,
                        cx - sx * pic.width() as f32 / 2.,
                        top,
                    );
                    gp.draw_pixmap(0, 0, pic.as_ref(), &paint, tr, None);
                }
            } else if let Some(pic) = media.icons.get(i) {
                top -= pic.height() as f32 + 8.0 * g.s;
                let paint = tiny_skia::PixmapPaint {
                    opacity: a,
                    ..Default::default()
                };
                gp.draw_pixmap(
                    (cx - pic.width() as f32 / 2.).round() as i32,
                    top.round() as i32,
                    pic.as_ref(),
                    &paint,
                    tiny_skia::Transform::identity(),
                    None,
                );
            }
            if keep[i] {
                texts.push((
                    &it.value_text,
                    cx,
                    top - 16.0 * g.s - it.value_text.height,
                    a,
                ));
            }
            if i % every == 0 {
                texts.push((
                    &it.name,
                    edge_fit(g, cx, it.name.width),
                    g.base + 18.0 * g.s,
                    a,
                ));
            }
        }
    }
    if let Some(l) = &layer {
        clip_onto(pm, l, g);
    }
    axis(pm, r, ctx, g);
    draw_pending(pm, r, &v, g, texts, log);
    annot::draw(pm, r, ctx, g, &v, bar_w, log);
}

pub(crate) fn draw_line(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) {
    let v = View::new(r, ctx.t);
    let pt = |i: usize| (v.x(g, i), g.base - v.h(g, r.items[i].value));
    let ink = r.line_color;
    axis(pm, r, ctx, g);
    let mut base_label: Option<(&Layout, f32)> = None;
    if let Some((bv, bl)) = &r.baseline {
        let by = g.base - v.h(g, *bv);
        dashed_hline(
            pm,
            g.x0 - g.axis_pad,
            g.x1 + g.axis_pad,
            by,
            3.0 * g.s,
            16.0 * g.s,
            12.0 * g.s,
            ctx.theme.color.muted,
        );
        if let Some(l) = bl {
            let last_above = r.items.last().is_some_and(|it| it.value >= *bv);
            let ly = if last_above {
                by + 10.0 * g.s
            } else {
                by - 10.0 * g.s - l.height
            };
            base_label = Some((l, ly));
        }
    }
    let side = |val: f64| -> Option<[u8; 4]> {
        let (up, down) = r.side_colors?;
        let (bv, _) = r.baseline.as_ref()?;
        Some(if val >= *bv { up } else { down })
    };
    let every = r
        .x_every
        .unwrap_or_else(|| ((v.hi - v.lo).ceil() as usize).div_ceil(12).max(1));
    let mut layer = if v.zooming {
        Pixmap::new(pm.width(), pm.height())
    } else {
        None
    };
    let mut texts: Pending = Vec::new();
    let mut vals: Vec<(usize, (bool, bool, usize))> = Vec::new();
    {
        let gp: &mut Pixmap = match layer.as_mut() {
            Some(l) => l,
            None => &mut *pm,
        };
        for sr in &r.extra {
            let spt = |i: usize| (v.x(g, i), g.base - v.h(g, sr.values[i]));
            for i in 1..sr.values.len() {
                let u = ease(pr(ctx.t, sr.at[i], GROW));
                if u > 0.0 {
                    let (a, b) = (spt(i - 1), spt(i));
                    stroke_line(
                        gp,
                        a,
                        (a.0 + (b.0 - a.0) * u, a.1 + (b.1 - a.1) * u),
                        8.0 * g.s,
                        sr.color,
                    );
                }
            }
            for i in 0..sr.values.len() {
                let start = if i == 0 {
                    sr.at[i]
                } else {
                    sr.at[i] + GROW * 0.75
                };
                let u = ease_out_back(pr(ctx.t, start, 0.3));
                if u <= 0.0 {
                    continue;
                }
                let (x, y) = spt(i);
                fill_circle(gp, x, y, (12.0 * g.s).min(v.slot(g) * 0.3) * u, sr.color);
                if r.items[i].label {
                    let l = &sr.value_text[i];
                    let below = sr.values[i] < r.items[i].value;
                    let ly = if below {
                        y + 28.0 * g.s
                    } else {
                        y - 32.0 * g.s - l.height
                    };
                    vals.push((texts.len(), (r.items[i].highlight, false, i)));
                    texts.push((l, x, ly, u.min(1.0)));
                }
            }
        }
        for (i, it) in r.items.iter().enumerate() {
            if i > 0 {
                let u = ease(pr(ctx.t, it.at, GROW));
                if u > 0.0 {
                    let (a, b) = (pt(i - 1), pt(i));
                    let at = |k: f32| (a.0 + (b.0 - a.0) * k, a.1 + (b.1 - a.1) * k);
                    let (va, vb) = (r.items[i - 1].value, it.value);
                    match (side(va), side(vb), r.baseline.as_ref()) {
                        (Some(ca), Some(cb), Some((bv, _))) if ca != cb => {
                            let k = ((bv - va) / (vb - va)) as f32;
                            stroke_line(gp, a, at(u.min(k)), 8.0 * g.s, ca);
                            if u > k {
                                stroke_line(gp, at(k), at(u), 8.0 * g.s, cb);
                            }
                        }
                        (Some(ca), _, _) => stroke_line(gp, a, at(u), 8.0 * g.s, ca),
                        _ => stroke_line(gp, a, at(u), 8.0 * g.s, ink),
                    }
                }
            }
        }
        for (i, it) in r.items.iter().enumerate() {
            let start = if i == 0 { it.at } else { it.at + GROW * 0.75 };
            let u = ease_out_back(pr(ctx.t, start, 0.3));
            if u <= 0.0 {
                continue;
            }
            let (x, y) = pt(i);
            let slot = v.slot(g);
            let rad = if it.highlight {
                (20.0 * g.s).min(slot * 0.6)
            } else {
                (12.0 * g.s).min(slot * 0.3)
            } * u;
            let color = if it.highlight {
                ctx.theme.color.highlight
            } else {
                side(it.value).unwrap_or(r.line_color)
            };
            fill_circle(gp, x, y, rad, color);
            if it.label {
                let below = r.extra.iter().any(|sr| sr.values[i] > it.value);
                let ly = if below {
                    y + 28.0 * g.s
                } else {
                    y - 32.0 * g.s - it.value_text.height
                };
                vals.push((texts.len(), (it.highlight, true, i)));
                texts.push((&it.value_text, x, ly, u.min(1.0)));
            }
            if i % every == 0 {
                texts.push((
                    &it.name,
                    edge_fit(g, x, it.name.width),
                    g.base + 18.0 * g.s,
                    u.min(1.0),
                ));
            }
        }
    }
    if let Some(l) = &layer {
        clip_onto(pm, l, g);
    }
    if g.tight {
        let is_val: Vec<Option<(bool, bool, usize)>> = {
            let mut v = vec![None; texts.len()];
            for (k, key) in &vals {
                v[*k] = Some(*key);
            }
            v
        };
        let mut rects: Vec<(f32, f32, f32, f32)> = texts
            .iter()
            .map(|(l, x, y, _)| (x - l.width / 2.0, *y, l.width, l.height))
            .collect();
        if let Some((l, ly)) = base_label {
            rects.push((g.x1 - l.width, ly, l.width, l.height));
        }
        let mut order: Vec<usize> = (0..rects.len())
            .filter(|&k| is_val.get(k).is_none_or(|v| v.is_none()))
            .collect();
        let mut vorder: Vec<usize> = vals.iter().map(|(k, _)| *k).collect();
        vorder.sort_by(|&a, &b| is_val[b].cmp(&is_val[a]));
        order.extend(vorder);
        let keep = declutter(&rects, &order, 4.0 * g.s);
        let mut k = 0;
        texts.retain(|_| {
            k += 1;
            keep[k - 1]
        });
    }
    draw_pending(pm, r, &v, g, texts, log);
    if let Some((l, ly)) = base_label {
        log.push(r.te.draw(pm, l, g.x1, ly, Align::Right, 1.0, 0.0));
    }
    annot::draw(pm, r, ctx, g, &v, 0.0, log);
}

/// Horizontal dashed line (dash length dash, gap gap)
#[allow(clippy::too_many_arguments)]
pub(crate) fn dashed_hline(
    pm: &mut Pixmap,
    x0: f32,
    x1: f32,
    y: f32,
    width: f32,
    dash: f32,
    gap: f32,
    c: [u8; 4],
) {
    let mut x = x0;
    while x < x1 {
        fill_rect(pm, x, y - width / 2.0, dash.min(x1 - x), width, c, 1.0);
        x += dash + gap;
    }
}
