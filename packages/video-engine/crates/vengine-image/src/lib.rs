mod spotlight;

use std::path::Path;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{Color, FilterQuality, IntSize, Paint, Pixmap, PixmapPaint, Rect, Transform};
use vengine_core::camera::{Camera, View, place};
use vengine_core::effects::{prog, source_anchor};
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, ValidationError};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

/// Font size of the credit. The position matches the chart's `source` (`vengine_core::effects::source_anchor`: top right for 16:9, bottom left for 9:16).
const CREDIT_PX: f32 = 32.0;
/// Font size and position of the heading: 120px from the left, 96px from the top
const HEADING_PX: f32 = 72.0;
const HEADING_X: f32 = 120.0;
const HEADING_Y: f32 = 96.0;
/// Dark band behind the heading: opacity at the top. Fades to 0 BAND_TAIL px below the heading.
const BAND_ALPHA: f32 = 0.62;
const BAND_TAIL: f32 = 110.0;
/// Allowed zoom range
const ZOOM_MAX: f32 = 3.0;

/// How an image is fitted to its box
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fit {
    /// Enlarges to cover the box and crops the overflow around the center. The result is exactly the box size.
    Cover,
    /// Shrinks to fit entirely inside the box. The result keeps its aspect ratio and is no larger than the box.
    Contain,
}

/// Reads a PNG or JPEG and makes a premultiplied Pixmap fitted to a `(w, h)` box (Lanczos3).
pub fn load_fitted(path: &Path, w: u32, h: u32, fit: Fit) -> std::result::Result<Pixmap, String> {
    let (w, h) = (w.max(1), h.max(1));
    let mut file = std::fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let slot = vengine_core::scene::raster::RasterSlot::open(
        &mut file,
        &format!("image:{fit:?}:{w}:{h}"),
        4,
    )
    .map_err(|e| format!("{}: {e}", path.display()))?;
    if let Some((iw, ih, data)) = slot.as_ref().and_then(|s| s.load()) {
        if let Some(pm) = IntSize::from_wh(iw, ih).and_then(|size| Pixmap::from_vec(data, size)) {
            eprintln!("prepare_cache image hit");
            return Ok(pm);
        }
    }
    let mut reader = image::ImageReader::new(std::io::BufReader::new(file));
    if let Ok(format) = image::ImageFormat::from_path(path) {
        reader.set_format(format);
    }
    let img = reader
        .with_guessed_format()
        .map_err(|e| format!("{}: {e}", path.display()))?
        .decode()
        .map_err(|e| {
            format!(
                "{}: cannot read the image (PNG or JPEG only): {e}",
                path.display()
            )
        })?;
    let img = match fit {
        Fit::Cover => img.resize_to_fill(w, h, image::imageops::FilterType::Lanczos3),
        Fit::Contain => img.resize(w, h, image::imageops::FilterType::Lanczos3),
    }
    .to_rgba8();
    let (iw, ih) = img.dimensions();
    let mut data = img.into_raw();
    for p in data.chunks_mut(4) {
        let a = p[3] as u32;
        for c in &mut p[..3] {
            *c = ((*c as u32 * a + 127) / 255) as u8;
        }
    }
    let size = IntSize::from_wh(iw, ih)
        .ok_or_else(|| format!("{}: the image size is 0", path.display()))?;
    if let Some(slot) = slot {
        if let Err(e) = slot.save(iw, ih, &data) {
            eprintln!("failed to store the image cache ({}): {e}", path.display());
        }
    }
    Pixmap::from_vec(data, size)
        .ok_or_else(|| format!("{}: pixel conversion failed", path.display()))
}

fn default_zoom() -> [f32; 2] {
    [1.0, 1.06]
}

#[derive(Deserialize)]
struct Body {
    file: String,
    #[serde(default)]
    credit: Option<String>,
    #[serde(default)]
    fit: Option<String>,
    #[serde(default = "default_zoom")]
    zoom: [f32; 2],
    #[serde(default)]
    focus: Option<[f32; 2]>,
    #[serde(default)]
    heading: Option<String>,
    focus_region: Option<spotlight::Spec>,
    #[serde(default)]
    dim: f32,
    #[serde(default)]
    grade: Option<Value>,
    /// Keyframe camera (`vengine_core::camera`). Used instead of zoom and focus when present.
    #[serde(default)]
    camera: Option<Value>,
}

