use std::collections::{HashSet, VecDeque};
use std::path::Path;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tiny_skia::Pixmap;

use crate::encode::{AudioInput, Encoder, FrameInputFormat};
use crate::scene::{DrawCtx, Overlay, SceneRenderer};
use crate::theme::Theme;
use crate::transition::{self, Transition, TransitionKind};
use crate::{Episode, Error, Result, Timeline};

static PROGRESS: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static DONE: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
static LAST: std::sync::Mutex<Option<Instant>> = std::sync::Mutex::new(None);

/// Sets whether render progress is written to standard error as JSON lines (`vengine render --progress`).
pub fn report_progress(on: bool) {
    PROGRESS.store(on, std::sync::atomic::Ordering::Relaxed);
    DONE.store(0, std::sync::atomic::Ordering::Relaxed);
}

/// Adds add finished frames and writes a progress line at most once a second (always for the last frame).
fn progress(add: u32, total: u32) {
    use std::sync::atomic::Ordering::Relaxed;
    if !PROGRESS.load(Relaxed) {
        return;
    }
    let done = (DONE.fetch_add(add, Relaxed) + add).min(total);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if done < total && last.is_some_and(|t| t.elapsed() < Duration::from_secs(1)) {
        return;
    }
    *last = Some(Instant::now());
    eprintln!("{{\"type\":\"progress\",\"frame\":{done},\"total\":{total}}}");
}

/// Kind of a text box. Old render logs held only subtitles, so a missing kind reads as `caption`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BoxKind {
    /// Subtitle layer
    #[default]
    Caption,
    /// Scene text (board, chart, card, title, map labels and so on)
    Scene,
}

