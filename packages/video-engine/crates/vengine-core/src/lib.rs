pub mod audio;
pub mod draw;
pub use vengine_encode as encode;
pub mod fx;
pub mod kind;
pub mod model;
pub mod render;
pub mod scene;
pub mod srt;
pub mod theme;
pub mod timeline;
pub mod validate;
pub use vengine_audio::wav;
pub mod words;

pub use encode::Encoder;
pub use fx::{book, camera, effects, grade, transition};
pub use model::*;
pub use render::{BoxKind, Composer, RenderLog, TextBox, boxes_overlap, render_episode};
pub use scene::{DrawCtx, Overlay, PrepareCtx, SceneRenderer};
pub use srt::write_srt;
pub use theme::{Theme, load_theme};
pub use timeline::{LineSpan, SIGNATURE_SECS, TITLE_MIN_SECS, Timeline, narration_track};
pub use validate::{
    BodyCheck, ValidationError, check_speakers, time_refs, validate, validate_with,
};
pub use wav::read_mono48;

pub(crate) type Result<T> = std::result::Result<T, Error>;

pub use vengine_error::Error;

pub mod atelier;
