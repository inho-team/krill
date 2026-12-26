use std::path::Path;

use tiny_skia::Pixmap;
use vengine_board::BoardScene;
use vengine_core::{DrawCtx, Episode, Error, PrepareCtx, SceneRenderer, Theme, Timeline};

const W: u32 = 1920;
const H: u32 = 1080;
const WHITE: [u8; 3] = [0xF7, 0xF7, 0xF2];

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

struct Fx {
    _dir: tempfile::TempDir,
    scene: Result<BoardScene, Error>,
    tl: Timeline,
    ep: Episode,
    theme: Theme,
}

fn fx(body: &str) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}},{{"id":"n02","narration":"나"}}],
          "scenes":[{{"kind":"board","lines":["n01","n02"],{body}}}]}}"#
    );
    let ep: Episode = serde_json::from_str(&ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = BoardScene::from_scene(&ep.scenes[0]).unwrap();
    let scene = sc
        .prepare(&PrepareCtx {
            size: (W, H),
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
    }
}

impl Fx {
    fn at(&self, t: f32) -> Pixmap {
        let sc = self
            .scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed: {e}"));
        let span = self.tl.scene_span(&self.ep.scenes[0]);
        let mut pm = Pixmap::new(W, H).unwrap();
        sc.draw(
            &mut pm,
            &DrawCtx {
                t,
                frame: (t * 30.0) as u32,
                span,
                size: (W, H),
                theme: &self.theme,
                timeline: &self.tl,
            },
        );
        pm
    }
}

fn px(pm: &Pixmap, x: u32, y: u32) -> [u8; 3] {
    let c = pm.pixel(x, y).unwrap();
    [c.red(), c.green(), c.blue()]
}

fn dist(a: [u8; 3], b: [u8; 3]) -> i32 {
    a.iter()
        .zip(b)
        .map(|(x, y)| (*x as i32 - y as i32).abs())
        .sum()
}

/// Number of pixels in the area that differ from the background
fn ink(pm: &Pixmap, bg: [u8; 3], x0: u32, y0: u32, x1: u32, y1: u32) -> usize {
    let mut n = 0;
    for y in y0..y1 {
        for x in x0..x1 {
            if dist(px(pm, x, y), bg) > 60 {
                n += 1;
            }
        }
    }
    n
}

const TEXT: &str = r#""style":"whiteboard","items":[{"type":"text","text":"안녕하세요","x":0.1,"y":0.1,"px":96,"ink":"w","at":1.0,"dur":0.8}]"#;

#[test]
fn item_hidden_before_at() {
    let f = fx(TEXT);
    let pm = f.at(0.5);
    assert_eq!(px(&pm, 5, 5), WHITE);
    assert_eq!(ink(&pm, WHITE, 0, 0, W, H), 0);
}

#[test]
fn item_visible_after_dur() {
    let f = fx(TEXT);
    let pm = f.at(2.5);
    assert!(ink(&pm, WHITE, 150, 100, 800, 260) > 300);
    let mid = ink(&f.at(1.0 + 0.4), WHITE, 150, 100, 800, 260);
    let full = ink(&pm, WHITE, 150, 100, 800, 260);
    assert!(mid > 0 && mid < full, "mid {mid} full {full}");
}

#[test]
fn arrow_half_drawn() {
    let f = fx(r#""items":[{"type":"arrow","from":[0.2,0.5],"to":[0.8,0.5],"at":1.0,"dur":1.0}]"#);
    let pm = f.at(1.5);
    let (y0, y1) = (H / 2 - 20, H / 2 + 20);
    assert!(
        ink(
            &pm,
            WHITE,
            (0.22 * W as f32) as u32,
            y0,
            (0.48 * W as f32) as u32,
            y1
        ) > 500
    );
    assert_eq!(
        ink(
            &pm,
            WHITE,
            (0.55 * W as f32) as u32,
            y0,
            (0.78 * W as f32) as u32,
            y1
        ),
        0
    );
    let full = f.at(2.5);
    assert!(
        ink(
            &full,
            WHITE,
            (0.55 * W as f32) as u32,
            y0,
            (0.78 * W as f32) as u32,
            y1
        ) > 500
    );
}

#[test]
fn chalk_bg() {
    let f = fx(r#""style":"chalkboard","items":[]"#);
    let pm = f.at(0.0);
    let (mut r, mut g, mut b) = (0u64, 0u64, 0u64);
    for y in (0..H).step_by(7) {
        for x in (0..W).step_by(7) {
            let p = px(&pm, x, y);
            r += p[0] as u64;
            g += p[1] as u64;
            b += p[2] as u64;
        }
    }
    assert!(g > r && g > b, "{r} {g} {b}");
    let span = f.tl.scene_span(&f.ep.scenes[0]);
    let mut other = Pixmap::new(W, H).unwrap();
    f.scene.as_ref().unwrap().draw(
        &mut other,
        &DrawCtx {
            t: 0.0,
            frame: 77,
            span,
            size: (W, H),
            theme: &f.theme,
            timeline: &f.tl,
        },
    );
    assert_eq!(pm.data(), other.data());
}

#[test]
fn list_entries_appear_at_step() {
    let f = fx(
        r#""items":[{"type":"list","items":["하나","둘"],"x":0.1,"y":0.3,"px":64,"ink":"w","at":0,"step_at":["n01.start+0.5","n02.start+0.5"]}]"#,
    );
    let t2 = f.tl.lines[1].start + 0.5;
    let t1 = f.tl.lines[0].start + 0.5;
    let first = (0.1 * W as f32) as u32;
    let region = |pm: &Pixmap, row: u32| ink(pm, WHITE, first, row, first + 400, row + 70);
    let y1 = (0.3 * H as f32) as u32;
    let y2 = y1 + 96;
    let pm = f.at(t1 + 1.5);
    assert!(region(&pm, y1) > 100, "first item");
    assert_eq!(region(&pm, y2), 0, "not the second item yet");
    let pm = f.at(t2 + 1.5);
    assert!(region(&pm, y2) > 100, "second item");
}

#[test]
fn underline_follows_text() {
    let f = fx(
        r#""items":[{"type":"text","text":"밑줄","x":0.1,"y":0.1,"px":96,"at":0.5,"dur":0.5},
                    {"type":"underline","target":0,"at":1.2,"dur":0.5}]"#,
    );
    let before = ink(&f.at(1.1), WHITE, 150, 190, 500, 260);
    let after = ink(&f.at(2.0), WHITE, 150, 190, 500, 260);
    assert!(after > before + 200, "{before} -> {after}");
}

fn err_of(body: &str) -> String {
    match fx(body).scene {
        Ok(_) => panic!("an error is expected"),
        Err(e) => e.to_string(),
    }
}

#[test]
fn rejects_unknown_type_with_index() {
    let e = err_of(
        r#""items":[{"type":"text","text":"a","x":0,"y":0,"at":0},{"type":"zigzag","at":0}]"#,
    );
    assert!(e.contains("n01") && e.contains("n02"), "{e}");
    assert!(e.contains("item 1") && e.contains("zigzag"), "{e}");
}

#[test]
fn rejects_missing_fields() {
    let e = err_of(r#""items":[{"type":"arrow","from":[0,0],"at":0}]"#);
    assert!(e.contains("item 0") && e.contains("to"), "{e}");
    let e = err_of(r#""items":[{"type":"underline","target":3,"at":0}]"#);
    assert!(e.contains("item 0") && e.contains("target"), "{e}");
    let e = err_of(
        r#""items":[{"type":"list","items":["a","b"],"x":0,"y":0,"at":0,"step_at":["n01.start"]}]"#,
    );
    assert!(e.contains("step_at"), "{e}");
    let e = err_of(r#""style":"blackboard","items":[]"#);
    assert!(e.contains("style"), "{e}");
}

#[test]
fn validate_rejects_unknown_line_in_board_body() {
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"채널 다","format":{"aspect":"16:9","fps":30},
          "lines":[{"id":"n01","narration":"가"}],
          "scenes":[{"kind":"board","lines":["n01"],"items":[
            {"type":"text","text":"a","x":0,"y":0,"at":"n01.start"},
            {"type":"list","items":["a"],"x":0,"y":0,"at":0,"step_at":["n99.start+0.5"]}]}]}"#,
    )
    .unwrap();
    let errs = vengine_core::validate(&ep).unwrap_err();
    let m = errs.iter().map(|e| e.to_string()).collect::<String>();
    assert!(
        m.contains("scene 1(board).items[1].step_at[0]") && m.contains("n99"),
        "{m}"
    );
    assert_eq!(errs.len(), 1);
}

#[test]
fn tall_frame_fits_composition_inside_side_margins() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    let ep = r#"{"channel":"채널 다","format":{"aspect":"9:16","fps":30},
      "lines":[{"id":"n01","narration":"가"}],
      "scenes":[{"kind":"board","lines":["n01"],"items":[
        {"type":"box","x":0.0,"y":0.0,"w":1.0,"h":1.0,"ink":"y","at":0,"dur":0.1}]}]}"#;
    let ep: Episode = serde_json::from_str(ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let size = (1080, 1920);
    let mut sc = BoardScene::from_scene(&ep.scenes[0]).unwrap();
    sc.prepare(&PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    })
    .unwrap();
    let span = tl.scene_span(&ep.scenes[0]);
    let mut pm = Pixmap::new(size.0, size.1).unwrap();
    sc.draw(
        &mut pm,
        &DrawCtx {
            t: 2.0,
            frame: 60,
            span,
            size,
            theme: &theme,
            timeline: &tl,
        },
    );
    assert_eq!(
        ink(&pm, WHITE, 0, 0, 74, 1920),
        0,
        "drawn in the left margin"
    );
    assert_eq!(
        ink(&pm, WHITE, 1006, 0, 1080, 1920),
        0,
        "drawn in the right margin"
    );
    assert_eq!(
        ink(&pm, WHITE, 0, 0, 1080, 560),
        0,
        "drawn above the composition box"
    );
    assert_eq!(
        ink(&pm, WHITE, 0, 1130, 1080, 1920),
        0,
        "drawn below the composition box"
    );
    assert!(
        ink(&pm, WHITE, 80, 560, 1000, 1130) > 1000,
        "the box was not drawn"
    );
}

/// At 9:16, board text (px 32 and 64) stays at 28px or more even when scaled down, and the drawn text boxes are recorded.
#[test]
fn tall_board_text_stays_at_least_28px_and_is_logged() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    let ep = r#"{"channel":"채널 다","format":{"aspect":"9:16","fps":30},
      "lines":[{"id":"n01","narration":"가"}],
      "scenes":[{"kind":"board","lines":["n01"],"items":[
        {"type":"text","text":"라벨 글자","x":0.1,"y":0.1,"px":32,"at":0,"dur":0.1},
        {"type":"list","items":["하나","둘"],"x":0.1,"y":0.5,"at":0,"step_at":[0,0],"dur":0.1}]}]}"#;
    let ep: Episode = serde_json::from_str(ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let size = (1080, 1920);
    let mut sc = BoardScene::from_scene(&ep.scenes[0]).unwrap();
    sc.prepare(&PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    })
    .unwrap();
    let span = tl.scene_span(&ep.scenes[0]);
    let mut pm = Pixmap::new(size.0, size.1).unwrap();
    let mut log = Vec::new();
    sc.draw_logged(
        &mut pm,
        &DrawCtx {
            t: 2.0,
            frame: 60,
            span,
            size,
            theme: &theme,
            timeline: &tl,
        },
        &mut log,
    );
    assert_eq!(log.len(), 3, "text 1 + list 2: {log:?}");
    for b in &log {
        assert!(b.px >= 28.0, "{b:?}");
        assert!(
            b.x >= 79.0 && b.x + b.w <= 1001.0,
            "outside the composition box: {b:?}"
        );
    }
}