/// Format and range errors of the body as human-readable messages. Empty when there are none.
fn body_errors(b: &Body) -> Vec<String> {
    let mut out = Vec::new();
    if b.file.trim().is_empty() {
        out.push("file (the image path) is empty".to_string());
    }
    let fit = b.fit.as_deref().unwrap_or("cover");
    if fit != "cover" && fit != "contain" {
        out.push(format!("fit \"{fit}\" must be cover or contain"));
    }
    for (i, z) in b.zoom.iter().enumerate() {
        if !(z.is_finite() && *z > 0.0 && *z <= ZOOM_MAX) {
            out.push(format!(
                "zoom[{i}] {z} must be greater than 0 and at most {ZOOM_MAX}"
            ));
        } else if fit == "cover" && *z < 1.0 {
            out.push(format!(
                "zoom[{i}] {z}: must be at least 1.0 with cover (a smaller value leaves empty edges)"
            ));
        }
    }
    if let Some(f) = b.focus {
        if f.iter().any(|v| !(0.0..=1.0).contains(v)) {
            out.push(format!(
                "focus [{}, {}] must be between 0 and 1",
                f[0], f[1]
            ));
        }
    }
    if !(0.0..=1.0).contains(&b.dim) {
        out.push(format!("dim {} must be between 0 and 1", b.dim));
    }
    if let Some(Err(e)) = b.grade.as_ref().map(vengine_core::grade::Grade::parse) {
        out.extend(e);
    }
    if let Some(c) = &b.camera {
        out.extend(vengine_core::camera::validate(c));
    }
    if let Some(region) = &b.focus_region {
        out.extend(region.errors());
    }
    out
}

/// Checks an image body: file, fit, zoom, focus, dim. The core checks rights and fills in the scene number.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "image" {
        return Vec::new();
    }
    let err = |msg: String| ValidationError::InvalidBody {
        scene: 0,
        kind: kind.to_string(),
        msg,
    };
    match serde_json::from_value::<Body>(body.clone()) {
        Ok(b) => body_errors(&b)
            .into_iter()
            .chain(combination_errors(body))
            .map(err)
            .collect(),
        Err(e) => vec![err(format!("invalid body: {e}"))],
    }
}

fn combination_errors(body: &Value) -> Vec<String> {
    let following = body["overlays"]
        .as_array()
        .is_some_and(|items| items.iter().any(|item| item["follow_camera"] == true));
    let cuts = body["cuts"].as_array().is_some_and(|cuts| !cuts.is_empty());
    let camera = body["camera"]
        .as_array()
        .is_some_and(|keys| !keys.is_empty());
    let mut errors = Vec::new();
    if following && (!camera || cuts) {
        errors.push(
            "follow_camera needs at least one camera key and cannot be combined with cuts".into(),
        );
    }
    if cuts && !body["focus_region"].is_null() {
        errors.push("focus_region and cuts cannot be used together".into());
    }
    errors
}

struct Ready {
    te: Arc<TextEngine>,
    /// Image fitted in advance at screen size × maximum zoom
    pic: Pixmap,
    /// How many times larger than the screen pic was made (the maximum zoom, at least 1)
    pre: f32,
    zoom: [f32; 2],
    focus: [f32; 2],
    dim: f32,
    heading: Option<Layout>,
    credit: Option<Layout>,
    camera: Option<Camera>,
    /// A grade with screen texture (vignette, grain). Color treatment was already applied to pic during preparation.
    grade: Option<vengine_core::grade::Grade>,
    focus_region: Option<spotlight::Ready>,
}

pub struct ImageScene {
    scene: Scene,
    ready: Option<Ready>,
}

impl ImageScene {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(ImageScene {
            scene: s.clone(),
            ready: None,
        })
    }

    fn who(&self) -> String {
        format!("image scene [{}]", self.scene.lines.join(", "))
    }
}

/// Left and right text margins: 80px on portrait screens (9:16), HEADING_X on landscape
fn margin(size: (u32, u32)) -> f32 {
    if size.0 < size.1 { 80.0 } else { HEADING_X }
}

