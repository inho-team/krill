use std::path::Path;
use std::process::Command;

use serde::{Deserialize, Serialize};

use vengine_error::Error;
type Result<T> = std::result::Result<T, Error>;
pub mod wav;

const SAMPLES_PER_SECOND: usize = crate::wav::SAMPLE_RATE_HZ as usize;
/// RMS window for ducking (50ms)
const RMS_WINDOW_SAMPLES: usize = SAMPLES_PER_SECOND / 20;
/// Narration RMS threshold that triggers ducking (dBFS)
const DUCK_THRESHOLD_DB: f32 = -40.0;
const ATTACK_S: f32 = 0.15;
const RELEASE_S: f32 = 0.4;
const FADE_S: f32 = 1.0;
/// Peak ceiling (-1 dBFS)
const CEILING: f32 = 0.891_250_9;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct MixStats {
    /// Largest absolute value after limiting
    pub peak: f32,
    pub bgm_count: usize,
    pub sfx_count: usize,
    /// Number of original clip audio tracks from footage scenes
    #[serde(default)]
    pub clip_count: usize,
}

/// Original clip audio: 48kHz mono f32 samples, start time (seconds), gain (dB).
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

/// Converts db in decibels to a linear gain to multiply samples by.
fn linear_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}

/// Converts secs to the nearest sample index; negative values become 0.
fn sample_index(secs: f32) -> usize {
    (secs.max(0.0) * SAMPLES_PER_SECOND as f32).round() as usize
}

impl Mixer {
    /// Creates a mixer with a silent track of total seconds.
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

    /// Adds the mono samples from the first frame up to the length of the narration track.
    pub fn add_narration(&mut self, samples: &[f32]) {
        for (o, s) in self.narration.iter_mut().zip(samples) {
            *o += *s;
        }
    }

    /// Repeats samples to fill `from..to`. 1-second fades at both ends; `duck_db` is how much to lower it while there is narration (dB).
    pub fn add_bgm(&mut self, samples: &[f32], from: f32, to: f32, gain_db: f32, duck_db: f32) {
        self.bgm.push(BgmTrack {
            samples: samples.to_vec(),
            from,
            to,
            gain_db,
            duck_db,
        });
    }

    /// Places the sound effect samples at at seconds and applies the effects-only attenuation to gain_db.
    pub fn add_sfx(&mut self, samples: &[f32], at: f32, gain_db: f32) {
        const SFX_TRIM_DB: f32 = -6.0;
        self.sfx.push(Placed {
            samples: samples.to_vec(),
            at,
            gain_db: gain_db + SFX_TRIM_DB,
        });
    }

    /// Places the original audio samples at at seconds and adjusts the volume by gain_db.
    pub fn add_clip_audio(&mut self, samples: &[f32], at: f32, gain_db: f32) {
        self.clips.push(Placed {
            samples: samples.to_vec(),
            at,
            gain_db,
        });
    }

    /// Returns per-sample gains that lower the background music by duck_db during narration.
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

    /// Mixes all tracks and scales everything down evenly if the peak exceeds -1 dBFS.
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

    /// Applies fades and ducking to the background track and adds it to the output buffer.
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

/// Decodes an audio file (mp3/wav/m4a and so on) to 48kHz mono f32 with ffmpeg.
pub fn decode_audio(path: &Path) -> Result<Vec<f32>> {
    decode_audio_range(path, None)
}

/// With `range`, decodes only the `(in, out)` seconds (`-ss in -to out`) to 48kHz mono f32.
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
        .map_err(|e| Error::Ffmpeg(format!("failed to run ffmpeg: {e}")))?;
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
