use tiny_skia::{FillRule, Mask, PathBuilder, Pixmap, PixmapPaint, Rect, Transform};
use vengine_core::effects::{ease, prog};
use vengine_core::{DrawCtx, TextBox, Theme};
use vengine_text::{Align, Layout};

use crate::paint::{fill_rect, stroke_line};
use crate::ready::{Item, Ready, text_bottom};
use crate::{
    PLOT_BOTTOM, PLOT_TOP, TALL_CENTER_Y, TALL_TITLE_Y, TILE_GAP, TILE_MAX_H, TITLE_GAP, TITLE_Y,
};

/// 제목 첫 줄의 위 y
pub(crate) fn title_y(g: &Geo, size: (u32, u32)) -> f32 {
    if g.tall {
        size.1 as f32 * TALL_TITLE_Y
    } else {
        TITLE_Y * g.s
    }
}

/// 제목·부제(높이 목록 `heads`, 위에서부터)를 뺀 그림 영역. `lead`는 제목 앞에 비우는 높이(빡빡한 캔버스의 출처 줄).
pub(crate) fn plot_geo_h(size: (u32, u32), heads: &[f32], lead: f32, tight: bool) -> Geo {
    let g = Geo::new_fit(size, tight);
    if heads.is_empty() && lead <= 0.0 {
        return g;
    }
    let bottom = if heads.is_empty() {
        title_y(&g, size) + lead - 8.0 * g.s
    } else {
        title_y(&g, size) + lead + heads.iter().sum::<f32>() + 8.0 * g.s * (heads.len() - 1) as f32
    };
    let top = bottom + TITLE_GAP * g.s;
    g.below(top)
}

/// 그림 영역 계산에 쓰는 제목·부제 높이(steps가 있으면 모든 단계의 가장 큰 값)
pub(crate) fn heads_h(
    title: &Option<Layout>,
    subtitle: &Option<Layout>,
    states: &[(Option<Layout>, Option<Layout>)],
) -> Vec<f32> {
    if states.is_empty() {
        [title, subtitle]
            .into_iter()
            .flatten()
            .map(|l| l.height)
            .collect()
    } else {
        let tallest = |hs: Vec<f32>| hs.into_iter().reduce(f32::max);
        let titles = tallest(
            states
                .iter()
                .filter_map(|x| x.0.as_ref().map(|l| l.height))
                .collect(),
        );
        let subs = tallest(
            states
                .iter()
                .filter_map(|x| x.1.as_ref().map(|l| l.height))
                .collect(),
        );
        [titles, subs].into_iter().flatten().collect()
    }
}

/// 그릴 때의 그림 영역(prepare의 `pg`와 같은 계산)
pub(crate) fn geo_of(r: &Ready, size: (u32, u32)) -> Geo {
    plot_geo_h(size, &r.head_h, r.lead, r.tight)
}

/// 스코어보드 격자: 열·행 수, 타일 폭·높이, 왼쪽 위 타일의 x·y, 타일 사이 간격
pub(crate) struct TileGrid {
    pub(crate) cols: usize,
    pub(crate) cw: f32,
    pub(crate) ch: f32,
    pub(crate) x0: f32,
    pub(crate) y0: f32,
    pub(crate) gap: f32,
}

/// 16:9: 3개까지 한 줄, 4개는 2×2, 5–6개는 3열. 9:16: 1개는 한 열, 그 밖에는 2열.
/// 세로 범위는 제목 아래·구성 상자 8%부터 자막 띠 위(구성 상자 78%)까지이고 격자는 그 가운데에 놓인다.
pub(crate) fn tile_grid(g: &Geo, size: (u32, u32), n: usize) -> TileGrid {
    let n = n.max(1);
    let cols = if g.tall {
        if n == 1 { 1 } else { 2 }
    } else {
        match n {
            1..=3 => n,
            4 => 2,
            _ => 3,
        }
    };
    let rows = n.div_ceil(cols);
    let gap = TILE_GAP * g.s;
    let top = if g.tall {
        (size.1 as f32 * 0.16).max(g.top)
    } else {
        (g.oy + g.h * 0.08).max(g.top)
    };
    let bottom = if g.tight {
        text_bottom(g, size)
    } else {
        g.oy + g.h * 0.78
    };
    let full = g.x1 - g.x0;
    let cw = ((full - gap * (cols - 1) as f32) / cols as f32).min(if g.tall {
        f32::MAX
    } else {
        520.0 * g.s
    });
    let ch = ((bottom - top - gap * (rows - 1) as f32) / rows as f32).min(TILE_MAX_H * g.s);
    let total_w = cw * cols as f32 + gap * (cols - 1) as f32;
    let total_h = ch * rows as f32 + gap * (rows - 1) as f32;
    TileGrid {
        cols,
        cw,
        ch,
        x0: g.w / 2.0 - total_w / 2.0,
        y0: top + (bottom - top - total_h) / 2.0,
        gap,
    }
}

