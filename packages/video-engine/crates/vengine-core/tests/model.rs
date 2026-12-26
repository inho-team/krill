use vengine_core::*;

fn ep(json: &str) -> Episode {
    serde_json::from_str(json).expect("parse")
}

fn base(scenes: &str, audio: &str) -> String {
    format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
"lines":[{{"id":"n01","narration":"하나","caption":[["하나","w"]]}},{{"id":"n02","narration":"둘","caption":[]}}],
"scenes":{scenes},"audio":{audio}}}"#
    )
}

fn msgs(r: Result<(), Vec<ValidationError>>) -> String {
    r.unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn parses_time_refs() {
    let t: TimeRef = "n02.end-0.3".parse().unwrap();
    assert_eq!(
        (t.line.as_deref(), t.anchor, t.offset),
        (Some("n02"), Anchor::End, -0.3)
    );
    let t: TimeRef = "n01.start+0.5".parse().unwrap();
    assert_eq!(
        (t.line.as_deref(), t.anchor, t.offset),
        (Some("n01"), Anchor::Start, 0.5)
    );
    let t: TimeRef = "3.2".parse().unwrap();
    assert_eq!((t.line, t.anchor, t.offset), (None, Anchor::Abs, 3.2));
    assert!("n01.middle".parse::<TimeRef>().is_err());
}

#[test]
fn parses_word_time_refs() {
    let t: TimeRef = "n19@여든일곱".parse().unwrap();
    assert_eq!(
        (t.line.as_deref(), t.anchor, t.offset),
        (Some("n19"), Anchor::Start, 0.0)
    );
    assert_eq!(
        t.word,
        Some(WordRef {
            text: "여든일곱".into(),
            nth: 1
        })
    );
    let t: TimeRef = "n19@여든일곱+0.2".parse().unwrap();
    assert_eq!(
        t.word,
        Some(WordRef {
            text: "여든일곱".into(),
            nth: 1
        })
    );
    assert!((t.offset - 0.2).abs() < 1e-6);
    let t: TimeRef = "n19@곳#2+0.2".parse().unwrap();
    assert_eq!(
        (
            t.line.as_deref(),
            t.word.as_ref().map(|w| (w.text.as_str(), w.nth))
        ),
        (Some("n19"), Some(("곳", 2)))
    );
    assert!((t.offset - 0.2).abs() < 1e-6);
    let t: TimeRef = "n19@곳#2-0.1".parse().unwrap();
    assert!((t.offset + 0.1).abs() < 1e-6);
    let t: TimeRef = "n07@십사 일 아침".parse().unwrap();
    assert_eq!(t.word.unwrap().text, "십사 일 아침");
    for bad in [
        "n19@",
        "@x",
        "n19@#2",
        "n19@곳#0",
        "n19@곳#x",
        "n19@+0.2",
        "n1 9@곳",
    ] {
        assert!(bad.parse::<TimeRef>().is_err(), "{bad}");
    }
    let t: TimeRef = "n01.start+0.5".parse().unwrap();
    assert_eq!(t.word, None);
}

#[test]
fn word_time_refs_round_trip() {
    for s in [
        "n19@여든일곱",
        "n19@여든일곱+0.2",
        "n19@곳#2",
        "n19@곳#2+0.2",
        "n19@곳-0.3",
        "n07@십사 일 아침",
    ] {
        let t: TimeRef = s.parse().unwrap();
        assert_eq!(t.to_string(), s);
        let j = serde_json::to_string(&t).unwrap();
        let back: TimeRef = serde_json::from_str(&j).unwrap();
        assert_eq!(back, t);
    }
}

#[test]
fn parses_minimal_episode() {
    let e = ep(r#"{
      "channel": "채널 다",
      "format": { "aspect": "16:9", "fps": 30 },
      "timing": { "lead_in": 0.6, "gap": 0.45, "outro": 2.2 },
      "lines": [
        { "id": "n01", "narration": "읽는 대로", "caption": [["서울", "w"], ["강조", "y"]] },
        { "id": "n02", "narration": "둘째" }
      ],
      "scenes": [
        { "kind": "map", "lines": ["n01", "n02"],
          "camera": [ { "at": "n01.start", "lon": 127.0, "lat": 37.5, "zoom": 1000 } ],
          "highlight": [ { "iso": "KOR", "at": "n01.start+0.5" } ],
          "pins": [ { "label": "서울", "lon": 126.98, "lat": 37.57, "at": "n02.start" } ] },
        { "kind": "title", "lines": [], "text": "끝" }
      ]
    }"#);
    assert_eq!(e.scenes[0].kind, "map");
    assert!(e.scenes[0].body["camera"].is_array());
    assert_eq!(e.format.aspect.size(), (1920, 1080));
    assert_eq!(e.lines[0].caption[1].1, Ink::Y);
    assert_eq!(
        e.timing,
        Timing {
            gap: 0.45,
            ..Timing::default()
        }
    );
    assert!(e.audio.sfx.is_empty());
    assert!(validate(&e).is_ok());
}

#[test]
fn rejects_unknown_line() {
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n01","n02","n09"]}]"#,
        "{}",
    ));
    assert!(msgs(validate(&e)).contains("n09"));
}

