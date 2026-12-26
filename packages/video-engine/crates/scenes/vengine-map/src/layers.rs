use std::f64::consts::PI;
use tiny_skia::{FillRule, Pixmap, PixmapPaint, Rect, Transform};
use vengine_core::TextBox;
use vengine_core::effects::{ease, prog};
use vengine_text::{Align, Layout, TextEngine};

use crate::countries::WRAPS;
use crate::globe::Ortho;
use crate::marks::LineStyle;
use crate::plates::{draw_plates, paint, polyline, stroke};
use crate::prepared::{
    BackgroundKey, CalloutR, MapScene, Prepared, RouteR, TravelR, circle, on_screen,
    partial_polyline, ring_screen,
};
use crate::{camera, globe, marks};

/// Checks that the plate plate covers the output pm of the camera cam including the interpolation margin, so that no earlier pixels remain.
fn covers_canvas(plate: &camera::Cam, cam: &camera::Cam, pm: &Pixmap) -> bool {
    let margin_px = 2.0;
    let scale = cam.s / plate.s;
    cam.w == f64::from(pm.width())
        && cam.h == f64::from(pm.height())
        && (plate.w * scale - cam.w) * 0.5 >= (plate.cx - cam.cx).abs() * cam.s + margin_px
        && (plate.h * scale - cam.h) * 0.5 >= (plate.cy - cam.cy).abs() * cam.s + margin_px
}

impl MapScene {
    /// Draws the plates of the prepared map p onto pm for cam and the time t. Satellite imagery and the cache are used only for the main map, when main is true.
    pub(crate) fn flat_base(
        &self,
        pm: &mut Pixmap,
        p: &Prepared,
        plates: &[crate::plates::Plate],
        cam: &camera::Cam,
        t: f32,
        main: bool,
    ) {
        let mut weights = vec![0.0f32; plates.first().map_or(0, |pl| pl.hl.len())];
        for hl in &p.hls {
            weights[hl.plate] = weights[hl.plate].max(hl.weight(t));
        }
        let imagery = p.imagery.as_ref().filter(|_| main);
        let img_a = imagery.map_or(0.0, |im| im.alpha(cam));
        for w in &mut weights {
            *w *= 1.0 - 0.7 * img_a;
        }
        let paint = |pm: &mut Pixmap| {
            draw_plates(pm, plates, cam, &weights, &|pm| {
                if let Some(im) = imagery {
                    im.draw(pm, cam, img_a);
                }
            });
        };
        if main && plates.len() == 1 && covers_canvas(&plates[0].cam, cam, pm) {
            p.background
                .draw(pm, BackgroundKey::Flat(*cam, weights.clone()), paint);
        } else {
            paint(pm);
        }
    }

