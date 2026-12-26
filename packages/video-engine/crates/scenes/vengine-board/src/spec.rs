//! Format of the scene JSON and input checks

use super::*;

pub(super) fn default_dur() -> f32 {
    DEFAULT_DUR
}

fn default_px() -> f32 {
    DEFAULT_PX
}

fn default_ink() -> Ink {
    Ink::W
}

pub(super) fn default_accent() -> Ink {
    Ink::Y
}

fn default_image_dur() -> f32 {
    IMAGE_DUR
}

fn default_stamp_px() -> f32 {
    STAMP_PX
}

fn default_stamp_ink() -> Ink {
    Ink::R
}

fn default_stamp_rotate() -> f32 {
    STAMP_ROTATE
}

#[derive(Deserialize)]
pub(super) struct Body {
    #[serde(default)]
    pub(super) style: Option<String>,
    #[serde(default)]
    pub(super) items: Vec<Value>,
    /// Keyframe camera (`vengine_core::camera`). Uses the same board coordinates (0–1) as items.
    #[serde(default)]
    pub(super) camera: Option<Value>,
}

#[derive(Deserialize)]
pub(super) struct TextItem {
    pub(super) text: String,
    pub(super) x: f32,
    pub(super) y: f32,
    #[serde(default = "default_px")]
    pub(super) px: f32,
    #[serde(default = "default_ink")]
    pub(super) ink: Ink,
    pub(super) at: TimeRef,
    /// Disappears over EXIT_FADE seconds from this time
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    pub(super) dur: f32,
}

#[derive(Deserialize)]
pub(super) struct ArrowItem {
    pub(super) from: [f32; 2],
    pub(super) to: [f32; 2],
    #[serde(default = "default_accent")]
    pub(super) ink: Ink,
    pub(super) at: TimeRef,
    /// Disappears over EXIT_FADE seconds from this time
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    pub(super) dur: f32,
}

/// Shared by box and circle
#[derive(Deserialize)]
pub(super) struct RectItem {
    pub(super) x: f32,
    pub(super) y: f32,
    pub(super) w: f32,
    pub(super) h: f32,
    #[serde(default = "default_accent")]
    pub(super) ink: Ink,
    pub(super) at: TimeRef,
    /// Disappears over EXIT_FADE seconds from this time
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    pub(super) dur: f32,
}

#[derive(Deserialize)]
pub(super) struct TextMarkItem {
    pub(super) target: usize,
    #[serde(default = "default_accent")]
    pub(super) ink: Ink,
    pub(super) at: TimeRef,
    /// Disappears over EXIT_FADE seconds from this time
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    pub(super) dur: f32,
}

#[derive(Deserialize)]
pub(super) struct ListItem {
    pub(super) items: Vec<String>,
    pub(super) x: f32,
    pub(super) y: f32,
    #[serde(default = "default_px")]
    pub(super) px: f32,
    #[serde(default = "default_ink")]
    pub(super) ink: Ink,
    pub(super) step_at: Vec<TimeRef>,
    #[serde(default = "default_dur")]
    pub(super) dur: f32,
}

/// Photo. Fitted to cover the `x`, `y`, `w`, `h` box.
#[derive(Deserialize)]
pub(super) struct ImageItem {
    pub(super) file: String,
    #[serde(default)]
    pub(super) rights: String,
    pub(super) x: f32,
    pub(super) y: f32,
    pub(super) w: f32,
    pub(super) h: f32,
    pub(super) at: TimeRef,
    /// Disappears over EXIT_FADE seconds from this time
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default = "default_image_dur")]
    pub(super) dur: f32,
    /// Adds an ink-colored border (10px), like a printed photo.
    #[serde(default)]
    pub(super) frame: bool,
    /// Rotation around the box center (degrees, clockwise)
    #[serde(default)]
    pub(super) rotate: f32,
}

/// Stamp. `x` and `y` are its center.
#[derive(Deserialize)]
pub(super) struct StampItem {
    pub(super) text: String,
    pub(super) x: f32,
    pub(super) y: f32,
    #[serde(default = "default_stamp_px")]
    pub(super) px: f32,
    #[serde(default = "default_stamp_ink")]
    pub(super) ink: Ink,
    #[serde(default = "default_stamp_rotate")]
    pub(super) rotate: f32,
    pub(super) at: TimeRef,
    /// Disappears over EXIT_FADE seconds from this time
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
}

/// Checks a board body: every image item needs rights (the basis for use) and file. The core fills in the scene number.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "board" {
        return Vec::new();
    }
    let mut out: Vec<ValidationError> = body
        .get("camera")
        .map(vengine_core::camera::validate)
        .unwrap_or_default()
        .into_iter()
        .map(|msg| ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg,
        })
        .collect();
    let Some(items) = body.get("items").and_then(Value::as_array) else {
        return out;
    };
    let blank = |v: &Value, k: &str| {
        v.get(k)
            .and_then(Value::as_str)
            .is_none_or(|s| s.trim().is_empty())
    };
    for (i, it) in items.iter().enumerate() {
        if it["type"] == "line" {
            if let Err(msg) = line::LineSpec::parse(it) {
                out.push(ValidationError::InvalidBody {
                    scene: 0,
                    kind: kind.to_string(),
                    msg: format!("items[{i}]: {msg}"),
                });
            }
            continue;
        }
        if matches!(
            it.get("type").and_then(Value::as_str),
            Some("strike" | "cross")
        ) {
            let problem = match serde_json::from_value::<TextMarkItem>(it.clone()) {
                Err(e) => Some(e.to_string()),
                Ok(mark) if mark.target >= i || items[mark.target]["type"] != "text" => {
                    Some("target must refer to an earlier text item".into())
                }
                Ok(mark) if mark.dur <= 0.0 => Some("dur must be greater than 0".into()),
                _ => None,
            };
            if let Some(msg) = problem {
                out.push(ValidationError::InvalidBody {
                    scene: 0,
                    kind: kind.to_string(),
                    msg: format!("items[{i}]: {msg}"),
                });
            }
            continue;
        }
        if it.get("type").and_then(Value::as_str) != Some("image") {
            continue;
        }
        for (field, what) in [("file", "the image path"), ("rights", "the basis for use")] {
            if blank(it, field) {
                out.push(ValidationError::InvalidBody {
                    scene: 0,
                    kind: kind.to_string(),
                    msg: format!("items[{i}](image) needs {field} ({what})"),
                });
            }
        }
    }
    out
}
