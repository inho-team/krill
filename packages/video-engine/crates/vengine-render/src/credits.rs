use serde_json::Value;
use std::sync::Arc;
use tiny_skia::{Paint, Pixmap, Rect, Transform};
use vengine_core::{DrawCtx, Error, Overlay, Scene, TextBox, Theme, Timeline};
use vengine_text::{Align, Layout, Run, TextEngine, Weight, engine_for};

const PAGE_SECONDS: f32 = 3.;
const FONT_PX: f32 = 36.;
const PADDING: f32 = 22.;

#[derive(serde::Serialize)]
pub(crate) struct Credit {
    label: String,
    detail: String,
    seconds: Vec<u32>,
}

/// Collects the sources of the scenes to render, following timeline. Does not depend on the channel.
pub(crate) fn collect(scenes: &mut [Scene], timeline: &Timeline) -> Result<Vec<Credit>, Error> {
    let mut records = Vec::new();
    for (scene, (start, _)) in scenes.iter_mut().zip(timeline.scene_spans()) {
        visit(&mut scene.body, &scene.kind, start, timeline, &mut records)?;
    }
    Ok(records)
}

/// Records the material body of kind and the first time start of its panels and pages in records, computing the times of children with timeline.
fn visit(
    body: &mut Value,
    kind: &str,
    start: f32,
    timeline: &Timeline,
    records: &mut Vec<Credit>,
) -> Result<(), Error> {
    let Some(fields) = body.as_object_mut() else {
        return Ok(());
    };
    let inline = match fields.get("credit_inline") {
        Some(Value::Bool(enabled)) => *enabled,
        None => false,
        _ => {
            return Err(Error::Scene("credit_inline must be true or false".into()));
        }
    };
    if let Some(label) = fields
        .get("credit")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let detail = match fields.get("credit_detail") {
            Some(Value::String(s)) if !s.trim().is_empty() => s.trim(),
            None => "",
            _ => {
                return Err(Error::Scene(
                    "write the source to publish in credit_detail".into(),
                ));
            }
        };
        let second = start as u32;
        if let Some(entry) = records
            .iter_mut()
            .find(|r| r.label == label && r.detail == detail)
        {
            if !entry.seconds.contains(&second) {
                entry.seconds.push(second);
            }
        } else {
            records.push(Credit {
                label: label.into(),
                detail: detail.into(),
                seconds: vec![second],
            });
        }
        if !(inline
            || fields.contains_key("territory_period")
            || fields.contains_key("imagery")
            || (kind == "map" && label.contains("추정")))
        {
            fields.remove("credit");
        }
    } else if inline || fields.contains_key("credit_detail") {
        return Err(Error::Scene(
            "credit_inline and credit_detail need credit".into(),
        ));
    }
    for key in ["panels", "pages"] {
        if let Some(children) = fields.get_mut(key).and_then(Value::as_array_mut) {
            for child in children {
                let at = child
                    .get("at")
                    .and_then(|v| serde_json::from_value(v.clone()).ok());
                let time = at.map_or(start, |r| timeline.resolve(&r).max(start));
                let child_kind = child["kind"].as_str().unwrap_or("document").to_owned();
                visit(child, &child_kind, time, timeline, records)?;
            }
        }
    }
    Ok(())
}

pub(crate) struct Ending {
    font: Arc<TextEngine>,
    pages: Vec<Vec<Layout>>,
    width: f32,
    top: f32,
}

impl Ending {
    /// Splits the source records into pages that fit theme and the output size.
    pub(crate) fn new(records: &[Credit], theme: &Theme, size: (u32, u32)) -> Result<Self, Error> {
        let font = engine_for(theme)?;
        let width = size.0 as f32 * 0.8;
        let top = size.1 as f32 * 0.09;
        let mut pages = vec![];
        let mut page = vec![];
        let mut height = 0.;
        let mut labels = std::collections::HashSet::new();
        for record in records {
            if !labels.insert(&record.label) {
                continue;
            }
            let run = Run {
                text: record.label.clone(),
                color: [255; 4],
            };
            let row = font.layout(&[run], FONT_PX, Weight::Medium, width);
            let limit = size.1 as f32 * 0.27;
            if row.height > limit || row.width > width + 1. {
                return Err(Error::Scene(format!(
                    "shorten the ending credit and put the details in credit_detail: {}",
                    record.label
                )));
            }
            if height + row.height > limit {
                pages.push(std::mem::take(&mut page));
                height = 0.;
            }
            height += row.height;
            page.push(row);
        }
        pages.push(page);
        Ok(Self {
            font,
            pages,
            width,
            top,
        })
    }
}