#[test]
fn board_px_below_28_is_an_error_naming_item() {
    let f = fx(
        r#""items":[{"type":"text","text":"a","x":0,"y":0,"at":0},{"type":"text","text":"작다","x":0,"y":0.5,"px":20,"at":0}]"#,
    );
    let e = f.scene.err().expect("px 20 is an error").to_string();
    assert!(
        e.contains("item 1") && e.contains("px") && e.contains("28"),
        "{e}"
    );
    let f = fx(r#""items":[{"type":"list","items":["a"],"x":0,"y":0,"px":27,"step_at":[0]}]"#);
    let e = f.scene.err().expect("list px 27 is an error").to_string();
    assert!(e.contains("item 0") && e.contains("28"), "{e}");
}

const RED: [u8; 3] = [220, 30, 30];
const MARKER: [u8; 3] = [0x1C, 0x24, 0x30];

/// Prepares a board scene in a folder with a red photo, photo.png.
fn fx_photo(body: &str) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
    image::RgbImage::from_pixel(400, 300, image::Rgb(RED))
        .save(dir.path().join("photo.png"))
        .unwrap();
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}},{{"id":"n02","narration":"나"}}],
          "scenes":[{{"kind":"board","lines":["n01","n02"],{body}}}]}}"#
    );
    let ep: Episode = serde_json::from_str(&ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = BoardScene::from_scene(&ep.scenes[0]).unwrap();
    let scene = sc
        .prepare(&PrepareCtx {
            size: (W, H),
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
    }
}

impl Fx {
    fn logged(&self, t: f32) -> (Pixmap, Vec<vengine_core::TextBox>) {
        let sc = self
            .scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed: {e}"));
        let span = self.tl.scene_span(&self.ep.scenes[0]);
        let mut pm = Pixmap::new(W, H).unwrap();
        let mut log = Vec::new();
        sc.draw_logged(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span,
                size: (W, H),
                theme: &self.theme,
                timeline: &self.tl,
            },
            &mut log,
        );
        (pm, log)
    }
}

