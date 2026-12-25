use std::f64::consts::PI;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tiny_skia::{PathBuilder, Pixmap};
use vengine_core::effects::{ease, prog};
use vengine_core::{Error, Scene};
use vengine_text::{Layout, TextEngine};

use crate::body::{Body, LabelSide};
use crate::camera::{Cam, CamKey};
use crate::globe::{GlobeCountry, GlobeStyle, Ortho};
use crate::marks::{LineStyle, Side};
use crate::plates::Plate;
use crate::shade::{Shade, globe_shade};
use crate::{RELIEF_STRENGTH_DEFAULT, Result, cache_dir, camera, globe, imagery};

pub(crate) struct HlR {
    pub(crate) plate: usize,
    pub(crate) at: f32,
    pub(crate) until: Option<f32>,
    /// 테두리 그리기용 나라 링(메르카토르)과 bbox
    pub(crate) rings: Vec<Vec<(f64, f64)>>,
    pub(crate) bbox: (f64, f64, f64, f64),
    pub(crate) color: [u8; 4],
    pub(crate) edge: [u8; 4],
    /// 지구본 나라 목록에서의 번호
    pub(crate) country: usize,
}

impl HlR {
    pub(crate) fn weight(&self, t: f32) -> f32 {
        let up = ease(prog(t, self.at, self.at + 0.6));
        let down = self.until.map_or(1.0, |u| 1.0 - ease(prog(t, u, u + 0.6)));
        up * down
    }
}

pub(crate) struct PinR {
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: f32,
    pub(crate) pulse: bool,
    pub(crate) label: Option<Layout>,
    /// 핀 자리를 덮는 강조(HlR 번호)
    pub(crate) under: Vec<usize>,
}

pub(crate) struct LabelR {
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: f32,
    pub(crate) until: Option<f32>,
    pub(crate) layout: Layout,
}

pub(crate) struct TravelR {
    pub(crate) movement: bool,
    pub(crate) at: f32,
    pub(crate) dur: f32,
    /// 원형 그림 토큰(없으면 ink 점)
    pub(crate) badge: Option<Pixmap>,
    pub(crate) r: f32,
}

pub(crate) struct RouteR {
    /// 경도를 이어 붙인(곡선이면 휜) 메르카토르 좌표
    pub(crate) pts: Vec<(f64, f64)>,
    /// 지구본용 대권 호(단위 벡터)
    pub(crate) arc: Vec<[f64; 3]>,
    pub(crate) from: f32,
    pub(crate) to: f32,
    pub(crate) until: Option<f32>,
    pub(crate) style: LineStyle,
    pub(crate) arrow: bool,
    pub(crate) width: f32,
    pub(crate) color: [u8; 4],
    pub(crate) travel: Option<TravelR>,
}

pub(crate) struct MarkerCrossR {
    pub(crate) at: f32,
    pub(crate) dur: f32,
    pub(crate) color: [u8; 4],
}

pub(crate) struct MarkerR {
    pub(crate) cross: Option<MarkerCrossR>,
    pub(crate) id: Option<String>,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: f32,
    pub(crate) until: Option<f32>,
    pub(crate) badge: Pixmap,
    /// 배지 반지름(테두리 포함)
    pub(crate) r: f32,
    pub(crate) label: Option<(Layout, LabelSide)>,
}

pub(crate) struct CalloutR {
    pub(crate) photo: Option<Pixmap>,
    pub(crate) offset_y: f32,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: f32,
    pub(crate) until: Option<f32>,
    pub(crate) side: Side,
    pub(crate) title: Layout,
    pub(crate) sub: Option<Layout>,
}

pub(crate) struct LinkR {
    pub(crate) pts: Vec<(f64, f64)>,
    /// 지구본용 대권 호(단위 벡터)
    pub(crate) arc: Vec<[f64; 3]>,
    /// 양 끝에서 잘라낼 화면 길이(마커 배지 반지름 + 여백)
    pub(crate) trim: (f32, f32),
    pub(crate) style: LineStyle,
    pub(crate) arrow: bool,
    pub(crate) width: f32,
    pub(crate) color: [u8; 4],
    pub(crate) at: f32,
    pub(crate) dur: f32,
    pub(crate) until: Option<f32>,
    pub(crate) label: Option<Layout>,
}

/// 준비한 지도에서 배경 픽셀을 바꾸는 카메라와 평면 강조 강도다.
#[derive(PartialEq)]
pub(crate) enum BackgroundKey {
    Flat(camera::Cam, Vec<f32>),
    Globe(Ortho),
}

