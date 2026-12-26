use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{BlendMode, Color, FilterQuality, Pixmap, PixmapPaint, Transform};
use vengine_core::camera::{View, place};
use vengine_core::effects::{ease, prog};
use vengine_core::{DrawCtx, PrepareCtx, Scene, SceneRenderer, TextBox, TimeRef};

use crate::{DocumentScene, MARGIN, fill, stage};

#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Layout {
    Compare,
    Turn,
}

pub(super) struct Spec {
    body: Value,
    at: Option<TimeRef>,
    dur: f32,
}

pub(super) fn check(body: &Value) -> Result<(Layout, Vec<Spec>), Vec<String>> {
    let Some(items) = body["pages"].as_array() else {
        return Err(vec!["pages needs an array of pages".into()]);
    };
    let Ok(layout) = serde_json::from_value::<Layout>(body["page_layout"].clone()) else {
        return Err(vec!["page_layout must be compare or turn".into()]);
    };
    let mut errors = Vec::new();
    if items.len() < 2 || (layout == Layout::Compare && items.len() != 2) {
        errors.push("compare needs two pages and turn needs two or more".into());
    }
    for key in [
        "file",
        "rights",
        "paper",
        "credit",
        "focus",
        "highlight",
        "quote",
        "camera",
    ] {
        if body.get(key).is_some() {
            errors.push(format!(
                "pages cannot be used together with the scene's {key}"
            ));
        }
    }
    let mut specs: Vec<Spec> = Vec::new();
    for (i, item) in items.iter().enumerate() {
        let Some(map) = item.as_object() else {
            errors.push(format!("pages[{i}] must be an object"));
            continue;
        };
        for key in map.keys() {
            if !matches!(
                key.as_str(),
                "file"
                    | "rights"
                    | "paper"
                    | "focus"
                    | "highlight"
                    | "at"
                    | "dur"
                    | "credit"
                    | "credit_inline"
                    | "credit_detail"
            ) || (key == "credit" && layout == Layout::Compare)
            {
                errors.push(format!(
                    "pages[{i}].{key} is not supported in this page layout"
                ));
            }
        }
        if let Err(errs) = crate::check(item) {
            errors.extend(errs.into_iter().map(|e| format!("pages[{i}]: {e}")));
        }
        let needs_time = layout == Layout::Turn && i > 0;
        let at = if needs_time {
            match serde_json::from_value::<TimeRef>(item["at"].clone()) {
                Ok(at) => Some(at),
                Err(e) => {
                    errors.push(format!(
                        "pages[{i}].at needs the time to start turning: {e}"
                    ));
                    None
                }
            }
        } else {
            if item.get("at").is_some() || item.get("dur").is_some() {
                errors.push(format!("pages[{i}] does not use at or dur"));
            }
            None
        };
        let dur = match item.get("dur") {
            None => 0.55,
            Some(value) => match value.as_f64().map(|v| v as f32) {
                Some(dur) if dur.is_finite() && dur > 0.0 => dur,
                _ => {
                    errors.push(format!(
                        "pages[{i}].dur must be a number of seconds greater than 0"
                    ));
                    0.55
                }
            },
        };
        if let (Some(at), Some(prev)) = (at.as_ref(), specs.last())
            && let Some(previous_at) = prev.at.as_ref()
            && at.word.is_none()
            && previous_at.word.is_none()
            && at.line == previous_at.line
            && at.anchor == previous_at.anchor
            && at.offset < previous_at.offset + prev.dur
        {
            errors.push(format!(
                "pages[{i}].at must come after the previous page turn ends"
            ));
        }
        specs.push(Spec {
            body: item.clone(),
            at,
            dur,
        });
    }
    if errors.is_empty() {
        Ok((layout, specs))
    } else {
        Err(errors)
    }
}

struct Page {
    doc: DocumentScene,
    at: f32,
    dur: f32,
}

pub(super) struct Ready {
    layout: Layout,
    pages: Vec<Page>,
}

