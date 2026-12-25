use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use tiny_skia::{Paint, Pixmap, Rect, Transform};
use vengine_core::{Aspect, BoxKind, DrawCtx, Episode, Ink, Line, Overlay, TextBox, Theme};
use vengine_text::{Align, Layout, Run, Shadow, TextEngine, Weight};

use vengine_text::engine_for;

type Result<T> = std::result::Result<T, vengine_core::Error>;

const CAPTION_PX: f32 = 54.0;
const CAPTION_WEIGHT: Weight = Weight::SemiBold;
/// 자막 글자 그림자: 아래로 3px, 6px 번짐, 검정 80%
const SHADOW: Shadow = Shadow {
    dx: 0.0,
    dy: 3.0,
    blur: 6.0,
    opacity: 0.8,
};
/// 강조(`y`) 구간 밑줄: baseline 아래 간격(글자 크기 비율)과 두께(px)
const UNDERLINE_GAP: f32 = 0.14;
const UNDERLINE_H: f32 = 5.0;
/// 자막 뒤 어둡게 하는 띠: 가장 진한 곳의 검정 불투명도와 위아래로 옅어지는 길이(px)
const BAND_ALPHA: f32 = 0.55;
const BAND_FADE: f32 = 150.0;
/// 자막 배경 상자(footage 장면의 `caption_box`): 글자 둘레 여백(글자 크기 비율)과 불투명도
const BOX_PAD: f32 = 0.4;
const BOX_ALPHA: u8 = 230;
/// 화자 이름표(대화형 회차): 글자 크기, 좌우·위아래 여백, 자막과의 간격(px, 1080p 기준)
const TAG_PX: f32 = 34.0;
const TAG_PAD_X: f32 = 16.0;
const TAG_PAD_Y: f32 = 6.0;
const TAG_GAP: f32 = 14.0;
/// `color`가 없는 화자의 이름표 색. 대본에 처음 나오는 순서로 첫 화자는 테마 강조색, 이후는 이 순서다.
const TAG_COLORS: [[u8; 4]; 3] = [
    [0x8F, 0xC1, 0xE3, 255],
    [0x9C, 0xD3, 0x9A, 255],
    [0xE8, 0xA3, 0xC4, 255],
];

/// 현재 문장의 자막을 그리는 층. 레이아웃은 문장마다 한 번만 계산한다.
pub struct Caption {
    te: Arc<TextEngine>,
    layouts: HashMap<String, Layout>,
    gap: f32,
    tall: bool,
    /// 자막 뒤에 테마 배경 상자를 깔 문장 id(`caption_box: true`인 footage·image 장면의 문장).
    /// 원본 영상에 박힌 글자와 우리 자막이 겹쳐 읽기 어려운 것을 막는다.
    boxed: HashSet<String>,
    /// 문장 id → 화자 이름표(레이아웃, 바탕색). 대화형 회차(`speakers`)만 채운다.
    tags: HashMap<String, (Layout, [u8; 4])>,
    /// 문장 id → 밑줄을 그을 색 구간 순번(caption의 `y` 조각). 글자는 기본색으로 그리고 강조색 밑줄을 긋는다.
    underlines: HashMap<String, Vec<usize>>,
}

/// 자막 색 조각과 밑줄 구간. caption의 강조(`y`) 조각은 기본 글자색으로 바꾸고 그 순번을 돌려준다.
/// 질문 문장의 질문색(caption 없는 문장)은 그대로 둔다.
fn caption_runs(l: &Line, theme: &Theme) -> (Vec<Run>, Vec<usize>) {
    let mut runs = line_runs(l, theme);
    let mut under = Vec::new();
    for (i, (_, ink)) in l.caption.iter().enumerate() {
        if *ink == Ink::Y {
            runs[i].color = theme.color.ink;
            under.push(i);
        }
    }
    (runs, under)
}

