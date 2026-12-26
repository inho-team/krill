use std::path::{Path, PathBuf};
use std::process::Command;

use tiny_skia::Pixmap;
use vengine_core::{
    DrawCtx, Episode, PrepareCtx, SceneRenderer, Theme, Timeline, ValidationError, validate_with,
};
use vengine_footage::{FootageScene, new_decoder, validate_body};

const W: u32 = 1920;
const H: u32 = 1080;

/// Makes a 640x360, 30fps, 2-second testsrc clip (+ 440Hz sound).
fn make_clip(dir: &Path) -> PathBuf {
    let p = dir.join("clip.mp4");
    let st = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=640x360:rate=30",
            "-f",
            "lavfi",
            "-i",
        ])
        .arg("sine=frequency=440:sample_rate=48000")
        .args([
            "-t",
            "2",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            "libx264",
            "-c:a",
            "aac",
            // Other modes in FFmpeg 9.1 can hang on a sine wave.
            "-aac_coder",
            "fast",
            "-shortest",
        ])
        .arg(&p)
        .status()
        .unwrap();
    assert!(st.success());
    p
}

#[test]
fn decodes_size() {
    let dir = tempfile::tempdir().unwrap();
    let clip = make_clip(dir.path());
    let mut d = new_decoder(clip.to_str().unwrap(), W, H).unwrap();
    assert_eq!(d.pin_mut().frame_at(0.5).len(), (W * H * 4) as usize);
}

#[test]
fn frame_changes_over_time() {
    let dir = tempfile::tempdir().unwrap();
    let clip = make_clip(dir.path());
    let mut d = new_decoder(clip.to_str().unwrap(), W, H).unwrap();
    let a = d.pin_mut().frame_at(0.2);
    let b = d.pin_mut().frame_at(1.5);
    assert_ne!(a, b);
    assert_eq!(d.pin_mut().frame_at(0.2), a);
}

#[test]
fn duration_close() {
    let dir = tempfile::tempdir().unwrap();
    let clip = make_clip(dir.path());
    let d = new_decoder(clip.to_str().unwrap(), W, H).unwrap();
    assert!((d.duration() - 2.0).abs() <= 0.05, "{}", d.duration());
}

fn episode(body: &str) -> Episode {
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"footage","lines":["n01"],{body}}}]}}"#
    );
    serde_json::from_str(&ep).unwrap()
}

