use crate::{
    config::{Camera, Part},
    motion::{Ease, Key},
};
use glam::{Mat4, Vec3};
use serde::Deserialize;
use serde_json::Value;
use vengine_core::{Scene, TimeRef, Timeline};

/// value의 내레이션 시각을 장면 진행률로 바꾼다. context에 시간표와 장면이 없으면 문법만 검사한다.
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
            let time = k.get_mut("time").ok_or("키프레임에 time이 필요합니다")?;
            if let Some(s) = time.as_str() {
                let r = s.parse::<TimeRef>().map_err(|e| e.to_string())?;
                let id = r
                    .line
                    .as_ref()
                    .ok_or("문자열 time에는 문장 또는 단어 시각이 필요합니다")?;
                if let Some((tl, scene)) = context {
                    if !scene.lines.contains(id) || !tl.lines.iter().any(|l| &l.id == id) {
                        return Err(format!("{s}은 이 장면의 문장이 아닙니다"));
                    }
                    let (a, b) = tl.scene_span(scene);
                    let t = (tl.resolve(&r) - a) / (b - a);
                    if !(0.0..=1.).contains(&t) {
                        return Err(format!("{s}이 장면 시간 범위를 벗어났습니다"));
                    }
                    *time = Value::from(t);
                }
            } else if !time.as_f64().is_some_and(|n| (0.0..=1.).contains(&n)) {
                return Err("숫자 time은 0~1이어야 합니다".into());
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

/// keys의 조립 비율을 parts의 분해 거리와 결합해 부품별 애니메이션을 만든다.
pub fn expand(parts: &mut [Part], keys: &[Assembly]) -> Result<(), String> {
    let has_parts = parts.iter().any(|p| p.explode_by.is_some());
    if keys.is_empty() && !has_parts {
        return Ok(());
    }
    if !has_parts
        || !(2..=256).contains(&keys.len())
        || keys.iter().any(|k| !(0.0..=1.).contains(&k.amount))
    {
        return Err("assembly에는 0~1의 amount 키 2~256개와 explode_by 부품이 필요합니다".into());
    }
    for p in parts {
        let Some(offset) = p.explode_by else { continue };
        if !p.animation.is_empty() || p.move_by != [0.; 3] || offset.iter().any(|x| x.abs() > 1e6) {
            return Err(
                "explode_by는 ±1000000mm 이내에서 animation, move_by 없이 지정하세요".into(),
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
    /// parts에서 추적 대상을 찾고 시점이 뒤집히는 수직축 통과 경로를 거부한다.
    pub fn check(&mut self, parts: &[Part]) -> Result<(), String> {
        if !(2..=256).contains(&self.keys.len())
            || self.keys.iter().any(|k| {
                !(0.0..=1.).contains(&k.time)
                    || !(1.0..=160.).contains(&k.fov_y)
                    || k.eye.iter().chain(&k.target).any(|v| v.abs() > 1e6)
            })
            || self.keys.windows(2).any(|w| w[0].time >= w[1].time)
        {
            return Err("camera_path에는 시간순으로 2~256개의 키와 유효한 eye, target, fov_y(1~160)가 필요합니다".into());
        }
        if let Some(id) = &self.follow {
            self.index = Some(
                parts
                    .iter()
                    .position(|p| p.id.as_ref() == Some(id))
                    .ok_or_else(|| format!("camera_path.follow 부품 {id}를 찾을 수 없습니다"))?,
            );
        }
        for pair in self.keys.windows(2) {
            let dir = |k: &View| (Vec3::from(k.eye) - Vec3::from(k.target)).truncate();
            let a = dir(&pair[0]);
            let d = dir(&pair[1]) - a;
            let u = (-a.dot(d) / d.length_squared().max(f32::EPSILON)).clamp(0., 1.);
            if (a + u * d).length() < 0.001 {
                return Err("camera_path가 목표점의 수직축과 겹칩니다".into());
            }
        }
        Ok(())
    }
    /// 진행률 t에서 부품 변환 행렬 pose를 기준으로 카메라 위치와 시야각을 보간한다.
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
