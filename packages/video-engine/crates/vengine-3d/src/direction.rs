use crate::{
    config::{Camera, Part},
    motion::{Ease, Key},
};
use glam::{Mat4, Vec3};
use serde::Deserialize;
use serde_json::Value;
use vengine_core::{Scene, TimeRef, Timeline};

/// Converts the narration times in value to scene progress. Without a timeline and scene in context, checks only the syntax.
pub fn cues(value: &mut Value, context: Option<(&Timeline, &Scene)>) -> Result<(), String> {
    let track = |keys: &mut Value| -> Result<(), String> {
        let Some(keys) = keys.as_array_mut() else {
            return Ok(());
        };
        if !keys.iter().any(|k| k["time"].is_string()) {
            return Ok(());
        }
        let count = keys.len();
        for (i, k) in keys.iter_mut().enumerate() {
            let time = k.get_mut("time").ok_or("a keyframe needs time")?;
            if let Some(s) = time.as_str() {
                let r = s.parse::<TimeRef>().map_err(|e| e.to_string())?;
                let id = r
                    .line
                    .as_ref()
                    .ok_or("a string time needs a sentence or word time")?;
                if let Some((tl, scene)) = context {
                    if !scene.lines.contains(id) || !tl.lines.iter().any(|l| &l.id == id) {
                        return Err(format!("{s} is not a sentence of this scene"));
                    }
                    let (a, b) = tl.scene_span(scene);
                    let t = (tl.resolve(&r) - a) / (b - a);
                    if !(0.0..=1.).contains(&t) {
                        return Err(format!("{s} is outside the time range of the scene"));
                    }
                    *time = Value::from(t);
                }
            } else if !time.as_f64().is_some_and(|n| (0.0..=1.).contains(&n)) {
                return Err("a numeric time must be between 0 and 1".into());
            }
            if context.is_none() {
                *time = Value::from(i as f32 / count as f32);
            }
        }
        Ok(())
    };
    if let Some(parts) = value.get_mut("parts").and_then(Value::as_array_mut) {
        for p in parts {
            for name in ["animation", "stages"] {
                if let Some(keys) = p.get_mut(name) {
                    track(keys)?;
                }
            }
        }
    }
    if let Some(keys) = value.get_mut("assembly") {
        track(keys)?;
    }
    if let Some(keys) = value.get_mut("camera_path").and_then(|v| v.get_mut("keys")) {
        track(keys)?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Assembly {
    time: f32,
    amount: f32,
    #[serde(default)]
    ease: Ease,
}

/// Combines the assembly ratios in keys with the explode distances in parts to make an animation per part.
pub fn expand(parts: &mut [Part], keys: &[Assembly]) -> Result<(), String> {
    let has_parts = parts.iter().any(|p| p.explode_by.is_some());
    if keys.is_empty() && !has_parts {
        return Ok(());
    }
    if !has_parts
        || !(2..=256).contains(&keys.len())
        || keys.iter().any(|k| !(0.0..=1.).contains(&k.amount))
    {
        return Err(
            "assembly needs 2 to 256 keys with amount between 0 and 1, and a part with explode_by"
                .into(),
        );
    }
    for p in parts {
        let Some(offset) = p.explode_by else { continue };
        if !p.animation.is_empty() || p.move_by != [0.; 3] || offset.iter().any(|x| x.abs() > 1e6) {
            return Err(
                "explode_by must be within ±1000000mm and used without animation or move_by".into(),
            );
        }
        p.animation = keys
            .iter()
            .map(|k| Key::translation(k.time, offset.map(|v| v * k.amount), k.ease))
            .collect();
    }
    Ok(())
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CameraPath {
    keys: Vec<View>,
    follow: Option<String>,
    #[serde(skip)]
    index: Option<usize>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct View {
    time: f32,
    eye: [f32; 3],
    target: [f32; 3],
    fov_y: f32,
    #[serde(default)]
    ease: Ease,
}
impl CameraPath {
    /// Finds the part to follow in parts and rejects paths that cross the vertical axis, where the view would flip.
    pub fn check(&mut self, parts: &[Part]) -> Result<(), String> {
        if !(2..=256).contains(&self.keys.len())
            || self.keys.iter().any(|k| {
                !(0.0..=1.).contains(&k.time)
                    || !(1.0..=160.).contains(&k.fov_y)
                    || k.eye.iter().chain(&k.target).any(|v| v.abs() > 1e6)
            })
            || self.keys.windows(2).any(|w| w[0].time >= w[1].time)
        {
            return Err("camera_path needs 2 to 256 keys in time order with valid eye, target and fov_y (1–160)".into());
        }
        if let Some(id) = &self.follow {
            self.index = Some(
                parts
                    .iter()
                    .position(|p| p.id.as_ref() == Some(id))
                    .ok_or_else(|| format!("camera_path.follow part {id} not found"))?,
            );
        }
        for pair in self.keys.windows(2) {
            let dir = |k: &View| (Vec3::from(k.eye) - Vec3::from(k.target)).truncate();
            let a = dir(&pair[0]);
            let d = dir(&pair[1]) - a;
            let u = (-a.dot(d) / d.length_squared().max(f32::EPSILON)).clamp(0., 1.);
            if (a + u * d).length() < 0.001 {
                return Err("camera_path overlaps the vertical axis of the target".into());
            }
        }
        Ok(())
    }
    /// Interpolates the camera position and field of view at progress t, based on the part transforms pose.
    pub fn sample(&self, t: f32, pose: &[Mat4]) -> Camera {
        let i = self.keys.partition_point(|k| k.time <= t);
        let a = &self.keys[i.saturating_sub(1)];
        let b = &self.keys[i.min(self.keys.len() - 1)];
        let u = b.ease.progress(a.time, b.time, t);
        let origin = self.index.map_or(Vec3::ZERO, |j| pose[j].w_axis.truncate());
        let point = |x: [f32; 3], y: [f32; 3]| (origin + Vec3::from(x).lerp(y.into(), u)).into();
        Camera::Fixed {
            eye: point(a.eye, b.eye),
            target: point(a.target, b.target),
            fov_y: Some(a.fov_y + (b.fov_y - a.fov_y) * u),
            ortho_height: None,
        }
    }
}
