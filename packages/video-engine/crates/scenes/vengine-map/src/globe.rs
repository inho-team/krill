use tiny_skia::{
    Color, FillRule, GradientStop, Paint, PathBuilder, Pixmap, Point, RadialGradient, SpreadMode,
    Transform,
};

use crate::camera::{CamKey, interpolate, inv_lat};
use crate::countries::Country;
use crate::plates::{paint, stroke};
use crate::shade::{SHADE_FLAT, Shade};

/// 확대율 1에서 원반 반지름 = 짧은 변 × 이 값
pub const BASE_RADIUS: f64 = 0.38;
/// 지구본 확대율 허용 범위
pub const ZOOM_MIN: f64 = 0.5;
pub const ZOOM_MAX: f64 = 8.0;

/// 단위 벡터(지구 좌표: x는 경도 0, y는 동경 90, z는 북극)
pub fn unit(lon: f64, lat: f64) -> [f64; 3] {
    let (l, p) = (lon.to_radians(), lat.to_radians());
    [p.cos() * l.cos(), p.cos() * l.sin(), p.sin()]
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn norm(a: [f64; 3]) -> [f64; 3] {
    let n = dot(a, a).sqrt();
    if n == 0.0 {
        a
    } else {
        [a[0] / n, a[1] / n, a[2] / n]
    }
}

fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn lerp3(a: [f64; 3], b: [f64; 3], u: f64) -> [f64; 3] {
    [
        a[0] + (b[0] - a[0]) * u,
        a[1] + (b[1] - a[1]) * u,
        a[2] + (b[2] - a[2]) * u,
    ]
}

/// 화면 크기와 확대율로 정한 원반 (가운데 x, 가운데 y, 반지름).
/// 16:9는 세로 44% 높이, 9:16은 자막 띠(세로 55–70%) 위인 28% 높이에 둔다.
pub fn disc(size: (u32, u32), zoom: f64) -> (f64, f64, f64) {
    disc_at(size, zoom, None)
}

/// `disc`와 같되 원반 가운데를 화면 비율 `[x, y]`(0–1)로 정할 수 있다(`globe_center`).
pub fn disc_at(size: (u32, u32), zoom: f64, center: Option<[f64; 2]>) -> (f64, f64, f64) {
    let (w, h) = (size.0 as f64, size.1 as f64);
    let r = w.min(h) * BASE_RADIUS * zoom;
    let [fx, fy] = center.unwrap_or(if w < h { [0.5, 0.28] } else { [0.5, 0.44] });
    (w * fx, h * fy, r)
}

/// 정사영 카메라
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Ortho {
    pub cx: f64,
    pub cy: f64,
    pub r: f64,
    /// 시점 기준 동쪽·북쪽·정면 방향(지구 좌표)
    east: [f64; 3],
    north: [f64; 3],
    front: [f64; 3],
}

impl Ortho {
    /// 가운데 경위도(도), 확대율, 화면 크기, 흔들림(px)
    pub fn new(lon0: f64, lat0: f64, zoom: f64, size: (f64, f64), shake: (f32, f32)) -> Ortho {
        Ortho::centered(lon0, lat0, zoom, size, shake, None)
    }

    /// 원반 가운데(화면 비율)를 정한 카메라
    pub fn centered(
        lon0: f64,
        lat0: f64,
        zoom: f64,
        size: (f64, f64),
        shake: (f32, f32),
        center: Option<[f64; 2]>,
    ) -> Ortho {
        let (cx, cy, r) = disc_at((size.0 as u32, size.1 as u32), zoom, center);
        let (l, p) = (lon0.to_radians(), lat0.to_radians());
        Ortho {
            cx: cx + shake.0 as f64,
            cy: cy + shake.1 as f64,
            r,
            east: [-l.sin(), l.cos(), 0.0],
            north: [-p.sin() * l.cos(), -p.sin() * l.sin(), p.cos()],
            front: [p.cos() * l.cos(), p.cos() * l.sin(), p.sin()],
        }
    }

    /// 키프레임 카메라(메르카토르 지도와 같은 키)의 시각 t 상태. 경도는 짧은 쪽으로 돈다.
    pub fn at(
        keys: &[CamKey],
        t: f32,
        size: (f64, f64),
        shake: (f32, f32),
        center: Option<[f64; 2]>,
    ) -> Ortho {
        let c = interpolate(keys, t);
        Ortho::centered(c.cx.to_degrees(), inv_lat(c.cy), c.s, size, shake, center)
    }

    /// 지구 좌표 단위 벡터 → 시점 좌표
    pub fn view(&self, v: [f64; 3]) -> [f64; 3] {
        [dot(v, self.east), dot(v, self.north), dot(v, self.front)]
    }

    fn scr(&self, q: [f64; 3]) -> (f32, f32) {
        (
            (self.cx + self.r * q[0]) as f32,
            (self.cy - self.r * q[1]) as f32,
        )
    }

    /// 원반 가장자리로 당긴 화면 점
    fn limb(&self, q: [f64; 3]) -> (f32, f32) {
        let n = (q[0] * q[0] + q[1] * q[1]).sqrt().max(1e-12);
        (
            (self.cx + self.r * q[0] / n) as f32,
            (self.cy - self.r * q[1] / n) as f32,
        )
    }

    /// 경위도 → (화면 점, 정면 성분 z). z < 0이면 뒷면이다.
    pub fn project(&self, lon: f64, lat: f64) -> ((f32, f32), f64) {
        let q = self.view(unit(lon, lat));
        (self.scr(q), q[2])
    }

    /// 단위 벡터 → (화면 점, 정면 성분 z)
    pub fn project_unit(&self, v: [f64; 3]) -> ((f32, f32), f64) {
        let q = self.view(v);
        (self.scr(q), q[2])
    }

    /// 표시물(라벨·핀·카드) 자리: 뒷면이면 None, 가장자리 근처에서는 알파를 줄인다.
    pub fn place(&self, lon: f64, lat: f64) -> Option<((f32, f32), f32)> {
        let (p, z) = self.project(lon, lat);
        let a = edge_alpha(z);
        (a > 0.0).then_some((p, a))
    }

    /// 닫힌 링을 채울 화면 점열: 지평선 교차점을 넣고 뒷면 점은 가장자리로 당긴다. 전부 뒷면이면 빈 목록.
    pub fn fill_ring(&self, ring: &[[f64; 3]]) -> Vec<(f32, f32)> {
        let q: Vec<[f64; 3]> = ring.iter().map(|&v| self.view(v)).collect();
        self.fill_projected(&q)
    }

    /// 시점 좌표 q를 지평선에서 잘라 채움 점열을 만든다.
    fn fill_projected(&self, q: &[[f64; 3]]) -> Vec<(f32, f32)> {
        if q.iter().all(|p| p[2] < 0.0) {
            return Vec::new();
        }
        let mut out: Vec<(f32, f32)> = Vec::with_capacity(q.len());
        let push = |p: (f32, f32), out: &mut Vec<(f32, f32)>| {
            if let Some(l) = out.last() {
                if (p.0 - l.0).abs() + (p.1 - l.1).abs() < 0.8 {
                    return;
                }
            }
            out.push(p);
        };
        let n = q.len();
        for i in 0..n {
            let (a, b) = (q[i], q[(i + 1) % n]);
            push(
                if a[2] >= 0.0 {
                    self.scr(a)
                } else {
                    self.limb(a)
                },
                &mut out,
            );
            if (a[2] >= 0.0) != (b[2] >= 0.0) {
                let u = a[2] / (a[2] - b[2]);
                push(self.limb(lerp3(a, b, u)), &mut out);
            }
        }
        out
    }

    /// 열린 점열(국경·경로)의 앞면 조각들. 지평선 교차점에서 끊는다.
    pub fn front_runs(&self, pts: &[[f64; 3]]) -> Vec<Vec<(f32, f32)>> {
        self.projected_runs(pts.iter().map(|&v| self.view(v)))
    }

    /// 시점 좌표 points에서 앞면에 남는 선분 묶음을 구한다.
    fn projected_runs(&self, points: impl Iterator<Item = [f64; 3]>) -> Vec<Vec<(f32, f32)>> {
        let mut runs: Vec<Vec<(f32, f32)>> = Vec::new();
        let mut cur: Vec<(f32, f32)> = Vec::new();
        let mut prev: Option<[f64; 3]> = None;
        for b in points {
            if let Some(a) = prev {
                if (a[2] >= 0.0) != (b[2] >= 0.0) {
                    let u = a[2] / (a[2] - b[2]);
                    let x = self.limb(lerp3(a, b, u));
                    cur.push(x);
                    if b[2] < 0.0 {
                        runs.push(std::mem::take(&mut cur));
                    }
                }
            }
            if b[2] >= 0.0 {
                let p = self.scr(b);
                if cur
                    .last()
                    .is_none_or(|l| (p.0 - l.0).abs() + (p.1 - l.1).abs() >= 0.8)
                {
                    cur.push(p);
                }
            }
            prev = Some(b);
        }
        if cur.len() >= 2 {
            runs.push(cur);
        }
        runs.retain(|r| r.len() >= 2);
        runs
    }
}

/// 가장자리 근처(정면 성분 0–0.12)에서 표시물을 서서히 감춘다
pub fn edge_alpha(z: f64) -> f32 {
    ((z / 0.12).clamp(0.0, 1.0)) as f32
}

/// 지구본용 나라: 링마다 단위 벡터, 가리기 판정용 가운데 방향과 각반경
pub struct GlobeCountry {
    pub iso: String,
    pub rings: Vec<Vec<[f64; 3]>>,
    center: [f64; 3],
    /// 가운데에서 가장 먼 점까지 각(라디안)의 사인 — 뒷면 판정 여유
    reach: f64,
}

impl GlobeCountry {
    /// 국가 자료 c를 지구본에서 사용할 경계로 변환한다.
    pub fn from_country(c: &Country) -> GlobeCountry {
        let rings: Vec<Vec<[f64; 3]>> = c
            .rings()
            .map(|r| {
                r.iter()
                    .map(|&(mx, my)| {
                        let lat = inv_lat(my);
                        let lat = if lat <= -84.99 { -90.0 } else { lat };
                        unit(mx.to_degrees(), lat)
                    })
                    .collect()
            })
            .collect();
        let mut sum = [0.0; 3];
        for v in rings.iter().flatten() {
            sum = [sum[0] + v[0], sum[1] + v[1], sum[2] + v[2]];
        }
        let center = norm(sum);
        let min_cos = rings
            .iter()
            .flatten()
            .map(|&v| dot(v, center))
            .fold(1.0f64, f64::min);
        let ang = min_cos.clamp(-1.0, 1.0).acos();
        let reach = if ang >= std::f64::consts::FRAC_PI_2 || dot(center, center) < 0.5 {
            2.0
        } else {
            ang.sin()
        };
        GlobeCountry {
            iso: c.iso.clone(),
            rings,
            center,
            reach,
        }
    }

    /// 전부 뒷면이라 그릴 필요가 없는지
    pub fn hidden(&self, o: &Ortho) -> bool {
        dot(self.center, o.front) < -self.reach - 0.02
    }

    /// 채움 경로(짝홀 규칙)
    pub fn fill_path(&self, o: &Ortho, pb: &mut PathBuilder) {
        for ring in &self.rings {
            let pts = o.fill_ring(ring);
            if pts.len() < 3 {
                continue;
            }
            pb.move_to(pts[0].0, pts[0].1);
            for p in &pts[1..] {
                pb.line_to(p.0, p.1);
            }
            pb.close();
        }
    }

    /// 국경 앞면 조각(닫힌 링이므로 첫 점을 끝에 붙인다)
    pub fn border_runs(&self, o: &Ortho) -> Vec<Vec<(f32, f32)>> {
        let mut out = Vec::new();
        for ring in &self.rings {
            out.extend(o.projected_runs(ring.iter().chain(ring.first()).map(|&v| o.view(v))));
        }
        out
    }
}

/// 두 단위 벡터 사이 대권 위 점들(양 끝 포함, 약 2°마다)
pub fn great_circle(a: [f64; 3], b: [f64; 3]) -> Vec<[f64; 3]> {
    let ang = dot(a, b).clamp(-1.0, 1.0).acos();
    let n = ((ang.to_degrees() / 2.0).ceil() as usize).max(1);
    (0..=n)
        .map(|i| {
            let u = i as f64 / n as f64;
            if ang < 1e-9 {
                return a;
            }
            let s = ang.sin();
            let (ka, kb) = (((1.0 - u) * ang).sin() / s, (u * ang).sin() / s);
            norm([
                a[0] * ka + b[0] * kb,
                a[1] * ka + b[1] * kb,
                a[2] * ka + b[2] * kb,
            ])
        })
        .collect()
}

/// 경위도 점열을 이은 대권 호
pub fn arc(points: &[[f64; 2]]) -> Vec<[f64; 3]> {
    let mut out: Vec<[f64; 3]> = Vec::new();
    for w in points.windows(2) {
        let seg = great_circle(unit(w[0][0], w[0][1]), unit(w[1][0], w[1][1]));
        let skip = if out.is_empty() { 0 } else { 1 };
        out.extend(seg.into_iter().skip(skip));
    }
    if out.is_empty() {
        if let Some(p) = points.first() {
            out.push(unit(p[0], p[1]));
        }
    }
    out
}

fn angle(a: [f64; 3], b: [f64; 3]) -> f64 {
    dot(a, b).clamp(-1.0, 1.0).acos()
}

/// 위경도 목록 points를 호로 연결한다. curve는 구간마다 옆으로 휘는 정도이며 0이면 대권 경로를 따른다.
pub fn arc_curved(points: &[[f64; 2]], curve: f64) -> Vec<[f64; 3]> {
    if curve == 0.0 {
        return arc(points);
    }
    let mut out: Vec<[f64; 3]> = Vec::new();
    for w in points.windows(2) {
        let (a, b) = (unit(w[0][0], w[0][1]), unit(w[1][0], w[1][1]));
        let mut seg = great_circle(a, b);
        let ang = angle(a, b);
        let n = cross(a, b);
        if ang > 1e-6 && dot(n, n) > 1e-12 {
            let mut n = norm(n);
            let mid = norm([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
            let pole = if mid[2] >= 0.0 { 1.0 } else { -1.0 };
            if n[2] * pole < 0.0 {
                n = [-n[0], -n[1], -n[2]];
            }
            let m = (seg.len() - 1).max(1) as f64;
            for (i, p) in seg.iter_mut().enumerate() {
                let u = i as f64 / m;
                let th = curve * ang * u * (1.0 - u);
                let (c, s) = (th.cos(), th.sin());
                *p = norm([
                    p[0] * c + n[0] * s,
                    p[1] * c + n[1] * s,
                    p[2] * c + n[2] * s,
                ]);
            }
        }
        let skip = if out.is_empty() { 0 } else { 1 };
        out.extend(seg.into_iter().skip(skip));
    }
    if out.is_empty() {
        if let Some(p) = points.first() {
            out.push(unit(p[0], p[1]));
        }
    }
    out
}

/// 호의 누적 각 길이 [a, b] 구간(0–1)
pub fn arc_slice(pts: &[[f64; 3]], a: f32, b: f32) -> Vec<[f64; 3]> {
    if pts.len() < 2 {
        return pts.to_vec();
    }
    let lens: Vec<f64> = pts.windows(2).map(|w| angle(w[0], w[1])).collect();
    let total: f64 = lens.iter().sum();
    let (a, b) = (
        (a.clamp(0.0, 1.0) as f64) * total,
        (b.clamp(0.0, 1.0) as f64) * total,
    );
    if b <= a {
        return Vec::new();
    }
    let at = |d: f64| -> [f64; 3] {
        let mut left = d;
        for (i, &l) in lens.iter().enumerate() {
            if left <= l {
                return norm(lerp3(
                    pts[i],
                    pts[i + 1],
                    if l > 0.0 { left / l } else { 0.0 },
                ));
            }
            left -= l;
        }
        pts[pts.len() - 1]
    };
    let mut out = vec![at(a)];
    let mut acc = 0.0;
    for (i, &l) in lens.iter().enumerate() {
        acc += l;
        if acc > a && acc < b {
            out.push(pts[i + 1]);
        }
    }
    out.push(at(b));
    out
}

/// 경위선(30°마다): 앞면 조각들
pub fn graticule(o: &Ortho) -> Vec<Vec<(f32, f32)>> {
    let mut out = Vec::new();
    for lon in (-180..180).step_by(30) {
        let pts: Vec<[f64; 3]> = (-90..=90)
            .step_by(3)
            .map(|lat| unit(lon as f64, lat as f64))
            .collect();
        out.extend(o.front_runs(&pts));
    }
    for lat in (-60..=60).step_by(30) {
        let pts: Vec<[f64; 3]> = (-180..=180)
            .step_by(3)
            .map(|lon| unit(lon as f64, lat as f64))
            .collect();
        out.extend(o.front_runs(&pts));
    }
    out
}

/// 지구본 색
#[derive(Debug, Clone, Copy)]
pub struct GlobeStyle {
    pub space: [u8; 4],
    pub sea: [u8; 4],
    pub land: [u8; 4],
    pub border: [u8; 4],
    pub grid: [u8; 4],
    pub air: [u8; 4],
}

/// pm에 중심 c, 반지름 r과 색상 stops로 조명을 그리며 clip 내부에서 투명한 중심 비율 clear_fraction을 제외한다.
fn radial(
    pm: &mut Pixmap,
    c: (f32, f32),
    r: f32,
    stops: Vec<GradientStop>,
    clip: Option<&tiny_skia::Path>,
    clear_fraction: f32,
) {
    let Some(sh) = RadialGradient::new(
        Point::from_xy(c.0, c.1),
        Point::from_xy(c.0, c.1),
        r,
        stops,
        SpreadMode::Pad,
        Transform::identity(),
    ) else {
        return;
    };
    let p = Paint {
        shader: sh,
        anti_alias: true,
        ..Paint::default()
    };
    let path = match clip {
        Some(path) => path.clone(),
        None => match PathBuilder::from_circle(c.0, c.1, r) {
            Some(p) => p,
            None => return,
        },
    };
    const MIN_RADIUS: f32 = 64.0;
    if r >= MIN_RADIUS && clear_fraction > 0.0 {
        let mut ring = PathBuilder::new();
        ring.push_path(&path);
        ring.push_circle(c.0, c.1, r * clear_fraction);
        if let Some(ring) = ring.finish() {
            pm.fill_path(&ring, &p, FillRule::EvenOdd, Transform::identity(), None);
            return;
        }
    }
    pm.fill_path(&path, &p, FillRule::Winding, Transform::identity(), None);
}

fn rgba(c: [u8; 4], a: f32) -> Color {
    Color::from_rgba8(c[0], c[1], c[2], (255.0 * a.clamp(0.0, 1.0)) as u8)
}

/// 우주 배경, 대기 띠, 바다 원반, 경위선, 나라 채움·국경, (있으면) 지형 음영, 원반 음영을 그린다.
pub fn draw_base(
    pm: &mut Pixmap,
    o: &Ortho,
    countries: &[GlobeCountry],
    style: &GlobeStyle,
    relief: Option<(&Shade, f32)>,
) {
    let id = Transform::identity();
    let s = style.space;
    pm.fill(Color::from_rgba8(s[0], s[1], s[2], 255));
    let (cx, cy, r) = (o.cx as f32, o.cy as f32, o.r as f32);
    let k = r / (r * 1.12);
    radial(
        pm,
        (cx, cy),
        r * 1.12,
        vec![
            GradientStop::new(0.0, rgba(style.air, 0.0)),
            GradientStop::new((k - 0.04).max(0.0), rgba(style.air, 0.0)),
            GradientStop::new(k, rgba(style.air, 0.55)),
            GradientStop::new(1.0, rgba(style.air, 0.0)),
        ],
        None,
        0.80,
    );
    let Some(disc_path) = PathBuilder::from_circle(cx, cy, r) else {
        return;
    };
    pm.fill_path(
        &disc_path,
        &paint(style.sea, 1.0),
        FillRule::Winding,
        id,
        None,
    );
    let mut gb = PathBuilder::new();
    for run in graticule(o) {
        gb.move_to(run[0].0, run[0].1);
        for p in &run[1..] {
            gb.line_to(p.0, p.1);
        }
    }
    if let Some(g) = gb.finish() {
        pm.stroke_path(&g, &paint(style.grid, 1.0), &stroke(1.2), id, None);
    }
    let mut fb = PathBuilder::new();
    let mut bb = PathBuilder::new();
    let mut projected = Vec::new();
    for c in countries.iter().filter(|c| !c.hidden(o)) {
        for ring in &c.rings {
            projected.clear();
            projected.extend(ring.iter().map(|&v| o.view(v)));
            let pts = o.fill_projected(&projected);
            if pts.len() >= 3 {
                fb.move_to(pts[0].0, pts[0].1);
                for p in &pts[1..] {
                    fb.line_to(p.0, p.1);
                }
                fb.close();
            }
            for run in o.projected_runs(projected.iter().chain(projected.first()).copied()) {
                bb.move_to(run[0].0, run[0].1);
                for p in &run[1..] {
                    bb.line_to(p.0, p.1);
                }
            }
        }
    }
    if let Some(f) = fb.finish() {
        pm.fill_path(&f, &paint(style.land, 1.0), FillRule::EvenOdd, id, None);
    }
    if let Some(b) = bb.finish() {
        pm.stroke_path(&b, &paint(style.border, 1.0), &stroke(1.2), id, None);
    }
    if let Some((sh, k)) = relief {
        apply_relief(pm, o, sh, k);
    }
    shade_disc(pm, o, &disc_path);
}

/// 지형 음영 곱의 범위. 테마 색이 늘 앞서도록 평면 지도(0.3–1.35)보다 좁게 둔다.
const RELIEF_MIN: f32 = 0.62;
const RELIEF_MAX: f32 = 1.22;

/// 원반 안 픽셀마다 역정사영으로 경위도를 구해 음영기복 값을 곱한다(값/206 < 1이면 그늘, > 1이면 볕드는 사면).
/// 바다·평지(206)는 그대로이고, 가장자리(정면 성분 0–0.2)로 갈수록 약해진다(눌린 픽셀의 계단 무늬를 막는다).
pub fn apply_relief(pm: &mut Pixmap, o: &Ortho, sh: &Shade, strength: f32) {
    let strength = strength.clamp(0.0, 1.0);
    if strength <= 0.0 || sh.w == 0 || sh.h == 0 {
        return;
    }
    let (w, h) = (pm.width() as i64, pm.height() as i64);
    let (cx, cy, r) = (o.cx, o.cy, o.r);
    if r <= 0.0 {
        return;
    }
    let v0 = ((cy - r).floor() as i64).clamp(0, h);
    let v1 = ((cy + r).ceil() as i64 + 1).clamp(0, h);
    let mut columns = vec![[0.0; 3]; w as usize];
    for (u, column) in columns.iter_mut().enumerate() {
        let x = (u as f64 + 0.5 - cx) / r;
        *column = [x * x, x * o.east[0], x * o.east[1]];
    }
    let data = pm.data_mut();
    for v in v0..v1 {
        let y = (cy - (v as f64 + 0.5)) / r;
        let rest = 1.0 - y * y;
        if rest <= 0.0 {
            continue;
        }
        let half = rest.sqrt() * r;
        let u0 = ((cx - half).floor() as i64).clamp(0, w);
        let u1 = ((cx + half).ceil() as i64 + 1).clamp(0, w);
        let base = [y * o.north[0], y * o.north[1], y * o.north[2]];
        let start = ((v * w + u0) * 4) as usize;
        let end = ((v * w + u1) * 4) as usize;
        for (pixel, &[x2, east_x, east_y]) in data[start..end]
            .chunks_exact_mut(4)
            .zip(&columns[u0 as usize..u1 as usize])
        {
            let z2 = rest - x2;
            if z2 <= 0.0 {
                continue;
            }
            let z = z2.sqrt();
            let g = [
                base[0] + east_x + z * o.front[0],
                base[1] + east_y + z * o.front[1],
                base[2] + z * o.front[2],
            ];
            let lon = g[1].atan2(g[0]).to_degrees();
            let lat = g[2].clamp(-1.0, 1.0).asin().to_degrees();
            let d =
                (sh.sample(lon, lat) / SHADE_FLAT - 1.0) * strength * ((z / 0.2).min(1.0) as f32);
            if d.abs() < 0.004 {
                continue;
            }
            let k = (1.0 + d).clamp(RELIEF_MIN, RELIEF_MAX);
            let a = pixel[3] as f32;
            for c in &mut pixel[..3] {
                *c = (*c as f32 * k).min(a).round() as u8;
            }
        }
    }
}

/// 원반 음영: 왼쪽 위는 살짝 밝게, 가장자리는 어둡게(구처럼 보이게)
pub fn shade_disc(pm: &mut Pixmap, o: &Ortho, disc_path: &tiny_skia::Path) {
    let (cx, cy, r) = (o.cx as f32, o.cy as f32, o.r as f32);
    radial(
        pm,
        (cx - 0.35 * r, cy - 0.4 * r),
        r * 1.1,
        vec![
            GradientStop::new(0.0, Color::from_rgba8(255, 255, 255, 30)),
            GradientStop::new(0.7, Color::from_rgba8(255, 255, 255, 0)),
        ],
        Some(disc_path),
        0.0,
    );
    radial(
        pm,
        (cx, cy),
        r,
        vec![
            GradientStop::new(0.0, Color::from_rgba8(0, 0, 0, 0)),
            GradientStop::new(0.72, Color::from_rgba8(0, 0, 0, 0)),
            GradientStop::new(1.0, Color::from_rgba8(0, 0, 0, 110)),
        ],
        Some(disc_path),
        0.66,
    );
}

/// 한 나라를 강조색으로 채운다(글로 3겹 + 채움). 국경 선은 호출자가 그린다.
pub fn fill_country(pm: &mut Pixmap, o: &Ortho, c: &GlobeCountry, color: [u8; 4], alpha: f32) {
    if c.hidden(o) || alpha <= 0.0 {
        return;
    }
    let mut pb = PathBuilder::new();
    c.fill_path(o, &mut pb);
    let Some(path) = pb.finish() else { return };
    pm.fill_path(
        &path,
        &paint(color, alpha),
        FillRule::EvenOdd,
        Transform::identity(),
        None,
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 투명한 중심을 건너뛰어도 흔들림, 축소, 확대와 화면 밖 원에서 가장자리까지 같아야 한다.
    #[test]
    fn transparent_center_preserves_pixels() {
        for (x, y, r) in [
            (111.4, 91.6, 80.3),
            (128.0, 96.0, 64.0),
            (20.5, 90.1, 130.0),
            (120.3, 80.8, 400.1),
            (0.0, 0.0, 240.0),
        ] {
            let render = |clear| {
                let mut pm = Pixmap::new(256, 192).unwrap();
                pm.fill(Color::from_rgba8(29, 71, 105, 255));
                radial(
                    &mut pm,
                    (x, y),
                    r,
                    vec![
                        GradientStop::new(0.0, Color::TRANSPARENT),
                        GradientStop::new(0.72, Color::TRANSPARENT),
                        GradientStop::new(1.0, Color::from_rgba8(0, 0, 0, 110)),
                    ],
                    None,
                    clear,
                );
                pm
            };
            assert!(render(0.0).data() == render(0.66).data(), "{x}, {y}, {r}");
        }
    }

    /// 국경을 닫을 때 첫 점을 복사한 기존 경로와 투영 순서가 같은지 확인한다.
    #[test]
    fn projected_border_preserves_limb_crossings() {
        let o = Ortho::new(30.0, 15.0, 1.0, (960.0, 540.0), (0.2, -0.3));
        let ring = vec![
            unit(-100.0, 0.0),
            unit(5.0, 8.0),
            unit(60.0, 0.0),
            unit(160.0, 0.0),
        ];
        let mut closed = ring.clone();
        closed.push(ring[0]);
        let country = GlobeCountry {
            iso: "ABC".into(),
            rings: vec![ring],
            center: unit(0.0, 0.0),
            reach: 1.0,
        };
        assert_eq!(country.border_runs(&o), o.front_runs(&closed));
    }
}
