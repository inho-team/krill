use std::path::Path;

use vengine_core::{Episode, TimeRef, Timeline, narration_track, read_mono48, write_srt};

fn ep() -> Episode {
    serde_json::from_str(
        r#"{"channel":"t","format":{"aspect":"16:9","fps":30},
        "timing":{"lead_in":0.6,"gap":0.45,"add_gap":true,"outro":2.2},
        "lines":[{"id":"n01","narration":"a"},{"id":"n02","narration":"b"}],
        "scenes":[{"kind":"map","lines":["n01","n02"]}]}"#,
    )
    .unwrap()
}

fn sine(path: &Path, rate: u32, ch: u16, secs: f32) {
    let spec = hound::WavSpec {
        channels: ch,
        sample_rate: rate,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(path, spec).unwrap();
    for i in 0..(rate as f32 * secs) as usize {
        let v = (i as f32 * 440.0 * std::f32::consts::TAU / rate as f32).sin();
        for _ in 0..ch {
            w.write_sample((v * 20000.0) as i16).unwrap();
        }
    }
    w.finalize().unwrap();
}

fn setup() -> (tempfile::TempDir, Episode, Timeline) {
    let dir = tempfile::tempdir().unwrap();
    let ep = ep();
    for id in ["n01", "n02"] {
        sine(&dir.path().join(format!("{id}.wav")), 48000, 1, 1.0);
    }
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    (dir, ep, tl)
}

#[test]
fn line_times() {
    let (_d, _ep, tl) = setup();
    let near = |a: f32, b: f32| (a - b).abs() < 1e-3;
    assert!(near(tl.lines[0].start, 0.6) && near(tl.lines[0].end, 1.6));
    assert!(near(tl.lines[1].start, 2.05) && near(tl.lines[1].end, 3.05));
    assert!(near(tl.total, 5.25));
}

#[test]
fn resolves_refs() {
    let (_d, _ep, tl) = setup();
    let r: TimeRef = "n02.end-0.3".parse().unwrap();
    assert!((tl.resolve(&r) - 2.75).abs() < 1e-3);
}

#[test]
fn srt_format() {
    let (d, ep, tl) = setup();
    let p = d.path().join("a.srt");
    write_srt(&ep, &tl, &p).unwrap();
    let s = std::fs::read_to_string(&p).unwrap();
    assert!(s.starts_with("1\n00:00:00,600 --> 00:00:01,870\n"), "{s}");
}

#[test]
fn accepts_24k_stereo() {
    let dir = tempfile::tempdir().unwrap();
    let p = dir.path().join("공백 있는 폴더 a.wav");
    sine(&p, 24000, 2, 1.0);
    let v = read_mono48(&p).unwrap();
    assert!((v.len() as i64 - 48000).abs() <= 1, "{}", v.len());
}

#[test]
fn narration_track_len() {
    let (d, ep, tl) = setup();
    let t = narration_track(&ep, &tl, d.path()).unwrap();
    assert!((t.len() as i64 - (5.25f32 * 48000.0) as i64).abs() <= 1);
    assert!(t[..(0.6 * 48000.0) as usize - 1].iter().all(|s| *s == 0.0));
    assert!(
        t[(1.0 * 48000.0) as usize..48000 + 100]
            .iter()
            .any(|s| s.abs() > 0.1)
    );
}

#[test]
fn scene_spans_with_title() {
    let dir = tempfile::tempdir().unwrap();
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"t","format":{"aspect":"16:9","fps":30},
        "lines":[{"id":"n01","narration":"a"},{"id":"n02","narration":"b"}],
        "scenes":[{"kind":"map","lines":["n01"]},{"kind":"map","lines":["n02"]},{"kind":"title"}]}"#,
    )
    .unwrap();
    for id in ["n01", "n02"] {
        sine(&dir.path().join(format!("{id}.wav")), 48000, 1, 1.0);
    }
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    let near = |a: (f32, f32), b: (f32, f32)| (a.0 - b.0).abs() < 1e-3 && (a.1 - b.1).abs() < 1e-3;
    assert!(near(tl.scene_span(&ep.scenes[0]), (0.0, 1.6)));
    assert!(near(tl.scene_span(&ep.scenes[1]), (1.6, 2.6)));
    assert!(near(tl.scene_span(&ep.scenes[2]), (2.6, 4.8)));
}

