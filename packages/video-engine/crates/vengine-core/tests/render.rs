use std::path::Path;
use std::process::Command;

use tiny_skia::{Color, Pixmap};
use vengine_core::*;

struct Solid;
impl SceneRenderer for Solid {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, pm: &mut Pixmap, _: &DrawCtx) {
        pm.fill(Color::from_rgba8(30, 60, 120, 255));
    }
}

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
        w.write_sample((v * 20000.0) as i16).unwrap();
    }
    w.finalize().unwrap();
}

fn run(out: &Path) -> Timeline {
    try_run(out, 0.6, Box::new(Solid), false).unwrap()
}

fn try_run(
    out: &Path,
    lead: f32,
    scene: Box<dyn SceneRenderer>,
    silent: bool,
) -> Result<Timeline, Error> {
    try_run_with(out, lead, scene, |a| {
        if silent {
            a.iter_mut().for_each(|s| *s = 0.0);
        }
    })
}

fn try_run_with(
    out: &Path,
    lead: f32,
    scene: Box<dyn SceneRenderer>,
    shape: impl FnOnce(&mut Vec<f32>),
) -> Result<Timeline, Error> {
    let dir = tempfile::tempdir().unwrap();
    sine(&dir.path().join("n01.wav"), 1.0);
    let ep: Episode = serde_json::from_str(
        &r#"{"channel":"t","format":{"aspect":"16:9","fps":30},
        "timing":{"lead_in":LEAD,"gap":0.45,"outro":1.0},
        "lines":[{"id":"n01","narration":"a"}],
        "scenes":[{"kind":"solid","lines":["n01"]}]}"#
            .replace("LEAD", &lead.to_string()),
    )
    .unwrap();
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    let mut audio = narration_track(&ep, &tl, dir.path()).unwrap();
    shape(&mut audio);
    let mut sc: Vec<Box<dyn SceneRenderer>> = vec![scene];
    let theme = Theme::default();
    let pc = PrepareCtx {
        size: (1920, 1080),
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    };
    sc[0].prepare(&pc).unwrap();
    let mut log = RenderLog::default();
    render_episode(&ep, &tl, sc, None, &[], &theme, &audio, out, &mut log)?;
    Ok(tl)
}

struct Boom;
impl SceneRenderer for Boom {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        if ctx.frame >= 20 {
            panic!("boom");
        }
        pm.fill(Color::from_rgba8(30, 60, 120, 255));
    }
}

#[test]
fn failed_render_leaves_no_output() {
    let d = tempfile::tempdir().unwrap();
    let out = d.path().join("out.mp4");
    let r = std::panic::catch_unwind(|| try_run(&out, 0.6, Box::new(Boom), false));
    assert!(r.is_err() || r.unwrap().is_err());
    assert!(!out.exists());
}

/// A scene that reports it cannot draw from frame 10 on
#[derive(Default)]
struct Broken(std::sync::atomic::AtomicBool);
impl SceneRenderer for Broken {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, _: &mut Pixmap, ctx: &DrawCtx) {
        if ctx.frame >= 10 {
            self.0.store(true, std::sync::atomic::Ordering::Relaxed);
        }
    }
    fn failure(&self) -> Option<String> {
        let failed = self.0.load(std::sync::atomic::Ordering::Relaxed);
        failed.then(|| "lost the GPU".into())
    }
}

#[test]
fn reported_draw_failure_fails_the_render() {
    let d = tempfile::tempdir().unwrap();
    let out = d.path().join("out.mp4");
    let e = try_run(&out, 0.6, Box::<Broken>::default(), false).unwrap_err();
    assert!(e.to_string().contains("lost the GPU"), "{e}");
    assert!(!out.exists());
}

#[test]
fn silent_audio_renders() {
    let d = tempfile::tempdir().unwrap();
    let out = d.path().join("out.mp4");
    try_run(&out, 0.6, Box::new(Solid), true).unwrap();
    assert!(out.exists());
}

#[test]
fn frame_count_is_ceil_total_fps() {
    let d = tempfile::tempdir().unwrap();
    let out = d.path().join("out.mp4");
    let tl = try_run(&out, 1.0, Box::new(Solid), false).unwrap();
    assert!((tl.total - 3.0).abs() < 1e-3);
    let o = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-count_frames",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=nb_read_frames",
            "-of",
            "default=nw=1:nk=1",
        ])
        .arg(&out)
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&o.stdout).trim(), "90");
}

fn probe(out: &Path, entries: &str, sel: &str) -> String {
    let o = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-select_streams",
            sel,
            "-show_entries",
            entries,
            "-of",
            "default=nw=1",
        ])
        .arg(out)
        .output()
        .unwrap();
    String::from_utf8_lossy(&o.stdout).into()
}

