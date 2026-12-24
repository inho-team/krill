use std::path::Path;
use vengine_render::Failure;

pub(super) fn inspect(src: &Path, episode: &Path) -> Result<serde_json::Value, Failure> {
    vengine_narration::voice::inspect(src, episode).map_err(Failure::Other)
}

/// 녹음 폴더 audio_dir에 있는 회차 episode의 문장끼리 목소리를 비교하고, 다르면 명령을 실패시킨다.
pub(super) fn lines(audio_dir: &Path, episode: &Path) -> Result<serde_json::Value, Failure> {
    vengine_narration::voice::lines(audio_dir, episode).map_err(Failure::Other)
}
