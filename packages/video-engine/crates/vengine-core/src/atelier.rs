use crate::draw::{mix, solid_paint, with_alpha};
use tiny_skia::*;
type Rgba = [u8; 4];

/// Returns the difference between the brightest and darkest channels of color. Ignores opacity.
fn channel_range([r, g, b, _]: Rgba) -> u8 {
    r.max(g).max(b) - r.min(g).min(b)
}

/// Reads the pixel that starts at offset in the RGBA bytes data.
fn pixel_at(data: &[u8], offset: usize) -> Rgba {
    [
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
    ]
}

#[derive(Clone, Copy)]
pub enum Finish {
    Print,
    Ink,
    Wash,
    Soft,
}
#[derive(Clone, Copy)]
enum Lid {
    Upper,
    Lower,
}
#[derive(Clone, Copy, PartialEq)]
#[repr(u8)]
enum Surface {
    Unknown = 0,
    Skin = 1,
    Eye = 2,
    Hair = 3,
    Knit = 4,
    Detail = 5,
}

impl Surface {
    /// Reads the index value of the region map at output coordinates x, y for an output of width by height.
    fn sample(map: Option<&Pixmap>, x: usize, y: usize, width: usize, height: usize) -> Self {
        let Some(map) = map else { return Self::Unknown };
        let w = map.width() as usize;
        let h = map.height() as usize;
        let i = (2 * x + 1) * w / (2 * width);
        let j = (2 * y + 1) * h / (2 * height);
        match map.pixels()[j * w + i].red() {
            1 => Self::Skin,
            2 => Self::Eye,
            3 => Self::Hair,
            4 => Self::Knit,
            5 => Self::Detail,
            _ => Self::Unknown,
        }
    }
}

/// Holds the pixel distances to the eye center, both ends and the collar for cel shading.
struct CelFrame {
    center: f32,
    eye: f32,
    span: f32,
    height: f32,
}

impl CelFrame {
    /// Measures the proportions of a figure whose eyeballs and collar are both visible in the material map, scaled to output width w and height h.
    fn read(map: &Pixmap, w: usize, h: usize) -> Option<Self> {
        let mut eyes = vec![false; w];
        let (mut top, mut bottom, mut collar) = (h, 0, h);
        for y in 0..h {
            for (x, seen) in eyes.iter_mut().enumerate() {
                match Surface::sample(Some(map), x, y, w, h) {
                    Surface::Eye => {
                        *seen = true;
                        top = top.min(y);
                        bottom = bottom.max(y);
                    }
                    Surface::Knit => collar = collar.min(y),
                    _ => {}
                }
            }
        }
        let left = eyes.iter().position(|&v| v)?;
        let right = eyes.iter().rposition(|&v| v)?;
        let span = right - left;
        if collar == h
            || bottom >= collar
            || span < 6
            || eyes[left..=right].iter().filter(|&&v| !v).count() < span / 5
        {
            return None;
        }
        let eye = (top + bottom) as f32 * 0.5;
        Some(Self {
            center: (left + right) as f32 * 0.5,
            eye,
            span: span as f32,
            height: collar as f32 - eye,
        })
    }

