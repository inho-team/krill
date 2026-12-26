use std::sync::Arc;

use serde_json::Value;
use tiny_skia::{Color, FillRule, FilterQuality, Pixmap, PixmapPaint, Stroke, Transform};
use vengine_core::draw::{rounded_rect, solid_paint, with_alpha};
use vengine_core::effects::{EXIT_FADE, presence, prog, source_anchor};
use vengine_core::{BoxKind, DrawCtx, Error, PrepareCtx, TextBox};
use vengine_text::{Align, Run, TextEngine, Weight};

use crate::geo::Geo;
use crate::prep::{FxKind, Item, Piece, Prep, Ready, left_of, mix32, outline_for, resolve};
use crate::spec::{GLITCH_DUR, format_count, parse, spec_errors};

type Result<T> = std::result::Result<T, Error>;

/// Font size of the credit (same as the chart source and photo credit)
const CREDIT_PX: f32 = 32.0;

pub struct OverlayLayer {
    /// (place name, item value). The place name is used in error messages (`scene 3 overlays[1]`).
    items: Vec<(String, Value)>,
    credit: Option<String>,
    ready: Option<Ready>,
    camera_enabled: bool,
    /// The scene this layer belongs to (used to check whether key times pass the end of the scene). None for the top-level layer.
    scene: Option<vengine_core::Scene>,
}

impl OverlayLayer {
    /// Groups the overlay items into one layer.
    pub fn new(items: Vec<(String, Value)>) -> Self {
        OverlayLayer {
            items,
            credit: None,
            ready: None,
            camera_enabled: false,
            scene: None,
        }
    }

    /// Small credit text (same position and look as the chart `source` and photo `credit`). Removed when empty.
    pub fn with_credit(mut self, credit: Option<String>) -> Self {
        self.credit = credit.filter(|c| !c.trim().is_empty());
        self
    }

    /// Tells which scene this layer belongs to. Used to reject image movement keys after the end of the scene.
    pub fn with_scene(mut self, scene: &vengine_core::Scene) -> Self {
        self.scene = Some(scene.clone());
        self
    }

    /// Whether there is nothing to draw
    pub fn is_empty(&self) -> bool {
        self.items.is_empty() && self.credit.is_none()
    }

