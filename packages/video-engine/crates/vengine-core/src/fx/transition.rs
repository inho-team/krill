use serde::Deserialize;
use serde_json::Value;

/// Default transition length (seconds)
pub const DEFAULT_DUR: f32 = 0.5;
/// Maximum transition length (seconds). For book it is `BOOK_MAX_DUR`.
pub const MAX_DUR: f32 = 1.0;
/// Maximum length of a book transition (seconds)
pub const BOOK_MAX_DUR: f32 = 4.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransitionKind {
    Dissolve,
    DipBlack,
    DipWhite,
    Zoom,
    Slide,
    Glitch,
    Page,
    Book,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Transition {
    pub kind: TransitionKind,
    pub dur: f32,
    /// book: part number on the new book's cover
    pub part: Option<u32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Raw {
    #[serde(rename = "type")]
    kind: TransitionKind,
    #[serde(default)]
    dur: Option<f32>,
    #[serde(default)]
    part: Option<u32>,
}

/// Parses the scene body's `transition`. None when absent. Error messages start with `transition`.
pub fn parse(body: &Value) -> Result<Option<Transition>, String> {
    let Some(v) = body.get("transition") else {
        return Ok(None);
    };
    if !v.is_object() {
        return Err(format!(
            "transition must be a {{\"type\": …, \"dur\": …}} object (got: {v})"
        ));
    }
    let raw: Raw = serde_json::from_value(v.clone())
        .map_err(|e| format!("transition: {e} (type is one of dissolve, dip_black, dip_white, zoom, slide, glitch, page, book; fields are type, dur, part)"))?;
    let (def, max) = match raw.kind {
        TransitionKind::Book => (crate::book::BOOK_DUR, BOOK_MAX_DUR),
        TransitionKind::Page => (crate::book::PAGE_DUR, MAX_DUR),
        _ => (DEFAULT_DUR, MAX_DUR),
    };
    let dur = raw.dur.unwrap_or(def);
    if !(dur.is_finite() && dur > 0.0 && dur <= max) {
        return Err(format!(
            "transition.dur {dur} must be greater than 0 and at most {max} seconds"
        ));
    }
    if raw.part.is_some() && raw.kind != TransitionKind::Book {
        return Err("transition.part can only be used when type is book".into());
    }
    Ok(Some(Transition {
        kind: raw.kind,
        dur,
        part: raw.part,
    }))
}

/// The transition for each scene. A scene without `transition` uses the theme's `[book].default_transition` (except the first scene).
/// A book without `part` gets its order among the episode's book transitions + 1.
pub fn resolve(ep: &crate::Episode, theme: &crate::Theme) -> Vec<Option<Transition>> {
    let def = theme.book.default_transition.as_deref().and_then(|k| {
        parse(&serde_json::json!({"transition": {"type": k}}))
            .ok()
            .flatten()
    });
    let mut books = 0u32;
    ep.scenes
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let mut t = match s.body.get("transition") {
                Some(_) => parse(&s.body).ok().flatten(),
                None if i > 0 => def,
                None => None,
            }?;
            if t.kind == TransitionKind::Book {
                books += 1;
                t.part = t.part.or(Some(books + 1));
            }
            Some(t)
        })
        .collect()
}

/// The two scenes to blend at time t and the progress (0–1, 0.5 at the boundary)
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Blend {
    pub from: usize,
    pub to: usize,
    pub u: f32,
    pub kind: TransitionKind,
}

/// Half the window length at boundary `i` (the start of scene i). None without a transition.
fn half(i: usize, spans: &[(f32, f32)], trans: &[Option<Transition>]) -> Option<f32> {
    if i == 0 || i >= spans.len() {
        return None;
    }
    let tr = trans.get(i).copied().flatten()?;
    let (a, b) = (spans[i - 1], spans[i]);
    let h = (tr.dur / 2.0).min((a.1 - a.0) / 2.0).min((b.1 - b.0) / 2.0);
    (h > 0.0).then_some(h)
}

