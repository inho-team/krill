use std::path::Path;
use std::time::{Duration, SystemTime};

use vengine_core::words::{self, LineWords, Word};
use vengine_core::{Episode, Error, TimeRef, Timeline, WordRef};

fn lw(words: &[(&str, f32, f32)]) -> LineWords {
    LineWords {
        id: "n19".into(),
        words: words
            .iter()
            .map(|(t, s, e)| Word {
                text: t.to_string(),
                start: *s,
                end: *e,
            })
            .collect(),
    }
}

fn wr(text: &str, nth: usize) -> WordRef {
    WordRef {
        text: text.into(),
        nth,
    }
}

fn sample() -> LineWords {
    lw(&[
        ("참여", 0.10, 0.40),
        ("대학은", 0.40, 0.90),
        ("여든일곱곳,", 1.00, 1.80),
        ("다시", 2.00, 2.30),
        ("곳", 2.40, 2.60),
        ("십사", 3.00, 3.30),
        ("일", 3.30, 3.40),
        ("아침.", 3.40, 3.90),
        ("곳", 4.10, 4.30),
    ])
}

#[test]
fn finds_word_by_prefix_after_normalizing() {
    let w = sample();
    assert_eq!(words::find(&w, &wr("여든일곱", 1)), Some(1.00));
    assert_eq!(words::find(&w, &wr("대학", 1)), Some(0.40));
}

#[test]
fn finds_nth_occurrence() {
    let w = sample();
    assert_eq!(words::find(&w, &wr("곳", 1)), Some(2.40));
    assert_eq!(words::find(&w, &wr("곳", 2)), Some(4.10));
    assert_eq!(words::find(&w, &wr("곳", 3)), None);
}

#[test]
fn finds_phrase_spanning_words() {
    let w = sample();
    assert_eq!(words::find(&w, &wr("십사일아침", 1)), Some(3.00));
    assert_eq!(words::find(&w, &wr("십사 일 아침", 1)), Some(3.00));
}

#[test]
fn missing_word_is_none() {
    let w = sample();
    assert_eq!(words::find(&w, &wr("백이십사", 1)), None);
    assert_eq!(words::find(&w, &wr("87", 1)), None);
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
        w.write_sample(((i as f32 * 0.05).sin() * 10000.0) as i16)
            .unwrap();
    }
    w.finalize().unwrap();
}

fn episode(at: &str) -> Episode {
    serde_json::from_str(&format!(
        r#"{{"channel":"t","format":{{"aspect":"16:9","fps":30}},
        "lines":[{{"id":"n01","narration":"a"}},{{"id":"n19","narration":"참여 대학은 여든일곱 곳"}}],
        "scenes":[{{"kind":"board","lines":["n01","n19"],"items":[{{"type":"text","text":"87","at":"{at}"}}]}}]}}"#
    ))
    .unwrap()
}

/// Writes the WAVs of n01 and n19 (1 and 5 seconds) and the words file of n19 (after the WAV).
fn setup(write_words: bool) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    sine(&dir.path().join("n01.wav"), 1.0);
    sine(&dir.path().join("n19.wav"), 5.0);
    if write_words {
        words::save(dir.path(), &sample()).unwrap();
        let old = SystemTime::now() - Duration::from_secs(60);
        for id in ["n01", "n19"] {
            std::fs::File::options()
                .write(true)
                .open(dir.path().join(format!("{id}.wav")))
                .unwrap()
                .set_modified(old)
                .unwrap();
        }
    }
    dir
}

fn validation_msgs(r: Result<Timeline, Error>) -> String {
    match r {
        Err(Error::Validation(v)) => v.join("\n"),
        Err(e) => panic!("not a validation error: {e}"),
        Ok(_) => panic!("an error is expected"),
    }
}

#[test]
fn words_file_round_trips_in_spec_format() {
    let dir = tempfile::tempdir().unwrap();
    let p = words::save(dir.path(), &sample()).unwrap();
    assert_eq!(p, dir.path().join("n19.words.json"));
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
    assert_eq!(v["id"], "n19");
    assert_eq!(v["words"][2]["text"], "여든일곱곳,");
    assert!((v["words"][2]["start"].as_f64().unwrap() - 1.0).abs() < 1e-6);
    assert_eq!(words::load(dir.path(), "n19").unwrap(), Some(sample()));
    assert_eq!(words::load(dir.path(), "n01").unwrap(), None);
}