/// Text box record for QA: frame, box (px), font size, line count, kind
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextBox {
    pub frame: u32,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    pub px: f32,
    pub lines: usize,
    #[serde(default)]
    pub kind: BoxKind,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct RenderLog {
    pub text_boxes: Vec<TextBox>,
    /// Mix statistics (peak, number of BGM and sound effect tracks)
    #[serde(default)]
    pub mix: Option<crate::audio::MixStats>,
}

/// Key for detecting duplicate scene text boxes (rounded to 0.5px)
fn box_key(b: &TextBox) -> [i32; 6] {
    let r = |v: f32| (v * 2.0).round() as i32;
    [r(b.x), r(b.y), r(b.w), r(b.h), r(b.px), b.lines as i32]
}

/// Whether two text boxes overlap (merely touching does not count)
pub fn boxes_overlap(a: &TextBox, b: &TextBox) -> bool {
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

/// Draws the scene layers of one frame: the scene (two scenes blended inside a transition window) → the top layer (episode overlays, never blended).
/// The caller draws the subtitle layer (`Overlay`) on top. Shared by render and `--stills`.
pub struct Composer<'a> {
    tl: &'a Timeline,
    scenes: &'a [Box<dyn SceneRenderer>],
    top: Option<&'a dyn SceneRenderer>,
    theme: &'a Theme,
    size: (u32, u32),
    spans: Vec<(f32, f32)>,
    trans: Vec<Option<Transition>>,
    /// Materials for page and book transitions (loaded only when there is one)
    book: Option<crate::book::BookAssets>,
}

impl<'a> Composer<'a> {
    /// Scene transitions are read from `ep.scenes[i].body.transition` (validation has already caught format errors, so here they count as absent).
    pub fn new(
        ep: &Episode,
        tl: &'a Timeline,
        scenes: &'a [Box<dyn SceneRenderer>],
        top: Option<&'a dyn SceneRenderer>,
        theme: &'a Theme,
    ) -> Self {
        let trans: Vec<Option<Transition>> = transition::resolve(ep, theme);
        let size = ep.format.aspect.size();
        let book = trans
            .iter()
            .flatten()
            .any(|t| matches!(t.kind, TransitionKind::Page | TransitionKind::Book))
            .then(|| crate::book::BookAssets::load(theme, size));
        Composer {
            tl,
            scenes,
            top,
            theme,
            size,
            spans: tl.scene_spans(),
            trans,
            book,
        }
    }

    /// Context of the scene drawn at time t (inside a transition window, the scene by the timeline, not the incoming one). Passed to the subtitle layer.
    pub fn ctx(&self, t: f32, frame: u32) -> DrawCtx<'a> {
        self.ctx_of(self.tl.scene_at(t), t, frame)
    }

    fn ctx_of(&self, idx: usize, t: f32, frame: u32) -> DrawCtx<'a> {
        DrawCtx {
            t,
            frame,
            span: self.spans[idx],
            size: self.size,
            theme: self.theme,
            timeline: self.tl,
        }
    }

    /// Returns the reason as an error if a scene could not be drawn. Call after `draw`.
    pub fn drawn(&self) -> Result<()> {
        let failed = self.scenes.iter().find_map(|s| s.failure());
        match failed.or_else(|| self.top.and_then(|t| t.failure())) {
            Some(why) => Err(Error::Scene(why)),
            None => Ok(()),
        }
    }

    /// Draws the scene layers onto `pm` and appends the drawn text boxes (scene text, with the frame number filled in) to `log`.
    /// During a dissolve window both scenes are drawn and the text boxes of both are kept (outside a window only one scene is drawn).
    pub fn draw(&self, pm: &mut Pixmap, t: f32, frame: u32, log: &mut Vec<TextBox>) {
        let start = log.len();
        match transition::blend_at(t, &self.spans, &self.trans) {
            None => {
                let idx = self.tl.scene_at(t);
                self.scenes[idx].draw_logged(pm, &self.ctx_of(idx, t, frame), log);
            }
            Some(b) => match b.kind {
                TransitionKind::Dissolve => {
                    self.scenes[b.from].draw_logged(pm, &self.ctx_of(b.from, t, frame), log);
                    if let Some(mut other) = Pixmap::new(pm.width(), pm.height()) {
                        self.scenes[b.to].draw_logged(
                            &mut other,
                            &self.ctx_of(b.to, t, frame),
                            log,
                        );
                        transition::mix_into(
                            pm.data_mut(),
                            other.data(),
                            crate::effects::ease(b.u),
                        );
                    }
                }
                TransitionKind::Zoom | TransitionKind::Slide => {
                    let (w, h) = (pm.width(), pm.height());
                    let (Some(mut a), Some(mut c)) = (Pixmap::new(w, h), Pixmap::new(w, h)) else {
                        return;
                    };
                    let mut scratch = Vec::new();
                    self.scenes[b.from].draw_logged(
                        &mut a,
                        &self.ctx_of(b.from, t, frame),
                        &mut scratch,
                    );
                    self.scenes[b.to].draw_logged(
                        &mut c,
                        &self.ctx_of(b.to, t, frame),
                        &mut scratch,
                    );
                    let e = crate::effects::ease(b.u);
                    pm.fill(tiny_skia::Color::BLACK);
                    let (fw, fh) = (w as f32, h as f32);
                    let paint = |o: f32| tiny_skia::PixmapPaint {
                        opacity: o.clamp(0.0, 1.0),
                        quality: tiny_skia::FilterQuality::Bilinear,
                        ..Default::default()
                    };
                    let scaled = |z: f32| {
                        tiny_skia::Transform::from_row(
                            z,
                            0.0,
                            0.0,
                            z,
                            fw / 2.0 - fw * z / 2.0,
                            fh / 2.0 - fh * z / 2.0,
                        )
                    };
                    if b.kind == TransitionKind::Zoom {
                        pm.draw_pixmap(
                            0,
                            0,
                            a.as_ref(),
                            &paint(1.0 - e * 0.6),
                            scaled(1.0 + 0.3 * e),
                            None,
                        );
                        pm.draw_pixmap(0, 0, c.as_ref(), &paint(e), scaled(0.8 + 0.2 * e), None);
                    } else {
                        let off = e * fw;
                        pm.draw_pixmap(
                            0,
                            0,
                            a.as_ref(),
                            &paint(1.0),
                            tiny_skia::Transform::from_translate(-off, 0.0),
                            None,
                        );
                        pm.draw_pixmap(
                            0,
                            0,
                            c.as_ref(),
                            &paint(1.0),
                            tiny_skia::Transform::from_translate(fw - off, 0.0),
                            None,
                        );
                    }
                }
                TransitionKind::Page | TransitionKind::Book => {
                    let (w, h) = (pm.width(), pm.height());
                    let (Some(mut a), Some(mut c)) = (Pixmap::new(w, h), Pixmap::new(w, h)) else {
                        return;
                    };
                    let mut scratch = Vec::new();
                    self.scenes[b.from].draw_logged(
                        &mut a,
                        &self.ctx_of(b.from, t, frame),
                        &mut scratch,
                    );
                    self.scenes[b.to].draw_logged(
                        &mut c,
                        &self.ctx_of(b.to, t, frame),
                        &mut scratch,
                    );
                    let Some(assets) = &self.book else { return };
                    if b.kind == TransitionKind::Page {
                        crate::book::page_turn(pm, &a, &c, assets, b.u);
                    } else {
                        let part = self.trans[b.to].and_then(|x| x.part).unwrap_or(2);
                        crate::book::book_swap(pm, &a, &c, assets, self.theme, part, b.u);
                    }
                }
                TransitionKind::Glitch => {
                    let idx = if b.u < 0.5 { b.from } else { b.to };
                    self.scenes[idx].draw_logged(pm, &self.ctx_of(idx, t, frame), log);
                    let k = 1.0 - (2.0 * b.u - 1.0).abs();
                    transition::glitch(pm, k * k, frame);
                }
                TransitionKind::DipBlack | TransitionKind::DipWhite => {
                    let c = if b.kind == TransitionKind::DipBlack {
                        0
                    } else {
                        255
                    };
                    if b.u < 0.5 {
                        self.scenes[b.from].draw_logged(pm, &self.ctx_of(b.from, t, frame), log);
                        transition::fade_toward(pm.data_mut(), c, crate::effects::ease(b.u * 2.0));
                    } else {
                        self.scenes[b.to].draw_logged(pm, &self.ctx_of(b.to, t, frame), log);
                        transition::fade_toward(
                            pm.data_mut(),
                            c,
                            1.0 - crate::effects::ease(b.u * 2.0 - 1.0),
                        );
                    }
                }
            },
        }
        if let Some(top) = self.top {
            top.draw_logged(pm, &self.ctx(t, frame), log);
        }
        for b in &mut log[start..] {
            b.frame = frame;
            b.kind = BoxKind::Scene;
        }
    }
}

