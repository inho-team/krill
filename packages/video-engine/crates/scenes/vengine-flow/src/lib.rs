mod icons;
mod plan;
mod spec;

use icons::{Piece, icon_pieces};
use plan::{LabelAt, label_lines_h, plan};
pub use spec::validate_body;
use spec::{Body, EdgeJson, HiJson, check};

use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{
    FillRule, FilterQuality, LineCap, LineJoin, Paint, PathBuilder, Pattern, Pixmap, PixmapPaint,
    SpreadMode, Stroke, StrokeDash, Transform,
};
use vengine_core::draw::{mix, rounded_rect, solid_paint, with_alpha};
use vengine_core::effects::{EXIT_FADE, ease, ease_out_back, presence, prog};
use vengine_core::{
    DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, TimeRef, ValidationError,
};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

/// Names of the icons the engine draws
pub const ICONS: [&str; 10] = [
    "person", "building", "factory", "money", "document", "globe", "ship", "oil", "chip", "bank",
];

/// Font sizes
const LABEL_PX: f32 = 34.0;
const EDGE_PX: f32 = 30.0;
const HEADING_PX: f32 = 56.0;
/// Node circle radius (default, minimum)
const R_WIDE: f32 = 62.0;
const R_TALL: f32 = 58.0;
const R_MIN: f32 = 34.0;
/// Between the circle and the label below it
const LABEL_GAP: f32 = 12.0;
/// Between the circle and the label to its right (1–2 per row at 9:16)
const SIDE_GAP: f32 = 18.0;
/// Stage. Values for 1920×1080 and 1080×1920 are used as ratios of the screen size (the same ratios on small screens such as inside panels).
/// 16:9: left and right 80/1840, top 70 (without a heading), bottom 820 (above the subtitle band).
#[derive(Clone, Copy)]
struct Stage {
    x0: f32,
    x1: f32,
    /// Bottom of the 16:9 stage
    bottom: f32,
    /// 9:16: end of the upper area, the lower area, the subtitle band
    a_end: f32,
    b: (f32, f32),
    band: (f32, f32),
    /// Default radius (ratio with the short side at 1080)
    r0: f32,
}

impl Stage {
    fn new((w, h): (u32, u32)) -> Stage {
        let (w, h) = (w as f32, h as f32);
        let k = w.min(h) / 1080.0;
        if w < h {
            Stage {
                x0: w * 40.0 / 1080.0,
                x1: w * 1040.0 / 1080.0,
                bottom: h,
                a_end: h * 1040.0 / 1920.0,
                b: (h * 1360.0 / 1920.0, h * 1840.0 / 1920.0),
                band: (h * 1048.0 / 1920.0, h * 1352.0 / 1920.0),
                r0: (R_TALL * k).max(R_MIN),
            }
        } else {
            Stage {
                x0: w * 80.0 / 1920.0,
                x1: w * 1840.0 / 1920.0,
                bottom: h * 820.0 / 1080.0,
                a_end: h,
                b: (h, h),
                band: (h, h),
                r0: (R_WIDE * k).max(R_MIN),
            }
        }
    }

    /// Top of the stage without a heading
    fn top((w, h): (u32, u32)) -> f32 {
        if w < h {
            h as f32 * 140.0 / 1920.0
        } else {
            h as f32 * 70.0 / 1080.0
        }
    }
}

struct NodeR {
    id: String,
    c: (f32, f32),
    at: f32,
    label: Option<(Layout, Layout)>,
    pieces: Vec<Piece>,
    badge: Option<Pixmap>,
    /// Highlighted periods (at, until)
    hi: Vec<(f32, Option<f32>)>,
}

impl NodeR {
    fn hi(&self, t: f32) -> f32 {
        self.hi
            .iter()
            .map(|&(a, u)| presence(t, a, 0.4, u, EXIT_FADE))
            .fold(0.0, f32::max)
    }
}

struct EdgeR {
    pts: [(f32, f32); 2],
    at: f32,
    dur: f32,
    dashed: bool,
    band_width: Option<f32>,
    stagger_label: bool,
    label: Option<Layout>,
}

struct Ready {
    te: Arc<TextEngine>,
    nodes: Vec<NodeR>,
    edges: Vec<EdgeR>,
    r: f32,
    label_at: LabelAt,
    heading: Option<(Layout, f32, f32)>,
    bg: [u8; 4],
    ink: [u8; 4],
    accent: [u8; 4],
    fill: [u8; 4],
}

