use crate::MIN_PX;

/// Height kept clear above the subtitle band at 16:9 (px at 1080). The bottom of lower items stays above this.
pub(crate) const CAPTION_CLEAR: f32 = 250.0;
pub(crate) const TALL_BOTTOM_CLEAR: f32 = 200.0;

/// Rules for converting 0–1 coordinates to screen px (16:9 uses the screen as is, 9:16 a virtual 16:9 canvas)
#[derive(Clone, Copy)]
pub(crate) struct Geo {
    pub(crate) w: f32,
    pub(crate) h: f32,
    pub(crate) tall: bool,
    /// Scale of items at the screen edge (min(w, h) / 1080)
    pub(crate) s: f32,
    /// Scale from the virtual canvas to the screen, and its top left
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

    /// Font size on the virtual canvas (px at 1080p) → screen px (at least 28px for 9:16)
    pub(crate) fn vpx(&self, px: f32) -> f32 {
        if self.tall {
            (px * self.k).max(MIN_PX * self.s)
        } else {
            px * self.k
        }
    }

    /// Length on the virtual canvas (px at 1080) → screen px
    pub(crate) fn vlen(&self, v: f32) -> f32 {
        v * self.k
    }

    /// Bottom of items at the lower edge (16:9: above the subtitle band; 9:16: 200px from the bottom)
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
