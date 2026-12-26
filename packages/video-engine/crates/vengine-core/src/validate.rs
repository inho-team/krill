use std::collections::HashMap;
use std::fmt;

use crate::model::{Episode, Question, TimeRef};

/// `scene`, `first` and `second` in the variants are scene indexes counted from 0. Messages (Display) show numbers counted from 1.
#[derive(Debug, Clone, PartialEq)]
pub enum ValidationError {
    DuplicateLine {
        id: String,
    },
    UnknownLine {
        scene: usize,
        id: String,
    },
    UncoveredLine {
        id: String,
    },
    OverlappingScenes {
        id: String,
        first: usize,
        second: usize,
    },
    NotContiguous {
        scene: usize,
    },
    OutOfOrder {
        scene: usize,
    },
    EmptyLines {
        scene: usize,
        kind: String,
    },
    /// A title scene can appear only once, at the end, without sentences.
    TitleNotLast {
        scene: usize,
    },
    TitleWithLines {
        scene: usize,
    },
    /// signature is allowed only on the first scene.
    SignatureNotFirst {
        scene: usize,
    },
    MissingRights {
        place: String,
    },
    UnknownTimeRefLine {
        place: String,
        id: String,
    },
    /// Error returned by the check hook of a scene kind. The core fills in `scene`.
    InvalidBody {
        scene: usize,
        kind: String,
        msg: String,
    },
    /// Error in a top-level `overlays` item (no scene number). Made by the registry's overlay check.
    InvalidOverlay {
        msg: String,
    },
    /// The question-answer structure marked with `question` breaks the rules (one main in the first sentence, at least 3 subs, an answer right after each sub).
    QuestionStructure(String),
    /// The scene's `screen` (screen number) failed the catalog, kind, aspect ratio or format check.
    Screen {
        scene: usize,
        id: String,
        msg: String,
    },
    /// The speaker marks of a conversation episode (`speakers`, a sentence's `speaker`) do not match.
    Speaker {
        line: Option<String>,
        msg: String,
    },
}

impl fmt::Display for ValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        use ValidationError::*;
        match self {
            DuplicateLine { id } => write!(f, "duplicate sentence id {id}"),
            UnknownLine { scene, id } => {
                write!(
                    f,
                    "scene {} refers to sentence {id}, which does not exist",
                    scene + 1
                )
            }
            UncoveredLine { id } => write!(f, "sentence {id} does not belong to any scene"),
            OverlappingScenes { id, first, second } => {
                write!(
                    f,
                    "sentence {id} is in both scene {} and scene {}",
                    first + 1,
                    second + 1
                )
            }
            NotContiguous { scene } => {
                write!(
                    f,
                    "the sentences of scene {} are not consecutive in script order",
                    scene + 1
                )
            }
            OutOfOrder { scene } => {
                write!(
                    f,
                    "scene {} comes earlier in the script than the scene before it",
                    scene + 1
                )
            }
            EmptyLines { scene, kind } => {
                write!(
                    f,
                    "scene {}({kind}) has no sentences. Only a title scene may be empty",
                    scene + 1
                )
            }
            TitleNotLast { scene } => write!(
                f,
                "scene {}(title): title can appear only once, as the last scene without sentences (use card for an opening card)",
                scene + 1
            ),
            TitleWithLines { scene } => {
                write!(
                    f,
                    "scene {}(title): title must have empty lines (use card for a text card with sentences)",
                    scene + 1
                )
            }
            SignatureNotFirst { scene } => {
                write!(
                    f,
                    "scene {}: signature is allowed only on the first scene (the signature plays at the very start of the video)",
                    scene + 1
                )
            }
            MissingRights { place } => {
                write!(f, "{place} has no rights (or source)")
            }
            UnknownTimeRefLine { place, id } => {
                write!(
                    f,
                    "the time at {place} refers to sentence {id}, which does not exist"
                )
            }
            InvalidBody { scene, kind, msg } => write!(f, "scene {}({kind}): {msg}", scene + 1),
            QuestionStructure(msg) => write!(f, "question structure: {msg}"),
            Screen { scene, id, msg } => write!(f, "scene {}(screen {id}): {msg}", scene + 1),
            InvalidOverlay { msg } => write!(f, "top-level {msg}"),
            Speaker {
                line: Some(id),
                msg,
            } => write!(f, "speaker: sentence {id}: {msg}"),
            Speaker { line: None, msg } => write!(f, "speaker: {msg}"),
        }
    }
}

