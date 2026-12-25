use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};

use vengine_error::Error;
type Result<T> = std::result::Result<T, Error>;
pub mod wav;

const SAMPLES_PER_SECOND: usize = crate::wav::SAMPLE_RATE_HZ as usize;
/// 덕킹 RMS 창(50ms)
const RMS_WINDOW_SAMPLES: usize = SAMPLES_PER_SECOND / 20;
/// 덕킹을 거는 내레이션 RMS 문턱(dBFS)
const DUCK_THRESHOLD_DB: f32 = -40.0;
const ATTACK_S: f32 = 0.15;
const RELEASE_S: f32 = 0.4;
const FADE_S: f32 = 1.0;
/// 피크 천장(-1 dBFS)
const CEILING: f32 = 0.891_250_9;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MixStats {
    /// 리미팅 후 최대 절댓값
    pub peak: f32,
    pub bgm_count: usize,
    pub sfx_count: usize,
    /// footage 장면의 클립 원음 수
    #[serde(default)]
    pub clip_count: usize,
}

/// 영상 클립 원음: 48kHz 모노 f32 샘플, 놓는 시각(초), 이득(dB).
#[derive(Debug, Clone, Default)]
pub struct ClipAudio {
    pub samples: Vec<f32>,
    pub at: f32,
    pub gain_db: f32,
}

struct BgmTrack {
    samples: Vec<f32>,
    from: f32,
    to: f32,
    gain_db: f32,
    duck_db: f32,
}

struct Placed {
    samples: Vec<f32>,
    at: f32,
    gain_db: f32,
}

pub struct Mixer {
    len: usize,
    narration: Vec<f32>,
    bgm: Vec<BgmTrack>,
    sfx: Vec<Placed>,
    clips: Vec<Placed>,
}

/// 데시벨 단위의 db를 샘플에 곱할 선형 이득으로 변환한다.
fn linear_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}

/// 초 단위의 secs를 가장 가까운 샘플 위치로 바꾸고 음수는 0으로 처리한다.
fn sample_index(secs: f32) -> usize {
    (secs.max(0.0) * SAMPLES_PER_SECOND as f32).round() as usize
}

impl Mixer {
    /// 길이가 total초인 무음 트랙으로 믹서를 초기화한다.
    pub fn new(total: f32) -> Self {
        let len = sample_index(total);
        Mixer {
            len,
            narration: vec![0.0; len],
            bgm: vec![],
            sfx: vec![],
            clips: vec![],
        }
    }

    /// 모노 샘플 samples를 첫 프레임부터 내레이션 트랙 길이까지 더한다.
    pub fn add_narration(&mut self, samples: &[f32]) {
        for (o, s) in self.narration.iter_mut().zip(samples) {
            *o += *s;
        }
    }

    /// `from..to`를 채우도록 samples를 반복한다. 양 끝 1초 페이드, `duck_db`는 내레이션이 있을 때 줄이는 양(dB).
    pub fn add_bgm(&mut self, samples: &[f32], from: f32, to: f32, gain_db: f32, duck_db: f32) {
        self.bgm.push(BgmTrack {
            samples: samples.to_vec(),
            from,
            to,
            gain_db,
            duck_db,
        });
    }

    /// 효과음 samples를 at초에 배치하고 gain_db에 효과음 전용 감쇠량을 반영한다.
    pub fn add_sfx(&mut self, samples: &[f32], at: f32, gain_db: f32) {
        const SFX_TRIM_DB: f32 = -6.0;
        self.sfx.push(Placed {
            samples: samples.to_vec(),
            at,
            gain_db: gain_db + SFX_TRIM_DB,
        });
    }

    /// 원음 samples를 at초에 배치하고 gain_db만큼 음량을 조정한다.
    pub fn add_clip_audio(&mut self, samples: &[f32], at: f32, gain_db: f32) {
        self.clips.push(Placed {
            samples: samples.to_vec(),
            at,
            gain_db,
        });
    }