/// 화자 id → 이름표 바탕색. `color`가 있으면 그것, 없으면 대본에 처음 나오는 순서로 강조색 → `TAG_COLORS`.
fn speaker_colors(ep: &Episode, theme: &Theme) -> HashMap<String, [u8; 4]> {
    let mut out = HashMap::new();
    let mut auto = 0usize;
    for l in &ep.lines {
        let Some(id) = &l.speaker else { continue };
        if out.contains_key(id) {
            continue;
        }
        let Some(sp) = ep.speakers.get(id) else {
            continue;
        };
        let c = match sp.color.as_deref().and_then(vengine_core::draw::parse_hex) {
            Some(c) => c,
            None => {
                let c = if auto == 0 {
                    theme.color.accent
                } else {
                    TAG_COLORS[(auto - 1) % TAG_COLORS.len()]
                };
                auto += 1;
                c
            }
        };
        out.insert(id.clone(), c);
    }
    out
}

fn ink_color(theme: &Theme, ink: Ink) -> [u8; 4] {
    match ink {
        Ink::W => theme.color.ink,
        Ink::Y => theme.color.accent,
        Ink::R => [0xD6, 0x34, 0x3C, 255],
        Ink::G => theme.color.muted,
    }
}

/// 문장 자막의 색 조각. caption을 직접 쓴 문장은 그대로, 없으면 narration 한 조각을 기본색으로 그린다.
/// 질문 문장(`question`)의 기본색은 질문색(테마 `caption.question`, 없으면 강조색 `y`)이다.
fn line_runs(l: &Line, theme: &Theme) -> Vec<Run> {
    if l.caption.is_empty() {
        let color = match l.question {
            Some(_) => theme
                .caption
                .question
                .unwrap_or_else(|| ink_color(theme, Ink::Y)),
            None => theme.color.ink,
        };
        vec![Run {
            text: l.narration.clone(),
            color,
        }]
    } else {
        l.caption
            .iter()
            .map(|(t, ink)| Run {
                text: t.clone(),
                color: ink_color(theme, *ink),
            })
            .collect()
    }
}

/// 이 평균 상대 휘도보다 밝은 자리 위에서는 자막 배경 상자를 자동으로 깐다.
const LIGHT_LUMA: f32 = 0.5;