    /// Flat map layers: plates, highlights, routes and links. Returns the link labels (label, place, alpha).
    pub(crate) fn flat_layers<'p>(
        &self,
        pm: &mut Pixmap,
        p: &'p Prepared,
        cam: &camera::Cam,
        t: f32,
        (w, h): (f32, f32),
    ) -> Vec<(&'p Layout, (f32, f32), f32)> {
        let id = Transform::identity();
        self.flat_base(pm, p, &p.plates, cam, t, true);

        for hl in &p.hls {
            let a = hl.weight(t);
            if a <= 0.0 {
                continue;
            }
            let frac = ease(prog(t, hl.at, hl.at + 1.0));
            for off in WRAPS {
                if !on_screen(hl.bbox, cam, off) {
                    continue;
                }
                for ring in &hl.rings {
                    let mut pts = ring_screen(ring, cam, off);
                    if frac >= 1.0 {
                        if let Some(&f) = pts.first() {
                            pts.push(f);
                        }
                    }
                    let part = partial_polyline(&pts, frac);
                    if let Some(path) = polyline(&part) {
                        pm.stroke_path(&path, &paint(hl.edge, 0.9 * a), &stroke(2.0), id, None);
                    }
                }
            }
        }

        for rt in &p.routes {
            if t < rt.from {
                continue;
            }
            let alpha =
                vengine_core::effects::exit_alpha(t, rt.until, vengine_core::effects::EXIT_FADE);
            if alpha <= 0.0 {
                continue;
            }
            let u = ease(prog(t, rt.from, rt.to));
            let k = ((cam.cx - rt.pts[0].0) / (2.0 * PI)).round() * 2.0 * PI;
            let pts: Vec<(f32, f32)> = rt.pts.iter().map(|&(x, y)| cam.scr(x + k, y)).collect();
            let part = partial_polyline(&pts, u);
            if part.len() < 2 {
                continue;
            }
            marks::stroke_styled(pm, &part, rt.style, rt.width, rt.color, alpha);
            if rt.arrow {
                marks::arrow_head(pm, &part, rt.width, rt.color, alpha);
            }
            if let Some(tr) = &rt.travel {
                self.draw_travel(pm, p, rt, tr, &pts, t, alpha);
            }
        }

        let mut link_labels: Vec<(&Layout, (f32, f32), f32)> = Vec::new();
        for l in &p.links {
            if t < l.at {
                continue;
            }
            let alpha =
                vengine_core::effects::exit_alpha(t, l.until, vengine_core::effects::EXIT_FADE);
            if alpha <= 0.0 {
                continue;
            }
            let k = ((cam.cx - l.pts[0].0) / (2.0 * PI)).round() * 2.0 * PI;
            let full: Vec<(f32, f32)> = l.pts.iter().map(|&(x, y)| cam.scr(x + k, y)).collect();
            let pts = marks::trim(&full, l.trim.0, l.trim.1);
            if pts.len() < 2 {
                continue;
            }
            let part = partial_polyline(&pts, ease(prog(t, l.at, l.at + l.dur)));
            if part.len() < 2 {
                continue;
            }
            marks::stroke_styled(pm, &part, l.style, l.width, [0, 0, 0, 255], 0.35 * alpha);
            marks::stroke_styled(pm, &part, l.style, l.width, l.color, alpha);
            if l.arrow {
                marks::arrow_head(pm, &part, l.width.max(4.5), l.color, alpha);
            }
            let mid = l.label.as_ref().and_then(|lab| {
                [0.5, 0.35, 0.65, 0.25, 0.75]
                    .iter()
                    .filter_map(|&f| marks::point_at(&pts, f))
                    .find(|&(_, y)| {
                        !marks::in_caption_band(
                            y - lab.height / 2.0 - 6.0,
                            lab.height + 12.0,
                            (w, h),
                        )
                    })
                    .or_else(|| marks::point_at(&pts, 0.5))
            });
            if let (Some(lab), Some(mid)) = (&l.label, mid) {
                let la = prog(t, l.at + l.dur * 0.6, l.at + l.dur + 0.25) * alpha;
                if la > 0.0 {
                    link_labels.push((lab, mid, la));
                }
            }
        }
        link_labels
    }

    /// Globe layers: space, atmosphere, sea and countries, highlights, great-circle routes and links. Returns the link labels (label, place, alpha).
    pub(crate) fn globe_layers<'p>(
        &self,
        pm: &mut Pixmap,
        p: &'p Prepared,
        o: &Ortho,
        t: f32,
        (w, h): (f32, f32),
    ) -> Vec<(&'p Layout, (f32, f32), f32)> {
        let Some((countries, style)) = &p.globe else {
            return Vec::new();
        };
        let id = Transform::identity();
        p.background.draw(pm, BackgroundKey::Globe(*o), |pm| {
            globe::draw_base(
                pm,
                o,
                countries,
                style,
                p.relief.as_ref().map(|(sh, k)| (sh.as_ref(), *k)),
            );
        });

        for hl in &p.hls {
            let a = hl.weight(t);
            if a <= 0.0 {
                continue;
            }
            let c = &countries[hl.country];
            globe::fill_country(pm, o, c, hl.color, a);
            let frac = ease(prog(t, hl.at, hl.at + 1.0));
            for run in c.border_runs(o) {
                if let Some(path) = polyline(&partial_polyline(&run, frac)) {
                    pm.stroke_path(&path, &paint(hl.edge, 0.9 * a), &stroke(2.0), id, None);
                }
            }
        }

        for rt in &p.routes {
            if t < rt.from {
                continue;
            }
            let alpha =
                vengine_core::effects::exit_alpha(t, rt.until, vengine_core::effects::EXIT_FADE);
            if alpha <= 0.0 {
                continue;
            }
            let u = ease(prog(t, rt.from, rt.to));
            let part = globe::arc_slice(&rt.arc, 0.0, u);
            let runs = o.front_runs(&part);
            for run in &runs {
                marks::stroke_styled(pm, run, rt.style, rt.width, rt.color, alpha);
            }
            let end_front = part.last().is_some_and(|v| o.view(*v)[2] >= 0.0);
            if rt.arrow && end_front {
                if let Some(run) = runs.last() {
                    marks::arrow_head(pm, run, rt.width, rt.color, alpha);
                }
            }
            if let Some(tr) = &rt.travel {
                if t >= tr.at {
                    let a = prog(t, tr.at, tr.at + 0.2) * alpha;
                    let f = ease(prog(t, tr.at, tr.at + tr.dur));
                    if !tr.movement && f > 0.0 && f < 1.0 {
                        for tail in o.front_runs(&globe::arc_slice(&rt.arc, (f - 0.12).max(0.0), f))
                        {
                            marks::stroke_styled(
                                pm,
                                &tail,
                                LineStyle::Solid,
                                rt.width * 1.6,
                                p.ink,
                                0.55 * a,
                            );
                        }
                    }
                    if let Some(v) = globe::arc_slice(&rt.arc, 0.0, f.max(1e-4)).last() {
                        let q = o.view(*v);
                        let vis = globe::edge_alpha(q[2]);
                        if vis > 0.0 {
                            let (pt, _) = o.project_unit(*v);
                            Self::draw_token(pm, p, rt, tr, pt, a * vis);
                        }
                    }
                }
            }
        }

        let mut link_labels: Vec<(&Layout, (f32, f32), f32)> = Vec::new();
        for l in &p.links {
            if t < l.at {
                continue;
            }
            let alpha =
                vengine_core::effects::exit_alpha(t, l.until, vengine_core::effects::EXIT_FADE);
            if alpha <= 0.0 {
                continue;
            }
            let u = ease(prog(t, l.at, l.at + l.dur));
            let all_front = l.arc.iter().all(|v| o.view(*v)[2] >= 0.0);
            let full = o.front_runs(&l.arc);
            type Polyline = Vec<(f32, f32)>;
            let (runs, whole): (Vec<Polyline>, Option<Polyline>) = if all_front && full.len() == 1 {
                let pts = marks::trim(&full[0], l.trim.0, l.trim.1);
                if pts.len() < 2 {
                    continue;
                }
                (vec![partial_polyline(&pts, u)], Some(pts))
            } else {
                (o.front_runs(&globe::arc_slice(&l.arc, 0.0, u)), None)
            };
            for run in &runs {
                if run.len() < 2 {
                    continue;
                }
                marks::stroke_styled(pm, run, l.style, l.width, [0, 0, 0, 255], 0.35 * alpha);
                marks::stroke_styled(pm, run, l.style, l.width, l.color, alpha);
            }
            if l.arrow
                && (whole.is_some()
                    || l.arc.last().is_some_and(|v| o.view(*v)[2] >= 0.0) && u >= 1.0)
            {
                if let Some(run) = runs.last().filter(|r| r.len() >= 2) {
                    marks::arrow_head(pm, run, l.width.max(4.5), l.color, alpha);
                }
            }
            let Some(lab) = &l.label else { continue };
            let mid = match &whole {
                Some(pts) => [0.5, 0.35, 0.65, 0.25, 0.75]
                    .iter()
                    .filter_map(|&f| marks::point_at(pts, f))
                    .find(|&(_, y)| {
                        !marks::in_caption_band(
                            y - lab.height / 2.0 - 6.0,
                            lab.height + 12.0,
                            (w, h),
                        )
                    })
                    .or_else(|| marks::point_at(pts, 0.5))
                    .map(|m| (m, 1.0)),
                None => globe::arc_slice(&l.arc, 0.0, 0.5).last().and_then(|v| {
                    let vis = globe::edge_alpha(o.view(*v)[2]);
                    (vis > 0.0).then(|| (o.project_unit(*v).0, vis))
                }),
            };
            if let Some((mid, vis)) = mid {
                let la = prog(t, l.at + l.dur * 0.6, l.at + l.dur + 0.25) * alpha * vis;
                if la > 0.0 {
                    link_labels.push((lab, mid, la));
                }
            }
        }
        link_labels
    }

    /// Moving token on a route: from start to end over dur seconds from at (ease), then stays at the end point. A short light tail behind it.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw_travel(
        &self,
        pm: &mut Pixmap,
        p: &Prepared,
        rt: &RouteR,
        tr: &TravelR,
        pts: &[(f32, f32)],
        t: f32,
        alpha: f32,
    ) {
        if t < tr.at {
            return;
        }
        let a = prog(t, tr.at, tr.at + 0.2) * alpha;
        let f = ease(prog(t, tr.at, tr.at + tr.dur));
        let Some((x, y)) = marks::point_at(pts, f) else {
            return;
        };
        if !tr.movement && f > 0.0 && f < 1.0 {
            let tail = marks::sub_polyline(pts, (f - 0.12).max(0.0), f);
            marks::stroke_styled(pm, &tail, LineStyle::Solid, rt.width * 1.6, p.ink, 0.55 * a);
        }
        Self::draw_token(pm, p, rt, tr, (x, y), a);
    }

    /// Body of the moving token (glow + badge or ink dot)
    pub(crate) fn draw_token(
        pm: &mut Pixmap,
        p: &Prepared,
        rt: &RouteR,
        tr: &TravelR,
        (x, y): (f32, f32),
        a: f32,
    ) {
        let id = Transform::identity();
        if tr.movement {
            let cy = y - tr.r - 18.;
            if let Some(b) = &tr.badge {
                marks::stroke_styled(
                    pm,
                    &[(x, cy), (x, y - 6.)],
                    LineStyle::Solid,
                    3.,
                    rt.color,
                    a,
                );
                marks::draw_badge(pm, b, x, cy, 1., a);
            }
            return;
        }
        if let Some(c) = circle(x, y, tr.r * 1.7) {
            pm.fill_path(&c, &paint(rt.color, 0.28 * a), FillRule::Winding, id, None);
        }
        match &tr.badge {
            Some(b) => marks::draw_badge(pm, b, x, y, 1.0, a),
            None => {
                if let Some(c) = circle(x, y, tr.r) {
                    pm.fill_path(&c, &paint(p.ink, a), FillRule::Winding, id, None);
                    pm.stroke_path(&c, &paint(rt.color, a), &stroke(4.0), id, None);
                }
            }
        }
    }

    /// Callout card: anchor dot → leader line (0.3 seconds) → card appears (0.25 seconds, sliding in slightly). The anchor is projected again every frame.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw_callout(
        &self,
        pm: &mut Pixmap,
        p: &Prepared,
        te: &TextEngine,
        co: &CalloutR,
        (ax, ay): (f32, f32),
        vis: f32,
        (w, h): (f32, f32),
        t: f32,
        log: &mut Vec<TextBox>,
    ) {
        if t < co.at {
            return;
        }
        let exit =
            vengine_core::effects::exit_alpha(t, co.until, vengine_core::effects::EXIT_FADE) * vis;
        if exit <= 0.0 {
            return;
        }
        let id = Transform::identity();
        let (pad, bar, gap) = (22.0, 8.0, 8.0);
        let photo_w = co.photo.as_ref().map_or(0.0, |im| im.width() as f32);
        let photo_h = co.photo.as_ref().map_or(0.0, |im| im.height() as f32 + gap);
        let tw = co
            .title
            .width
            .max(co.sub.as_ref().map_or(0.0, |l| l.width))
            .max(photo_w);
        let cw = tw + 2.0 * pad + bar;
        let ch =
            pad + photo_h + co.title.height + co.sub.as_ref().map_or(0.0, |l| gap + l.height) + pad;
        let (x, y) = marks::place_card(ax, ay + co.offset_y, cw, ch, co.side, (w, h));
        let dot = prog(t, co.at, co.at + 0.15) * exit;
        if let Some(c) = circle(ax, ay, 8.0) {
            pm.fill_path(&c, &paint(p.accent, dot), FillRule::Winding, id, None);
            pm.stroke_path(
                &c,
                &paint([0, 0, 0, 255], 0.7 * dot),
                &stroke(3.0),
                id,
                None,
            );
        }
        let (tx, ty) = marks::nearest_on_rect(ax, ay, x, y, cw, ch);
        let lp = partial_polyline(&[(ax, ay), (tx, ty)], ease(prog(t, co.at, co.at + 0.3)));
        marks::stroke_styled(pm, &lp, LineStyle::Solid, 6.0, [0, 0, 0, 255], 0.35 * exit);
        marks::stroke_styled(pm, &lp, LineStyle::Solid, 3.0, p.ink, 0.95 * exit);
        let u = prog(t, co.at + 0.2, co.at + 0.45);
        let a = u * exit;
        if a <= 0.0 {
            return;
        }
        let dir = if x >= ax { 1.0 } else { -1.0 };
        let x = x - dir * (1.0 - ease(u)) * 24.0;
        if let Some(card) = vengine_core::draw::rounded_rect(x, y, cw, ch, 12.0) {
            pm.fill_path(&card, &paint(p.bg, 0.9 * a), FillRule::Winding, id, None);
            pm.stroke_path(&card, &paint(p.ink, 0.25 * a), &stroke(2.0), id, None);
        }
        if let Some(rect) = Rect::from_xywh(x, y + 10.0, bar, ch - 20.0) {
            pm.fill_rect(rect, &paint(p.accent, a), id, None);
        }
        let tx = x + bar + pad;
        if let Some(photo) = &co.photo {
            vengine_core::draw::draw_pixmap_subpixel(
                pm,
                photo.as_ref(),
                &PixmapPaint {
                    opacity: a,
                    ..PixmapPaint::default()
                },
                Transform::from_translate(tx, y + pad),
            );
        }
        log.push(te.draw_subpixel(pm, &co.title, tx, y + pad + photo_h, Align::Left, a, 0.0));
        if let Some(l) = &co.sub {
            log.push(te.draw_subpixel(
                pm,
                l,
                tx,
                y + pad + photo_h + co.title.height + gap,
                Align::Left,
                a,
                0.0,
            ));
        }
    }
}
