mod background;
pub mod raster;
pub use background::BackgroundCache;

use std::path::Path;

use tiny_skia::Pixmap;

use crate::theme::Theme;
use crate::{Result, TextBox, Timeline};

pub struct PrepareCtx<'a> {
    pub size: (u32, u32),
    pub theme: &'a Theme,
    pub timeline: &'a Timeline,
    pub episode_dir: &'a Path,
}

pub struct DrawCtx<'a> {
    pub t: f32,
    pub frame: u32,
    /// (start, end) of the scene
    pub span: (f32, f32),
    pub size: (u32, u32),
    pub theme: &'a Theme,
    pub timeline: &'a Timeline,
}

pub trait SceneRenderer: Send + Sync {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()>;
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx);

    /// Minimum font size in the final output frame (px, in this scene's canvas coordinates). When a scene is drawn on a canvas smaller than the output frame, as in panels, the parent sets this before `prepare`. Scenes that honor it never shrink text below this size and change the layout to fit instead. Ignored by default (0 means no limit).
    fn set_min_text_px(&mut self, px: f32) {
        let _ = px;
    }

    /// Maps screen coordinates before zoom to the current camera coordinates.
    fn camera_transform(&self, _ctx: &DrawCtx) -> Option<tiny_skia::Transform> {
        None
    }

    /// Draws like `draw` and records the drawn text boxes in `log` (for the QA minimum font size check). Scenes that draw text implement this, and their `draw` calls it with a throwaway log. By default it calls `draw` without recording. The render loop fills in the frame number and kind (`BoxKind::Scene`).
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let _ = log;
        self.draw(pm, ctx);
    }

    /// The first reason if any frame could not be drawn so far. The render loop checks it every frame and fails the render. A scene that wraps another returns the inner one's reason as is.
    fn failure(&self) -> Option<String> {
        None
    }
}

/// A layer drawn above every scene, such as subtitles
pub trait Overlay: Send + Sync {
    /// Draws the overlay onto the current frame of ctx and records the positions of the text shown on pm in log.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>);
}
