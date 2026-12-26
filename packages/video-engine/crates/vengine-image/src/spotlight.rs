use serde::Deserialize;
use tiny_skia::{FillRule, PathBuilder, Pixmap, Rect, Transform};
use vengine_core::draw::{solid_paint, with_alpha};
use vengine_core::effects::{EXIT_FADE, presence};
use vengine_core::{DrawCtx, TimeRef, Timeline};

#[derive(Deserialize)]
#[serde(tag = "shape", rename_all = "snake_case")]
enum Shape {
    Ellipse { x: f32, y: f32, w: f32, h: f32 },
    Polygon { points: Vec<[f32; 2]> },
}

#[derive(Deserialize)]
pub(super) struct Spec {
    #[serde(flatten)]
    shape: Shape,
    at: Option<TimeRef>,
    until: Option<TimeRef>,
    #[serde(default = "default_dim")]
    dim: f32,
}

fn default_dim() -> f32 {
    0.65
}

impl Spec {
    pub(super) fn errors(&self) -> Vec<String> {
        let mut errors = Vec::new();
        let unit = |v: f32| (0.0..=1.0).contains(&v);
        match &self.shape {
            Shape::Ellipse { x, y, w, h }
                if !unit(*x)
                    || !unit(*y)
                    || *w <= 0.0
                    || *h <= 0.0
                    || !unit(x + w)
                    || !unit(y + h) =>
            {
                errors.push(
                    "the ellipse of focus_region must lie within photo coordinates 0–1, with positive w and h"
                        .into(),
                );
            }
            Shape::Polygon { points }
                if points.len() < 3 || points.iter().flatten().any(|&v| !unit(v)) =>
            {
                errors.push(
                    "focus_region.points needs at least three points in photo coordinates 0–1"
                        .into(),
                );
            }
            _ => {}
        }
        if !unit(self.dim) {
            errors.push("focus_region.dim must be between 0 and 1".into());
        }
        errors
    }

    pub(super) fn prepare(self, timeline: &Timeline) -> Result<Ready, String> {
        let at = self.at.as_ref().map(|t| timeline.resolve(t));
        let until = self.until.as_ref().map(|t| timeline.resolve(t));
        if let (Some(at), Some(until)) = (at, until)
            && until <= at
        {
            return Err("focus_region.until must be later than at".into());
        }
        Ok(Ready {
            shape: self.shape,
            at,
            until,
            dim: self.dim,
        })
    }
}

pub(super) struct Ready {
    shape: Shape,
    at: Option<f32>,
    until: Option<f32>,
    dim: f32,
}

impl Ready {
    pub(super) fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx, photo: Transform, size: (f32, f32)) {
        let at = self.at.unwrap_or(ctx.span.0);
        let fade = if self.at.is_some() { 0.35 } else { 0.0 };
        let alpha = self.dim * presence(ctx.t, at, fade, self.until, EXIT_FADE);
        if alpha <= 0.0 {
            return;
        }
        let map = |x: f32, y: f32| {
            (
                photo.tx + x * size.0 * photo.sx,
                photo.ty + y * size.1 * photo.sy,
            )
        };
        let Some(screen) = Rect::from_xywh(0.0, 0.0, pm.width() as f32, pm.height() as f32) else {
            return;
        };
        let mut path = PathBuilder::new();
        path.push_rect(screen);
        match &self.shape {
            Shape::Ellipse { x, y, w, h } => {
                let (x0, y0) = map(*x, *y);
                let (x1, y1) = map(x + w, y + h);
                if let Some(rect) = Rect::from_ltrb(x0, y0, x1, y1) {
                    path.push_oval(rect);
                }
            }
            Shape::Polygon { points } => {
                let (x, y) = map(points[0][0], points[0][1]);
                path.move_to(x, y);
                for &[x, y] in &points[1..] {
                    let (x, y) = map(x, y);
                    path.line_to(x, y);
                }
                path.close();
            }
        }
        if let Some(path) = path.finish() {
            pm.fill_path(
                &path,
                &solid_paint(with_alpha([0, 0, 0, 255], alpha)),
                FillRule::EvenOdd,
                Transform::identity(),
                None,
            );
        }
    }
}