impl Overlay for Ending {
    /// Draws the ending for the time in ctx onto pm. log is only for narration subtitles.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx, _log: &mut Vec<TextBox>) {
        let duration = (PAGE_SECONDS * self.pages.len() as f32).min(ctx.timeline.total * 0.5);
        let elapsed = ctx.t - (ctx.timeline.total - duration);
        if elapsed < 0. || duration <= 0. {
            return;
        }
        let index = (elapsed / duration * self.pages.len() as f32) as usize;
        let rows = &self.pages[index.min(self.pages.len() - 1)];
        let center = ctx.size.0 as f32 * 0.5;
        let height: f32 = rows.iter().map(|row| row.height).sum();
        let width = rows
            .iter()
            .map(|row| row.width)
            .fold(0., f32::max)
            .min(self.width);
        let rect = Rect::from_xywh(
            center - width / 2. - PADDING,
            self.top - PADDING,
            width + 2. * PADDING,
            height + 2. * PADDING,
        );
        if let Some(rect) = rect {
            let mut paint = Paint::default();
            paint.set_color_rgba8(0, 0, 0, 195);
            pm.fill_rect(rect, &paint, Transform::identity(), None);
        }
        let mut y = self.top;
        for row in rows {
            self.font.draw(pm, row, center, y, Align::Center, 1., 0.);
            y += row.height;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Checks duplicate material, per-panel display exceptions and map context regardless of the channel name.
    #[test]
    fn grouped_sources() {
        let folder = tempfile::tempdir().unwrap();
        for id in ["n01", "n02", "n03"] {
            let spec = hound::WavSpec {
                channels: 1,
                sample_rate: 8000,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            };
            let mut wav =
                hound::WavWriter::create(folder.path().join(format!("{id}.wav")), spec).unwrap();
            for _ in 0..16000 {
                wav.write_sample(0i16).unwrap();
            }
            wav.finalize().unwrap();
        }
        for channel in ["가", "아무 채널"] {
            let mut ep: vengine_core::Episode = serde_json::from_value(json!({
                "channel":channel,"format":{"aspect":"16:9","fps":30},
                "timing":{"lead_in":0,"gap":0,"outro":0},
                "lines":[{"id":"n01","narration":"가"},{"id":"n02","narration":"나"},{"id":"n03","narration":"다"}],
                "scenes":[
                {"kind":"image","lines":["n01"],"credit":"A","rights":"BY"},
                {"kind":"panels","lines":["n02"],"panels":[{"kind":"image","credit":"A","rights":"BY"},{"kind":"footage","credit":"B","credit_inline":true}]},
                {"kind":"map","lines":["n03"],"credit":"진대 추정","territory_period":"진대"}
            ]})).unwrap();
            let timeline = Timeline::build(&ep, folder.path()).unwrap();
            let scenes = &mut ep.scenes;
            let records = collect(scenes, &timeline).unwrap();
            let theme = Theme::default();
            for size in [(1920, 1080), (1080, 1920)] {
                let ending = Ending::new(&records, &theme, size).unwrap();
                let mut pm = Pixmap::new(size.0, size.1).unwrap();
                let mut ctx = DrawCtx {
                    t: 1.,
                    frame: 30,
                    span: (0., 2.),
                    size,
                    theme: &theme,
                    timeline: &timeline,
                };
                ending.draw(&mut pm, &ctx, &mut vec![]);
                assert!(pm.data().iter().all(|&byte| byte == 0));
                ctx.t = 5.;
                ending.draw(&mut pm, &ctx, &mut vec![]);
                assert!(pm.pixels().iter().any(|pixel| pixel.red() > 200));
            }
            assert!(scenes[0].body.get("credit").is_none());
            assert!(scenes[1].body["panels"][0].get("credit").is_none());
            assert_eq!(scenes[1].body["panels"][1]["credit"], "B");
            assert_eq!(scenes[2].body["credit"], "진대 추정");
            assert_eq!(records[0].seconds, [0, 2]);
            assert_eq!(records[1].label, "B");
        }
    }
}
