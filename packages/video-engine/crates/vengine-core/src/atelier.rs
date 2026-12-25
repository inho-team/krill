use crate::draw::{mix, solid_paint, with_alpha};
use tiny_skia::*;
type Rgba = [u8; 4];

/// 색 color에서 가장 밝은 채널과 가장 어두운 채널의 차이를 구한다. 투명도는 보지 않는다.
fn channel_range([r, g, b, _]: Rgba) -> u8 {
    r.max(g).max(b) - r.min(g).min(b)
}

/// RGBA 바이트열 data의 offset에서 시작하는 픽셀을 읽는다.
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
    /// 영역 지도 map의 색인 값을 출력 좌표 x, y와 출력 크기 width, height에 맞춰 읽는다.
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

/// 셀 채색에서 눈의 중앙과 양쪽 끝, 옷깃까지의 거리를 픽셀 단위로 보관한다.
struct CelFrame {
    center: f32,
    eye: f32,
    span: f32,
    height: f32,
}

impl CelFrame {
    /// 재질 지도 map에서 출력 폭 w와 높이 h에 맞춰 양쪽 안구와 옷깃이 보이는 인물의 비율을 측정한다.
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

    /// 화면 위치 x, y와 표면 방향 side, 명도 shade에서 팔레트 colors 및 잉크 여부 ink에 맞는 광원 색면을 계산한다.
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

/// 얼굴 지도 map에서 출력 폭 w와 높이 h에 맞춰 위치 x, y의 입술, 눈가와 콧방울 가중치를 읽는다.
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
    /// 화면 좌표 x, y와 크기 w, h에 맞춰 법선 지도 map의 단위 방향을 읽는다.
    fn read(map: Option<&Pixmap>, x: usize, y: usize, w: usize, h: usize) -> Option<Self> {
        let map = map?;
        let width = map.width() as usize;
        let u = (2 * x + 1) * width / (2 * w);
        let v = (2 * y + 1) * map.height() as usize / (2 * h);
        let p = map.pixels()[v * width + u];
        let [x, y, z] = [p.red(), p.green(), p.blue()].map(|c| (c as f32 - 128.) / 127.);
        (x * x + y * y + z * z > 0.5).then_some(Self { x, y, z })
    }

    /// 얼굴 등고선의 접선으로 붓을 돌리고 정면에서는 기본 각도 angle을 유지한다.
    fn flow(&self, angle: f32) -> f32 {
        let tangent = self.y.atan2(self.x) + std::f32::consts::FRAC_PI_2;
        let delta = 2. * (tangent - angle);
        let weight = ((self.x.hypot(self.y) - 0.1) * 1.85).clamp(0., 1.);
        angle + weight * 0.5 * delta.sin().atan2(delta.cos())
    }

    /// 카메라 기준 오른쪽 광원이 차지하는 비율을 구한다.
    fn side(&self) -> f32 {
        (0.5 + self.x * 0.83).clamp(0., 1.)
    }

    /// 붓 너비의 명도 local과 주변 명도 broad로 유화의 면 방향과 암부 반사광을 조절한다.
    fn oil_facet(&self, local: f32, broad: f32) -> f32 {
        let bounce = (0.39 - local).max(0.) * 0.52;
        let light = (self.value() - 0.73) * 0.11;
        (light + bounce + (local - broad) * 0.09).clamp(-0.08, 0.11)
    }

    /// 물감 두께 load와 밑색 명도 value에 따라 옆에서 빛을 받는 면에 덧칠할 비율을 정한다.
    fn scumble(&self, load: f32, value: f32) -> f32 {
        let flank = (self.x.abs() + 0.29 * self.value()).clamp(0., 1.);
        let light = (value * 1.65).clamp(0., 1.);
        ((load - 0.27).max(0.) * (0.08 + 0.36 * flank) * light).min(0.53)
    }

