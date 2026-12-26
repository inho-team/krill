use std::path::Path;

use tiny_skia::{Color, Pixmap};
use vengine_core::transition::{TransitionKind, blend_at, parse};
use vengine_core::*;

fn silent(path: &Path, secs: f32) {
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

#[test]
fn parse_defaults_and_errors() {
    let t = parse(&serde_json::json!({"transition": {"type": "dissolve"}}))
        .unwrap()
        .unwrap();
    assert_eq!(t.kind, TransitionKind::Dissolve);
    assert!((t.dur - 0.5).abs() < 1e-6);
    let t = parse(&serde_json::json!({"transition": {"type": "dip_white", "dur": 0.8}}))
        .unwrap()
        .unwrap();
    assert_eq!(t.kind, TransitionKind::DipWhite);
    for (name, kind) in [
        ("zoom", TransitionKind::Zoom),
        ("slide", TransitionKind::Slide),
        ("glitch", TransitionKind::Glitch),
    ] {
        assert_eq!(
            parse(&serde_json::json!({"transition": {"type": name}}))
                .unwrap()
                .unwrap()
                .kind,
            kind
        );
    }
    assert!(parse(&serde_json::json!({})).unwrap().is_none());
    for (bad, word) in [
        (serde_json::json!({"type": "wipe"}), "type"),
        (serde_json::json!({"type": "dissolve", "dur": 1.5}), "dur"),
        (serde_json::json!({"type": "dissolve", "dur": 0}), "dur"),
        (serde_json::json!({"type": "dissolve", "ease": 1}), "ease"),
        (serde_json::json!("dissolve"), "transition"),
    ] {
        let e = parse(&serde_json::json!({ "transition": bad }))
            .err()
            .unwrap();
        assert!(e.contains(word), "{word}: {e}");
    }
}

#[test]
fn window_is_centered_on_boundary_and_clamped_by_scene_length() {
    let spans = [(0.0, 4.0), (4.0, 8.0), (8.0, 8.4)];
    let tr = |s: &str| parse(&serde_json::json!({"transition": {"type": s, "dur": 1.0}})).unwrap();
    let trans = vec![None, tr("dissolve"), tr("dip_black")];
    assert!(blend_at(3.4, &spans, &trans).is_none());
    let b = blend_at(3.6, &spans, &trans).unwrap();
    assert_eq!((b.from, b.to), (0, 1));
    assert!((b.u - 0.1).abs() < 1e-4, "{}", b.u);
    assert!((blend_at(4.0, &spans, &trans).unwrap().u - 0.5).abs() < 1e-4);
    assert!(blend_at(4.6, &spans, &trans).is_none());
    assert!(blend_at(7.75, &spans, &trans).is_none());
    let b = blend_at(7.9, &spans, &trans).unwrap();
    assert_eq!((b.from, b.to, b.kind), (1, 2, TransitionKind::DipBlack));
    assert!((b.u - 0.25).abs() < 1e-4, "{}", b.u);
}

#[test]
fn validation_rejects_first_scene_and_bad_fields() {
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"t","format":{"aspect":"16:9","fps":30},
        "lines":[{"id":"n01","narration":"a"},{"id":"n02","narration":"b"}],
        "scenes":[{"kind":"card","lines":["n01"],"transition":{"type":"dissolve"}},
                  {"kind":"card","lines":["n02"],"transition":{"type":"spin"}}]}"#,
    )
    .unwrap();
    let errs: Vec<String> = validate(&ep)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect();
    assert!(
        errs.iter().any(|e| e.contains("scene 1(card)")
            && e.contains("transition")
            && e.contains("first scene")),
        "{errs:?}"
    );
    assert!(
        errs.iter()
            .any(|e| e.contains("scene 2(card)") && e.contains("transition") && e.contains("spin")),
        "{errs:?}"
    );
}

/// Solid-color scene (leaves one text box)
struct Fill([u8; 3]);
impl SceneRenderer for Fill {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, pm: &mut Pixmap, _: &DrawCtx) {
        pm.fill(Color::from_rgba8(self.0[0], self.0[1], self.0[2], 255));
    }
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        self.draw(pm, ctx);
        log.push(TextBox {
            frame: 0,
            x: self.0[0] as f32,
            y: 10.0,
            w: 10.0,
            h: 10.0,
            px: 40.0,
            lines: 1,
            kind: BoxKind::Scene,
        });
    }
}

/// Top layer that covers the top left 20×20 in white (in place of the episode overlay)
struct Top;
impl SceneRenderer for Top {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, pm: &mut Pixmap, _: &DrawCtx) {
        let mut p = tiny_skia::Paint::default();
        p.set_color_rgba8(255, 255, 255, 255);
        pm.fill_rect(
            tiny_skia::Rect::from_xywh(0.0, 0.0, 20.0, 20.0).unwrap(),
            &p,
            tiny_skia::Transform::identity(),
            None,
        );
    }
}

fn two_scene(kind: &str) -> (tempfile::TempDir, Episode, Timeline) {
    let dir = tempfile::tempdir().unwrap();
    silent(&dir.path().join("n01.wav"), 2.0);
    silent(&dir.path().join("n02.wav"), 2.0);
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"t","format":{{"aspect":"16:9","fps":30}},"timing":{{"lead_in":0.5,"gap":0.5,"outro":1.0}},
        "lines":[{{"id":"n01","narration":"a"}},{{"id":"n02","narration":"b"}}],
        "scenes":[{{"kind":"solid","lines":["n01"]}},{{"kind":"solid","lines":["n02"],"transition":{{"type":"{kind}","dur":0.6}}}}]}}"#
    ))
    .unwrap();
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    (dir, ep, tl)
}

