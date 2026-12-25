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
/// 화면 오른쪽·아래 가장자리에서 띄우는 거리(px)
const MARGIN_X: f32 = 48.0;
const MARGIN_Y: f32 = 36.0;

/// 장면 번호 층. 검토본(16:9·9:16, 롱폼·쇼츠)의 화면 우측 하단에 `episode.json`의 장면 순서(1부터)를 그린다.
/// 사용자가 "3번 장면"처럼 수정 요청을 말하기 쉽게 하려는 표시다. 게시본(롱폼·쇼츠)에는 넣지 않는다:
pub struct PageNumber {
    te: Arc<TextEngine>,
    layouts: Vec<Layout>,
}

impl PageNumber {
    /// 회차 ep와 테마 theme에 맞춰 페이지 번호 층을 만든다.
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

    /// 우측 하단 모서리 영역에서 바탕(0,0,0)과 다른 픽셀 수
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
        assert!(corner_ink(&one) > 0, "1번 장면 번호가 없다");
        assert!(corner_ink(&two) > 0, "2번 장면 번호가 없다");
        assert_ne!(one.data(), two.data(), "장면마다 번호가 달라야 한다");
        let p = one.pixel(100, 100).unwrap();
        assert_eq!((p.red(), p.green(), p.blue()), (0, 0, 0));
    }

    #[test]
    fn page_number_is_hidden_during_signature() {
        let (ep, tl, _d) = setup(true);
        let (s, _) = tl.signature_span().expect("시그니처 구간");
        assert_eq!(corner_ink(&draw_at(&ep, &tl, s + 0.5)), 0);
        assert!(corner_ink(&draw_at(&ep, &tl, tl.lines[0].start + 0.1)) > 0);
    }
}