impl std::error::Error for ValidationError {}

impl ValidationError {
    /// Machine-readable error kind (`code` in `vengine check --json`). The variant name in snake_case.
    pub fn code(&self) -> &'static str {
        use ValidationError::*;
        match self {
            DuplicateLine { .. } => "duplicate_line",
            UnknownLine { .. } => "unknown_line",
            UncoveredLine { .. } => "uncovered_line",
            OverlappingScenes { .. } => "overlapping_scenes",
            NotContiguous { .. } => "not_contiguous",
            OutOfOrder { .. } => "out_of_order",
            EmptyLines { .. } => "empty_lines",
            TitleNotLast { .. } => "title_not_last",
            TitleWithLines { .. } => "title_with_lines",
            SignatureNotFirst { .. } => "signature_not_first",
            MissingRights { .. } => "missing_rights",
            UnknownTimeRefLine { .. } => "unknown_time_ref_line",
            InvalidBody { .. } => "invalid_body",
            InvalidOverlay { .. } => "invalid_overlay",
            QuestionStructure(_) => "question_structure",
            Screen { .. } => "screen",
            Speaker { .. } => "speaker",
        }
    }

    /// Index of the scene the error refers to (for machines, from 0). "scene N" in human-readable messages counts from 1
    /// (same as `render --page-numbers`, qa and shorts). None when unrelated to a scene.
    pub fn scene(&self) -> Option<usize> {
        use ValidationError::*;
        match self {
            UnknownLine { scene, .. }
            | NotContiguous { scene }
            | OutOfOrder { scene }
            | EmptyLines { scene, .. }
            | TitleNotLast { scene }
            | TitleWithLines { scene }
            | SignatureNotFirst { scene }
            | InvalidBody { scene, .. }
            | Screen { scene, .. } => Some(*scene),
            OverlappingScenes { second, .. } => Some(*second),
            _ => None,
        }
    }

    /// Id of the sentence the error refers to. None when unrelated to a sentence.
    pub fn line(&self) -> Option<&str> {
        use ValidationError::*;
        match self {
            DuplicateLine { id }
            | UnknownLine { id, .. }
            | UncoveredLine { id }
            | OverlappingScenes { id, .. } => Some(id),
            UnknownTimeRefLine { id, .. } => Some(id),
            Speaker { line: Some(id), .. } => Some(id),
            _ => None,
        }
    }
}

fn blank(v: Option<&serde_json::Value>) -> bool {
    v.and_then(|x| x.as_str())
        .is_none_or(|s| s.trim().is_empty())
}

/// Finds times like `n01.start+0.5` in every string of the scene body and passes them on with their paths.
fn walk_refs(v: &serde_json::Value, path: &str, f: &mut dyn FnMut(&str, &TimeRef)) {
    use serde_json::Value;
    match v {
        Value::String(s) => {
            if let Ok(t) = s.parse::<TimeRef>() {
                if t.line.is_some() {
                    f(path, &t);
                }
            }
        }
        Value::Array(a) => {
            for (i, x) in a.iter().enumerate() {
                walk_refs(x, &format!("{path}[{i}]"), f);
            }
        }
        Value::Object(o) => {
            for (k, x) in o {
                walk_refs(x, &format!("{path}.{k}"), f);
            }
        }
        _ => {}
    }
}

