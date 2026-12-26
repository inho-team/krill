#![cfg(feature = "footage")]

use std::path::Path;
use std::process::Command;

use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Episode, PrepareCtx, SceneRenderer, Theme, Timeline};
use vengine_cuts::{CutScene, has_cuts, validate};

const W: u32 = 640;
const H: u32 = 360;

fn sine(path: &Path, secs: f32) {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 48000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(path, spec).unwrap();
    for i in 0..(48000.0 * secs) as usize {
        let v = (i as f32 * 440.0 * std::f32::consts::TAU / 48000.0).sin();
        w.write_sample((v * 12000.0) as i16).unwrap();
    }
    w.finalize().unwrap();
}

/// A solid-color clip of `secs` seconds (`color` is an ffmpeg color name)
fn color_clip(path: &Path, color: &str, secs: u32) {
    let st = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            &format!("color=c={color}:size=320x180:rate=30"),
        ])
        .args([
            "-t",
            &secs.to_string(),
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libx264",
        ])
        .arg(path)
        .status()
        .unwrap();
    assert!(st.success());
}

fn color_png(path: &Path, rgb: [u8; 3]) {
    image::RgbImage::from_pixel(64, 36, image::Rgb(rgb))
        .save(path)
        .unwrap();
}

/// Sentences n01, n02 and n03 (1 second each) and one scene (body `scene`)
fn setup(scene: &str) -> (tempfile::TempDir, Episode, Timeline) {
    let dir = tempfile::tempdir().unwrap();
    for id in ["n01", "n02", "n03"] {
        sine(&dir.path().join(format!("{id}.wav")), 1.0);
    }
    color_clip(&dir.path().join("blue.mp4"), "blue", 5);
    color_clip(&dir.path().join("green.mp4"), "lime", 2);
    color_png(&dir.path().join("red.png"), [255, 0, 0]);
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
          "timing":{{"lead_in":0.5,"gap":0.5,"outro":1.0}},
          "lines":[{{"id":"n01","narration":"가"}},{{"id":"n02","narration":"나"}},{{"id":"n03","narration":"다"}}],
          "scenes":[{scene}]}}"#
    ))
    .unwrap();
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    (dir, ep, tl)
}

fn prepared(ep: &Episode, tl: &Timeline, dir: &Path) -> Result<CutScene, String> {
    let theme = Theme::default();
    let mut c = CutScene::new(&ep.scenes[0]).map_err(|e| e.to_string())?;
    c.prepare(&PrepareCtx {
        size: (W, H),
        theme: &theme,
        timeline: tl,
        episode_dir: dir,
    })
    .map_err(|e| e.to_string())?;
    Ok(c)
}

/// (r, g, b) of the center pixel of the frame at time t
fn center(c: &dyn SceneRenderer, tl: &Timeline, ep: &Episode, t: f32) -> (u8, u8, u8) {
    let theme = Theme::default();
    let span = tl.scene_span(&ep.scenes[0]);
    let mut pm = Pixmap::new(W, H).unwrap();
    c.draw(
        &mut pm,
        &DrawCtx {
            t,
            frame: (t * 30.0) as u32,
            span,
            size: (W, H),
            theme: &theme,
            timeline: tl,
        },
    );
    let p = pm.pixel(W / 2, H / 2).unwrap();
    (p.red(), p.green(), p.blue())
}

fn is_blue(p: (u8, u8, u8)) -> bool {
    p.2 > 180 && p.0 < 60 && p.1 < 60
}
fn is_green(p: (u8, u8, u8)) -> bool {
    p.1 > 180 && p.0 < 60 && p.2 < 60
}
fn is_red(p: (u8, u8, u8)) -> bool {
    p.0 > 200 && p.1 < 40 && p.2 < 40
}

