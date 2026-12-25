use vengine_core::{Scene, Timeline};

use crate::camera::{CamKey, interpolate};
use crate::globe::Ortho;
use crate::marks::caption_band;
use crate::{Body, Projection, camera_keys, imagery};

/// 표식이 나타난 뒤 이만큼(1080p 기준 px) 넘게 움직이면 미끄러진다고 본다.
pub const SLIDE_PX: f32 = 60.0;
/// 표식 등장 애니메이션(튀어나오기) 길이. 이 뒤부터 위치를 잰다.
pub const SETTLE_SECS: f32 = 0.6;
/// 음영기복 래스터(21600 px / 2π rad)의 라디안당 픽셀
pub const SHADE_PX_PER_RAD: f64 = 21600.0 / (2.0 * std::f64::consts::PI);
/// 줌(라디안당 화면 px)이 래스터의 이 배수를 넘으면 판이 눈에 띄게 흐리다.
pub const ZOOM_SOFT_FACTOR: f64 = 2.0;
/// 메르카토르가 자르는 위도
pub const MERC_LAT_LIMIT: f64 = 85.0;
/// 화면 가장자리 여유(px, 1080p 기준)
const EDGE_PX: f32 = 24.0;
/// 잴 간격(초)
const STEP: f32 = 0.1;

/// 검수 결과 한 건
#[derive(Debug, Clone, PartialEq)]
pub struct MapFinding {
    /// 짧은 분류(`camera_moving_at_start`, `mark_slides`, `mark_offscreen`, `mark_in_caption`,
    /// `overview_missing`, `overview_timing`, `territory_missing`, `territory_ends_early`, `mark_far_side`, `lat_clipped`, `zoom_soft`, `imagery_missing`)
    pub code: &'static str,
    /// 문제가 보이는 시각(초)
    pub t: f32,
    pub message: String,
}

struct Mark {
    what: String,
    lon: f64,
    lat: f64,
    at: f32,
    until: Option<f32>,
    /// 자막 띠 검사 대상(핀·배지). 콜아웃·라벨은 렌더가 알아서 띠를 피한다.
    band: bool,
}

