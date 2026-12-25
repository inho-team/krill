use std::collections::HashMap;
use std::fmt;

use crate::model::{Episode, Question, TimeRef};

/// 변형의 `scene`·`first`·`second`는 0부터 센 장면 인덱스다. 메시지(Display)에는 1부터 센 번호로 나온다.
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
    /// title 장면은 문장 없이 마지막에 한 번만 올 수 있다.
    TitleNotLast {
        scene: usize,
    },
    TitleWithLines {
        scene: usize,
    },
    /// signature는 첫 장면에만 줄 수 있다.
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
    /// 장면 종류별 검사 훅이 돌려주는 오류. `scene`은 코어가 채운다.
    InvalidBody {
        scene: usize,
        kind: String,
        msg: String,
    },
    /// 최상위 `overlays` 항목 오류(장면 번호 없음). 레지스트리의 오버레이 검사가 만든다.
    InvalidOverlay {
        msg: String,
    },
    /// `question` 필드로 표시한 질문-답 구조가 규칙(main 1개·첫 문장, sub 3개 이상, sub 바로 다음은 답)에 맞지 않는다.
    QuestionStructure(String),
    /// 장면 `screen`(화면 번호)이 목록·종류·화면비·형태 검사에 걸렸다.
    Screen {
        scene: usize,
        id: String,
        msg: String,
    },
    /// 대화형 회차의 화자 표시(`speakers`·문장 `speaker`)가 맞지 않는다.
    Speaker {
        line: Option<String>,
        msg: String,
    },
}

impl fmt::Display for ValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        use ValidationError::*;
        match self {
            DuplicateLine { id } => write!(f, "문장 id {id}가 중복되었습니다"),
            UnknownLine { scene, id } => {
                write!(
                    f,
                    "장면 {}이 존재하지 않는 문장 {id}를 참조합니다",
                    scene + 1
                )
            }
            UncoveredLine { id } => write!(f, "문장 {id}가 어떤 장면에도 속하지 않습니다"),
            OverlappingScenes { id, first, second } => {
                write!(
                    f,
                    "문장 {id}가 장면 {}과 장면 {}에 겹쳐 있습니다",
                    first + 1,
                    second + 1
                )
            }
            NotContiguous { scene } => {
                write!(f, "장면 {}의 문장이 대본 순서상 연속이 아닙니다", scene + 1)
            }
            OutOfOrder { scene } => {
                write!(f, "장면 {}이 앞 장면보다 대본 순서가 앞섭니다", scene + 1)
            }
            EmptyLines { scene, kind } => {
                write!(
                    f,
                    "장면 {}({kind})에 문장이 없습니다. title 장면만 비울 수 있습니다",
                    scene + 1
                )
            }
            TitleNotLast { scene } => write!(
                f,
                "장면 {}(title): title은 문장 없이 마지막 장면으로 한 번만 둘 수 있습니다(시작 카드는 card를 씁니다)",
                scene + 1
            ),
            TitleWithLines { scene } => {
                write!(
                    f,
                    "장면 {}(title): title은 lines를 비워야 합니다(문장이 있는 글자 카드는 card를 씁니다)",
                    scene + 1
                )
            }
            SignatureNotFirst { scene } => {
                write!(
                    f,
                    "장면 {}: signature는 첫 장면에만 줄 수 있습니다(시그니처는 영상 맨 앞에 나온다)",
                    scene + 1
                )
            }
            MissingRights { place } => {
                write!(f, "{place}에 rights(또는 source)가 없습니다")
            }
            UnknownTimeRefLine { place, id } => {
                write!(f, "{place}의 시각이 존재하지 않는 문장 {id}를 참조합니다")
            }
            InvalidBody { scene, kind, msg } => write!(f, "장면 {}({kind}): {msg}", scene + 1),
            QuestionStructure(msg) => write!(f, "질문 구조: {msg}"),
            Screen { scene, id, msg } => write!(f, "장면 {}(화면 {id}): {msg}", scene + 1),
            InvalidOverlay { msg } => write!(f, "최상위 {msg}"),
            Speaker {
                line: Some(id),
                msg,
            } => write!(f, "화자: 문장 {id}: {msg}"),
            Speaker { line: None, msg } => write!(f, "화자: {msg}"),
        }
    }
}

impl std::error::Error for ValidationError {}

impl ValidationError {
    /// 기계가 읽는 오류 종류(`vengine check --json`의 `code`). snake_case 변형 이름.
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

