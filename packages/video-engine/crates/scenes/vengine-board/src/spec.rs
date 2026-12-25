//! 장면 JSON의 형식과 입력 검사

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
    /// 키프레임 카메라(`vengine_core::camera`). 좌표는 항목과 같은 판 좌표(0–1)다.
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
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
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
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    pub(super) dur: f32,
}

/// box·circle 공통
#[derive(Deserialize)]
pub(super) struct RectItem {
    pub(super) x: f32,
    pub(super) y: f32,
    pub(super) w: f32,
    pub(super) h: f32,
    #[serde(default = "default_accent")]
    pub(super) ink: Ink,
    pub(super) at: TimeRef,
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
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
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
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

/// 사진. `x`,`y`,`w`,`h` 상자를 덮게(cover) 맞춘다.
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
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
    #[serde(default = "default_image_dur")]
    pub(super) dur: f32,
    /// 인쇄 사진처럼 잉크색 테두리(10px)를 두른다.
    #[serde(default)]
    pub(super) frame: bool,
    /// 상자 가운데 기준 회전(도, 시계 방향)
    #[serde(default)]
    pub(super) rotate: f32,
}

/// 도장. `x`,`y`는 도장 가운데.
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
    /// 이 시각부터 EXIT_FADE초 동안 사라진다
    #[serde(default)]
    pub(super) until: Option<TimeRef>,
}

/// board 본문 검사: image 항목마다 rights(사용 근거)와 file이 있어야 한다. 장면 번호는 코어가 채운다.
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
                    Some("target은 앞에 있는 text 항목을 가리켜야 합니다".into())
                }
                Ok(mark) if mark.dur <= 0.0 => Some("dur는 0보다 커야 합니다".into()),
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
        for (field, what) in [("file", "그림 파일 경로"), ("rights", "사용 근거")] {
            if blank(it, field) {
                out.push(ValidationError::InvalidBody {
                    scene: 0,
                    kind: kind.to_string(),
                    msg: format!("items[{i}](image)에 {field}({what})가 필요합니다"),
                });
            }
        }
    }
    out
}