pub(crate) struct Geo {
    pub(crate) w: f32,
    /// 차트 구성이 놓이는 높이. 세로 화면(9:16)에서는 폭 기준 16:9 상자의 높이
    pub(crate) h: f32,
    /// 그 상자의 위쪽 y(세로 화면에서 TALL_CENTER_Y에 중심이 오도록)
    pub(crate) oy: f32,
    /// 세로 화면(9:16) 여부
    pub(crate) tall: bool,
    /// 축선이 데이터 영역 밖으로 나오는 길이(세로 화면에서는 0이라 여백 안에 머문다)
    pub(crate) axis_pad: f32,
    pub(crate) s: f32,
    pub(crate) x0: f32,
    pub(crate) x1: f32,
    pub(crate) base: f32,
    pub(crate) max_h: f32,
    /// 제목 아래 그림이 시작할 수 있는 가장 위 y(제목이 없으면 0)
    pub(crate) top: f32,
    /// 빡빡한 캔버스(`Ready::tight`)
    pub(crate) tight: bool,
}

impl Geo {
    /// 그림이 `top` 아래에서 시작하도록 구성 상자를 줄인다(아래 끝 PLOT_BOTTOM 지점은 그대로). 이미 아래면 그대로.
    pub(crate) fn below(mut self, top: f32) -> Geo {
        self.top = top;
        if top > self.oy + self.h * PLOT_TOP {
            let bottom = self.oy + self.h * PLOT_BOTTOM;
            let h = (bottom - top) / (PLOT_BOTTOM - PLOT_TOP);
            self.oy = top - h * PLOT_TOP;
            self.h = h;
            self.base = self.oy + h * 0.68;
            self.max_h = h * 0.46;
        }
        self
    }

    /// 세로 화면에서 가운데 정렬 글자 상자(폭 `w`)를 좌우 여백 안으로 밀어 넣은 중심 x. 가로 화면은 그대로.
    pub(crate) fn fit(&self, x: f32, w: f32) -> f32 {
        if self.tall {
            x.clamp(self.x0 + w / 2.0, self.x1 - w / 2.0)
        } else {
            x
        }
    }

    /// `new`과 같되 빡빡한 캔버스 표시를 달고, 세로 캔버스면 좌우 여백(80px)을 캔버스 폭 축척으로 줄인다(패널 안 세로 칸).
    pub(crate) fn new_fit(size: (u32, u32), tight: bool) -> Geo {
        let mut g = Geo::new(size);
        g.tight = tight;
        if tight && g.tall {
            let k = size.0.min(size.1) as f32 / 1080.0;
            g.s = k;
            g.x0 = 80.0 * k;
            g.x1 = g.w - 80.0 * k;
            let full = size.1 as f32;
            let bh = (full * 0.56).max(g.w * 9.0 / 16.0);
            g.h = bh;
            g.oy = full * 0.47 - bh / 2.0;
            g.base = g.oy + bh * 0.68;
            g.max_h = bh * 0.46;
        }
        g
    }

    pub(crate) fn new(size: (u32, u32)) -> Geo {
        let (w, h) = (size.0 as f32, size.1 as f32);
        if w < h {
            let bh = w * 9.0 / 16.0;
            let oy = h * TALL_CENTER_Y - bh / 2.0;
            return Geo {
                w,
                h: bh,
                oy,
                tall: true,
                axis_pad: 0.0,
                s: 1.0,
                x0: 80.0,
                x1: w - 80.0,
                base: oy + bh * 0.68,
                max_h: bh * 0.46,
                top: 0.0,
                tight: false,
            };
        }
        Geo {
            w,
            h,
            oy: 0.0,
            tall: false,
            axis_pad: 20.0 * (w.min(h) / 1080.0),
            s: w.min(h) / 1080.0,
            x0: w * 0.08,
            x1: w * 0.92,
            base: h * 0.68,
            max_h: h * 0.46,
            top: 0.0,
            tight: false,
        }
    }
}

