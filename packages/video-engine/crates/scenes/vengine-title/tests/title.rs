use serde_json::json;
use vengine_core::Episode;
use vengine_title::{Card, Title, validate_card_body};

fn scene(body: &str) -> vengine_core::Scene {
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{body}]}}"#
    ))
    .unwrap();
    ep.scenes[0].clone()
}

#[test]
fn title_from_scene_ok() {
    let s = scene(r#"{"kind":"title","text":"제목"}"#);
    assert!(Title::from_scene(&s).is_ok());
}

#[test]
fn card_from_scene_ok() {
    let s = scene(r#"{"kind":"card","lines":["n01"],"quote":{"text":"가","by":"나"}}"#);
    assert!(Card::from_scene(&s).is_ok());
}

#[test]
fn card_body_validation_mentions_quote() {
    let e = validate_card_body(&json!({"quote":{"by":"누구"}}));
    assert!(e.iter().any(|m| m.contains("quote")), "{e:?}");
}

/// Prepares one card and draws the middle of the scene. `red.png` (red) can be used as the background photo.
fn draw_card(body: &str) -> tiny_skia::Pixmap {
    use vengine_core::SceneRenderer;
    let dir = tempfile::tempdir().unwrap();
    let audio = dir.path().join("audio");
    std::fs::create_dir_all(&audio).unwrap();
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 48000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(audio.join("n01.wav"), spec).unwrap();
    for _ in 0..48000 * 3 {
        w.write_sample(0i16).unwrap();
    }
    w.finalize().unwrap();
    let mut red = tiny_skia::Pixmap::new(40, 40).unwrap();
    red.fill(tiny_skia::Color::from_rgba8(255, 0, 0, 255));
    red.save_png(dir.path().join("red.png")).unwrap();
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"card","lines":["n01"]{body}}}]}}"#
    ))
    .unwrap();
    let tl = vengine_core::Timeline::build(&ep, &audio).unwrap();
    let theme = vengine_core::Theme::default();
    let size = ep.format.aspect.size();
    let mut card = Card::from_scene(&ep.scenes[0]).unwrap();
    card.prepare(&vengine_core::PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    })
    .unwrap();
    let mut pm = tiny_skia::Pixmap::new(size.0, size.1).unwrap();
    let t = tl.lines[0].start + 1.0;
    card.draw(
        &mut pm,
        &vengine_core::DrawCtx {
            t,
            frame: 0,
            span: tl.scene_span(&ep.scenes[0]),
            size,
            theme: &theme,
            timeline: &tl,
        },
    );
    pm
}

#[test]
fn card_backdrop_draws_dimmed_photo() {
    let bg = vengine_core::Theme::default().color.bg;
    let at = |pm: &tiny_skia::Pixmap| {
        pm.pixel(1800, 1000)
            .map(|c| [c.red(), c.green(), c.blue()])
            .unwrap()
    };
    assert_eq!(
        at(&draw_card("")),
        [bg[0], bg[1], bg[2]],
        "a card without a background shows the base color"
    );
    let p = at(&draw_card(
        r#","backdrop":{"file":"red.png","rights":"테스트"}"#,
    ));
    assert_ne!(p, [255, 0, 0], "blur and blending are applied");
    assert!(
        p[0] as i32 > bg[0] as i32 + 20,
        "the red component is larger than in the base color: {p:?} vs {bg:?}"
    );
}

#[test]
fn card_backdrop_without_rights_is_rejected() {
    let e = validate_card_body(&json!({"backdrop":{"file":"a.jpg"}}));
    assert!(e.iter().any(|m| m.contains("backdrop")), "{e:?}");
}