/// Pass scene renderers in the same order as `ep.scenes`. They must already be prepared.
/// `top` is a layer drawn once above the scene and below the subtitles (top-level episode overlays). It is not blended even in a transition window.
#[allow(clippy::too_many_arguments)]
pub fn render_episode(
    ep: &Episode,
    tl: &Timeline,
    scenes: Vec<Box<dyn SceneRenderer>>,
    top: Option<Box<dyn SceneRenderer>>,
    overlays: &[Box<dyn Overlay>],
    theme: &Theme,
    audio: &[f32],
    out: &Path,
    log: &mut RenderLog,
) -> Result<()> {
    render_episode_cached(ep, tl, scenes, top, overlays, theme, audio, out, log, None)
}

/// Keeps the pixels to send to the encoder, the text boxes and the scene text count together.
pub type PreparedFrame = (Vec<u8>, Vec<TextBox>, usize);

pub type SegmentLog = Vec<(Vec<TextBox>, usize)>;

pub trait SegmentCache {
    /// Restores the video of the frames in range to path and returns the text information per frame.
    fn restore(&self, range: std::ops::Range<u32>, path: &Path) -> Option<SegmentLog>;
    /// Stores the video at path for the frames in range together with their text information boxes.
    fn save(&self, range: std::ops::Range<u32>, path: &Path, boxes: &SegmentLog);
}

pub trait AudioCache {
    /// Restores the verified audio track to path, a temporary path of this render.
    fn restore(&self, path: &Path) -> bool;
    /// Stores the extracted audio track at path.
    fn save(&self, path: &Path) -> std::io::Result<()>;
}

pub trait FrameCache: Sync {
    /// Prepares an audio cache that matches the final mix wav.
    fn audio(&self, _wav: &Path) -> Option<Box<dyn AudioCache>> {
        None
    }

    /// Provides the segment store only when independent encoding is selected.
    fn segments(&self) -> Option<&dyn SegmentCache> {
        None
    }