pub struct FlowScene {
    scene: Scene,
    ready: Option<Ready>,
    backdrop: Option<vengine_backdrop::Backdrop>,
}

impl FlowScene {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(FlowScene {
            scene: s.clone(),
            ready: None,
            backdrop: None,
        })
    }

    fn who(&self) -> String {
        format!("flow scene [{}]", self.scene.lines.join(", "))
    }

    /// Centers of the prepared node circles (screen px). Empty before preparation.
    pub fn node_centers(&self) -> Vec<(String, (f32, f32))> {
        self.ready
            .as_ref()
            .map(|r| r.nodes.iter().map(|n| (n.id.clone(), n.c)).collect())
            .unwrap_or_default()
    }

    /// Radius of the node circles (px). 0 before preparation.
    pub fn node_radius(&self) -> f32 {
        self.ready.as_ref().map_or(0.0, |r| r.r)
    }
}

/// Image cropped to a circle (diameter d)
fn round_badge(path: &std::path::Path, d: u32) -> std::result::Result<Pixmap, String> {
    let img = vengine_image::load_fitted(path, d, d, vengine_image::Fit::Cover)?;
    let mut out = Pixmap::new(d, d).ok_or("badge size is 0")?;
    let half = d as f32 / 2.0;
    let Some(circle) = PathBuilder::from_circle(half, half, half) else {
        return Err("cannot make the badge circle".into());
    };
    let ox = (d as f32 - img.width() as f32) / 2.0;
    let oy = (d as f32 - img.height() as f32) / 2.0;
    let pat = Pattern::new(
        img.as_ref(),
        SpreadMode::Pad,
        FilterQuality::Bilinear,
        1.0,
        Transform::from_translate(ox, oy),
    );
    let paint = Paint {
        shader: pat,
        anti_alias: true,
        ..Paint::default()
    };
    out.fill_path(
        &circle,
        &paint,
        FillRule::Winding,
        Transform::identity(),
        None,
    );
    Ok(out)
}

impl SceneRenderer for FlowScene {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let who = self.who();
        let body = check(&self.scene.body)
            .map_err(|e| Error::Scene(format!("{who}: {}", e.join("; "))))?;
        let tl = ctx.timeline;
        let span = tl.scene_span(&self.scene);
        let theme = ctx.theme;
        let c = &theme.color;
        let te = Arc::new(
            TextEngine::new(&[
                theme.font.medium.clone(),
                theme.font.bold.clone(),
                theme.font.extrabold.clone(),
            ])
            .map_err(|e| Error::Scene(e.to_string()))?,
        );
        let tall = ctx.size.0 < ctx.size.1;
        let run = |s: &str, col: [u8; 4]| {
            vec![Run {
                text: s.to_string(),
                color: col,
            }]
        };

