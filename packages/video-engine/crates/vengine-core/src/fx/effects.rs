use noise::{NoiseFn, Perlin};
use tiny_skia::Pixmap;

/// 진행률 u에 가감속을 적용한다.
pub fn ease(u: f32) -> f32 {
    let u = u.clamp(0.0, 1.0);
    if u < 0.5 {
        4.0 * u * u * u
    } else {
        1.0 - (-2.0 * u + 2.0).powi(3) / 2.0
    }
}

/// 진행률 u에 끝점을 살짝 넘었다 돌아오는 보간을 적용한다.
pub fn ease_out_back(u: f32) -> f32 {
    let u = u.clamp(0.0, 1.0);
    let c1 = 1.70158;
    let c3 = c1 + 1.0;
    1.0 + c3 * (u - 1.0).powi(3) + c1 * (u - 1.0).powi(2)
}

/// t가 [a,b] 구간에서 0→1로 가는 진행도
pub fn prog(t: f32, a: f32, b: f32) -> f32 {
    ((t - a) / (b - a)).clamp(0.0, 1.0)
}

/// 페이드 인/아웃 알파
pub fn window(t: f32, a: f32, b: f32, f: f32) -> f32 {
    prog(t, a, a + f).min(1.0 - prog(t, b - f, b))
}

/// 화면 pm의 2×2 픽셀마다 프레임 번호 frame으로 정한 노이즈를 진폭 amp로 더한다.
pub fn grain(pm: &mut Pixmap, frame: u32, amp: f32) {
    const CELL_PX: usize = 2;
    const RGBA_BYTES: usize = 4;
    let width_px = pm.width() as usize;
    let row_bytes = width_px * RGBA_BYTES;
    let cell_stride = width_px / CELL_PX;
    let frame_seed = frame.wrapping_mul(0x85EB_CA77);
    for (y, rows) in pm.data_mut().chunks_mut(CELL_PX * row_bytes).enumerate() {
        let (top, bottom) = rows.split_at_mut(row_bytes);
        let mut lower_cells = bottom.chunks_mut(CELL_PX * RGBA_BYTES);
        for (x, upper) in top.chunks_mut(CELL_PX * RGBA_BYTES).enumerate() {
            let cell = (y * cell_stride + x) as u32;
            let mut h = cell.wrapping_mul(0x9E37_79B1) ^ frame_seed;
            h ^= h >> 15;
            h = h.wrapping_mul(0x2C1B_3C6D);
            h ^= h >> 12;
            h = h.wrapping_mul(0x297A_2D39);
            h ^= h >> 15;
            let noise = (h as f32 / u32::MAX as f32 - 0.5) * 2.0 * amp;
            for row in [upper, lower_cells.next().unwrap_or_default()] {
                for pixel in row.as_chunks_mut::<RGBA_BYTES>().0 {
                    let alpha = pixel[3];
                    *pixel = pixel.map(|channel| (channel as f32 + noise) as u8);
                    pixel[3] = alpha;
                }
            }
        }
    }
}

/// 카메라 흔들림. 저주파 Perlin 노이즈로 약 2px 움직인 (dx, dy)를 px로 돌려준다.
pub fn shake(t: f32) -> (f32, f32) {
    let p = Perlin::new(7);
    let t = t as f64 * 0.7;
    (
        (p.get([t, 0.3]) * 2.4) as f32,
        (p.get([t, 5.1]) * 1.8) as f32,
    )
}

/// 화면 크기 size와 글자 높이 text_h로 출처의 기준 좌표와 오른쪽 정렬 여부를 구한다.
pub fn source_anchor(size: (u32, u32), text_h: f32) -> (f32, f32, bool) {
    let (w, h) = (size.0 as f32, size.1 as f32);
    let s = w.min(h) / 1080.0;
    if w < h {
        (80.0 * s, h - 80.0 * s - text_h, false)
    } else {
        (w - 96.0 * s, 36.0 * s, true)
    }
}

/// `until` 뒤 퇴장 페이드 기본 길이(초). 지도 라벨·board 항목·오버레이가 함께 쓴다.
pub const EXIT_FADE: f32 = 0.4;

/// 등장·퇴장 공통 알파: `at`부터 `fade_in`초 동안 0→1, `until`이 있으면 그 시각부터 `fade_out`초 동안 1→0.
/// `fade_in`이 0이면 `at`에서 바로 1이다.
pub fn presence(t: f32, at: f32, fade_in: f32, until: Option<f32>, fade_out: f32) -> f32 {
    let up = if fade_in > 0.0 {
        prog(t, at, at + fade_in)
    } else if t >= at {
        1.0
    } else {
        0.0
    };
    up * exit_alpha(t, until, fade_out)
}

/// 퇴장 알파만: `until`이 없으면 1, 있으면 그 시각부터 `fade_out`초 동안 1→0.
pub fn exit_alpha(t: f32, until: Option<f32>, fade_out: f32) -> f32 {
    match until {
        Some(u) if fade_out > 0.0 => 1.0 - prog(t, u, u + fade_out),
        Some(u) => {
            if t >= u {
                0.0
            } else {
                1.0
            }
        }
        None => 1.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 기존 픽셀별 계산으로 화면 pm에 프레임 번호 frame과 진폭 amp에 따른 그레인을 더한다.
    fn reference_grain(pm: &mut Pixmap, frame: u32, amp: f32) {
        let w = pm.width() as usize;
        for (i, px) in pm.data_mut().chunks_exact_mut(4).enumerate() {
            let cell = ((i / w) / 2 * (w / 2) + (i % w) / 2) as u32;
            let mut h = cell.wrapping_mul(0x9E37_79B1) ^ frame.wrapping_mul(0x85EB_CA77);
            h ^= h >> 15;
            h = h.wrapping_mul(0x2C1B_3C6D);
            h ^= h >> 12;
            h = h.wrapping_mul(0x297A_2D39);
            h ^= h >> 15;
            let n = (h as f32 / u32::MAX as f32 - 0.5) * 2.0 * amp;
            for c in px.iter_mut().take(3) {
                *c = (*c as f32 + n).clamp(0.0, 255.0) as u8;
            }
        }
    }

    /// 짝수·홀수 크기와 한 줄짜리 화면에서 알파를 포함한 모든 바이트를 비교한다.
    #[test]
    fn grain_matches_per_pixel_reference() {
        for (width, height) in [(1, 5), (5, 1), (4, 4), (5, 4), (4, 5), (7, 5)] {
            for (frame, amp) in [(0, 0.0), (1, 2.75), (u32::MAX, 300.0)] {
                let mut actual = Pixmap::new(width, height).unwrap();
                for (index, byte) in actual.data_mut().iter_mut().enumerate() {
                    *byte = (index * 73) as u8;
                }
                let mut expected = actual.clone();
                reference_grain(&mut expected, frame, amp);
                grain(&mut actual, frame, amp);
                assert_eq!(actual.data(), expected.data(), "{width}×{height}, {frame}");
            }
        }
    }
}