pub(crate) struct Prepared {
    pub(crate) background: vengine_core::scene::BackgroundCache<BackgroundKey>,
    pub(crate) circles: Vec<crate::extras::CircleR>,
    pub(crate) inset: Option<crate::extras::InsetR>,
    pub(crate) legend: Option<crate::extras::Legend>,
    pub(crate) equator: Option<Layout>,
    pub(crate) keys: Vec<CamKey>,
    pub(crate) plates: Vec<Plate>,
    pub(crate) hls: Vec<HlR>,
    pub(crate) pins: Vec<PinR>,
    pub(crate) labels: Vec<LabelR>,
    pub(crate) routes: Vec<RouteR>,
    pub(crate) markers: Vec<MarkerR>,
    pub(crate) callouts: Vec<CalloutR>,
    pub(crate) links: Vec<LinkR>,
    pub(crate) text: Option<Arc<TextEngine>>,
    pub(crate) accent: [u8; 4],
    pub(crate) ink: [u8; 4],
    pub(crate) bg: [u8; 4],
    /// 지구본 투영일 때 나라(단위 벡터)와 색
    pub(crate) globe: Option<(Vec<GlobeCountry>, GlobeStyle)>,
    /// 지구본 지형 음영(줄인 음영기복 래스터, 세기). 끄거나 래스터가 없으면 None
    pub(crate) relief: Option<(Arc<Shade>, f32)>,
    /// 위성 사진 타일(평면 지도에 `imagery`가 있을 때)
    pub(crate) imagery: Option<imagery::Tiles>,
}

/// 표시물 자리를 구하는 투영: 평면 지도 카메라 또는 지구본
pub(crate) enum Proj {
    Flat(camera::Cam),
    Globe(Ortho),
}

impl Proj {
    /// 경위도의 화면 자리와 보이는 정도(지구본 뒷면이면 None)
    pub(crate) fn place(&self, lon: f64, lat: f64) -> Option<((f32, f32), f32)> {
        match self {
            Proj::Flat(cam) => Some((cam.geo_near(lon, lat), 1.0)),
            Proj::Globe(o) => o.place(lon, lat),
        }
    }
}

pub struct MapScene {
    pub(crate) scene: Scene,
    pub(crate) body: Body,
    pub(crate) prepared: Option<Prepared>,
}

impl MapScene {
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        let body: Body = serde_json::from_value(s.body.clone())
            .map_err(|e| Error::Scene(format!("map 장면: {e}")))?;
        if body.camera.is_empty() {
            return Err(Error::Scene(
                "map 장면: camera 키가 하나 이상 있어야 한다".into(),
            ));
        }
        if let Some(k) = body
            .camera
            .iter()
            .find(|k| (k.zoom).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater))
        {
            return Err(Error::Scene(format!(
                "map 장면: camera {}의 zoom은 0보다 커야 한다",
                k.at
            )));
        }
        if let Some(error) = body.extra_errors().into_iter().next() {
            return Err(Error::Scene(error));
        }
        for (i, callout) in body.callouts.iter().enumerate() {
            if let Some(error) = callout.error() {
                return Err(Error::Scene(format!("callouts[{i}]: {error}")));
            }
        }
        Ok(MapScene {
            scene: s.clone(),
            body,
            prepared: None,
        })
    }
}

pub(crate) fn data_path(over: Option<&Path>, dir: &Path, default: &str) -> Result<PathBuf> {
    Ok(match over {
        Some(p) if p.is_absolute() => p.to_path_buf(),
        Some(p) => dir.join(p),
        None => cache_dir()?.join(default),
    })
}

/// 지구본 지형 음영 래스터를 준비한다. 끄면 None. 래스터가 없거나 못 읽으면 알림만 찍고 None(장면은 음영 없이 그린다).
/// 가장 큰 원반의 둘레(2πr px)보다 촘촘할 필요가 없어 원본을 정수배로 줄여 둔다(경로·배율마다 한 번).
pub(crate) fn globe_relief(
    b: &Body,
    path: &Path,
    keys: &[CamKey],
    size: (u32, u32),
) -> Option<(Arc<Shade>, f32)> {
    let strength = b
        .relief_strength
        .unwrap_or(RELIEF_STRENGTH_DEFAULT)
        .clamp(0.0, 1.0);
    if !b.relief.unwrap_or(true) || strength <= 0.0 {
        return None;
    }
    if !path.exists() {
        eprintln!(
            "알림: 지구본 지형 음영 래스터가 없어 음영 없이 그린다: {}. `vengine data fetch`로 받으면 지형이 보인다(끄려면 \"relief\": false)",
            path.display()
        );
        return None;
    }
    let zmax = keys
        .iter()
        .map(|k| k.zoom)
        .fold(1.0f64, f64::max)
        .min(globe::ZOOM_MAX);
    let r = size.0.min(size.1) as f64 * globe::BASE_RADIUS * zmax;
    let need = (2.0 * PI * r).max(1.0);
    match globe_shade(path, need) {
        Ok(sh) => Some((sh, strength)),
        Err(e) => {
            eprintln!("알림: 지구본 지형 음영을 쓰지 못해 음영 없이 그린다: {e}");
            None
        }
    }
}

