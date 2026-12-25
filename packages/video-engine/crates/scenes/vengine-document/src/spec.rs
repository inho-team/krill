//! 장면 JSON의 형식과 입력 검사

use super::*;

#[derive(Deserialize)]
pub(super) struct Body {
    #[serde(default)]
    pub(super) file: Option<String>,
    #[serde(default)]
    rights: Option<String>,
    #[serde(default)]
    pub(super) paper: Option<Value>,
    #[serde(default)]
    pub(super) credit: Option<Value>,
    #[serde(default)]
    pub(super) focus: Option<Value>,
    #[serde(default)]
    pub(super) highlight: Option<Value>,
    #[serde(default)]
    pub(super) quote: Option<Value>,
    #[serde(default)]
    pub(super) camera: Option<Value>,
    #[serde(default)]
    pub(super) scroll_blur: bool,
}

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(super) struct Paper {
    #[serde(default)]
    pub(super) title: Option<String>,
    #[serde(default)]
    pub(super) meta: Option<String>,
    pub(super) paragraphs: Vec<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct FocusItem {
    pub(super) at: TimeRef,
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default)]
    pub(super) x: Option<f32>,
    #[serde(default)]
    pub(super) y: Option<f32>,
    #[serde(default)]
    pub(super) w: Option<f32>,
    #[serde(default)]
    pub(super) h: Option<f32>,
    /// 종이 페이지: 이 문단 줄을 감싸는 구역
    #[serde(default)]
    pub(super) para: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct HighlightItem {
    #[serde(default)]
    pub(super) style: Option<Correction>,
    pub(super) at: TimeRef,
    #[serde(default)]
    pub(super) dur: Option<f32>,
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default)]
    pub(super) color: Option<String>,
    #[serde(default)]
    pub(super) x: Option<f32>,
    #[serde(default)]
    pub(super) y: Option<f32>,
    #[serde(default)]
    pub(super) w: Option<f32>,
    #[serde(default)]
    pub(super) h: Option<f32>,
    #[serde(default)]
    pub(super) para: Option<usize>,
    #[serde(default)]
    from_char: Option<usize>,
    #[serde(default)]
    to_char: Option<usize>,
    #[serde(default)]
    pub(super) text: Option<String>,
    #[serde(default)]
    nth: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct QuoteItem {
    pub(super) at: TimeRef,
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    pub(super) original: String,
    #[serde(default)]
    pub(super) translation: Option<String>,
}

/// 형광펜 대상
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Target {
    /// 페이지 좌표 구역
    Rect([f32; 4]),
    /// 종이 문단의 글자 범위 [from, to)
    Chars { para: usize, from: usize, to: usize },
}

/// 검사를 통과한 본문
pub(super) struct Checked {
    pub(super) scroll_blur: bool,
    pub(super) paper: Option<Paper>,
    pub(super) file: Option<String>,
    pub(super) focus: Vec<(FocusItem, Target)>,
    pub(super) highlight: Vec<(HighlightItem, Target, Option<[u8; 4]>)>,
    pub(super) quote: Vec<QuoteItem>,
    pub(super) credit: Option<String>,
}

fn list<T: for<'de> Deserialize<'de>>(
    v: &Option<Value>,
    name: &str,
    errs: &mut Vec<String>,
) -> Vec<T> {
    let Some(v) = v else { return Vec::new() };
    let Some(arr) = v.as_array() else {
        errs.push(format!("{name}는 배열이어야 합니다"));
        return Vec::new();
    };
    let mut out = Vec::new();
    for (i, it) in arr.iter().enumerate() {
        match serde_json::from_value::<T>(it.clone()) {
            Ok(x) => out.push(x),
            Err(e) => errs.push(format!("{name}[{i}]: {e}")),
        }
    }
    out
}

fn check_rect(name: &str, r: [f32; 4], errs: &mut Vec<String>) {
    let [x, y, w, h] = r;
    if !(r.iter().all(|v| v.is_finite())
        && (0.0..=1.0).contains(&x)
        && (0.0..=1.0).contains(&y)
        && w > 0.0
        && h > 0.0)
    {
        errs.push(format!(
            "{name}: x·y는 0–1, w·h는 0보다 커야 합니다(페이지 좌표)"
        ));
    } else if x + w > 1.0001 || y + h > 1.0001 {
        errs.push(format!(
            "{name}: 구역(x {x} + w {w}, y {y} + h {h})이 페이지(0–1) 밖으로 나갑니다"
        ));
    }
}