    /// Computes the light color plane for screen position x, y, surface direction side and brightness shade, matching the palette colors and whether it is ink.
    fn light(
        &self,
        x: usize,
        y: usize,
        side: f32,
        shade: f32,
        colors: &Palette,
        ink: bool,
    ) -> Rgba {
        let u = (x as f32 - self.center) / self.span;
        let v = (y as f32 - self.eye) / self.height;
        let jaw = 1.143 - (u.abs() - 0.124).max(0.).powf(1.49) * 1.06 - 0.051 * u.abs();
        let shadow = v - jaw;
        let cheek = (1. - ((v - 0.28) * 4.8).abs()).max(0.);
        let chin = (1. - ((v - 0.85) * 4.).abs()).max(0.);
        let forehead = (-v * 2.9).clamp(0., 1.);
        let slope =
            u + 0.38 * (side - 0.5) + 0.037 * (v - 0.23).abs() + 0.118 * cheek + 0.065 * chin
                - 0.134 * (forehead * 4.8).sin();
        let base = if ink {
            mix(colors.cloth, colors.skin, 0.89)
        } else {
            colors.cloth
        };
        let middle = mix(base, colors.glow, if ink { 0.23 } else { 0.27 });
        let paint = if slope > 0.595 {
            mix(colors.glow, colors.dark, if ink { 0.19 } else { 0.13 })
        } else if slope > 0.41 {
            middle
        } else if slope < -0.32 {
            colors.cloth
        } else {
            base
        };
        let strength = if shade < 0.18 {
            0.26
        } else if shade < 0.285 {
            0.61
        } else if shade < 0.48 {
            0.87
        } else {
            1.
        };
        if shadow > 0. && u.abs() < 0.68 {
            let line = if ink { 0.035 } else { 0.018 };
            let neck = if shadow < line || (shadow < 0.049 && u.abs() < 0.23) {
                0.01
            } else if u.abs() + 0.46 * shadow < 0.445 {
                0.36
            } else {
                0.91
            };
            return mix(colors.dark, paint, neck);
        }
        let orbit = Palette::orbital_shadow(u, v);
        let fill = if ink { 0.995 } else { 1. };
        let hollow = u.abs() - 0.77 + 0.24 * v;
        let angle = (0.18 - (v - 0.42).abs()).max(0.);
        let fill = fill
            * if orbit > 0.54 {
                0.78
            } else if hollow.abs() < angle * 0.53 {
                0.86
            } else {
                1.
            };
        let key = if ink {
            mix(paint, colors.dark, 0.03)
        } else {
            paint
        };
        mix(colors.dark, key, strength * fill)
    }
}

/// Reads the lip, eye-area and nostril-wing weights at x, y from the face map, scaled to output width w and height h.
fn facial_masks(map: Option<&Pixmap>, x: usize, y: usize, w: usize, h: usize) -> [f32; 3] {
    let Some(map) = map else { return [0.; 3] };
    let width = map.width() as usize;
    let u = (2 * x + 1) * width / (2 * w);
    let v = (2 * y + 1) * map.height() as usize / (2 * h);
    let pixel = map.pixels()[v * width + u];
    [pixel.red(), pixel.green(), pixel.blue()].map(|value| value as f32 / 255.)
}

struct Plane {
    x: f32,
    y: f32,
    z: f32,
}

impl Plane {
    /// Reads the unit direction of the normal map at screen coordinates x, y for size w, h.
    fn read(map: Option<&Pixmap>, x: usize, y: usize, w: usize, h: usize) -> Option<Self> {
        let map = map?;
        let width = map.width() as usize;
        let u = (2 * x + 1) * width / (2 * w);
        let v = (2 * y + 1) * map.height() as usize / (2 * h);
        let p = map.pixels()[v * width + u];
        let [x, y, z] = [p.red(), p.green(), p.blue()].map(|c| (c as f32 - 128.) / 127.);
        (x * x + y * y + z * z > 0.5).then_some(Self { x, y, z })
    }

    /// Turns the brush along the tangent of the face contour and keeps the base angle when facing the front.
    fn flow(&self, angle: f32) -> f32 {
        let tangent = self.y.atan2(self.x) + std::f32::consts::FRAC_PI_2;
        let delta = 2. * (tangent - angle);
        let weight = ((self.x.hypot(self.y) - 0.1) * 1.85).clamp(0., 1.);
        angle + weight * 0.5 * delta.sin().atan2(delta.cos())
    }

    /// Returns the share of the light on the camera's right.
    fn side(&self) -> f32 {
        (0.5 + self.x * 0.83).clamp(0., 1.)
    }

    /// Adjusts the plane direction and shadow bounce light in oil painting from the brush-width brightness local and the surrounding brightness broad.
    fn oil_facet(&self, local: f32, broad: f32) -> f32 {
        let bounce = (0.39 - local).max(0.) * 0.52;
        let light = (self.value() - 0.73) * 0.11;
        (light + bounce + (local - broad) * 0.09).clamp(-0.08, 0.11)
    }

