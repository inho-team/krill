pub mod audit;
pub mod camera;
pub mod countries;
pub mod data;
pub mod globe;
pub mod imagery;
pub mod labels;
pub mod marks;
pub mod movement;
pub mod plates;
pub mod route_motion;
pub mod shade;

mod body;
mod draw;
mod extras;
mod layers;
mod overview;
mod prepared;
#[cfg(test)]
mod tall_tests;

use std::path::PathBuf;

use vengine_core::{Error, Scene, SceneRenderer};

pub use body::validate_body;
pub(crate) use body::{Body, Projection, camera_keys};
pub use overview::catalog_episode;
pub use prepared::{MapScene, partial_polyline};

type Result<T> = std::result::Result<T, Error>;

/// Uses the given shared cache folder first, and otherwise looks for the map sources in the user's home.
pub fn cache_dir() -> Result<PathBuf> {
    if let Some(directory) = std::env::var_os("VENGINE_CACHE_DIR").filter(|path| !path.is_empty()) {
        return Ok(PathBuf::from(directory));
    }
    match std::env::var("HOME") {
        Ok(h) if !h.is_empty() => Ok(PathBuf::from(h).join(".cache/video-engine")),
        _ => Err(Error::Scene(
            "HOME is not set, so ~/.cache/video-engine cannot be found".into(),
        )),
    }
}

pub const COUNTRIES_FILE: &str = "countries.geojson";
pub const SHADE_FILE: &str = "sr/SR_HR.tif";

/// Default strength of the globe's terrain shading
pub const RELIEF_STRENGTH_DEFAULT: f32 = 0.55;

/// Scene kind definition. The registry and `vengine schema` read it.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "map",
    desc: "Camera movement over a map (needs `vengine data fetch`)",
    fields: &[
        vengine_core::kind::field(
            "camera",
            "[{at, lon, lat, zoom, ease?}]",
            true,
            "Camera keys. One or more, in time order",
        ),
        vengine_core::kind::field(
            "overview",
            "boolean",
            false,
            "Adds a wide opening view and a zoom-in to a close flat map with a single key (default true)",
        ),
        vengine_core::kind::field(
            "territory_period",
            "string",
            false,
            "Period of a historical territory. Needs data.countries for the period and a credit that includes the period",
        ),
        vengine_core::kind::field(
            "highlight",
            "[{iso, at, until?, color? | value?}]",
            false,
            "Fills countries (ADM0_A3 codes)",
        ),
        vengine_core::kind::field(
            "pins",
            "[{lon, lat, at, label?, style?}]",
            false,
            "Pins (style pin|pulse)",
        ),
        vengine_core::kind::field(
            "labels",
            "[{text, at, iso | lon+lat, until?}]",
            false,
            "With iso, shows the territory until the scene ends. until hides only the text. Use territory: false when it only points out a location",
        ),
        vengine_core::kind::field(
            "routes",
            "[{points, from, to, ...}]",
            false,
            "Route line. With travel.at=from and the spoken movement in travel.cue, the subject's icon and arrow move together to to. travel.icon can set the subject.",
        ),
        vengine_core::kind::field(
            "markers",
            "[{lon, lat, at, image, rights, ...}]",
            false,
            "Image badges",
        ),
        vengine_core::kind::field(
            "callouts",
            "[{lon, lat, at, title, sub?, image?, rights?, side?, offset_y?, until?}]",
            false,
            "Cards with leader lines. rights is required when a photo is used",
        ),
        vengine_core::kind::field(
            "color_scale",
            "{title, stops:[{value,color,label?}]}",
            false,
            "Converts highlight[].value to colors and shows a legend",
        ),
        vengine_core::kind::field(
            "latitude_scale",
            "{equator_label?}",
            false,
            "Fills the land of a flat map with colors by latitude and shows the equator (needs color_scale)",
        ),
        vengine_core::kind::field(
            "circles",
            "[{lon, lat, radius_km, at, until?, dur?, style?, width?, color?}]",
            false,
            "Radius at the real distance",
        ),
        vengine_core::kind::field(
            "inset",
            "{lon,lat,at,until?,dur?,factor?,size?,center?,image? | clip?,rights?}",
            false,
            "Round zoom window. rights is required when a photo or video is used",
        ),
        vengine_core::kind::field("links", "array", false, "Links"),
        vengine_core::kind::field("credit", "string", false, "Small credit text"),
        vengine_core::kind::field("grain", "float", false, "Film grain"),
        vengine_core::kind::field("shade", "float", false, "Shading strength of flat maps"),
        vengine_core::kind::field("shake", "boolean", false, "Camera shake (default true)"),
        vengine_core::kind::field(
            "data",
            "{countries?, shade?}",
            false,
            "Paths of the map sources (default ~/.cache/video-engine)",
        ),
        vengine_core::kind::field(
            "projection",
            "\"mercator\"|\"globe\"",
            false,
            "Projection (default mercator)",
        ),
        vengine_core::kind::field(
            "globe_center",
            "[x, y]",
            false,
            "Center of the globe disc (screen ratios)",
        ),
        vengine_core::kind::field("relief", "boolean", false, "Terrain shading of the globe"),
        vengine_core::kind::field(
            "relief_strength",
            "0–1",
            false,
            "Strength of the globe's terrain shading (default 0.55)",
        ),
        vengine_core::kind::field(
            "imagery",
            "{source, from_zoom?, full_zoom?}",
            false,
            "Flat map tiles (credit required). Prepare s2cloudless-2016|usgs with data imagery; vworld-satellite|vworld-base are downloaded into memory only when rendering.",
        ),
    ],
    example: r#"{"kind":"map","lines":["n01"],"camera":[{"at":0,"lon":127,"lat":37,"zoom":4}]}"#,
    build: kind_build,
    validate: kind_validate,
};

/// Creates the renderer for the scene definition s.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(MapScene::from_scene(s)?))
}

/// Checks the format of the scene body and returns the invalid fields and reasons.
fn kind_validate(
    body: &serde_json::Value,
    _: vengine_core::BodyCheck<'_>,
) -> Vec<vengine_core::ValidationError> {
    validate_body("map", body)
}
