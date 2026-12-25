#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("JSON 오류: {0}")]
    Json(#[from] serde_json::Error),
    #[error("입출력 오류: {0}")]
    Io(#[from] std::io::Error),
    #[error("시각 표기 오류: {0}")]
    TimeRef(String),
    #[error("검증 실패: {0:?}")]
    Validation(Vec<String>),
    #[error("오디오 오류: {0}")]
    Audio(String),
    #[error("ffmpeg 실패: {0}")]
    Ffmpeg(String),
    #[error("시간표 오류: {0}")]
    Timeline(String),
    #[error("장면 오류: {0}")]
    Scene(String),
    #[error("테마 오류: {0}")]
    Theme(String),
    #[error("WAV 오류: {0}")]
    Wav(#[from] hound::Error),
}
