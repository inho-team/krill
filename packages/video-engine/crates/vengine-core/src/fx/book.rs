use std::path::Path;

use tiny_skia::{
    Color, FilterQuality, Paint, PathBuilder, Pixmap, PixmapPaint, Rect, Stroke, Transform,
};

use crate::effects::ease;
use crate::theme::Theme;

/// Default length of a book swap (seconds). The sound effect (`book_sound`) is made for this length.
pub const BOOK_DUR: f32 = 3.2;
/// Default length of a page turn (seconds)
pub const PAGE_DUR: f32 = 0.9;

/// Cover leather color that changes per part (a multiply color). Cycles from part 1.
const COVERS: [[f32; 3]; 6] = [
    [0.16, 0.34, 0.25],
    [0.45, 0.13, 0.12],
    [0.13, 0.20, 0.38],
    [0.40, 0.26, 0.13],
    [0.12, 0.30, 0.32],
    [0.30, 0.15, 0.30],
];

/// Image materials for the transitions. Prepared in advance at the frame size.
pub struct BookAssets {
    /// Frame-size paper (page backs, blank pages)
    pub paper: Option<Pixmap>,
    /// Frame-size desk
    pub desk: Option<Pixmap>,
    /// Leather grain (gray, 128 is the middle). Stretched to the cover size.
    pub leather: Option<Pixmap>,
    /// Logo painted in gold leaf (alpha = the dark parts of the logo)
    pub logo_gold: Option<Pixmap>,
}

impl BookAssets {
    /// Loads the theme's book transition materials at the screen size.
    pub fn load(theme: &Theme, size: (u32, u32)) -> BookAssets {
        let b = &theme.book;
        let paper = b.paper.as_deref().and_then(|p| load_png_cover(p, size));
        let desk = b.desk.as_deref().and_then(|p| load_png_cover(p, size));
        let leather = b.leather.as_deref().and_then(|p| Pixmap::load_png(p).ok());
        let logo_gold = theme
            .signature
            .logo
            .as_deref()
            .and_then(|p| Pixmap::load_png(p).ok())
            .map(|l| gold_logo(&l, theme.color.accent));
        BookAssets {
            paper,
            desk,
            leather,
            logo_gold,
        }
    }
}

/// Reads a PNG and scales it to cover `size` (cropped at the center).
pub fn load_png_cover(path: &Path, size: (u32, u32)) -> Option<Pixmap> {
    let src = Pixmap::load_png(path).ok()?;
    let mut out = Pixmap::new(size.0, size.1)?;
    let k = (size.0 as f32 / src.width() as f32).max(size.1 as f32 / src.height() as f32);
    let (dx, dy) = (
        (size.0 as f32 - src.width() as f32 * k) / 2.0,
        (size.1 as f32 - src.height() as f32 * k) / 2.0,
    );
    let paint = PixmapPaint {
        quality: FilterQuality::Bicubic,
        ..PixmapPaint::default()
    };
    out.draw_pixmap(
        0,
        0,
        src.as_ref(),
        &paint,
        Transform::from_row(k, 0.0, 0.0, k, dx, dy),
        None,
    );
    Some(out)
}

/// Keeps only the dark strokes of the logo and paints them gold (the paper background becomes transparent).
fn gold_logo(logo: &Pixmap, gold: [u8; 4]) -> Pixmap {
    let mut out = logo.clone();
    for p in out.data_mut().chunks_exact_mut(4) {
        let a = p[3] as f32 / 255.0;
        if a <= 0.0 {
            continue;
        }
        let (r, g, b) = (p[0] as f32 / a, p[1] as f32 / a, p[2] as f32 / a);
        let l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0;
        let ink = ((0.82 - l) / 0.5).clamp(0.0, 1.0) * a;
        for (k, c) in p[..3].iter_mut().enumerate() {
            *c = (gold[k] as f32 * ink) as u8;
        }
        p[3] = (255.0 * ink) as u8;
    }
    out
}

fn px(pm: &Pixmap, x: i32, y: i32) -> [u8; 4] {
    let (w, h) = (pm.width() as i32, pm.height() as i32);
    let (x, y) = (x.clamp(0, w - 1), y.clamp(0, h - 1));
    let i = ((y * w + x) * 4) as usize;
    let d = pm.data();
    [d[i], d[i + 1], d[i + 2], d[i + 3]]
}

