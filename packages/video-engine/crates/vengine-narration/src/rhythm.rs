use serde::Serialize;
use std::path::Path;
use vengine_core::{Episode, Error, read_mono48};

#[derive(Serialize, Default)]
pub struct Audit {
    pub lines: Vec<Measure>,
    pub boundaries: Vec<Boundary>,
    pub warnings: Vec<String>,
}
#[derive(Serialize)]
pub struct Boundary {
    from: String,
    to: String,
    recorded_ms: usize,
    added_ms: i64,
    total_ms: i64,
}
#[derive(Serialize, Default)]
pub struct Measure {
    id: String,
    head_ms: usize,
    tail_ms: usize,
    inner_ms: usize,
    cps: f32,
    dbfs: Option<f32>,
    pitch_hz: Option<u32>,
}
const WIN: usize = 480;
// Takes a 40ms window every 80ms. Uses only clearly periodic windows of the signal reduced to 8kHz.
fn median_pitch(samples: &[f32]) -> Option<u32> {
    let mut pitches = vec![];
    for frame in samples.chunks_exact(1920).step_by(2) {
        let mut x = [0f32; 320];
        for (v, c) in x.iter_mut().zip(frame.chunks_exact(6)) {
            *v = c.iter().sum::<f32>() / 6.;
        }
        let mean = x.iter().sum::<f32>() / 320.;
        for v in &mut x {
            *v -= mean;
        }
        let energy = x[..220].iter().map(|v| v * v).sum::<f32>();
        if energy < 0.022 {
            continue;
        }
        let mut scores = [0f32; 101];
        let mut best = 0.72f32;
        for lag in 19..=100 {
            let mut dot = 0.;
            let mut power = 0.;
            for (&a, &b) in x[..220].iter().zip(&x[lag..lag + 220]) {
                dot += a * b;
                power += b * b;
            }
            scores[lag] = dot / (energy * power).sqrt().max(1e-9);
            best = best.max(scores[lag]);
        }
        if let Some(lag) = (20..100).find(|&i| {
            scores[i] >= 0.72
                && scores[i] >= best - 0.05
                && scores[i] > scores[i - 1]
                && scores[i] >= scores[i + 1]
        }) {
            pitches.push((8000. / lag as f32).round() as u32);
        }
    }
    pitches.sort_unstable();
    (pitches.len() >= 4).then(|| pitches[pitches.len() / 2])
}

fn measure(id: &str, text: &str, samples: &[f32]) -> Measure {
    let mut m = Measure {
        id: id.into(),
        ..Default::default()
    };
    let mut energy = 0.;
    let mut active = 0;
    let mut last = 0;
    let mut first = None;
    for (i, window) in samples.chunks(WIN).enumerate() {
        let power = window.iter().map(|x| x * x).sum::<f32>() / window.len() as f32;
        if power < 0.0001 {
            continue;
        }
        if first.is_some() {
            m.inner_ms = m.inner_ms.max((i - last) * 10);
        }
        first.get_or_insert(i);
        last = i + 1;
        energy += power;
        active += 1;
    }
    if let Some(start) = first {
        m.pitch_hz = median_pitch(samples);
        m.head_ms = start * 10;
        m.tail_ms = samples.len().saturating_sub(last * WIN) / 48;
        m.cps = text.chars().filter(|c| c.is_alphanumeric()).count() as f32 * 100.
            / (last - start) as f32;
        m.dbfs = Some(10. * (energy / active as f32).log10());
    }
    m
}
/// Compares episode ep with the recording folder dir and checks the speech rhythm.
pub fn audit(ep: &Episode, dir: &Path) -> Result<Audit, Error> {
    let mut report = Audit::default();
    let added_ms = (ep.timing.added_gap() * 1000.).round() as i64;
    for line in &ep.lines {
        let id = &line.id;
        let samples = read_mono48(&dir.join(format!("{id}.wav")))?;
        let m = measure(id, &line.narration, &samples);
        if m.dbfs.is_none() {
            report.warnings.push(format!("{id} no speech detected"));
        }
        if m.inner_ms >= 800 {
            report
                .warnings
                .push(format!("{id} pause inside the sentence {}ms", m.inner_ms));
        }
        if let Some(prev) = report.lines.last() {
            if let (Some(a), Some(b)) = (prev.dbfs, m.dbfs) {
                let recorded_ms = prev.tail_ms + m.head_ms;
                let total_ms = recorded_ms as i64 + added_ms;
                let pair = format!("{}→{id}", prev.id);
                if total_ms >= 1200 || (recorded_ms >= 600 && added_ms >= 300) {
                    report
                        .warnings
                        .push(format!("{pair} pause {total_ms}ms ({added_ms}ms added)"));
                }
                if ep.lines[report.lines.len() - 1].speaker == line.speaker {
                    if let (Some(x), Some(y)) = (prev.pitch_hz, m.pitch_hz) {
                        if x.max(y) as f32 > 1.35 * x.min(y) as f32 {
                            report.warnings.push(format!("{pair} pitch {x}→{y}Hz"));
                        }
                    }
                }
                if (a - b).abs() > 6. {
                    report
                        .warnings
                        .push(format!("{pair} loudness difference {:.1}dB", (a - b).abs()));
                }
                report.boundaries.push(Boundary {
                    from: prev.id.clone(),
                    to: id.clone(),
                    recorded_ms,
                    added_ms,
                    total_ms,
                });
            }
        }
        report.lines.push(m);
    }
    for (i, m) in report.lines.iter().enumerate() {
        let mut nearby: Vec<_> = report
            .lines
            .iter()
            .enumerate()
            .filter(|(j, n)| {
                i.abs_diff(*j) <= 3
                    && i != *j
                    && n.cps > 0.
                    && ep.lines[i].speaker == ep.lines[*j].speaker
            })
            .map(|(_, n)| n.cps)
            .collect();
        nearby.sort_by(f32::total_cmp);
        if nearby.len() >= 2 && m.cps > 0. {
            let mid = (nearby[nearby.len() / 2] + nearby[(nearby.len() - 1) / 2]) / 2.;
            if !(0.65..=1.45).contains(&(m.cps / mid)) {
                report.warnings.push(format!(
                    "{} rate {:.1} characters/s (nearby {mid:.1})",
                    m.id, m.cps
                ));
            }
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pitch_and_internal_pause() {
        let mut tone: Vec<f32> = (0..24000)
            .map(|i| (i as f32 * std::f32::consts::TAU * 200. / 48000.).sin() * 0.4)
            .collect();
        tone.extend(vec![0.; 43200]);
        tone.extend_from_within(..24000);
        let m = serde_json::to_value(measure("a", "가나다", &tone)).unwrap();
        assert_eq!(m["inner_ms"], 900);
        assert_eq!(m["pitch_hz"], 200);
    }
}