#[test]
fn rejects_uncovered_line() {
    let e = ep(&base(r#"[{"kind":"map","lines":["n01"]}]"#, "{}"));
    assert!(msgs(validate(&e)).contains("n02"));
}

#[test]
fn rejects_overlapping_scenes() {
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n01"]},{"kind":"board","lines":["n01","n02"]}]"#,
        "{}",
    ));
    let m = msgs(validate(&e));
    assert!(m.contains("n01") && m.contains("both"), "{m}");
}

#[test]
fn rejects_missing_rights() {
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n01","n02"]}]"#,
        r#"{"sfx":[{"file":"a.wav","at":"n01.start","gain_db":0,"rights":""}]}"#,
    ));
    assert!(msgs(validate(&e)).contains("rights"));
}

#[test]
fn rejects_non_contiguous_and_empty_non_title() {
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n02","n01"]},{"kind":"board","lines":[]}]"#,
        "{}",
    ));
    let m = msgs(validate(&e));
    assert!(m.contains("consecutive") && m.contains("board"), "{m}");
}

#[test]
fn title_must_be_last_lineless_and_single() {
    let e = ep(&base(
        r#"[{"kind":"title","text":"처음"},{"kind":"map","lines":["n01","n02"]}]"#,
        "{}",
    ));
    let m = msgs(validate(&e));
    assert!(m.contains("scene 1") && m.contains("title"), "{m}");
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n01","n02"]},{"kind":"title","text":"a"},{"kind":"title","text":"b"}]"#,
        "{}",
    ));
    let m = msgs(validate(&e));
    assert!(m.contains("scene 2") && !m.contains("scene 3"), "{m}");
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n01"]},{"kind":"title","lines":["n02"],"text":"a"}]"#,
        "{}",
    ));
    let m = msgs(validate(&e));
    assert!(m.contains("scene 2") && m.contains("title"), "{m}");
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n01","n02"]},{"kind":"title","text":"끝"}]"#,
        "{}",
    ));
    assert!(validate(&e).is_ok());
}

#[test]
fn signature_only_on_first_scene() {
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n01"]},{"kind":"map","lines":["n02"],"signature":true}]"#,
        "{}",
    ));
    let m = msgs(validate(&e));
    assert!(m.contains("scene 2") && m.contains("signature"), "{m}");
    let e = ep(&base(
        r#"[{"kind":"map","lines":["n01"],"signature":true},{"kind":"map","lines":["n02"]}]"#,
        "{}",
    ));
    assert!(validate(&e).is_ok());
}

/// Of sentences n01..n{n}, only the (number, "main"|"sub") pairs in `q` get a question. One scene covers them all.
fn q_episode(n: usize, q: &[(usize, &str)]) -> Episode {
    let lines: Vec<String> = (1..=n)
        .map(|i| match q.iter().find(|(k, _)| *k == i) {
            Some((_, v)) => {
                format!(r#"{{"id":"n{i:02}","narration":"문장 {i}","question":"{v}"}}"#)
            }
            None => format!(r#"{{"id":"n{i:02}","narration":"문장 {i}"}}"#),
        })
        .collect();
    let ids: Vec<String> = (1..=n).map(|i| format!(r#""n{i:02}""#)).collect();
    ep(&format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},"lines":[{}],
        "scenes":[{{"kind":"card","lines":[{}]}}]}}"#,
        lines.join(","),
        ids.join(",")
    ))
}

#[test]
fn question_field_parses_and_round_trips() {
    let e = q_episode(8, &[(1, "main"), (2, "sub"), (4, "sub"), (6, "sub")]);
    assert_eq!(e.lines[0].question, Some(Question::Main));
    assert_eq!(e.lines[1].question, Some(Question::Sub));
    assert_eq!(e.lines[2].question, None);
    let j = serde_json::to_value(&e).unwrap();
    assert_eq!(j["lines"][0]["question"], "main");
    assert!(
        j["lines"][2].get("question").is_none(),
        "an absent question is not written"
    );
    assert!(validate(&e).is_ok(), "{}", msgs(validate(&e)));
}

#[test]
fn episode_without_questions_is_not_checked() {
    assert!(validate(&q_episode(3, &[])).is_ok());
}