#[test]
fn missing_rights_rejected() {
    let ep = episode(r#""clip":"clip.mp4","in":0,"out":1"#);
    let errs = validate_with(&ep, &validate_body).unwrap_err();
    assert!(
        errs.iter()
            .any(|e| matches!(e, ValidationError::MissingRights { .. })),
        "{errs:?}"
    );
    let ep = episode(r#""clip":"clip.mp4","in":0,"out":1,"rights":"  ""#);
    assert!(validate_with(&ep, &validate_body).is_err());
    let ep = episode(r#""clip":"clip.mp4","in":0,"out":1,"rights":"자체 촬영""#);
    validate_with(&ep, &validate_body).unwrap();
}

#[test]
fn in_not_before_out_rejected() {
    let ep = episode(r#""clip":"clip.mp4","in":1.5,"out":1.0,"rights":"자체""#);
    let errs = validate_with(&ep, &validate_body).unwrap_err();
    let msg = errs
        .iter()
        .map(|e| e.to_string())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(msg.contains("scene 1") && msg.contains("in"), "{msg}");
}

#[test]
fn open_error_names_clip() {
    let err = new_decoder("/없는 폴더/없는 클립.mp4", W, H).err().unwrap();
    assert!(err.what().contains("없는 클립.mp4"), "{}", err.what());
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path().join("글.txt");
    std::fs::write(&p, "영상 아님").unwrap();
    let err = new_decoder(p.to_str().unwrap(), W, H).err().unwrap();
    assert!(err.what().contains("글.txt"), "{}", err.what());
}

#[test]
fn cover_fit_crops_center_for_tall_output() {
    let dir = tempfile::tempdir().unwrap();
    let clip = make_clip(dir.path());
    let mut d = new_decoder(clip.to_str().unwrap(), 1080, 1920).unwrap();
    assert_eq!(d.pin_mut().frame_at(0.5).len(), 1080 * 1920 * 4);
}

struct Fx {
    dir: tempfile::TempDir,
    ep: Episode,
    tl: Timeline,
    theme: Theme,
}

fn fx(body: &str, line_secs: f32) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    make_clip(dir.path());
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 48000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(dir.path().join("audio/n01.wav"), spec).unwrap();
    for _ in 0..(48000.0 * line_secs) as usize {
        w.write_sample(0i16).unwrap();
    }
    w.finalize().unwrap();
    let ep = episode(body);
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    Fx {
        dir,
        ep,
        tl,
        theme: Theme::default(),
    }
}

impl Fx {
    fn prepare(&self) -> Result<FootageScene, vengine_core::Error> {
        let mut sc = FootageScene::from_scene(&self.ep.scenes[0])?;
        sc.prepare(&PrepareCtx {
            size: (W, H),
            theme: &self.theme,
            timeline: &self.tl,
            episode_dir: self.dir.path(),
        })?;
        Ok(sc)
    }
    fn at(&self, sc: &FootageScene, t: f32) -> Pixmap {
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

#[test]
fn scene_freezes_last_frame_after_out() {
    let f = fx(
        r#""clip":"clip.mp4","in":0.5,"out":1.0,"rights":"자체""#,
        4.0,
    );
    let sc = f.prepare().unwrap();
    let s0 = f.tl.scene_span(&f.ep.scenes[0]).0;
    let early = f.at(&sc, s0 + 0.1);
    let end = f.at(&sc, s0 + 0.5);
    let later = f.at(&sc, s0 + 3.0);
    assert_ne!(early.data(), end.data());
    assert_eq!(
        end.data(),
        later.data(),
        "after out it stops at the last frame"
    );
    assert!(later.pixels().iter().all(|p| p.alpha() == 255));
    assert!(later.pixels().iter().any(|p| p.red() > 100));
}

#[test]
fn scene_missing_clip_names_file() {
    let f = fx(r#""clip":"없음.mp4","in":0,"out":1,"rights":"자체""#, 1.0);
    let e = f.prepare().err().unwrap().to_string();
    assert!(e.contains("없음.mp4") && e.contains("n01"), "{e}");
}

#[test]
fn scene_out_past_duration_rejected() {
    let f = fx(r#""clip":"clip.mp4","in":0,"out":5.0,"rights":"자체""#, 1.0);
    let e = f.prepare().err().unwrap().to_string();
    assert!(e.contains("out") && e.contains("clip.mp4"), "{e}");
}

#[test]
fn clip_audio_extracted_for_range() {
    let f = fx(
        r#""clip":"clip.mp4","in":0.5,"out":1.5,"rights":"자체","clip_audio":{"use":true,"gain_db":-6}"#,
        3.0,
    );
    let ca = vengine_footage::clip_audio(&f.ep.scenes[0], &f.tl, f.dir.path())
        .unwrap()
        .unwrap();
    assert!(
        (ca.samples.len() as f32 / 48000.0 - 1.0).abs() < 0.05,
        "{}",
        ca.samples.len()
    );
    assert!(ca.samples.iter().any(|s| s.abs() > 0.1));
    assert_eq!(ca.at, f.tl.scene_span(&f.ep.scenes[0]).0);
    assert_eq!(ca.gain_db, -6.0);
    let off = fx(r#""clip":"clip.mp4","in":0,"out":1,"rights":"자체""#, 1.0);
    assert!(
        vengine_footage::clip_audio(&off.ep.scenes[0], &off.tl, off.dir.path())
            .unwrap()
            .is_none()
    );
}

/// Even when 60 footage scenes using 60 different clip files are drawn in turn from several threads,
/// the number of open decoders does not exceed the limit for the whole episode (process).
#[test]
fn decoders_bounded_across_many_scenes() {
    const N: usize = 60;
    const SZ: (u32, u32) = (320, 180);
    let dir = tempfile::tempdir().unwrap();
    let clip = make_clip(dir.path());
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 48000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut lines = Vec::new();
    let mut scenes = Vec::new();
    for i in 0..N {
        std::fs::copy(&clip, dir.path().join(format!("c{i:02}.mp4"))).unwrap();
        let mut w =
            hound::WavWriter::create(dir.path().join(format!("audio/n{i:02}.wav")), spec).unwrap();
        for _ in 0..(48000 * 3 / 10) {
            w.write_sample(0i16).unwrap();
        }
        w.finalize().unwrap();
        lines.push(format!(r#"{{"id":"n{i:02}","narration":"가"}}"#));
        scenes.push(format!(r#"{{"kind":"footage","lines":["n{i:02}"],"clip":"c{i:02}.mp4","in":0,"out":1.5,"rights":"자체"}}"#));
    }
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},"lines":[{}],"scenes":[{}]}}"#,
        lines.join(","),
        scenes.join(",")
    ))
    .unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let pc = PrepareCtx {
        size: SZ,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    };
    let mut rs = Vec::new();
    for sc in &ep.scenes {
        let mut r = FootageScene::from_scene(sc).unwrap();
        r.prepare(&pc).unwrap();
        rs.push(r);
    }
    assert!(vengine_footage::live_decoders() <= vengine_footage::max_decoders());
    let spans: Vec<(f32, f32)> = ep.scenes.iter().map(|s| tl.scene_span(s)).collect();
    let frames = (tl.total * 30.0) as u32;
    let threads = 8;
    let drawn = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|s| {
        for k in 0..threads {
            let (rs, spans, tl, theme, drawn) = (&rs, &spans, &tl, &theme, &drawn);
            s.spawn(move || {
                for f in (k..frames).step_by(threads as usize) {
                    let t = f as f32 / 30.0;
                    let idx = spans.iter().rposition(|sp| sp.0 <= t).unwrap_or(0);
                    let mut pm = Pixmap::new(SZ.0, SZ.1).unwrap();
                    rs[idx].draw(
                        &mut pm,
                        &DrawCtx {
                            t,
                            frame: f,
                            span: spans[idx],
                            size: SZ,
                            theme,
                            timeline: tl,
                        },
                    );
                    assert!(vengine_footage::live_decoders() <= vengine_footage::max_decoders());
                    if pm.pixels().iter().any(|p| p.red() > 100) {
                        drawn.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                    }
                }
            });
        }
    });
    assert_eq!(
        drawn.into_inner(),
        frames as usize,
        "every frame must have video drawn"
    );
    assert!(
        vengine_footage::peak_decoders() <= vengine_footage::max_decoders(),
        "peak {} > max {}",
        vengine_footage::peak_decoders(),
        vengine_footage::max_decoders()
    );
}

/// grade: applied to decoded frames (mono → every pixel gray, dim → darker). An invalid grade is a validation error.
#[test]
fn grade_applies_to_decoded_frames() {
    let f = fx(
        r#""clip":"clip.mp4","out":1.5,"rights":"자체","grade":{"mode":"mono","strength":1}"#,
        2.0,
    );
    let sc = f.prepare().unwrap();
    let s0 = f.tl.scene_span(&f.ep.scenes[0]).0;
    let pm = f.at(&sc, s0 + 0.5);
    assert!(
        pm.pixels()
            .iter()
            .step_by(97)
            .all(|p| (p.red() as i32 - p.blue() as i32).abs() <= 2
                && (p.red() as i32 - p.green() as i32).abs() <= 2)
    );
    let plain = fx(r#""clip":"clip.mp4","out":1.5,"rights":"자체""#, 2.0);
    let dim = fx(
        r#""clip":"clip.mp4","out":1.5,"rights":"자체","grade":{"mode":"dim","strength":0.5}"#,
        2.0,
    );
    let sum = |pm: &Pixmap| pm.pixels().iter().map(|p| p.red() as u64).sum::<u64>();
    let (a, b) = (
        sum(&plain.at(&plain.prepare().unwrap(), s0 + 0.5)),
        sum(&dim.at(&dim.prepare().unwrap(), s0 + 0.5)),
    );
    assert!(b * 10 < a * 6 && b * 10 > a * 4, "{a} {b}");
    let e = validate_body(
        "footage",
        &serde_json::json!({"clip":"a.mp4","out":1,"grade":{"mode":"tint"}}),
    );
    assert!(
        e.iter().any(|e| e.to_string().contains("grade.color")),
        "{e:?}"
    );
}

/// fit "contain": a 16:9 clip on a 9:16 screen has black bands above and below with the video in the middle.
/// zoom: when zoomed, the frame at the same time changes (the edges are cut off) and still covers the whole screen.
#[test]
fn fit_contain_and_zoom() {
    let f = fx(
        r#""clip":"clip.mp4","out":1.5,"rights":"자체","fit":"contain""#,
        2.0,
    );
    let mut sc = FootageScene::from_scene(&f.ep.scenes[0]).unwrap();
    let size = (1080u32, 1920u32);
    sc.prepare(&PrepareCtx {
        size,
        theme: &f.theme,
        timeline: &f.tl,
        episode_dir: f.dir.path(),
    })
    .unwrap();
    let span = f.tl.scene_span(&f.ep.scenes[0]);
    let mut pm = Pixmap::new(size.0, size.1).unwrap();
    sc.draw(
        &mut pm,
        &DrawCtx {
            t: span.0 + 0.5,
            frame: 15,
            span,
            size,
            theme: &f.theme,
            timeline: &f.tl,
        },
    );
    let top = pm.pixel(540, 200).unwrap();
    assert!(
        top.red() < 8 && top.green() < 8 && top.blue() < 8 && top.alpha() == 255,
        "the upper band is black"
    );
    let mid_row: Vec<_> = (0..1080)
        .step_by(40)
        .map(|x| pm.pixel(x, 960).unwrap())
        .collect();
    assert!(
        mid_row.iter().any(|p| p.red() > 100 || p.green() > 100),
        "video in the middle"
    );

    let plain = fx(r#""clip":"clip.mp4","out":1.5,"rights":"자체""#, 2.0);
    let zoomed = fx(
        r#""clip":"clip.mp4","out":1.5,"rights":"자체","zoom":[1.5,1.5]"#,
        2.0,
    );
    let s0 = plain.tl.scene_span(&plain.ep.scenes[0]).0;
    let a = plain.at(&plain.prepare().unwrap(), s0 + 0.5);
    let b = zoomed.at(&zoomed.prepare().unwrap(), s0 + 0.5);
    assert_ne!(a.data(), b.data());
    assert!(b.pixels().iter().all(|p| p.alpha() == 255));
    let e = validate_body(
        "footage",
        &serde_json::json!({"clip":"a.mp4","out":1,"fit":"stretch"}),
    );
    assert!(e.iter().any(|e| e.to_string().contains("fit")), "{e:?}");
    let e = validate_body(
        "footage",
        &serde_json::json!({"clip":"a.mp4","out":1,"zoom":[0.5, 1.0]}),
    );
    assert!(e.iter().any(|e| e.to_string().contains("zoom")), "{e:?}");
}

#[test]
fn clip_duration_reads_length() {
    let dir = tempfile::tempdir().unwrap();
    let clip = make_clip(dir.path());
    let d = vengine_footage::clip_duration(&clip).unwrap();
    assert!((d - 2.0).abs() < 0.05, "{d}");
    assert!(vengine_footage::clip_duration(&dir.path().join("없음.mp4")).is_err());
}

#[test]
fn inset_footage_moves_without_painting_outside_its_frame() {
    let f = fx(
        r#""clip":"clip.mp4","in":0.25,"out":1.25,"rights":"자체",
            "frame":{"x":0.1,"y":0.2,"w":0.35,"h":0.5},"fit":"contain","zoom":[1,2]"#,
        3.0,
    );
    let scene = f.prepare().unwrap();
    let start = f.tl.scene_span(&f.ep.scenes[0]).0;
    let early = f.at(&scene, start + 0.1);
    let later = f.at(&scene, start + 0.8);
    let [r, g, b, _] = f.theme.color.bg;
    for frame in [&early, &later] {
        for (x, y) in [(191, 400), (864, 400), (400, 215), (400, 756)] {
            let p = frame.pixel(x, y).unwrap();
            assert_eq!([p.red(), p.green(), p.blue(), p.alpha()], [r, g, b, 255]);
        }
    }
    assert_ne!(early.data(), later.data());
}

#[test]
fn inset_requires_a_nonempty_frame_inside_the_screen() {
    for frame in [
        serde_json::json!({"x": -0.1, "y": 0, "w": 0.4, "h": 0.5}),
        serde_json::json!({"x": 0.7, "y": 0, "w": 0.4, "h": 0.5}),
        serde_json::json!({"x": 0, "y": 0, "w": 0.4, "h": 0}),
        serde_json::Value::Null,
    ] {
        let body = serde_json::json!({"clip":"clip.mp4","out":1,"frame":frame});
        let errs = validate_body("footage", &body);
        assert!(
            errs.iter().any(|e| e.to_string().contains("frame")),
            "{errs:?}"
        );
    }
    let body = serde_json::json!({"clip":"clip.mp4","out":1,"frame":{"x":0,"y":0,"w":1,"h":1},"cuts":[{}]});
    let errs = validate_body("footage", &body);
    assert!(
        errs.iter().any(|e| e.to_string().contains("cuts")),
        "{errs:?}"
    );
}

#[test]
fn footage_panels_play_and_freeze_on_independent_clip_ranges() {
    let f = fx(r#""clip":"clip.mp4","out":2,"rights":"자체""#, 3.0);
    let mut parent = f.ep.scenes[0].clone();
    parent.kind = "panels".into();
    parent.body = serde_json::json!({"panels":[
        {"kind":"footage", "clip":"clip.mp4", "in":0.1, "out":0.7, "rights":"자체"},
        {"kind":"footage", "clip":"clip.mp4", "in":0.5, "out":1.8, "rights":"자체"}
    ]});
    assert!(vengine_panels::validate_body("panels", &parent.body, &validate_body).is_empty());
    let build: vengine_panels::Builder =
        std::sync::Arc::new(|s| Ok(Box::new(FootageScene::from_scene(s)?)));
    let mut scene = vengine_panels::PanelsScene::from_scene(&parent, build).unwrap();
    let size = (320, 180);
    scene
        .prepare(&PrepareCtx {
            size,
            theme: &f.theme,
            timeline: &f.tl,
            episode_dir: f.dir.path(),
        })
        .unwrap();
    let span = f.tl.scene_span(&parent);
    let draw = |elapsed: f32| {
        let mut pm = Pixmap::new(size.0, size.1).unwrap();
        scene.draw(
            &mut pm,
            &DrawCtx {
                t: span.0 + elapsed,
                frame: (elapsed * 30.0) as u32,
                span,
                size,
                theme: &f.theme,
                timeline: &f.tl,
            },
        );
        pm
    };
    let side = |pm: &Pixmap, x: i32| {
        pm.clone_rect(tiny_skia::IntRect::from_xywh(x, 0, 154, 180).unwrap())
            .unwrap()
    };
    let early = draw(0.1);
    let after_left_out = draw(0.7);
    let after_both_out = draw(1.6);
    assert_ne!(side(&early, 0).data(), side(&early, 166).data());
    assert_ne!(side(&early, 0).data(), side(&after_left_out, 0).data());
    assert_eq!(
        side(&after_left_out, 0).data(),
        side(&after_both_out, 0).data()
    );
    assert_ne!(
        side(&after_left_out, 166).data(),
        side(&after_both_out, 166).data()
    );
    assert_eq!(
        side(&after_both_out, 166).data(),
        side(&draw(2.1), 166).data()
    );
}

#[test]
fn zoom_anchor_changes_crop_and_rejects_outside() {
    let f = fx(
        r#""clip":"clip.mp4","out":1.5,"rights":"자체","zoom":[2,2],"focus":[0,0]"#,
        2.0,
    );
    let s = f.tl.scene_span(&f.ep.scenes[0]).0 + 0.5;
    let a = f.at(&f.prepare().unwrap(), s);
    let centered = fx(
        r#""clip":"clip.mp4","out":1.5,"rights":"자체","zoom":[2,2]"#,
        2.0,
    );
    let b = centered.at(&centered.prepare().unwrap(), s);
    assert!(a.data() != b.data());
    for focus in [[-0.01, 0.5], [0.5, 1.01]] {
        assert!(
            !validate_body(
                "footage",
                &serde_json::json!({"clip":"clip.mp4","out":1,"focus":focus})
            )
            .is_empty()
        );
    }
}