    /// 내레이션 구간의 배경음을 duck_db만큼 줄이는 샘플별 이득을 반환한다.
    pub fn duck_envelope(&self, duck_db: f32) -> Vec<f32> {
        let depth = -duck_db.abs();
        let loud: Vec<bool> = self
            .narration
            .chunks(RMS_WINDOW_SAMPLES)
            .map(|w| {
                let rms = (w.iter().map(|x| x * x).sum::<f32>() / w.len() as f32).sqrt();
                rms > 0.0 && 20.0 * rms.log10() > DUCK_THRESHOLD_DB
            })
            .collect();
        let attack_step_db = depth / (ATTACK_S * SAMPLES_PER_SECOND as f32);
        let release_step_db = -depth / (RELEASE_S * SAMPLES_PER_SECOND as f32);
        let mut current_db = 0.0f32;
        (0..self.len)
            .map(|i| {
                if loud[i / RMS_WINDOW_SAMPLES] {
                    current_db = (current_db + attack_step_db).max(depth);
                } else {
                    current_db = (current_db + release_step_db).min(0.0);
                }
                linear_gain(current_db)
            })
            .collect()
    }

    /// 모든 트랙을 합치고, 피크가 -1 dBFS를 넘으면 전체를 같은 비율로 줄인다.
    pub fn mix(&self) -> Vec<f32> {
        let mut out = self.narration.clone();
        for b in &self.bgm {
            self.render_bgm(b, &mut out);
        }
        for p in self.sfx.iter().chain(&self.clips) {
            let g = linear_gain(p.gain_db);
            let at = sample_index(p.at);
            for (i, s) in p.samples.iter().enumerate() {
                if let Some(o) = out.get_mut(at + i) {
                    *o += s * g;
                }
            }
        }
        let peak = out.iter().fold(0.0f32, |a, x| a.max(x.abs()));
        if peak > CEILING {
            let k = CEILING / peak;
            out.iter_mut().for_each(|x| *x *= k);
        }
        out
    }

    /// 배경음 트랙 track에 페이드와 덕킹을 적용해 출력 버퍼 output에 더한다.
    fn render_bgm(&self, track: &BgmTrack, output: &mut [f32]) {
        if track.samples.is_empty() {
            return;
        }
        let start = sample_index(track.from).min(self.len);
        let end = sample_index(track.to).min(self.len);
        if end <= start {
            return;
        }
        let sample_count = end - start;
        let fade_samples = (FADE_S * SAMPLES_PER_SECOND as f32)
            .min(sample_count as f32 / 2.0)
            .max(1.0);
        let envelope = (track.duck_db != 0.0).then(|| self.duck_envelope(track.duck_db));
        let gain = linear_gain(track.gain_db);
        for offset in 0..sample_count {
            let fade_gain = ((offset as f32) / fade_samples)
                .min(((sample_count - offset) as f32) / fade_samples)
                .min(1.0);
            let duck_gain = envelope.as_ref().map_or(1.0, |curve| curve[start + offset]);
            output[start + offset] +=
                track.samples[offset % track.samples.len()] * gain * fade_gain * duck_gain;
        }
    }
}

/// 오디오 파일(mp3/wav/m4a 등)을 ffmpeg로 48kHz 모노 f32로 디코드한다.
pub fn decode_audio(path: &Path) -> Result<Vec<f32>> {
    decode_audio_range(path, None)
}

/// `range`가 있으면 `(in, out)`초 구간만(`-ss in -to out`) 48kHz 모노 f32로 디코드한다.
pub fn decode_audio_range(path: &Path, range: Option<(f64, f64)>) -> Result<Vec<f32>> {
    let mut cmd = Command::new("ffmpeg");
    cmd.args(["-v", "error"]);
    if let Some((from, to)) = range {
        cmd.arg("-ss")
            .arg(format!("{from}"))
            .arg("-to")
            .arg(format!("{to}"));
    }
    let out = cmd
        .arg("-i")
        .arg(path)
        .args([
            "-f",
            "f32le",
            "-ac",
            "1",
            "-ar",
            &crate::wav::SAMPLE_RATE_HZ.to_string(),
            "-",
        ])
        .output()
        .map_err(|e| Error::Ffmpeg(format!("ffmpeg 실행 실패: {e}")))?;
    if !out.status.success() {
        return Err(Error::Ffmpeg(format!(
            "{}: {}",
            path.display(),
            String::from_utf8_lossy(&out.stderr)
        )));
    }
    Ok(out
        .stdout
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect())
}