/// 지도 장면 하나를 검사한다. `size`는 출력 크기(px), `span`은 장면이 화면에 나오는 구간(초).
/// map이 아니거나 본문을 읽을 수 없으면 빈 목록(검증 단계가 따로 막는다).
pub fn audit_scene(
    scene: &Scene,
    tl: &Timeline,
    size: (u32, u32),
    span: (f32, f32),
) -> Vec<MapFinding> {
    if scene.kind != "map" {
        return Vec::new();
    }
    let Ok(b) = serde_json::from_value::<Body>(scene.body.clone()) else {
        return Vec::new();
    };
    if b.camera.is_empty() {
        return Vec::new();
    }
    let (w, h) = (size.0 as f32, size.1 as f32);
    let k = h.min(w) / 1080.0;
    let globe = b.projection == Projection::Globe;
    let keys: Vec<CamKey> = camera_keys(&b, tl, size, span);
    let (start, end) = span;
    let mut out = Vec::new();

    crate::overview::audit(&b, tl, &keys, size, span, &mut out);

    for pair in keys.windows(2) {
        let (a, z) = (pair[0], pair[1]);
        if a.t < start - 0.05 && z.t > start + 0.05 && moves(a, z) {
            let done = ((start - a.t) / (z.t - a.t) * 100.0).round();
            out.push(MapFinding {
                code: "camera_moving_at_start",
                t: start,
                message: format!(
                    "장면이 시작될 때 카메라가 이미 {done}% 움직였다({:.1}초 키 → {:.1}초 키, 장면 시작 {:.1}초). 이동 첫 키를 장면 첫 문장 시작(`nXX.start`) 이후로 옮긴다",
                    a.t, z.t, start
                ),
            });
        }
    }

    if !globe {
        let over: Vec<String> = b
            .camera
            .iter()
            .map(|c| c.lat)
            .chain(b.pins.iter().map(|p| p.lat))
            .chain(b.markers.iter().map(|m| m.lat))
            .chain(b.callouts.iter().map(|c| c.lat))
            .filter(|lat| lat.abs() > MERC_LAT_LIMIT)
            .map(|lat| format!("{lat:.1}°"))
            .collect();
        if !over.is_empty() {
            out.push(MapFinding {
                code: "lat_clipped",
                t: start,
                message: format!(
                    "평면 지도는 위도 ±{MERC_LAT_LIMIT}°에서 잘린다({}). 극지방은 `projection: \"globe\"`로 보인다",
                    over.join(", ")
                ),
            });
        }
    }

    if !globe {
        let shade_limit = SHADE_PX_PER_RAD * ZOOM_SOFT_FACTOR;
        let im = b
            .imagery
            .as_ref()
            .and_then(|im| imagery::source(&im.source).map(|src| (src, im)));
        let limit_at = |zoom: f64| -> (f64, Option<&imagery::Source>) {
            match im {
                Some((src, im)) if imagery::alpha(zoom, im.from_zoom, im.full_zoom) >= 0.9 => (
                    imagery::tile_px_per_rad(src.max_z) * ZOOM_SOFT_FACTOR,
                    Some(src),
                ),
                _ => (shade_limit, None),
            }
        };
        if let Some(key) = keys
            .iter()
            .filter(|c| c.zoom > limit_at(c.zoom).0)
            .max_by(|a, b| a.zoom.total_cmp(&b.zoom))
        {
            let (limit, src) = limit_at(key.zoom);
            let message = match src {
                Some(src) => format!(
                    "줌 {:.0}이 위성 사진 {}의 해상도 한계(z{}, 약 {:.0})를 넘어 사진이 흐리다. 더 가까이는 3D 장면(video-3d-map 건물 스크립트)으로 넘긴다",
                    key.zoom, src.id, src.max_z, limit
                ),
                None => format!(
                    "줌 {:.0}이 지형 음영 해상도 한계(약 {:.0})를 넘어 지도 판이 흐리다. 도시·건물 수준은 `imagery`(위성 사진)나 3D 장면으로 넘긴다",
                    key.zoom, limit
                ),
            };
            out.push(MapFinding {
                code: "zoom_soft",
                t: key.t,
                message,
            });
        }
    }

    if let Ok(Some((src, ids))) = imagery::needed_tiles(scene, tl, size)
        && src.storage == imagery::Storage::Disk
    {
        let missing = ids
            .iter()
            .filter(|&&id| !imagery::tile_known(src, id))
            .count();
        if missing > 0 {
            out.push(MapFinding {
                code: "imagery_missing",
                t: start,
                message: format!(
                    "위성 사진 {} 타일 {missing}개(필요 {}개)가 캐시에 없다. `vengine data imagery <episode.json>`으로 받는다",
                    src.id,
                    ids.len()
                ),
            });
        }
    }

    let mut marks: Vec<Mark> = Vec::new();
    for p in &b.pins {
        let what = if p.label.is_empty() {
            "핀".to_string()
        } else {
            format!("핀 '{}'", p.label)
        };
        marks.push(Mark {
            what,
            lon: p.lon,
            lat: p.lat,
            at: tl.resolve(&p.at),
            until: None,
            band: true,
        });
    }
    for m in &b.markers {
        let what = if m.label.is_empty() {
            "배지".to_string()
        } else {
            format!("배지 '{}'", m.label)
        };
        marks.push(Mark {
            what,
            lon: m.lon,
            lat: m.lat,
            at: tl.resolve(&m.at),
            until: m.until.as_ref().map(|u| tl.resolve(u)),
            band: true,
        });
    }
    for c in &b.callouts {
        marks.push(Mark {
            what: format!("콜아웃 '{}'", c.title),
            lon: c.lon,
            lat: c.lat,
            at: tl.resolve(&c.at),
            until: c.until.as_ref().map(|u| tl.resolve(u)),
            band: false,
        });
    }
    for l in &b.labels {
        if let (Some(lon), Some(lat)) = (l.lon, l.lat) {
            marks.push(Mark {
                what: format!("라벨 '{}'", l.text),
                lon,
                lat,
                at: tl.resolve(&l.at),
                until: l.until.as_ref().map(|u| tl.resolve(u)),
                band: false,
            });
        }
    }

    let place = |t: f32, lon: f64, lat: f64| -> Option<(f32, f32)> {
        if globe {
            Ortho::at(&keys, t, (w as f64, h as f64), (0.0, 0.0), b.globe_center)
                .place(lon, lat)
                .map(|(p, _)| p)
        } else {
            Some(
                interpolate(&keys, t)
                    .sized(w as f64, h as f64)
                    .geo_near(lon, lat),
            )
        }
    };
    let (band0, band1) = caption_band(w, h);
    let edge = EDGE_PX * k;
    for (i, route) in b.routes.iter().enumerate() {
        use crate::{globe, marks};
        use vengine_core::effects::{ease, prog};
        let Some(tr) = route.travel.as_ref().filter(|tr| tr.cue.is_some()) else {
            continue;
        };
        if route.points.len() < 2 {
            continue;
        }
        let from = tl.resolve(&route.from);
        let to = tl.resolve(&route.to);
        let last = route
            .until
            .as_ref()
            .map(|u| tl.resolve(u))
            .unwrap_or(end)
            .min(end);
        let r = tr.size / 2. + marks::BADGE_RING;
        let pts = marks::bend(&crate::draw::route_points(&route.points), route.curve);
        let arc = if globe {
            globe::arc_curved(&route.points, route.curve)
        } else {
            Vec::new()
        };
        let samples = (((last - from) * 10.).ceil() as usize).clamp(1, 3600);
        for j in 0..=samples {
            let t = from + (last - from) * j as f32 / samples as f32;
            let f = ease(prog(t, from, to)).max(1e-4);
            let pos = if globe {
                let o = Ortho::at(&keys, t, (w as f64, h as f64), (0., 0.), b.globe_center);
                globe::arc_slice(&arc, 0., f)
                    .last()
                    .filter(|v| o.view(**v)[2] > 0.)
                    .map(|v| o.project_unit(*v).0)
            } else {
                let cam = interpolate(&keys, t).sized(w as f64, h as f64);
                let turn = std::f64::consts::TAU;
                let dx = ((cam.cx - pts[0].0) / turn).round() * turn;
                let screen: Vec<_> = pts.iter().map(|&(x, y)| cam.scr(x + dx, y)).collect();
                marks::point_at(&screen, f)
            };
            if pos.is_none_or(|(x, y)| {
                let top = y - 2. * r - 18.;
                x < r || x > w - r || top < 0. || y > h || (top <= band1 && y >= band0)
            }) {
                out.push(MapFinding {
                    code: "movement_clipped",
                    t,
                    message: format!(
                        "경로 {}의 이동 표식이 {:.1}초에 화면 밖이나 자막 영역에 놓입니다.",
                        i + 1,
                        t
                    ),
                });
                break;
            }
        }
    }
    for m in &marks {
        let t0 = m.at.max(start) + SETTLE_SECS;
        let t1 = m.until.unwrap_or(end).min(end) - 0.05;
        if t0 >= t1 {
            continue;
        }
        let Some(p0) = place(t0, m.lon, m.lat) else {
            out.push(MapFinding {
                code: "mark_far_side",
                t: t0,
                message: format!("{}이(가) {:.1}초에 지구본 뒷면에 있어 보이지 않는다. 카메라 중심을 표식 쪽으로 돌린다", m.what, t0),
            });
            continue;
        };
        let (mut far, mut far_t) = (0.0f32, t0);
        let base_scale = interpolate(&keys, t0).s;
        let mut unsafe_at = None;
        let mut t = t0;
        loop {
            if let Some(p) = place(t, m.lon, m.lat) {
                let ratio = if globe {
                    1.0
                } else {
                    (interpolate(&keys, t).s / base_scale) as f32
                };
                let expected_x = w * 0.5 + (p0.0 - w * 0.5) * ratio;
                let expected_y = h * 0.5 + (p0.1 - h * 0.5) * ratio;
                let d = (p.0 - expected_x).hypot(p.1 - expected_y);
                if p.0 < edge
                    || p.0 > w - edge
                    || p.1 < edge
                    || p.1 > h - edge
                    || (m.band && p.1 >= band0 && p.1 <= band1)
                {
                    unsafe_at.get_or_insert(t);
                }
                if d > far {
                    (far, far_t) = (d, t);
                }
            } else {
                unsafe_at.get_or_insert(t);
            }
            if t >= t1 {
                break;
            }
            t = (t + STEP).min(t1);
        }
        if far > SLIDE_PX * k {
            out.push(MapFinding {
                code: "mark_slides",
                t: m.at,
                message: format!(
                    "{}이(가) 나타난 뒤 확대·축소를 제외한 화면 이동량이 {:.0}px이다({:.1}초 등장 → {:.1}초). 카메라가 멈춘 뒤 나타나게 `at`을 마지막 카메라 키 이후로 옮긴다",
                    m.what,
                    far / k,
                    m.at,
                    far_t
                ),
            });
        }
        if let Some(tt) = unsafe_at {
            let when = if tt == t0 {
                "나타날 때"
            } else if tt == t1 {
                "끝날 때"
            } else {
                "이동 중"
            };
            let Some(p) = place(tt, m.lon, m.lat) else {
                out.push(MapFinding {
                    code: "mark_far_side",
                    t: tt,
                    message: format!(
                        "{}이(가) {when}({:.1}초) 지구본 뒷면으로 넘어간다",
                        m.what, tt
                    ),
                });
                continue;
            };
            if p.0 < edge || p.0 > w - edge || p.1 < edge || p.1 > h - edge {
                out.push(MapFinding {
                    code: "mark_offscreen",
                    t: tt,
                    message: format!(
                        "{}이(가) {when}({:.1}초) 화면 밖({:.0}, {:.0})에 있다. 카메라 중심·줌을 표식이 들어오게 고친다",
                        m.what, tt, p.0, p.1
                    ),
                });
            } else if m.band && p.1 >= band0 && p.1 <= band1 {
                out.push(MapFinding {
                    code: "mark_in_caption",
                    t: tt,
                    message: format!(
                        "{}이(가) {when}({:.1}초) 자막 띠(y {:.0})에 가린다. 카메라 중심 위도를 내려 표식을 위로 올린다",
                        m.what, tt, p.1
                    ),
                });
            }
        }
    }
    out
}