        let st = Stage::new(ctx.size);
        let (hx, hy) = if tall {
            (ctx.size.0 as f32 * 60.0 / 1080.0, Stage::top(ctx.size))
        } else {
            (
                ctx.size.0 as f32 * 120.0 / 1920.0,
                ctx.size.1 as f32 * 56.0 / 1080.0,
            )
        };
        let heading = body
            .heading
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                let maxw = ctx.size.0 as f32 - 2.0 * hx;
                (
                    te.layout(&run(s, c.ink), HEADING_PX, Weight::ExtraBold, maxw),
                    hx,
                    hy,
                )
            });
        let top = match &heading {
            Some((l, _, y)) => y + l.height + 40.0,
            None => Stage::top(ctx.size),
        };

        let label_layout = |i: usize, w: f32, col: [u8; 4]| -> Option<Layout> {
            let s = body.nodes[i].label.trim();
            (!s.is_empty()).then(|| te.layout(&run(s, col), LABEL_PX, Weight::Bold, w))
        };
        let lh = |i: usize, w: f32| {
            label_layout(i, w, c.ink).map_or(0.0, |l| l.height.max(label_lines_h(l.lines)))
        };
        let pl = plan(&body, &st, tall, top, &lh);

        let r = |x: &TimeRef| tl.resolve(x);
        let mut nodes = Vec::new();
        for (i, n) in body.nodes.iter().enumerate() {
            let at = n.at.as_ref().map_or(span.0 + 0.3 + 0.35 * i as f32, r);
            let label =
                label_layout(i, pl.label_w, c.ink).zip(label_layout(i, pl.label_w, c.accent));
            let badge = match &n.image {
                Some(f) => {
                    let path = ctx.episode_dir.join(f);
                    let d = (pl.r * 2.0 * 0.92).round().max(8.0) as u32;
                    Some(
                        round_badge(&path, d)
                            .map_err(|e| Error::Scene(format!("{who}: nodes[{i}].image: {e}")))?,
                    )
                }
                None => None,
            };
            let hi = body
                .highlight
                .iter()
                .filter(|h| h.id() == n.id)
                .map(|h| match h {
                    HiJson::Id(_) => (at, None),
                    HiJson::Obj(o) => (o.at.as_ref().map_or(at, r), o.until.as_ref().map(r)),
                })
                .collect();
            nodes.push(NodeR {
                id: n.id.clone(),
                c: pl.centers[i],
                at,
                label,
                pieces: n.icon.as_deref().map(icon_pieces).unwrap_or_default(),
                badge,
                hi,
            });
        }

        let mut edges = Vec::new();
        let max_value = body
            .edges
            .iter()
            .filter_map(|e| e.value)
            .fold(0.0f64, f64::max);
        let relative_width = |e: &EdgeJson| e.value.map_or(0.0, |v| (v / max_value) as f32);
        let mut outgoing = vec![0.0f32; nodes.len()];
        let mut incoming = vec![0.0f32; nodes.len()];
        let index = |id: &str| {
            nodes
                .iter()
                .position(|n| n.id == id)
                .ok_or_else(|| Error::Scene(format!("{who}: edges: node {id} not found")))
        };
        // Index of the start and end node of each connection
        let ends = body
            .edges
            .iter()
            .map(|e| Ok((index(&e.from)?, index(&e.to)?)))
            .collect::<Result<Vec<_>>>()?;
        for (e, &(a, z)) in body.edges.iter().zip(&ends) {
            outgoing[a] += relative_width(e);
            incoming[z] += relative_width(e);
        }
        let max_total = outgoing
            .iter()
            .chain(&incoming)
            .copied()
            .fold(1.0f32, f32::max);
        let band_scale = pl.r * 1.35 / max_total;
        outgoing
            .iter_mut()
            .chain(&mut incoming)
            .for_each(|total| *total *= -band_scale / 2.0);
        let axis = |node: usize| {
            let (x, y) = nodes[node].c;
            if tall { x } else { y }
        };
        let mut ordered: Vec<_> = body.edges.iter().enumerate().collect();
        ordered.sort_by(|(a, _), (b, _)| axis(ends[*a].1).total_cmp(&axis(ends[*b].1)));
        let mut source_ports = vec![0.0; body.edges.len()];
        for &(i, e) in &ordered {
            let width = relative_width(e) * band_scale;
            let port = &mut outgoing[ends[i].0];
            source_ports[i] = *port + width / 2.0;
            *port += width;
        }
        ordered.sort_by(|(a, _), (b, _)| axis(ends[*a].0).total_cmp(&axis(ends[*b].0)));
        let mut target_ports = vec![0.0; body.edges.len()];
        for (i, e) in ordered {
            let width = relative_width(e) * band_scale;
            let port = &mut incoming[ends[i].1];
            target_ports[i] = *port + width / 2.0;
            *port += width;
        }
        for (i, e) in body.edges.iter().enumerate() {
            let (a, z) = ends[i];
            let (pa, pz) = (nodes[a].c, nodes[z].c);
            let (dx, dy) = (pz.0 - pa.0, pz.1 - pa.1);
            let len = (dx * dx + dy * dy).sqrt().max(1e-3);
            let cut = (pl.r + 10.0).min(len * 0.4);
            let (ux, uy) = (dx / len, dy / len);
            let at = e.at.as_ref().map_or(nodes[a].at.max(nodes[z].at) + 0.4, r);
            let label = e
                .label
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .map(|s| te.layout(&run(s, c.ink), EDGE_PX, Weight::Bold, 360.0));
            let pts = if e.value.is_some() {
                let sign = if tall { dy } else { dx }.signum();
                let band_cut = pl.r * 0.72;
                if tall {
                    [
                        (pa.0 + source_ports[i], pa.1 + sign * band_cut),
                        (pz.0 + target_ports[i], pz.1 - sign * band_cut),
                    ]
                } else {
                    [
                        (pa.0 + sign * band_cut, pa.1 + source_ports[i]),
                        (pz.0 - sign * band_cut, pz.1 + target_ports[i]),
                    ]
                }
            } else {
                let offset = if body.bidirectional { pl.r * 0.70 } else { 0.0 };
                [
                    (pa.0 + ux * cut - uy * offset, pa.1 + uy * cut + ux * offset),
                    (pz.0 - ux * cut - uy * offset, pz.1 - uy * cut + ux * offset),
                ]
            };
            edges.push(EdgeR {
                pts,
                band_width: e.value.map(|_| relative_width(e) * band_scale),
                stagger_label: tall && body.bidirectional,
                at,
                dur: e.dur,
                dashed: e.style.as_deref() == Some("dashed"),
                label,
            });
        }

        self.backdrop = vengine_backdrop::prepare(&self.scene, &self.scene.body, ctx)?;
        self.ready = Some(Ready {
            te,
            nodes,
            edges,
            r: pl.r,
            label_at: pl.label_at,
            heading,
            bg: c.bg,
            ink: c.ink,
            accent: c.accent,
            fill: mix(c.bg, c.muted, 0.22),
        });
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let Some(rd) = &self.ready else { return };
        let bg = rd.bg;
        pm.fill(tiny_skia::Color::from_rgba8(bg[0], bg[1], bg[2], 255));
        if let Some(b) = &self.backdrop {
            b.draw(pm, ctx);
        }
        let t = ctx.t;
        let id = Transform::identity();
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);

        if let Some((l, x, y)) = &rd.heading {
            log.push(rd.te.draw(pm, l, *x, *y, Align::Left, 1.0, 0.0));
        }

        let mut edge_labels: Vec<(&Layout, (f32, f32), f32)> = Vec::new();
        for e in &rd.edges {
            let u = ease(prog(t, e.at, e.at + e.dur));
            if u <= 0.0 {
                continue;
            }
            let (a, b) = (e.pts[0], e.pts[1]);
            let tip = (a.0 + (b.0 - a.0) * u, a.1 + (b.1 - a.1) * u);
            let (dx, dy) = (b.0 - a.0, b.1 - a.1);
            let len = (dx * dx + dy * dy).sqrt().max(1e-3);
            let (ux, uy) = (dx / len, dy / len);
            if let Some(width) = e.band_width {
                let mid = draw_band(pm, a, b, u, width, w < h, rd.accent);
                if let Some(l) = &e.label {
                    let la = prog(t, e.at + e.dur * 0.6, e.at + e.dur + 0.25);
                    if la > 0.0 {
                        edge_labels.push((l, mid, la));
                    }
                }
                continue;
            }
            let head = 22.0f32.min(len * u);
            let body_end = (tip.0 - ux * head * 0.8, tip.1 - uy * head * 0.8);
            let col = with_alpha(rd.ink, 0.85);
            if let Some(path) = {
                let mut pb = PathBuilder::new();
                pb.move_to(a.0, a.1);
                pb.line_to(body_end.0, body_end.1);
                pb.finish()
            } {
                let mut st = Stroke {
                    width: 5.0,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Stroke::default()
                };
                if e.dashed {
                    st.dash = StrokeDash::new(vec![16.0, 12.0], 0.0);
                }
                pm.stroke_path(&path, &solid_paint(col), &st, id, None);
            }
            if head > 4.0 {
                let (bx, by) = (tip.0 - ux * head, tip.1 - uy * head);
                let hw = head * 0.55;
                let mut pb = PathBuilder::new();
                pb.move_to(tip.0, tip.1);
                pb.line_to(bx - uy * hw, by + ux * hw);
                pb.line_to(bx + uy * hw, by - ux * hw);
                pb.close();
                if let Some(p) = pb.finish() {
                    pm.fill_path(&p, &solid_paint(col), FillRule::Winding, id, None);
                }
            }
            if let Some(l) = &e.label {
                let la = prog(t, e.at + e.dur * 0.6, e.at + e.dur + 0.25);
                if la > 0.0 {
                    let ph = l.height + 12.0;
                    let fractions = if e.stagger_label {
                        [0.24f32, 0.32, 0.40, 0.16, 0.50]
                    } else {
                        [0.5, 0.38, 0.62, 0.28, 0.72]
                    };
                    let mid = fractions
                        .iter()
                        .map(|&f| (a.0 + dx * f, a.1 + dy * f))
                        .find(|&(_, y)| !in_caption_band(y - ph / 2.0, ph, (w, h)))
                        .unwrap_or((a.0 + dx * 0.5, a.1 + dy * 0.5));
                    edge_labels.push((l, mid, la));
                }
            }
        }

        let r = rd.r;
        for n in &rd.nodes {
            if t < n.at {
                continue;
            }
            let a = prog(t, n.at, n.at + 0.2);
            let s = ease_out_back(prog(t, n.at, n.at + 0.45));
            let hi = n.hi(t);
            let (cx, cy) = n.c;
            let rr = (r * s).max(0.5);
            if let Some(c) = PathBuilder::from_circle(cx, cy + 5.0, rr + 4.0) {
                pm.fill_path(
                    &c,
                    &solid_paint([0, 0, 0, (90.0 * a) as u8]),
                    FillRule::Winding,
                    id,
                    None,
                );
            }
            if hi > 0.0 {
                for (sw, al) in [(26.0, 0.10), (14.0, 0.22)] {
                    if let Some(c) = PathBuilder::from_circle(cx, cy, rr + 3.0) {
                        pm.stroke_path(
                            &c,
                            &solid_paint(with_alpha(rd.accent, al * hi * a)),
                            &Stroke {
                                width: sw,
                                ..Stroke::default()
                            },
                            id,
                            None,
                        );
                    }
                }
            }
            if let Some(c) = PathBuilder::from_circle(cx, cy, rr) {
                pm.fill_path(
                    &c,
                    &solid_paint(with_alpha(rd.fill, a)),
                    FillRule::Winding,
                    id,
                    None,
                );
            }
            if let Some(b) = &n.badge {
                let k = rr * 2.0 * 0.92 / b.width() as f32;
                let tr = Transform::from_row(
                    k,
                    0.0,
                    0.0,
                    k,
                    cx - b.width() as f32 * k / 2.0,
                    cy - b.height() as f32 * k / 2.0,
                );
                pm.draw_pixmap(
                    0,
                    0,
                    b.as_ref(),
                    &PixmapPaint {
                        opacity: a,
                        quality: FilterQuality::Bilinear,
                        ..PixmapPaint::default()
                    },
                    tr,
                    None,
                );
            } else if !n.pieces.is_empty() {
                let k = rr * 0.56;
                let tr = Transform::from_row(k, 0.0, 0.0, k, cx, cy);
                let ink = with_alpha(rd.ink, a);
                for p in &n.pieces {
                    match p {
                        Piece::Fill(path) => {
                            pm.fill_path(path, &solid_paint(ink), FillRule::Winding, tr, None)
                        }
                        Piece::Cut(path) => pm.fill_path(
                            path,
                            &solid_paint(with_alpha(rd.fill, a)),
                            FillRule::Winding,
                            tr,
                            None,
                        ),
                        Piece::Line(path, sw) => {
                            let st = Stroke {
                                width: *sw,
                                line_cap: LineCap::Round,
                                line_join: LineJoin::Round,
                                ..Stroke::default()
                            };
                            pm.stroke_path(path, &solid_paint(ink), &st, tr, None);
                        }
                    }
                }
            }
            if let Some(c) = PathBuilder::from_circle(cx, cy, rr) {
                pm.stroke_path(
                    &c,
                    &solid_paint(with_alpha(rd.ink, 0.55 * a)),
                    &Stroke {
                        width: 3.0,
                        ..Stroke::default()
                    },
                    id,
                    None,
                );
            }
            if hi > 0.0 {
                if let Some(c) = PathBuilder::from_circle(cx, cy, rr + 3.0) {
                    pm.stroke_path(
                        &c,
                        &solid_paint(with_alpha(rd.accent, hi * a)),
                        &Stroke {
                            width: 6.0,
                            ..Stroke::default()
                        },
                        id,
                        None,
                    );
                }
            }
            if let Some((ink_l, acc_l)) = &n.label {
                let la = prog(t, n.at + 0.15, n.at + 0.45);
                if la > 0.0 {
                    let (x, y, al) = match rd.label_at {
                        LabelAt::Below => (cx, cy + r + LABEL_GAP, Align::Center),
                        LabelAt::Right => (cx + r + SIDE_GAP, cy - ink_l.height / 2.0, Align::Left),
                    };
                    let tb = if hi < 1.0 {
                        Some(rd.te.draw(pm, ink_l, x, y, al, la * (1.0 - hi), 2.0))
                    } else {
                        None
                    };
                    let tb2 = if hi > 0.0 {
                        Some(rd.te.draw(pm, acc_l, x, y, al, la * hi, 2.0))
                    } else {
                        None
                    };
                    if let Some(b) = tb.or(tb2) {
                        log.push(b);
                    }
                }
            }
        }

        for (l, (x, y), a) in edge_labels {
            let (pw, ph) = (l.width + 28.0, l.height + 12.0);
            if let Some(pill) = rounded_rect(x - pw / 2.0, y - ph / 2.0, pw, ph, ph / 2.0) {
                pm.fill_path(
                    &pill,
                    &solid_paint(with_alpha(rd.bg, 0.92 * a)),
                    FillRule::Winding,
                    id,
                    None,
                );
                pm.stroke_path(
                    &pill,
                    &solid_paint(with_alpha(rd.ink, 0.5 * a)),
                    &Stroke {
                        width: 2.0,
                        ..Stroke::default()
                    },
                    id,
                    None,
                );
            }
            log.push(
                rd.te
                    .draw(pm, l, x, y - l.height / 2.0, Align::Center, a, 0.0),
            );
        }
    }
}

