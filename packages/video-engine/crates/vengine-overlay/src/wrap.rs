use serde_json::Value;
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Error, PrepareCtx, SceneRenderer, TextBox};

use crate::layer::OverlayLayer;

type Result<T> = std::result::Result<T, Error>;

pub struct Overlaid {
    inner: Box<dyn SceneRenderer>,
    layer: OverlayLayer,
}

impl Overlaid {
    /// Combines the overlay layer with the existing renderer inner.
    pub fn new(inner: Box<dyn SceneRenderer>, mut layer: OverlayLayer) -> Self {
        layer.enable_camera();
        Overlaid { inner, layer }
    }
}

impl SceneRenderer for Overlaid {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        self.inner.prepare(ctx)?;
        self.layer.prepare(ctx)
    }

    fn failure(&self) -> Option<String> {
        self.inner.failure()
    }

    fn set_min_text_px(&mut self, px: f32) {
        self.inner.set_min_text_px(px);
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        self.inner.draw_logged(pm, ctx, log);
        self.layer
            .draw_with_camera(pm, ctx, log, self.inner.camera_transform(ctx));
    }
}

/// Layer for the episode's top-level `overlays`: drawn once above the scene and below the subtitles (not blended even in scene transition windows).
/// Not drawn during the signature (before the first scene starts).
pub struct EpisodeLayer {
    layer: OverlayLayer,
}

impl EpisodeLayer {
    /// None when there are no items
    pub fn new(items: &[Value]) -> Option<Self> {
        let items: Vec<(String, Value)> = items
            .iter()
            .enumerate()
            .map(|(i, v)| (format!("top-level overlays[{i}]"), v.clone()))
            .collect();
        (!items.is_empty()).then(|| EpisodeLayer {
            layer: OverlayLayer::new(items),
        })
    }
}

impl SceneRenderer for EpisodeLayer {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        self.layer.prepare(ctx)
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        if ctx
            .timeline
            .signature_span()
            .is_some_and(|(_, end)| ctx.t < end)
        {
            return;
        }
        self.layer.draw(pm, ctx, log);
    }
}