    /// 밑색의 명도 value와 면의 방향에서 좌우 사광이 물감에 남기는 빛의 비율을 각각 구한다.
    fn crosslight(&self, value: f32) -> [f32; 2] {
        let visible = (self.z * 5.).clamp(0., 1.) * (value * 4.).clamp(0., 1.);
        [-self.x, self.x].map(|facing| {
            let incidence = (0.87 * facing - 0.28 * self.y + 0.18 * self.z).clamp(0., 1.);
            visible * incidence.powi(2)
        })
    }

    /// 국소 명도 fine과 주변 명도 broad의 차이 및 법선으로 코끝 반사광과 콧방울 아래의 그늘을 구한다.
    fn nose_light(&self, fine: f32, broad: f32) -> f32 {
        let cosine = (0.94 * self.z - 0.34 * self.y).clamp(0., 1.);
        let wet = cosine.powi(26) * ((fine - 0.19) * 3.5).clamp(0., 1.);
        let crease = (fine - broad).clamp(-0.21, 0.16);
        let lower = self.y.max(0.) * (1. - fine).clamp(0., 1.);
        0.108 * wet + 0.135 * crease - 0.067 * lower
    }

    /// 위쪽 주광에 대한 면의 밝기를 계산한다.
    fn value(&self) -> f32 {
        (self.z * 0.76 - self.y * 0.65).clamp(0., 1.)
    }
}

/// 얼굴 지도 map의 청색 채널에서 콧방울별 투영 영역을 왼쪽부터 구한다.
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
/// 색상과 연속값은 보간하고 분류 지도에서는 한 픽셀의 값을 그대로 사용한다.
#[derive(Clone, Copy, PartialEq)]
pub enum BustLayer {
    Continuous,
    Labels,
}

/// 전경과 재질 지도를 같은 좌표에 맞추는 초상화의 구도다.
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
    /// 재질 지도 regions의 모발과 눈, 옷깃 위치로 화풍 finish에 맞는 얼굴 비율과 어깨 위치를 정한다.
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

    /// 출력 행의 상대 높이 v에서 얼굴과 옷의 가로 배율, 중심 이동량과 밑그림의 상대 높이를 반환한다.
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

    /// 행의 상대 높이 v와 가로 위치 u에서 눈 중심을 고정하고 관자놀이 안쪽의 가로 간격을 조절한다.
    fn orbit_shift(&self, u: f32, v: f32) -> f32 {
        let dx = u - self.eye_center;
        let dy = v - self.eye_line;
        let falloff = (1. - (dx / 0.24).powi(2) - (dy / 0.175).powi(2)).max(0.);
        self.orbit_width * dx * falloff.powi(2)
    }

    /// 원본 input을 구도에 맞춰 다시 표본화하며 지도 유형 layer에 따라 보간 방식을 정한다.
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

/// 인물과 풍경 레이어는 해상도와 무관하게 한 변이 1000인 정사각형 좌표계를 쓴다.
pub struct Canvas<'a> {
    pub target: &'a mut Pixmap,
    pub colors: Palette,
    pub finish: Finish,
    pub seed: u32,
}
/// 다양한 붓 폭의 평균 명도를 구하는 적분 영상이다.
struct ToneField {
    sums: Vec<u64>,
    squares: Vec<u64>,
    stride: usize,
}

impl ToneField {
    /// 밑그림 layer의 각 위치까지 누적한 명도를 한 줄씩 저장한다.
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

    /// 위치 x, y에서 간격 step으로 명도 기울기를 모아 결 방향을 찾고 평탄한 부분은 fallback 각도를 유지한다.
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

    /// 시작점 start에서 초기 각도 angle을 명암 접선에 맞춰 길이 step 픽셀씩 count번 이동한다.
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

    /// 중심 center에서 방향 angle을 따라 양쪽으로 span 픽셀씩 모발 결을 추적하고 반폭 width인 붓자국의 외곽을 만든다.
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

    /// 좌표 x, y에서 반경 radius 안의 네 구역을 명도 분산이 작을수록 많이 섞는다.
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

    /// 좌표 x, y 주변에서 반경 radius 픽셀의 사각형을 화면에 맞춰 자르고 평균 명도를 반환한다.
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