fn lin(c: u8) -> f32 {
    let v = c as f32 / 255.0;
    if v <= 0.04045 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

/// WCAG 상대 휘도
pub(crate) fn luminance(c: [u8; 3]) -> f32 {
    0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
}

/// 자막 자리(상자 x, y, 폭, 높이)에 이미 그려진 화면의 평균 상대 휘도
fn band_luminance(pm: &Pixmap, x: f32, y: f32, w: f32, h: f32) -> f32 {
    let (x0, y0) = (x.max(0.0) as u32, y.max(0.0) as u32);
    let (x1, y1) = (
        ((x + w) as u32).min(pm.width()),
        ((y + h) as u32).min(pm.height()),
    );
    let (mut sum, mut n) = (0.0, 0u32);
    for py in (y0..y1).step_by(6) {
        for px in (x0..x1).step_by(6) {
            if let Some(p) = pm.pixel(px, py) {
                sum += luminance([p.red(), p.green(), p.blue()]);
                n += 1;
            }
        }
    }
    if n == 0 { 0.0 } else { sum / n as f32 }
}

impl Caption {
    /// 회차 ep와 테마 theme에 맞춰 자막 층을 만든다.
    pub fn new(ep: &Episode, theme: &Theme) -> Result<Self> {
        let te = engine_for(theme)?;
        let size = ep.format.aspect.size();
        let tall = ep.format.aspect == Aspect::Tall;
        let max_w = size.0 as f32 - if tall { 160.0 } else { 240.0 };
        let mut layouts = HashMap::new();
        let mut underlines = HashMap::new();
        let embedded: std::collections::HashSet<_> = ep
            .scenes
            .iter()
            .filter(|s| {
                s.kind == "footage"
                    && s.body.get("embedded_captions").and_then(|v| v.as_bool()) == Some(true)
            })
            .flat_map(|s| s.lines.iter())
            .collect();
        for l in &ep.lines {
            if embedded.contains(&l.id) {
                continue;
            }
            let (runs, under) = caption_runs(l, theme);
            layouts.insert(
                l.id.clone(),
                te.layout(&runs, CAPTION_PX, CAPTION_WEIGHT, max_w),
            );
            if !under.is_empty() {
                underlines.insert(l.id.clone(), under);
            }
        }
        let boxed = ep
            .scenes
            .iter()
            .filter(|s| {
                (s.kind == "footage" || s.kind == "image")
                    && s.body.get("caption_box").and_then(|v| v.as_bool()) == Some(true)
            })
            .flat_map(|s| s.lines.iter().cloned())
            .collect();
        let colors = speaker_colors(ep, theme);
        let mut tags = HashMap::new();
        for l in &ep.lines {
            let Some(id) = &l.speaker else { continue };
            let (Some(sp), Some(bg)) = (ep.speakers.get(id), colors.get(id)) else {
                continue;
            };
            let lay = te.layout(
                &[Run {
                    text: sp.name.clone(),
                    color: theme.color.bg,
                }],
                TAG_PX,
                Weight::Bold,
                max_w,
            );
            tags.insert(l.id.clone(), (lay, *bg));
        }
        Ok(Caption {
            te,
            layouts,
            gap: ep.timing.added_gap(),
            tall,
            boxed,
            tags,
            underlines,
        })
    }
}

impl Overlay for Caption {
    /// ctx의 현재 프레임 위에 오버레이를 그리고 pm에 표시한 글자의 위치를 log에 남긴다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let Some(span) = ctx
            .timeline
            .lines
            .iter()
            .find(|s| ctx.t >= s.start && ctx.t < s.end + self.gap * 0.6)
        else {
            return;
        };
        let Some(layout) = self.layouts.get(&span.id) else {
            return;
        };
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let y = if self.tall {
            h * 0.62 - layout.height / 2.0
        } else {
            h - 80.0 - layout.height
        };
        let light = band_luminance(
            pm,
            w / 2.0 - layout.width / 2.0,
            y,
            layout.width,
            layout.height,
        ) > LIGHT_LUMA;
        let boxed = light || self.boxed.contains(&span.id);
        if !boxed {
            let top = y - BAND_FADE;
            let bottom = if self.tall {
                y + layout.height + BAND_FADE
            } else {
                h
            };
            dark_band(
                pm,
                top,
                bottom,
                y + layout.height * 0.3,
                if self.tall {
                    y + layout.height * 0.7
                } else {
                    h
                },
            );
        }
        if boxed {
            let pad = CAPTION_PX * BOX_PAD;
            let bg = ctx.theme.color.bg;
            if let Some(r) = Rect::from_xywh(
                w / 2.0 - layout.width / 2.0 - pad,
                y - pad,
                layout.width + 2.0 * pad,
                layout.height + 2.0 * pad,
            ) {
                let mut paint = Paint::default();
                paint.set_color_rgba8(bg[0], bg[1], bg[2], BOX_ALPHA);
                pm.fill_rect(r, &paint, Transform::identity(), None);
            }
        }
        if let Some((tag, bg)) = self.tags.get(&span.id) {
            let (tw, th) = (tag.width + 2.0 * TAG_PAD_X, tag.height + 2.0 * TAG_PAD_Y);
            let (tx, ty) = (w / 2.0 - tw / 2.0, y - TAG_GAP - th);
            if let Some(r) = Rect::from_xywh(tx, ty, tw, th) {
                let mut paint = Paint::default();
                paint.set_color_rgba8(bg[0], bg[1], bg[2], 255);
                pm.fill_rect(r, &paint, Transform::identity(), None);
            }
            let mut tb = self
                .te
                .draw(pm, tag, w / 2.0, ty + TAG_PAD_Y, Align::Center, 1.0, 0.0);
            tb.frame = ctx.frame;
            tb.kind = BoxKind::Caption;
            log.push(tb);
        }
        let mut tb = self
            .te
            .draw_shadowed(pm, layout, w / 2.0, y, Align::Center, 1.0, SHADOW);
        if let Some(under) = self.underlines.get(&span.id) {
            let acc = ctx.theme.color.accent;
            let left = w / 2.0 - layout.width / 2.0;
            for s in layout
                .run_spans(Align::Center)
                .into_iter()
                .filter(|s| under.contains(&s.run))
            {
                let uy = y + s.baseline + CAPTION_PX * UNDERLINE_GAP;
                for (dy, c) in [(2.0, [0, 0, 0, 110]), (0.0, acc)] {
                    if let Some(r) = Rect::from_xywh(left + s.x0, uy + dy, s.x1 - s.x0, UNDERLINE_H)
                    {
                        let mut paint = Paint::default();
                        paint.set_color_rgba8(c[0], c[1], c[2], c[3]);
                        pm.fill_rect(r, &paint, Transform::identity(), None);
                    }
                }
            }
        }
        tb.frame = ctx.frame;
        tb.kind = BoxKind::Caption;
        log.push(tb);
    }
}

