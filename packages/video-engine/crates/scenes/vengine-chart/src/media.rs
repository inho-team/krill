use serde_json::Value;
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene};
use vengine_image::{Fit, load_fitted};

pub(crate) fn validate(v: &Value) -> Vec<String> {
    let mut errors = Vec::new();
    errors.extend(vengine_backdrop::validate(v));
    if let Some(mode) = v.get("image_mode") {
        if !matches!(mode.as_str(), Some("top" | "silhouette"))
            || v["data"][0].get("image").is_none()
        {
            errors.push(
                "image_mode must be top or silhouette, on bars with an image for each item.".into(),
            );
        }
    }
    if let Some(rows) = v["data"]
        .as_array()
        .filter(|rows| rows.iter().any(|d| d.get("image").is_some()))
    {
        if v["type"] != "bar" || v.get("steps").is_some() {
            errors.push("Item images are only for bar charts without steps.".into());
        }
        for (i, d) in rows.iter().enumerate() {
            for key in ["image", "rights"] {
                if d[key].as_str().is_none_or(|s| s.trim().is_empty()) {
                    errors.push(format!("data[{i}].{key} is required."));
                }
            }
        }
    }
    errors
}

#[derive(Default)]
pub(crate) struct Media {
    pub(crate) icons: Vec<Pixmap>,
    pub(crate) silhouette: bool,
    backdrop: Option<vengine_backdrop::Backdrop>,
}

impl Media {
    pub(crate) fn prepare(scene: &Scene, ctx: &PrepareCtx) -> crate::Result<Self> {
        let mut media = Self::default();
        let (w, h) = ctx.size;
        media.backdrop = vengine_backdrop::prepare(scene, &scene.body, ctx)?;
        if let Some(rows) = scene.body["data"].as_array() {
            media.silhouette = scene.body["image_mode"] == "silhouette";
            let side = (w.min(h) as f32 * 0.105)
                .min(w as f32 * 0.55 / rows.len().max(1) as f32)
                .max(1.) as u32;
            let side = if media.silhouette { h.min(1024) } else { side };
            for file in rows.iter().filter_map(|d| d["image"].as_str()) {
                media.icons.push(
                    load_fitted(&ctx.episode_dir.join(file), side, side, Fit::Contain)
                        .map_err(Error::Scene)?,
                );
            }
        }
        Ok(media)
    }
    pub(crate) fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        if let Some(b) = &self.backdrop {
            b.draw(pm, ctx);
        }
    }
}