    /// Places the overlays using the preparation context ctx.
    pub fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let theme = ctx.theme;
        let te = Arc::new(
            TextEngine::new(&[
                theme.font.medium.clone(),
                theme.font.bold.clone(),
                theme.font.extrabold.clone(),
            ])
            .map_err(|e| Error::Scene(e.to_string()))?,
        );
        let g = Geo::new(ctx.size);
        let scene_end = self.scene.as_ref().map(|sc| ctx.timeline.scene_span(sc).1);
        let prep = Prep {
            te: &te,
            theme,
            g,
            dir: ctx.episode_dir,
            tl: ctx.timeline,
            scene_end,
        };
        let mut items = Vec::new();
        for (who, v) in &self.items {
            let ty = v.get("type").and_then(Value::as_str).unwrap_or("?");
            let fail = |e: String| Error::Scene(format!("{who}({ty}): {e}"));
            let follow_camera = v["follow_camera"] == true;
            if follow_camera && !self.camera_enabled {
                return Err(fail(
                    "follow_camera is a scene overlay used together with a photo camera".into(),
                ));
            }
            let (_, spec) = parse(v).map_err(fail)?;
            let want_tall = match v.get("aspect").and_then(Value::as_str) {
                Some("9:16") => Some(true),
                Some("16:9") => Some(false),
                _ => None,
            };
            if want_tall.is_some_and(|t| t != g.tall) {
                continue;
            }
            if let Some(e) = spec_errors(&spec).into_iter().next() {
                return Err(fail(e));
            }
            let (at_ref, until_ref, _) = spec.times();
            let (at, until) = resolve(ctx.timeline, at_ref, until_ref).map_err(fail)?;
            let (fade_in, pieces) = prep.build(&spec, at).map_err(fail)?;
            items.push(Item {
                follow_camera,
                at,
                fade_in,
                until,
                pieces,
            });
        }
        let credit = self.credit.as_deref().map(|c| {
            prep.layout(
                c,
                CREDIT_PX * g.s,
                Weight::Medium,
                theme.color.ink,
                g.w * 0.6,
            )
        });
        self.ready = Some(Ready { te, items, credit });
        Ok(())
    }

    pub(crate) fn enable_camera(&mut self) {
        self.camera_enabled = true;
    }

    /// Draws the overlays at time `ctx.t` and records the drawn text boxes in `log` as scene text.
    pub fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        self.draw_with_camera(pm, ctx, log, None);
    }

    pub(crate) fn draw_with_camera(
        &self,
        pm: &mut Pixmap,
        ctx: &DrawCtx,
        log: &mut Vec<TextBox>,
        camera: Option<Transform>,
    ) {
        let Some(r) = &self.ready else { return };
        let mut push = |mut b: TextBox| {
            b.frame = ctx.frame;
            b.kind = BoxKind::Scene;
            log.push(b);
        };
        if let Some(c) = &r.credit {
            let (x, y, right) = source_anchor(ctx.size, c.height);
            push(r.te.draw_credit(
                pm,
                c,
                x,
                y,
                if right { Align::Right } else { Align::Left },
                1.0,
            ));
        }
        let t = ctx.t;
        let mut scratch = None;
        for it in &r.items {
            let a = presence(t, it.at, it.fade_in, it.until, EXIT_FADE);
            if a <= 0.0 {
                continue;
            }
            if let Some(transform) =
                camera.filter(|transform| it.follow_camera && !transform.is_identity())
            {
                let Some(layer) = scratch
                    .get_or_insert_with(|| Pixmap::new(pm.width(), pm.height()))
                    .as_mut()
                else {
                    continue;
                };
                layer.fill(Color::TRANSPARENT);
                draw_item(r, it, layer, ctx, a, &mut |mut b| {
                    b.x = transform.tx + b.x * transform.sx;
                    b.y = transform.ty + b.y * transform.sy;
                    b.w *= transform.sx;
                    b.h *= transform.sy;
                    b.px *= transform.sx;
                    if b.x < ctx.size.0 as f32
                        && b.y < ctx.size.1 as f32
                        && b.x + b.w > 0.0
                        && b.y + b.h > 0.0
                    {
                        push(b);
                    }
                });
                pm.draw_pixmap(
                    0,
                    0,
                    layer.as_ref(),
                    &PixmapPaint {
                        quality: FilterQuality::Bilinear,
                        ..Default::default()
                    },
                    transform,
                    None,
                );
            } else {
                draw_item(r, it, pm, ctx, a, &mut push);
            }
        }
    }
}