    /// Decides how much to scumble the side-lit planes from the paint thickness load and the base brightness value.
    fn scumble(&self, load: f32, value: f32) -> f32 {
        let flank = (self.x.abs() + 0.29 * self.value()).clamp(0., 1.);
        let light = (value * 1.65).clamp(0., 1.);
        ((load - 0.27).max(0.) * (0.08 + 0.36 * flank) * light).min(0.53)
    }

    /// Returns the share of light that the left and right raking lights leave on the paint, from the base brightness value and the plane direction.
    fn crosslight(&self, value: f32) -> [f32; 2] {
        let visible = (self.z * 5.).clamp(0., 1.) * (value * 4.).clamp(0., 1.);
        [-self.x, self.x].map(|facing| {
            let incidence = (0.87 * facing - 0.28 * self.y + 0.18 * self.z).clamp(0., 1.);
            visible * incidence.powi(2)
        })
    }

    /// Computes the nose-tip bounce light and the shade under the nostril wings from the normal and the difference between local brightness fine and surrounding brightness broad.
    fn nose_light(&self, fine: f32, broad: f32) -> f32 {
        let cosine = (0.94 * self.z - 0.34 * self.y).clamp(0., 1.);
        let wet = cosine.powi(26) * ((fine - 0.19) * 3.5).clamp(0., 1.);
        let crease = (fine - broad).clamp(-0.21, 0.16);
        let lower = self.y.max(0.) * (1. - fine).clamp(0., 1.);
        0.108 * wet + 0.135 * crease - 0.067 * lower
    }

    /// Computes how bright the plane is under the key light from above.
    fn value(&self) -> f32 {
        (self.z * 0.76 - self.y * 0.65).clamp(0., 1.)
    }
}

/// Finds the projected area of each nostril wing, left to right, from the blue channel of the face map.
fn nostril_spans(map: &Pixmap) -> Vec<[usize; 4]> {
    let (w, h) = (map.width() as usize, map.height() as usize);
    let mut columns = vec![(h, 0usize); w];
    for (i, p) in map.pixels().iter().enumerate() {
        if p.blue() > 100 {
            let span = &mut columns[i % w];
            span.0 = span.0.min(i / w);
            span.1 = span.1.max(i / w);
        }
    }
    let mut spans = Vec::new();
    let mut x = 0;
    while x < w {
        if columns[x].0 == h {
            x += 1;
            continue;
        }
        let (left, mut top, mut bottom) = (x, h, 0);
        while x < w && columns[x].0 < h {
            top = top.min(columns[x].0);
            bottom = bottom.max(columns[x].1);
            x += 1;
        }
        if x - left >= (w / 100).max(2) && bottom > top {
            spans.push([left, top, x - 1, bottom]);
        }
    }
    spans
}

pub struct Palette {
    pub sky: Rgba,
    pub glow: Rgba,
    pub dark: Rgba,
    pub cloth: Rgba,
    pub skin: Rgba,
}
/// Interpolates colors and continuous values, and uses single pixel values as is in classification maps.
#[derive(Clone, Copy, PartialEq)]
pub enum BustLayer {
    Continuous,
    Labels,
}

/// The portrait composition that aligns the foreground and material maps to the same coordinates.
pub struct BustFrame {
    collar: f32,
    width: f32,
    lift: f32,
    lean: f32,
    eye_line: f32,
    breadth: f32,
    drop: f32,
    offset: f32,
    throat: f32,
    midface: f32,
    eye_center: f32,
    orbit_width: f32,
}