/// 두 키 사이에 화면이 눈에 띄게 바뀌는가(중심 이동 또는 줌 변화)
fn moves(a: CamKey, z: CamKey) -> bool {
    let dz = (z.zoom / a.zoom).ln().abs();
    let (ax, ay) = crate::camera::merc(a.lon, a.lat);
    let (zx, zy) = crate::camera::merc(z.lon, z.lat);
    let shift = ((zx - ax).powi(2) + (zy - ay).powi(2)).sqrt() * a.zoom.min(z.zoom);
    dz > 0.05 || shift > 20.0
}

/// 시각 `t`에 경위도가 놓이는 화면 자리(엔진과 같은 카메라·9:16 보정, 흔들림 없음). 지구본 뒷면이면 None.
/// 테스트와 검수 도구가 렌더 결과에서 표식 자리를 찾을 때 쓴다.
pub fn screen_point(
    scene: &Scene,
    tl: &Timeline,
    size: (u32, u32),
    t: f32,
    lon: f64,
    lat: f64,
) -> Option<(f32, f32)> {
    let b = serde_json::from_value::<Body>(scene.body.clone()).ok()?;
    let (w, h) = (size.0 as f64, size.1 as f64);
    let globe = b.projection == Projection::Globe;
    let keys: Vec<CamKey> = camera_keys(&b, tl, size, tl.scene_span(scene));
    if globe {
        Ortho::at(&keys, t, (w, h), (0.0, 0.0), b.globe_center)
            .place(lon, lat)
            .map(|(p, _)| p)
    } else {
        Some(interpolate(&keys, t).sized(w, h).geo_near(lon, lat))
    }
}
