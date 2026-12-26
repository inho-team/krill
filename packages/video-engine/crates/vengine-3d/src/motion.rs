use crate::config::Part;
use glam::{EulerRot, Mat4, Quat, Vec3};
use serde::Deserialize;

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Ease {
    #[default]
    Linear,
    Smooth,
    Step,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Key {
    pub time: f32,
    #[serde(default)]
    position: [f32; 3],
    #[serde(default)]
    rotation: [f32; 3],
    #[serde(default = "unit")]
    scale: [f32; 3],
    #[serde(default)]
    ease: Ease,
}
impl Ease {
    /// Computes the interpolation progress at time t between start and end.
    pub fn progress(self, start: f32, end: f32, t: f32) -> f32 {
        if start >= end {
            return 0.;
        }
        let x = (t - start) / (end - start);
        match self {
            Self::Linear => x,
            Self::Smooth => x * x * (3. - 2. * x),
            Self::Step => 0.,
        }
    }
}
impl Key {
    /// Makes a movement key from time, position and the interpolation ease.
    pub fn translation(time: f32, position: [f32; 3], ease: Ease) -> Self {
        Self {
            time,
            position,
            rotation: [0.; 3],
            scale: unit(),
            ease,
        }
    }
}
fn unit() -> [f32; 3] {
    [1.; 3]
}
fn rotation(r: [f32; 3]) -> Quat {
    let [x, y, z] = r.map(f32::to_radians);
    Quat::from_euler(EulerRot::ZYX, z, y, x)
}

struct Track {
    parent: Option<usize>,
    at: Vec3,
    rotation: Quat,
    movement: Vec3,
    keys: Vec<Key>,
}
impl Track {
    fn local(&self, t: f32) -> Mat4 {
        let mut pos = self.at + self.movement * t;
        let mut rot = self.rotation;
        let mut scale = Vec3::ONE;
        if !self.keys.is_empty() {
            let i = self.keys.partition_point(|k| k.time <= t);
            let a = self.keys[i.saturating_sub(1)];
            let b = self.keys[i.min(self.keys.len() - 1)];
            let u = b.ease.progress(a.time, b.time, t);
            pos += Vec3::from(a.position).lerp(b.position.into(), u);
            rot *= rotation(a.rotation).slerp(rotation(b.rotation), u);
            scale = Vec3::from(a.scale).lerp(b.scale.into(), u);
        }
        Mat4::from_scale_rotation_translation(scale, rot, pos)
    }
}

pub struct Motion {
    tracks: Vec<Track>,
    order: Vec<usize>,
}
impl Motion {
    /// Prepares the parent relations and keyframes of parts.
    pub fn new(parts: &[Part]) -> Result<Self, String> {
        let mut tracks = Vec::new();
        for (i, p) in parts.iter().enumerate() {
            if let Some(id) = &p.id {
                if id.trim().is_empty() || parts[..i].iter().any(|q| q.id.as_ref() == Some(id)) {
                    return Err(format!("parts[{i}] id is empty or duplicated"));
                }
            }
            let parent = p
                .parent
                .as_ref()
                .map(|id| {
                    parts
                        .iter()
                        .position(|q| q.id.as_ref() == Some(id))
                        .ok_or_else(|| format!("parts[{i}] parent not found"))
                })
                .transpose()?;
            let keys = &p.animation;
            // When the first sentence starts at 0 seconds, times written differently, such as 0 and n01.start, become the same.
            if let Some(k) = keys.windows(2).position(|w| w[0].time >= w[1].time) {
                return Err(format!(
                    "parts[{i}] animation[{}] is at the same time as the previous key or earlier. Give each key a later time than the one before",
                    k + 1
                ));
            }
            if keys.len() > 256
                || (!keys.is_empty() && p.move_by != [0.; 3])
                || keys.iter().any(|k| {
                    !(0.0..=1.).contains(&k.time)
                        || k.position.iter().chain(&k.rotation).any(|x| x.abs() > 1e6)
                        || k.scale.iter().any(|x| !(0.001..=1000.).contains(x))
                })
            {
                return Err(format!(
                    "parts[{i}] animation cannot be used with move_by and takes at most 256 keys with times between 0 and 1. Scale must be 0.001 to 1000"
                ));
            }
            tracks.push(Track {
                parent,
                at: p.at.into(),
                rotation: rotation(p.rotation),
                movement: p.move_by.into(),
                keys: keys.clone(),
            });
        }
        let mut order = Vec::new();
        let mut done = vec![false; parts.len()];
        while order.len() < parts.len() {
            let before = order.len();
            for (i, tr) in tracks.iter().enumerate() {
                if !done[i] && tr.parent.is_none_or(|j| done[j]) {
                    order.push(i);
                    done[i] = true;
                }
            }
            if before == order.len() {
                return Err("the parent relations of the parts form a cycle".into());
            }
        }
        Ok(Self { tracks, order })
    }
    /// Computes the transform matrices of all parts at time t.
    pub fn pose(&self, t: f32) -> Result<Vec<Mat4>, String> {
        let mut world = vec![Mat4::IDENTITY; self.tracks.len()];
        for &i in &self.order {
            let tr = &self.tracks[i];
            let local = tr.local(t);
            let m = tr.parent.map_or(local, |j| world[j] * local);
            if !m.is_finite() || !m.inverse().is_finite() {
                return Err(format!("parts[{i}] transform is out of range"));
            }
            world[i] = m;
        }
        Ok(world)
    }
    /// Collects the keyframe times where part poses change.
    pub fn times(&self) -> Vec<f32> {
        let mut times = vec![0., 1.];
        for tr in &self.tracks {
            times.extend(tr.keys.iter().map(|k| k.time));
        }
        times.sort_by(f32::total_cmp);
        times.dedup();
        times
    }
}
