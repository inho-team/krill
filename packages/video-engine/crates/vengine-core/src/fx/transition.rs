use serde::Deserialize;
use serde_json::Value;

/// 기본 전환 길이(초)
pub const DEFAULT_DUR: f32 = 0.5;
/// 전환 길이 상한(초). book은 `BOOK_MAX_DUR`.
pub const MAX_DUR: f32 = 1.0;
/// book 전환 길이 상한(초)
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
    /// book: 새 책 표지의 부 번호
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

/// 장면 본문의 `transition`을 푼다. 없으면 None. 오류 문장은 `transition`으로 시작한다.
pub fn parse(body: &Value) -> Result<Option<Transition>, String> {
    let Some(v) = body.get("transition") else {
        return Ok(None);
    };
    if !v.is_object() {
        return Err(format!(
            "transition은 {{\"type\": …, \"dur\": …}} 객체여야 합니다 (현재: {v})"
        ));
    }
    let raw: Raw = serde_json::from_value(v.clone())
        .map_err(|e| format!("transition: {e} (type은 dissolve, dip_black, dip_white, zoom, slide, glitch, page, book 중 하나, 필드는 type·dur·part)"))?;
    let (def, max) = match raw.kind {
        TransitionKind::Book => (crate::book::BOOK_DUR, BOOK_MAX_DUR),
        TransitionKind::Page => (crate::book::PAGE_DUR, MAX_DUR),
        _ => (DEFAULT_DUR, MAX_DUR),
    };
    let dur = raw.dur.unwrap_or(def);
    if !(dur.is_finite() && dur > 0.0 && dur <= max) {
        return Err(format!(
            "transition.dur {dur}는 0보다 크고 {max}초 이하여야 합니다"
        ));
    }
    if raw.part.is_some() && raw.kind != TransitionKind::Book {
        return Err("transition.part는 type이 book일 때만 쓸 수 있습니다".into());
    }
    Ok(Some(Transition {
        kind: raw.kind,
        dur,
        part: raw.part,
    }))
}

/// 장면마다 쓸 전환. 장면 `transition`이 없으면 테마 `[book].default_transition`(첫 장면 제외).
/// book의 `part`가 없으면 회차 안 book 순서 + 1로 채운다.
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

/// 시각 t에 섞을 두 장면과 진행도(0–1, 경계에서 0.5)
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Blend {
    pub from: usize,
    pub to: usize,
    pub u: f32,
    pub kind: TransitionKind,
}

/// 경계 `i`(장면 i의 시작)의 창 반쪽 길이. 전환이 없으면 None.
fn half(i: usize, spans: &[(f32, f32)], trans: &[Option<Transition>]) -> Option<f32> {
    if i == 0 || i >= spans.len() {
        return None;
    }
    let tr = trans.get(i).copied().flatten()?;
    let (a, b) = (spans[i - 1], spans[i]);
    let h = (tr.dur / 2.0).min((a.1 - a.0) / 2.0).min((b.1 - b.0) / 2.0);
    (h > 0.0).then_some(h)
}

/// 전환 창마다 (들어오는 장면 번호, 창 시작, 창 길이, 전환). 효과음을 놓을 때 쓴다.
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

/// 시각 t가 어느 전환 창 안이면 섞을 장면과 진행도. 창 밖이면 None.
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

/// `a`를 `b` 쪽으로 k(0–1)만큼 섞는다(RGBA 바이트, 둘 다 불투명 프리멀티플라이드).
pub fn mix_into(a: &mut [u8], b: &[u8], k: f32) {
    let k = (k.clamp(0.0, 1.0) * 256.0).round() as u32;
    let j = 256 - k;
    for (x, y) in a.iter_mut().zip(b) {
        *x = ((*x as u32 * j + *y as u32 * k + 128) >> 8) as u8;
    }
}

/// `a`를 단색 `c`(0 검정, 255 흰색) 쪽으로 k(0–1)만큼 섞는다. 알파는 그대로.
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

/// 글리치: 세기 `k`(0–1)만큼 RGB를 가로로 나누고 몇몇 가로 띠를 어긋나게 민다. `seed`(프레임 번호)가 무늬를 바꾼다.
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
