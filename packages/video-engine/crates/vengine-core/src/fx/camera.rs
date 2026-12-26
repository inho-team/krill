use serde::Deserialize;
use serde_json::Value;

use crate::effects::{ease, prog};
use crate::{TimeRef, Timeline};

/// Zoom range
pub const ZOOM_MIN: f32 = 1.0;
pub const ZOOM_MAX: f32 = 4.0;
/// Default move time of one key (seconds) and its limit
pub const DEFAULT_DUR: f32 = 1.0;
pub const MAX_DUR: f32 = 10.0;

/// Camera state: focus (image coordinates 0–1) and zoom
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
    /// "16:9" | "9:16": the key is used only for that screen shape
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

/// List of camera keys with resolved times
#[derive(Debug, Clone)]
pub struct Camera {
    keys: Vec<Key>,
}

fn key_errors(i: usize, k: &RawKey) -> Vec<String> {
    let mut out = Vec::new();
    for (name, v) in [("x", k.x), ("y", k.y)] {
        if let Some(v) = v {
            if !(0.0..=1.0).contains(&v) {
                out.push(format!("camera[{i}].{name} {v} must be between 0 and 1"));
            }
        }
    }
    if !(k.zoom.is_finite() && (ZOOM_MIN..=ZOOM_MAX).contains(&k.zoom)) {
        out.push(format!(
            "camera[{i}].zoom {} must be between {ZOOM_MIN} and {ZOOM_MAX}",
            k.zoom
        ));
    }
    if !(k.dur.is_finite() && k.dur > 0.0 && k.dur <= MAX_DUR) {
        out.push(format!(
            "camera[{i}].dur {} must be greater than 0 and at most {MAX_DUR}",
            k.dur
        ));
    }
    if let Some(a) = k.aspect.as_deref().filter(|a| *a != "16:9" && *a != "9:16") {
        out.push(format!(
            "camera[{i}].aspect \"{a}\" must be \"16:9\" or \"9:16\""
        ));
    }
    out
}

/// Checks the body's `camera` value (format, ranges, order of absolute times). Error messages start with `camera[i].field`.
pub fn validate(v: &Value) -> Vec<String> {
    let Some(arr) = v.as_array() else {
        return vec!["camera must be an array ([{at, x, y, zoom, dur}])".into()];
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
                            "camera[{i}]: at {} is earlier than the previous key (list keys in time order)",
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
    /// Parses for landscape (16:9). Same as `parse_for(v, tl, false)`.
    pub fn parse(v: Option<&Value>, tl: &Timeline) -> Result<Option<Camera>, String> {
        Self::parse_for(v, tl, false)
    }

    /// Builds the camera from the body's `camera` with times resolved. Drops keys whose `aspect` does not match `tall` (portrait).
    /// Returns `Ok(None)` when no key is usable. Errors are `camera[i]…` messages.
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
                    "camera[{i}]: at ({at:.2}s) is earlier than the previous key ({:.2}s) (list keys in time order)",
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

    /// The largest zoom among the keys (at least 1). Preparing the image this much larger in advance keeps it sharp when zoomed.
    pub fn max_zoom(&self) -> f32 {
        self.keys.iter().map(|k| k.zoom).fold(1.0, f32::max)
    }

    /// Camera state at time `t`. `rest` is the position before the first key and the focus of keys that omit x and y.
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

/// Places the image on the stage for a camera state. `page` is the on-screen image size (px) at zoom 1,
/// `stage` is (x, y, width, height), and `margin` is the gap a zoomed image keeps from the stage edge.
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
