use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{Pixmap, PixmapPaint, Transform};
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer};
use vengine_image::{Fit, load_fitted};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Spec {
    file: Option<String>,
    clip: Option<String>,
    rights: String,
    #[serde(rename = "in")]
    start: Option<f64>,
    out: Option<f64>,
    blur: Option<u32>,
    dim: Option<f32>,
}

impl Spec {
    fn parse(v: &Value) -> Result<Self, String> {
        let b: Self = serde_json::from_value(v.clone()).map_err(|e| format!("backdrop: {e}"))?;
        if b.file.is_some() == b.clip.is_some()
            || b.file
                .as_ref()
                .or(b.clip.as_ref())
                .is_none_or(|s| s.trim().is_empty())
            || b.rights.trim().is_empty()
        {
            return Err("backdrop needs exactly one of file and clip, plus rights".into());
        }
        if b.blur.is_some_and(|n| n > 120) || b.dim.is_some_and(|d| !(0.0..=1.0).contains(&d)) {
            return Err("backdrop.blur must be between 0 and 120, and dim between 0 and 1".into());
        }
        if b.clip.is_some() {
            #[cfg(not(feature = "footage"))]
            return Err("a video background needs the footage feature".into());
            #[cfg(feature = "footage")]
            if b.start.unwrap_or(0.) < 0. || b.out.is_none_or(|out| out <= b.start.unwrap_or(0.)) {
                return Err("a video background needs a range with 0 ≤ in < out".into());
            }
        } else if b.start.is_some() || b.out.is_some() {
            return Err("a photo background does not use in or out".into());
        }
        Ok(b)
    }
}

/// Checks `backdrop` in the body. No error when it is absent.
pub fn validate(v: &Value) -> Vec<String> {
    let mut errors = Vec::new();
    if let Some(b) = v.get("backdrop") {
        if let Err(e) = Spec::parse(b) {
            errors.push(e);
        }
    }
    errors
}

#[derive(Default)]
pub struct Backdrop {
    photo: Option<Pixmap>,
    video: Option<Box<dyn SceneRenderer>>,
    blur: usize,
    dim: f32,
}

/// Prepares and returns `backdrop` when the body has it. Otherwise `None`.
pub fn prepare(scene: &Scene, body: &Value, ctx: &PrepareCtx) -> Result<Option<Backdrop>, Error> {
    let Some(v) = body.get("backdrop") else {
        return Ok(None);
    };
    let (w, h) = ctx.size;
    let b = Spec::parse(v).map_err(Error::Scene)?;
    let mut out = Backdrop {
        dim: b.dim.unwrap_or(0.65),
        blur: (b.blur.unwrap_or(8) as f32 * w.min(h) as f32 / 1080.).round() as usize,
        ..Backdrop::default()
    };
    if let Some(file) = b.file {
        let mut pm =
            load_fitted(&ctx.episode_dir.join(file), w, h, Fit::Cover).map_err(Error::Scene)?;
        out.finish(&mut pm, ctx.theme.color.bg);
        out.photo = Some(pm);
    }
    #[cfg(feature = "footage")]
    if let Some(clip) = b.clip {
        let mut sc = scene.clone();
        sc.kind = "footage".into();
        sc.screen = None;
        sc.body = serde_json::json!({"clip":clip,"rights":b.rights,"in":b.start.unwrap_or(0.),"out":b.out});
        let mut video = vengine_footage::FootageScene::from_scene(&sc)?;
        video.prepare(ctx)?;
        out.video = Some(Box::new(video));
    }
    #[cfg(not(feature = "footage"))]
    let _ = scene;
    Ok(Some(out))
}

impl Backdrop {
    fn finish(&self, pm: &mut Pixmap, bg: [u8; 4]) {
        vengine_core::grade::box_blur(pm, self.blur);
        if let Some(rect) =
            tiny_skia::Rect::from_xywh(0., 0., pm.width() as f32, pm.height() as f32)
        {
            let p = vengine_core::draw::solid_paint([
                bg[0],
                bg[1],
                bg[2],
                (self.dim * 255.).round() as u8,
            ]);
            pm.fill_rect(rect, &p, Transform::identity(), None);
        }
    }

    /// Draws the background onto the canvas pm for the frame information ctx.
    pub fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        if let Some(photo) = &self.photo {
            pm.draw_pixmap(
                0,
                0,
                photo.as_ref(),
                &PixmapPaint::default(),
                Transform::identity(),
                None,
            );
        } else if let Some(video) = &self.video {
            video.draw(pm, ctx);
            self.finish(pm, ctx.theme.color.bg);
        }
    }
}