impl SceneRenderer for ImageScene {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let who = self.who();
        let body: Body = serde_json::from_value(self.scene.body.clone())
            .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let rights = self
            .scene
            .body
            .get("rights")
            .and_then(Value::as_str)
            .unwrap_or("");
        if rights.trim().is_empty() {
            return Err(Error::Scene(format!(
                "{who}: rights (the basis for use) is required"
            )));
        }
        if let Some(e) = body_errors(&body)
            .into_iter()
            .chain(combination_errors(&self.scene.body))
            .next()
        {
            return Err(Error::Scene(format!("{who}: {e}")));
        }
        let path = ctx.episode_dir.join(&body.file);
        if !path.is_file() {
            return Err(Error::Scene(format!(
                "{who}: file image not found: {}",
                path.display()
            )));
        }
        let fit = if body.fit.as_deref() == Some("contain") {
            Fit::Contain
        } else {
            Fit::Cover
        };
        let camera = Camera::parse_for(body.camera.as_ref(), ctx.timeline, ctx.size.0 < ctx.size.1)
            .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let pre = match &camera {
            Some(c) => c.max_zoom(),
            None => body.zoom[0].max(body.zoom[1]).max(1.0),
        };
        let (w, h) = ctx.size;
        let mut pic = load_fitted(
            &path,
            (w as f32 * pre).round() as u32,
            (h as f32 * pre).round() as u32,
            fit,
        )
        .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let grade = match body.grade.as_ref().map(vengine_core::grade::Grade::parse) {
            Some(Ok(g)) => {
                g.apply_scaled(&mut pic, w.min(h) as f32 / 1080.0 * pre);
                g.has_screen().then_some(g)
            }
            _ => None,
        };
        let theme = ctx.theme;
        let te = Arc::new(
            TextEngine::new(&[
                theme.font.medium.clone(),
                theme.font.bold.clone(),
                theme.font.extrabold.clone(),
            ])
            .map_err(|e| Error::Scene(e.to_string()))?,
        );
        let maxw = w as f32 - 2.0 * margin(ctx.size);
        let run = |t: &str, c: [u8; 4]| {
            vec![Run {
                text: t.to_string(),
                color: c,
            }]
        };
        let heading = body
            .heading
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                te.layout(
                    &run(s, theme.color.ink),
                    HEADING_PX,
                    Weight::ExtraBold,
                    maxw,
                )
            });
        let credit = body
            .credit
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                te.layout(
                    &run(s, theme.color.ink),
                    CREDIT_PX,
                    Weight::Medium,
                    w as f32 * 0.6,
                )
            });
        let focus_region = body
            .focus_region
            .map(|region| region.prepare(ctx.timeline))
            .transpose()
            .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        self.ready = Some(Ready {
            te,
            pic,
            pre,
            zoom: body.zoom,
            focus: body.focus.unwrap_or([0.5, 0.5]),
            dim: body.dim,
            heading,
            credit,
            camera,
            grade,
            focus_region,
        });
        Ok(())
    }

    fn camera_transform(&self, ctx: &DrawCtx) -> Option<Transform> {
        let ready = self.ready.as_ref()?;
        ready.camera.as_ref()?;
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let photo = zoom_transform(ready, ctx, w, h);
        let (pw, ph) = (
            ready.pic.width() as f32 / ready.pre,
            ready.pic.height() as f32 / ready.pre,
        );
        let zoom = photo.sx * ready.pre;
        Some(Transform::from_row(
            zoom,
            0.0,
            0.0,
            zoom,
            photo.tx - (w - pw) * 0.5 * zoom,
            photo.ty - (h - ph) * 0.5 * zoom,
        ))
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let bg = ctx.theme.color.bg;
        pm.fill(Color::from_rgba8(bg[0], bg[1], bg[2], 255));
        let Some(r) = &self.ready else { return };
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let photo = zoom_transform(r, ctx, w, h);
        pm.draw_pixmap(
            0,
            0,
            r.pic.as_ref(),
            &PixmapPaint {
                quality: FilterQuality::Bilinear,
                ..PixmapPaint::default()
            },
            photo,
            None,
        );
        if r.dim > 0.0 {
            fill_rect(pm, 0.0, 0.0, w, h, [0, 0, 0, 255], r.dim);
        }
        if let Some(g) = &r.grade {
            g.apply_screen(pm, ctx.frame);
        }
        if let Some(region) = &r.focus_region {
            region.draw(
                pm,
                ctx,
                photo,
                (r.pic.width() as f32, r.pic.height() as f32),
            );
        }
        if let Some(head) = &r.heading {
            let band = HEADING_Y + head.height + BAND_TAIL;
            vengine_core::draw::black_band(
                pm,
                0.,
                band,
                &[(0., BAND_ALPHA), (0.55, BAND_ALPHA * 0.6), (1., 0.)],
            );
            log.push(r.te.draw(pm, head, margin(ctx.size), HEADING_Y, Align::Left, 1.0, 0.0));
        }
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

/// Zooms slowly from zoom[0] to zoom[1] along the scene progress (Ken Burns). The focus point stays in place on the screen.
/// With `camera`, follows its keys (the focus moves to the screen center, pulled in so that nothing beyond the image edge shows).
fn zoom_transform(r: &Ready, ctx: &DrawCtx, w: f32, h: f32) -> Transform {
    if let Some(cam) = &r.camera {
        let (pw, ph) = (r.pic.width() as f32 / r.pre, r.pic.height() as f32 / r.pre);
        let view = cam.state(
            ctx.t,
            View {
                x: 0.5,
                y: 0.5,
                zoom: 1.0,
            },
        );
        let (z, left, top) = place(view, (pw, ph), (0.0, 0.0, w, h), 0.0);
        let s = z / r.pre;
        return Transform::from_row(s, 0.0, 0.0, s, left, top);
    }
    let u = prog(ctx.t, ctx.span.0, ctx.span.1);
    let z = r.zoom[0] + (r.zoom[1] - r.zoom[0]) * u;
    let (pw, ph) = (r.pic.width() as f32, r.pic.height() as f32);
    let s1 = 1.0 / r.pre;
    let s = z * s1;
    let (fx, fy) = (r.focus[0] * pw, r.focus[1] * ph);
    let (sx, sy) = ((w - pw * s1) / 2.0 + fx * s1, (h - ph * s1) / 2.0 + fy * s1);
    Transform::from_row(s, 0.0, 0.0, s, sx - fx * s, sy - fy * s)
}

fn fill_rect(pm: &mut Pixmap, x: f32, y: f32, w: f32, h: f32, c: [u8; 4], alpha: f32) {
    if let Some(rect) = Rect::from_xywh(x, y, w, h) {
        let mut p = Paint::default();
        p.set_color_rgba8(
            c[0],
            c[1],
            c[2],
            (255.0 * alpha.clamp(0.0, 1.0)).round() as u8,
        );
        pm.fill_rect(rect, &p, Transform::identity(), None);
    }
}

/// Scene kind definition. The registry and `vengine schema` read it.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "image",
    desc: "One photo (Ken Burns zoom)",
    fields: &[
        vengine_core::kind::field("file", "path", true, "PNG or JPEG (relative to base_dir)"),
        vengine_core::kind::field(
            "rights",
            "string",
            true,
            "Basis for use (validation error when empty)",
        ),
        vengine_core::kind::field("credit", "string", false, "Small credit text"),
        vengine_core::kind::field("fit", "\"cover\"|\"contain\"", false, "Fit (default cover)"),
        vengine_core::kind::field("zoom", "[start, end]", false, "Zoom (default [1.0, 1.06])"),
        vengine_core::kind::field("focus", "[x, y]", false, "Zoom center (0–1)"),
        vengine_core::kind::field(
            "focus_region",
            "object",
            false,
            "Darkens everything outside an ellipse or polygon in photo coordinates",
        ),
        vengine_core::kind::field("heading", "string", false, "Heading at the top left"),
        vengine_core::kind::field("dim", "0–1", false, "How much to cover with black"),
        vengine_core::kind::field(
            "caption_box",
            "boolean",
            false,
            "Background box behind subtitles",
        ),
        vengine_core::kind::field("grade", "object", false, "Color treatment"),
        vengine_core::kind::field(
            "camera",
            "array",
            false,
            "Keyframe camera (instead of zoom and focus)",
        ),
        vengine_core::kind::field("cuts", "array", false, "Cuts within the scene"),
    ],
    example: r#"{"kind":"image","lines":["n01"],"file":"a.png","rights":"자체"}"#,
    build: kind_build,
    validate: kind_validate,
};

/// Creates the renderer for the scene definition s.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(ImageScene::from_scene(s)?))
}

/// Checks the format of the scene body and returns the invalid fields and reasons.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("image", body)
}
