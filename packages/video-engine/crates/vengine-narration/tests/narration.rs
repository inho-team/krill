use vengine_narration::align::{Word, assign_lines, cut_points};
use vengine_narration::narration;

fn tone(out: &mut Vec<f32>, secs: f32) {
    let n = (48000.0 * secs) as usize;
    let base = out.len();
    out.extend(
        (0..n).map(|i| 0.5 * ((base + i) as f32 * 440.0 * std::f32::consts::TAU / 48000.0).sin()),
    );
}

fn silence(out: &mut Vec<f32>, secs: f32) {
    out.extend(std::iter::repeat_n(0.0, (48000.0 * secs) as usize));
}

fn words_of(script: &str, mut t: f32) -> Vec<Word> {
    script
        .split_whitespace()
        .map(|w| {
            let d = 0.1 * w.chars().count() as f32;
            let word = Word {
                text: w.to_string(),
                start: t,
                end: t + d,
            };
            t += d + 0.05;
            word
        })
        .collect()
}

#[test]
fn assigns_lines_exact() {
    let lines = vec![
        "진시황이 중국을 통일했다.".to_string(),
        "그는 만리장성을 쌓았다.".to_string(),
    ];
    let mut words = words_of(&lines[0], 0.0);
    words.extend(words_of(&lines[1], 3.0));
    let a = assign_lines(&lines, &words);
    assert_eq!((a[0].first, a[0].last), (0, 2));
    assert_eq!((a[1].first, a[1].last), (3, 5));
    assert_eq!(a[0].score, 1.0);
    assert_eq!(a[1].score, 1.0);
}

#[test]
fn assigns_lines_with_asr_error() {
    let lines = vec![
        "진시황이 중국을 통일했다.".to_string(),
        "그는 만리장성을 쌓았다.".to_string(),
    ];
    let mut words = words_of("진시왕이 중국을 통일했다.", 0.0);
    words.extend(words_of(&lines[1], 3.0));
    let a = assign_lines(&lines, &words);
    assert!(a[0].score >= 0.9 && a[0].score < 1.0, "{}", a[0].score);
    assert_eq!((a[0].first, a[0].last), (0, 2));
    assert_eq!((a[1].first, a[1].last), (3, 5));
}

#[test]
fn assigns_lines_banded_for_long_scripts() {
    let line = |k: usize| {
        format!(
            "{}번째 문장은 가나다라마바사아자차카타파하 {} 입니다",
            k,
            "고노도로모보소오조초코토포호".repeat(45)
        )
    };
    let lines: Vec<String> = (0..12).map(line).collect();
    let mut words = Vec::new();
    let mut t = 0.0;
    for l in &lines {
        words.extend(words_of(l, t));
        t += 100.0;
    }
    let a = assign_lines(&lines, &words);
    let per = words.len() / 12;
    for (i, al) in a.iter().enumerate() {
        assert_eq!(
            (al.first, al.last),
            (i * per, (i + 1) * per - 1),
            "line {i}"
        );
        assert_eq!(al.score, 1.0);
    }
}

#[test]
fn cut_in_silence() {
    let mut s = Vec::new();
    tone(&mut s, 1.0);
    silence(&mut s, 0.6);
    tone(&mut s, 1.0);
    let words = vec![
        Word {
            text: "가".into(),
            start: 0.0,
            end: 1.0,
        },
        Word {
            text: "나".into(),
            start: 1.6,
            end: 2.6,
        },
    ];
    let aligns = assign_lines(&["가".into(), "나".into()], &words);
    let cuts = cut_points(&s, &aligns, &words);
    assert_eq!(cuts.len(), 1);
    assert!((1.2..=1.4).contains(&cuts[0]), "{}", cuts[0]);
}

/// When whisper reports that the last word of a sentence ended earlier than it really did, almost touching the first word of the next sentence
/// (v02 n26|n27: the end of "다릅니다." was attached to the front of n27). The cut must fall in the real pause (1.1–1.6 seconds).
#[test]
fn cut_in_real_pause_when_whisper_times_touch() {
    let mut s = Vec::new();
    tone(&mut s, 1.1);
    silence(&mut s, 0.5);
    tone(&mut s, 1.0);
    let words = vec![
        Word {
            text: "가".into(),
            start: 0.0,
            end: 0.95,
        },
        Word {
            text: "나".into(),
            start: 0.97,
            end: 2.6,
        },
    ];
    let aligns = assign_lines(&["가".into(), "나".into()], &words);
    let cuts = cut_points(&s, &aligns, &words);
    assert!((1.15..=1.55).contains(&cuts[0]), "{}", cuts[0]);
}

/// When the pause is before the whisper time (the start of the next sentence's first word is later than it really is).
#[test]
fn cut_in_real_pause_before_whisper_gap() {
    let mut s = Vec::new();
    tone(&mut s, 1.0);
    silence(&mut s, 0.5);
    tone(&mut s, 1.0);
    let words = vec![
        Word {
            text: "가".into(),
            start: 0.0,
            end: 1.6,
        },
        Word {
            text: "나".into(),
            start: 1.65,
            end: 2.5,
        },
    ];
    let aligns = assign_lines(&["가".into(), "나".into()], &words);
    let cuts = cut_points(&s, &aligns, &words);
    assert!((1.05..=1.45).contains(&cuts[0]), "{}", cuts[0]);
}

/// Cuts the words that split got from the full WAV into sentence ranges and converts them to times in the sentence WAV.
#[test]
fn slice_words_shifts_to_line_wav_time() {
    let ws = vec![
        Word {
            text: "앞".into(),
            start: 0.2,
            end: 0.5,
        },
        Word {
            text: "여든일곱곳,".into(),
            start: 3.0,
            end: 3.6,
        },
        Word {
            text: "끝".into(),
            start: 4.0,
            end: 4.4,
        },
        Word {
            text: "다음".into(),
            start: 5.2,
            end: 5.5,
        },
    ];
    let lw = narration::slice_words("n19", &ws, 2.5, 5.0);
    assert_eq!(lw.id, "n19");
    let got: Vec<(&str, f32)> = lw
        .words
        .iter()
        .map(|w| (w.text.as_str(), w.start))
        .collect();
    assert_eq!(got.len(), 2, "{got:?}");
    assert_eq!(got[0].0, "여든일곱곳,");
    assert!((got[0].1 - 0.5).abs() < 1e-5);
    assert!((lw.words[1].end - 1.9).abs() < 1e-5);
}

#[test]
fn natural_gap_and_explicit_override() {
    let base: vengine_core::Timing = serde_json::from_str("{}").unwrap();
    assert_eq!(base.gap, 0.);
    let custom: vengine_core::Timing = serde_json::from_str(r#"{"gap":0.45}"#).unwrap();
    assert_eq!(custom.gap, 0.45);
    assert_eq!(custom.added_gap(), 0.);
    let replay: vengine_core::Timing =
        serde_json::from_str(r#"{"gap":0.45,"add_gap":true}"#).unwrap();
    assert_eq!(replay.added_gap(), 0.45);
}