#[test]
fn renders_solid_scene() {
    let d = tempfile::tempdir().unwrap();
    let out = d.path().join("out.mp4");
    let tl = run(&out);
    let v = probe(&out, "stream=width,height,r_frame_rate,duration", "v:0");
    assert!(v.contains("width=1920") && v.contains("height=1080"), "{v}");
    assert!(v.contains("r_frame_rate=30/1"), "{v}");
    let dur: f32 = v
        .lines()
        .find_map(|l| l.strip_prefix("duration="))
        .unwrap()
        .parse()
        .unwrap();
    assert!((dur - tl.total).abs() <= 0.1, "{dur} vs {}", tl.total);
    assert!(probe(&out, "stream=codec_name", "a:0").contains("aac"));
}

#[test]
fn path_with_space_and_hangul() {
    let d = tempfile::tempdir().unwrap();
    let out = d.path().join("채널 다").join("v01").join("out.mp4");
    run(&out);
    assert!(out.exists());
}

/// (integrated loudness LUFS, true peak dBTP)
fn loudness(out: &Path) -> (f32, f32) {
    let o = Command::new("ffmpeg")
        .args(["-nostats", "-i"])
        .arg(out)
        .args(["-af", "ebur128=peak=true", "-f", "null", "-"])
        .output()
        .unwrap();
    let err = String::from_utf8_lossy(&o.stderr);
    let i = err.rfind("I:").unwrap();
    let lufs: f32 = err[i + 2..]
        .split_whitespace()
        .next()
        .unwrap()
        .parse()
        .unwrap();
    let p = err.rfind("Peak:").unwrap();
    let tp: f32 = err[p + 5..]
        .split_whitespace()
        .next()
        .unwrap()
        .parse()
        .unwrap();
    (lufs, tp)
}

#[test]
fn loudness_near_target() {
    let d = tempfile::tempdir().unwrap();
    let out = d.path().join("out.mp4");
    run(&out);
    let (lufs, _) = loudness(&out);
    assert!((lufs + 14.0).abs() <= 1.0, "{lufs}");
}

/// A signal like real TTS: low average loudness (around -20 LUFS) with momentary peaks near 0 dBFS.
/// Linear loudnorm alone cannot reach the target because of the peak ceiling (-15.6 LUFS in the first episode).
#[test]
fn loudness_reaches_target_for_quiet_peaky_speech() {
    let d = tempfile::tempdir().unwrap();
    let out = d.path().join("out.mp4");
    try_run_with(&out, 0.6, Box::new(Solid), |a| {
        let n = a.len();
        for (i, s) in a.iter_mut().enumerate() {
            *s *= 0.25;
            if i % 4800 < 3 && i > 0 && i < n {
                *s = 0.97;
            }
        }
    })
    .unwrap();
    let (lufs, tp) = loudness(&out);
    assert!((lufs + 14.0).abs() <= 1.0, "loudness {lufs} LUFS");
    assert!(tp <= -1.0, "true peak {tp} dBTP");
}

/// A scene that leaves one scene text box at the same place every frame
struct StaticText;
impl SceneRenderer for StaticText {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, pm: &mut Pixmap, _: &DrawCtx) {
        pm.fill(Color::from_rgba8(30, 60, 120, 255));
    }
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        self.draw(pm, ctx);
        log.push(TextBox {
            frame: 0,
            x: 100.0,
            y: 950.0,
            w: 400.0,
            h: 40.0,
            px: 32.0,
            lines: 1,
            kind: BoxKind::Scene,
        });
    }
}

/// A layer that leaves a subtitle box at the bottom of the screen from frame 10 on
struct LateCaption;
impl Overlay for LateCaption {
    fn draw(&self, _: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        if ctx.frame >= 10 {
            log.push(TextBox {
                frame: ctx.frame,
                x: 200.0,
                y: 930.0,
                w: 1500.0,
                h: 70.0,
                px: 54.0,
                lines: 1,
                kind: BoxKind::Caption,
            });
        }
    }
}

/// Scene text is recorded only for the frame where it first appears, but a later frame where it overlaps subtitles is recorded once too (for the QA subtitle overlap check).
#[test]
fn scene_box_overlapping_a_later_caption_is_logged_with_that_frame() {
    let dir = tempfile::tempdir().unwrap();
    sine(&dir.path().join("n01.wav"), 1.0);
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"t","format":{"aspect":"16:9","fps":30},"timing":{"lead_in":0.6,"gap":0.45,"outro":1.0},
        "lines":[{"id":"n01","narration":"a"}],"scenes":[{"kind":"solid","lines":["n01"]}]}"#,
    )
    .unwrap();
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    let audio = narration_track(&ep, &tl, dir.path()).unwrap();
    let theme = Theme::default();
    let overlays: Vec<Box<dyn Overlay>> = vec![Box::new(LateCaption)];
    let mut log = RenderLog::default();
    let out = dir.path().join("out.mp4");
    render_episode(
        &ep,
        &tl,
        vec![Box::new(StaticText)],
        None,
        &overlays,
        &theme,
        &audio,
        &out,
        &mut log,
    )
    .unwrap();
    let scene: Vec<u32> = log
        .text_boxes
        .iter()
        .filter(|b| b.kind == BoxKind::Scene)
        .map(|b| b.frame)
        .collect();
    assert_eq!(scene, vec![0, 10], "{scene:?}");
}
