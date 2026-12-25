use std::path::PathBuf;

use serde::Deserialize;
use tiny_skia::{FillRule, FilterQuality, Paint, Pattern, Pixmap, Rect, SpreadMode, Transform};
#[cfg(feature = "footage")]
use vengine_core::SceneRenderer;
use vengine_core::draw::{mix, parse_hex};
use vengine_core::effects::{EXIT_FADE, ease, exit_alpha, prog};
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, TextBox, TimeRef, Timeline};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

use crate::camera::{Cam, merc};
use crate::marks::{LineStyle, stroke_styled};
use crate::plates::{paint, stroke};
use crate::prepared::{Proj, circle};
use crate::{Result, globe};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Scale {
    pub title: String,
    pub stops: Vec<Stop>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Stop {
    value: f64,
    color: String,
    label: Option<String>,
}

impl Scale {
    /// 설정에 지정된 색상 목록을 해석한다.
    pub fn colors(&self) -> Result<Vec<[u8; 4]>> {
        if self.title.trim().is_empty()
            || !(2..=9).contains(&self.stops.len())
            || !(self.stops.last().map_or(0.0, |s| s.value)
                - self.stops.first().map_or(0.0, |s| s.value))
            .is_finite()
            || self
                .stops
                .windows(2)
                .any(|s| s[0].value >= s[1].value || !(s[1].value - s[0].value).is_finite())
        {
            return Err(Error::Scene(
                "color_scale에는 제목과 값이 증가하는 색 기준점 2~9개가 필요합니다.".into(),
            ));
        }
        self.stops
            .iter()
            .map(|s| {
                parse_hex(&s.color).ok_or_else(|| {
                    Error::Scene(format!("color_scale의 색 {}을 읽을 수 없습니다.", s.color))
                })
            })
            .collect()
    }

    /// 색상 목록 colors에서 값 value에 대응하는 색을 구한다.
    pub fn color(&self, colors: &[[u8; 4]], value: f64) -> [u8; 4] {
        let i = self.stops.partition_point(|s| s.value < value);
        match i {
            0 => colors[0],
            i if i == colors.len() => colors[i - 1],
            i => {
                let (a, b) = (self.stops[i - 1].value, self.stops[i].value);
                mix(colors[i - 1], colors[i], ((value - a) / (b - a)) as f32)
            }
        }
    }

    /// 색상 구간 colors와 카메라 cam에 맞춰 위도별 채색을 준비한다.
    pub fn latitude_paint(&self, colors: &[[u8; 4]], cam: &Cam) -> Paint<'static> {
        use tiny_skia::{Color, GradientStop, LinearGradient, Point};

        let min_y = crate::camera::merc(0., -85.).1;
        let max_y = -min_y;
        let mut samples: Vec<f64> = (-85..=85).map(f64::from).collect();
        samples.extend(
            self.stops
                .iter()
                .filter_map(|s| (-85.0..=85.0).contains(&s.value).then_some(s.value)),
        );
        samples.sort_by(f64::total_cmp);
        samples.dedup();
        let stops = samples
            .into_iter()
            .rev()
            .map(|lat| {
                let y = crate::camera::merc(0., lat).1;
                let [r, g, b, a] = self.color(colors, lat);
                GradientStop::new(
                    ((max_y - y) / (max_y - min_y)) as f32,
                    Color::from_rgba8(r, g, b, a),
                )
            })
            .collect();
        let (_, top) = cam.scr(cam.cx, max_y);
        let (_, bottom) = cam.scr(cam.cx, min_y);
        LinearGradient::new(
            Point::from_xy(0., top),
            Point::from_xy(0., bottom),
            stops,
            SpreadMode::Pad,
            Transform::identity(),
        )
        .map_or_else(
            || paint(self.color(colors, 0.), 1.),
            |shader| Paint {
                shader,
                anti_alias: true,
                ..Paint::default()
            },
        )
    }

    /// 위도별 색상 기준점의 범위와 순서를 확인한다.
    pub fn latitude_stops_valid(&self) -> bool {
        self.stops.iter().all(|s| (-90.0..=90.0).contains(&s.value))
    }

    /// 색상 목록 colors, 글자 엔진 te, 글자색 ink와 가용 폭 width로 범례를 배치한다.
    pub fn legend(&self, colors: &[[u8; 4]], te: &TextEngine, ink: [u8; 4], width: u32) -> Legend {
        let w = (width as f32 * 0.65).min(480.0);
        let layout = |text, size| te.layout(&[Run { text, color: ink }], size, Weight::Bold, w);
        Legend {
            title: layout(self.title.clone(), 24.0),
            ticks: self
                .stops
                .iter()
                .map(|s| layout(s.label.clone().unwrap_or_else(|| s.value.to_string()), 20.0))
                .collect(),
            ramp: (0..128)
                .map(|i| {
                    let min = self.stops[0].value;
                    let max = self.stops[self.stops.len() - 1].value;
                    let u = i as f64 / 127.0;
                    self.color(colors, min * (1.0 - u) + max * u)
                })
                .collect(),
            positions: self
                .stops
                .iter()
                .map(|s| {
                    ((s.value - self.stops[0].value)
                        / (self.stops.last().unwrap().value - self.stops[0].value))
                        as f32
                })
                .collect(),
            w,
        }
    }
}