/// Collects every sentence-based time in the episode (scene bodies + audio.bgm and sfx) as (place, time).
/// A place looks like `scene 3(chart).bars[0].at` (scene numbers count from 1) or `audio.sfx[0].at`.
pub fn time_refs(ep: &Episode) -> Vec<(String, TimeRef)> {
    let mut out = Vec::new();
    for (si, sc) in ep.scenes.iter().enumerate() {
        walk_refs(
            &sc.body,
            &format!("scene {}({})", si + 1, sc.kind),
            &mut |place, t| out.push((place.to_string(), t.clone())),
        );
    }
    for (i, o) in ep.overlays.iter().enumerate() {
        walk_refs(o, &format!("overlays[{i}]"), &mut |place, t| {
            out.push((place.to_string(), t.clone()))
        });
    }
    if let Some(b) = &ep.audio.bgm {
        out.push(("audio.bgm.from".to_string(), b.from.clone()));
        out.push(("audio.bgm.to".to_string(), b.to.clone()));
    }
    for (i, s) in ep.audio.sfx.iter().enumerate() {
        out.push((format!("audio.sfx[{i}].at"), s.at.clone()));
    }
    out.retain(|(_, t)| t.line.is_some());
    out
}

/// Body check per scene kind. Scene crates provide it and the registry connects it.
pub type BodyCheck<'a> = &'a dyn Fn(&str, &serde_json::Value) -> Vec<ValidationError>;

/// Validates without the per-kind check hook.
pub fn validate(ep: &Episode) -> Result<(), Vec<ValidationError>> {
    validate_with(ep, &|_, _| Vec::new())
}

/// Validates with the `validate_body(kind, body)` hook connected. The core fills in the scene number of any `InvalidBody` the hook returns.
pub fn validate_with(ep: &Episode, validate_body: BodyCheck) -> Result<(), Vec<ValidationError>> {
    let mut errs = Vec::new();

    let mut index: HashMap<&str, usize> = HashMap::new();
    for (i, l) in ep.lines.iter().enumerate() {
        if index.insert(l.id.as_str(), i).is_some() {
            errs.push(ValidationError::DuplicateLine { id: l.id.clone() });
        }
    }

    let mut owner: HashMap<&str, usize> = HashMap::new();
    let mut prev_end: Option<usize> = None;
    for (si, sc) in ep.scenes.iter().enumerate() {
        if sc.kind == "title" {
            if !sc.lines.is_empty() {
                errs.push(ValidationError::TitleWithLines { scene: si });
            }
            if si + 1 != ep.scenes.len() {
                errs.push(ValidationError::TitleNotLast { scene: si });
            }
        }
        if sc.signature && si != 0 {
            errs.push(ValidationError::SignatureNotFirst { scene: si });
        }
        if sc.lines.is_empty() {
            if sc.kind != "title" {
                errs.push(ValidationError::EmptyLines {
                    scene: si,
                    kind: sc.kind.clone(),
                });
            }
        } else {
            let mut idxs = Vec::new();
            for id in &sc.lines {
                match index.get(id.as_str()) {
                    None => errs.push(ValidationError::UnknownLine {
                        scene: si,
                        id: id.clone(),
                    }),
                    Some(&i) => {
                        idxs.push(i);
                        match owner.get(id.as_str()) {
                            Some(&first) if first != si => {
                                errs.push(ValidationError::OverlappingScenes {
                                    id: id.clone(),
                                    first,
                                    second: si,
                                });
                            }
                            _ => {
                                owner.insert(id.as_str(), si);
                            }
                        }
                    }
                }
            }
            if !idxs.is_empty() {
                if idxs.windows(2).any(|w| w[1] != w[0] + 1) {
                    errs.push(ValidationError::NotContiguous { scene: si });
                } else {
                    if prev_end.is_some_and(|p| idxs[0] <= p) {
                        errs.push(ValidationError::OutOfOrder { scene: si });
                    }
                    prev_end = idxs.last().copied();
                }
            }
        }

        let body = sc.body.as_object();
        let missing = match sc.kind.as_str() {
            "footage" | "image" => blank(body.and_then(|b| b.get("rights"))),
            _ => false,
        };
        if missing {
            errs.push(ValidationError::MissingRights {
                place: format!("scene {}({})", si + 1, sc.kind),
            });
        }
        match crate::transition::parse(&sc.body) {
            Err(msg) => errs.push(ValidationError::InvalidBody {
                scene: si,
                kind: sc.kind.clone(),
                msg,
            }),
            Ok(Some(_)) if si == 0 => errs.push(ValidationError::InvalidBody {
                scene: si,
                kind: sc.kind.clone(),
                msg: "transition is not allowed on the first scene (there is no scene before it)"
                    .into(),
            }),
            _ => {}
        }
        for e in validate_body(&sc.kind, &sc.body) {
            errs.push(match e {
                ValidationError::InvalidBody { kind, msg, .. } => ValidationError::InvalidBody {
                    scene: si,
                    kind,
                    msg,
                },
                other => other,
            });
        }
    }

    for l in &ep.lines {
        if !owner.contains_key(l.id.as_str()) {
            errs.push(ValidationError::UncoveredLine { id: l.id.clone() });
        }
    }

    let check_ref = |errs: &mut Vec<ValidationError>, place: &str, t: &TimeRef| {
        if let Some(id) = &t.line {
            if !index.contains_key(id.as_str()) {
                errs.push(ValidationError::UnknownTimeRefLine {
                    place: place.to_string(),
                    id: id.clone(),
                });
            }
        }
    };
    for (si, sc) in ep.scenes.iter().enumerate() {
        walk_refs(
            &sc.body,
            &format!("scene {}({})", si + 1, sc.kind),
            &mut |place, t| check_ref(&mut errs, place, t),
        );
    }
    for (i, o) in ep.overlays.iter().enumerate() {
        walk_refs(o, &format!("overlays[{i}]"), &mut |place, t| {
            check_ref(&mut errs, place, t)
        });
    }
    if let Some(b) = &ep.audio.bgm {
        if b.rights.trim().is_empty() {
            errs.push(ValidationError::MissingRights {
                place: format!("audio.bgm({})", b.file),
            });
        }
        check_ref(&mut errs, "audio.bgm.from", &b.from);
        check_ref(&mut errs, "audio.bgm.to", &b.to);
    }
    for (i, s) in ep.audio.sfx.iter().enumerate() {
        if s.rights.trim().is_empty() {
            errs.push(ValidationError::MissingRights {
                place: format!("audio.sfx[{i}]({})", s.file),
            });
        }
        check_ref(&mut errs, &format!("audio.sfx[{i}].at"), &s.at);
    }

    errs.extend(check_questions(ep));
    errs.extend(check_speakers(ep));

    if errs.is_empty() { Ok(()) } else { Err(errs) }
}