impl BustFrame {
    /// Decides the face proportions and shoulder position for the style finish from the hair, eye and collar positions in the material map regions.
    pub fn measure(regions: &Pixmap, finish: Finish) -> Option<Self> {
        let w = regions.width() as usize;
        let h = regions.height() as usize;
        let mut eyes = 0usize;
        let mut sum = 0usize;
        let mut collar = None;
        let mut hair = 0usize;
        let mut height_sum = 0usize;
        for (i, p) in regions.pixels().iter().enumerate() {
            if p.red() == Surface::Eye as u8 {
                eyes += 1;
                sum += i % w;
                height_sum += i / w;
            }
            if p.red() == Surface::Hair as u8 {
                hair += 1;
            }
            if p.red() == Surface::Knit as u8 && collar.is_none() {
                collar = Some((i / w) as f32 / h as f32);
            }
        }
        let collar = collar?;
        if eyes == 0 || collar >= 0.88 {
            return None;
        }
        let turn = ((sum as f32 / eyes as f32 / w as f32 - 0.5) * 9.).clamp(-1., 1.);
        let (width, lift): (f32, f32) = match finish {
            Finish::Print => (0.009, 0.005),
            Finish::Ink => (0.061, 0.018),
            Finish::Wash => (0.113, 0.034),
            Finish::Soft => (0.055, 0.008),
        };
        let eye_line = ((height_sum as f32 / eyes as f32 + 0.5) / h as f32).clamp(0.18, 0.46);
        let slender = (1. - hair as f32 / (w * h) as f32 * 6.).clamp(0., 1.);
        let (breadth, drop, offset) = if hair == 0 {
            (0., 0., 0.)
        } else {
            match finish {
                Finish::Print => (0.085, 0.033, -0.007),
                Finish::Ink => (0.037, -0.001, -0.004),
                Finish::Wash => (-0.014, -0.003, 0.007 * turn),
                Finish::Soft => (-0.047 + 0.117 * slender, 0.001, -0.006),
            }
        };
        let throat = if hair == 0 {
            0.
        } else {
            match finish {
                Finish::Print => 0.014 + 0.041 * slender,
                Finish::Ink => 0.013 + 0.063 * slender,
                Finish::Soft => 0.012 + 0.014 * slender,
                _ => 0.,
            }
        };
        let midface = if matches!(finish, Finish::Soft) && hair > 0 {
            (collar + throat - eye_line).clamp(0., 0.30) * (0.025 + 0.084 * slender)
        } else {
            0.
        };
        Some(Self {
            throat,
            midface,
            eye_center: sum as f32 / eyes as f32 / w as f32,
            orbit_width: if midface > 0. {
                0.112 - 0.11 * slender
            } else {
                0.
            },
            eye_line,
            breadth,
            drop,
            offset,
            collar,
            width,
            lift: lift.min((1. - collar) * 0.21),
            lean: turn * 0.013,
        })
    }

    /// Returns the horizontal scale of the face and clothes, the center shift and the relative height in the underdrawing for relative output row v.
    fn row(&self, v: f32) -> (f32, f32, f32) {
        let t = ((v - self.collar) / (1. - self.collar)).clamp(0., 1.);
        let spread = (t * 1.85).min(1.);
        let scale = spread * spread * (3. - 2. * spread);
        let rise = 16. * t * t * (1. - t) * (1. - t);
        let forehead = (v / self.eye_line).clamp(0., 1.);
        let neck = ((1. - v) / (1. - self.collar)).clamp(0., 1.);
        let blend = forehead * neck;
        let head = blend * blend * (3. - 2. * blend);
        let cheek = ((v - self.eye_line) / 0.23).powi(2);
        let jaw = ((v - self.eye_line) / (self.collar + self.throat - self.eye_line).max(0.19))
            .clamp(0., 1.);
        let stretch = jaw * jaw * (3. - 2. * jaw) * neck;
        let arch = 16. * jaw.powi(2) * (1. - jaw).powi(2);
        (
            1. + self.width * scale + self.breadth * head * (-cheek).exp(),
            self.lean * scale + self.offset * head,
            v + self.lift * rise - self.drop * head - self.throat * stretch + self.midface * arch,
        )
    }

    /// Keeps the eye centers fixed and adjusts the horizontal spacing inside the temples at relative row v and horizontal position u.
    fn orbit_shift(&self, u: f32, v: f32) -> f32 {
        let dx = u - self.eye_center;
        let dy = v - self.eye_line;
        let falloff = (1. - (dx / 0.24).powi(2) - (dy / 0.175).powi(2)).max(0.);
        self.orbit_width * dx * falloff.powi(2)
    }

