//! Signature card

use super::*;

/// Wrapper that adds the 1.6-second signature (a moving dot → the logo settles) before the first scene.
/// The timeline (`Timeline::signature_span`) keeps 0–1.6 seconds free for the signature, so it does not overlap narration or subtitles.
pub struct Signed {
    inner: Box<dyn SceneRenderer>,
    logo: Option<Pixmap>,
    pub(super) name: Option<(Arc<TextEngine>, Layout)>,
    tag: Option<(Arc<TextEngine>, Layout)>,
}

impl Signed {
    /// Makes a renderer that adds the channel signature to the renderer inner.
    pub fn new(inner: Box<dyn SceneRenderer>) -> Self {
        Signed {
            inner,
            logo: None,
            name: None,
            tag: None,
        }
    }

    /// `style = "rise"`: over 0–0.75 seconds an accent-colored zigzag line rises from the bottom left to the top right (with an arrowhead at the end),
    /// and over 0.55–1.05 seconds the logo rises while the line fades. From 1.0 seconds the tagline appears and settles at 1.6 seconds.
    fn draw_rise(&self, pm: &mut Pixmap, ctx: &DrawCtx, u: f32, log: &mut Vec<TextBox>) {
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let s = w.min(h) / 1080.0;
        let pts: [(f32, f32); 7] = [
            (0.0, 1.0),
            (0.22, 0.72),
            (0.34, 0.84),
            (0.52, 0.5),
            (0.64, 0.62),
            (0.82, 0.22),
            (1.0, 0.0),
        ];
        let (bw, bh) = (w.min(h * 1.4) * 0.62, h.min(w) * 0.42);
        let (ox, oy) = ((w - bw) / 2.0, (h - bh) / 2.0);
        let map = |p: (f32, f32)| (ox + p.0 * bw, oy + p.1 * bh);
        let draw_p = ease((u / 0.75).clamp(0.0, 1.0));
        let line_a = 1.0 - ((u - 0.7) / 0.45).clamp(0.0, 1.0) * 0.92;
        let seg: Vec<f32> = pts
            .windows(2)
            .map(|q| {
                let (a, b) = (map(q[0]), map(q[1]));
                ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt()
            })
            .collect();
        let total: f32 = seg.iter().sum();
        let mut left = total * draw_p;
        let mut pb = PathBuilder::new();
        let p0 = map(pts[0]);
        pb.move_to(p0.0, p0.1);
        let mut tip = p0;
        let mut dir = (1.0f32, 0.0f32);
        for (i, l) in seg.iter().enumerate() {
            if left <= 0.0 {
                break;
            }
            let (a, b) = (map(pts[i]), map(pts[i + 1]));
            let k = (left / l).min(1.0);
            tip = (a.0 + (b.0 - a.0) * k, a.1 + (b.1 - a.1) * k);
            dir = ((b.0 - a.0) / l, (b.1 - a.1) / l);
            pb.line_to(tip.0, tip.1);
            left -= l;
        }
        let ac = ctx.theme.color.accent;
        let mut paint = Paint {
            anti_alias: true,
            ..Paint::default()
        };
        paint.set_color(Color::from_rgba8(
            ac[0],
            ac[1],
            ac[2],
            (255.0 * line_a) as u8,
        ));
        if draw_p > 0.0 {
            if let Some(path) = pb.finish() {
                let stroke = tiny_skia::Stroke {
                    width: 14.0 * s,
                    line_cap: tiny_skia::LineCap::Round,
                    line_join: tiny_skia::LineJoin::Round,
                    ..Default::default()
                };
                pm.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
            }
            let (al, aw) = (46.0 * s, 26.0 * s);
            let (nx, ny) = (-dir.1, dir.0);
            let mut ab = PathBuilder::new();
            ab.move_to(tip.0 + dir.0 * al * 0.6, tip.1 + dir.1 * al * 0.6);
            ab.line_to(
                tip.0 - dir.0 * al * 0.4 + nx * aw,
                tip.1 - dir.1 * al * 0.4 + ny * aw,
            );
            ab.line_to(
                tip.0 - dir.0 * al * 0.4 - nx * aw,
                tip.1 - dir.1 * al * 0.4 - ny * aw,
            );
            ab.close();
            if let Some(path) = ab.finish() {
                pm.fill_path(
                    &path,
                    &paint,
                    tiny_skia::FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        }
        let fade = ((u - 0.55) / 0.5).clamp(0.0, 1.0);
        let settle = ease(((u - 0.55) / 1.0).clamp(0.0, 1.0));
        let scale_dy = 16.0 * s * (1.0 - settle);
        let tag_h = self
            .tag
            .as_ref()
            .map(|(_, l)| l.height + 28.0 * s)
            .unwrap_or(0.0);
        if fade > 0.0 {
            if let Some(logo) = &self.logo {
                let paint = PixmapPaint {
                    opacity: fade,
                    ..PixmapPaint::default()
                };
                let x = ((w - logo.width() as f32) / 2.0).round() as i32;
                let y = ((h - logo.height() as f32 - tag_h) / 2.0 + scale_dy).round() as i32;
                pm.draw_pixmap(x, y, logo.as_ref(), &paint, Transform::identity(), None);
                if let Some((te, l)) = &self.tag {
                    let ta = ((u - 1.0) / 0.4).clamp(0.0, 1.0);
                    if ta > 0.0 {
                        let ty = y as f32 + logo.height() as f32 + 28.0 * s;
                        log.push(te.draw(pm, l, w / 2.0, ty, Align::Center, ta, 0.0));
                    }
                }
            } else if let Some((te, l)) = &self.name {
                log.push(te.draw(
                    pm,
                    l,
                    w / 2.0,
                    (h - l.height) / 2.0 + scale_dy,
                    Align::Center,
                    fade,
                    0.0,
                ));
            }
        }
    }
}

impl Signed {
    /// `style = "paper"`: pages on both sides (slightly darker paper with an inner shadow) cover the signature background (paper color) and open outward over 0–0.6 seconds. Over 0.2–0.8 seconds the logo appears, settling from 1.06 times to its normal size, and from 1.0 seconds the tagline appears and settles at 1.6 seconds.
    fn draw_paper(&self, pm: &mut Pixmap, ctx: &DrawCtx, u: f32, log: &mut Vec<TextBox>) {
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let s = w.min(h) / 1080.0;
        let bg = ctx.theme.signature.bg.unwrap_or(ctx.theme.color.bg);
        let fade = ease(((u - 0.2) / 0.6).clamp(0.0, 1.0));
        let zoom = 1.0 + 0.06 * (1.0 - ease(((u - 0.2) / 1.0).clamp(0.0, 1.0)));
        let tag_h = self
            .tag
            .as_ref()
            .map(|(_, l)| l.height + 24.0 * s)
            .unwrap_or(0.0);
        if fade > 0.0 {
            if let Some(logo) = &self.logo {
                let paint = PixmapPaint {
                    opacity: fade,
                    quality: tiny_skia::FilterQuality::Bicubic,
                    ..PixmapPaint::default()
                };
                let (lw, lh) = (logo.width() as f32, logo.height() as f32);
                let (cx, cy) = (w / 2.0, (h - tag_h) / 2.0);
                let tf = Transform::from_row(
                    zoom,
                    0.0,
                    0.0,
                    zoom,
                    cx - lw * zoom / 2.0,
                    cy - lh * zoom / 2.0,
                );
                pm.draw_pixmap(0, 0, logo.as_ref(), &paint, tf, None);
                if let Some((te, l)) = &self.tag {
                    let ta = ((u - 1.0) / 0.4).clamp(0.0, 1.0);
                    if ta > 0.0 {
                        let ty = cy + lh / 2.0 + 24.0 * s - l.height * 0.15;
                        log.push(te.draw(pm, l, w / 2.0, ty, Align::Center, ta, 0.0));
                    }
                }
            } else if let Some((te, l)) = &self.name {
                log.push(te.draw(
                    pm,
                    l,
                    w / 2.0,
                    (h - l.height) / 2.0,
                    Align::Center,
                    fade,
                    0.0,
                ));
            }
        }
        let open = ease((u / 0.6).clamp(0.0, 1.0));
        if open < 1.0 {
            let half = w / 2.0 * (1.0 - open);
            let a = 1.0 - open * 0.35;
            let page = [
                (bg[0] as f32 * 0.9) as u8,
                (bg[1] as f32 * 0.88) as u8,
                (bg[2] as f32 * 0.84) as u8,
            ];
            for (x0, inner) in [(0.0, half), (w - half, w - half)] {
                if half < 1.0 {
                    break;
                }
                if let Some(r) = tiny_skia::Rect::from_xywh(x0, 0.0, half, h) {
                    let mut p = Paint::default();
                    p.set_color(Color::from_rgba8(
                        page[0],
                        page[1],
                        page[2],
                        (255.0 * a) as u8,
                    ));
                    pm.fill_rect(r, &p, Transform::identity(), None);
                }
                let sw = (28.0 * s).min(half);
                let sx = if x0 == 0.0 { inner - sw } else { inner };
                if let Some(r) = tiny_skia::Rect::from_xywh(sx, 0.0, sw, h) {
                    let mut p = Paint::default();
                    p.set_color(Color::from_rgba8(0, 0, 0, (60.0 * a) as u8));
                    pm.fill_rect(r, &p, Transform::identity(), None);
                }
            }
        }
    }
}

fn load_logo(path: &Path, size: (u32, u32), big: bool) -> Result<Pixmap> {
    let img =
        image::open(path).map_err(|e| Error::Scene(format!("logo {}: {e}", path.display())))?;
    let (fw, fh) = if big { (0.6, 0.62) } else { (0.5, 0.3) };
    let (mw, mh) = ((size.0 as f32 * fw) as u32, (size.1 as f32 * fh) as u32);
    let img = img
        .resize(mw, mh, image::imageops::FilterType::Lanczos3)
        .to_rgba8();
    let (w, h) = img.dimensions();
    let mut data = img.into_raw();
    for p in data.chunks_mut(4) {
        let a = p[3] as u32;
        for c in &mut p[..3] {
            *c = ((*c as u32 * a + 127) / 255) as u8;
        }
    }
    Pixmap::from_vec(
        data,
        IntSize::from_wh(w, h).ok_or_else(|| Error::Scene("logo size is 0".into()))?,
    )
    .ok_or_else(|| Error::Scene("failed to convert the logo pixels".into()))
}

impl SceneRenderer for Signed {
    fn failure(&self) -> Option<String> {
        self.inner.failure()
    }

    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        self.inner.prepare(ctx)?;
        match ctx.theme.signature.logo.as_deref() {
            Some(p) if !p.is_file() => {
                return Err(Error::Scene(format!(
                    "theme.signature.logo: logo file not found: {}",
                    p.display()
                )));
            }
            Some(p) => {
                let paper = ctx.theme.signature.style.as_deref() == Some("paper");
                self.logo = Some(load_logo(p, ctx.size, paper)?);
                if let Some(tag) = ctx.theme.signature.tagline.as_deref() {
                    let te = engine_for(ctx.theme)?;
                    let ink = ctx.theme.signature.ink.unwrap_or(if paper {
                        ctx.theme.color.bg
                    } else {
                        ctx.theme.color.ink
                    });
                    let l = te.layout(
                        &run(tag, ink),
                        44.0,
                        Weight::Bold,
                        ctx.size.0 as f32 - 2.0 * margin(ctx.size),
                    );
                    self.tag = Some((te, l));
                }
            }
            None => {
                let te = engine_for(ctx.theme)?;
                let l = te.layout(
                    &run(&ctx.theme.name, ctx.theme.color.ink),
                    96.0,
                    Weight::ExtraBold,
                    ctx.size.0 as f32 - 2.0 * margin(ctx.size),
                );
                self.name = Some((te, l));
            }
        }
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let Some((sig0, sig1)) = ctx.timeline.signature_span() else {
            return self.inner.draw_logged(pm, ctx, log);
        };
        if ctx.t >= sig1 {
            return self.inner.draw_logged(pm, ctx, log);
        }
        let u = ctx.t - sig0;
        pm.fill(color(ctx.theme.signature.bg.unwrap_or(ctx.theme.color.bg)));
        if ctx.theme.signature.style.as_deref() == Some("paper") {
            return self.draw_paper(pm, ctx, u, log);
        }
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        if ctx.theme.signature.style.as_deref() == Some("rise") {
            return self.draw_rise(pm, ctx, u, log);
        }
        let p = ease((u / 0.6).clamp(0.0, 1.0));
        let dot_a = 1.0 - ((u - 0.6) / 0.4).clamp(0.0, 1.0);
        if dot_a > 0.0 {
            let x = w * 0.15 + (w * 0.5 - w * 0.15) * p;
            let mut pb = PathBuilder::new();
            pb.push_circle(x, h / 2.0, 14.0);
            if let Some(path) = pb.finish() {
                let mut paint = Paint::default();
                let a = ctx.theme.color.accent;
                paint.set_color(Color::from_rgba8(a[0], a[1], a[2], (255.0 * dot_a) as u8));
                paint.anti_alias = true;
                pm.fill_path(
                    &path,
                    &paint,
                    tiny_skia::FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        }
        let fade = ((u - 0.6) / 0.6).clamp(0.0, 1.0);
        let settle = ease(((u - 0.6) / 1.0).clamp(0.0, 1.0));
        let dy = 12.0 * (1.0 - settle);
        if fade > 0.0 {
            if let Some(logo) = &self.logo {
                let paint = PixmapPaint {
                    opacity: fade,
                    ..PixmapPaint::default()
                };
                let x = ((w - logo.width() as f32) / 2.0).round() as i32;
                let y = ((h - logo.height() as f32) / 2.0 + dy).round() as i32;
                pm.draw_pixmap(x, y, logo.as_ref(), &paint, Transform::identity(), None);
            } else if let Some((te, l)) = &self.name {
                log.push(te.draw(
                    pm,
                    l,
                    w / 2.0,
                    (h - l.height) / 2.0 + dy,
                    Align::Center,
                    fade,
                    0.0,
                ));
            }
        }
    }
}