#[test]
fn footage_cuts_clip_to_clip_to_image() {
    let (dir, ep, tl) = setup(
        r#"{"kind":"footage","lines":["n01","n02","n03"],"clip":"blue.mp4","in":0,"out":3,"rights":"자체",
            "cuts":[{"at":"n02.start","clip":"green.mp4","in":0.2},{"at":"n03.start","image":"red.png"}]}"#,
    );
    assert!(has_cuts(&ep.scenes[0]));
    let c = prepared(&ep, &tl, dir.path()).unwrap();
    let l = &tl.lines;
    assert!(
        is_blue(center(&c, &tl, &ep, l[0].start + 0.3)),
        "{:?}",
        center(&c, &tl, &ep, l[0].start + 0.3)
    );
    assert!(
        is_green(center(&c, &tl, &ep, l[1].start + 0.3)),
        "{:?}",
        center(&c, &tl, &ep, l[1].start + 0.3)
    );
    assert!(
        is_red(center(&c, &tl, &ep, l[2].start + 0.3)),
        "{:?}",
        center(&c, &tl, &ep, l[2].start + 0.3)
    );
}

#[test]
fn image_scene_cuts_to_clip() {
    let (dir, ep, tl) = setup(
        r#"{"kind":"image","lines":["n01","n02","n03"],"file":"red.png","rights":"자체",
            "cuts":[{"at":"n02.start+0.2","clip":"blue.mp4","rights":"보도 화면(인용)"}]}"#,
    );
    let c = prepared(&ep, &tl, dir.path()).unwrap();
    assert!(is_red(center(&c, &tl, &ep, tl.lines[1].start + 0.1)));
    assert!(is_blue(center(&c, &tl, &ep, tl.lines[1].start + 0.3)));
}