fn draw_item(
    r: &Ready,
    it: &Item,
    pm: &mut Pixmap,
    ctx: &DrawCtx,
    a: f32,
    push: &mut dyn FnMut(TextBox),
) {
    let t = ctx.t;
    for piece in &it.pieces {
        match piece {
            Piece::Fill {
                x,
                y,
                w,
                h,
                r: rad,
                color,
            } => {
                if let Some(path) = rounded_rect(*x, *y, *w, *h, *rad) {
                    pm.fill_path(
                        &path,
                        &solid_paint(with_alpha(*color, a)),
                        FillRule::Winding,
                        Transform::identity(),
                        None,
                    );
                }
            }
            Piece::Edge {
                x,
                y,
                w,
                h,
                r: rad,
                width,
                color,
            } => {
                if let Some(path) = rounded_rect(*x, *y, *w, *h, *rad) {
                    let st = Stroke {
                        width: *width,
                        ..Stroke::default()
                    };
                    pm.stroke_path(
                        &path,
                        &solid_paint(with_alpha(*color, a)),
                        &st,
                        Transform::identity(),
                        None,
                    );
                }
            }
            Piece::Text {
                layout,
                x,
                y,
                align,
                outline,
            } => push(r.te.draw(pm, layout, *x, *y, *align, a, *outline)),
            Piece::FxText(f) => match &f.kind {
                FxKind::Type { at, cps, prefixes } => {
                    let want = ((t - at) * cps).floor().max(0.0) as usize;
                    let text = f.layout.text();
                    let mut k = 0;
                    let mut typed = 0;
                    for ch in text.chars() {
                        if typed >= want && ch != '\n' {
                            break;
                        }
                        k += 1;
                        if ch != '\n' {
                            typed += 1;
                        }
                    }
                    let l = &prefixes[k.min(prefixes.len() - 1)];
                    if l.width > 0.0 {
                        let left = left_of(f.x, f.layout.width, f.align);
                        let x = match f.align {
                            Align::Left => left,
                            Align::Center => left + l.width / 2.0,
                            Align::Right => left + l.width,
                        };
                        push(r.te.draw(pm, l, x, f.y, f.align, a, f.outline));
                    }
                }
                FxKind::Glitch { at, red, cyan } => {
                    let u = prog(t, *at, *at + GLITCH_DUR);
                    if u < 1.0 {
                        let k = 1.0 - u;
                        let fi = mix32(ctx.frame ^ 0x9E37_79B9);
                        let j = |s: u32| {
                            ((mix32(fi ^ s.wrapping_mul(0x85EB_CA77)) % 1000) as f32 / 1000.0 - 0.5)
                                * 2.0
                        };
                        let amp = f.layout.px() * 0.16 * k;
                        let flicker = if u < 0.5 && (fi >> 7) % 3 == 0 {
                            0.35
                        } else {
                            1.0
                        };
                        r.te.draw(
                            pm,
                            red,
                            f.x - amp * (1.0 + 0.5 * j(3)),
                            f.y + amp * 0.3 * j(9),
                            f.align,
                            a * 0.85 * k,
                            0.0,
                        );
                        r.te.draw(
                            pm,
                            cyan,
                            f.x + amp * (1.0 + 0.5 * j(13)),
                            f.y - amp * 0.3 * j(21),
                            f.align,
                            a * 0.85 * k,
                            0.0,
                        );
                        push(r.te.draw(
                            pm,
                            &f.layout,
                            f.x + amp * 0.4 * j(27),
                            f.y,
                            f.align,
                            a * flicker,
                            f.outline,
                        ));
                    } else {
                        push(r.te.draw(pm, &f.layout, f.x, f.y, f.align, a, f.outline));
                    }
                }
            },
            Piece::Stroke(s) => {
                s.draw(pm, t, a);
            }
            Piece::Pic { pm: pic, x, y } => {
                let paint = PixmapPaint {
                    opacity: a,
                    ..PixmapPaint::default()
                };
                pm.draw_pixmap(
                    *x as i32,
                    *y as i32,
                    pic.as_ref(),
                    &paint,
                    Transform::identity(),
                    None,
                );
            }
            Piece::Moving(m) => {
                let st = m.state(t);
                let (pw, ph) = (m.pm.width() as f32, m.pm.height() as f32);
                let (sx, sy) = (
                    st.w / m.start.w / m.prep_scale,
                    st.h / m.start.h / m.prep_scale,
                );
                let tf = Transform::from_translate(-pw / 2.0, -ph / 2.0)
                    .post_scale(sx, sy)
                    .post_rotate(st.rotate)
                    .post_translate(st.cx, st.cy);
                let paint = PixmapPaint {
                    opacity: a * st.opacity.clamp(0.0, 1.0),
                    quality: FilterQuality::Bicubic,
                    ..PixmapPaint::default()
                };
                pm.draw_pixmap(0, 0, m.pm.as_ref(), &paint, tf, None);
            }
            Piece::Receipt(p) => p.draw(&r.te, pm, t, a, push),
            Piece::Search(p) => p.draw(&r.te, pm, t, a, push),
            Piece::Count(c) => {
                let u = prog(t, c.at, c.at + c.dur);
                let e = 1.0 - (1.0 - u as f64).powi(3);
                let v = if u >= 1.0 {
                    c.to
                } else {
                    c.from + (c.to - c.from) * e
                };
                let text = format_count(v, c.decimals, &c.prefix, &c.unit);
                let l = r.te.layout(
                    &[Run {
                        text,
                        color: c.color,
                    }],
                    c.px,
                    Weight::ExtraBold,
                    1.0e6,
                );
                if let Some(bg) = c.panel {
                    let pad = c.px * 0.3;
                    if let Some(path) = rounded_rect(
                        left_of(c.x, l.width, c.align) - pad,
                        c.y - pad,
                        l.width + 2.0 * pad,
                        l.height + 2.0 * pad,
                        c.px * 0.15,
                    ) {
                        pm.fill_path(
                            &path,
                            &solid_paint(with_alpha(bg, a)),
                            FillRule::Winding,
                            Transform::identity(),
                            None,
                        );
                    }
                }
                let outline = if c.panel.is_some() {
                    0.0
                } else {
                    outline_for(c.px)
                };
                if c.roll && u < 1.0 {
                    push(draw_roll(r, c, &l, pm, e, (a, outline), ctx.frame));
                } else {
                    push(r.te.draw(pm, &l, c.x, c.y, c.align, a, outline));
                }
            }
        }
    }
}