    /// Resamples input to fit the composition, choosing the interpolation by the map type layer.
    pub fn project(&self, input: &Pixmap, layer: BustLayer) -> Pixmap {
        let w = input.width() as usize;
        let h = input.height() as usize;
        let mut result = input.clone();
        for y in 0..h {
            let v = (y as f32 + 0.5) / h as f32;
            if v <= self.collar && self.breadth == 0. && self.drop == 0. && self.offset == 0. {
                continue;
            }
            let (width, shift, row) = self.row(v);
            let sy = (row * h as f32 - 0.5).clamp(0., (h - 1) as f32);
            for x in 0..w {
                let u = (x as f32 + 0.5) / w as f32;
                let source = (u - 0.5 - shift) / width + 0.5;
                let sx = ((source - self.orbit_shift(source, v)) * w as f32 - 0.5)
                    .clamp(0., (w - 1) as f32);
                let dst = (y * w + x) * 4;
                if layer == BustLayer::Labels {
                    result.pixels_mut()[y * w + x] =
                        input.pixels()[sy.round() as usize * w + sx.round() as usize];
                } else {
                    let (x0, y0) = (sx as usize, sy as usize);
                    let (x1, y1) = ((x0 + 1).min(w - 1), (y0 + 1).min(h - 1));
                    for c in 0..4 {
                        let get = |a: usize, b: usize| input.data()[(b * w + a) * 4 + c] as f32;
                        let blend = |r| get(x0, r) + (get(x1, r) - get(x0, r)) * sx.fract();
                        result.data_mut()[dst + c] =
                            (blend(y0) + (blend(y1) - blend(y0)) * sy.fract()).round() as u8;
                    }
                }
            }
        }
        result
    }
}

/// Figure and scenery layers use a square coordinate system of side 1000 regardless of resolution.
pub struct Canvas<'a> {
    pub target: &'a mut Pixmap,
    pub colors: Palette,
    pub finish: Finish,
    pub seed: u32,
}
/// An integral image for average brightness at various brush widths.
struct ToneField {
    sums: Vec<u64>,
    squares: Vec<u64>,
    stride: usize,
}

impl ToneField {
    /// Stores the accumulated brightness up to each position of the underdrawing layer, row by row.
    fn new(layer: &Pixmap) -> Self {
        let stride = layer.width() as usize + 1;
        let mut sums = vec![0; stride * (layer.height() as usize + 1)];
        let mut squares = vec![0; sums.len()];
        for (y, row) in layer.pixels().chunks(stride - 1).enumerate() {
            let mut running = 0;
            let mut squared = 0;
            for (x, pixel) in row.iter().enumerate() {
                let value =
                    29 * pixel.red() as u64 + 59 * pixel.green() as u64 + 12 * pixel.blue() as u64;
                let i = (y + 1) * stride + x + 1;
                running += value;
                squared += value * value;
                squares[i] = squares[i - stride] + squared;
                sums[i] = sums[i - stride] + running;
            }
        }
        Self {
            sums,
            squares,
            stride,
        }
    }

    /// Gathers brightness gradients around x, y at spacing step to find the grain direction, and keeps the fallback angle in flat areas.
    fn tangent(&self, x: usize, y: usize, step: usize, fallback: f32) -> f32 {
        let w = self.stride - 2;
        let h = self.sums.len() / self.stride - 2;
        let mut xx = 0.;
        let mut xy = 0.;
        let mut yy = 0.;
        for i in -2..=2 {
            for j in -2..=2 {
                let u = x.saturating_add_signed(i * step as isize).min(w);
                let v = y.saturating_add_signed(j * step as isize).min(h);
                let gx = self.mean((u + step).min(w), v, step)
                    - self.mean(u.saturating_sub(step), v, step);
                let gy = self.mean(u, (v + step).min(h), step)
                    - self.mean(u, v.saturating_sub(step), step);
                xx += gx * gx;
                xy += gx * gy;
                yy += gy * gy;
            }
        }
        if xx + yy < 0.0004 {
            return fallback;
        }
        let delta = (-2. * xy).atan2(yy - xx) - 2. * fallback;
        fallback + 0.5 * delta.sin().atan2(delta.cos()) * ((xx - yy).hypot(2. * xy) / (xx + yy))
    }