/// 문단들에서 `phrase`의 `nth`번째 출현을 (문단, 글자 from, 글자 to)로 찾는다.
pub(super) fn find_phrase(
    paras: &[String],
    phrase: &str,
    nth: usize,
) -> Option<(usize, usize, usize)> {
    let mut seen = 0;
    for (pi, p) in paras.iter().enumerate() {
        for (b, _) in p.match_indices(phrase) {
            seen += 1;
            if seen == nth {
                let from = p[..b].chars().count();
                return Some((pi, from, from + phrase.chars().count()));
            }
        }
    }
    None
}

/// 본문 검사. 오류 문장은 필드 이름(`highlight[0].text` 등)으로 시작한다.
pub(super) fn check(body: &Value) -> std::result::Result<Checked, Vec<String>> {
    let mut errs = Vec::new();
    let b: Body = match serde_json::from_value(body.clone()) {
        Ok(b) => b,
        Err(e) => return Err(vec![format!("본문 형식 오류: {e}")]),
    };
    let file = b.file.clone().filter(|f| !f.trim().is_empty());
    let paper: Option<Paper> = match &b.paper {
        None => None,
        Some(v) => match serde_json::from_value::<Paper>(v.clone()) {
            Ok(p) => {
                if p.paragraphs.is_empty() || p.paragraphs.iter().any(|s| s.trim().is_empty()) {
                    errs.push(
                        "paper.paragraphs: 비어 있지 않은 문단이 하나 이상 있어야 합니다".into(),
                    );
                }
                Some(p)
            }
            Err(e) => {
                errs.push(format!(
                    "paper: {e} (paper는 {{title?, meta?, paragraphs}})"
                ));
                None
            }
        },
    };
    match (&file, &b.paper) {
        (Some(_), Some(_)) => {
            errs.push("file(그림 페이지)과 paper(종이 페이지) 중 하나만 씁니다".into())
        }
        (None, None) => errs.push(
            "페이지가 없습니다: file(그림, rights 필수) 또는 paper({paragraphs})가 필요합니다"
                .into(),
        ),
        (Some(_), None) if b.rights.as_deref().is_none_or(|r| r.trim().is_empty()) => {
            errs.push("file(그림 페이지)을 쓰면 rights(사용 근거)가 필요합니다".into())
        }
        _ => {}
    }
    if b.credit.as_ref().is_some_and(|c| !c.is_string()) {
        errs.push("credit은 문자열이어야 합니다".into());
    }
    let raw_focus: Vec<FocusItem> = list(&b.focus, "focus", &mut errs);
    let mut focus = Vec::new();
    for (i, f) in raw_focus.into_iter().enumerate() {
        let rect = [f.x, f.y, f.w, f.h];
        let target = match (f.para, rect.iter().any(Option::is_some)) {
            (Some(pi), false) => match &paper {
                Some(p) if pi < p.paragraphs.len() => Target::Chars {
                    para: pi,
                    from: 0,
                    to: p.paragraphs[pi].chars().count(),
                },
                Some(p) => {
                    errs.push(format!(
                        "focus[{i}].para {pi}: 문단은 0–{}번입니다",
                        p.paragraphs.len().saturating_sub(1)
                    ));
                    continue;
                }
                None => {
                    errs.push(format!("focus[{i}].para는 paper(종이 페이지)에서만 씁니다. 그림 페이지는 x, y, w, h 구역으로"));
                    continue;
                }
            },
            (None, true) => match rect.iter().copied().collect::<Option<Vec<f32>>>() {
                Some(r) => {
                    check_rect(&format!("focus[{i}]"), [r[0], r[1], r[2], r[3]], &mut errs);
                    Target::Rect([r[0], r[1], r[2], r[3]])
                }
                None => {
                    errs.push(format!("focus[{i}]: 구역은 x, y, w, h가 모두 필요합니다"));
                    continue;
                }
            },
            _ => {
                errs.push(format!(
                    "focus[{i}]: 구역은 x·y·w·h 또는 para(문단 번호) 중 하나로 줍니다"
                ));
                continue;
            }
        };
        focus.push((f, target));
    }
    let raw_hl: Vec<HighlightItem> = list(&b.highlight, "highlight", &mut errs);
    let mut highlight = Vec::new();
    for (i, h) in raw_hl.into_iter().enumerate() {
        let name = format!("highlight[{i}]");
        let color = match h.color.as_deref() {
            None => None,
            Some(c) => match vengine_core::grade::parse_hex(c) {
                Some(c) => Some([c[0], c[1], c[2], 255]),
                None => {
                    errs.push(format!("{name}.color \"{c}\"는 #RRGGBB여야 합니다"));
                    None
                }
            },
        };
        if h.dur.is_some_and(|d| !(d.is_finite() && d > 0.0)) {
            errs.push(format!("{name}.dur는 0보다 커야 합니다"));
        }
        let rect = [h.x, h.y, h.w, h.h];
        let has_rect = rect.iter().any(Option::is_some);
        let forms = [has_rect, h.para.is_some(), h.text.is_some()]
            .iter()
            .filter(|x| **x)
            .count();
        if forms != 1 {
            errs.push(format!(
                "{name}: 대상은 x·y·w·h(구역), para(문단 글자 범위), text(구절) 중 하나만 씁니다"
            ));
            continue;
        }
        let target = if has_rect {
            let Some(r) = rect.iter().copied().collect::<Option<Vec<f32>>>() else {
                errs.push(format!("{name}: 구역은 x, y, w, h가 모두 필요합니다"));
                continue;
            };
            check_rect(&name, [r[0], r[1], r[2], r[3]], &mut errs);
            Target::Rect([r[0], r[1], r[2], r[3]])
        } else {
            let Some(p) = &paper else {
                errs.push(format!("{name}: para·text 형광펜은 paper(종이 페이지)에서만 씁니다. 그림 페이지는 x, y, w, h 구역으로"));
                continue;
            };
            if let Some(pi) = h.para {
                let Some(text) = p.paragraphs.get(pi) else {
                    errs.push(format!(
                        "{name}.para {pi}: 문단은 0–{}번입니다",
                        p.paragraphs.len().saturating_sub(1)
                    ));
                    continue;
                };
                let n = text.chars().count();
                let (from, to) = (h.from_char.unwrap_or(0), h.to_char.unwrap_or(n));
                if from >= to || to > n {
                    errs.push(format!(
                        "{name}: from_char {from} < to_char {to} ≤ 문단 글자 수 {n}이어야 합니다"
                    ));
                    continue;
                }
                Target::Chars { para: pi, from, to }
            } else {
                let phrase = h.text.clone().unwrap_or_default();
                let nth = h.nth.unwrap_or(1).max(1);
                if phrase.trim().is_empty() {
                    errs.push(format!("{name}.text가 비어 있습니다"));
                    continue;
                }
                match find_phrase(&p.paragraphs, &phrase, nth) {
                    Some((para, from, to)) => Target::Chars { para, from, to },
                    None => {
                        errs.push(format!(
                            "{name}.text \"{phrase}\"({nth}번째)를 paper 문단에서 찾지 못했습니다"
                        ));
                        continue;
                    }
                }
            }
        };
        if (h.from_char.is_some() || h.to_char.is_some()) && h.para.is_none() {
            errs.push(format!("{name}: from_char·to_char는 para와 함께 씁니다"));
        }
        highlight.push((h, target, color));
    }
    let quote: Vec<QuoteItem> = list(&b.quote, "quote", &mut errs);
    for (i, q) in quote.iter().enumerate() {
        if q.original.trim().is_empty() {
            errs.push(format!("quote[{i}].original(원문)이 비어 있습니다"));
        }
    }
    if b.scroll_blur
        && b.camera
            .as_ref()
            .and_then(Value::as_array)
            .is_none_or(Vec::is_empty)
    {
        errs.push("scroll_blur에는 camera 키가 필요합니다".into());
    }
    if let Some(c) = &b.camera {
        errs.extend(vengine_core::camera::validate(c));
    }
    if errs.is_empty() {
        let credit = b
            .credit
            .as_ref()
            .and_then(Value::as_str)
            .map(str::to_string)
            .filter(|s| !s.trim().is_empty());
        Ok(Checked {
            scroll_blur: b.scroll_blur,
            paper,
            file,
            focus,
            highlight,
            quote,
            credit,
        })
    } else {
        Err(errs)
    }
}

/// document 본문 검사(장면 번호는 코어가 채운다).
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "document" {
        return Vec::new();
    }
    let result = if body.get("pages").is_some() || body.get("page_layout").is_some() {
        if body.get("scroll_blur").is_some() {
            Err(vec!["scroll_blur는 한 페이지 문서에서만 지원합니다".into()])
        } else {
            pages::check(body).map(|_| ())
        }
    } else {
        check(body).map(|_| ())
    };
    match result {
        Ok(_) => Vec::new(),
        Err(e) => e
            .into_iter()
            .map(|msg| ValidationError::InvalidBody {
                scene: 0,
                kind: kind.to_string(),
                msg,
            })
            .collect(),
    }
}