    /// Reads a frame that matches the frame number and input format.
    fn load(&self, frame: u32, format: FrameInputFormat) -> Option<PreparedFrame>;
    /// Stores the finished data for the frame number and input format.
    fn store(&self, frame: u32, format: FrameInputFormat, data: &PreparedFrame);
}

/// Composites scenes, the top layer and overlays with theme along the timeline tl of episode ep.
/// Saves it to out with the audio, records to log, and reuses finished frames when there is a cache.
#[allow(clippy::too_many_arguments)]
pub fn render_episode_cached(
    ep: &Episode,
    tl: &Timeline,
    scenes: Vec<Box<dyn SceneRenderer>>,
    top: Option<Box<dyn SceneRenderer>>,
    overlays: &[Box<dyn Overlay>],
    theme: &Theme,
    audio: &[f32],
    out: &Path,
    log: &mut RenderLog,
    cache: Option<&dyn FrameCache>,
) -> Result<()> {
    let spans = tl.scene_spans();
    if scenes.len() != ep.scenes.len() || spans.len() != ep.scenes.len() {
        return Err(Error::Timeline(format!(
            "number of scene renderers ({}) differs from number of scenes ({})",
            scenes.len(),
            ep.scenes.len()
        )));
    }
    let size = ep.format.aspect.size();
    let fps = ep.format.fps;
    let frames = (tl.total as f64 * fps as f64 - 1e-3).ceil() as u32;

    let wav = tempfile::Builder::new().suffix(".wav").tempfile()?;
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: crate::wav::SAMPLE_RATE_HZ,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(wav.path(), spec)?;
    for s in audio {
        w.write_sample((s * 32767.0).round().clamp(-32768.0, 32767.0) as i16)?;
    }
    w.finalize()?;

    let track = cache.and_then(|c| c.audio(wav.path())).and_then(|slot| {
        tempfile::Builder::new()
            .suffix(".m4a")
            .tempfile()
            .ok()
            .map(|file| (slot, file))
    });
    let input = match &track {
        Some((slot, file)) if slot.restore(file.path()) => AudioInput::Aac(file.path()),
        _ => AudioInput::Wav(wav.path()),
    };
    let comp = Composer::new(ep, tl, &scenes, top.as_deref(), theme);
    let format = FrameInputFormat::for_render(size);
    let frame_size = tiny_skia::IntSize::from_wh(size.0, size.1)
        .ok_or_else(|| Error::Timeline("frame size is 0".into()))?;
    let frame_bytes = size.0 as usize * size.1 as usize * 4;
    let mut seen = HashSet::new();
    let mut seen_overlap = HashSet::new();
    let window = std::thread::available_parallelism().map_or(4, |n| n.get());
    let mut push = Duration::ZERO;
    let draw = |frame: u32| {
        if let Some(hit) = cache.and_then(|c| c.load(frame, format)) {
            return Ok(hit);
        }
        let t = frame as f32 / fps as f32;
        let mut pm = Pixmap::from_vec(format.rgba_buffer(frame_bytes), frame_size)
            .ok_or_else(|| Error::Timeline("invalid frame buffer size".into()))?;
        let mut boxes = Vec::new();
        comp.draw(&mut pm, t, frame, &mut boxes);
        comp.drawn()?;
        let ctx = comp.ctx(t, frame);
        let scene_n = boxes.len();
        for o in overlays {
            o.draw(&mut pm, &ctx, &mut boxes);
        }
        let result = (format.prepare(pm.take())?, boxes, scene_n);
        if let Some(cache) = cache {
            cache.store(frame, format, &result);
        }
        Ok(result)
    };
    let mut record = |boxes: &[TextBox], scene_n: usize| {
        let (scene_boxes, caption_boxes) = boxes.split_at(scene_n);
        for b in scene_boxes {
            let key = box_key(b);
            let first = seen.insert(key);
            let hits = caption_boxes.iter().any(|c| boxes_overlap(b, c));
            if first || (hits && seen_overlap.insert(key)) {
                if first && hits {
                    seen_overlap.insert(key);
                }
                log.text_boxes.push(b.clone());
            }
        }
        log.text_boxes.extend_from_slice(caption_boxes);
    };
    let segments = cache
        .and_then(|c| c.segments())
        .filter(|_| Encoder::supports_segments() && frames > 0);
    let mut timing = FrameTiming::default();
    let mut finish = Duration::ZERO;
    let temp = segments.map(|_| tempfile::tempdir()).transpose()?;
    let mut list = String::new();
    let mut reused = 0;
    let mut start = 0;
    loop {
        let end = if segments.is_some() {
            segment_end(start, frames, fps)
        } else {
            frames
        };
        let path = if let Some(dir) = &temp {
            list.push_str(&format!("file '{start}.mp4'\n"));
            dir.path().join(format!("{start}.mp4"))
        } else {
            out.to_owned()
        };
        if let Some(boxes) = segments.and_then(|c| c.restore(start..end, &path)) {
            for (items, n) in boxes {
                record(&items, n);
            }
            reused += end - start;
            progress(end - start, frames);
        } else {
            let mut logs = Vec::new();
            let mut encode = |mut enc: Encoder| -> Result<()> {
                let part = stream_frames(
                    end - start,
                    window,
                    |i| draw(start + i),
                    |(data, boxes, n)| {
                        record(&boxes, n);
                        if segments.is_some() {
                            logs.push((boxes, n));
                        }
                        let started = Instant::now();
                        enc.push(&data)?;
                        push += started.elapsed();
                        progress(1, frames);
                        Ok(())
                    },
                )?;
                timing.draw_sum += part.draw_sum;
                timing.ordered_wait += part.ordered_wait;
                let started = Instant::now();
                enc.finish()?;
                finish += started.elapsed();
                Ok(())
            };
            if segments.is_some() {
                encode(Encoder::start_segment(&path, size, fps, format)?)?;
            } else if matches!(input, AudioInput::Wav(_))
                && Encoder::supports_segments()
                && std::env::var("VENGINE_PARALLEL_AUDIO").as_deref() == Ok("on")
            {
                let dir = tempfile::tempdir()?;
                crate::encode::parallel_tracks(dir.path(), wav.path(), out, |video| {
                    encode(Encoder::start_segment(video, size, fps, format)?)
                })?;
                eprintln!("parallel_audio=on");
            } else {
                encode(Encoder::start_with_audio(out, size, fps, input)?)?;
            }
            if let Some(cache) = segments {
                cache.save(start..end, &path, &logs);
            }
        }
        if end == frames {
            break;
        }
        start = end;
    }
    if let Some(dir) = temp {
        let started = Instant::now();
        let manifest = dir.path().join("list.ffconcat");
        std::fs::write(&manifest, list)?;
        Encoder::join_with_audio(&manifest, input, out)?;
        finish += started.elapsed();
        eprintln!(
            "segment_cache reused_frames={reused} encoded_frames={}",
            frames - reused
        );
    }
    if let Some((slot, file)) = &track {
        match input {
            AudioInput::Aac(_) => eprintln!("audio_cache hit"),
            AudioInput::Wav(_) => {
                let saved = crate::encode::extract_audio(out, file.path())
                    .and_then(|()| Ok(slot.save(file.path())?));
                match saved {
                    Ok(()) => eprintln!("audio_cache miss saved"),
                    Err(e) => eprintln!("audio_cache miss, failed to store: {e}"),
                }
            }
        }
    }
    eprintln!(
        "render frames={frames} window={window} draw_sum_ms={} ordered_wait_ms={} push_ms={} finish_ms={}",
        timing.draw_sum.as_millis(),
        timing.ordered_wait.as_millis(),
        push.as_millis(),
        finish.as_millis(),
    );
    Ok(())
}

