use crate::{Episode, Error, Result, Theme, Timeline};
use std::path::{Path, PathBuf};
pub use vengine_audio::{ClipAudio, MixStats, Mixer, decode_audio, decode_audio_range};

/// Reads a file, reporting errors under the name `field` (such as `audio.sfx[2].file`). Relative paths start from `dir`.
fn load(dir: &Path, file: &Path, field: &str) -> Result<Vec<f32>> {
    let path: PathBuf = dir.join(file);
    if !path.is_file() {
        return Err(Error::Audio(format!(
            "{field}: file not found: {}",
            path.display()
        )));
    }
    let s = decode_audio(&path).map_err(|e| Error::Audio(format!("{field}: {e}")))?;
    if s.is_empty() {
        return Err(Error::Audio(format!(
            "{field}: the sound is empty: {}",
            path.display()
        )));
    }
    Ok(s)
}

/// Builds the final mix from the episode's audio settings and the theme's signature sound.
/// The signature sound is added only when theme.signature.sound is set, as a 0 dB effect at the start of the signature section (before the first scene, at 0 seconds).
pub fn build_mix(
    ep: &Episode,
    tl: &Timeline,
    narration: &[f32],
    dir: &Path,
    theme: &Theme,
) -> Result<(Vec<f32>, MixStats)> {
    build_mix_with(ep, tl, narration, dir, theme, &[])
}

/// Adds original clip audio (`clips`) to `build_mix`. Clip audio is placed as is, without narration ducking.
pub fn build_mix_with(
    ep: &Episode,
    tl: &Timeline,
    narration: &[f32],
    dir: &Path,
    theme: &Theme,
    clips: &[ClipAudio],
) -> Result<(Vec<f32>, MixStats)> {
    let mut m = Mixer::new(tl.total);
    m.add_narration(narration);
    let mut stats = MixStats::default();

    if let Some(b) = &ep.audio.bgm {
        let s = load(dir, Path::new(&b.file), "audio.bgm.file")?;
        m.add_bgm(
            &s,
            tl.resolve(&b.from),
            tl.resolve(&b.to),
            b.gain_db,
            b.duck_db,
        );
        stats.bgm_count += 1;
    }
    for (i, sfx) in ep.audio.sfx.iter().enumerate() {
        let s = load(dir, Path::new(&sfx.file), &format!("audio.sfx[{i}].file"))?;
        m.add_sfx(&s, tl.resolve(&sfx.at), sfx.gain_db);
        stats.sfx_count += 1;
    }
    if let Some(sound) = &theme.signature.sound {
        let s = load(Path::new(""), sound, "theme.signature.sound")?;
        if let Some((at, _)) = tl.signature_span() {
            m.add_sfx(&s, at, 0.0);
            stats.sfx_count += 1;
        }
    }
    let book = &theme.book;
    if !book.page_sounds.is_empty() || book.book_sound.is_some() {
        let trans = crate::transition::resolve(ep, theme);
        let pages: Vec<Vec<f32>> = book
            .page_sounds
            .iter()
            .enumerate()
            .map(|(i, p)| load(Path::new(""), p, &format!("theme.book.page_sounds[{i}]")))
            .collect::<Result<_>>()?;
        let bsnd = book
            .book_sound
            .as_deref()
            .map(|p| load(Path::new(""), p, "theme.book.book_sound"))
            .transpose()?;
        let mut n = 0usize;
        for (_, at, len, tr) in crate::transition::windows(&tl.scene_spans(), &trans) {
            match tr.kind {
                crate::transition::TransitionKind::Page if !pages.is_empty() => {
                    m.add_sfx(
                        &pages[n % pages.len()],
                        at + 0.1 * len / crate::book::PAGE_DUR,
                        book.sound_gain_db,
                    );
                    n += 1;
                    stats.sfx_count += 1;
                }
                crate::transition::TransitionKind::Book => {
                    if let Some(s) = &bsnd {
                        m.add_sfx(s, at, book.sound_gain_db);
                        stats.sfx_count += 1;
                    }
                }
                _ => {}
            }
        }
    }
    for c in clips {
        m.add_clip_audio(&c.samples, c.at, c.gain_db);
        stats.clip_count += 1;
    }
    let mix = m.mix();
    stats.peak = mix.iter().fold(0.0f32, |a, x| a.max(x.abs()));
    Ok((mix, stats))
}