/// 화면 폭 전체에 [top, bottom] 세로 띠를 검정으로 깐다. [full0, full1]은 가장 진하고 그 밖은 끝으로 갈수록 옅어진다.
fn dark_band(pm: &mut Pixmap, top: f32, bottom: f32, full0: f32, full1: f32) {
    let span = (bottom - top).max(1.0);
    let pos = |v: f32| ((v - top) / span).clamp(0.0, 1.0);
    let tail = full1 >= bottom;
    vengine_core::draw::black_band(
        pm,
        top,
        bottom,
        &[
            (0., 0.),
            ((pos(top) + pos(full0)) / 2., BAND_ALPHA * 0.45),
            (pos(full0), BAND_ALPHA),
            (pos(full1), BAND_ALPHA),
            (
                (pos(full1) + 1.) / 2.,
                if tail { BAND_ALPHA } else { BAND_ALPHA * 0.45 },
            ),
            (1., if tail { BAND_ALPHA } else { 0. }),
        ],
    );
}

#[cfg(test)]
mod tests {
    use super::*;
    use vengine_core::Timeline;

    fn draw_with(caption_box: bool, base: u8) -> ((Pixmap, f32), Theme) {
        draw_scene(
            &format!(
                r#""kind":"footage","clip":"a.mp4","in":0,"out":1,"rights":"자체","caption_box":{caption_box}"#
            ),
            base,
        )
    }