const PHOTO: &str = r#""items":[{"type":"image","file":"photo.png","rights":"자체","x":0.25,"y":0.25,"w":0.5,"h":0.5,"at":1.0,"frame":true}]"#;

#[test]
fn image_item_fades_in_with_frame() {
    let f = fx_photo(PHOTO);
    let before = f.at(0.9);
    assert!(dist(px(&before, 960, 540), WHITE) < 10, "visible before at");
    let after = f.at(1.5);
    assert!(
        dist(px(&after, 960, 540), RED) < 30,
        "{:?}",
        px(&after, 960, 540)
    );
    assert!(
        dist(px(&after, 480 + 5, 270 + 5), MARKER) < 30,
        "{:?}",
        px(&after, 485, 275)
    );
    assert!(dist(px(&after, 480 + 14, 270 + 14), RED) < 30);
    let mid = px(&f.at(1.2), 960, 540);
    assert!(dist(mid, RED) > 40 && dist(mid, WHITE) > 40, "{mid:?}");
}

#[test]
fn image_item_rotates_around_center() {
    let f = fx_photo(
        r#""items":[{"type":"image","file":"photo.png","rights":"자체","x":0.3,"y":0.45,"w":0.4,"h":0.1,"at":0,"dur":0.1,"rotate":90}]"#,
    );
    let pm = f.at(1.0);
    assert!(
        dist(px(&pm, 960, 540 + 250), RED) < 30,
        "{:?}",
        px(&pm, 960, 790)
    );
    assert!(dist(px(&pm, 960 + 250, 540), WHITE) < 10);
}

