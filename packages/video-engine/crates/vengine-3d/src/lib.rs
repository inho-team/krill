//! `model3d` scenes: places GLB parts, moves the camera and parts, and draws with the GPU.
mod batches;
mod cinema;
mod config;
mod direction;
mod glb;
mod gpu;
mod mesh;
mod motion;
mod rig;
#[cfg(test)]
mod tests;
mod texture;
use config::Config;
use std::sync::Mutex;
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, ValidationError};

fn error(msg: impl std::fmt::Display) -> Error {
    Error::Scene(format!("model3d: {msg}"))
}

pub struct ModelScene {
    scene: Scene,
    renderer: Option<gpu::Renderer>,
    /// Reason for the first frame that could not be drawn
    failure: Mutex<Option<String>>,
}
impl ModelScene {
    /// Creates a 3D renderer from scene.
    pub fn from_scene(scene: &Scene) -> Result<Self, Error> {
        Config::parse(&scene.body).map_err(error)?;
        Ok(Self {
            scene: scene.clone(),
            renderer: None,
            failure: Mutex::new(None),
        })
    }
}
impl SceneRenderer for ModelScene {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<(), Error> {
        let config = Config::parse_with(&self.scene.body, Some((ctx.timeline, &self.scene)))
            .map_err(error)?;
        let mesh = mesh::build(&config, ctx.episode_dir).map_err(error)?;
        self.renderer =
            Some(gpu::Renderer::at(ctx.size, &config, &mesh, ctx.episode_dir).map_err(error)?);
        Ok(())
    }
    /// Draws the scene onto pm for the playback time and output size in ctx. Failures are reported through `failure`.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        let p = vengine_core::effects::prog(ctx.t, ctx.span.0, ctx.span.1);
        let result = match &self.renderer {
            Some(renderer) => renderer.draw(pm, p),
            None => Err("the scene is not prepared".into()),
        };
        if let Err(e) = result {
            let mut first = self.failure.lock().unwrap_or_else(|e| e.into_inner());
            first.get_or_insert(format!("model3d: could not draw frame {}. {e}", ctx.frame));
        }
    }
    fn failure(&self) -> Option<String> {
        self.failure
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
}

/// Scene kind definition. The registry and `vengine schema` read it.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "model3d",
    desc: "Places 3D models (GLB) and moves the camera and parts",
    fields: &[
        vengine_core::kind::field(
            "parts",
            "[{file, rights, node?, stages?, opacity?, id?, parent?, rig?, explode_by?, animation?, at?, rotation?, move_by?, color?, metallic?, roughness?}]",
            true,
            "1 to 128 parts. file is a .glb (relative to base_dir) and rights is the basis for use. node is the name of the GLB node to use (with everything below it; the whole file when omitted). stages is [{time, node}] and switches the visible node at each time (null hides the part; at most 64; not used with node or rig). opacity is 0.05 to 1; below 1 the part is see-through and casts no shadow. Lengths are in mm and Z points up. animation uses the keys time (progress 0–1 or n01@word), position, rotation, scale and ease (linear, smooth, step)",
        ),
        vengine_core::kind::field(
            "assembly",
            "[{time, amount, ease?}]",
            false,
            "Controls each part's explode_by offset from 0 (assembled) to 1 (exploded)",
        ),
        vengine_core::kind::field(
            "camera_path",
            "{follow?, keys:[{time, eye, target, fov_y, ease?}]}",
            false,
            "Sets the camera path. follow is the id of the reference part. time is progress or a time such as n01@word",
        ),
        vengine_core::kind::field(
            "camera",
            "{azimuth?, elevation?, zoom?} | {eye, target, fov_y | ortho_height}",
            false,
            "Rotation is [start, end]. A fixed view uses the position and target [x,y,z] with either the vertical field of view (degrees) or the orthographic screen height (mm)",
        ),
        vengine_core::kind::field(
            "style",
            "shaded | blueprint",
            false,
            "Default shading, or blue line art that emphasizes brightness edges",
        ),
        vengine_core::kind::field(
            "cinema",
            "{hdri?, exposure?, shadow_radius?, aperture_mm?, focus_mm?, shutter?, samples?}",
            false,
            "Applies physically based materials, environment lighting, and lens and motion blur",
        ),
        vengine_core::kind::field("light", "[x, y, z]", false, "Light direction"),
        vengine_core::kind::field("background", "#RRGGBB", false, "Background color"),
    ],
    example: r#"{"kind":"model3d","lines":["n01"],"parts":[{"file":"model.glb","rights":"직접 제작"}]}"#,
    build: kind_build,
    validate: kind_validate,
};

fn kind_build(
    s: &Scene,
    _: &vengine_core::kind::SceneBuilder,
) -> Result<Box<dyn SceneRenderer>, Error> {
    Ok(Box::new(ModelScene::from_scene(s)?))
}

/// Checks the format of the scene body and returns the invalid fields and reasons.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    match Config::parse(body) {
        Ok(_) => vec![],
        Err(msg) => vec![ValidationError::InvalidBody {
            scene: 0,
            kind: "model3d".into(),
            msg,
        }],
    }
}