pub(crate) fn require(p: &Path) -> Result<()> {
    if p.exists() {
        Ok(())
    } else {
        Err(Error::Scene(format!(
            "지도 데이터가 없다: {}. 먼저 `vengine data fetch`를 실행하라",
            p.display()
        )))
    }
}

/// 점열을 누적 길이의 `frac`만큼만 남긴다(끝점은 선분 위에서 보간).
pub fn partial_polyline(pts: &[(f32, f32)], frac: f32) -> Vec<(f32, f32)> {
    let Some(&first) = pts.first() else {
        return Vec::new();
    };
    if frac >= 1.0 {
        return pts.to_vec();
    }
    let seg = |i: usize| {
        let (a, b) = (pts[i], pts[i + 1]);
        ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt()
    };
    let total: f32 = (0..pts.len() - 1).map(seg).sum();
    let mut left = total * frac.max(0.0);
    let mut out = vec![first];
    if left <= 0.0 {
        return out;
    }
    for i in 0..pts.len() - 1 {
        let l = seg(i);
        if l >= left {
            let k = if l > 0.0 { left / l } else { 0.0 };
            let (a, b) = (pts[i], pts[i + 1]);
            out.push((a.0 + (b.0 - a.0) * k, a.1 + (b.1 - a.1) * k));
            return out;
        }
        left -= l;
        out.push(pts[i + 1]);
    }
    out
}

/// 화면 좌표로 바꾼 나라 링(경도 오프셋 포함). 0.8px 미만 이동은 건너뛴다.
pub(crate) fn ring_screen(ring: &[(f64, f64)], cam: &Cam, off: f64) -> Vec<(f32, f32)> {
    let mut out: Vec<(f32, f32)> = Vec::with_capacity(ring.len());
    for &(mx, my) in ring {
        let p = cam.scr(mx + off, my);
        if let Some(l) = out.last() {
            if (p.0 - l.0).abs() + (p.1 - l.1).abs() < 0.8 {
                continue;
            }
        }
        out.push(p);
    }
    out
}

pub(crate) fn on_screen(bbox: (f64, f64, f64, f64), cam: &Cam, off: f64) -> bool {
    let (x0, y0) = cam.scr(bbox.0 + off, bbox.3);
    let (x1, y1) = cam.scr(bbox.2 + off, bbox.1);
    !(x1 < -50.0 || x0 > cam.w as f32 + 50.0 || y1 < -50.0 || y0 > cam.h as f32 + 50.0)
}

/// 콜아웃 제목·부제, 관계선 라벨 글자 크기(px). QA 하한 28px 이상.
pub(crate) const CALLOUT_TITLE_PX: f32 = 40.0;
pub(crate) const CALLOUT_SUB_PX: f32 = 30.0;
pub(crate) const LINK_LABEL_PX: f32 = 30.0;

/// 핀 색과 아래 강조색의 RGB 거리가 이보다 작으면 핀을 ink로 그린다
pub(crate) const PIN_CONTRAST: f32 = 80.0;

pub(crate) fn rgb_dist(a: [u8; 4], b: [u8; 4]) -> f32 {
    (0..3)
        .map(|i| (a[i] as f32 - b[i] as f32).powi(2))
        .sum::<f32>()
        .sqrt()
}

/// 짝홀 규칙으로 점이 링들(외곽·구멍) 안에 있는지
pub(crate) fn contains(rings: &[Vec<(f64, f64)>], (x, y): (f64, f64)) -> bool {
    let mut inside = false;
    for ring in rings {
        let n = ring.len();
        for i in 0..n {
            let (a, b) = (ring[i], ring[(i + 1) % n]);
            if (a.1 > y) != (b.1 > y) && x < a.0 + (y - a.1) / (b.1 - a.1) * (b.0 - a.0) {
                inside = !inside;
            }
        }
    }
    inside
}

pub(crate) fn circle(x: f32, y: f32, r: f32) -> Option<tiny_skia::Path> {
    PathBuilder::from_circle(x, y, r.max(0.01))
}
