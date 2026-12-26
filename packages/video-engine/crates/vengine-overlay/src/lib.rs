mod caption;
mod geo;
mod layer;
mod page;
mod prep;
mod receipt;
pub mod schema;
mod search;
mod spec;
mod wrap;

pub use caption::Caption;
pub use layer::OverlayLayer;
pub use page::PageNumber;
pub use spec::{TYPES, format_count, validate};
pub use wrap::{EpisodeLayer, Overlaid};

/// Minimum size of text drawn on the screen (px at 1080p)
pub const MIN_PX: f32 = 28.0;

/// Checks the camera-following settings in overlays.
pub fn validate_follow_camera(overlays: Option<&serde_json::Value>) -> Option<String> {
    overlays
        .and_then(serde_json::Value::as_array)
        .filter(|items| items.iter().any(|item| item["follow_camera"] == true))
        .map(|_| "follow_camera can only be used in overlays of image scenes".into())
}
