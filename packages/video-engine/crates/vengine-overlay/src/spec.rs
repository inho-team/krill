use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use vengine_core::{Ink, TimeRef};
use vengine_text::Run;

use crate::MIN_PX;
use crate::{receipt, search};

pub const TYPES: &str = "text, lower_third, slate, tag, callout, box, circle, strike, cross, arrow, image, count, band, receipt, search";

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum AlignJ {
    #[default]
    Left,
    Center,
    Right,
}

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Corner {
    Tl,
    #[default]
    Tr,
    Bl,
    Br,
}

/// Text enter effect (`fx` of `text` and `slate`)
#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Fx {
    /// Prints one character at a time (`cps` characters per second)
    Type,
    /// Appears with color fringing and shaking
    Glitch,
}

/// Default speed of the typing effect (characters per second)
pub(crate) const TYPE_CPS: f32 = 14.0;
/// Length of the glitch entrance (seconds)
pub(crate) const GLITCH_DUR: f32 = 0.5;

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Position {
    #[default]
    Top,
    Bottom,
}

pub(crate) fn ink_w() -> Ink {
    Ink::W
}
pub(crate) fn ink_y() -> Ink {
    Ink::Y
}
pub(crate) fn px64() -> f32 {
    64.0
}
pub(crate) fn px72() -> f32 {
    72.0
}
pub(crate) fn px36() -> f32 {
    36.0
}
pub(crate) fn px120() -> f32 {
    120.0
}
pub(crate) fn px60() -> f32 {
    60.0
}
pub(crate) fn px40() -> f32 {
    40.0
}
pub(crate) fn px52() -> f32 {
    52.0
}
pub(crate) fn receipt_w() -> f32 {
    0.34
}
pub(crate) fn search_w() -> f32 {
    0.5
}
pub(crate) fn half() -> f32 {
    0.5
}
pub(crate) fn slate_y() -> f32 {
    0.4
}
pub(crate) fn callout_w() -> f32 {
    0.3
}
pub(crate) fn center() -> AlignJ {
    AlignJ::Center
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TextSpec {
    pub(crate) text: String,
    pub(crate) x: f32,
    pub(crate) y: f32,
    #[serde(default = "px64")]
    pub(crate) px: f32,
    #[serde(default = "ink_w")]
    pub(crate) ink: Ink,
    #[serde(default)]
    pub(crate) align: AlignJ,
    #[serde(default, rename = "box")]
    pub(crate) panel: bool,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
    #[serde(default)]
    pub(crate) fx: Option<Fx>,
    #[serde(default)]
    pub(crate) cps: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LowerThirdSpec {
    pub(crate) name: String,
    #[serde(default)]
    pub(crate) role: Option<String>,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SlateSpec {
    pub(crate) lines: Vec<String>,
    #[serde(default = "half")]
    pub(crate) x: f32,
    #[serde(default = "slate_y")]
    pub(crate) y: f32,
    #[serde(default = "center")]
    pub(crate) align: AlignJ,
    #[serde(default = "px64")]
    pub(crate) px: f32,
    #[serde(default = "ink_w")]
    pub(crate) ink: Ink,
    #[serde(default, rename = "box")]
    pub(crate) panel: bool,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
    #[serde(default)]
    pub(crate) fx: Option<Fx>,
    #[serde(default)]
    pub(crate) cps: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TagSpec {
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) corner: Corner,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CalloutSpec {
    pub(crate) title: String,
    #[serde(default)]
    pub(crate) sub: Option<String>,
    pub(crate) x: f32,
    pub(crate) y: f32,
    #[serde(default = "callout_w")]
    pub(crate) w: f32,
    #[serde(default = "px72")]
    pub(crate) px: f32,
    #[serde(default = "px36")]
    pub(crate) sub_px: f32,
    /// Title text color (default `w`)
    #[serde(default = "ink_w")]
    pub(crate) ink: Ink,
    /// Phrases in the title to paint in the accent color (one string or several)
    #[serde(default)]
    pub(crate) em: Em,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

/// Emphasized phrases: `"em": "비현실적"` or `"em": ["비핵", "견지"]`
#[derive(Deserialize, Default)]
#[serde(untagged)]
pub(crate) enum Em {
    #[default]
    None,
    One(String),
    Many(Vec<String>),
}

impl Em {
    pub(crate) fn list(&self) -> Vec<&str> {
        match self {
            Em::None => vec![],
            Em::One(s) => vec![s.as_str()],
            Em::Many(v) => v.iter().map(String::as_str).collect(),
        }
    }
}

/// Pieces with `em` phrases of `text` (every occurrence) in `accent` and the rest in `ink`
pub(crate) fn em_runs(text: &str, em: &[&str], ink: [u8; 4], accent: [u8; 4]) -> Vec<Run> {
    let mut marks = vec![false; text.len()];
    for e in em.iter().filter(|e| !e.is_empty()) {
        for (i, _) in text.match_indices(e) {
            marks[i..i + e.len()].iter_mut().for_each(|m| *m = true);
        }
    }
    let mut runs: Vec<Run> = Vec::new();
    for (i, ch) in text.char_indices() {
        let color = if marks[i] { accent } else { ink };
        match runs.last_mut() {
            Some(r) if r.color == color => r.text.push(ch),
            _ => runs.push(Run {
                text: ch.to_string(),
                color,
            }),
        }
    }
    runs
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RectSpec {
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) w: f32,
    pub(crate) h: f32,
    #[serde(default = "ink_y")]
    pub(crate) ink: Ink,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ArrowSpec {
    pub(crate) from: [f32; 2],
    pub(crate) to: [f32; 2],
    #[serde(default = "ink_y")]
    pub(crate) ink: Ink,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ImageSpec {
    pub(crate) file: String,
    #[serde(default)]
    pub(crate) rights: String,
    pub(crate) x: f32,
    pub(crate) y: f32,
    pub(crate) w: f32,
    pub(crate) h: f32,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
    /// Movement keys (position, size, rotation, opacity). Without them the image stays still.
    #[serde(default)]
    pub(crate) keys: Vec<ImageKey>,
}

/// Default move time of one image movement key (seconds) and its limit
pub(crate) const KEY_DUR: f32 = 1.0;
pub(crate) const KEY_DUR_MAX: f32 = 10.0;
/// Rotation range (degrees)
pub(crate) const ROTATE_MAX: f32 = 720.0;

#[derive(Deserialize, Clone, Copy, Default, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Ease {
    #[default]
    Inout,
    Linear,
    In,
    Out,
    Bounce,
}

/// Image movement key: goes from the current state at that time to the given values over `dur` seconds. Omitted values keep the previous ones.
#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(crate) struct ImageKey {
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) x: Option<f32>,
    #[serde(default)]
    pub(crate) y: Option<f32>,
    #[serde(default)]
    pub(crate) w: Option<f32>,
    #[serde(default)]
    pub(crate) h: Option<f32>,
    #[serde(default)]
    pub(crate) rotate: Option<f32>,
    #[serde(default)]
    pub(crate) opacity: Option<f32>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
    #[serde(default)]
    pub(crate) ease: Option<Ease>,
    /// "16:9" | "9:16": the key is used only for that screen shape
    #[serde(default)]
    pub(crate) aspect: Option<String>,
}

impl ImageKey {
    pub(crate) fn applies(&self, tall: bool) -> bool {
        match self.aspect.as_deref() {
            Some("9:16") => tall,
            Some("16:9") => !tall,
            _ => true,
        }
    }
}

/// How the number counts: `ease` (default, the value grows smoothly) / `roll` (each digit cell rolls upward)
#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum CountStyle {
    #[default]
    Ease,
    Roll,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CountSpec {
    #[serde(default)]
    pub(crate) style: CountStyle,
    #[serde(default)]
    pub(crate) from: f64,
    pub(crate) to: f64,
    #[serde(default)]
    pub(crate) decimals: u32,
    #[serde(default)]
    pub(crate) prefix: String,
    #[serde(default)]
    pub(crate) unit: String,
    pub(crate) x: f32,
    pub(crate) y: f32,
    #[serde(default = "px120")]
    pub(crate) px: f32,
    #[serde(default = "ink_w")]
    pub(crate) ink: Ink,
    #[serde(default)]
    pub(crate) align: AlignJ,
    #[serde(default, rename = "box")]
    pub(crate) panel: bool,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BandSpec {
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) position: Position,
    #[serde(default = "px60")]
    pub(crate) px: f32,
    #[serde(default = "ink_w")]
    pub(crate) ink: Ink,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

pub(crate) enum Spec {
    Text(TextSpec),
    LowerThird(LowerThirdSpec),
    Slate(SlateSpec),
    Tag(TagSpec),
    Callout(CalloutSpec),
    Box(RectSpec),
    Circle(RectSpec),
    Strike(RectSpec),
    Cross(RectSpec),
    Arrow(ArrowSpec),
    Image(ImageSpec),
    Count(CountSpec),
    Band(BandSpec),
    Receipt(receipt::ReceiptSpec),
    Search(search::SearchSpec),
}

impl Spec {
    pub(crate) fn times(&self) -> (&TimeRef, Option<&TimeRef>, Option<f32>) {
        macro_rules! t {
            ($s:expr) => {
                (&$s.at, $s.until.as_ref(), $s.dur)
            };
        }
        match self {
            Spec::Text(s) => t!(s),
            Spec::LowerThird(s) => t!(s),
            Spec::Slate(s) => t!(s),
            Spec::Tag(s) => t!(s),
            Spec::Callout(s) => t!(s),
            Spec::Box(s) | Spec::Circle(s) | Spec::Strike(s) | Spec::Cross(s) => t!(s),
            Spec::Arrow(s) => t!(s),
            Spec::Image(s) => t!(s),
            Spec::Count(s) => t!(s),
            Spec::Band(s) => t!(s),
            Spec::Receipt(s) => t!(s),
            Spec::Search(s) => t!(s),
        }
    }
}

pub(crate) fn de<T: DeserializeOwned>(v: Value) -> std::result::Result<T, String> {
    serde_json::from_value(v).map_err(|e| e.to_string())
}

/// Parses one item. Returns (type name, item). Errors are human-readable messages.
pub(crate) fn parse(v: &Value) -> std::result::Result<(String, Spec), String> {
    if v.get("follow_camera")
        .is_some_and(|value| !value.is_boolean())
    {
        return Err("follow_camera must be a boolean".into());
    }
    let Some(obj) = v.as_object() else {
        return Err("an item must be an object".into());
    };
    let Some(ty) = obj.get("type").and_then(Value::as_str) else {
        return Err(format!("type is missing (one of {TYPES})"));
    };
    for (field, allowed) in [
        ("aspect", &["16:9", "9:16"][..]),
        ("corner", &["tl", "tr", "bl", "br"]),
        ("position", &["top", "bottom"]),
        ("align", &["left", "center", "right"]),
        ("ink", &["w", "y", "r", "g"]),
    ] {
        if let Some(v) = obj.get(field) {
            if !v.as_str().is_some_and(|s| allowed.contains(&s)) {
                return Err(format!("{field} {v} must be one of {}", allowed.join("·")));
            }
        }
    }
    if ty == "image" {
        if let Some(keys) = obj.get("keys").and_then(Value::as_array) {
            for (i, k) in keys.iter().enumerate() {
                if let Some(v) = k.get("ease") {
                    if !v
                        .as_str()
                        .is_some_and(|s| ["inout", "linear", "in", "out", "bounce"].contains(&s))
                    {
                        return Err(format!(
                            "keys[{i}].ease {v} must be one of inout, linear, in, out, bounce"
                        ));
                    }
                }
                if let Some(v) = k.get("aspect") {
                    if !v.as_str().is_some_and(|s| ["16:9", "9:16"].contains(&s)) {
                        return Err(format!("keys[{i}].aspect {v} must be 16:9 or 9:16"));
                    }
                }
            }
        }
    }
    if ty == "count" {
        if let Some(v) = obj.get("style") {
            if !v.as_str().is_some_and(|s| ["ease", "roll"].contains(&s)) {
                return Err(format!("style {v} must be ease or roll"));
            }
        }
    }
    let mut rest = obj.clone();
    rest.remove("type");
    rest.remove("aspect");
    rest.remove("follow_camera");
    let rest = Value::Object(rest);
    let spec = match ty {
        "text" => Spec::Text(de(rest)?),
        "lower_third" => Spec::LowerThird(de(rest)?),
        "slate" => Spec::Slate(de(rest)?),
        "tag" => Spec::Tag(de(rest)?),
        "callout" => Spec::Callout(de(rest)?),
        "box" => Spec::Box(de(rest)?),
        "circle" => Spec::Circle(de(rest)?),
        "strike" => Spec::Strike(de(rest)?),
        "cross" => Spec::Cross(de(rest)?),
        "arrow" => Spec::Arrow(de(rest)?),
        "image" => Spec::Image(de(rest)?),
        "count" => Spec::Count(de(rest)?),
        "band" => Spec::Band(de(rest)?),
        "receipt" => Spec::Receipt(de(rest)?),
        "search" => Spec::Search(de(rest)?),
        other => return Err(format!("unknown type \"{other}\" (one of {TYPES})")),
    };
    Ok((ty.to_string(), spec))
}

/// Checks the value ranges of an item with a valid format
pub(crate) fn spec_errors(spec: &Spec) -> Vec<String> {
    let mut out = Vec::new();
    for cps in [match spec {
        Spec::Text(s) => s.cps,
        Spec::Slate(s) => s.cps,
        Spec::Search(s) => s.cps,
        _ => None,
    }]
    .into_iter()
    .flatten()
    {
        if !(cps.is_finite() && cps > 0.0 && cps <= 100.0) {
            out.push(format!(
                "cps {cps} must be greater than 0 and at most 100 (characters per second)"
            ));
        }
    }
    let mut px = |name: &str, v: f32| {
        if v < MIN_PX {
            out.push(format!(
                "{name} {v} must be at least {MIN_PX} (minimum font size at 1080p)"
            ));
        }
    };
    match spec {
        Spec::Text(s) => px("px", s.px),
        Spec::Slate(s) => px("px", s.px),
        Spec::Callout(s) => {
            px("px", s.px);
            px("sub_px", s.sub_px);
        }
        Spec::Count(s) => px("px", s.px),
        Spec::Band(s) => px("px", s.px),
        Spec::Receipt(s) => px("px", s.px),
        Spec::Search(s) => px("px", s.px),
        _ => {}
    }
    let blank = |s: &str| s.trim().is_empty();
    match spec {
        Spec::Text(s) if blank(&s.text) => out.push("text is empty".into()),
        Spec::Tag(s) if blank(&s.text) => out.push("text is empty".into()),
        Spec::Band(s) if blank(&s.text) => out.push("text is empty".into()),
        Spec::LowerThird(s) if blank(&s.name) => out.push("name is empty".into()),
        Spec::Callout(s) if blank(&s.title) => out.push("title is empty".into()),
        Spec::Callout(s)
            if s.em
                .list()
                .iter()
                .any(|e| blank(e) || !s.title.contains(*e)) =>
        {
            let bad: Vec<&str> =
                s.em.list()
                    .into_iter()
                    .filter(|e| blank(e) || !s.title.contains(*e))
                    .collect();
            out.push(format!(
                "em {bad:?} is not in title (write a phrase exactly as it appears in title)"
            ));
        }
        Spec::Slate(s) if s.lines.is_empty() || s.lines.iter().all(|l| blank(l)) => {
            out.push("lines is empty".into())
        }
        Spec::Image(s) => {
            if blank(&s.file) {
                out.push("file (the image path) is required".into());
            }
            if blank(&s.rights) {
                out.push("rights (the basis for use) is required".into());
            }
            out.extend(key_errors(s));
        }
        _ => {}
    }
    let size = |out: &mut Vec<String>, w: f32, h: f32| {
        if !(w > 0.0 && h > 0.0) {
            out.push(format!("w ({w}) and h ({h}) must be greater than 0"));
        }
    };
    match spec {
        Spec::Box(s) | Spec::Circle(s) | Spec::Strike(s) | Spec::Cross(s) => {
            size(&mut out, s.w, s.h)
        }
        Spec::Image(s) => size(&mut out, s.w, s.h),
        Spec::Callout(s) if !(s.w > 0.0 && s.w <= 1.0) => {
            out.push(format!("w {} must be greater than 0 and at most 1", s.w))
        }
        Spec::Count(s) if s.decimals > 4 => {
            out.push(format!("decimals {} must be 0–4", s.decimals))
        }
        _ => {}
    }
    match spec {
        Spec::Receipt(s) => out.extend(receipt::errors(s)),
        Spec::Search(s) => out.extend(search::errors(s)),
        _ => {}
    }
    let (at, until, dur) = spec.times();
    if let Some(d) = dur {
        let strokes = matches!(
            spec,
            Spec::Box(_)
                | Spec::Circle(_)
                | Spec::Strike(_)
                | Spec::Cross(_)
                | Spec::Arrow(_)
                | Spec::Count(_)
        );
        if d < 0.0 || (strokes && d <= 0.0) {
            out.push(format!(
                "dur {d} must be {}",
                if strokes {
                    "greater than 0"
                } else {
                    "at least 0"
                }
            ));
        }
    }
    if let Some(u) = until {
        if at.line.is_none() && u.line.is_none() && u.offset <= at.offset {
            out.push(format!("until ({u}) must be later than at ({at})"));
        }
    }
    out
}

/// Checks image movement keys: value ranges, order of absolute times, and keys that move the image box completely off the screen.
/// Order and boxes are checked per screen shape (landscape, portrait), using only the keys for that shape.
fn key_errors(s: &ImageSpec) -> Vec<String> {
    let mut out = Vec::new();
    let finite = |v: Option<f32>| v.is_none_or(f32::is_finite);
    for (i, k) in s.keys.iter().enumerate() {
        for (name, v) in [("x", k.x), ("y", k.y)] {
            if !finite(v) {
                out.push(format!("keys[{i}].{name} must be a finite number"));
            }
        }
        for (name, v) in [("w", k.w), ("h", k.h)] {
            if !finite(v) || v.is_some_and(|v| v <= 0.0) {
                out.push(format!(
                    "keys[{i}].{name} {} must be greater than 0",
                    v.unwrap_or(0.0)
                ));
            }
        }
        if let Some(r) = k
            .rotate
            .filter(|r| !(r.is_finite() && r.abs() <= ROTATE_MAX))
        {
            out.push(format!(
                "keys[{i}].rotate {r} must be between -{ROTATE_MAX} and {ROTATE_MAX} degrees"
            ));
        }
        if let Some(o) = k.opacity.filter(|o| !(0.0..=1.0).contains(o)) {
            out.push(format!("keys[{i}].opacity {o} must be between 0 and 1"));
        }
        if let Some(d) = k
            .dur
            .filter(|d| !(d.is_finite() && *d > 0.0 && *d <= KEY_DUR_MAX))
        {
            out.push(format!(
                "keys[{i}].dur {d} must be greater than 0 and at most {KEY_DUR_MAX}"
            ));
        }
    }
    if !out.is_empty() {
        return out;
    }
    for tall in [false, true] {
        let mut last: Option<f32> = None;
        let mut b = (s.x, s.y, s.w, s.h);
        for (i, k) in s.keys.iter().enumerate().filter(|(_, k)| k.applies(tall)) {
            if k.at.line.is_none() {
                if last.is_some_and(|p| k.at.offset < p) {
                    out.push(format!(
                        "keys[{i}]: at {} is earlier than the previous key (list keys in time order)",
                        k.at.offset
                    ));
                }
                last = Some(k.at.offset);
            }
            b = (
                k.x.unwrap_or(b.0),
                k.y.unwrap_or(b.1),
                k.w.unwrap_or(b.2),
                k.h.unwrap_or(b.3),
            );
            if b.0 + b.2 < 0.0 || b.0 > 1.0 || b.1 + b.3 < 0.0 || b.1 > 1.0 {
                out.push(format!(
                    "keys[{i}]: the image box (x {}, y {}, w {}, h {}) is completely off the screen",
                    b.0, b.1, b.2, b.3
                ));
            }
        }
    }
    let mut seen = Vec::new();
    out.retain(|e| {
        !seen.contains(e) && {
            seen.push(e.clone());
            true
        }
    });
    out
}

/// Checks the `overlays` value (an array). Error messages look like `overlays[i](type): ...`.
pub fn validate(list: &Value) -> Vec<String> {
    let Some(items) = list.as_array() else {
        return vec!["overlays must be an array".into()];
    };
    let mut out = Vec::new();
    for (i, v) in items.iter().enumerate() {
        let ty = v.get("type").and_then(Value::as_str).unwrap_or("?");
        match parse(v) {
            Err(e) => out.push(format!("overlays[{i}]({ty}): {e}")),
            Ok((ty, spec)) => out.extend(
                spec_errors(&spec)
                    .into_iter()
                    .map(|e| format!("overlays[{i}]({ty}): {e}")),
            ),
        }
    }
    out
}

/// Number text: thousands separators, decimal places, prefix (`$` and so on) and unit. Negative numbers use the minus sign (U+2212).
pub fn format_count(v: f64, decimals: u32, prefix: &str, unit: &str) -> String {
    let s = format!("{:.*}", decimals as usize, v.abs());
    let (int, frac) = s
        .split_once('.')
        .map_or((s.as_str(), None), |(a, b)| (a, Some(b)));
    let mut grouped = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            grouped.push(',');
        }
        grouped.push(c);
    }
    let neg = v < 0.0 && s.chars().any(|c| c.is_ascii_digit() && c != '0');
    let mut out = String::new();
    if neg {
        out.push('\u{2212}');
    }
    out.push_str(prefix);
    out.push_str(&grouped);
    if let Some(f) = frac {
        out.push('.');
        out.push_str(f);
    }
    out.push_str(unit);
    out
}