/// Computes the end of the 5-second segment from start using the total frames and fps, merging a short tail.
fn segment_end(start: u32, frames: u32, fps: u32) -> u32 {
    const SECONDS: u32 = 5;
    let end = start.saturating_add(fps.max(1).saturating_mul(SECONDS));
    if frames.saturating_sub(end) < 3 {
        frames
    } else {
        end
    }
}

#[derive(Default)]
struct FrameTiming {
    draw_sum: Duration,
    ordered_wait: Duration,
}

// Draws frames frames with draw, keeps at most window frames in flight, and passes them to consume in order.
// Inside a Rayon worker it draws directly so that it does not block waiting on its own pool.
fn stream_frames<T: Send>(
    frames: u32,
    window: usize,
    draw: impl Fn(u32) -> Result<T> + Sync,
    mut consume: impl FnMut(T) -> Result<()>,
) -> Result<FrameTiming> {
    let mut timing = FrameTiming::default();
    if rayon::current_thread_index().is_some() {
        for frame in 0..frames {
            let started = Instant::now();
            let output = draw(frame)?;
            timing.draw_sum += started.elapsed();
            consume(output)?;
        }
        return Ok(timing);
    }
    let draw = &draw;
    rayon::in_place_scope_fifo(|scope| {
        let mut pending = VecDeque::with_capacity(window);
        let mut next = 0;
        for frame in 0..frames {
            while next < frames && pending.len() < window {
                let index = next;
                let (sender, receiver) = mpsc::sync_channel(1);
                scope.spawn_fifo(move |_| {
                    let started = Instant::now();
                    let result = draw(index);
                    let _ = sender.send((result, started.elapsed()));
                });
                pending.push_back(receiver);
                next += 1;
            }
            let Some(receiver) = pending.pop_front() else {
                return Err(Error::Timeline(format!(
                    "the queue is empty while waiting for frame {frame}"
                )));
            };
            let started = Instant::now();
            let (output, elapsed) = receiver.recv().map_err(|_| {
                Error::Timeline(format!("the render job for frame {frame} was aborted"))
            })?;
            timing.ordered_wait += started.elapsed();
            timing.draw_sum += elapsed;
            consume(output?)?;
        }
        Ok(timing)
    })
}

