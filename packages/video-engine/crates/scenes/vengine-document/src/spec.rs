//! Format of the scene JSON and input checks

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
    /// Paper page: the area around this paragraph's lines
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

/// Highlighter target
#[derive(Debug, Clone, PartialEq)]
pub(super) enum Target {
    /// Area in page coordinates
    Rect([f32; 4]),
    /// Character range [from, to) in a paper paragraph
    Chars { para: usize, from: usize, to: usize },
}

/// Body that passed the checks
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
        errs.push(format!("{name} must be an array"));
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
            "{name}: x and y must be 0–1, and w and h greater than 0 (page coordinates)"
        ));
    } else if x + w > 1.0001 || y + h > 1.0001 {
        errs.push(format!(
            "{name}: the area (x {x} + w {w}, y {y} + h {h}) goes outside the page (0–1)"
        ));
    }
}

/// Finds the `nth` occurrence of `phrase` in the paragraphs as (paragraph, character from, character to).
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

/// Checks the body. Error messages start with the field name (such as `highlight[0].text`).
pub(super) fn check(body: &Value) -> std::result::Result<Checked, Vec<String>> {
    let mut errs = Vec::new();
    let b: Body = match serde_json::from_value(body.clone()) {
        Ok(b) => b,
        Err(e) => return Err(vec![format!("invalid body: {e}")]),
    };
    let file = b.file.clone().filter(|f| !f.trim().is_empty());
    let paper: Option<Paper> = match &b.paper {
        None => None,
        Some(v) => match serde_json::from_value::<Paper>(v.clone()) {
            Ok(p) => {
                if p.paragraphs.is_empty() || p.paragraphs.iter().any(|s| s.trim().is_empty()) {
                    errs.push(
                        "paper.paragraphs: at least one paragraph that is not empty is required"
                            .into(),
                    );
                }
                Some(p)
            }
            Err(e) => {
                errs.push(format!(
                    "paper: {e} (paper is {{title?, meta?, paragraphs}})"
                ));
                None
            }
        },
    };
    match (&file, &b.paper) {
        (Some(_), Some(_)) => {
            errs.push("use only one of file (image page) and paper (paper page)".into())
        }
        (None, None) => errs.push(
            "there is no page: file (image, rights required) or paper({paragraphs}) is required"
                .into(),
        ),
        (Some(_), None) if b.rights.as_deref().is_none_or(|r| r.trim().is_empty()) => {
            errs.push("file (image page) needs rights (the basis for use)".into())
        }
        _ => {}
    }
    if b.credit.as_ref().is_some_and(|c| !c.is_string()) {
        errs.push("credit must be a string".into());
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
                        "focus[{i}].para {pi}: paragraphs are numbered 0–{}",
                        p.paragraphs.len().saturating_sub(1)
                    ));
                    continue;
                }
                None => {
                    errs.push(format!("focus[{i}].para is only for paper (paper pages). For image pages, use an x, y, w, h area"));
                    continue;
                }
            },
            (None, true) => match rect.iter().copied().collect::<Option<Vec<f32>>>() {
                Some(r) => {
                    check_rect(&format!("focus[{i}]"), [r[0], r[1], r[2], r[3]], &mut errs);
                    Target::Rect([r[0], r[1], r[2], r[3]])
                }
                None => {
                    errs.push(format!("focus[{i}]: an area needs all of x, y, w, h"));
                    continue;
                }
            },
            _ => {
                errs.push(format!(
                    "focus[{i}]: give the area as either x, y, w, h or para (paragraph number)"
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
                    errs.push(format!("{name}.color \"{c}\" must be #RRGGBB"));
                    None
                }
            },
        };
        if h.dur.is_some_and(|d| !(d.is_finite() && d > 0.0)) {
            errs.push(format!("{name}.dur must be greater than 0"));
        }
        let rect = [h.x, h.y, h.w, h.h];
        let has_rect = rect.iter().any(Option::is_some);
        let forms = [has_rect, h.para.is_some(), h.text.is_some()]
            .iter()
            .filter(|x| **x)
            .count();
        if forms != 1 {
            errs.push(format!(
                "{name}: use only one target: x, y, w, h (area), para (character range in a paragraph) or text (phrase)"
            ));
            continue;
        }
        let target = if has_rect {
            let Some(r) = rect.iter().copied().collect::<Option<Vec<f32>>>() else {
                errs.push(format!("{name}: an area needs all of x, y, w, h"));
                continue;
            };
            check_rect(&name, [r[0], r[1], r[2], r[3]], &mut errs);
            Target::Rect([r[0], r[1], r[2], r[3]])
        } else {
            let Some(p) = &paper else {
                errs.push(format!("{name}: para and text highlighters are only for paper (paper pages). For image pages, use an x, y, w, h area"));
                continue;
            };
            if let Some(pi) = h.para {
                let Some(text) = p.paragraphs.get(pi) else {
                    errs.push(format!(
                        "{name}.para {pi}: paragraphs are numbered 0–{}",
                        p.paragraphs.len().saturating_sub(1)
                    ));
                    continue;
                };
                let n = text.chars().count();
                let (from, to) = (h.from_char.unwrap_or(0), h.to_char.unwrap_or(n));
                if from >= to || to > n {
                    errs.push(format!(
                        "{name}: must be from_char {from} < to_char {to} ≤ paragraph length {n}"
                    ));
                    continue;
                }
                Target::Chars { para: pi, from, to }
            } else {
                let phrase = h.text.clone().unwrap_or_default();
                let nth = h.nth.unwrap_or(1).max(1);
                if phrase.trim().is_empty() {
                    errs.push(format!("{name}.text is empty"));
                    continue;
                }
                match find_phrase(&p.paragraphs, &phrase, nth) {
                    Some((para, from, to)) => Target::Chars { para, from, to },
                    None => {
                        errs.push(format!(
                            "{name}.text \"{phrase}\" (occurrence {nth}) not found in the paper paragraphs"
                        ));
                        continue;
                    }
                }
            }
        };
        if (h.from_char.is_some() || h.to_char.is_some()) && h.para.is_none() {
            errs.push(format!(
                "{name}: from_char and to_char are used together with para"
            ));
        }
        highlight.push((h, target, color));
    }
    let quote: Vec<QuoteItem> = list(&b.quote, "quote", &mut errs);
    for (i, q) in quote.iter().enumerate() {
        if q.original.trim().is_empty() {
            errs.push(format!("quote[{i}].original (the original text) is empty"));
        }
    }
    if b.scroll_blur
        && b.camera
            .as_ref()
            .and_then(Value::as_array)
            .is_none_or(Vec::is_empty)
    {
        errs.push("scroll_blur needs camera keys".into());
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

/// Checks a document body (the core fills in the scene number).
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "document" {
        return Vec::new();
    }
    let result = if body.get("pages").is_some() || body.get("page_layout").is_some() {
        if body.get("scroll_blur").is_some() {
            Err(vec![
                "scroll_blur is only supported for single-page documents".into(),
            ])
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