#[test]
fn image_item_requires_rights() {
    let f = fx_photo(
        r#""items":[{"type":"text","text":"a","x":0,"y":0,"at":0},{"type":"image","file":"photo.png","x":0,"y":0,"w":0.2,"h":0.2,"at":0}]"#,
    );
    let e = f.scene.err().expect("no rights").to_string();
    assert!(e.contains("item 1") && e.contains("rights"), "{e}");
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"채널 다","format":{"aspect":"16:9","fps":30},
          "lines":[{"id":"n01","narration":"가"}],
          "scenes":[{"kind":"board","lines":["n01"],"items":[
            {"type":"image","file":"a.png","rights":" ","x":0,"y":0,"w":0.2,"h":0.2,"at":0}]}]}"#,
    )
    .unwrap();
    let errs = vengine_core::validate_with(&ep, &vengine_board::validate_body).unwrap_err();
    let m = errs.iter().map(|e| e.to_string()).collect::<String>();
    assert!(
        m.contains("scene 1(board)") && m.contains("items[0](image)") && m.contains("rights"),
        "{m}"
    );
    let f = fx_photo(
        r#""items":[{"type":"image","file":"없음.png","rights":"자체","x":0,"y":0,"w":0.2,"h":0.2,"at":0}]"#,
    );
    let e = f.scene.err().expect("missing file").to_string();
    assert!(e.contains("item 0") && e.contains("없음.png"), "{e}");
}

/// Horizontal range with pixels that differ from the background (min x, max x)
fn extent(pm: &Pixmap) -> (u32, u32) {
    let (mut lo, mut hi) = (W, 0);
    for y in (0..H).step_by(2) {
        for x in 0..W {
            if dist(px(pm, x, y), WHITE) > 60 {
                lo = lo.min(x);
                hi = hi.max(x);
            }
        }
    }
    (lo, hi)
}

