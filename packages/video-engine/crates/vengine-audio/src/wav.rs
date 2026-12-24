use std::path::Path;
use std::process::Command;

use crate::{Error, Result};

/// 디코딩부터 최종 인코딩까지 사용하는 모노 오디오의 초당 샘플 수다.
pub const SAMPLE_RATE_HZ: u32 = 48_000;

/// WAV를 48kHz 모노 f32로 읽는다. 형식이 다르면 ffmpeg로 임시 변환한다.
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
        .map_err(|e| Error::Ffmpeg(format!("ffmpeg 실행 실패: {e}")))?;
    if !out.status.success() {
        return Err(Error::Ffmpeg(format!(
            "{}: {}",
            path.display(),
            String::from_utf8_lossy(&out.stderr)
        )));
    }
    read_samples(tmp.path())
}

/// path의 모노 WAV 샘플을 부동소수점 진폭으로 변환한다.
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
