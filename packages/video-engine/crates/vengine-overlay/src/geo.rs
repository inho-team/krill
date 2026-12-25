use crate::MIN_PX;

/// 16:9에서 자막 띠 위로 비우는 높이(px, 1080 기준). 아래쪽 항목의 아래 끝이 이보다 위에 온다.
pub(crate) const CAPTION_CLEAR: f32 = 250.0;
pub(crate) const TALL_BOTTOM_CLEAR: f32 = 200.0;

/// 0–1 좌표를 화면 px로 바꾸는 규칙(16:9는 화면 그대로, 9:16은 가상 16:9 캔버스)
#[derive(Clone, Copy)]
pub(crate) struct Geo {
    pub(crate) w: f32,
    pub(crate) h: f32,
    pub(crate) tall: bool,
    /// 화면 가장자리 항목의 배율(min(w, h) / 1080)
    pub(crate) s: f32,
    /// 가상 캔버스 → 화면 배율과 왼쪽 위
    pub(crate) k: f32,
    pub(crate) ox: f32,
    pub(crate) oy: f32,
    pub(crate) vw: f32,
    pub(crate) vh: f32,
}

impl Geo {
    pub(crate) fn new(size: (u32, u32)) -> Geo {
        let (w, h) = (size.0 as f32, size.1 as f32);
        let s = w.min(h) / 1080.0;
        if w < h {
            let k = (w - 2.0 * 80.0 * s) / 1920.0;
            let (vw, vh) = (1920.0 * k, 1080.0 * k);
            Geo {
                w,
                h,
                tall: true,
                s,
                k,
                ox: 80.0 * s,
                oy: h * 0.44 - vh / 2.0,
                vw,
                vh,
            }
        } else {
            Geo {
                w,
                h,
                tall: false,
                s,
                k: h / 1080.0,
                ox: 0.0,
                oy: 0.0,
                vw: w,
                vh: h,
            }
        }
    }

    pub(crate) fn pt(&self, x: f32, y: f32) -> (f32, f32) {
        (self.ox + x * self.vw, self.oy + y * self.vh)
    }

    /// 가상 캔버스 위 글자 크기(1080p 기준 px) → 화면 px(9:16은 28px 하한)
    pub(crate) fn vpx(&self, px: f32) -> f32 {
        if self.tall {
            (px * self.k).max(MIN_PX * self.s)
        } else {
            px * self.k
        }
    }

    /// 가상 캔버스 위 길이(1080 기준 px) → 화면 px
    pub(crate) fn vlen(&self, v: f32) -> f32 {
        v * self.k
    }

    /// 아래쪽 가장자리 항목의 아래 끝(16:9: 자막 띠 위, 9:16: 아래에서 200px)
    pub(crate) fn bottom_edge(&self) -> f32 {
        if self.tall {
            self.h - TALL_BOTTOM_CLEAR * self.s
        } else {
            self.h - CAPTION_CLEAR * self.s
        }
    }

    pub(crate) fn side_margin(&self) -> f32 {
        if self.tall {
            64.0 * self.s
        } else {
            96.0 * self.s
        }
    }
}
