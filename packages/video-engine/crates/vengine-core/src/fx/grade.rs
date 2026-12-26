use serde::Deserialize;
use tiny_skia::Pixmap;

/// Maximum blur radius (px at 1080p)
pub const BLUR_MAX: f32 = 60.0;
/// Maximum film grain strength (pixel value amplitude, 0–255). The default grain of map is 4.5.
pub const GRAIN_MAX: f32 = 30.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum GradeMode {
    /// Black and white
    Mono,
    /// Sepia (old photo)
    Sepia,
    /// Tints the brightness with `color`
    Tint,
    /// Darkens toward black
    Dim,
}

fn one() -> f32 {
    1.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Grade {
    /// Color treatment. Without it, colors stay as they are and only blur and texture apply.
    #[serde(default)]
    pub mode: Option<GradeMode>,
    /// 0–1. How much of the result is mixed with the original (for dim, how dark it gets)
    #[serde(default = "one")]
    pub strength: f32,
    /// tint color `"#RRGGBB"`
    #[serde(default)]
    pub color: Option<String>,
    /// Blur radius (px at 1080p; 0 means no blur)
    #[serde(default)]
    pub blur: f32,
    /// Darkens the edges (0–1). About 0.5 looks like archive footage; at 1 the corners are almost black.
    #[serde(default)]
    pub vignette: f32,
    /// Film grain amplitude (0–`GRAIN_MAX`, in pixel values). 6–12 looks like old film.
    #[serde(default)]
    pub grain: f32,
}

/// Converts `"#RRGGBB"` to RGB
pub fn parse_hex(s: &str) -> Option<[u8; 3]> {
    let h = s.strip_prefix('#')?;
    if h.len() != 6 || !h.is_ascii() {
        return None;
    }
    let p = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([p(0)?, p(2)?, p(4)?])
}

impl Grade {
    /// Range and format errors (human-readable messages). Empty when there are none.
    pub fn errors(&self) -> Vec<String> {
        let mut out = Vec::new();
        if !(0.0..=1.0).contains(&self.strength) {
            out.push(format!(
                "grade.strength {} must be between 0 and 1",
                self.strength
            ));
        }
        match (&self.color, self.mode) {
            (Some(c), _) if parse_hex(c).is_none() => {
                out.push(format!("grade.color \"{c}\" must be in \"#RRGGBB\" format"))
            }
            (None, Some(GradeMode::Tint)) => {
                out.push("grade.color: tint needs a color (\"#RRGGBB\")".into())
            }
            _ => {}
        }
        if !(0.0..=BLUR_MAX).contains(&self.blur) {
            out.push(format!(
                "grade.blur {} must be between 0 and {BLUR_MAX}",
                self.blur
            ));
        }
        if !(0.0..=1.0).contains(&self.vignette) {
            out.push(format!(
                "grade.vignette {} must be between 0 and 1",
                self.vignette
            ));
        }
        if !(0.0..=GRAIN_MAX).contains(&self.grain) {
            out.push(format!(
                "grade.grain {} must be between 0 and {GRAIN_MAX}",
                self.grain
            ));
        }
        out
    }

    /// Whether there is a screen texture (vignette, grain)
    pub fn has_screen(&self) -> bool {
        self.vignette > 0.0 || self.grain > 0.0
    }

    /// Applies vignette and grain to a screen-size image. Called every frame (`frame` changes the grain pattern).
    pub fn apply_screen(&self, pm: &mut Pixmap, frame: u32) {
        if self.vignette > 0.0 {
            vignette(pm, self.vignette.clamp(0.0, 1.0));
        }
        if self.grain > 0.0 {
            crate::effects::grain(pm, frame, self.grain.min(GRAIN_MAX));
        }
    }

    /// Applies to pixels. `scale` is the screen scale (min(w,h)/1080), multiplied into the blur radius.
    pub fn apply_scaled(&self, pm: &mut Pixmap, scale: f32) {
        let s = self.strength.clamp(0.0, 1.0);
        let tint = self
            .color
            .as_deref()
            .and_then(parse_hex)
            .unwrap_or([255, 255, 255]);
        if let (true, Some(mode)) = (s > 0.0, self.mode) {
            for p in pm.data_mut().chunks_exact_mut(4) {
                let (r, g, b, a) = (p[0] as f32, p[1] as f32, p[2] as f32, p[3] as f32);
                let (tr, tg, tb) = match mode {
                    GradeMode::Mono => {
                        let l = 0.299 * r + 0.587 * g + 0.114 * b;
                        (l, l, l)
                    }
                    GradeMode::Sepia => (
                        0.393 * r + 0.769 * g + 0.189 * b,
                        0.349 * r + 0.686 * g + 0.168 * b,
                        0.272 * r + 0.534 * g + 0.131 * b,
                    ),
                    GradeMode::Tint => {
                        let l = (0.299 * r + 0.587 * g + 0.114 * b) / 255.0;
                        (l * tint[0] as f32, l * tint[1] as f32, l * tint[2] as f32)
                    }
                    GradeMode::Dim => (0.0, 0.0, 0.0),
                };
                let mix = |o: f32, t: f32| (o + (t - o) * s).round().clamp(0.0, a) as u8;
                p[0] = mix(r, tr);
                p[1] = mix(g, tg);
                p[2] = mix(b, tb);
            }
        }
        let radius = (self.blur * scale).round() as usize;
        if radius > 0 {
            box_blur(pm, radius);
        }
    }

    /// Applies at the 1080p scale.
    pub fn apply(&self, pm: &mut Pixmap) {
        self.apply_scaled(pm, 1.0);
    }
}

/// Darkens the edges. Starting where the elliptical distance r from the screen center to the corner (corner is 1) passes 0.5,
/// it darkens smoothly and gets closer to black by `k` at the corner. Multiplies premultiplied values directly.
pub fn vignette(pm: &mut Pixmap, k: f32) {
    let (w, h) = (pm.width() as usize, pm.height() as usize);
    if w == 0 || h == 0 {
        return;
    }
    let col: Vec<f32> = (0..w)
        .map(|x| ((x as f32 + 0.5) / w as f32 * 2.0 - 1.0).powi(2) / 2.0)
        .collect();
    let data = pm.data_mut();
    for y in 0..h {
        let dy = ((y as f32 + 0.5) / h as f32 * 2.0 - 1.0).powi(2) / 2.0;
        let row = &mut data[y * w * 4..(y + 1) * w * 4];
        for (x, px) in row.chunks_exact_mut(4).enumerate() {
            let r2 = col[x] + dy;
            if r2 <= 0.25 {
                continue;
            }
            let u = ((r2 - 0.25) / 0.75).clamp(0.0, 1.0);
            let u = u * u * (3.0 - 2.0 * u);
            let m = ((1.0 - k * u) * 256.0).round() as u32;
            for c in &mut px[..3] {
                *c = ((*c as u32 * m + 128) >> 8) as u8;
            }
        }
    }
}

/// Blurs close to a Gaussian with three passes of horizontal and vertical box blur (edges repeat the last pixel).
pub fn box_blur(pm: &mut Pixmap, radius: usize) {
    let (w, h) = (pm.width() as usize, pm.height() as usize);
    if w == 0 || h == 0 || radius == 0 {
        return;
    }
    let r = ((radius as f32) * 0.8).round().max(1.0) as usize;
    let mut buf = vec![0u8; w.max(h) * 4];
    for _ in 0..3 {
        let data = pm.data_mut();
        for y in 0..h {
            blur_line(data, y * w * 4, 4, w, r, &mut buf);
        }
        for x in 0..w {
            blur_line(data, x * 4, w * 4, h, r, &mut buf);
        }
    }
}

/// Replaces a line of `n` pixels, `stride` apart from `start`, with a box average of radius r.
fn blur_line(data: &mut [u8], start: usize, stride: usize, n: usize, r: usize, buf: &mut [u8]) {
    for i in 0..n {
        buf[i * 4..i * 4 + 4].copy_from_slice(&data[start + i * stride..start + i * stride + 4]);
    }
    let at = |i: isize, c: usize| buf[(i.clamp(0, n as isize - 1) as usize) * 4 + c] as u32;
    let win = (2 * r + 1) as u32;
    for c in 0..4 {
        let mut sum: u32 = (-(r as isize)..=r as isize).map(|i| at(i, c)).sum();
        for i in 0..n {
            data[start + i * stride + c] = ((sum + win / 2) / win) as u8;
            sum += at(i as isize + r as isize + 1, c);
            sum -= at(i as isize - r as isize, c);
        }
    }
}

impl Grade {
    /// Parses the body's `grade` value and checks the ranges. All error messages start with `grade`.
    pub fn parse(v: &serde_json::Value) -> Result<Grade, Vec<String>> {
        let g: Grade = serde_json::from_value(v.clone()).map_err(|e| vec![format!("grade: {e} (mode is mono, sepia, tint, dim or omitted; fields are mode, strength, color, blur, vignette, grain)")])?;
        let errs = g.errors();
        if errs.is_empty() { Ok(g) } else { Err(errs) }
    }
}