impl Ready {
    pub(super) fn prepare(scene: &Scene, ctx: &PrepareCtx) -> Result<Self, String> {
        let (layout, specs) = check(&scene.body).map_err(|errs| errs.join("; "))?;
        let (sx, sy, sw, sh) = stage(ctx.size);
        let compare = layout == Layout::Compare;
        let mut pages = Vec::new();
        let mut previous_end = f32::NEG_INFINITY;
        for (i, spec) in specs.into_iter().enumerate() {
            let mut subscene = scene.clone();
            subscene.body = spec.body;
            let mut doc = DocumentScene::from_scene(&subscene).map_err(|e| e.to_string())?;
            if compare {
                doc.stage_override = Some((sx + sw * 0.5 * i as f32, sy, sw * 0.5, sh));
            }
            doc.prepare(ctx).map_err(|e| format!("pages[{i}]: {e}"))?;
            let at = spec
                .at
                .as_ref()
                .map_or(f32::NEG_INFINITY, |at| ctx.timeline.resolve(at));
            if at < previous_end {
                return Err(format!(
                    "pages[{i}].at must come after the previous page turn ends"
                ));
            }
            previous_end = at + spec.dur;
            pages.push(Page {
                doc,
                at,
                dur: spec.dur,
            });
        }
        Ok(Self { layout, pages })
    }

    pub(super) fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let ready = |i: usize| self.pages[i].doc.ready.as_ref();
        if self.layout == Layout::Compare {
            let desk = ready(0).map_or(Color::BLACK, |r| {
                Color::from_rgba8(r.desk[0], r.desk[1], r.desk[2], 255)
            });
            pm.fill(desk);
            for page in (0..self.pages.len()).filter_map(ready) {
                DocumentScene::draw_page(page, pm, ctx, log);
            }
            return;
        }
        let index = self
            .pages
            .partition_point(|page| page.at <= ctx.t)
            .saturating_sub(1);
        let current = &self.pages[index];
        if index == 0 {
            current.doc.draw_logged(pm, ctx, log);
            return;
        }
        let progress = ease(prog(ctx.t, current.at, current.at + current.dur));
        if progress <= 0.0 {
            self.pages[index - 1].doc.draw_logged(pm, ctx, log);
            return;
        }
        if progress >= 1.0 {
            current.doc.draw_logged(pm, ctx, log);
            return;
        }

        let (Some(old), Some(mut outgoing)) =
            (ready(index - 1), Pixmap::new(pm.width(), pm.height()))
        else {
            current.doc.draw_logged(pm, ctx, log);
            return;
        };
        let mut previous_boxes = Vec::new();
        self.pages[index - 1]
            .doc
            .draw_logged(&mut outgoing, ctx, &mut previous_boxes);
        let (_, sy, _, sh) = old.stage;
        let (_, x, top) = place(
            View {
                x: 0.5,
                y: 0.0,
                zoom: 1.0,
            },
            old.page,
            old.stage,
            MARGIN,
        );
        let y = top.max(sy);
        let width = old.page.0;
        let height = (top + old.page.1).min(sy + sh) - y;
        let rect = tiny_skia::IntRect::from_xywh(
            x.round() as i32,
            y.round() as i32,
            width.floor() as u32,
            height.floor() as u32,
        );
        let Some(sheet) = rect.and_then(|r| outgoing.clone_rect(r)) else {
            current.doc.draw_logged(pm, ctx, log);
            return;
        };
        let factor = 1.0 - progress;
        let mut next_boxes = Vec::new();
        current.doc.draw_logged(pm, ctx, &mut next_boxes);
        let fold_x = x + width * factor;
        log.extend(
            next_boxes
                .into_iter()
                .filter(|b| b.x >= fold_x || b.x + b.w <= x || b.y >= y + height || b.y + b.h <= y),
        );
        log.extend(previous_boxes.into_iter().filter_map(|mut b| {
            if b.x < x || b.x + b.w > x + width || b.y >= y + height || b.y + b.h <= y {
                return None;
            }
            b.x = x + (b.x - x) * factor;
            b.w *= factor;
            b.px *= factor;
            Some(b)
        }));
        let transform = Transform::from_row(factor, 0.0, 0.0, 1.0, x, y);
        pm.draw_pixmap(
            0,
            0,
            sheet.as_ref(),
            &PixmapPaint {
                quality: FilterQuality::Bilinear,
                ..Default::default()
            },
            transform,
            None,
        );
        fill(
            pm,
            [x, y, width * factor, height],
            [0, 0, 0, 255],
            0.4 * progress,
            BlendMode::SourceOver,
        );
    }
}