/// One frame of rolling numbers: following the cells of the final text (`l`), only the digit cells roll vertically and the rest stay fixed.
/// All cells read one value made from the same progress (`e`), so cells further right turn more.
fn draw_roll(
    r: &Ready,
    c: &crate::prep::Counter,
    l: &vengine_text::Layout,
    pm: &mut Pixmap,
    e: f64,
    (a, outline): (f32, f32),
    frame: u32,
) -> TextBox {
    let fin: Vec<char> = l.text().chars().collect();
    let left = left_of(c.x, l.width, c.align);
    let scale = 10f64.powi(c.decimals as i32);
    let cur = ((c.from + (c.to - c.from) * e) * scale).abs();
    let (num_from, num_to) = (
        c.prefix.chars().count(),
        fin.len().saturating_sub(c.unit.chars().count()),
    );
    let rolls = |i: usize| (num_from..num_to).contains(&i) && fin[i].is_ascii_digit();
    let digits_right = |i: usize| (i + 1..num_to).filter(|&j| rolls(j)).count() as i32;
    let width_of = |n: usize| {
        let s: String = fin[..n].iter().collect();
        if s.is_empty() {
            0.0
        } else {
            r.te.layout(
                &[Run {
                    text: s,
                    color: c.color,
                }],
                c.px,
                Weight::ExtraBold,
                1.0e6,
            )
            .width
        }
    };
    let one = |ch: char| {
        r.te.layout(
            &[Run {
                text: ch.to_string(),
                color: c.color,
            }],
            c.px,
            Weight::ExtraBold,
            1.0e6,
        )
    };
    let pad = (outline * 2.0).ceil().max(2.0);
    for (i, &ch) in fin.iter().enumerate() {
        let (x0, x1) = (left + width_of(i), left + width_of(i + 1));
        if !rolls(i) {
            r.te.draw(pm, &one(ch), x0, c.y, Align::Left, a, outline);
            continue;
        }
        let k = digits_right(i);
        let v = cur / 10f64.powi(k);
        let (d, f) = ((v.floor() as u64 % 10) as u32, v.fract() as f32);
        let (cw, h) = (x1 - x0, l.height);
        let Some(mut cell) = Pixmap::new((cw + 2.0 * pad).ceil() as u32, h.ceil().max(1.0) as u32)
        else {
            continue;
        };
        for (digit, dy) in [(d, -f * h), ((d + 1) % 10, (1.0 - f) * h)] {
            let g = one(char::from_digit(digit, 10).unwrap_or('0'));
            r.te.draw(&mut cell, &g, pad + cw / 2.0, dy, Align::Center, a, outline);
        }
        pm.draw_pixmap(
            (x0 - pad).round() as i32,
            c.y.round() as i32,
            cell.as_ref(),
            &PixmapPaint::default(),
            Transform::identity(),
            None,
        );
    }
    TextBox {
        frame,
        x: left,
        y: c.y,
        w: l.width,
        h: l.height,
        px: c.px,
        lines: 1,
        kind: BoxKind::default(),
    }
}