/// 공개되지 않은 항목(at이 무한대)은 항상 0. NaN이 가드를 통과하지 않게 한다.
pub(crate) fn pr(t: f32, at: f32, dur: f32) -> f32 {
    if at.is_finite() {
        prog(t, at, at + dur)
    } else {
        0.0
    }
}

pub(crate) fn item_color(theme: &Theme, it: &Item) -> [u8; 4] {
    if it.highlight {
        theme.color.highlight
    } else {
        theme.color.ink
    }
}

pub(crate) fn max_value(items: &[Item]) -> f64 {
    let m = items.iter().map(|i| i.value).fold(0.0, f64::max);
    if m > 0.0 { m } else { 1.0 }
}

/// 확대 중인 x 범위(칸 단위, 항목 i의 중심은 i+0.5). 확대 전 [0, n], 끝나면 [from, to+1]. `u`는 0–1 진행도(ease는 안에서 건다).
pub fn zoom_window(n: usize, from: usize, to: usize, u: f32) -> (f32, f32) {
    let e = ease(u);
    (from as f32 * e, n as f32 + ((to + 1) as f32 - n as f32) * e)
}

/// 항목 i의 중심 x. `zoom`이 (from, to)이면 진행도 `u`(0–1)만큼 확대한 x 범위로 [x0, x1]에 대응시킨다.
pub fn zoom_x(i: usize, n: usize, zoom: Option<(usize, usize)>, u: f32, x0: f32, x1: f32) -> f32 {
    let (lo, hi) = match zoom {
        Some((a, b)) => zoom_window(n, a, b, u),
        None => (0.0, n as f32),
    };
    x0 + (i as f32 + 0.5 - lo) / (hi - lo) * (x1 - x0)
}

/// line·bar의 시각 t에서의 x·y 대응(확대·기준선 반영). 글자 크기는 바꾸지 않고 대응 함수만 바꾼다.
pub(crate) struct View {
    pub(crate) lo: f32,
    pub(crate) hi: f32,
    pub(crate) ylo: f64,
    pub(crate) yhi: f64,
    /// 확대가 시작됐는지(그림은 축 영역으로 자르고, 영역 밖 글자는 그리지 않는다)
    pub(crate) zooming: bool,
}

impl View {
    pub(crate) fn new(r: &Ready, t: f32) -> View {
        let n = r.items.len();
        let ylo = r.y_min.unwrap_or(0.0);
        let extra_max = r
            .extra
            .iter()
            .flat_map(|s| s.values.iter().copied())
            .fold(f64::NEG_INFINITY, f64::max);
        let max = max_value(&r.items)
            .max(extra_max)
            .max(r.baseline.as_ref().map_or(f64::NEG_INFINITY, |b| b.0));
        let mut v = View {
            lo: 0.0,
            hi: n as f32,
            ylo,
            yhi: max,
            zooming: false,
        };
        if let Some(z) = &r.zoom {
            let u = pr(t, z.at, z.dur);
            if u > 0.0 {
                (v.lo, v.hi) = zoom_window(n, z.from, z.to, u);
                let vmax = r.items[z.from..=z.to]
                    .iter()
                    .map(|i| i.value)
                    .chain(
                        r.extra
                            .iter()
                            .flat_map(|s| s.values[z.from..=z.to].iter().copied()),
                    )
                    .fold(f64::NEG_INFINITY, f64::max);
                if vmax > ylo {
                    v.yhi = max + (vmax - max) * ease(u) as f64;
                }
                v.zooming = true;
            }
        }
        v
    }
    pub(crate) fn x(&self, g: &Geo, i: usize) -> f32 {
        g.x0 + (i as f32 + 0.5 - self.lo) / (self.hi - self.lo) * (g.x1 - g.x0)
    }
    pub(crate) fn slot(&self, g: &Geo) -> f32 {
        (g.x1 - g.x0) / (self.hi - self.lo)
    }
    /// 값 v의 기준선 위 높이(px)
    pub(crate) fn h(&self, g: &Geo, v: f64) -> f32 {
        g.max_h * ((v - self.ylo) / (self.yhi - self.ylo)).max(0.0) as f32
    }
    /// 가운데 정렬 글자 상자(가운데 x, 폭 w)를 그릴지. 확대 중에는 축 영역 안에 다 들어올 때만.
    pub(crate) fn shows(&self, g: &Geo, x: f32, w: f32) -> bool {
        !self.zooming
            || (x - w / 2.0 >= g.x0 - g.axis_pad - 0.5 && x + w / 2.0 <= g.x1 + g.axis_pad + 0.5)
    }
}

