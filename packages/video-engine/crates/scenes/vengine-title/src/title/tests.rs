use super::*;
use vengine_core::{Episode, Theme, Timeline};

/// On portrait screens, a long title wraps inside the 80px left and right margins.
#[test]
fn card_and_title_wrap_inside_tall_margins() {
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
    let long = "아주 긴 제목이 한 줄에 다 들어가지 않아서 반드시 여러 줄로 나뉘어야 하는 경우";
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"9:16","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"card","lines":["n01"],"heading":"{long}"}},
                    {{"kind":"title","text":"{long}","subtitle":"{long}"}}]}}"#
    ))
    .unwrap();
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    let theme = Theme::default();
    let size = (1080u32, 1920u32);
    let bg = theme.color.bg;
    for sc in &ep.scenes {
        let mut r: Box<dyn SceneRenderer> = if sc.kind == "card" {
            Box::new(Card::from_scene(sc).unwrap())
        } else {
            Box::new(Title::from_scene(sc).unwrap())
        };
        r.prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .unwrap();
        let span = tl.scene_span(sc);
        let mut pm = Pixmap::new(size.0, size.1).unwrap();
        r.draw(
            &mut pm,
            &DrawCtx {
                t: span.0 + 1.0,
                frame: 30,
                span,
                size,
                theme: &theme,
                timeline: &tl,
            },
        );
        let (mut inside, mut outside) = (0, 0);
        for y in 0..size.1 {
            for x in 0..size.0 {
                let p = pm.pixel(x, y).unwrap();
                let d = (p.red() as i32 - bg[0] as i32).abs()
                    + (p.green() as i32 - bg[1] as i32).abs()
                    + (p.blue() as i32 - bg[2] as i32).abs();
                if d > 12 {
                    if (80..1000).contains(&x) {
                        inside += 1
                    } else {
                        outside += 1
                    }
                }
            }
        }
        assert!(inside > 1000, "{}: no text was drawn", sc.kind);
        assert_eq!(
            outside, 0,
            "{}: text was drawn outside the margins",
            sc.kind
        );
    }
}

fn silent_dir() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 48000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(dir.path().join("n01.wav"), spec).unwrap();
    for _ in 0..48000 * 3 {
        w.write_sample(0i16).unwrap();
    }
    w.finalize().unwrap();
    dir
}

/// Quote card: large quotation mark + quote + speaker + source. All text is recorded, is 28px or more, and avoids the subtitles.
#[test]
fn card_quote_lays_out_above_caption_band() {
    let dir = silent_dir();
    for (aspect, size) in [("16:9", (1920u32, 1080u32)), ("9:16", (1080, 1920))] {
        let ep: Episode = serde_json::from_str(&format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
              "lines":[{{"id":"n01","narration":"가"}}],
              "scenes":[{{"kind":"card","lines":["n01"],
                "quote":{{"text":"법 앞에 모든 국민은 평등하며, 누구도 그 위에 설 수 없다는 원칙을 지키겠습니다","by":"홍길동 대법원장","source":"2026년 12월 1일 취임사"}}}}]}}"#
        ))
        .unwrap();
        let tl = Timeline::build(&ep, dir.path()).unwrap();
        let theme = Theme::default();
        let mut r = Card::from_scene(&ep.scenes[0]).unwrap();
        r.prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .unwrap();
        let span = tl.scene_span(&ep.scenes[0]);
        let mut pm = Pixmap::new(size.0, size.1).unwrap();
        let mut log = Vec::new();
        r.draw_logged(
            &mut pm,
            &DrawCtx {
                t: span.0 + 1.5,
                frame: 45,
                span,
                size,
                theme: &theme,
                timeline: &tl,
            },
            &mut log,
        );
        assert!(log.len() >= 3, "{aspect}: quote, speaker, source: {log:?}");
        assert!(
            log[0].px >= 48.0,
            "{aspect}: the quote is large: {:?}",
            log[0]
        );
        let (w, h) = (size.0 as f32, size.1 as f32);
        let cap = if w < h {
            (h * 0.62 - 140.0, h * 0.62 + 140.0)
        } else {
            (h - 260.0, h)
        };
        for b in &log {
            assert!(b.px >= 28.0, "{aspect}: {b:?}");
            assert!(
                b.x >= 79.0 && b.x + b.w <= w - 79.0,
                "{aspect}: outside the margins {b:?}"
            );
            assert!(
                b.y + b.h <= cap.0 || b.y >= cap.1,
                "{aspect}: overlaps the subtitle band {b:?}"
            );
        }
    }
}

