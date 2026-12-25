use crate::{Episode, Error, Result, Theme, Timeline};
use std::path::{Path, PathBuf};
pub use vengine_audio::{ClipAudio, MixStats, Mixer, decode_audio, decode_audio_range};

/// `field`(예: `audio.sfx[2].file`)를 이름으로 한 오류와 함께 파일을 읽는다. 상대 경로는 `dir` 기준.
fn load(dir: &Path, file: &Path, field: &str) -> Result<Vec<f32>> {
    let path: PathBuf = dir.join(file);
    if !path.is_file() {
        return Err(Error::Audio(format!(
            "{field}: 파일이 없다: {}",
            path.display()
        )));
    }
    let s = decode_audio(&path).map_err(|e| Error::Audio(format!("{field}: {e}")))?;
    if s.is_empty() {
        return Err(Error::Audio(format!(
            "{field}: 소리가 비어 있다: {}",
            path.display()
        )));
    }
    Ok(s)
}

/// 에피소드의 audio 설정과 테마의 시그니처 사운드로 최종 믹스를 만든다.
/// 시그니처 사운드는 theme.signature.sound가 설정된 경우에만, 시그니처 구간(첫 장면 앞, 0초) 시작에 0 dB 효과음으로 들어간다.
pub fn build_mix(
    ep: &Episode,
    tl: &Timeline,
    narration: &[f32],
    dir: &Path,
    theme: &Theme,
) -> Result<(Vec<f32>, MixStats)> {
    build_mix_with(ep, tl, narration, dir, theme, &[])
}

/// `build_mix`에 영상 클립 원음(`clips`)을 더한다. 클립 원음은 내레이션 덕킹 없이 그대로 놓는다.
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
