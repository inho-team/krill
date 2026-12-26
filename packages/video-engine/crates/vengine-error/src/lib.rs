#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("invalid time: {0}")]
    TimeRef(String),
    #[error("validation failed: {0:?}")]
    Validation(Vec<String>),
    #[error("audio error: {0}")]
    Audio(String),
    #[error("ffmpeg failed: {0}")]
    Ffmpeg(String),
    #[error("timeline error: {0}")]
    Timeline(String),
    #[error("scene error: {0}")]
    Scene(String),
    #[error("theme error: {0}")]
    Theme(String),
    #[error("WAV error: {0}")]
    Wav(#[from] hound::Error),
}
