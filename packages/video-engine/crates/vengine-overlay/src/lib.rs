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

/// 화면에 그려지는 글자의 최소 크기(1080p 기준 px)
pub const MIN_PX: f32 = 28.0;

/// 오버레이 목록 overlays의 카메라 추적 설정을 검사한다.
pub fn validate_follow_camera(overlays: Option<&serde_json::Value>) -> Option<String> {
    overlays
        .and_then(serde_json::Value::as_array)
        .filter(|items| items.iter().any(|item| item["follow_camera"] == true))
        .map(|_| "follow_camera는 image 장면의 overlays에서만 쓸 수 있습니다".into())
}