/// Speaker check. With empty `speakers` it is a single-reader episode, and a sentence with `speaker` is an error.
/// With `speakers`, every sentence's `speaker` must be in the list, names must not be empty, and colors are `#RRGGBB`.
pub fn check_speakers(ep: &Episode) -> Vec<ValidationError> {
    let mut errs = Vec::new();
    let err = |line: Option<&str>, msg: String| ValidationError::Speaker {
        line: line.map(str::to_string),
        msg,
    };
    if ep.speakers.is_empty() {
        for l in &ep.lines {
            if let Some(s) = &l.speaker {
                errs.push(err(
                    Some(&l.id),
                    format!("has speaker \"{s}\" but there is no top-level speakers"),
                ));
            }
        }
        return errs;
    }
    for (id, sp) in &ep.speakers {
        if sp.name.trim().is_empty() {
            errs.push(err(
                None,
                format!("speakers.{id}.name is empty (the subtitle name tag text)"),
            ));
        }
        if let Some(c) = &sp.color {
            if crate::draw::parse_hex(c).is_none() {
                errs.push(err(
                    None,
                    format!("speakers.{id}.color is not #RRGGBB: {c}"),
                ));
            }
        }
    }
    for l in &ep.lines {
        match &l.speaker {
            None => errs.push(err(
                Some(&l.id),
                "speaker is missing (in an episode with speakers, every sentence names its speaker)".into(),
            )),
            Some(s) if !ep.speakers.contains_key(s) => {
                let known: Vec<&str> = ep.speakers.keys().map(String::as_str).collect();
                errs.push(err(
                    Some(&l.id),
                    format!(
                        "speaker \"{s}\" is not in speakers (available: {})",
                        known.join(", ")
                    ),
                ));
            }
            _ => {}
        }
    }
    errs
}