fn frame_at(kind: &str, dt: f32) -> ([u8; 3], [u8; 3], Vec<TextBox>) {
    let (_dir, ep, tl) = two_scene(kind);
    let scenes: Vec<Box<dyn SceneRenderer>> =
        vec![Box::new(Fill([200, 0, 0])), Box::new(Fill([0, 0, 200]))];
    let theme = Theme::default();
    let top = Top;
    let comp = Composer::new(&ep, &tl, &scenes, Some(&top), &theme);
    let b = tl.scene_spans()[1].0;
    let mut pm = Pixmap::new(64, 36).unwrap();
    let mut log = Vec::new();
    comp.draw(&mut pm, (b + dt).max(0.0), 0, &mut log);
    let px = |x, y| {
        let p = pm.pixel(x, y).unwrap();
        [p.red(), p.green(), p.blue()]
    };
    (px(40, 30), px(5, 5), log)
}

#[test]
fn dissolve_mixes_both_scenes_and_top_layer_is_drawn_once() {
    let (mid, top, log) = frame_at("dissolve", 0.0);
    assert!(
        (90..=110).contains(&mid[0]) && (90..=110).contains(&mid[2]),
        "{mid:?}"
    );
    assert_eq!(top, [255, 255, 255], "the top layer is not blended");
    let xs: Vec<f32> = log
        .iter()
        .filter(|b| b.kind == BoxKind::Scene)
        .map(|b| b.x)
        .collect();
    assert!(xs.contains(&200.0) && xs.contains(&0.0), "{xs:?}");
    let (before, _, log) = frame_at("dissolve", -0.5);
    assert_eq!(before, [200, 0, 0]);
    assert_eq!(log.len(), 1);
    let (after, _, _) = frame_at("dissolve", 0.31);
    assert_eq!(after, [0, 0, 200]);
}

#[test]
fn dips_pass_through_black_or_white() {
    let (mid, top, _) = frame_at("dip_black", 0.0);
    assert!(mid.iter().all(|c| *c <= 3), "{mid:?}");
    assert_eq!(top, [255, 255, 255]);
    let (mid, _, _) = frame_at("dip_white", 0.0);
    assert!(mid.iter().all(|c| *c >= 252), "{mid:?}");
    let (q, _, log) = frame_at("dip_black", -0.15);
    assert!(q[0] > 40 && q[0] < 190 && q[2] == 0, "{q:?}");
    assert_eq!(log.len(), 1, "dip draws only one scene at a time");
}

/// Transitions do not change the video length (frame count).
#[test]
fn render_with_transition_keeps_frame_count() {
    let (dir, ep, tl) = two_scene("dissolve");
    let scenes: Vec<Box<dyn SceneRenderer>> =
        vec![Box::new(Fill([200, 0, 0])), Box::new(Fill([0, 0, 200]))];
    let theme = Theme::default();
    let audio = vec![0.0f32; (tl.total * 48000.0) as usize];
    let out = dir.path().join("out.mp4");
    let mut log = RenderLog::default();
    render_episode(&ep, &tl, scenes, None, &[], &theme, &audio, &out, &mut log).unwrap();
    let probe = std::process::Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-count_frames",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=nb_read_frames",
            "-of",
            "csv=p=0",
        ])
        .arg(&out)
        .output()
        .unwrap();
    let n: u32 = String::from_utf8_lossy(&probe.stdout)
        .trim()
        .parse()
        .unwrap();
    assert_eq!(n, (tl.total * 30.0 - 1e-3).ceil() as u32);
}

/// slide: the incoming scene pushes in from the right. In the middle of the window, the right half of the screen is the incoming scene.
#[test]
fn slide_pushes_incoming_from_right_and_drops_text_boxes() {
    let (early, _, _) = frame_at("slide", -0.15);
    assert_eq!(
        early,
        [200, 0, 0],
        "early on, the right side is still the outgoing scene"
    );
    let (mid, top, log) = frame_at("slide", 0.0);
    assert_eq!(mid, [0, 0, 200]);
    assert_eq!(top, [255, 255, 255], "the top layer is not pushed");
    assert!(
        log.iter().all(|b| b.x != 200.0 && b.x != 0.0),
        "text boxes of the pushed scene are not recorded: {log:?}"
    );
    let (after, _, _) = frame_at("slide", 0.31);
    assert_eq!(after, [0, 0, 200]);
}

/// zoom: in the middle of the window, both scenes show through each other.
#[test]
fn zoom_blends_scaled_scenes() {
    let (mid, _, _) = frame_at("zoom", 0.0);
    assert!(mid[0] > 30 && mid[2] > 30, "{mid:?}");
    let (before, _, _) = frame_at("zoom", -0.5);
    assert_eq!(before, [200, 0, 0]);
}

/// glitch: the outgoing scene before the boundary and the incoming scene after it (a solid color stays the same even when smeared)
#[test]
fn glitch_cuts_at_boundary() {
    let (a, _, log) = frame_at("glitch", -0.1);
    assert_eq!(a, [200, 0, 0]);
    assert_eq!(log.len(), 1);
    let (b, _, _) = frame_at("glitch", 0.1);
    assert_eq!(b, [0, 0, 200]);
}

#[test]
fn glitch_effect_shifts_channels() {
    let mut pm = Pixmap::new(200, 100).unwrap();
    pm.fill(Color::BLACK);
    for y in 0..100 {
        for x in 98..102 {
            let i = ((y * 200 + x) * 4) as usize;
            pm.data_mut()[i..i + 3].copy_from_slice(&[255, 255, 255]);
        }
    }
    vengine_core::transition::glitch(&mut pm, 1.0, 7);
    let split = pm.data().chunks_exact(4).any(|p| p[0] != p[2]);
    assert!(split);
}