/// Page turn. `u` goes 0→1. `out` has the same size as A and B.
pub fn page_turn(out: &mut Pixmap, a: &Pixmap, b: &Pixmap, assets: &BookAssets, u: f32) {
    let (w, h) = (out.width() as f32, out.height() as f32);
    let s = w.min(h) / 1080.0;
    let ang: f32 = 0.30;
    let (nx, ny) = (ang.cos(), ang.sin());
    let dot = |x: f32, y: f32| x * nx + y * ny;
    let c_max = dot(w, h) + 4.0;
    let c_min = dot(0.0, 0.0) - 0.08 * w;
    let e = ease(u.clamp(0.0, 1.0));
    let c = c_max + (c_min - c_max) * e;
    let span = (c_max - c_min).max(1.0);
    let shadow_k = 60.0 * s;
    let (iw, ih) = (out.width() as usize, out.height() as usize);
    let paper = assets.paper.as_ref();
    let od = out.data_mut();
    for y in 0..ih {
        for x in 0..iw {
            let (fx, fy) = (x as f32 + 0.5, y as f32 + 0.5);
            let d = dot(fx, fy);
            let i = (y * iw + x) * 4;
            let col: [f32; 3];
            if d > c {
                let p = px(b, x as i32, y as i32);
                let sh = 1.0 - 0.55 * (-(d - c) / shadow_k).exp();
                col = [p[0] as f32 * sh, p[1] as f32 * sh, p[2] as f32 * sh];
            } else {
                let k = 2.0 * (c - d);
                let (rx, ry) = (fx + k * nx, fy + k * ny);
                if rx >= 0.0 && rx < w && ry >= 0.0 && ry < h {
                    let pp = paper
                        .map(|p| px(p, x as i32, y as i32))
                        .unwrap_or([236, 224, 198, 255]);
                    let bleed = px(a, rx as i32, ry as i32);
                    let dist = (c - d) / span;
                    let light = (0.80 + 0.22 * (dist * 6.0).min(1.0))
                        * (1.0 - 0.35 * (-(c - d) / (10.0 * s)).exp());
                    col = [
                        (pp[0] as f32 * 0.9 + bleed[0] as f32 * 0.1) * light,
                        (pp[1] as f32 * 0.9 + bleed[1] as f32 * 0.1) * light,
                        (pp[2] as f32 * 0.9 + bleed[2] as f32 * 0.1) * light,
                    ];
                } else {
                    let p = px(a, x as i32, y as i32);
                    col = [p[0] as f32, p[1] as f32, p[2] as f32];
                }
            }
            od[i] = col[0].clamp(0.0, 255.0) as u8;
            od[i + 1] = col[1].clamp(0.0, 255.0) as u8;
            od[i + 2] = col[2].clamp(0.0, 255.0) as u8;
            od[i + 3] = 255;
        }
    }
}

fn rect(x: f32, y: f32, w: f32, h: f32) -> Option<Rect> {
    Rect::from_xywh(x, y, w.max(0.5), h.max(0.5))
}

fn fill(pm: &mut Pixmap, r: Option<Rect>, c: [u8; 3], a: f32, tf: Transform) {
    if let Some(r) = r {
        let mut p = Paint::default();
        p.set_color(Color::from_rgba8(
            c[0],
            c[1],
            c[2],
            (255.0 * a.clamp(0.0, 1.0)) as u8,
        ));
        p.anti_alias = true;
        pm.fill_rect(r, &p, tf, None);
    }
}

/// Soft shadow: layers translucent rectangles of growing size.
fn soft_shadow(
    pm: &mut Pixmap,
    (x, y, w, h): (f32, f32, f32, f32),
    spread: f32,
    a: f32,
    tf: Transform,
) {
    for i in 0..8 {
        let g = spread * (i as f32 + 1.0) / 8.0;
        fill(
            pm,
            rect(
                x - g * 0.5 + spread * 0.3,
                y - g * 0.3 + spread * 0.5,
                w + g,
                h + g,
            ),
            [0, 0, 0],
            a / 8.0,
            tf,
        );
    }
}

