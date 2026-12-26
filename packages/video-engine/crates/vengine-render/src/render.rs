mod cache;
type Result<T> = std::result::Result<T, vengine_core::Error>;

use std::path::{Path, PathBuf};

use tiny_skia::Pixmap;
use vengine_core::audio::build_mix_with;
use vengine_core::theme::load_theme;
use vengine_core::{
    Composer, Episode, Error, Overlay, PrepareCtx, RenderLog, SceneRenderer, Timeline,
    narration_track, write_srt,
};

use crate::validate::validate_episode;
use crate::{Failure, proof, registry};

/// An episode ready to render: validation, timeline, theme, scene preparation (prepare) and overlays. Shared by render, frame and check --deep.
pub struct Prepared {
    pub ep: Episode,
    episode_sha256: String,
    credits: Vec<crate::credits::Credit>,
    pub audio_dir: PathBuf,
    base: PathBuf,
    json_dir: PathBuf,
    pub theme: vengine_core::Theme,
    pub tl: Timeline,
    pub scenes: Vec<Box<dyn SceneRenderer>>,
    pub top: Option<Box<dyn SceneRenderer>>,
    pub overlays: Vec<Box<dyn Overlay>>,
}

pub enum RenderScope<'a> {
    Check,
    Movie,
    Stills,
    Frame(&'a vengine_core::TimeRef),
}

/// Prepares the audio and themes of episode, with page_numbers deciding whether numbers are shown.
pub fn prepare_render(
    _scope: RenderScope<'_>,
    episode: &Path,
    audio: Option<PathBuf>,
    themes: Option<PathBuf>,
    page_numbers: bool,
) -> std::result::Result<Prepared, Failure> {
    let text = std::fs::read_to_string(episode).map_err(Error::from)?;
    let ep: Episode = serde_json::from_str(&text).map_err(Error::from)?;
    use sha2::Digest;
    let episode_sha256 = format!("{:x}", sha2::Sha256::digest(text.as_bytes()));
    validate_episode(&ep)?;

    let paths = ep.paths(episode);
    let audio_dir = audio.unwrap_or_else(|| paths.audio_dir.clone());
    let theme = load_theme(&ep.channel, themes.as_deref())?;
    let tl = Timeline::build(&ep, &audio_dir)?;
    let size = ep.format.aspect.size();

    let mut visual = ep.scenes.clone();
    let credits = crate::credits::collect(&mut visual, &tl)?;
    let mut scenes: Vec<Box<dyn SceneRenderer>> = visual
        .iter()
        .enumerate()
        .map(|(i, s)| registry::build(s, i))
        .collect::<Result<_>>()?;
    let mut top = registry::episode_layer(&ep);
    let pc = PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: &paths.base_dir,
    };
    for s in scenes.iter_mut().chain(top.iter_mut()) {
        s.prepare(&pc)?;
    }
    let mut overlays: Vec<Box<dyn Overlay>> =
        vec![Box::new(vengine_overlay::Caption::new(&ep, &theme)?)];
    if !credits.is_empty() {
        overlays.push(Box::new(crate::credits::Ending::new(
            &credits, &theme, size,
        )?));
    }
    if page_numbers {
        overlays.push(Box::new(vengine_overlay::PageNumber::new(&ep, &theme)?));
    }
    Ok(Prepared {
        credits,
        audio_dir,
        base: paths.base_dir,
        json_dir: paths.json_dir,
        ep,
        episode_sha256,
        theme,
        tl,
        scenes,
        top,
        overlays,
    })
}