/// For each transition window: (incoming scene index, window start, window length, transition). Used to place sound effects.
pub fn windows(
    spans: &[(f32, f32)],
    trans: &[Option<Transition>],
) -> Vec<(usize, f32, f32, Transition)> {
    (1..spans.len())
        .filter_map(|i| {
            let h = half(i, spans, trans)?;
            Some((i, spans[i].0 - h, 2.0 * h, trans[i]?))
        })
        .collect()
}

/// If time t is inside a transition window, the scenes to blend and the progress. None outside.
pub fn blend_at(t: f32, spans: &[(f32, f32)], trans: &[Option<Transition>]) -> Option<Blend> {
    for i in 1..spans.len() {
        let Some(h) = half(i, spans, trans) else {
            continue;
        };
        let b = spans[i].0;
        if t >= b - h && t < b + h {
            let kind = trans[i].map(|x| x.kind)?;
            return Some(Blend {
                from: i - 1,
                to: i,
                u: (t - (b - h)) / (2.0 * h),
                kind,
            });
        }
    }
    None
}

/// Mixes `a` toward `b` by k (0–1) (RGBA bytes, both opaque and premultiplied).
pub fn mix_into(a: &mut [u8], b: &[u8], k: f32) {
    let k = (k.clamp(0.0, 1.0) * 256.0).round() as u32;
    let j = 256 - k;
    for (x, y) in a.iter_mut().zip(b) {
        *x = ((*x as u32 * j + *y as u32 * k + 128) >> 8) as u8;
    }
}

/// Mixes `a` toward the solid color `c` (0 black, 255 white) by k (0–1). Alpha is unchanged.
pub fn fade_toward(a: &mut [u8], c: u8, k: f32) {
    let k = (k.clamp(0.0, 1.0) * 256.0).round() as u32;
    let j = 256 - k;
    let add = c as u32 * k;
    for px in a.chunks_exact_mut(4) {
        for x in &mut px[..3] {
            *x = ((*x as u32 * j + add + 128) >> 8) as u8;
        }
    }
}

/// Glitch: splits RGB horizontally by strength `k` (0–1) and shifts a few horizontal bands. `seed` (frame number) changes the pattern.
pub fn glitch(pm: &mut tiny_skia::Pixmap, k: f32, seed: u32) {
    let (w, h) = (pm.width() as usize, pm.height() as usize);
    if w == 0 || h == 0 || k <= 0.0 {
        return;
    }
    let hash = |mut x: u32| {
        x ^= x >> 16;
        x = x.wrapping_mul(0x7FEB_352D);
        x ^= x >> 15;
        x = x.wrapping_mul(0x846C_A68B);
        x ^ (x >> 16)
    };
    let s = w.min(h) as f32 / 1080.0;
    let split = (k * 18.0 * s).round() as isize;
    let bands = 24usize;
    let band_h = h.div_ceil(bands);
    let mut row = vec![0u8; w * 4];
    let data = pm.data_mut();
    for y in 0..h {
        let b = (y / band_h) as u32;
        let r = hash(b.wrapping_mul(2654435761) ^ seed.wrapping_mul(0x9E37_79B9));
        let shifted = (r % 1000) as f32 / 1000.0 < 0.35 * k;
        let dx = if shifted {
            ((r >> 10) % 200) as isize - 100
        } else {
            0
        };
        let dx = (dx as f32 * k * s * 0.9).round() as isize;
        row.copy_from_slice(&data[y * w * 4..(y + 1) * w * 4]);
        let at = |x: isize, c: usize| row[(x.clamp(0, w as isize - 1) as usize) * 4 + c];
        let line = &mut data[y * w * 4..(y + 1) * w * 4];
        for x in 0..w {
            let sx = x as isize - dx;
            line[x * 4] = at(sx + split, 0);
            line[x * 4 + 1] = at(sx, 1);
            line[x * 4 + 2] = at(sx - split, 2);
            line[x * 4 + 3] = 255;
        }
    }
}
