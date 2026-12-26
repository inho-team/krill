//! Hashes of the inputs and outputs kept in the render log.
use sha2::{Digest, Sha256};
use std::{fs::File, path::Path};

/// Reads the file at p and returns its content hash.
pub fn digest(p: &Path) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    std::io::copy(&mut File::open(p)?, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

/// Makes a record for episode ep and the video mp4, including whether scene numbers are drawn (numbers).
pub fn proof(ep: &Path, mp4: &Path, numbers: bool) -> std::io::Result<serde_json::Value> {
    Ok(
        serde_json::json!({"episode_sha256":digest(ep)?,"mp4_sha256":digest(mp4)?,"page_numbers":numbers}),
    )
}

// Joins the hashes of the WAVs and optional word timing files in sentence order.
// File paths are not included, so records can be compared even after the episode folder moves.
pub fn inputs(ep: &vengine_core::Episode, dir: &Path) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    for line in &ep.lines {
        hash.update(digest(&dir.join(format!("{}.wav", line.id)))?);
        let words = dir.join(format!("{}.words.json", line.id));
        if words.try_exists()? {
            hash.update(digest(&words)?);
        } else {
            hash.update(b"-");
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

/// Adds the hashes of the input audio inputs and the audio files next to mp4 to record.
pub fn add_audio(record: &mut serde_json::Value, inputs: &str, mp4: &Path) -> std::io::Result<()> {
    record["audio_inputs_sha256"] = inputs.into();
    record["narration_sha256"] = digest(&mp4.with_extension("narration.wav"))?.into();
    record["mix_sha256"] = digest(&mp4.with_extension("mix.wav"))?.into();
    Ok(())
}