#[test]
fn cut_validation_errors_name_the_cut() {
    let body = |cuts: &str| {
        serde_json::from_str::<serde_json::Value>(&format!(
            r#"{{"clip":"a.mp4","in":0,"out":1,"rights":"x","cuts":{cuts}}}"#
        ))
        .unwrap()
    };
    let errs = |cuts: &str| validate("footage", &body(cuts)).join("\n");
    let e = errs(r#"[{"at":2,"clip":"b.mp4"},{"at":1,"image":"c.png"}]"#);
    assert!(e.contains("cuts[1]") && e.contains("at"), "{e}");
    let e = errs(r#"[{"at":1,"clip":"b.mp4","image":"c.png"}]"#);
    assert!(
        e.contains("cuts[0]") && e.contains("clip") && e.contains("image"),
        "{e}"
    );
    let e = errs(r#"[{"at":1}]"#);
    assert!(e.contains("cuts[0]"), "{e}");
    let e = errs(r#"[{"at":1,"image":"c.png","in":2}]"#);
    assert!(e.contains("cuts[0]") && e.contains("in"), "{e}");
    let e = errs(r#"[{"at":1,"clip":"b.mp4","in":-1}]"#);
    assert!(e.contains("cuts[0]") && e.contains("in"), "{e}");
    let e = errs(r#"[{"at":1,"clip":"b.mp4","speed":2}]"#);
    assert!(e.contains("cuts[0]") && e.contains("speed"), "{e}");
    let e = errs(r#"[{"at":1,"image":"c.png","fit":"stretch"}]"#);
    assert!(e.contains("cuts[0]") && e.contains("fit"), "{e}");
    let e = errs(r#"[{"at":1,"image":"c.png","rights":" "}]"#);
    assert!(e.contains("cuts[0]") && e.contains("rights"), "{e}");
    let e = errs(r#"[{"at":1,"clip":"b.mp4","grade":{"mode":"neon"}}]"#);
    assert!(e.contains("cuts[0]") && e.contains("grade"), "{e}");
    assert!(errs(r#"[{"at":"n01.start+0.5","clip":"b.mp4","in":1,"zoom":[1,1.1],"fit":"contain"},{"at":"n02@다","image":"c.png"}]"#).is_empty());
    let e = validate(
        "chart",
        &serde_json::json!({"cuts":[{"at":1,"image":"c.png"}]}),
    )
    .join("\n");
    assert!(e.contains("cuts") && e.contains("footage"), "{e}");
}

#[test]
fn cut_times_are_checked_against_scene() {
    let (dir, ep, tl) = setup(
        r#"{"kind":"footage","lines":["n01","n02"],"clip":"blue.mp4","in":0,"out":3,"rights":"자체",
            "cuts":[{"at":"n02.start","clip":"green.mp4"},{"at":"n01.end","image":"red.png"}]}"#,
    );
    let e = prepared(&ep, &tl, dir.path()).err().unwrap();
    assert!(e.contains("cuts[1]") && e.contains("at"), "{e}");
    let (dir, ep, tl) = setup(
        r#"{"kind":"footage","lines":["n01","n02"],"clip":"blue.mp4","in":0,"out":3,"rights":"자체",
            "cuts":[{"at":"n03.start+0.1","image":"red.png"}]},{"kind":"card","lines":["n03"]}"#,
    );
    let e = prepared(&ep, &tl, dir.path()).err().unwrap();
    assert!(e.contains("cuts[0]") && e.contains("scene"), "{e}");
}

#[test]
fn clip_cut_must_cover_its_segment() {
    let (dir, ep, tl) = setup(
        r#"{"kind":"footage","lines":["n01","n02","n03"],"clip":"blue.mp4","in":0,"out":3,"rights":"자체",
            "cuts":[{"at":"n02.start","clip":"green.mp4","in":1.5}]}"#,
    );
    let e = prepared(&ep, &tl, dir.path()).err().unwrap();
    assert!(
        e.contains("cuts[0]") && e.contains("green.mp4") && e.contains("length"),
        "{e}"
    );
}

/// The scene's clip_audio is only for the first section (the scene's own clip): time of the first cut (seconds). None when there are no cuts.
#[test]
fn first_cut_time_limits_clip_audio() {
    let (_dir, ep, tl) = setup(
        r#"{"kind":"footage","lines":["n01","n02","n03"],"clip":"blue.mp4","in":0,"out":3,"rights":"자체",
            "cuts":[{"at":"n02.start","clip":"green.mp4"}]}"#,
    );
    assert_eq!(
        vengine_cuts::first_cut_at(&ep.scenes[0], &tl),
        Some(tl.lines[1].start)
    );
    let (_dir, ep, tl) = setup(
        r#"{"kind":"footage","lines":["n01","n02","n03"],"clip":"blue.mp4","in":0,"out":3,"rights":"자체"}"#,
    );
    assert_eq!(vengine_cuts::first_cut_at(&ep.scenes[0], &tl), None);
}

#[test]
fn smooth_vertical_internal_photos() {
    let (dir, ep, tl) = setup(
        r#"{"kind":"image","lines":["n01","n02","n03"],"file":"red.png","rights":"자체",
            "cuts":[{"at":"n02.start","image":"blue.png"}]}"#,
    );
    color_png(&dir.path().join("blue.png"), [0, 0, 255]);
    let theme = Theme::default();
    let mut c = CutScene::new(&ep.scenes[0]).unwrap();
    let size = (H, W);
    c.prepare(&PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    })
    .unwrap();
    let at = tl.lines[1].start;
    let pixel = |t: f32| {
        let mut pm = Pixmap::new(H, W).unwrap();
        c.draw(
            &mut pm,
            &DrawCtx {
                t,
                frame: (t * 30.0) as u32,
                span: tl.scene_span(&ep.scenes[0]),
                size,
                theme: &theme,
                timeline: &tl,
            },
        );
        pm.pixel(H / 2, W / 2).unwrap().blue()
    };
    assert!(pixel(at - 0.21) < 5);
    assert!((120..=135).contains(&pixel(at)));
    assert!(pixel(at + 0.21) > 250);
}

#[test]
fn clip_focus_matches_image_range() {
    for (x, valid) in [(0., true), (1., true), (-0.01, false), (1.01, false)] {
        let body =
            serde_json::json!({"cuts":[{"at":1,"clip":"a.mp4","focus":[x,0.3],"zoom":[1.,1.2]}]});
        let errors = validate("footage", &body);
        assert_eq!(errors.is_empty(), valid, "{errors:?}");
    }
}