/// When episode ep has question marks, checks the position of the main question and the answer right after each mid question.
fn check_questions(ep: &Episode) -> Vec<ValidationError> {
    let q = |i: usize| ep.lines.get(i).and_then(|l| l.question);
    if !ep.lines.iter().any(|l| l.question.is_some()) {
        return Vec::new();
    }
    let mut errs = Vec::new();
    let mut err = |m: String| errs.push(ValidationError::QuestionStructure(m));
    let mains: Vec<&str> = ep
        .lines
        .iter()
        .filter(|l| l.question == Some(Question::Main))
        .map(|l| l.id.as_str())
        .collect();
    match mains.len() {
        0 => err(
            "there is no main question (question: \"main\"). Put one on the first sentence".into(),
        ),
        1 => {}
        n => err(format!(
            "there are {n} main questions (main) ({}). Keep only the one on the first sentence",
            mains.join(", ")
        )),
    }
    if let Some(first) = ep.lines.first() {
        if !mains.is_empty() && first.question != Some(Question::Main) {
            err(format!(
                "the main question (main) must be the first sentence ({}) (first 3 seconds rule). Now: {}",
                first.id,
                mains.join(", ")
            ));
        }
    }
    let subs: Vec<usize> = (0..ep.lines.len())
        .filter(|&i| q(i) == Some(Question::Sub))
        .collect();
    for &i in &subs {
        let id = &ep.lines[i].id;
        match ep.lines.get(i + 1) {
            None => err(format!(
                "mid question {id} is the last sentence. Answer it in the very next sentence"
            )),
            Some(next) if next.question.is_some() => err(format!(
                "sentence right after mid question {id} is also a question: {}. The sentence after a question must be an answer",
                next.id
            )),
            Some(_) => {}
        }
    }
    errs
}

#[cfg(test)]
mod speaker_tests {
    use super::*;

    fn ep(json: &str) -> Episode {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn speakers_must_cover_every_line() {
        let ok = ep(r##"{"channel":"c","format":{"aspect":"16:9","fps":30},
            "speakers":{"host":{"name":"진행"},"guest":{"name":"해설","color":"#8FC1E3"}},
            "lines":[{"id":"n01","narration":"a","speaker":"host"},{"id":"n02","narration":"b","speaker":"guest"}],"scenes":[]}"##);
        assert!(check_speakers(&ok).is_empty());
        let bad = ep(r##"{"channel":"c","format":{"aspect":"16:9","fps":30},
            "speakers":{"host":{"name":" "},"guest":{"name":"해설","color":"blue"}},
            "lines":[{"id":"n01","narration":"a"},{"id":"n02","narration":"b","speaker":"guest2"}],"scenes":[]}"##);
        let errs = check_speakers(&bad);
        let msgs: Vec<String> = errs.iter().map(|e| e.to_string()).collect();
        assert_eq!(errs.len(), 4, "{msgs:?}");
        assert!(errs.iter().all(|e| e.code() == "speaker"));
        assert!(
            msgs.iter()
                .any(|m| m.contains("n01") && m.contains("speaker is missing")),
            "{msgs:?}"
        );
        assert!(msgs.iter().any(|m| m.contains("guest2")), "{msgs:?}");
        assert_eq!(
            errs.iter()
                .find(|e| e.line() == Some("n02"))
                .map(|e| e.code()),
            Some("speaker")
        );
    }

    #[test]
    fn speaker_without_speakers_list_is_an_error() {
        let e = ep(r#"{"channel":"c","format":{"aspect":"16:9","fps":30},
            "lines":[{"id":"n01","narration":"a","speaker":"host"},{"id":"n02","narration":"b"}],"scenes":[]}"#);
        let errs = check_speakers(&e);
        assert_eq!(errs.len(), 1);
        assert_eq!(errs[0].line(), Some("n01"));
    }
}