    /// Moves count times by step pixels from start, fitting the initial angle to the light-dark tangent.
    fn trace(&self, start: [f32; 2], mut angle: f32, step: f32, count: usize) -> Vec<[f32; 2]> {
        let mut path = vec![start];
        let mut point = start;
        let width = (self.stride - 1) as f32;
        let height = (self.sums.len() / self.stride - 1) as f32;
        for _ in 0..count {
            let next = self.tangent(
                point[0] as usize,
                point[1] as usize,
                (step * 0.64).max(1.) as usize,
                angle,
            );
            angle += (next - angle).clamp(-0.32, 0.32);
            let (dy, dx) = angle.sin_cos();
            point = [point[0] + step * dx, point[1] + step * dy];
            if !(0.0..width).contains(&point[0]) || !(0.0..height).contains(&point[1]) {
                break;
            }
            path.push(point);
        }
        path
    }

    /// Traces the hair grain span pixels both ways from center along angle and builds the outline of a brush mark with half-width width.
    fn lock_ribbon(&self, center: [f32; 2], angle: f32, span: f32, width: f32) -> Vec<[f32; 2]> {
        let count = 10;
        let step = span / count as f32;
        let mut guide = self.trace(center, angle + std::f32::consts::PI, step, count);
        guide.reverse();
        guide.extend(self.trace(center, angle, step, count).into_iter().skip(1));
        let n = guide.len();
        if n < 5 {
            return Vec::new();
        }
        let mut contour = vec![[0.; 2]; n * 2 - 2];
        contour[0] = guide[0];
        contour[n - 1] = guide[n - 1];
        for i in 1..n - 1 {
            let [a, b] = guide[i - 1];
            let [x, y] = guide[i];
            let [u, v] = guide[i + 1];
            let t = i as f32 / (n - 1) as f32;
            let pressure = width * (4. * t * (1. - t)).powf(1.55);
            let scale = pressure / (u - a).hypot(v - b).max(0.0001);
            contour[i] = [x - (v - b) * scale, y + (u - a) * scale];
            contour[2 * n - 2 - i] = [x + (v - b) * scale, y - (u - a) * scale];
        }
        contour
    }

    /// Blends four sectors within radius of x, y, weighting those with smaller brightness variance more.
    fn brush(&self, x: usize, y: usize, radius: usize) -> f32 {
        let mut weight = 0.;
        let mut color = 0.;
        let width = self.stride - 1;
        let height = self.sums.len() / self.stride - 1;
        for (y0, y1) in [
            (y.saturating_sub(radius), y + 1),
            (y, (y + 1 + radius).min(height)),
        ] {
            for (x0, x1) in [
                (x.saturating_sub(radius), x + 1),
                (x, (x + 1 + radius).min(width)),
            ] {
                let mean = |data: &[u64]| {
                    let a = y0 * self.stride;
                    let b = y1 * self.stride;
                    ((data[b + x1] - data[b + x0]) - (data[a + x1] - data[a + x0])) as f32
                        / ((x1 - x0) * (y1 - y0)) as f32
                };
                let value = mean(&self.sums);
                let variance = (mean(&self.squares) - value * value).max(0.) / (25500. * 25500.);
                let w = 1. / (0.00065 + variance).powi(2);
                color += value * w;
                weight += w;
            }
        }
        color / weight / 25500.
    }

    /// Clips a square of radius pixels around x, y to the screen and returns its average brightness.
    fn mean(&self, x: usize, y: usize, radius: usize) -> f32 {
        let stride = self.stride;
        let x0 = x.saturating_sub(radius);
        let y0 = y.saturating_sub(radius);
        let x1 = (x + radius + 1).min(stride - 1);
        let y1 = (y + radius + 1).min(self.sums.len() / stride - 1);
        let total = self.sums[y1 * stride + x1] + self.sums[y0 * stride + x0]
            - self.sums[y0 * stride + x1]
            - self.sums[y1 * stride + x0];
        total as f32 / ((x1 - x0) * (y1 - y0)) as f32 / 25500.
    }
}

mod brush;
mod eyes;
mod features;
mod finish;
mod hair;
mod illustration;
mod landscape;
mod palette;
mod portrait;
mod print;
#[cfg(test)]
mod tests;
mod texture;

use finish::Underpaint;
