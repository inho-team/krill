use std::sync::Arc;

use serde::Serialize;

use crate::validate::BodyCheck;
use crate::{Error, Scene, SceneRenderer, ValidationError};

/// One body field of a scene kind (one row in the `vengine schema` table).
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Field {
    pub name: &'static str,
    #[serde(rename = "type")]
    pub ty: &'static str,
    pub required: bool,
    pub desc: &'static str,
}

/// Function that builds child scenes (panels uses it for each cell). Wraps the registry's `build`.
pub type SceneBuilder = Arc<dyn Fn(&Scene) -> Result<Box<dyn SceneRenderer>, Error> + Send + Sync>;

/// Builds a renderer from a scene and the child scene builder.
pub type BuildScene = fn(&Scene, &SceneBuilder) -> Result<Box<dyn SceneRenderer>, Error>;

/// Definition of one scene kind.
pub struct KindDef {
    pub name: &'static str,
    pub desc: &'static str,
    /// Body fields other than the shared scene fields (kind, lines, signature, screen, overlays, transition)
    pub fields: &'static [Field],
    /// The smallest scene that the registry can build and that passes the body check
    pub example: &'static str,
    /// Builds a renderer from a scene. The second argument is the builder for child scenes (only panels uses it).
    pub build: BuildScene,
    /// Body check. The second argument is the hook for checking child bodies (only panels uses it).
    pub validate: fn(&serde_json::Value, BodyCheck<'_>) -> Vec<ValidationError>,
}

/// Creates a schema field from name, type ty, whether it is required, and description desc.
pub const fn field(
    name: &'static str,
    ty: &'static str,
    required: bool,
    desc: &'static str,
) -> Field {
    Field {
        name,
        ty,
        required,
        desc,
    }
}
