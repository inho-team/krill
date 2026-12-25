use serde::Deserialize;
use serde_json::Value;

use crate::effects::{ease, prog};
use crate::{TimeRef, Timeline};

/// 확대율 범위
pub const ZOOM_MIN: f32 = 1.0;
pub const ZOOM_MAX: f32 = 4.0;
/// 키 하나의 기본 이동 시간(초)과 상한
pub const DEFAULT_DUR: f32 = 1.0;
pub const MAX_DUR: f32 = 10.0;

/// 카메라 상태: 초점(그림 좌표 0–1)과 확대율
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct View {
    pub x: f32,
    pub y: f32,
    pub zoom: f32,
}

fn one() -> f32 {
    1.0
}
fn default_dur() -> f32 {
    DEFAULT_DUR
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RawKey {
    at: TimeRef,
    #[serde(default)]
    x: Option<f32>,
    #[serde(default)]
    y: Option<f32>,
    #[serde(default = "one")]
    zoom: f32,
    #[serde(default = "default_dur")]
    dur: f32,
    /// "16:9" | "9:16": 그 화면 모양에서만 쓰는 키
    #[serde(default)]
    aspect: Option<String>,
}

impl RawKey {
    fn applies(&self, tall: bool) -> bool {
        match self.aspect.as_deref() {
            Some("9:16") => tall,
            Some("16:9") => !tall,
            _ => true,
        }
    }
}

#[derive(Debug, Clone)]
struct Key {
    at: f32,
    x: Option<f32>,
    y: Option<f32>,
    zoom: f32,
    dur: f32,
}

/// 시각을 푼 카메라 키 목록
#[derive(Debug, Clone)]
pub struct Camera {
    keys: Vec<Key>,
}

fn key_errors(i: usize, k: &RawKey) -> Vec<String> {
    let mut out = Vec::new();
    for (name, v) in [("x", k.x), ("y", k.y)] {
        if let Some(v) = v {
            if !(0.0..=1.0).contains(&v) {
                out.push(format!("camera[{i}].{name} {v}는 0–1 범위여야 합니다"));
            }
        }
    }
    if !(k.zoom.is_finite() && (ZOOM_MIN..=ZOOM_MAX).contains(&k.zoom)) {
        out.push(format!(
            "camera[{i}].zoom {}는 {ZOOM_MIN}–{ZOOM_MAX} 범위여야 합니다",
            k.zoom
        ));
    }
    if !(k.dur.is_finite() && k.dur > 0.0 && k.dur <= MAX_DUR) {
        out.push(format!(
            "camera[{i}].dur {}는 0보다 크고 {MAX_DUR} 이하여야 합니다",
            k.dur
        ));
    }
    if let Some(a) = k.aspect.as_deref().filter(|a| *a != "16:9" && *a != "9:16") {
        out.push(format!(
            "camera[{i}].aspect \"{a}\"는 \"16:9\" 또는 \"9:16\"이어야 합니다"
        ));
    }
    out
}

/// 본문 `camera` 값 검사(형식·범위·절대 시각끼리의 순서). 오류 문장은 `camera[i].필드`로 시작한다.
pub fn validate(v: &Value) -> Vec<String> {
    let Some(arr) = v.as_array() else {
        return vec!["camera는 배열이어야 합니다([{at, x, y, zoom, dur}])".into()];
    };
    let mut out = Vec::new();
    let mut last_abs: [Option<f32>; 2] = [None, None];
    for (i, item) in arr.iter().enumerate() {
        match serde_json::from_value::<RawKey>(item.clone()) {
            Err(e) => out.push(format!("camera[{i}]: {e}")),
            Ok(k) => {
                out.extend(key_errors(i, &k));
                if k.at.line.is_none() {
                    let mut early = false;
                    for (g, tall) in [false, true].into_iter().enumerate() {
                        if k.applies(tall) {
                            early |= last_abs[g].is_some_and(|p| k.at.offset < p);
                            last_abs[g] = Some(k.at.offset);
                        }
                    }
                    if early {
                        out.push(format!(
                            "camera[{i}]: at {}이 앞 키보다 이릅니다(키는 시각 순서로)",
                            k.at.offset
                        ));
                    }
                }
            }
        }
    }
    out
}

impl Camera {
    /// 가로 화면(16:9)용으로 푼다. `parse_for(v, tl, false)`와 같다.
    pub fn parse(v: Option<&Value>, tl: &Timeline) -> Result<Option<Camera>, String> {
        Self::parse_for(v, tl, false)
    }

    /// 본문 `camera`를 시각까지 풀어 만든다. `tall`(세로 화면)에 맞지 않는 `aspect` 키는 뺀다.
    /// 쓸 키가 없으면 `Ok(None)`. 오류는 `camera[i]…` 문장.
    pub fn parse_for(
        v: Option<&Value>,
        tl: &Timeline,
        tall: bool,
    ) -> Result<Option<Camera>, String> {
        let Some(v) = v else { return Ok(None) };
        if let Some(e) = validate(v).into_iter().next() {
            return Err(e);
        }
        let raw: Vec<RawKey> =
            serde_json::from_value(v.clone()).map_err(|e| format!("camera: {e}"))?;
        let mut keys: Vec<Key> = Vec::new();
        for (i, k) in raw.into_iter().enumerate() {
            if !k.applies(tall) {
                continue;
            }
            let at = tl.resolve(&k.at);
            if keys.last().is_some_and(|p| at < p.at) {
                return Err(format!(
                    "camera[{i}]: at({at:.2}초)이 앞 키({:.2}초)보다 이릅니다(키는 시각 순서로)",
                    keys[keys.len() - 1].at
                ));
            }
            keys.push(Key {
                at,
                x: k.x,
                y: k.y,
                zoom: k.zoom,
                dur: k.dur,
            });
        }
        Ok(if keys.is_empty() {
            None
        } else {
            Some(Camera { keys })
        })
    }

    /// 키 가운데 가장 큰 확대율(1 이상). 그림을 미리 이만큼 크게 준비하면 확대해도 흐려지지 않는다.
    pub fn max_zoom(&self) -> f32 {
        self.keys.iter().map(|k| k.zoom).fold(1.0, f32::max)
    }

    /// 시각 `t`의 카메라 상태. `rest`는 첫 키 전 자리이자 x·y를 생략한 키의 초점이다.
    pub fn state(&self, t: f32, rest: View) -> View {
        let mut cur: Option<(View, View, f32, f32)> = None;
        let eval = |seg: &Option<(View, View, f32, f32)>, t: f32| match seg {
            None => rest,
            Some((from, to, at, dur)) => {
                let u = ease(prog(t, *at, at + dur));
                View {
                    x: from.x + (to.x - from.x) * u,
                    y: from.y + (to.y - from.y) * u,
                    zoom: from.zoom * (to.zoom / from.zoom).powf(u),
                }
            }
        };
        for k in &self.keys {
            if t < k.at {
                break;
            }
            let from = eval(&cur, k.at);
            let to = View {
                x: k.x.unwrap_or(rest.x),
                y: k.y.unwrap_or(rest.y),
                zoom: k.zoom,
            };
            cur = Some((from, to, k.at, k.dur));
        }
        eval(&cur, t)
    }
}

/// 카메라 상태로 그림을 무대에 놓는다. `page`는 확대율 1에서의 그림 화면 크기(px),
/// `stage`는 (x, y, 폭, 높이), `margin`은 확대한 그림이 무대 가장자리에서 띄울 여백.
pub fn place(
    view: View,
    page: (f32, f32),
    stage: (f32, f32, f32, f32),
    margin: f32,
) -> (f32, f32, f32) {
    let z = view.zoom;
    let axis = |focus: f32, len: f32, s0: f32, slen: f32| {
        let p = len * z;
        if p <= slen - 2.0 * margin {
            s0 + (slen - p) / 2.0
        } else {
            let want = s0 + slen / 2.0 - focus * p;
            want.clamp(s0 + slen - margin - p, s0 + margin)
        }
    };
    (
        z,
        axis(view.x, page.0, stage.0, stage.2),
        axis(view.y, page.1, stage.1, stage.3),
    )
}