#[test]
fn stamp_pops_in_and_is_logged() {
    let f = fx(r#""items":[{"type":"stamp","text":"가결","x":0.5,"y":0.4,"at":1.0}]"#);
    let (pm, log) = f.logged(0.95);
    assert!(log.is_empty() && extent(&pm).1 == 0, "visible before at");
    let (end, log) = f.logged(1.5);
    assert_eq!(log.len(), 1, "{log:?}");
    assert!((log[0].px - 96.0).abs() < 0.1, "{:?}", log[0]);
    assert!(
        (log[0].x + log[0].w / 2.0 - 960.0).abs() < 4.0,
        "{:?}",
        log[0]
    );
    let red = (0..W)
        .flat_map(|x| (300..560).map(move |y| (x, y)))
        .filter(|&(x, y)| dist(px(&end, x, y), [0xD6, 0x34, 0x3C]) < 40)
        .count();
    assert!(red > 2000, "{red}");
    let (a, b) = extent(&f.at(1.05));
    let (c, d) = extent(&end);
    assert!(b - a > d - c + 40, "{a}..{b} vs {c}..{d}");
}

#[test]
fn stamp_px_below_28_is_error() {
    let e = err_of(r#""items":[{"type":"stamp","text":"작다","x":0.5,"y":0.5,"px":20,"at":0}]"#);
    assert!(e.contains("item 0") && e.contains("28"), "{e}");
}

/// `until`: disappears over 0.4 seconds from that time (shared by text, lines and stamps). Text that is gone is not left in the QA log either.
#[test]
fn items_fade_out_after_until() {
    let f = fx(r#""items":[
          {"type":"text","text":"사라질 글자","x":0.1,"y":0.1,"px":96,"at":0.5,"dur":0.3,"until":2.0},
          {"type":"box","x":0.1,"y":0.5,"w":0.3,"h":0.2,"at":0.5,"dur":0.3,"until":2.0},
          {"type":"stamp","text":"기각","x":0.7,"y":0.6,"at":0.5,"until":2.0}]"#);
    let text = |pm: &Pixmap| ink(pm, WHITE, 150, 100, 900, 260);
    let boxed = |pm: &Pixmap| ink(pm, WHITE, 150, 520, 820, 790);
    let stamp = |pm: &Pixmap| ink(pm, WHITE, 1150, 520, 1550, 780);
    let on = f.at(1.9);
    assert!(text(&on) > 300 && boxed(&on) > 300 && stamp(&on) > 300);
    let off = f.at(2.5);
    assert_eq!((text(&off), boxed(&off), stamp(&off)), (0, 0, 0));
    let mid = f.at(2.2);
    let dark = |pm: &Pixmap| {
        (150..900)
            .map(|x| {
                (100..260)
                    .map(|y| 255 - px(pm, x, y)[0] as u32)
                    .sum::<u32>()
            })
            .sum::<u32>()
    };
    assert!(dark(&mid) < dark(&on) * 7 / 10 && dark(&mid) > 0);
    let sc = f.scene.as_ref().unwrap();
    let span = f.tl.scene_span(&f.ep.scenes[0]);
    let mut log = Vec::new();
    let mut pm = Pixmap::new(W, H).unwrap();
    sc.draw_logged(
        &mut pm,
        &DrawCtx {
            t: 2.5,
            frame: 75,
            span,
            size: (W, H),
            theme: &f.theme,
            timeline: &f.tl,
        },
        &mut log,
    );
    assert!(log.is_empty(), "{log:?}");
}

#[test]
fn until_before_at_is_an_error() {
    let e = err_of(r#""items":[{"type":"text","text":"가","x":0.1,"y":0.1,"at":2.0,"until":1.0}]"#);
    assert!(e.contains("item 0") && e.contains("until"), "{e}");
}

/// camera keys: the zoomed area fills the screen, and the recorded text boxes use the zoomed screen coordinates and size. A zoom 1 key brings it back.
#[test]
fn camera_pushes_into_region_and_logs_zoomed_boxes() {
    let f = fx(r#""style":"whiteboard","items":[
        {"type":"text","text":"가나다","x":0.05,"y":0.1,"px":64,"at":0,"dur":0.1},
        {"type":"box","x":0.6,"y":0.6,"w":0.3,"h":0.3,"ink":"r","at":0,"dur":0.1}],
      "camera":[{"at":"n01.start+0.5","x":0.25,"y":0.25,"zoom":2.0,"dur":0.5},
                {"at":"n02.start","zoom":1.0,"dur":0.5}]"#);
    let sc = f
        .scene
        .as_ref()
        .unwrap_or_else(|e| panic!("prepare failed: {e}"));
    let span = f.tl.scene_span(&f.ep.scenes[0]);
    let draw = |t: f32| {
        let mut pm = Pixmap::new(W, H).unwrap();
        let mut log = Vec::new();
        sc.draw_logged(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span,
                size: (W, H),
                theme: &f.theme,
                timeline: &f.tl,
            },
            &mut log,
        );
        (pm, log)
    };
    let (pm, log) = draw(0.9);
    assert_eq!(log.len(), 1);
    assert!((log[0].px - 64.0).abs() < 0.5, "{:?}", log[0]);
    assert!(
        ink(&pm, WHITE, 1100, 600, 1800, 1000) > 1000,
        "the red box must be visible"
    );
    let (pm, log) = draw(2.0);
    assert_eq!(log.len(), 1);
    let b = &log[0];
    assert!((b.px - 128.0).abs() < 1.0, "{b:?}");
    assert!(
        (b.x - 0.05 * 1920.0 * 2.0).abs() < 4.0 && (b.y - 0.1 * 1080.0 * 2.0).abs() < 4.0,
        "{b:?}"
    );
    assert_eq!(
        ink(&pm, WHITE, 1100, 600, 1800, 1000),
        0,
        "the box is off the screen after zooming"
    );
    let span_n02 = f.tl.lines[1].start;
    let (_, log) = draw(span_n02 + 1.0);
    assert!((log[0].px - 64.0).abs() < 0.5, "{:?}", log[0]);
}

#[test]
fn board_camera_is_validated() {
    let e = vengine_board::validate_body(
        "board",
        &serde_json::json!({"items":[],"camera":[{"at":1,"zoom":0.2}]}),
    );
    assert!(
        e.iter().any(|e| e.to_string().contains("camera[0].zoom")),
        "{e:?}"
    );
}

#[test]
fn correction_strokes_follow_text_and_rewind() {
    for kind in ["strike", "cross"] {
        let f = fx(&r#""items":[{"type":"text","text":"광고 비용","x":0.1,"y":0.1,"px":96,"at":0,"dur":0.3},
            {"type":"KIND","target":0,"ink":"r","at":1,"dur":1,"until":3}]"#.replace("KIND", kind));
        let before = f.at(0.9);
        let mid = f.at(1.5);
        let end = f.at(2.1);
        assert_ne!(mid.data(), before.data());
        assert_ne!(end.data(), mid.data());
        assert_eq!(f.at(3.5).data(), before.data());
        assert_eq!(f.at(1.5).data(), mid.data());
    }
}

#[test]
fn invalid_correction_targets_are_rejected_before_render() {
    for target in [0, 1, 7] {
        let body =
            serde_json::json!({"items":[{"type":"box"},{"type":"cross","target":target,"at":1}]});
        assert!(!vengine_board::validate_body("board", &body).is_empty());
    }
    let hidden = r#""items":[{"type":"text","text":"금액","x":0.1,"y":0.1,"at":0,"until":1},
        {"type":"strike","target":0,"at":2}]"#;
    assert!(err_of(hidden).contains("proofreading mark"));
}

#[test]
fn hand_line_traces_in_order_and_seeks() {
    let f = fx(
        r#""items":[{"type":"line","points":[[0.1,0.5],[0.3,0.2],[0.7,0.4]],"at":1,"dur":2,"smooth":true,"until":4}]"#,
    );
    let mid = f.at(2.0);
    assert!(ink(&mid, WHITE, 160, 100, 640, 590) > 500);
    assert_eq!(ink(&mid, WHITE, 1050, 100, 1390, 590), 0);
    assert!(ink(&f.at(3.1), WHITE, 1050, 100, 1390, 590) > 500);
    assert_eq!(ink(&f.at(4.6), WHITE, 160, 100, 1390, 590), 0);
    assert!(mid.data() == f.at(2.0).data());
}

#[test]
fn hand_line_requires_valid_coordinates() {
    for points in [
        serde_json::json!([[0, 0]]),
        serde_json::json!([[0, 0], [2, 1]]),
        serde_json::json!([[0, 0], [0, 0]]),
    ] {
        let body = serde_json::json!({"items":[{"type":"line","points":points,"at":0}]});
        assert!(!vengine_board::validate_body("board", &body).is_empty());
    }
}