/// Draws a band from its front, leaving and entering parallel to the stage axis at both ends.
fn draw_band(
    pm: &mut Pixmap,
    a: (f32, f32),
    b: (f32, f32),
    u: f32,
    width: f32,
    tall: bool,
    col: [u8; 4],
) -> (f32, f32) {
    let (c, d) = if tall {
        let my = (a.1 + b.1) * 0.5;
        ((a.0, my), (b.0, my))
    } else {
        let mx = (a.0 + b.0) * 0.5;
        ((mx, a.1), (mx, b.1))
    };
    let lerp =
        |p: (f32, f32), q: (f32, f32), t: f32| (p.0 + (q.0 - p.0) * t, p.1 + (q.1 - p.1) * t);
    let prefix = |t| {
        let (ac, cd, db) = (lerp(a, c, t), lerp(c, d, t), lerp(d, b, t));
        let (left, right) = (lerp(ac, cd, t), lerp(cd, db, t));
        (ac, left, lerp(left, right, t))
    };
    let (ctrl1, ctrl2, tip) = prefix(u);
    let offset = |(x, y): (f32, f32), half: f32| {
        if tall { (x + half, y) } else { (x, y + half) }
    };
    let half = width / 2.0;
    let upper = [a, ctrl1, ctrl2, tip].map(|point| offset(point, -half));
    let lower = [a, ctrl1, ctrl2, tip].map(|point| offset(point, half));
    let mut pb = PathBuilder::new();
    pb.move_to(upper[0].0, upper[0].1);
    pb.cubic_to(
        upper[1].0, upper[1].1, upper[2].0, upper[2].1, upper[3].0, upper[3].1,
    );
    pb.line_to(lower[3].0, lower[3].1);
    pb.cubic_to(
        lower[2].0, lower[2].1, lower[1].0, lower[1].1, lower[0].0, lower[0].1,
    );
    pb.close();
    if let Some(path) = pb.finish() {
        pm.fill_path(
            &path,
            &solid_paint(with_alpha(col, 0.72)),
            FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
    prefix(0.72).2
}

/// Subtitle band: the bottom 22% at 16:9, 55–70% of the height at 9:16
fn in_caption_band(y: f32, bh: f32, (w, h): (f32, f32)) -> bool {
    let (b0, b1) = if w < h {
        (0.55 * h, 0.70 * h)
    } else {
        (0.78 * h, h)
    };
    y < b1 && y + bh > b0
}

/// Scene kind definition. The registry and `vengine schema` read it.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "flow",
    desc: "Flowchart of nodes and arrows",
    fields: &[
        vengine_core::kind::field(
            "nodes",
            "[{id, label?, icon?, image?, rights?, x?, y?, rank?, at?}]",
            true,
            "1–16 nodes",
        ),
        vengine_core::kind::field(
            "edges",
            "[{from, to, label?, style?, value?, at?, dur?}]",
            false,
            "Arrows, or bands proportional to a positive value",
        ),
        vengine_core::kind::field(
            "bidirectional",
            "boolean",
            false,
            "Places opposite arrows between two nodes in parallel",
        ),
        vengine_core::kind::field("highlight", "[{id, at?, ...}]", false, "Node highlights"),
        vengine_core::kind::field("heading", "string", false, "Heading at the top left"),
    ],
    example: r#"{"kind":"flow","lines":["n01"],"nodes":[{"id":"a","label":"가"}]}"#,
    build: kind_build,
    validate: kind_validate,
};

/// Creates the renderer for the scene definition s.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(FlowScene::from_scene(s)?))
}

/// Checks the format of the scene body and returns the invalid fields and reasons.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("flow", body)
}