/// Makes one leather cover (including the front art).
fn cover_art(
    assets: &BookAssets,
    cw: u32,
    ch: u32,
    part: u32,
    gold: [u8; 4],
    s: f32,
) -> Option<Pixmap> {
    let mut pm = Pixmap::new(cw.max(1), ch.max(1))?;
    let tint = COVERS[(part as usize + COVERS.len() - 1) % COVERS.len()];
    match &assets.leather {
        Some(le) => {
            let mut tmp = Pixmap::new(cw, ch)?;
            let k = (cw as f32 / le.width() as f32).max(ch as f32 / le.height() as f32);
            tmp.draw_pixmap(
                0,
                0,
                le.as_ref(),
                &PixmapPaint {
                    quality: FilterQuality::Bilinear,
                    ..Default::default()
                },
                Transform::from_scale(k, k),
                None,
            );
            for (o, l) in pm
                .data_mut()
                .chunks_exact_mut(4)
                .zip(tmp.data().chunks_exact(4))
            {
                let v = l[0] as f32 / 128.0;
                for k in 0..3 {
                    o[k] = (255.0 * tint[k] * v).clamp(0.0, 255.0) as u8;
                }
                o[3] = 255;
            }
        }
        None => pm.fill(Color::from_rgba8(
            (255.0 * tint[0]) as u8,
            (255.0 * tint[1]) as u8,
            (255.0 * tint[2]) as u8,
            255,
        )),
    }
    let (fw, fh) = (cw as f32, ch as f32);
    for i in 0..6 {
        let g = 3.0 * s * i as f32;
        if let Some(r) = rect(g, g, fw - 2.0 * g, fh - 2.0 * g) {
            let mut pb = PathBuilder::new();
            pb.push_rect(r);
            if let Some(path) = pb.finish() {
                let mut p = Paint::default();
                p.set_color(Color::from_rgba8(0, 0, 0, 22));
                pm.stroke_path(
                    &path,
                    &p,
                    &Stroke {
                        width: 3.0 * s,
                        ..Default::default()
                    },
                    Transform::identity(),
                    None,
                );
            }
        }
    }
    let gc = Color::from_rgba8(gold[0], gold[1], gold[2], 235);
    let mut gp = Paint::default();
    gp.set_color(gc);
    gp.anti_alias = true;
    for (inset, wd) in [(0.06, 3.0), (0.08, 1.5)] {
        let g = fw.min(fh) * inset;
        if let Some(r) = rect(g, g, fw - 2.0 * g, fh - 2.0 * g) {
            let mut pb = PathBuilder::new();
            pb.push_rect(r);
            if let Some(path) = pb.finish() {
                pm.stroke_path(
                    &path,
                    &gp,
                    &Stroke {
                        width: wd * s,
                        ..Default::default()
                    },
                    Transform::identity(),
                    None,
                );
            }
        }
    }
    if let Some(logo) = &assets.logo_gold {
        let lh = fh * 0.46;
        let k = lh / logo.height() as f32;
        let lx = (fw - logo.width() as f32 * k) / 2.0;
        pm.draw_pixmap(
            0,
            0,
            logo.as_ref(),
            &PixmapPaint {
                quality: FilterQuality::Bicubic,
                ..Default::default()
            },
            Transform::from_row(k, 0.0, 0.0, k, lx, fh * 0.14),
            None,
        );
    }
    if part > 0 {
        roman(&mut pm, part, fw / 2.0, fh * 0.76, fh * 0.12, gold, s);
    }
    Some(pm)
}