    /// `scene`은 장면 객체 안쪽(문장 n01 하나를 맡는다)
    fn draw_scene(scene: &str, base: u8) -> ((Pixmap, f32), Theme) {
        let dir = tempfile::tempdir().unwrap();
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w = hound::WavWriter::create(dir.path().join("n01.wav"), spec).unwrap();
        for _ in 0..48000 {
            w.write_sample(0i16).unwrap();
        }
        w.finalize().unwrap();
        let ep: Episode = serde_json::from_str(&format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
              "lines":[{{"id":"n01","narration":"자막 상자 시험"}}],
              "scenes":[{{"lines":["n01"],{scene}}}]}}"#
        ))
        .unwrap();
        let tl = Timeline::build(&ep, dir.path()).unwrap();
        let theme = Theme::default();
        let cap = Caption::new(&ep, &theme).unwrap();
        let mut pm = Pixmap::new(1920, 1080).unwrap();
        pm.fill(tiny_skia::Color::from_rgba8(base, base, base, 255));
        let t = tl.lines[0].start + 0.1;
        let ctx = DrawCtx {
            t,
            frame: 0,
            span: (0.0, tl.total),
            size: (1920, 1080),
            theme: &theme,
            timeline: &tl,
        };
        cap.draw(&mut pm, &ctx, &mut Vec::new());
        let h = cap.layouts["n01"].height;
        ((pm, h), theme)
    }

    #[test]
    fn speaker_tag_is_drawn_above_caption_in_speaker_color() {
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
        let ep: Episode = serde_json::from_str(
            r##"{"channel":"채널 다","format":{"aspect":"16:9","fps":30},
              "speakers":{"host":{"name":"진행"},"guest":{"name":"해설","color":"#112233"}},
              "lines":[{"id":"n01","narration":"질문입니다","speaker":"host"},{"id":"n02","narration":"답입니다","speaker":"guest"}],
              "scenes":[{"kind":"card","lines":["n01","n02"]}]}"##,
        )
        .unwrap();
        let tl = Timeline::build(&ep, dir.path()).unwrap();
        let theme = Theme::default();
        let cap = Caption::new(&ep, &theme).unwrap();
        assert_eq!(cap.tags["n01"].1, theme.color.accent);
        assert_eq!(cap.tags["n02"].1, [0x11, 0x22, 0x33, 255]);
        let mut pm = Pixmap::new(1920, 1080).unwrap();
        pm.fill(tiny_skia::Color::from_rgba8(0, 0, 0, 255));
        let ctx = DrawCtx {
            t: tl.lines[1].start + 0.1,
            frame: 0,
            span: (0.0, tl.total),
            size: (1920, 1080),
            theme: &theme,
            timeline: &tl,
        };
        let mut log = Vec::new();
        cap.draw(&mut pm, &ctx, &mut log);
        assert_eq!(log.len(), 2, "이름표와 자막 두 상자");
        let (tag, cap_box) = (&log[0], &log[1]);
        assert!(tag.y + tag.h <= cap_box.y, "이름표가 자막 위에 있다");
        let p = pm
            .pixel(
                (tag.x - TAG_PAD_X / 2.0) as u32,
                (tag.y + tag.h / 2.0) as u32,
            )
            .unwrap();
        assert_eq!((p.red(), p.green(), p.blue()), (0x11, 0x22, 0x33));
    }

    #[test]
    fn single_narrator_episode_has_no_speaker_tags() {
        let ep: Episode = serde_json::from_str(
            r#"{"channel":"채널 다","format":{"aspect":"16:9","fps":30},"lines":[{"id":"n01","narration":"하나"}],"scenes":[]}"#,
        )
        .unwrap();
        assert!(
            Caption::new(&ep, &Theme::default())
                .unwrap()
                .tags
                .is_empty()
        );
    }

    #[test]
    fn question_line_without_caption_is_one_question_colored_run() {
        let l: Line =
            serde_json::from_str(r#"{"id":"n01","narration":"왜 지금인가?","question":"sub"}"#)
                .unwrap();
        let mut theme = Theme::default();
        let runs = line_runs(&l, &theme);
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0].text, "왜 지금인가?");
        assert_eq!(
            runs[0].color, theme.color.accent,
            "질문색이 없으면 y(강조색)"
        );
        theme.caption.question = Some([1, 2, 3, 255]);
        assert_eq!(line_runs(&l, &theme)[0].color, [1, 2, 3, 255]);
        let l: Line = serde_json::from_str(
            r#"{"id":"n01","narration":"왜?","question":"main","caption":[["왜","w"],["?","r"]]}"#,
        )
        .unwrap();
        let runs = line_runs(&l, &theme);
        assert_eq!(runs.len(), 2);
        assert_eq!(runs[0].color, theme.color.ink);
        let l: Line = serde_json::from_str(r#"{"id":"n02","narration":"답이다."}"#).unwrap();
        assert_eq!(line_runs(&l, &theme)[0].color, theme.color.ink);
    }

    #[test]
    fn caption_box_draws_theme_bg_behind_caption() {
        let (plain, _) = draw_with(false, 0);
        let (x, y) = (960, 1080 - 80 - plain.1 as u32 - 8);
        let plain = plain.0;
        let p = plain.pixel(x, y).unwrap();
        assert_eq!((p.red(), p.green(), p.blue()), (0, 0, 0));
        let ((boxed, _), theme) = draw_with(true, 0);
        let p = boxed.pixel(x, y).unwrap();
        let bg = theme.color.bg;
        for (got, b) in [p.red(), p.green(), p.blue()].into_iter().zip(bg) {
            let want = b as f32 * 0.8;
            assert!((got as f32 - want).abs() <= 3.0, "{got} vs {want}");
        }
    }

    fn contrast(a: [u8; 3], b: [u8; 3]) -> f32 {
        let (la, lb) = (luminance(a), luminance(b));
        (la.max(lb) + 0.05) / (la.min(lb) + 0.05)
    }

    #[test]
    fn caption_is_legible_on_light_background() {
        let ((pm, h), theme) = draw_with(false, 247);
        let (x, y) = (960, 1080 - 80 - h as u32 - 8);
        let p = pm.pixel(x, y).unwrap();
        let behind = [p.red(), p.green(), p.blue()];
        assert_ne!(behind, [247, 247, 247], "상자가 깔리지 않았다");
        let ink = [theme.color.ink[0], theme.color.ink[1], theme.color.ink[2]];
        let c = contrast(ink, behind);
        assert!(c >= 4.5, "대비 {c}");
        let acc = [
            theme.color.accent[0],
            theme.color.accent[1],
            theme.color.accent[2],
        ];
        assert!(contrast(acc, behind) >= 4.5, "강조색 대비");
    }

    #[test]
    fn caption_on_dark_background_gets_no_auto_box() {
        let ((pm, h), _) = draw_with(false, 30);
        let p = pm.pixel(960, 1080 - 80 - h as u32 - 8).unwrap();
        assert!(p.red() == p.green() && p.green() == p.blue(), "{p:?}");
        assert!(p.red() < 30, "자막 뒤가 어두워진다: {p:?}");
        let p = pm.pixel(960, 1080 - 80 - h as u32 - 200).unwrap();
        assert_eq!((p.red(), p.green(), p.blue()), (30, 30, 30));
    }

    #[test]
    fn emphasis_is_ink_text_with_accent_underline() {
        let l: Line = serde_json::from_str(
            r#"{"id":"n01","narration":"가 나","caption":[["가 ","w"],["나","y"]]}"#,
        )
        .unwrap();
        let theme = Theme::default();
        let (runs, under) = caption_runs(&l, &theme);
        assert_eq!(under, vec![1]);
        assert_eq!(runs[1].color, theme.color.ink, "강조 글자는 기본색");
        let te = engine_for(&theme).unwrap();
        let lay = te.layout(&runs, CAPTION_PX, CAPTION_WEIGHT, 1600.0);
        let spans = lay.run_spans(Align::Center);
        let s = spans.iter().find(|s| s.run == 1).unwrap();
        let first = spans.iter().find(|s| s.run == 0).unwrap();
        assert!(s.x0 > first.x1, "공백 뒤 구간: {spans:?}");
        assert!(s.x1 <= lay.width + 0.5);
    }

    #[test]
    fn image_scene_caption_box_is_honored() {
        let ((pm, h), theme) = draw_scene(
            r#""kind":"image","file":"a.png","rights":"자체","caption_box":true"#,
            0,
        );
        let p = pm.pixel(960, 1080 - 80 - h as u32 - 8).unwrap();
        let bg = theme.color.bg;
        assert!((p.blue() as f32 - bg[2] as f32 * 0.8).abs() <= 3.0, "{p:?}");
    }
}