/// 확대 중 그림 층을 축 영역(좌우 g.x0−axis_pad ~ g.x1+axis_pad)으로 잘라 얹는다.
pub(crate) fn clip_onto(pm: &mut Pixmap, layer: &Pixmap, g: &Geo) {
    let Some(mut mask) = Mask::new(pm.width(), pm.height()) else {
        return;
    };
    if let Some(rect) = Rect::from_ltrb(
        g.x0 - g.axis_pad,
        0.0,
        g.x1 + g.axis_pad,
        pm.height() as f32,
    ) {
        mask.fill_path(
            &PathBuilder::from_rect(rect),
            FillRule::Winding,
            false,
            Transform::identity(),
        );
    }
    pm.draw_pixmap(
        0,
        0,
        layer.as_ref(),
        &PixmapPaint::default(),
        Transform::identity(),
        Some(&mask),
    );
}

/// 기준선이 0이 아님을 알리는 축 끊김 표시(축 왼쪽 끝의 빗금 두 개)
pub(crate) fn axis_break(pm: &mut Pixmap, g: &Geo, ctx: &DrawCtx) {
    let c = &ctx.theme.color;
    let (x, y) = (g.x0 - g.axis_pad + 18.0 * g.s, g.base + 1.5 * g.s);
    fill_rect(
        pm,
        x - 2.0 * g.s,
        g.base - 1.0,
        14.0 * g.s,
        5.0 * g.s,
        c.bg,
        1.0,
    );
    for dx in [0.0, 10.0 * g.s] {
        stroke_line(
            pm,
            (x + dx - 5.0 * g.s, y + 11.0 * g.s),
            (x + dx + 5.0 * g.s, y - 11.0 * g.s),
            3.0 * g.s,
            c.muted,
        );
    }
}

pub(crate) fn axis(pm: &mut Pixmap, r: &Ready, ctx: &DrawCtx, g: &Geo) {
    fill_rect(
        pm,
        g.x0 - g.axis_pad,
        g.base,
        g.x1 - g.x0 + 2.0 * g.axis_pad,
        3.0 * g.s,
        ctx.theme.color.muted,
        0.8,
    );
    if r.y_min.is_some() {
        axis_break(pm, g, ctx);
    }
}

/// 값 글자를 남기는 우선순위: 강조, 큰 값, 뒤 항목 순
pub(crate) fn priority(r: &Ready) -> Vec<usize> {
    let mut order: Vec<usize> = (0..r.items.len()).collect();
    order.sort_by(|&a, &b| {
        let (x, y) = (&r.items[a], &r.items[b]);
        y.highlight
            .cmp(&x.highlight)
            .then(y.value.total_cmp(&x.value))
            .then(b.cmp(&a))
    });
    order
}

/// 빡빡한 캔버스에서 가운데 정렬 글자(폭 `w`)가 캔버스 밖으로 나가지 않게 가운데 x를 밀어 넣는다. 그 밖에는 그대로.
pub(crate) fn edge_fit(g: &Geo, x: f32, w: f32) -> f32 {
    if g.tight {
        x.clamp(
            w / 2.0 + 4.0 * g.s,
            (g.w - w / 2.0 - 4.0 * g.s).max(w / 2.0),
        )
    } else {
        x
    }
}

/// 미뤄 그리는 가운데 정렬 글자: (글자, 가운데 x, 위 y, 불투명도)
pub(crate) type Pending<'a> = Vec<(&'a Layout, f32, f32, f32)>;

pub(crate) fn draw_pending(
    pm: &mut Pixmap,
    r: &Ready,
    v: &View,
    g: &Geo,
    texts: Pending,
    log: &mut Vec<TextBox>,
) {
    for (l, x, y, a) in texts {
        if v.shows(g, x, l.width) {
            log.push(r.te.draw(pm, l, x, y, Align::Center, a, 0.0));
        }
    }
}
