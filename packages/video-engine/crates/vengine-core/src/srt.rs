use std::fmt::Write;
use std::path::Path;

use crate::{Episode, Result, Timeline};

fn stamp(t: f32) -> String {
    let ms = (t as f64 * 1000.0).round() as u64;
    format!(
        "{:02}:{:02}:{:02},{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

/// 자막은 해당 문장 시작부터 end + gap×0.6까지 보인다.
/// 문구는 caption 조각을 이어 붙인 것이고, caption이 비면 narration을 쓴다.
pub fn write_srt(ep: &Episode, tl: &Timeline, path: &Path) -> Result<()> {
    let mut s = String::new();
    let mut n = 0;
    for span in &tl.lines {
        let Some(line) = ep.lines.iter().find(|l| l.id == span.id) else {
            continue;
        };
        let text: String = if line.caption.is_empty() {
            line.narration.clone()
        } else {
            line.caption.iter().map(|(t, _)| t.as_str()).collect()
        };
        let text = match line.speaker.as_ref().and_then(|s| ep.speakers.get(s)) {
            Some(sp) => format!("[{}] {text}", sp.name),
            None => text,
        };
        n += 1;
        let end = span.end + ep.timing.added_gap() * 0.6;
        let _ = write!(
            s,
            "{n}\n{} --> {}\n{text}\n\n",
            stamp(span.start),
            stamp(end)
        );
    }
    std::fs::write(path, s)?;
    Ok(())
}
