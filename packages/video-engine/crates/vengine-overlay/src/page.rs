use std::sync::Arc;

use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Episode, Overlay, TextBox, Theme};
use vengine_text::{Align, Layout, Run, Shadow, TextEngine, Weight};

use vengine_text::engine_for;

type Result<T> = std::result::Result<T, vengine_core::Error>;

const PAGE_PX: f32 = 32.0;
const SHADOW: Shadow = Shadow {
    dx: 0.0,
    dy: 2.0,
    blur: 4.0,
    opacity: 0.85,
};
/// Distance from the right and bottom edges of the screen (px)
const MARGIN_X: f32 = 48.0;
const MARGIN_Y: f32 = 36.0;

/// Scene number layer. Draws the scene's order in `episode.json` (from 1) at the bottom right of review copies (16:9 and 9:16, long videos and shorts).
/// It lets the user ask for changes by saying "scene 3". It is not put in publish copies (long videos or shorts):
pub struct PageNumber {
    te: Arc<TextEngine>,
    layouts: Vec<Layout>,
}

impl PageNumber {
    /// Builds the page number layer for episode ep and theme.
    pub fn new(ep: &Episode, theme: &Theme) -> Result<Self> {
        let te = engine_for(theme)?;
        let layouts = (1..=ep.scenes.len())
            .map(|n| {
                te.layout(
                    &[Run {
                        text: n.to_string(),
                        color: theme.color.ink,
                    }],
                    PAGE_PX,
                    Weight::SemiBold,
                    f32::MAX,
                )
            })
            .collect();
        Ok(PageNumber { te, layouts })
    }
}

impl Overlay for PageNumber {
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx, _log: &mut Vec<TextBox>) {
        if let Some((s, e)) = ctx.timeline.signature_span() {
            if ctx.t >= s && ctx.t < e {
                return;
            }
        }
        let Some(layout) = self.layouts.get(ctx.timeline.scene_at(ctx.t)) else {
            return;
        };
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        self.te.draw_shadowed(
            pm,
            layout,
            w - MARGIN_X,
            h - MARGIN_Y - layout.height,
            Align::Right,
            0.9,
            SHADOW,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vengine_core::Timeline;

    /// Number of pixels in the bottom right corner that differ from the background (0,0,0)
    fn corner_ink(pm: &Pixmap) -> usize {
        let mut n = 0;
        for y in 1080 - 120..1080 {
            for x in 1920 - 200..1920 {
                let p = pm.pixel(x, y).unwrap();
                if (p.red(), p.green(), p.blue()) != (0, 0, 0) {
                    n += 1;
                }
            }
        }
        n
    }

    fn setup(signature: bool) -> (Episode, Timeline, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        for id in ["n01", "n02"] {
            let mut w =
                hound::WavWriter::create(dir.path().join(format!("{id}.wav")), spec).unwrap();
            for _ in 0..48000 {
                w.write_sample(0i16).unwrap();
            }
            w.finalize().unwrap();
        }
        let ep: Episode = serde_json::from_str(&format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
              "lines":[{{"id":"n01","narration":"하나"}},{{"id":"n02","narration":"둘"}}],
              "scenes":[{{"kind":"card","lines":["n01"],"heading":"가","signature":{signature}}},
                        {{"kind":"card","lines":["n02"],"heading":"나"}}]}}"#
        ))
        .unwrap();
        let tl = Timeline::build(&ep, dir.path()).unwrap();
        (ep, tl, dir)
    }

    fn draw_at(ep: &Episode, tl: &Timeline, t: f32) -> Pixmap {
        let theme = Theme::default();
        let page = PageNumber::new(ep, &theme).unwrap();
        let mut pm = Pixmap::new(1920, 1080).unwrap();
        pm.fill(tiny_skia::Color::from_rgba8(0, 0, 0, 255));
        let ctx = DrawCtx {
            t,
            frame: 0,
            span: (0.0, tl.total),
            size: (1920, 1080),
            theme: &theme,
            timeline: tl,
        };
        page.draw(&mut pm, &ctx, &mut Vec::new());
        pm
    }

    #[test]
    fn page_number_is_drawn_bottom_right_per_scene() {
        let (ep, tl, _d) = setup(false);
        let one = draw_at(&ep, &tl, tl.lines[0].start + 0.1);
        let two = draw_at(&ep, &tl, tl.lines[1].start + 0.1);
        assert!(corner_ink(&one) > 0, "no number on scene 1");
        assert!(corner_ink(&two) > 0, "no number on scene 2");
        assert_ne!(
            one.data(),
            two.data(),
            "each scene must have a different number"
        );
        let p = one.pixel(100, 100).unwrap();
        assert_eq!((p.red(), p.green(), p.blue()), (0, 0, 0));
    }

    #[test]
    fn page_number_is_hidden_during_signature() {
        let (ep, tl, _d) = setup(true);
        let (s, _) = tl.signature_span().expect("signature section");
        assert_eq!(corner_ink(&draw_at(&ep, &tl, s + 0.5)), 0);
        assert!(corner_ink(&draw_at(&ep, &tl, tl.lines[0].start + 0.1)) > 0);
    }
}
