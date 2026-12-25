use serde::Deserialize;
use serde_json::Value;

/// 시각 time부터 GLB의 노드 node를 보인다. null이면 숨긴다.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Stage {
    pub time: f32,
    // 빠뜨린 것과 null을 구분하려고 필수로 둔다.
    #[serde(deserialize_with = "Option::deserialize")]
    pub node: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Part {
    pub id: Option<String>,
    pub parent: Option<String>,
    pub explode_by: Option<[f32; 3]>,
    #[serde(default)]
    pub animation: Vec<crate::motion::Key>,
    pub file: String,
    /// GLB에서 쓸 노드 이름. 그 아래 노드까지 쓴다
    pub node: Option<String>,
    /// 시각에 따라 바꿔 보일 노드. `node`와 함께 쓰지 않는다
    #[serde(default)]
    pub stages: Vec<Stage>,
    pub opacity: Option<f32>,
    pub rig: Option<crate::rig::Settings>,
    pub rights: Option<String>,
    #[serde(default)]
    pub at: [f32; 3],
    #[serde(default)]
    pub rotation: [f32; 3],
    #[serde(default)]
    pub move_by: [f32; 3],
    pub color: Option<String>,
    pub metallic: Option<f32>,
    pub roughness: Option<f32>,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(untagged, deny_unknown_fields)]
pub enum Camera {
    Orbit(Orbit),
    Fixed {
        eye: [f32; 3],
        target: [f32; 3],
        fov_y: Option<f32>,
        ortho_height: Option<f32>,
    },
}
impl Default for Camera {
    fn default() -> Self {
        Self::Orbit(Orbit::default())
    }
}
#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Style {
    #[default]
    Shaded,
    Blueprint,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(default, deny_unknown_fields)]
