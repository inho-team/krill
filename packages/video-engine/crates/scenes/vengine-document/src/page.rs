//! Draws the prepared document for the current time

use super::*;

impl DocumentScene {
    /// Draws the prepared document r onto pm for the current time in ctx and records the text areas in log.
    pub(super) fn draw_page(r: &Ready, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let d = r.desk;
        let t = ctx.t;
        let rest = View {
            x: 0.5,
            y: 0.0,
            zoom: 1.0,
        };
        let view = r.camera.as_ref().map_or(rest, |c| c.state(t, rest));
        let (z, left, top) = place(view, r.page, r.stage, MARGIN);
        let to_screen = |x: f32, y: f32| (left + x * z, top + y * z);
        let (pw, ph) = (r.page.0 * z, r.page.1 * z);

        let highlights = || r.marks.iter().filter(|m| m.style.is_none());
        let draw_highlights = |pm: &mut Pixmap| {
            for m in highlights() {
                draw_mark(pm, m, t, &to_screen, z);
            }
        };
        let paint_page = |pm: &mut Pixmap| {
            for (k, a) in [(18.0, 0.06), (10.0, 0.09), (4.0, 0.14)] {
                fill(
                    pm,
                    [left - k * 0.5, top + k * 0.6, pw + k, ph + k * 0.4],
                    [0, 0, 0, 255],
                    a,
                    BlendMode::SourceOver,
                );
            }
            if let Some(look) = &r.paper {
                fill(
                    pm,
                    [left, top, pw, ph],
                    look.paper,
                    1.0,
                    BlendMode::SourceOver,
                );
                if let Some(ry) = r.rule_y {
                    let (x0, y0) = to_screen(PAPER_PAD_X, ry);
                    fill(
                        pm,
                        [
                            x0,
                            y0,
                            (r.page.0 - 2.0 * PAPER_PAD_X) * z,
                            (3.0 * z).max(2.0),
                        ],
                        look.rule,
                        1.0,
                        BlendMode::SourceOver,
                    );
                }
            }
            let Some(level) = r
                .levels
                .iter()
                .find(|level| level.scale >= z - 1e-3)
                .or(r.levels.last())
            else {
                return;
            };
            let k = z / level.scale;
            let tr = Transform::from_row(k, 0.0, 0.0, k, left, top);
            if r.paper.is_some() {
                draw_highlights(pm);
            }
            level.draw(pm, tr);
        };
        if let Some(background) = &r.background {
            let key = PageKey {
                placement: (z, left, top),
                highlights: if r.paper.is_some() {
                    highlights().map(|m| mark_state(m, t)).collect()
                } else {
                    Vec::new()
                },
            };
            background.draw(pm, key, |pm| {
                pm.fill(Color::from_rgba8(d[0], d[1], d[2], 255));
                paint_page(pm);
            });
        } else {
            paint_page(pm);
        }
        if r.paper.is_none() {
            draw_highlights(pm);
        }

        for m in &r.marks {
            if let Some(style) = m.style {
                let a = exit_alpha(t, m.until, EXIT_FADE);
                if t <= m.at || a <= 0.0 || m.rects.is_empty() {
                    continue;
                }
                let paths = m
                    .rects
                    .iter()
                    .flat_map(|&[x, y, w, h]| {
                        let (x, y) = to_screen(x, y);
                        style.paths([x, y, w * z, h * z])
                    })
                    .collect();
                let width = (m.rects[0][3] * 0.09).clamp(2.0, 7.0) * z;
                Strokes::new(paths, m.color, width, m.at, m.dur).draw(pm, t, a);
            }
        }

        if r.scroll_blur
            && let Some(camera) = &r.camera
        {
            let position = |time| place(camera.state(time, rest), r.page, r.stage, MARGIN);
            let radius = scroll_radius(t, ctx.span, position);
            if radius > 0 {
                blur_rows(pm, radius);
            }
        }

        let active = r
            .focus
            .iter()
            .map(|f| (f, presence(t, f.at, FOCUS_FADE, f.until, EXIT_FADE)))
            .filter(|(_, a)| *a > 0.0)
            .max_by(|a, b| a.0.at.total_cmp(&b.0.at));
        let mut focus_rect: Option<[f32; 4]> = None;
        if let Some((f, a)) = active {
            let (x0, y0) = to_screen(f.rect[0], f.rect[1]);
            let (x1, y1) = (x0 + f.rect[2] * z, y0 + f.rect[3] * z);
            let (px0, py0, px1, py1) = (left, top, left + pw, top + ph);
            let (fx0, fy0, fx1, fy1) = (
                x0.clamp(px0, px1),
                y0.clamp(py0, py1),
                x1.clamp(px0, px1),
                y1.clamp(py0, py1),
            );
            let dim = DIM_ALPHA * a;
            let k = [0, 0, 0, 255];
            fill(pm, [px0, py0, pw, fy0 - py0], k, dim, BlendMode::SourceOver);
            fill(pm, [px0, fy1, pw, py1 - fy1], k, dim, BlendMode::SourceOver);
            fill(
                pm,
                [px0, fy0, fx0 - px0, fy1 - fy0],
                k,
                dim,
                BlendMode::SourceOver,
            );
            fill(
                pm,
                [fx1, fy0, px1 - fx1, fy1 - fy0],
                k,
                dim,
                BlendMode::SourceOver,
            );
            if a >= 0.5 {
                focus_rect = Some([x0, y0, x1 - x0, y1 - y0]);
            }
        }

        let (sx, sy, sw, sh) = r.stage;
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        fill(pm, [0.0, 0.0, w, sy], d, 1.0, BlendMode::SourceOver);
        fill(
            pm,
            [0.0, sy + sh, w, h - sy - sh],
            d,
            1.0,
            BlendMode::SourceOver,
        );
        if top < sy + EDGE_FADE {
            edge_fade(pm, d, sx, sw, sy + EDGE_FADE, sy);
        }
        if top + ph > sy + sh - EDGE_FADE {
            edge_fade(pm, d, sx, sw, sy + sh - EDGE_FADE, sy + sh);
        }

        let mut panels: Vec<[f32; 4]> = Vec::new();
        let mut quote_boxes = Vec::new();
        for q in &r.quotes {
            let a = presence(t, q.at, QUOTE_FADE, q.until, EXIT_FADE);
            if a <= 0.0 {
                continue;
            }
            let rise = 14.0 * (1.0 - ease(prog(t, q.at, q.at + QUOTE_FADE)));
            let [x, y, pw_, ph_] = q.panel;
            let y = y + rise;
            panels.push([x, y, pw_, ph_]);
            if let Some(path) = rounded_rect(x, y, pw_, ph_, 18.0) {
                let pc = mix(d, [0, 0, 0, 255], 0.38);
                let mut p = Paint::default();
                p.set_color_rgba8(pc[0], pc[1], pc[2], (255.0 * a) as u8);
                p.anti_alias = true;
                pm.fill_path(
                    &path,
                    &p,
                    tiny_skia::FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
            let acc = ctx.theme.color.accent;
            fill(
                pm,
                [
                    x + QUOTE_PAD * 0.6,
                    y + QUOTE_PAD,
                    QUOTE_BAR,
                    ph_ - 2.0 * QUOTE_PAD,
                ],
                acc,
                a,
                BlendMode::SourceOver,
            );
            let tx = x + QUOTE_PAD + QUOTE_BAR + 10.0;
            let mut ty = y + QUOTE_PAD;
            quote_boxes.push(r.te.draw(pm, &q.original, tx, ty, Align::Left, a, 0.0));
            ty += q.original.height + QUOTE_GAP;
            if let Some(tl) = &q.translation {
                quote_boxes.push(r.te.draw(pm, tl, tx, ty, Align::Left, a, 0.0));
            }
        }

        let (vy0, vy1) = (sy + EDGE_FADE, sy + sh - EDGE_FADE);
        let hits = |a: [f32; 4], b: [f32; 4]| {
            a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]
        };
        for l in &r.lines {
            let (x0, y0) = to_screen(l.x, l.y);
            let (x1, y1) = (x0 + l.w * z, y0 + l.h * z);
            let (cx0, cy0, cx1, cy1) = (x0.max(sx), y0.max(vy0), x1.min(sx + sw), y1.min(vy1));
            if cx1 <= cx0 || cy1 <= cy0 {
                continue;
            }
            let b = [cx0, cy0, cx1 - cx0, cy1 - cy0];
            if panels.iter().any(|p| hits(*p, b)) || focus_rect.is_some_and(|f| !hits(f, b)) {
                continue;
            }
            log.push(TextBox {
                frame: ctx.frame,
                x: b[0],
                y: b[1],
                w: b[2],
                h: b[3],
                px: l.px * z,
                lines: 1,
                kind: BoxKind::Scene,
            });
        }
        log.extend(quote_boxes);

        if let Some(c) = &r.credit {
            let (x, y, right) = source_anchor(ctx.size, c.height);
            log.push(r.te.draw_credit(
                pm,
                c,
                x,
                y,
                if right { Align::Right } else { Align::Left },
                1.0,
            ));
        }
    }
}