#[cfg(test)]
mod stream_tests {
    use super::*;

    /// Checks that if either track fails, the existing output is kept and the original error is returned.
    #[test]
    fn parallel_track_failure_preserves_output() {
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("existing.mp4");
        let missing = dir.path().join("missing.wav");
        std::fs::write(&out, b"original").unwrap();
        let error = crate::encode::parallel_tracks(dir.path(), &missing, &out, |_| {
            Err(Error::Timeline("video failed".into()))
        })
        .unwrap_err();
        assert!(matches!(error, Error::Timeline(message) if message == "video failed"));
        let error =
            crate::encode::parallel_tracks(dir.path(), &missing, &out, |_| Ok(())).unwrap_err();
        assert!(matches!(error, Error::Ffmpeg(message) if message.contains("missing.wav")));
        assert_eq!(std::fs::read(out).unwrap(), b"original");
    }

    // Checks the split boundaries, including a short last segment.
    #[test]
    fn segment_boundaries() {
        assert_eq!(segment_end(0, 152, 30), 152);
        assert_eq!(segment_end(0, 153, 30), 150);
        assert_eq!(segment_end(150, 153, 30), 153);
        assert_eq!(segment_end(0, 1, 24), 1);
    }

    // Checks that frames arrive in order even when the queue fills up several times.
    #[test]
    fn delivers_frames_in_order() {
        let mut output = Vec::new();
        stream_frames(9, 3, Ok, |frame| {
            output.push(frame);
            Ok(())
        })
        .unwrap();
        assert_eq!(output, (0..9).collect::<Vec<_>>());
    }

    // Checks that when drawing fails, only the frames before it are delivered and the error is returned.
    #[test]
    fn stops_at_draw_error() {
        let mut output = Vec::new();
        let result = stream_frames(
            8,
            3,
            |frame| {
                if frame == 2 {
                    return Err(Error::Scene("draw failed".into()));
                }
                Ok(frame)
            },
            |frame| {
                output.push(frame);
                Ok(())
            },
        );
        assert!(matches!(result, Err(Error::Scene(_))));
        assert_eq!(output, [0, 1]);
    }

    // Checks that when encoding fails, waiting frames are dropped and the error is returned.
    #[test]
    fn stops_at_consumer_error() {
        let mut output = Vec::new();
        let result = stream_frames(8, 3, Ok, |frame| {
            output.push(frame);
            Err(Error::Ffmpeg("send failed".into()))
        });
        assert!(matches!(result, Err(Error::Ffmpeg(_))));
        assert_eq!(output, [0]);
    }

    // Checks that a panicking worker does not leave the consumer waiting on the channel forever.
    #[test]
    #[should_panic(expected = "draw aborted")]
    fn propagates_draw_panic() {
        let _ = stream_frames(4, 2, |_| -> Result<()> { panic!("draw aborted") }, Ok);
    }
}
