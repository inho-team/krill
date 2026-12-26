use serde::Deserialize;
use serde_json::Value;

/// Shows the GLB node from time on. null hides the part.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Stage {
    pub time: f32,
    // Required so that a missing value and null can be told apart.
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
    /// Name of the GLB node to use, including the nodes below it
    pub node: Option<String>,
    /// Nodes to switch between over time. Not used together with `node`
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

/// Converts the color code in s to RGB components.
pub fn rgb(s: &str) -> Result<[f32; 3], String> {
    let v = s
        .strip_prefix('#')
        .filter(|v| v.len() == 6 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or("color must be in #RRGGBB format")?;
    let n = u32::from_str_radix(v, 16).map_err(|e| e.to_string())?;
    Ok([16, 8, 0].map(|bits| ((n >> bits) & 255u32) as f32 / 255.))
}
/// Finds fields that exist in the original engine but not here and says what to do instead.
fn unsupported(body: &Value) -> Result<(), String> {
    for key in ["physics", "cycles"] {
        if body.get(key).is_some() {
            return Err(format!("{key} is not supported"));
        }
    }
    for (i, part) in body["parts"].as_array().into_iter().flatten().enumerate() {
        for key in ["solid", "operations", "fillet", "earthwork", "body"] {
            if part.get(key).is_some() {
                return Err(format!(
                    "parts[{i}].{key} is not supported. Make a GLB with Sculta and set it in file"
                ));
            }
        }
    }
    Ok(())
}
impl Part {
    /// Node names to read meshes from. A node used by several stages appears once.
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
            return Err("stages cannot be used with node or rig".into());
        }
        if self.stages.len() > 64 {
            return Err("stages can have at most 64 entries".into());
        }
        if self.stages.iter().any(|s| !(0.0..=1.).contains(&s.time)) {
            return Err("time in stages must be between 0 and 1".into());
        }
        if let Some(i) = self.stages.windows(2).position(|w| w[0].time >= w[1].time) {
            return Err(format!(
                "stages[{}] is at the same time as the previous stage or earlier. Give each stage a later time than the one before",
                i + 1
            ));
        }
        let blank = |n: &Option<String>| n.as_deref().is_some_and(|n| n.trim().is_empty());
        if self.stages.iter().any(|s| blank(&s.node)) || self.nodes().is_empty() {
            return Err("give at least one GLB node name in node of stages".into());
        }
        Ok(())
    }
    fn check(&self) -> Result<(), String> {
        if !self.file.to_lowercase().ends_with(".glb") {
            return Err("file must be a .glb file".into());
        }
        if self.rights.as_deref().unwrap_or("").trim().is_empty() {
            return Err("a GLB file needs rights".into());
        }
        if self.node.as_deref().is_some_and(|n| n.trim().is_empty()) {
            return Err("node must be the name of a GLB node".into());
        }
        self.check_stages()?;
        if self.opacity.is_some_and(|x| !(0.05..=1.).contains(&x)) {
            return Err("opacity must be between 0.05 and 1".into());
        }
        if self
            .at
            .iter()
            .chain(&self.rotation)
            .chain(&self.move_by)
            .any(|x| x.abs() > 1e6)
        {
            return Err("position or rotation is out of range".into());
        }
        if [self.metallic, self.roughness]
            .into_iter()
            .flatten()
            .any(|x| !(0.0..=1.).contains(&x))
        {
            return Err("metallic and roughness must be between 0 and 1".into());
        }
        if let Some(c) = &self.color {
            rgb(c)?;
        }
        Ok(())
    }
}
impl Config {
    /// Reads the scene body as 3D settings and validates it.
    pub fn parse(body: &Value) -> Result<Self, String> {
        Self::parse_with(body, None)
    }
    /// Resolves the time references in the scene body with the context ctx.
    pub fn parse_with(
        body: &Value,
        ctx: Option<(&vengine_core::Timeline, &vengine_core::Scene)>,
    ) -> Result<Self, String> {
        let mut value = body.clone();
        unsupported(&value)?;
        crate::direction::cues(&mut value, ctx)?;
        if value.get("camera_path").is_some() && value.get("camera").is_some() {
            return Err("set only one of camera and camera_path".into());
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
            return Err("parts needs 1 to 128 parts".into());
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
                    return Err("check the range of the camera's zoom, elevation or azimuth".into());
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
                    return Err(
                        "eye and target must be different positions within ±1000000mm".into(),
                    );
                }
                match (fov_y,ortho_height) {
                    (Some(f),None) if (1.0..=160.).contains(&f)=>(),
                    (None,Some(h)) if (0.001..=2e6).contains(&h)=>(),
                    _=>return Err("a fixed camera needs either fov_y (1–160 degrees) or ortho_height (0.001–2000000mm)".into())
                }
            }
        }
        if cfg.light.iter().any(|x| x.abs() > 1e6) || glam::Vec3::from(cfg.light).length() < 0.001 {
            return Err("light needs a valid direction".into());
        }
        rgb(&cfg.background)?;
        Ok(cfg)
    }
}