pub struct Orbit {
    pub azimuth: [f32; 2],
    pub elevation: [f32; 2],
    pub zoom: [f32; 2],
}
impl Default for Orbit {
    fn default() -> Self {
        Self {
            azimuth: [-60., -25.],
            elevation: [26., 32.],
            zoom: [1., 1.],
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub cinema: Option<crate::cinema::Cinema>,
    pub parts: Vec<Part>,
    pub camera_path: Option<crate::direction::CameraPath>,
    #[serde(default)]
    assembly: Vec<crate::direction::Assembly>,
    #[serde(default)]
    pub camera: Camera,
    #[serde(default)]
    pub style: Style,
    #[serde(default = "bg")]
    pub background: String,
    #[serde(default = "sun")]
    pub light: [f32; 3],
}
fn bg() -> String {
    "#162135".into()
}
fn sun() -> [f32; 3] {
    [-3., -5., 7.]
}

/// 문자열 s의 색상 코드를 RGB 성분으로 변환한다.
pub fn rgb(s: &str) -> Result<[f32; 3], String> {
    let v = s
        .strip_prefix('#')
        .filter(|v| v.len() == 6 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("색상은 #RRGGBB 형식이어야 합니다")?;
    let n = u32::from_str_radix(v, 16).map_err(|e| e.to_string())?;
    Ok([16, 8, 0].map(|bits| ((n >> bits) & 255u32) as f32 / 255.))
}
/// 원본 엔진에 있고 여기에는 없는 필드를 찾아 대신 할 일을 알린다.
fn unsupported(body: &Value) -> Result<(), String> {
    for key in ["physics", "cycles"] {
        if body.get(key).is_some() {
            return Err(format!("{key}는 지원하지 않습니다"));
        }
    }
    for (i, part) in body["parts"].as_array().into_iter().flatten().enumerate() {
        for key in ["solid", "operations", "fillet", "earthwork", "body"] {
            if part.get(key).is_some() {
                return Err(format!(
                    "parts[{i}].{key}는 지원하지 않습니다. Sculta로 GLB를 만들어 file에 지정하세요"
                ));
            }
        }
    }
    Ok(())
}
impl Part {
    /// 메시를 읽을 노드 이름. 여러 단계가 같은 노드를 쓰면 한 번만 나온다.
    pub fn nodes(&self) -> Vec<Option<&str>> {
        if self.stages.is_empty() {
            return vec![self.node.as_deref()];
        }
        let mut names = Vec::new();
        for s in &self.stages {
            if s.node.is_some() && !names.contains(&s.node.as_deref()) {
                names.push(s.node.as_deref());
            }
        }
        names
    }
    fn check_stages(&self) -> Result<(), String> {
        if self.stages.is_empty() {
            return Ok(());
        }
        if self.node.is_some() || self.rig.is_some() {
            return Err("stages는 node, rig와 함께 쓰지 않습니다".into());
        }
        if self.stages.len() > 64 {
            return Err("stages는 최대 64개입니다".into());
        }
        if self.stages.iter().any(|s| !(0.0..=1.).contains(&s.time)) {
            return Err("stages의 time은 0~1이어야 합니다".into());
        }
        if let Some(i) = self.stages.windows(2).position(|w| w[0].time >= w[1].time) {
            return Err(format!(
                "stages[{}]의 시각이 앞의 단계와 같거나 빠릅니다. 단계마다 앞보다 늦은 시각을 지정하세요",
                i + 1
            ));
        }
        let blank = |n: &Option<String>| n.as_deref().is_some_and(|n| n.trim().is_empty());
        if self.stages.iter().any(|s| blank(&s.node)) || self.nodes().is_empty() {
            return Err("stages의 node에는 GLB의 노드 이름을 하나 이상 지정하세요".into());
        }
        Ok(())
    }
    fn check(&self) -> Result<(), String> {
        if !self.file.to_lowercase().ends_with(".glb") {
            return Err("file에는 .glb 파일을 지정하세요".into());
        }
        if self.rights.as_deref().unwrap_or("").trim().is_empty() {
            return Err("GLB 파일에는 rights가 필요합니다".into());
        }
        if self.node.as_deref().is_some_and(|n| n.trim().is_empty()) {
            return Err("node에는 GLB의 노드 이름을 지정하세요".into());
        }
        self.check_stages()?;
        if self.opacity.is_some_and(|x| !(0.05..=1.).contains(&x)) {
            return Err("opacity는 0.05~1입니다".into());
        }
        if self
            .at
            .iter()
            .chain(&self.rotation)
            .chain(&self.move_by)
            .any(|x| x.abs() > 1e6)
        {
            return Err("위치나 회전이 범위를 벗어났습니다".into());
        }
        if [self.metallic, self.roughness]
            .into_iter()
            .flatten()
            .any(|x| !(0.0..=1.).contains(&x))
        {
            return Err("metallic과 roughness는 0~1입니다".into());
        }
        if let Some(c) = &self.color {
            rgb(c)?;
        }
        Ok(())
    }
}
impl Config {
    /// 장면 본문 body를 3D 설정으로 읽고 유효성을 검사한다.
    pub fn parse(body: &Value) -> Result<Self, String> {
        Self::parse_with(body, None)
    }
    /// 장면 본문 body의 시간 참조를 문맥 ctx를 사용해 해석한다.
    pub fn parse_with(
        body: &Value,
        ctx: Option<(&vengine_core::Timeline, &vengine_core::Scene)>,
    ) -> Result<Self, String> {
        let mut value = body.clone();
        unsupported(&value)?;
        crate::direction::cues(&mut value, ctx)?;
        if value.get("camera_path").is_some() && value.get("camera").is_some() {
            return Err("camera와 camera_path 중 하나만 지정하세요".into());
        }
        if let Some(map) = value.as_object_mut() {
            for key in ["transition", "overlays"] {
                map.remove(key);
            }
        }
        let mut cfg: Self = serde_json::from_value(value).map_err(|e| e.to_string())?;
        if let Some(c) = &cfg.cinema {
            c.check(matches!(
                cfg.camera,
                Camera::Fixed {
                    ortho_height: Some(_),
                    ..
                }
            ))?;
        }
        if let Some(path) = &mut cfg.camera_path {
            path.check(&cfg.parts)?;
        }
        if !(1..=128).contains(&cfg.parts.len()) {
            return Err("parts에는 부품 1~128개가 필요합니다".into());
        }
        crate::direction::expand(&mut cfg.parts, &cfg.assembly)?;
        for (i, p) in cfg.parts.iter().enumerate() {
            p.check().map_err(|e| format!("parts[{i}] {e}"))?;
        }
        crate::motion::Motion::new(&cfg.parts)?;
        match cfg.camera {
            Camera::Orbit(c) => {
                if c.zoom.iter().any(|z| !(0.05..=20.).contains(z))
                    || c.elevation.iter().any(|e| e.abs() > 89.9)
                    || c.azimuth.iter().any(|e| e.abs() > 36000.)
                {
                    return Err("camera의 zoom, elevation 또는 azimuth 범위를 확인하세요".into());
                }
            }
            Camera::Fixed {
                eye,
                target,
                fov_y,
                ortho_height,
            } => {
                if eye.iter().chain(&target).any(|v| v.abs() > 1e6)
                    || glam::Vec3::from(eye).distance(target.into()) < 0.001
                {
                    return Err("eye와 target은 ±1000000mm 범위의 서로 다른 위치여야 합니다".into());
                }
                match (fov_y,ortho_height) {
                    (Some(f),None) if (1.0..=160.).contains(&f)=>(),
                    (None,Some(h)) if (0.001..=2e6).contains(&h)=>(),
                    _=>return Err("고정 카메라는 fov_y(1~160도) 또는 ortho_height(0.001~2000000mm) 중 하나가 필요합니다".into())
                }
            }
        }
        if cfg.light.iter().any(|x| x.abs() > 1e6) || glam::Vec3::from(cfg.light).length() < 0.001 {
            return Err("light에는 유효한 방향이 필요합니다".into());
        }
        rgb(&cfg.background)?;
        Ok(cfg)
    }
}