/// Draws Roman numerals in gold leaf strokes (I, V, X; 1–39).
fn roman(pm: &mut Pixmap, n: u32, cx: f32, cy: f32, hgt: f32, gold: [u8; 4], s: f32) {
    let mut letters = String::new();
    let mut n = n.clamp(1, 39);
    while n >= 10 {
        letters.push('X');
        n -= 10;
    }
    let ones = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
    letters.push_str(ones[n as usize]);
    let lw = |c: char| if c == 'I' { 0.28 } else { 0.62 };
    let gap = 0.12 * hgt;
    let total: f32 = letters.chars().map(|c| lw(c) * hgt).sum::<f32>()
        + gap * (letters.len().saturating_sub(1)) as f32;
    let mut x = cx - total / 2.0;
    let (top, bot) = (cy - hgt / 2.0, cy + hgt / 2.0);
    let mut pb = PathBuilder::new();
    for c in letters.chars() {
        let wd = lw(c) * hgt;
        let mid = x + wd / 2.0;
        match c {
            'I' => {
                pb.move_to(mid, top);
                pb.line_to(mid, bot);
            }
            'V' => {
                pb.move_to(x, top);
                pb.line_to(mid, bot);
                pb.line_to(x + wd, top);
            }
            _ => {
                pb.move_to(x, top);
                pb.line_to(x + wd, bot);
                pb.move_to(x + wd, top);
                pb.line_to(x, bot);
            }
        }
        pb.move_to(x - 0.04 * hgt, top);
        pb.line_to(x + wd + 0.04 * hgt, top);
        pb.move_to(x - 0.04 * hgt, bot);
        pb.line_to(x + wd + 0.04 * hgt, bot);
        x += wd + gap;
    }
    if let Some(path) = pb.finish() {
        let mut p = Paint::default();
        p.set_color(Color::from_rgba8(gold[0], gold[1], gold[2], 240));
        p.anti_alias = true;
        let st = Stroke {
            width: (0.09 * hgt).max(2.0 * s),
            line_cap: tiny_skia::LineCap::Butt,
            ..Default::default()
        };
        pm.stroke_path(&path, &p, &st, Transform::identity(), None);
    }
}

/// Draws a scene image (`img`, frame size) into the rectangle `(x, y, w, h)` at horizontal scale `sx` (1 = as is, 0 = flat).
/// Shrinks around the left edge when `left_hinge` is set, otherwise around the right edge.
fn draw_scaled(
    out: &mut Pixmap,
    img: &Pixmap,
    (x, y, w, h): (f32, f32, f32, f32),
    sx: f32,
    hinge_left: bool,
    base: Transform,
    shade: f32,
) {
    let kx = w / img.width() as f32 * sx;
    let ky = h / img.height() as f32;
    let ox = if hinge_left { x } else { x + w * (1.0 - sx) };
    let tf = base.pre_concat(Transform::from_row(kx, 0.0, 0.0, ky, ox, y));
    out.draw_pixmap(
        0,
        0,
        img.as_ref(),
        &PixmapPaint {
            quality: FilterQuality::Bilinear,
            ..Default::default()
        },
        tf,
        None,
    );
    if shade > 0.0 {
        fill(out, rect(ox, y, w * sx, h), [0, 0, 0], shade, base);
    }
}

