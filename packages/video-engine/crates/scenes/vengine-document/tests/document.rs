use std::path::Path;

use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Episode, Error, PrepareCtx, SceneRenderer, TextBox, Theme, Timeline};
use vengine_document::{DocumentScene, validate_body};

fn write_wav(path: &Path, secs: f32) {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 48000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(path, spec).unwrap();
    for _ in 0..(48000.0 * secs) as usize {
        w.write_sample(0i16).unwrap();
    }
    w.finalize().unwrap();
}

/// A portrait page image with black horizontal lines (standing in for text) on white
fn write_page(path: &Path) {
    let img = image::RgbImage::from_fn(800, 1100, |_, y| {
        if y > 100 && y % 40 < 14 {
            image::Rgb([20, 20, 20])
        } else {
            image::Rgb([250, 250, 250])
        }
    });
    img.save(path).unwrap();
}

const PAPER: &str = r#""paper":{"title":"대법원장 입장문","meta":"2026년 12월 1일 · 대법원 공보관실",
  "paragraphs":["오늘 국회의 탄핵소추 의결에 대하여 깊은 유감을 표합니다.",
                "사법부는 어떤 상황에서도 헌법 질서를 지키는 것을 최우선으로 삼아 왔으며, 앞으로도 그 원칙은 흔들리지 않을 것입니다.",
                "국민 여러분께서 사법부를 믿고 지켜봐 주시기를 부탁드립니다."]}"#;

struct Fx {
    _dir: tempfile::TempDir,
    scene: Result<DocumentScene, Error>,
    tl: Timeline,
    ep: Episode,
    theme: Theme,
    size: (u32, u32),
}

fn fx_in(aspect: &str, body: &str) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 4.0);
    write_wav(&dir.path().join("audio/n02.wav"), 4.0);
    write_page(&dir.path().join("page.png"));
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}},{{"id":"n02","narration":"나"}}],
          "scenes":[{{"kind":"document","lines":["n01","n02"],{body}}}]}}"#
    );
    let ep: Episode = serde_json::from_str(&ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let size = ep.format.aspect.size();
    let mut sc = DocumentScene::from_scene(&ep.scenes[0]).unwrap();
    let scene = sc
        .prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .map(|_| sc);
    Fx {
        _dir: dir,
        scene,
        tl,
        ep,
        theme,
        size,
    }
}

fn fx(body: &str) -> Fx {
    fx_in("16:9", body)
}

impl Fx {
    fn draw(&self, t: f32) -> (Pixmap, Vec<TextBox>) {
        let sc = self
            .scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed: {e}"));
        let span = self.tl.scene_span(&self.ep.scenes[0]);
        let mut pm = Pixmap::new(self.size.0, self.size.1).unwrap();
        let mut log = Vec::new();
        sc.draw_logged(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span,
                size: self.size,
                theme: &self.theme,
                timeline: &self.tl,
            },
            &mut log,
        );
        (pm, log)
    }
    /// Time relative to the start of n01
    fn t(&self, off: f32) -> f32 {
        self.tl.lines[0].start + off
    }
    /// Bottom of the stage that avoids the subtitles (and the top for 9:16)
    fn stage(&self) -> (f32, f32) {
        let (w, h) = (self.size.0 as f32, self.size.1 as f32);
        if w < h {
            (140.0, h * 0.62 - 150.0)
        } else {
            (0.0, h - 250.0)
        }
    }
}

fn px(pm: &Pixmap, x: u32, y: u32) -> [u8; 3] {
    let c = pm.pixel(x, y).unwrap();
    [c.red(), c.green(), c.blue()]
}

fn lum(c: [u8; 3]) -> i32 {
    c.iter().map(|v| *v as i32).sum::<i32>() / 3
}