#[test]
fn question_structure_errors() {
    let cases: [(&[(usize, &str)], &str); 5] = [
        (&[(2, "sub"), (4, "sub"), (6, "sub")], "main"),
        (
            &[(1, "main"), (2, "sub"), (4, "sub"), (6, "sub"), (8, "main")],
            "main",
        ),
        (
            &[(2, "main"), (3, "sub"), (5, "sub"), (7, "sub")],
            "first sentence",
        ),
        (&[(1, "main"), (2, "sub"), (3, "sub"), (5, "sub")], "n03"),
        (&[(1, "main"), (2, "sub"), (4, "sub"), (8, "sub")], "n08"),
    ];
    for (q, want) in cases {
        let r = validate(&q_episode(8, q));
        assert!(r.is_err(), "{q:?} must be an error");
        let errs = r.unwrap_err();
        assert!(
            errs.iter()
                .all(|e| matches!(e, ValidationError::QuestionStructure(_))),
            "{errs:?}"
        );
        let m = errs
            .iter()
            .map(|e| e.to_string())
            .collect::<Vec<_>>()
            .join("\n");
        assert!(m.contains(want), "{q:?}: {m}");
    }
}

/// Uses only the mid questions it needs, regardless of the length of the full video.
#[test]
fn main_question_needs_no_padding() {
    assert!(validate(&q_episode(8, &[(1, "main")])).is_ok());
    assert!(validate(&q_episode(8, &[(1, "main"), (2, "sub"), (4, "sub")])).is_ok());
}

/// In shorts too, the main question must be the first sentence.
#[test]
fn tall_episode_skips_sub_count_but_keeps_main_rule() {
    let mut e = q_episode(4, &[(1, "main")]);
    e.format.aspect = vengine_core::Aspect::Tall;
    assert!(validate(&e).is_ok(), "{}", msgs(validate(&e)));
    let mut e = q_episode(4, &[(2, "main")]);
    e.format.aspect = vengine_core::Aspect::Tall;
    let m = msgs(validate(&e));
    assert!(m.contains("first sentence"), "{m}");
}

/// Top-level `overlays` (a fixed layer across scenes): time references are checked and collected in time_refs. Not serialized when absent.
#[test]
fn episode_overlays_refs_are_checked_and_collected() {
    let json = base(r#"[{"kind":"card","lines":["n01","n02"]}]"#, "{}");
    let mut v: serde_json::Value = serde_json::from_str(&json).unwrap();
    v["overlays"] = serde_json::json!([{ "type": "band", "text": "질문", "at": "n01.start", "until": "n09.end" }]);
    let e: Episode = serde_json::from_value(v).unwrap();
    assert_eq!(e.overlays.len(), 1);
    let m = msgs(validate(&e));
    assert!(m.contains("overlays[0].until") && m.contains("n09"), "{m}");
    let refs = time_refs(&e);
    assert!(
        refs.iter()
            .any(|(p, t)| p == "overlays[0].at" && t.line.as_deref() == Some("n01")),
        "{refs:?}"
    );
    let plain = ep(&base(r#"[{"kind":"card","lines":["n01","n02"]}]"#, "{}"));
    assert!(plain.overlays.is_empty());
    assert!(!serde_json::to_string(&plain).unwrap().contains("overlays"));
}

#[test]
fn beat_and_screen_roundtrip() {
    let l: Line = serde_json::from_str(r#"{"id":"n01","narration":"가","beat":"hook"}"#).unwrap();
    assert_eq!(l.beat, Some(Beat::Hook));
    assert!(
        serde_json::to_string(&l)
            .unwrap()
            .contains(r#""beat":"hook""#)
    );
    let l: Line = serde_json::from_str(r#"{"id":"n01","narration":"가"}"#).unwrap();
    assert_eq!(l.beat, None);
    assert!(!serde_json::to_string(&l).unwrap().contains("beat"));
    let s: Scene =
        serde_json::from_str(r#"{"kind":"card","lines":["n01"],"screen":"S-0001","text":"x"}"#)
            .unwrap();
    assert_eq!(s.screen.as_deref(), Some("S-0001"));
    assert!(s.body.get("screen").is_none());
    assert!(s.body.get("text").is_some());
    assert_eq!("evidence".parse::<Beat>().unwrap(), Beat::Evidence);
    assert!("nope".parse::<Beat>().is_err());
    assert_eq!(Beat::ALL.len(), 10);
    assert_eq!(Beat::Outlook.as_str(), "outlook");
}

#[test]
fn scene_beats_inherit() {
    let e = ep(r#"{"channel":"c","format":{"aspect":"16:9","fps":30},
"lines":[{"id":"n01","narration":"a","beat":"hook"},{"id":"n02","narration":"b"},{"id":"n03","narration":"c","beat":"evidence"}],
"scenes":[{"kind":"card","lines":["n01"]},{"kind":"card","lines":["n02"]},{"kind":"card","lines":["n03"]},{"kind":"title"}]}"#);
    assert_eq!(
        scene_beats(&e),
        vec![
            Some(Beat::Hook),
            Some(Beat::Hook),
            Some(Beat::Evidence),
            None
        ]
    );
}
