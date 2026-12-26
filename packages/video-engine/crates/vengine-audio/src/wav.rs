use std::path::Path;
use std::process::Command;

use crate::{Error, Result};

/// Samples per second of the mono audio used from decoding to final encoding.
pub const SAMPLE_RATE_HZ: u32 = 48_000;

/// Reads a WAV as 48kHz mono f32. Other formats are converted temporarily with ffmpeg.
pub fn read_mono48(path: &Path) -> Result<Vec<f32>> {
    let spec = hound::WavReader::open(path)?.spec();
    if spec.sample_rate == SAMPLE_RATE_HZ && spec.channels == 1 {
        return read_samples(path);
    }
    let tmp = tempfile::Builder::new().suffix(".wav").tempfile()?;
    let out = Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-i"])
        .arg(path)
        .args([
            "-ac",
            "1",
            "-ar",
            &SAMPLE_RATE_HZ.to_string(),
            "-c:a",
            "pcm_s16le",
        ])
        .arg(tmp.path())
        .output()
        .map_err(|e| Error::Ffmpeg(format!("failed to run ffmpeg: {e}")))?;
    if !out.status.success() {
        return Err(Error::Ffmpeg(format!(
            "{}: {}",
            path.display(),
            String::from_utf8_lossy(&out.stderr)
        )));
    }
    read_samples(tmp.path())
}

/// Converts the mono WAV samples in path to floating-point amplitudes.
fn read_samples(path: &Path) -> Result<Vec<f32>> {
    let mut r = hound::WavReader::open(path)?;
    let spec = r.spec();
    match spec.sample_format {
        hound::SampleFormat::Float => {
            Ok(r.samples::<f32>().collect::<std::result::Result<_, _>>()?)
        }
        hound::SampleFormat::Int => {
            let scale = (1u64 << (spec.bits_per_sample - 1)) as f32;
            r.samples::<i32>()
                .map(|s| s.map(|v| v as f32 / scale))
                .collect::<std::result::Result<_, _>>()
                .map_err(Error::from)
        }
    }
}