/// Box of the pixels that changed between two frames (x0, y0, x1, y1). None when there are none.
fn diff_box(a: &Pixmap, b: &Pixmap) -> Option<(u32, u32, u32, u32)> {
    let mut bb: Option<(u32, u32, u32, u32)> = None;
    for y in 0..a.height() {
        for x in 0..a.width() {
            let (p, q) = (px(a, x, y), px(b, x, y));
            if p.iter()
                .zip(q)
                .map(|(u, v)| (*u as i32 - v as i32).abs())
                .sum::<i32>()
                > 30
            {
                bb = Some(match bb {
                    None => (x, y, x, y),
                    Some((x0, y0, x1, y1)) => (x0.min(x), y0.min(y), x1.max(x), y1.max(y)),
                });
            }
        }
    }
    bb
}

fn overlap(a: &TextBox, b: &TextBox) -> bool {
    vengine_core::boxes_overlap(a, b)
}

#[test]
fn paper_page_text_is_logged_28px_and_stays_out_of_caption_band() {
    for aspect in ["16:9", "9:16"] {
        let f = fx_in(aspect, PAPER);
        let (pm, log) = f.draw(f.t(1.0));
        assert!(
            log.len() >= 5,
            "{aspect}: title, meta and paragraph lines must be recorded: {}",
            log.len()
        );
        let (top, bottom) = f.stage();
        for b in &log {
            assert!(b.px >= 28.0, "{aspect}: {b:?}");
            assert!(
                b.y >= top - 0.5 && b.y + b.h <= bottom + 0.5,
                "{aspect}: outside the stage {b:?}"
            );
            assert!(
                b.x >= 0.0 && b.x + b.w <= f.size.0 as f32,
                "{aspect}: {b:?}"
            );
        }
        let c = px(&pm, f.size.0 / 2, (top + 60.0) as u32);
        assert!(lum(c) > 200, "{aspect}: paper color {c:?}");
    }
}

#[test]
fn paper_in_tall_frame_fits_width() {
    let f = fx_in("9:16", PAPER);
    let (pm, _) = f.draw(f.t(1.0));
    let y = 400;
    assert!(lum(px(&pm, 60, y)) > 200, "{:?}", px(&pm, 60, y));
    assert!(lum(px(&pm, 1020, y)) > 200);
    assert!(lum(px(&pm, 10, y)) < 120, "{:?}", px(&pm, 10, y));
}