pub(crate) struct Legend {
    title: Layout,
    ticks: Vec<Layout>,
    ramp: Vec<[u8; 4]>,
    positions: Vec<f32>,
    w: f32,
}

impl Legend {
    /// 글자 엔진 te와 배경색 bg로 범례를 pm에 그리고 글자 위치를 log에 남긴다.
    pub fn draw(&self, pm: &mut Pixmap, te: &TextEngine, bg: [u8; 4], log: &mut Vec<TextBox>) {
        let w = self.w;
        let x = pm.width() as f32 - w - 56.0;
        let y = pm.height() as f32 * 0.07;
        let title_h = self.title.height;
        let tick_h = self.ticks.iter().map(|l| l.height).fold(0.0, f32::max);
        let id = Transform::identity();
        if let Some(card) = vengine_core::draw::rounded_rect(
            x - 16.,
            y - 12.,
            w + 32.,
            title_h + 2. * tick_h + 54.,
            12.,
        ) {
            pm.fill_path(&card, &paint(bg, 0.94), FillRule::Winding, id, None);
        }
        log.push(te.draw(pm, &self.title, x, y, Align::Left, 1., 0.));
        let bar_y = y + title_h + 8.;
        let sw = w / self.ramp.len() as f32;
        for (i, &color) in self.ramp.iter().enumerate() {
            if let Some(rect) = Rect::from_xywh(x + i as f32 * sw, bar_y, sw + 0.5, 14.) {
                pm.fill_rect(rect, &paint(color, 1.), id, None);
            }
        }
        for (i, tick) in self.ticks.iter().enumerate() {
            let u = self.positions[i];
            let tx = (x + w * u).clamp(
                x + tick.width / 2.,
                (x + w - tick.width / 2.).max(x + tick.width / 2.),
            );
            log.push(te.draw(
                pm,
                tick,
                tx,
                bar_y + 20. + (i % 2) as f32 * tick_h,
                Align::Center,
                1.,
                0.,
            ));
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LatitudeScale {
    pub equator_label: Option<String>,
}

pub(crate) fn draw_equator(
    pm: &mut Pixmap,
    cam: &Cam,
    te: &TextEngine,
    label: &Layout,
    ink: [u8; 4],
    bg: [u8; 4],
    log: &mut Vec<TextBox>,
) {
    let (_, y) = cam.geo(0., 0.);
    let (w, h) = (pm.width() as f32, pm.height() as f32);
    if !(0.0..h).contains(&y) {
        return;
    }
    stroke_styled(pm, &[(0., y), (w, y)], LineStyle::Dashed, 2., ink, 0.82);
    let x = w * 0.07;
    let y = (y - label.height - 10.).max(5.);
    if let Some(pill) =
        vengine_core::draw::rounded_rect(x - 8., y - 4., label.width + 16., label.height + 8., 6.)
    {
        pm.fill_path(
            &pill,
            &paint(bg, 0.9),
            FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
    log.push(te.draw(pm, label, x, y, Align::Left, 1., 0.));
}

fn duration() -> f32 {
    0.7
}
fn dotted() -> LineStyle {
    LineStyle::Dotted
}
fn width() -> f32 {
    4.0
}

pub(crate) fn geo_ok(lon: f64, lat: f64) -> bool {
    (-180.0..=180.0).contains(&lon) && (-90.0..=90.0).contains(&lat)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Circle {
    lon: f64,
    lat: f64,
    radius_km: f64,
    at: TimeRef,
    until: Option<TimeRef>,
    #[serde(default = "duration")]
    dur: f32,
    #[serde(default = "dotted")]
    style: LineStyle,
    #[serde(default = "width")]
    width: f32,
    color: Option<String>,
}

fn times(
    tl: &Timeline,
    at: &TimeRef,
    until: Option<&TimeRef>,
    field: &str,
) -> Result<(f32, Option<f32>)> {
    let at = tl.resolve(at);
    let until = until.map(|u| tl.resolve(u));
    if until.is_some_and(|u| u <= at) {
        return Err(Error::Scene(format!(
            "{field}.until은 at보다 늦어야 합니다."
        )));
    }
    Ok((at, until))
}

impl Circle {
    /// 지도 부가 요소의 설정값을 검사한다.
    pub fn validate(&self) -> Vec<String> {
        let mut out = Vec::new();
        let valid = geo_ok(self.lon, self.lat)
            && (0.0 < self.radius_km && self.radius_km < std::f64::consts::PI * 6371.0088)
            && (self.dur > 0.0 && self.dur.is_finite());
        if !valid {
            out.push("경위도, 반구 둘레 미만의 양수 radius_km와 양수 dur이 필요합니다.".into());
        }
        crate::body::check_line("circles", 0., self.width, self.color.as_deref(), &mut out);
        out
    }

    /// 시간표 tl과 강조색 accent를 적용해 지도 요소를 준비한다.
    pub fn prepare(&self, tl: &Timeline, accent: [u8; 4]) -> Result<CircleR> {
        let (at, until) = times(tl, &self.at, self.until.as_ref(), "circles")?;
        Ok(CircleR {
            lon: self.lon,
            lat: self.lat,
            radius_km: self.radius_km,
            at,
            until,
            dur: self.dur,
            width: self.width,
            style: self.style,
            color: self.color.as_deref().and_then(parse_hex).unwrap_or(accent),
        })
    }
}

pub(crate) struct CircleR {
    lon: f64,
    lat: f64,
    radius_km: f64,
    at: f32,
    until: Option<f32>,
    dur: f32,
    width: f32,
    style: LineStyle,
    color: [u8; 4],
}

fn circle_points(lon: f64, lat: f64, km: f64) -> Vec<[f64; 2]> {
    let (slat, clat) = lat.to_radians().sin_cos();
    let (slon, clon) = lon.to_radians().sin_cos();
    let center = globe::unit(lon, lat);
    let north = [-slat * clon, -slat * slon, clat];
    let east = [-slon, clon, 0.0];
    let (sd, cd) = (km / 6371.0088).sin_cos();
    (0..=180)
        .map(|i| {
            let bearing = i as f64 * std::f64::consts::TAU / 180.;
            let (sb, cb) = bearing.sin_cos();
            let [x, y, z]: [f64; 3] =
                std::array::from_fn(|j| cd * center[j] + sd * (cb * north[j] + sb * east[j]));
            [y.atan2(x).to_degrees(), z.atan2(x.hypot(y)).to_degrees()]
        })
        .collect()
}

impl CircleR {
    /// 시각 t에서 투영 방식 proj에 맞춰 지도 요소를 pm에 그린다.
    pub fn draw(&self, pm: &mut Pixmap, proj: &Proj, t: f32) {
        let u = ease(prog(t, self.at, self.at + self.dur));
        let a = exit_alpha(t, self.until, EXIT_FADE) * (u * 4.).min(1.);
        if a <= 0. {
            return;
        }
        let points = circle_points(self.lon, self.lat, self.radius_km * u as f64);
        let draw = |pm: &mut Pixmap, run: &[(f32, f32)]| {
            stroke_styled(pm, run, self.style, self.width, self.color, a)
        };
        match proj {
            Proj::Flat(cam) => {
                let coords = crate::draw::route_points(&points);
                let turn = std::f64::consts::TAU;
                let base = ((cam.cx - coords[0].0) / turn).round() * turn;
                for off in [base - turn, base, base + turn] {
                    let path: Vec<_> = coords.iter().map(|&(x, y)| cam.scr(x + off, y)).collect();
                    draw(pm, &path);
                }
            }
            Proj::Globe(o) => {
                let points: Vec<_> = points
                    .iter()
                    .map(|&[lon, lat]| globe::unit(lon, lat))
                    .collect();
                for run in o.front_runs(&points) {
                    draw(pm, &run);
                }
            }
        }
    }
}

fn inset_factor() -> f64 {
    3.0
}
fn inset_size() -> f32 {
    0.43
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Inset {
    lon: f64,
    lat: f64,
    at: TimeRef,
    until: Option<TimeRef>,
    #[serde(default = "duration")]
    dur: f32,
    #[serde(default = "inset_factor")]
    factor: f64,
    #[serde(default = "inset_size")]
    size: f32,
    center: Option<[f32; 2]>,
    image: Option<PathBuf>,
    clip: Option<PathBuf>,
    rights: Option<String>,
}

impl Inset {
    /// 선택한 투영 방식 projection에서 지도 설정이 유효한지 검사한다.
    pub fn validate(&self, projection: crate::Projection) -> Result<()> {
        let media = self.image.as_ref().or(self.clip.as_ref());
        let valid = geo_ok(self.lon, self.lat)
            && (1.01..=20.).contains(&self.factor)
            && (0.12..=0.7).contains(&self.size)
            && (self.dur > 0. && self.dur.is_finite())
            && !self
                .center
                .is_some_and(|xy| xy.iter().any(|p| !(0.0..=1.0).contains(p)));
        if !valid {
            return Err(Error::Scene("inset의 경위도, factor(1.01~20), size(0.12~0.7), dur(양수), center([x, y], 각각 0~1)를 확인하세요.".into()));
        }
        if self.image.is_some() && self.clip.is_some() {
            return Err(Error::Scene(
                "inset에는 image와 clip 중 하나만 쓸 수 있습니다.".into(),
            ));
        }
        if media
            .is_some_and(|p| p.as_os_str().is_empty() || crate::body::blank(self.rights.as_deref()))
        {
            return Err(Error::Scene(
                "inset의 image 또는 clip에는 사용 근거 rights가 필요합니다.".into(),
            ));
        }
        if media.is_none() && projection == crate::Projection::Globe {
            return Err(Error::Scene(
                "지도 확대 inset은 mercator 투영에서 사용하세요.".into(),
            ));
        }
        #[cfg(not(feature = "footage"))]
        if self.clip.is_some() {
            return Err(Error::Scene(
                "inset.clip에는 footage 기능이 필요합니다.".into(),
            ));
        }
        Ok(())
    }

    /// 렌더링 정보 ctx와 장면 scene, 키 목록 keys로 지도 요소를 준비한다.
    pub fn prepare(
        &self,
        ctx: &PrepareCtx,
        scene: &Scene,
        keys: &[crate::camera::CamKey],
    ) -> Result<InsetR> {
        let (at, until) = times(ctx.timeline, &self.at, self.until.as_ref(), "inset")?;
        let diameter = (ctx.size.0.min(ctx.size.1) as f32 * self.size)
            .round()
            .max(2.) as u32;
        let (cx, cy) = merc(self.lon, self.lat);
        let cam = Cam {
            cx,
            cy,
            s: crate::camera::interpolate(keys, at).s * self.factor,
            w: diameter as f64,
            h: diameter as f64,
        };
        let image = self
            .image
            .as_ref()
            .map(|f| {
                vengine_image::load_fitted(
                    &ctx.episode_dir.join(f),
                    diameter,
                    diameter,
                    vengine_image::Fit::Cover,
                )
                .map_err(|e| Error::Scene(format!("inset.image: {e}")))
            })
            .transpose()?;
        #[cfg(feature = "footage")]
        let footage = self
            .clip
            .as_ref()
            .map(|path| -> Result<_> {
                let duration = vengine_footage::clip_duration(&ctx.episode_dir.join(path))?;
                let mut child = scene.clone();
                child.kind = "footage".into();
                child.body = serde_json::json!({"clip": path, "out": duration});
                let mut video = vengine_footage::FootageScene::from_scene(&child)?;
                video.prepare(&PrepareCtx {
                    size: (diameter, diameter),
                    ..*ctx
                })?;
                Ok(video)
            })
            .transpose()?;
        #[cfg(not(feature = "footage"))]
        let _ = scene;
        Ok(InsetR {
            lon: self.lon,
            lat: self.lat,
            center: self.center,
            at,
            until,
            dur: self.dur,
            diameter,
            cam,
            image,
            plates: Vec::new(),
            #[cfg(feature = "footage")]
            footage,
        })
    }
}

pub(crate) struct InsetR {
    lon: f64,
    lat: f64,
    center: Option<[f32; 2]>,
    at: f32,
    until: Option<f32>,
    dur: f32,
    diameter: u32,
    pub cam: Cam,
    image: Option<Pixmap>,
    pub plates: Vec<crate::plates::Plate>,
    #[cfg(feature = "footage")]
    footage: Option<vengine_footage::FootageScene>,
}

impl InsetR {
    /// 영상 등 대체 배경 대신 지도를 그려야 하는지 판별한다.
    pub fn map(&self) -> bool {
        #[cfg(feature = "footage")]
        if self.footage.is_some() {
            return false;
        }
        self.image.is_none()
    }

    /// 장면 scene과 진행 상태 p, 투영 proj 및 프레임 정보 ctx로 캔버스 pm에 그린다.
    pub fn draw(
        &self,
        pm: &mut Pixmap,
        scene: &crate::MapScene,
        p: &crate::prepared::Prepared,
        proj: &Proj,
        ctx: &DrawCtx,
    ) {
        let u = ease(prog(ctx.t, self.at, self.at + self.dur));
        let a = exit_alpha(ctx.t, self.until, EXIT_FADE);
        if u <= 0. || a <= 0. {
            return;
        }
        let (w, h) = (pm.width() as f32, pm.height() as f32);
        let Some((anchor, vis)) = proj.place(self.lon, self.lat) else {
            return;
        };
        let a = a * vis;
        let d = self.diameter as f32;
        let r = d / 2.;
        let (x, y) = self.center.map_or(anchor, |[x, y]| (x * w, y * h));
        let x = x.clamp(r + 6., (w - r - 6.).max(r + 6.));
        let y = y.clamp(
            r + 6.,
            (crate::marks::caption_band(w, h).0 - r - 6.).max(r + 6.),
        );
        let Some(path) = circle(x, y, r * u) else {
            return;
        };
        let mut frame;
        let image = if let Some(image) = &self.image {
            image
        } else {
            let Some(buf) = Pixmap::new(self.diameter, self.diameter) else {
                return;
            };
            frame = buf;
            #[cfg(feature = "footage")]
            if let Some(video) = &self.footage {
                video.draw(
                    &mut frame,
                    &DrawCtx {
                        size: (self.diameter, self.diameter),
                        span: (self.at, ctx.span.1),
                        ..*ctx
                    },
                );
            }
            if self.map() {
                scene.flat_base(&mut frame, p, &self.plates, &self.cam, ctx.t, false);
                for c in &p.circles {
                    c.draw(&mut frame, &Proj::Flat(self.cam), ctx.t);
                }
            }
            &frame
        };
        let id = Transform::identity();
        if let Some(rect) = Rect::from_xywh(0., 0., w, h) {
            pm.fill_rect(rect, &paint([0, 0, 0, 255], 0.56 * a * u), id, None);
        }
        let shader = Pattern::new(
            image.as_ref(),
            SpreadMode::Pad,
            FilterQuality::Bilinear,
            a,
            Transform::from_scale(u, u).post_translate(x - r * u, y - r * u),
        );
        pm.fill_path(
            &path,
            &Paint {
                shader,
                anti_alias: true,
                ..Paint::default()
            },
            FillRule::Winding,
            id,
            None,
        );
        pm.stroke_path(&path, &paint(p.ink, a), &stroke(4.), id, None);
    }
}
