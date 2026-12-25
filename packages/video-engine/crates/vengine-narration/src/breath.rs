use crate::narration::SplitEntry;
use crate::pause_map::{Gap, Plan};
use std::path::Path;
use vengine_core::words::LineWords;

const FPS: u32 = 24;
const RATE: u32 = 24000;
const STEP: usize = (RATE / FPS) as usize;
const WINDOW: usize = (RATE / 100) as usize;
const FADE: usize = 100;
const PEAK: u16 = 1600;
const SILENCE_DB: f64 = -44.0;

/// 원본 samples를 10ms 단위로 측정해 200ms 이상 조용한 구간 안의 온전한 프레임을 찾는다.
fn gaps(samples: &[i16]) -> Vec<Gap> {
    let mut start = None;
    let mut found = Vec::new();
    for (i, chunk) in samples
        .chunks_exact(WINDOW)
        .chain(std::iter::once(&[][..]))
        .enumerate()
    {
        let sum = chunk.iter().map(|x| f64::from(*x).powi(2)).sum::<f64>();
        if !chunk.is_empty()
            && 20.0 * (1e-6 + (sum / WINDOW as f64).sqrt() / 32768.0).log10() < SILENCE_DB
        {
            start.get_or_insert(i);
        } else if let Some(a) = start.take() {
            if i - a >= 20 && a != 0 && i < samples.len() / WINDOW {
                found.push(Gap {
                    first: (a * WINDOW).div_ceil(STEP) as u32,
                    end: (i * WINDOW / STEP) as u32,
                });
            }
        }
    }
    found
}

/// samples에서 cuts의 무음만 덜어내고 양쪽에 짧은 페이드를 둔다.
fn trim(samples: &[i16], cuts: &[Gap]) -> Result<Vec<i16>, &'static str> {
    let mut output = Vec::with_capacity(samples.len());
    let mut cursor = 0;
    for cut in cuts {
        let a = cut.first as usize * STEP;
        let b = cut.end as usize * STEP;
        if samples[a - FADE..b + FADE]
            .iter()
            .any(|x| x.unsigned_abs() >= PEAK)
        {
            return Err("절단점에 큰 소리가 있습니다. 해당 프레임을 보호하세요");
        }
        output.extend_from_slice(&samples[cursor..a - FADE]);
        for i in 0..FADE {
            output.push(
                (samples[a - FADE + i] as i32 * (FADE - 1 - i) as i32 / (FADE - 1) as i32) as i16,
            );
        }
        for i in 0..FADE {
            output.push((samples[b + i] as i32 * i as i32 / (FADE - 1) as i32) as i16);
        }
        cursor = b + FADE;
    }
    output.extend_from_slice(&samples[cursor..]);
    Ok(output)
}

/// full 옆의 문장·단어 기록과 protect의 추가 구간을 보호해 쉼을 계획하고 out이 있으면 새 파일에 쓴다.
pub fn edit(
    full: &Path,
    protect: Option<&Path>,
    out: Option<&Path>,
) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let mut wav = hound::WavReader::open(full)?;
    let spec = wav.spec();
    if spec.sample_rate != RATE
        || spec.channels != 1
        || spec.bits_per_sample != 16
        || spec.sample_format != hound::SampleFormat::Int
    {
        return Err("24 kHz 모노 PCM16 WAV가 필요합니다".into());
    }
    let samples = wav.samples::<i16>().collect::<Result<Vec<_>, _>>()?;
    let frames = samples.len().div_ceil(STEP) as u32;
    let dir = full.parent().ok_or("녹음 폴더가 없습니다")?;
    let lines: Vec<SplitEntry> = serde_json::from_slice(&std::fs::read(dir.join("split.json"))?)?;
    let mut protected: Vec<Gap> = match protect {
        Some(file) => serde_json::from_slice(&std::fs::read(file)?)?,
        None => Vec::new(),
    };
    let mut last = 0.0;
    for line in lines {
        if line.patched
            || line.id.contains(['/', '\\'])
            || (line.start - last).abs() > 0.01
            || line.end <= line.start
        {
            return Err("전체 녹음의 연속된 분할 기록이 필요합니다".into());
        }
        last = line.end;
        let at = (line.start * FPS as f32) as u32;
        protected.push(Gap {
            first: at.saturating_sub(6),
            end: (at + 5).min(frames),
        });
        let words: LineWords =
            serde_json::from_slice(&std::fs::read(dir.join(format!("{}.words.json", line.id)))?)?;
        if words.id != line.id || words.words.is_empty() {
            return Err("단어 기록을 확인하세요".into());
        }
        for w in words.words {
            if w.text
                .contains(|c: char| c.is_numeric() || "$%₩".contains(c))
            {
                protected.push(Gap {
                    first: ((line.start + w.start) * FPS as f32) as u32,
                    end: (((line.start + w.end) * FPS as f32).ceil() as u32).min(frames),
                });
            }
        }
    }
    if last == 0.0 || (last - samples.len() as f32 / RATE as f32).abs() > 0.01 {
        return Err("녹음과 분할 기록의 길이가 다릅니다".into());
    }
    let plan = Plan::new(&gaps(&samples), &protected, frames, 3, 4)?;
    let result = trim(&samples, plan.cuts())?;
    if let Some(path) = out {
        let mut tmp = tempfile::NamedTempFile::new_in(
            std::path::absolute(path)?
                .parent()
                .ok_or("출력 폴더가 없습니다")?,
        )?;
        let mut writer = hound::WavWriter::new(&mut tmp, spec)?;
        for sample in result {
            writer.write_sample(sample)?;
        }
        writer.finalize()?;
        tmp.persist_noclobber(path)?;
    }
    Ok(serde_json::json!({"fps":FPS,"frames":plan.map(frames),"cuts":plan.cuts()}))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 앞뒤 여백과 보호 구간을 그대로 두고 절단부의 큰 소리를 거부하는지 검사한다.
    #[test]
    fn protected_and_loud() {
        let mut data = vec![0; 48 * STEP];
        for i in [6, 18, 30] {
            data[i * STEP..(i + 6) * STEP].fill(4000);
        }
        let found = gaps(&data);
        assert_eq!(found.len(), 2);
        let plan = Plan::new(&found, &found[..1], 48, 3, 4).unwrap();
        assert_eq!(trim(&data, plan.cuts()).unwrap().len(), 45 * STEP);
        data[26 * STEP] = i16::MIN;
        assert!(trim(&data, plan.cuts()).is_err());
    }
}