/// Book swap. `part` is the part number of the incoming book (from part 2). `u` goes 0→1.
pub fn book_swap(
    out: &mut Pixmap,
    a: &Pixmap,
    b: &Pixmap,
    assets: &BookAssets,
    theme: &Theme,
    part: u32,
    u: f32,
) {
    let (w, h) = (out.width() as f32, out.height() as f32);
    let s = w.min(h) / 1080.0;
    let t = u.clamp(0.0, 1.0) * BOOK_DUR;
    let ph_ = |a0: f32, a1: f32| ease(((t - a0) / (a1 - a0)).clamp(0.0, 1.0));
    match &assets.desk {
        Some(d) => out.data_mut().copy_from_slice(d.data()),
        None => out.fill(Color::from_rgba8(70, 44, 28, 255)),
    }
    let k = 0.42;
    let (pw, ph) = (w * k, h * k);
    let (cx, cy) = (w / 2.0, h / 2.0 + 8.0 * s);
    let (rx, ry) = (cx, cy - ph / 2.0);
    let m = 12.0 * s;
    let gold = theme.color.accent;
    let blank =
        |out: &mut Pixmap, x: f32, y: f32, ww: f32, hh: f32, tf: Transform| match &assets.paper {
            Some(p) => {
                let tfp = tf.pre_concat(Transform::from_row(
                    ww / p.width() as f32,
                    0.0,
                    0.0,
                    hh / p.height() as f32,
                    x,
                    y,
                ));
                out.draw_pixmap(
                    0,
                    0,
                    p.as_ref(),
                    &PixmapPaint {
                        quality: FilterQuality::Bilinear,
                        ..Default::default()
                    },
                    tfp,
                    None,
                );
            }
            None => fill(out, rect(x, y, ww, hh), [236, 224, 198], 1.0, tf),
        };
    let cover_px = |part: u32| {
        cover_art(
            assets,
            (pw + m) as u32,
            (ph + 2.0 * m) as u32,
            part,
            gold,
            s,
        )
    };
    let stack = |out: &mut Pixmap, x: f32, y: f32, ww: f32, hh: f32, right: bool, tf: Transform| {
        for i in 1..=4 {
            let o = i as f32 * 2.2 * s;
            let xx = if right { x + o * 0.6 } else { x - o * 0.6 };
            fill(
                out,
                rect(xx, y + o, ww, hh),
                [214 - i as u8 * 8, 200 - i as u8 * 8, 174 - i as u8 * 8],
                1.0,
                tf,
            );
        }
    };

    if t < 0.95 {
        let z = ph_(0.0, 0.45);
        let open_book = |out: &mut Pixmap| {
            soft_shadow(
                out,
                (cx - pw - m, ry - m, 2.0 * (pw + m), ph + 2.0 * m),
                40.0 * s,
                0.55,
                Transform::identity(),
            );
            let cv = COVERS[(part as usize + 2 * COVERS.len() - 2) % COVERS.len()];
            let cc = [
                (cv[0] * 255.0) as u8,
                (cv[1] * 255.0) as u8,
                (cv[2] * 255.0) as u8,
            ];
            fill(
                out,
                rect(cx - pw - m, ry - m, 2.0 * (pw + m), ph + 2.0 * m),
                cc,
                1.0,
                Transform::identity(),
            );
            stack(out, cx - pw, ry, pw, ph, false, Transform::identity());
            stack(out, rx, ry, pw, ph, true, Transform::identity());
        };
        if z < 1.0 {
            open_book(out);
            blank(out, cx - pw, ry, pw, ph, Transform::identity());
            let (x0, y0, w0, h0) = (0.0, 0.0, w, h);
            let (x1, y1, w1, h1) = (rx, ry, pw, ph);
            let l = |p: f32, q: f32| p + (q - p) * z;
            draw_scaled(
                out,
                a,
                (l(x0, x1), l(y0, y1), l(w0, w1), l(h0, h1)),
                1.0,
                true,
                Transform::identity(),
                0.0,
            );
        } else {
            let th = ph_(0.45, 0.95) * std::f32::consts::PI;
            open_book(out);
            draw_scaled(
                out,
                a,
                (rx, ry, pw, ph),
                1.0,
                true,
                Transform::identity(),
                0.0,
            );
            let cs = th.cos();
            let lift = 1.0 + 0.06 * th.sin();
            let base = Transform::from_row(1.0, 0.0, 0.0, lift, 0.0, cy * (1.0 - lift));
            fill(
                out,
                rect(rx, ry, pw, ph),
                [0, 0, 0],
                0.45 * (th / std::f32::consts::PI),
                Transform::identity(),
            );
            if cs > 0.0 {
                fill(
                    out,
                    rect(cx - pw - m, ry - m, pw + m, ph + 2.0 * m),
                    [40, 28, 18],
                    0.25,
                    Transform::identity(),
                );
                blank(out, cx - pw * cs, ry, pw * cs, ph, base);
                fill(
                    out,
                    rect(cx - pw * cs, ry, pw * cs, ph),
                    [0, 0, 0],
                    0.25 * (1.0 - cs),
                    base,
                );
            } else if let Some(cv) = cover_px(part.saturating_sub(1)) {
                let sx = -cs;
                draw_scaled(
                    out,
                    &cv,
                    (rx - m * 0.0, ry - m, pw + m, ph + 2.0 * m),
                    sx,
                    true,
                    base,
                    0.35 * (1.0 - sx),
                );
            }
        }
    } else if t < 1.95 {
        let out_p = ph_(0.95, 1.45);
        let in_p = ((t - 1.25) / 0.6).clamp(0.0, 1.0);
        let settle = if in_p < 1.0 {
            1.0 - (1.0 - in_p).powi(3) * (1.0 + 2.2 * in_p)
        } else {
            1.0
        };
        let (bw, bh) = (pw + m, ph + 2.0 * m);
        if out_p < 1.0 {
            if let Some(cv) = cover_px(part.saturating_sub(1)) {
                let dx = -(rx + bw) * out_p * out_p;
                let tf = Transform::from_translate(dx, 0.0).pre_concat(Transform::from_rotate_at(
                    -4.0 * out_p,
                    rx + bw / 2.0,
                    cy,
                ));
                soft_shadow(out, (rx, ry - m, bw, bh), 34.0 * s, 0.5, tf);
                stack(out, rx, ry - m, bw, bh, true, tf);
                out.draw_pixmap(
                    0,
                    0,
                    cv.as_ref(),
                    &PixmapPaint {
                        quality: FilterQuality::Bilinear,
                        ..Default::default()
                    },
                    tf.pre_concat(Transform::from_translate(rx, ry - m)),
                    None,
                );
            }
        }
        if t >= 1.25 {
            if let Some(cv) = cover_px(part) {
                let dx = (w - rx) * (1.0 - settle);
                let rot = 5.0 * (1.0 - settle);
                let lift = 1.0 + 0.04 * (1.0 - in_p);
                let tf = Transform::from_translate(dx, -10.0 * s * (1.0 - in_p))
                    .pre_concat(Transform::from_rotate_at(rot, rx + bw / 2.0, cy))
                    .pre_concat(Transform::from_row(
                        lift,
                        0.0,
                        0.0,
                        lift,
                        (rx + bw / 2.0) * (1.0 - lift),
                        cy * (1.0 - lift),
                    ));
                soft_shadow(
                    out,
                    (rx, ry - m, bw, bh),
                    (34.0 + 30.0 * (1.0 - in_p)) * s,
                    0.5,
                    tf,
                );
                stack(out, rx, ry - m, bw, bh, true, tf);
                out.draw_pixmap(
                    0,
                    0,
                    cv.as_ref(),
                    &PixmapPaint {
                        quality: FilterQuality::Bilinear,
                        ..Default::default()
                    },
                    tf.pre_concat(Transform::from_translate(rx, ry - m)),
                    None,
                );
            }
        }
    } else {
        let op = ph_(1.95, 2.45);
        let z = ph_(2.45, BOOK_DUR);
        let (bw, bh) = (pw + m, ph + 2.0 * m);
        let cam = {
            let sc = 1.0 + (1.0 / k - 1.0) * z;
            let (fx, fy) = (rx + pw / 2.0, cy);
            let (tx, ty) = (
                w / 2.0 + (fx - w / 2.0) * (1.0 - z),
                h / 2.0 + (fy - h / 2.0) * (1.0 - z),
            );
            Transform::from_row(sc, 0.0, 0.0, sc, tx - fx * sc, ty - fy * sc)
        };
        let cv = COVERS[(part as usize + COVERS.len() - 1) % COVERS.len()];
        let cc = [
            (cv[0] * 255.0) as u8,
            (cv[1] * 255.0) as u8,
            (cv[2] * 255.0) as u8,
        ];
        let th = op * std::f32::consts::PI;
        let cs = th.cos();
        soft_shadow(out, (rx, ry - m, bw, bh), 34.0 * s, 0.5, cam);
        if cs < 0.0 {
            fill(
                out,
                rect(cx - pw - m, ry - m, (pw + m) * (-cs), bh),
                cc,
                1.0,
                cam.pre_concat(Transform::from_translate((pw + m) * (1.0 + cs), 0.0)),
            );
            blank(out, cx - pw * (-cs), ry, pw * (-cs), ph, cam);
        }
        fill(out, rect(rx, ry - m, bw, bh), cc, 1.0, cam);
        stack(out, rx, ry, pw, ph, true, cam);
        draw_scaled(out, b, (rx, ry, pw, ph), 1.0, true, cam, 0.0);
        if cs > 0.0 {
            fill(out, rect(rx, ry, pw, ph), [0, 0, 0], 0.4 * cs, cam);
            let lift = 1.0 + 0.06 * th.sin();
            let base = cam.pre_concat(Transform::from_row(
                1.0,
                0.0,
                0.0,
                lift,
                0.0,
                cy * (1.0 - lift),
            ));
            if let Some(cvp) = cover_px(part) {
                draw_scaled(
                    out,
                    &cvp,
                    (rx, ry - m, bw, bh),
                    cs,
                    true,
                    base,
                    0.3 * (1.0 - cs),
                );
            }
        }
        if z >= 1.0 {
            out.data_mut().copy_from_slice(b.data());
        }
    }
}
