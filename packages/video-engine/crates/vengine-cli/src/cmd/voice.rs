use std::path::Path;
use vengine_render::Failure;

pub(super) fn inspect(src: &Path, episode: &Path) -> Result<serde_json::Value, Failure> {
    vengine_narration::voice::inspect(src, episode).map_err(Failure::Other)
}

/// Compares the voices of the sentences of episode in the recording folder audio_dir and fails the command when they differ.
pub(super) fn lines(audio_dir: &Path, episode: &Path) -> Result<serde_json::Value, Failure> {
    vengine_narration::voice::lines(audio_dir, episode).map_err(Failure::Other)
}
