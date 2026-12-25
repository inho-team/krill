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
    /// start와 end 사이에서 시각 t에 해당하는 보간 진행률을 계산한다.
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
    /// 시각 time과 위치 position, 보간 방식 ease로 이동 키를 만든다.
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
    /// 부품 목록 parts의 부모 관계와 키프레임을 준비한다.
    pub fn new(parts: &[Part]) -> Result<Self, String> {
        let mut tracks = Vec::new();
        for (i, p) in parts.iter().enumerate() {
            if let Some(id) = &p.id {
                if id.trim().is_empty() || parts[..i].iter().any(|q| q.id.as_ref() == Some(id)) {
                    return Err(format!("parts[{i}] id가 비어 있거나 중복됩니다"));
                }
            }
            let parent = p
                .parent
                .as_ref()
                .map(|id| {
                    parts
                        .iter()
                        .position(|q| q.id.as_ref() == Some(id))
                        .ok_or_else(|| format!("parts[{i}] parent를 찾을 수 없습니다"))
                })
                .transpose()?;
            let keys = &p.animation;
            // 첫 문장이 0초에 시작하면 0과 n01.start처럼 다르게 적은 시각이 같아진다.
            if let Some(k) = keys.windows(2).position(|w| w[0].time >= w[1].time) {
                return Err(format!(
                    "parts[{i}] animation[{}]의 시각이 앞의 키와 같거나 빠릅니다. 키마다 앞보다 늦은 시각을 지정하세요",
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
                    "parts[{i}] animation은 move_by와 함께 쓰지 않고 0~1의 시각으로 최대 256개를 지정하세요. 배율은 0.001~1000입니다"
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
                return Err("부품의 parent 관계가 순환합니다".into());
            }
        }
        Ok(Self { tracks, order })
    }
    /// 시각 t에서 모든 부품의 변환 행렬을 계산한다.
    pub fn pose(&self, t: f32) -> Result<Vec<Mat4>, String> {
        let mut world = vec![Mat4::IDENTITY; self.tracks.len()];
        for &i in &self.order {
            let tr = &self.tracks[i];
            let local = tr.local(t);
            let m = tr.parent.map_or(local, |j| world[j] * local);
            if !m.is_finite() || !m.inverse().is_finite() {
                return Err(format!("parts[{i}] 변환 범위를 벗어났습니다"));
            }
            world[i] = m;
        }
        Ok(world)
    }
    /// 부품의 자세가 바뀌는 키프레임 시각을 모은다.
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