#[test]
fn countdown_and_balance_change_over_the_scene() {
    let dir = silent_dir();
    for (aspect, extra) in [
        ("16:9", r#""countdown":{"style":"calendar","start":12}"#),
        ("9:16", r#""countdown":{"style":"clock","start":12}"#),
        (
            "16:9",
            r#""balance":{"left":{"label":"투자","weight":10},"right":{"label":"유지비","weight":40}}"#,
        ),
    ] {
        let ep: Episode = serde_json::from_str(&format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
            "lines":[{{"id":"n01","narration":"가"}}],
            "scenes":[{{"kind":"card","lines":["n01"],{extra}}}]}}"#
        ))
        .unwrap();
        let tl = Timeline::build(&ep, dir.path()).unwrap();
        let theme = Theme::default();
        let size = ep.format.aspect.size();
        let mut card = Card::from_scene(&ep.scenes[0]).unwrap();
        card.prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .unwrap();
        let span = tl.scene_span(&ep.scenes[0]);
        let draw = |t| {
            let mut pm = Pixmap::new(size.0, size.1).unwrap();
            let mut log = Vec::new();
            card.draw_logged(
                &mut pm,
                &DrawCtx {
                    t,
                    frame: 0,
                    span,
                    size,
                    theme: &theme,
                    timeline: &tl,
                },
                &mut log,
            );
            (pm, log)
        };
        let (early, first) = draw(span.0);
        let (late, last) = draw(span.0 + (span.1 - span.0) * 0.94);
        assert_ne!(early.data(), late.data());
        assert!(last.iter().all(|b| b.y + b.h < super::quote_bottom(size)));
        if extra.contains("balance") {
            assert_eq!(first.len(), 2);
            assert!((first[0].y - first[1].y).abs() < 0.1);
            assert!(last[1].y > last[0].y + 30.0);
        } else {
            assert_eq!(last.len(), 1);
            assert!(first[0].w > last[0].w * 1.5);
        }
    }
}

#[test]
fn countdown_marks_calendar_dates_and_stamps_the_stopped_clock() {
    let dir = silent_dir();
    for style in ["calendar_grid", "clock"] {
        let ep: Episode = serde_json::from_str(&format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
            "lines":[{{"id":"n01","narration":"가"}}],
            "scenes":[{{"kind":"card","lines":["n01"],"countdown":{{"style":"{style}","start":3}}}}]}}"#
        )).unwrap();
        let tl = Timeline::build(&ep, dir.path()).unwrap();
        let theme = Theme::default();
        let size = ep.format.aspect.size();
        let mut card = Card::from_scene(&ep.scenes[0]).unwrap();
        card.prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .unwrap();
        let span = tl.scene_span(&ep.scenes[0]);
        let (_, bottom, scale) = card.effect.as_ref().unwrap();
        let cx = size.0 as f32 * 0.5;
        let cy = (size.1 as f32 * 0.08 + bottom) * 0.5;
        let draw = |p| {
            let mut pm = Pixmap::new(size.0, size.1).unwrap();
            let t = span.0 + (span.1 - span.0) * p;
            card.draw(
                &mut pm,
                &DrawCtx {
                    t,
                    frame: 0,
                    span,
                    size,
                    theme: &theme,
                    timeline: &tl,
                },
            );
            pm
        };
        let has_accent = |pm: &Pixmap, x: f32, y: f32| {
            let (x, y) = ((cx + x * scale) as u32, (cy + y * scale) as u32);
            let pixel = pm.pixel(x, y).unwrap();
            [pixel.red(), pixel.green(), pixel.blue()] == theme.color.accent[..3]
        };
        let (early, mid, late) = (draw(0.0), draw(0.29), draw(0.96));
        if style == "calendar_grid" {
            assert!(!has_accent(&early, -192.0, 12.0));
            assert!(has_accent(&mid, -192.0, 12.0));
            assert!(!has_accent(&mid, -132.0, 12.0));
            assert!(has_accent(&late, -132.0, 12.0));
            assert!(!has_accent(&mid, 0.0, 25.0));
            assert!(has_accent(&late, 0.0, 25.0));
        } else {
            assert!(!has_accent(&mid, 148.0, 35.0));
            assert!(has_accent(&late, 148.0, 35.0));
        }
    }
}

#[test]
fn card_effects_validate_their_inputs() {
    for body in [
        serde_json::json!({"countdown":{"style":"timer","start":5}}),
        serde_json::json!({"countdown":{"style":"clock","start":0}}),
        serde_json::json!({"countdown":{"style":"calendar_grid","start":31}}),
        serde_json::json!({"balance":{"left":{"label":"투자","weight":-1},"right":{"label":"유지비","weight":2}}}),
        serde_json::json!({"balance":{"left":{"label":"투자","weight":0},"right":{"label":"유지비","weight":0}}}),
        serde_json::json!({"quote":{"text":"가"},"countdown":{"style":"clock","start":4}}),
    ] {
        assert!(!super::validate_card_body(&body).is_empty(), "{body}");
    }
}

#[test]
fn card_quote_requires_text() {
    let e = super::validate_card_body(&serde_json::json!({"quote": {"by": "누구"}}));
    assert!(e.iter().any(|m| m.contains("quote")), "{e:?}");
    let e = super::validate_card_body(&serde_json::json!({"quote": {"text": "가", "who": "누구"}}));
    assert!(e.iter().any(|m| m.contains("who")), "{e:?}");
    assert!(
        super::validate_card_body(
            &serde_json::json!({"quote": {"text": "가", "by": "나", "source": "다"}})
        )
        .is_empty()
    );
}