    /// 오류가 가리키는 장면 인덱스(기계용, 0부터). 사람이 읽는 메시지의 "장면 N"은 1부터 센다
    /// (`render --page-numbers`·qa·쇼츠와 같다). 장면과 무관하면 None.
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

    /// 오류가 가리키는 문장 id. 문장과 무관하면 None.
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

/// 장면 본문의 모든 문자열 중 `n01.start+0.5` 꼴 시각 표기를 찾아 경로와 함께 넘긴다.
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

/// episode 안의 모든 문장 기준 시각(장면 본문 + audio.bgm·sfx)을 (위치, 시각)으로 모은다.
/// 위치는 `장면 3(chart).bars[0].at`(장면 번호는 1부터), `audio.sfx[0].at` 꼴이다.
pub fn time_refs(ep: &Episode) -> Vec<(String, TimeRef)> {
    let mut out = Vec::new();
    for (si, sc) in ep.scenes.iter().enumerate() {
        walk_refs(
            &sc.body,
            &format!("장면 {}({})", si + 1, sc.kind),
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

/// 장면 종류별 본문 검사. 장면 크레이트가 제공하고 레지스트리가 연결한다.
pub type BodyCheck<'a> = &'a dyn Fn(&str, &serde_json::Value) -> Vec<ValidationError>;

/// 종류별 검사 훅 없이 검증한다.
pub fn validate(ep: &Episode) -> Result<(), Vec<ValidationError>> {
    validate_with(ep, &|_, _| Vec::new())
}

/// `validate_body(kind, body)` 훅을 연결해 검증한다. 훅이 돌려준 `InvalidBody`의 장면 번호는 코어가 채운다.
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
                place: format!("장면 {}({})", si + 1, sc.kind),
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
                msg: "transition은 첫 장면에는 둘 수 없습니다(앞 장면이 없다)".into(),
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
            &format!("장면 {}({})", si + 1, sc.kind),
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

/// 화자 검사. `speakers`가 비면 한 사람이 읽는 회차로 보고, 문장에 `speaker`가 있으면 오류다.
/// `speakers`가 있으면 모든 문장의 `speaker`가 목록 안에 있어야 하고, 이름은 비지 않고, 색은 `#RRGGBB`다.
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
                    format!("speaker \"{s}\"가 있지만 최상위 speakers가 없습니다"),
                ));
            }
        }
        return errs;
    }
    for (id, sp) in &ep.speakers {
        if sp.name.trim().is_empty() {
            errs.push(err(
                None,
                format!("speakers.{id}.name이 비어 있습니다(자막 이름표 글자)"),
            ));
        }
        if let Some(c) = &sp.color {
            if crate::draw::parse_hex(c).is_none() {
                errs.push(err(
                    None,
                    format!("speakers.{id}.color가 #RRGGBB가 아닙니다: {c}"),
                ));
            }
        }
    }
    for l in &ep.lines {
        match &l.speaker {
            None => errs.push(err(
                Some(&l.id),
                "speaker가 없습니다(speakers가 있는 회차는 모든 문장에 화자를 적는다)".into(),
            )),
            Some(s) if !ep.speakers.contains_key(s) => {
                let known: Vec<&str> = ep.speakers.keys().map(String::as_str).collect();
                errs.push(err(
                    Some(&l.id),
                    format!(
                        "speaker \"{s}\"가 speakers에 없습니다(있는 화자: {})",
                        known.join(", ")
                    ),
                ));
            }
            _ => {}
        }
    }
    errs
}

/// 회차 ep에 질문 표시가 있으면 중심 질문의 위치와 중간 질문 직후의 응답을 검사한다.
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
        0 => err("큰 질문(question: \"main\")이 없습니다. 첫 문장에 하나 둡니다".into()),
        1 => {}
        n => err(format!(
            "큰 질문(main)이 {n}개입니다({}). 첫 문장 하나만 둡니다",
            mains.join(", ")
        )),
    }
    if let Some(first) = ep.lines.first() {
        if !mains.is_empty() && first.question != Some(Question::Main) {
            err(format!(
                "큰 질문(main)은 첫 문장({})이어야 합니다(첫 3초 규칙). 지금: {}",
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
                "중간 질문 {id}가 마지막 문장입니다. 바로 다음 문장에서 답합니다"
            )),
            Some(next) if next.question.is_some() => err(format!(
                "중간 질문 {id} 바로 다음 문장 {}도 질문입니다. 질문 다음 문장은 답이어야 합니다",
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
                .any(|m| m.contains("n01") && m.contains("speaker가 없습니다")),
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
