use tiny_skia::{FillRule, Mask, PathBuilder, Pixmap, PixmapPaint, Rect, Transform};
use vengine_core::effects::{ease, prog};
use vengine_core::{DrawCtx, TextBox, Theme};
use vengine_text::{Align, Layout};

use crate::paint::{fill_rect, stroke_line};
use crate::ready::{Item, Ready, text_bottom};
use crate::{
    PLOT_BOTTOM, PLOT_TOP, TALL_CENTER_Y, TALL_TITLE_Y, TILE_GAP, TILE_MAX_H, TITLE_GAP, TITLE_Y,
};

/// Top y of the first title line
pub(crate) fn title_y(g: &Geo, size: (u32, u32)) -> f32 {
    if g.tall {
        size.1 as f32 * TALL_TITLE_Y
    } else {
        TITLE_Y * g.s
    }
}

/// Plot area without the title and subtitle (list of heights `heads`, from the top). `lead` is the height kept free before the title (the credit row on a tight canvas).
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

/// Title and subtitle heights used to compute the plot area (with steps, the largest value of all steps)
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

/// Plot area when drawing (same calculation as `pg` in prepare)
pub(crate) fn geo_of(r: &Ready, size: (u32, u32)) -> Geo {
    plot_geo_h(size, &r.head_h, r.lead, r.tight)
}

/// Scoreboard grid: columns and rows, tile width and height, x and y of the top left tile, gap between tiles
pub(crate) struct TileGrid {
    pub(crate) cols: usize,
    pub(crate) cw: f32,
    pub(crate) ch: f32,
    pub(crate) x0: f32,
    pub(crate) y0: f32,
    pub(crate) gap: f32,
}

/// 16:9: one row up to 3 tiles, 2×2 for 4, 3 columns for 5–6. 9:16: one column for 1 tile, otherwise 2 columns.
/// The vertical range is from below the title or 8% of the composition box to above the subtitle band (78% of the composition box), and the grid is placed in the middle of it.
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
    /// Height the chart composition is placed in. On portrait screens (9:16), the height of the 16:9 box based on the width
    pub(crate) h: f32,
    /// Top y of that box (so that its center is at TALL_CENTER_Y on portrait screens)
    pub(crate) oy: f32,
    /// Whether the screen is portrait (9:16)
    pub(crate) tall: bool,
    /// How far the axis line extends outside the data area (0 on portrait screens, so it stays inside the margins)
    pub(crate) axis_pad: f32,
    pub(crate) s: f32,
    pub(crate) x0: f32,
    pub(crate) x1: f32,
    pub(crate) base: f32,
    pub(crate) max_h: f32,
    /// Highest y at which the plot can start below the title (0 without a title)
    pub(crate) top: f32,
    /// Tight canvas (`Ready::tight`)
    pub(crate) tight: bool,
}

impl Geo {
    /// Shrinks the composition box so that the plot starts below `top` (the bottom end at PLOT_BOTTOM stays the same). Unchanged when it is already below.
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

    /// Center x that keeps a centered text box (width `w`) inside the left and right margins on portrait screens. Unchanged on landscape screens.
    pub(crate) fn fit(&self, x: f32, w: f32) -> f32 {
        if self.tall {
            x.clamp(self.x0 + w / 2.0, self.x1 - w / 2.0)
        } else {
            x
        }
    }

    /// Same as `new` but marks a tight canvas, and on a portrait canvas scales the left and right margins (80px) to the canvas width (tall cells inside panels).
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

/// Items that are not revealed (at is infinite) are always 0. Keeps NaN from passing the guard.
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

/// The x range while zooming (in cells; the center of item i is i+0.5). [0, n] before the zoom, [from, to+1] at the end. `u` is the progress 0–1 (the ease is applied inside).
pub fn zoom_window(n: usize, from: usize, to: usize, u: f32) -> (f32, f32) {
    let e = ease(u);
    (from as f32 * e, n as f32 + ((to + 1) as f32 - n as f32) * e)
}

/// Center x of item i. When `zoom` is (from, to), maps the x range zoomed by progress `u` (0–1) to [x0, x1].
pub fn zoom_x(i: usize, n: usize, zoom: Option<(usize, usize)>, u: f32, x0: f32, x1: f32) -> f32 {
    let (lo, hi) = match zoom {
        Some((a, b)) => zoom_window(n, a, b, u),
        None => (0.0, n as f32),
    };
    x0 + (i as f32 + 0.5 - lo) / (hi - lo) * (x1 - x0)
}

/// x and y mapping of line and bar at time t (with zoom and baseline applied). Changes only the mapping function, not the font sizes.
pub(crate) struct View {
    pub(crate) lo: f32,
    pub(crate) hi: f32,
    pub(crate) ylo: f64,
    pub(crate) yhi: f64,
    /// Whether the zoom has started (graphics are clipped to the axis area, and text outside the area is not drawn)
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
    /// Height of the value v above the baseline (px)
    pub(crate) fn h(&self, g: &Geo, v: f64) -> f32 {
        g.max_h * ((v - self.ylo) / (self.yhi - self.ylo)).max(0.0) as f32
    }
    /// Whether to draw a centered text box (center x, width w). While zooming, only when it fits entirely inside the axis area.
    pub(crate) fn shows(&self, g: &Geo, x: f32, w: f32) -> bool {
        !self.zooming
            || (x - w / 2.0 >= g.x0 - g.axis_pad - 0.5 && x + w / 2.0 <= g.x1 + g.axis_pad + 0.5)
    }
}

/// Clips the graphics layer to the axis area (from g.x0−axis_pad to g.x1+axis_pad) while zooming and places it.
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

/// Axis break mark that shows the baseline is not 0 (two slashes at the left end of the axis)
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

/// Priority for keeping value text: highlighted, then larger values, then later items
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

/// On a tight canvas, shifts the center x so that centered text (width `w`) does not leave the canvas. Otherwise unchanged.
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

/// Centered text drawn later: (text, center x, top y, opacity)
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