/// Renders episode to out with audio and themes applied. stills and stills_only are the still image options and page_numbers the number display option.
#[allow(clippy::too_many_arguments)]
pub fn render(
    episode: &Path,
    audio: Option<PathBuf>,
    out: Option<PathBuf>,
    stills: Option<PathBuf>,
    stills_only: bool,
    themes: Option<PathBuf>,
    page_numbers: bool,
) -> std::result::Result<(), Failure> {
    let scope = if stills_only {
        RenderScope::Stills
    } else {
        RenderScope::Movie
    };
    let p = prepare_render(scope, episode, audio, themes, page_numbers)?;

    if let Some(sd) = &stills {
        let n = save_stills(
            &p.ep,
            &p.tl,
            &p.scenes,
            p.top.as_deref(),
            &p.overlays,
            &p.theme,
            sd,
        )?;
        if stills_only {
            println!("wrote {n} stills: {}", sd.display());
            return Ok(());
        }
    }

    let inputs = proof::inputs(&p.ep, &p.audio_dir).map_err(Error::from)?;
    let out = out.unwrap_or_else(|| p.json_dir.join("out.mp4"));
    let narration = narration_track(&p.ep, &p.tl, &p.audio_dir)?;
    let clips = registry::clip_audio(&p.ep, &p.tl, &p.base)?;
    let (mix, mix_stats) = build_mix_with(&p.ep, &p.tl, &narration, &p.base, &p.theme, &clips)?;

    let mut log = RenderLog {
        mix: Some(mix_stats),
        ..Default::default()
    };
    let cache = cache::Cache::open(&p, &inputs, page_numbers);
    vengine_core::render::render_episode_cached(
        &p.ep,
        &p.tl,
        p.scenes,
        p.top,
        &p.overlays,
        &p.theme,
        &mix,
        &out,
        &mut log,
        cache
            .as_ref()
            .map(|c| c as &dyn vengine_core::render::FrameCache),
    )?;

    write_srt(&p.ep, &p.tl, &out.with_extension("srt"))?;
    write_wav(&narration, &out.with_extension("narration.wav"))?;
    write_wav(&mix, &out.with_extension("mix.wav"))?;
    let mut record = serde_json::to_value(&log).map_err(Error::from)?;
    record["credits"] = serde_json::to_value(&p.credits).map_err(Error::from)?;
    record["proof"] = proof::proof(episode, &out, page_numbers).map_err(Error::from)?;
    if record["proof"]["episode_sha256"] != p.episode_sha256
        || inputs != proof::inputs(&p.ep, &p.audio_dir).map_err(Error::from)?
    {
        return Err(Failure::Other(
            "the episode or audio input changed during the render".into(),
        ));
    }
    proof::add_audio(&mut record["proof"], &inputs, &out).map_err(Error::from)?;
    std::fs::write(
        out.with_extension("render-log.json"),
        serde_json::to_string_pretty(&record).map_err(Error::from)?,
    )
    .map_err(Error::from)?;
    Ok(())
}

/// Draws one frame at time `t` (seconds): the scene, the top layer, and overlays such as subtitles. The time is rounded down to a frame number.
pub fn draw_frame(
    comp: &Composer,
    overlays: &[Box<dyn Overlay>],
    size: (u32, u32),
    fps: f32,
    t: f32,
) -> Result<Pixmap> {
    let frame = (t * fps) as u32;
    let t = frame as f32 / fps;
    let mut pm =
        Pixmap::new(size.0, size.1).ok_or_else(|| Error::Scene("frame size is 0".into()))?;
    let mut boxes = Vec::new();
    comp.draw(&mut pm, t, frame, &mut boxes);
    comp.drawn()?;
    let ctx = comp.ctx(t, frame);
    for o in overlays {
        o.draw(&mut pm, &ctx, &mut boxes);
    }
    Ok(pm)
}

/// Saves the frame at the middle of each scene as a PNG (and one 1.2 seconds into the signature, if there is one). Returns how many were saved.
pub fn save_stills(
    ep: &Episode,
    tl: &Timeline,
    scenes: &[Box<dyn SceneRenderer>],
    top: Option<&dyn SceneRenderer>,
    overlays: &[Box<dyn Overlay>],
    theme: &vengine_core::Theme,
    dir: &Path,
) -> Result<usize> {
    std::fs::create_dir_all(dir)?;
    let size = ep.format.aspect.size();
    let fps = ep.format.fps as f32;
    let comp = Composer::new(ep, tl, scenes, top, theme);
    let mut n = 0;
    for (i, span) in tl.scene_spans().into_iter().enumerate() {
        let mut times = vec![(span.0 + span.1) / 2.0];
        if i == 0 {
            if let Some((sig, _)) = tl.signature_span() {
                times.insert(0, sig + 1.2);
            }
        }
        for t in times {
            let pm = draw_frame(&comp, overlays, size, fps, t)?;
            n += 1;
            pm.save_png(dir.join(format!("still-{n:02}.png")))
                .map_err(|e| Error::Scene(format!("failed to save the PNG: {e}")))?;
        }
    }
    Ok(n)
}

/// Writes the mono samples to the WAV path.
pub fn write_wav(samples: &[f32], path: &Path) -> Result<()> {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: vengine_core::wav::SAMPLE_RATE_HZ,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(path, spec)?;
    for s in samples {
        w.write_sample((s * 32767.0).round().clamp(-32768.0, 32767.0) as i16)?;
    }
    w.finalize()?;
    Ok(())
}