#[test]
fn timeline_resolves_word_ref() {
    let dir = setup(true);
    let ep = episode("n19@여든일곱+0.2");
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    let n19 = tl.lines[1].start;
    let r: TimeRef = "n19@여든일곱+0.2".parse().unwrap();
    assert!(
        (tl.resolve(&r) - (n19 + 1.0 + 0.2)).abs() < 1e-4,
        "{} vs {}",
        tl.resolve(&r),
        n19 + 1.2
    );
    let r: TimeRef = "n19@곳#2".parse().unwrap();
    assert!((tl.resolve(&r) - (n19 + 4.1)).abs() < 1e-4);
}

#[test]
fn missing_words_file_tells_to_run_narration_words() {
    let dir = setup(false);
    let m = validation_msgs(Timeline::build(&episode("n19@여든일곱"), dir.path()));
    assert!(m.contains("narration words"), "{m}");
    assert!(m.contains("n19"), "{m}");
}

#[test]
fn stale_words_file_is_error() {
    let dir = setup(true);
    let newer = SystemTime::now() + Duration::from_secs(60);
    std::fs::File::options()
        .write(true)
        .open(dir.path().join("n19.wav"))
        .unwrap()
        .set_modified(newer)
        .unwrap();
    let m = validation_msgs(Timeline::build(&episode("n19@여든일곱"), dir.path()));
    assert!(m.contains("older"), "{m}");
    assert!(m.contains("narration words"), "{m}");
}

#[test]
fn unknown_word_lists_whisper_words() {
    let dir = setup(true);
    let m = validation_msgs(Timeline::build(&episode("n19@백이십사"), dir.path()));
    assert!(m.contains("n19@백이십사"), "{m}");
    for w in ["참여", "여든일곱곳,", "아침."] {
        assert!(m.contains(w), "{w} missing: {m}");
    }
    let m = validation_msgs(Timeline::build(&episode("n19@곳#3"), dir.path()));
    assert!(m.contains("n19@곳#3"), "{m}");
}

#[test]
fn word_ref_in_audio_sfx_is_checked_too() {
    let dir = setup(true);
    let mut ep = episode("n19.start");
    ep.audio.sfx.push(
        serde_json::from_str(r#"{"file":"a.wav","at":"n19@없는말","rights":"자체"}"#).unwrap(),
    );
    let m = validation_msgs(Timeline::build(&ep, dir.path()));
    assert!(m.contains("audio.sfx[0]"), "{m}");
}

#[test]
fn episode_without_word_refs_needs_no_words_files() {
    let dir = setup(false);
    assert!(Timeline::build(&episode("n19.start+1.5"), dir.path()).is_ok());
}

fn digits_line() -> (&'static str, LineWords) {
    (
        "참여 대학은 십이 일 밤 여든일곱 곳, 십삼 일 낮 백다섯 곳으로 늘었습니다.",
        lw(&[
            ("참여", 0.0, 0.4),
            ("대학은", 0.4, 0.9),
            ("12일", 1.0, 1.4),
            ("밤", 1.5, 1.7),
            ("87곳,", 2.0, 2.6),
            ("13일", 3.0, 3.3),
            ("낮", 3.4, 3.5),
            ("105곳으로", 3.6, 4.4),
            ("늘었습니다.", 4.5, 5.2),
        ]),
    )
}

#[test]
fn locates_script_numeral_in_digit_whisper_word() {
    let (n, w) = digits_line();
    assert_eq!(words::locate(n, &w, &wr("여든일곱", 1)), Some(2.0));
    assert_eq!(words::locate(n, &w, &wr("백다섯", 1)), Some(3.6));
    assert_eq!(words::locate(n, &w, &wr("십삼 일", 1)), Some(3.0));
    assert_eq!(words::locate(n, &w, &wr("늘었습니다", 1)), Some(4.5));
}

#[test]
fn locates_inside_merged_word_proportionally() {
    let (n, w) = digits_line();
    let t = words::locate(n, &w, &wr("곳", 2)).unwrap();
    assert!(t > 3.6 && t < 4.4, "{t}");
    assert_eq!(words::locate(n, &w, &wr("곳", 3)), None);
}

#[test]
fn locates_script_word_misheard_by_whisper() {
    let w = lw(&[
        ("제석", 0.2, 0.5),
        ("180명", 0.5, 1.5),
        ("가운데", 1.6, 2.0),
    ]);
    let n = "재석 백팔십 명 가운데";
    assert_eq!(words::locate(n, &w, &wr("재석", 1)), Some(0.2));
    assert_eq!(words::locate(n, &w, &wr("가운데", 1)), Some(1.6));
}

#[test]
fn whisper_spelling_still_works_as_fallback() {
    let (n, w) = digits_line();
    assert_eq!(words::locate(n, &w, &wr("87곳", 1)), Some(2.0));
    assert_eq!(words::locate(n, &w, &wr("없는말", 1)), None);
}