fn build(json_scenes: &str, timing: &str) -> (tempfile::TempDir, Episode, Timeline) {
    let dir = tempfile::tempdir().unwrap();
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"t","format":{{"aspect":"16:9","fps":30}},"timing":{timing},
        "lines":[{{"id":"n01","narration":"a"}},{{"id":"n02","narration":"b"}}],
        "scenes":{json_scenes}}}"#
    ))
    .unwrap();
    for id in ["n01", "n02"] {
        sine(&dir.path().join(format!("{id}.wav")), 48000, 1, 1.0);
    }
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    (dir, ep, tl)
}

/// Even with an outro shorter than the gap, the last title has time to finish its fade (0.5 seconds) and hold.
#[test]
fn last_title_gets_full_fade_even_with_short_outro() {
    let (_d, ep, tl) = build(
        r#"[{"kind":"map","lines":["n01","n02"]},{"kind":"title","text":"끝"}]"#,
        r#"{"lead_in":0.6,"gap":0.45,"add_gap":true,"outro":0.3}"#,
    );
    let (s, e) = tl.scene_span(&ep.scenes[1]);
    assert!(
        (e - tl.total).abs() < 1e-4,
        "title runs to the end of the video: {s}..{e}, total {}",
        tl.total
    );
    assert!(
        e - s >= 1.0 - 1e-4,
        "title section {s}..{e} is under 1 second"
    );
    assert!(
        tl.scene_spans()
            .windows(2)
            .all(|w| w[0].1 <= w[1].0 + 1e-4 && w[0].0 <= w[1].0),
        "{:?}",
        tl.scene_spans()
    );
}

/// First scene with signature: the signature takes 0–1.6 seconds on its own and the sentences start after it at lead_in.
#[test]
fn signature_gets_own_slot_before_narration() {
    let (_d, ep, tl) = build(
        r#"[{"kind":"map","lines":["n01","n02"],"signature":true},{"kind":"title","text":"끝"}]"#,
        r#"{"lead_in":0.6,"gap":0.45,"add_gap":true,"outro":2.2}"#,
    );
    let near = |a: f32, b: f32| (a - b).abs() < 1e-3;
    assert_eq!(
        tl.signature_span(),
        Some((0.0, vengine_core::SIGNATURE_SECS))
    );
    assert!(
        near(tl.lines[0].start, vengine_core::SIGNATURE_SECS + 0.6),
        "{}",
        tl.lines[0].start
    );
    assert!(near(
        tl.scene_span(&ep.scenes[0]).0,
        vengine_core::SIGNATURE_SECS
    ));
    let r: TimeRef = "n01.start+0.5".parse().unwrap();
    assert!(near(tl.resolve(&r), vengine_core::SIGNATURE_SECS + 1.1));
    assert!(near(tl.total, vengine_core::SIGNATURE_SECS + 5.25));
    let (_d, _ep, tl) = build(
        r#"[{"kind":"map","lines":["n01","n02"]}]"#,
        r#"{"lead_in":0.6,"gap":0.45,"add_gap":true,"outro":2.2}"#,
    );
    assert_eq!(tl.signature_span(), None);
    assert!(near(tl.lines[0].start, 0.6));
}

#[test]
fn zero_gap_keeps_contiguous_samples_on_long_timeline() {
    let dir = tempfile::tempdir().unwrap();
    let mut episode = ep();
    episode.timing.gap = 0.;
    episode.timing.lead_in = 400.;
    for id in ["n01", "n02"] {
        sine(
            &dir.path().join(format!("{id}.wav")),
            48000,
            1,
            48001.0 / 48000.0,
        );
    }
    let tl = Timeline::build(&episode, dir.path()).unwrap();
    let track = narration_track(&episode, &tl, dir.path()).unwrap();
    let samples = read_mono48(&dir.path().join("n01.wav")).unwrap();
    let at = 400 * 48000 + samples.len();
    assert_eq!(&track[at..at + 10], &samples[..10]);
}

#[test]
fn recorded_pauses_win_over_legacy_gap_in_video_and_srt() {
    for gap in [0.16, 0.18, 0.45] {
        let (dir, ep, tl) = build(
            r#"[{"kind":"map","lines":["n01"]},{"kind":"map","lines":["n02"]},{"kind":"title"}]"#,
            &format!(r#"{{"gap":{gap}}}"#),
        );
        assert_eq!(tl.lines[1].start, tl.lines[0].end);
        assert_eq!(tl.scene_span(&ep.scenes[2]).0, tl.lines[1].end);
        let srt = dir.path().join("test.srt");
        write_srt(&ep, &tl, &srt).unwrap();
        let text = std::fs::read_to_string(srt).unwrap();
        assert!(text.contains("00:00:00,600 --> 00:00:01,600"));
        assert!(text.contains("00:00:01,600 --> 00:00:02,600"));
    }
}