#[test]
fn focus_dims_outside_region_then_lifts() {
    let f = fx(r#""file":"page.png","rights":"자체 제작",
        "focus":[{"at":"n01.start+1","until":"n02.start","x":0.1,"y":0.4,"w":0.8,"h":0.2}]"#);
    let (before, _) = f.draw(f.t(0.5));
    let (during, _) = f.draw(f.t(2.0));
    let (after, _) = f.draw(f.tl.lines[1].start + 1.0);
    let (cx, inside_y, outside_y) = (960, 415, 163);
    let d = |a: &Pixmap, b: &Pixmap, y| lum(px(a, cx, y)) - lum(px(b, cx, y));
    assert!(
        d(&before, &during, outside_y) > 60,
        "outside the area gets darker"
    );
    assert!(
        d(&before, &during, inside_y).abs() < 10,
        "inside the area is unchanged"
    );
    assert!(
        d(&before, &after, outside_y).abs() < 10,
        "back to normal after until"
    );
}

#[test]
fn highlight_phrase_sweeps_left_to_right() {
    let body = format!(
        r#"{PAPER},"highlight":[{{"at":"n01.start+1","dur":1.0,"text":"헌법 질서를 지키는 것"}}]"#
    );
    let f = fx(&body);
    let (before, _) = f.draw(f.t(0.5));
    let (mid, _) = f.draw(f.t(1.5));
    let (end, _) = f.draw(f.t(2.5));
    let full = diff_box(&before, &end).expect("the highlighter must be drawn");
    let half = diff_box(&before, &mid).expect("part of it must be drawn midway too");
    assert_eq!(full.0, half.0, "starts from the left");
    assert!(
        half.2 + 40 < full.2,
        "does not reach the right end midway: {half:?} {full:?}"
    );
    let w = full.2 - full.0;
    assert!(w > 150 && w < 700, "about as wide as the phrase: {full:?}");
}

#[test]
fn highlight_by_char_range_matches_phrase() {
    let para = "사법부는 어떤 상황에서도 헌법 질서를 지키는 것을 최우선으로 삼아 왔으며, 앞으로도 그 원칙은 흔들리지 않을 것입니다.";
    let from = para
        .chars()
        .collect::<String>()
        .find("헌법")
        .map(|b| para[..b].chars().count())
        .unwrap();
    let to = from + "헌법 질서를 지키는 것".chars().count();
    let a = fx(&format!(
        r#"{PAPER},"highlight":[{{"at":"n01.start","dur":0.2,"text":"헌법 질서를 지키는 것"}}]"#
    ));
    let b = fx(&format!(
        r#"{PAPER},"highlight":[{{"at":"n01.start","dur":0.2,"para":1,"from_char":{from},"to_char":{to}}}]"#
    ));
    let plain = fx(PAPER);
    let t = a.t(1.0);
    let base = plain.draw(t).0;
    assert_eq!(diff_box(&base, &a.draw(t).0), diff_box(&base, &b.draw(t).0));
}

#[test]
fn camera_zooms_page_and_logged_text_grows() {
    let body = format!(
        r#"{PAPER},"camera":[{{"at":"n01.start+1","x":0.5,"y":0.45,"zoom":2.0,"dur":0.5}}]"#
    );
    let f = fx(&body);
    let (_, before) = f.draw(f.t(0.5));
    let (_, after) = f.draw(f.t(2.5));
    let max = |l: &[TextBox]| l.iter().map(|b| b.px).fold(0.0, f32::max);
    let min = |l: &[TextBox]| l.iter().map(|b| b.px).fold(f32::MAX, f32::min);
    assert!(min(&before) >= 28.0);
    assert!(
        min(&after) >= 56.0,
        "text doubles after zooming: {}",
        min(&after)
    );
    assert!(max(&after) >= max(&before));
    let (top, bottom) = f.stage();
    for b in &after {
        assert!(
            b.y >= top - 0.5 && b.y + b.h <= bottom + 0.5 && b.x >= -0.5 && b.x + b.w <= 1920.5,
            "outside the stage: {b:?}"
        );
    }
}

#[test]
fn quote_panel_shows_original_and_translation_without_collisions() {
    for aspect in ["16:9", "9:16"] {
        let body = format!(
            r#"{PAPER},"quote":[{{"at":"n01.start+1","until":"n02.start+2","original":"The judiciary shall uphold the constitutional order above all.","translation":"사법부는 무엇보다 헌법 질서를 지켜야 한다."}}]"#
        );
        let f = fx_in(aspect, &body);
        let (_, before) = f.draw(f.t(0.5));
        let (_, during) = f.draw(f.t(2.5));
        let (_, after) = f.draw(f.tl.lines[1].start + 3.0);
        assert!(during.len() >= 2, "{aspect}");
        let new: Vec<&TextBox> = during
            .iter()
            .filter(|b| {
                !before
                    .iter()
                    .any(|a| (a.x - b.x).abs() < 0.5 && (a.y - b.y).abs() < 0.5)
            })
            .collect();
        assert!(
            new.len() >= 2,
            "{aspect}: original and translation boxes {new:?}"
        );
        let (w, h) = (f.size.0 as f32, f.size.1 as f32);
        let cap = if w < h {
            (h * 0.62 - 140.0, h * 0.62 + 140.0)
        } else {
            (h - 240.0, h)
        };
        for b in &during {
            assert!(b.px >= 28.0, "{aspect}: {b:?}");
            assert!(
                b.y + b.h <= cap.0 || b.y >= cap.1,
                "{aspect}: overlaps the subtitle band {b:?}"
            );
        }
        for (i, a) in during.iter().enumerate() {
            for b in &during[i + 1..] {
                assert!(
                    !overlap(a, b),
                    "{aspect}: page text behind the panel is not recorded {a:?} {b:?}"
                );
            }
        }
        assert_eq!(
            after.len(),
            before.len(),
            "{aspect}: the panel disappears after until"
        );
    }
}

#[test]
fn image_page_in_tall_frame_fits_width_and_starts_at_top() {
    let f = fx_in("9:16", r#""file":"page.png","rights":"자체 제작""#);
    let (pm, log) = f.draw(f.t(1.0));
    assert!(log.is_empty());
    assert!(lum(px(&pm, 60, 220)) > 200, "{:?}", px(&pm, 60, 220));
    assert!(lum(px(&pm, 60, 160)) < 120, "{:?}", px(&pm, 60, 160));
    assert!(lum(px(&pm, 10, 400)) < 120);
}

#[test]
fn validation_names_the_field() {
    let p: serde_json::Value = serde_json::from_str(&format!("{{{PAPER}}}")).unwrap();
    let with = |extra: serde_json::Value| {
        let mut b = p.clone();
        for (k, v) in extra.as_object().unwrap() {
            b[k] = v.clone();
        }
        validate_body("document", &b)
            .iter()
            .map(|e| e.to_string())
            .collect::<Vec<_>>()
            .join(" | ")
    };
    assert_eq!(with(serde_json::json!({})), "");
    assert!(
        with(serde_json::json!({"highlight":[{"at":1,"text":"없는 구절"}]}))
            .contains("highlight[0].text")
    );
    assert!(
        with(serde_json::json!({"highlight":[{"at":1,"para":7}]})).contains("highlight[0].para")
    );
    assert!(
        with(serde_json::json!({"highlight":[{"at":1,"para":0,"from_char":5,"to_char":2}]}))
            .contains("highlight[0]")
    );
    assert!(with(serde_json::json!({"highlight":[{"at":1,"x":0.1,"y":0.1,"w":0.2,"h":0.1,"color":"노랑"}]})).contains("highlight[0].color"));
    assert!(
        with(serde_json::json!({"focus":[{"at":1,"x":0.5,"y":0.5,"w":0.8,"h":0.2}]}))
            .contains("focus[0]")
    );
    assert!(with(serde_json::json!({"quote":[{"at":1,"translation":"가"}]})).contains("quote[0]"));
    assert!(with(serde_json::json!({"camera":[{"at":1,"zoom":9}]})).contains("camera[0].zoom"));
    assert!(
        with(serde_json::json!({"file":"a.png","rights":"x"})).contains("file"),
        "both file and paper"
    );
    let e = validate_body("document", &serde_json::json!({"file":"a.png"}));
    assert!(e.iter().any(|e| e.to_string().contains("rights")), "{e:?}");
    let e = validate_body("document", &serde_json::json!({}));
    assert!(e.iter().any(|e| e.to_string().contains("paper")), "{e:?}");
    let e = validate_body(
        "document",
        &serde_json::json!({"file":"a.png","rights":"x","highlight":[{"at":1,"text":"가"}]}),
    );
    assert!(
        e.iter().any(|e| e.to_string().contains("highlight[0]")),
        "image pages cannot have phrase highlighters: {e:?}"
    );
}

/// A paper page can give the focus area by paragraph number (`para`): only that paragraph's lines stay bright and are recorded.
#[test]
fn focus_by_paragraph_keeps_only_that_paragraph() {
    let f = fx(&format!(
        r#"{PAPER},"focus":[{{"at":"n01.start+1","para":1}}]"#
    ));
    let (_, before) = f.draw(f.t(0.5));
    let (_, during) = f.draw(f.t(2.0));
    assert!(
        during.len() >= 2 && during.len() + 3 <= before.len(),
        "{} → {}",
        before.len(),
        during.len()
    );
    assert!(
        during.iter().all(|b| (b.px - 34.0).abs() < 0.5),
        "only the body lines: {during:?}"
    );
    let e = validate_body(
        "document",
        &serde_json::json!({"paper":{"paragraphs":["가"]},"focus":[{"at":1,"para":3}]}),
    );
    assert!(
        e.iter().any(|e| e.to_string().contains("focus[0].para")),
        "{e:?}"
    );
    let e = validate_body(
        "document",
        &serde_json::json!({"paper":{"paragraphs":["가"]},"focus":[{"at":1,"para":0,"x":0.1}]}),
    );
    assert!(
        e.iter().any(|e| e.to_string().contains("focus[0]")),
        "{e:?}"
    );
}

#[test]
fn correction_strokes_over_paper() {
    for style in ["strike", "cross", "underline"] {
        let f = fx(&format!(
            r##"{PAPER},"highlight":[{{"text":"깊은 유감","style":"{style}","at":1,"dur":1,"until":3,"color":"#ff0000"}}]"##
        ));
        let red = |t| {
            f.draw(t)
                .0
                .pixels()
                .iter()
                .filter(|p| p.red() > 220 && p.green() < 40)
                .count()
        };
        assert_eq!(red(0.9), 0);
        assert!(red(1.5) > 0 && red(1.5) < red(2.2));
        assert_eq!(red(3.5), 0);
    }
}

#[test]
fn comparison_puts_each_document_in_its_own_half() {
    let f = fx(r#""page_layout":"compare","pages":[
        {"paper":{"title":"개정 전","paragraphs":["접수는 금요일에 마감합니다."]}},
        {"paper":{"title":"개정 후","paragraphs":["접수는 월요일에 마감합니다."]}}
    ]"#);
    let (pm, log) = f.draw(f.t(1.0));
    assert_eq!(log.len(), 4);
    assert!(log[..2].iter().all(|b| b.x + b.w < 960.0), "{log:?}");
    assert!(log[2..].iter().all(|b| b.x > 960.0), "{log:?}");
    assert_eq!(px(&pm, 480, 500), px(&pm, 1440, 500));
    assert_ne!(px(&pm, 480, 500), px(&pm, 960, 500));
}

#[test]
fn pages_turn_at_the_requested_times() {
    let f = fx(r#""page_layout":"turn","pages":[
        {"paper":{"title":"첫 쪽","paragraphs":["표지입니다."]}},
        {"paper":{"title":"둘째 쪽","paragraphs":["조사 개요입니다."]},"at":"n01.start+1","dur":0.6},
        {"paper":{"title":"셋째 쪽","paragraphs":["조사 결과입니다.","평일 오후에 이용객이 늘었습니다."]},"at":"n01.start+2"}
    ]"#);
    let (first, first_log) = f.draw(f.t(0.9));
    let (turn, _) = f.draw(f.t(1.3));
    let (third, third_log) = f.draw(f.t(2.7));
    assert_ne!(first.data(), turn.data());
    assert_ne!(third.data(), turn.data());
    assert_eq!(first_log.len(), 2);
    assert_eq!(third_log.len(), 3);
}

#[test]
fn page_validation_checks_sources_and_timing() {
    let body = serde_json::json!({
        "page_layout": "turn",
        "pages": [{"file":"page.png"}, {"paper":{"paragraphs":["둘째 쪽"]}}]
    });
    let errors = validate_body("document", &body)
        .iter()
        .map(ToString::to_string)
        .collect::<String>();
    assert!(
        errors.contains("pages[0]") && errors.contains("rights") && errors.contains("pages[1].at"),
        "{errors}"
    );
    let f = fx(r#""page_layout":"turn","pages":[
        {"paper":{"paragraphs":["첫 쪽"]}},
        {"paper":{"paragraphs":["둘째 쪽"]},"at":"n01.start+1","dur":0.6},
        {"paper":{"paragraphs":["셋째 쪽"]},"at":"n01.start+1.2"}
    ]"#);
    assert!(f.scene.err().unwrap().to_string().contains("pages[2].at"));
}
