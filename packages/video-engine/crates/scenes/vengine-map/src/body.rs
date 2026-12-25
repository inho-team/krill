use serde::Deserialize;
use std::path::PathBuf;
use vengine_core::{TimeRef, Timeline};

use crate::camera::{CamKey, inv_lat, merc};
use crate::marks::{LineStyle, Side};
use crate::{globe, imagery};
use vengine_core::draw::parse_hex;

/// 세로 화면(9:16)의 카메라 줌 배율
pub(crate) const TALL_ZOOM: f64 = 0.75;
/// 세로 화면(9:16) 평면 지도가 보여 줄 위도 범위(북, 남). 화면 세로가 이 범위보다 넓어지지 않게 줌 바닥을 두고,
/// 범위를 넘으면 세로 중심만 안쪽으로 조인다(남극·북극 바다만 남는 빈 아래·위를 막는다).
pub(crate) const TALL_LAT_RANGE: (f64, f64) = (85.0, -70.0);

/// 세로 화면(9:16) 평면 지도의 카메라 키 하나를 맞춘다: 줌은 ×`TALL_ZOOM` 뒤 `TALL_LAT_RANGE`가 화면 세로를
/// 꽉 채우는 줌보다 작으면 그 줌으로 올리고, 보이는 세로 범위가 그 위도 범위 밖으로 나가면 세로 중심(위도)만 안쪽으로 옮긴다.
pub(crate) fn tall_key(lon: f64, lat: f64, zoom: f64, h: f64) -> (f64, f64, f64) {
    let (top, bottom) = (merc(0.0, TALL_LAT_RANGE.0).1, merc(0.0, TALL_LAT_RANGE.1).1);
    let zoom = (zoom * TALL_ZOOM).max(h / (top - bottom));
    let half = h / 2.0 / zoom;
    let target = merc(lon, lat).1;
    let cy = target.clamp(bottom + half, (top - half).max(bottom + half));
    let (hi_frac, lo_frac) = TALL_TARGET_BAND;
    let cy = cy.clamp(
        target - (0.5 - hi_frac) * h / zoom,
        target + (lo_frac - 0.5) * h / zoom,
    );
    (lon, inv_lat(cy), zoom)
}

/// 세로 화면 평면 지도에서 카메라 키가 겨눈 자리가 머물 화면 세로 범위(위, 아래 비율).
/// 아래 끝은 화면 가운데라 9:16 자막 띠(0.55–0.70h)에 겨눈 자리(핀)가 가리지 않는다. 남반구 도시(시드니·케이프타운)를 낮은 줌으로 볼 때 빈 바다를 막으려고 중심을 북쪽으로 옮기면 핀이 자막 띠로 내려가므로, 빈 바다보다 겨눈 자리를 먼저 지킨다.
pub(crate) const TALL_TARGET_BAND: (f64, f64) = (0.10, 0.50);

pub(crate) fn yes() -> bool {
    true
}
pub(crate) fn grain_default() -> f32 {
    4.5
}
pub(crate) fn shade_default() -> f32 {
    0.9
}

#[derive(Deserialize)]
pub(crate) struct KeyJson {
    pub(crate) at: TimeRef,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) zoom: f64,
    #[serde(default = "yes")]
    pub(crate) ease: bool,
}

#[derive(Deserialize)]
pub(crate) struct HighlightJson {
    pub(crate) value: Option<f64>,
    pub(crate) iso: String,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) color: Option<String>,
}

#[derive(Deserialize, Default, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum PinStyle {
    #[default]
    Pin,
    Pulse,
}

#[derive(Deserialize)]
pub(crate) struct PinJson {
    #[serde(default)]
    pub(crate) label: String,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) style: PinStyle,
}

#[derive(Deserialize)]
pub(crate) struct LabelJson {
    #[serde(default)]
    pub(crate) territory: Option<bool>,
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) iso: Option<String>,
    #[serde(default)]
    pub(crate) lon: Option<f64>,
    #[serde(default)]
    pub(crate) lat: Option<f64>,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
}

pub(crate) fn route_width() -> f32 {
    6.0
}
pub(crate) fn link_width() -> f32 {
    4.0
}
pub(crate) fn travel_dur() -> f32 {
    3.0
}
pub(crate) fn travel_size() -> f32 {
    56.0
}
pub(crate) fn marker_size() -> f32 {
    88.0
}
pub(crate) fn link_dur() -> f32 {
    0.6
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TravelJson {
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
    #[serde(default)]
    pub(crate) cue: Option<String>,
    #[serde(default)]
    pub(crate) icon: Option<crate::movement::Icon>,
    /// 토큰 대신 쓰는 원형 그림(배 아이콘 등)
    #[serde(default)]
    pub(crate) image: Option<PathBuf>,
    #[serde(default)]
    pub(crate) rights: Option<String>,
    #[serde(default = "travel_size")]
    pub(crate) size: f32,
}

#[derive(Deserialize)]
pub(crate) struct RouteJson {
    pub(crate) points: Vec<[f64; 2]>,
    pub(crate) from: TimeRef,
    pub(crate) to: TimeRef,
    #[serde(default)]
    pub(crate) style: LineStyle,
    #[serde(default = "yes")]
    pub(crate) arrow: bool,
    #[serde(default)]
    pub(crate) curve: f64,
    #[serde(default = "route_width")]
    pub(crate) width: f32,
    #[serde(default)]
    pub(crate) color: Option<String>,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) travel: Option<TravelJson>,
}

#[derive(Deserialize, Default, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum LabelSide {
    #[default]
    Right,
    Left,
    Above,
    Below,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct MarkerCross {
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
    #[serde(default)]
    pub(crate) color: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct MarkerJson {
    #[serde(default)]
    pub(crate) cross: Option<MarkerCross>,
    #[serde(default)]
    pub(crate) id: Option<String>,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    pub(crate) image: PathBuf,
    #[serde(default)]
    pub(crate) rights: String,
    #[serde(default)]
    pub(crate) label: String,
    #[serde(default)]
    pub(crate) label_side: LabelSide,
    #[serde(default = "marker_size")]
    pub(crate) size: f32,
    /// 테두리 색(기본 테마 ink)
    #[serde(default)]
    pub(crate) ring: Option<String>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct CalloutJson {
    pub(crate) image: Option<PathBuf>,
    pub(crate) rights: Option<String>,
    #[serde(default)]
    pub(crate) offset_y: f32,
    pub(crate) lon: f64,
    pub(crate) lat: f64,
    pub(crate) title: String,
    #[serde(default)]
    pub(crate) sub: Option<String>,
    #[serde(default)]
    pub(crate) side: Side,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
}

#[derive(Deserialize, Clone)]
#[serde(untagged)]
pub(crate) enum EndJson {
    Point([f64; 2]),
    Marker(String),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct LinkJson {
    pub(crate) from: EndJson,
    pub(crate) to: EndJson,
    #[serde(default)]
    pub(crate) label: Option<String>,
    #[serde(default)]
    pub(crate) style: LineStyle,
    #[serde(default = "yes")]
    pub(crate) arrow: bool,
    #[serde(default)]
    pub(crate) curve: f64,
    #[serde(default = "link_width")]
    pub(crate) width: f32,
    #[serde(default)]
    pub(crate) color: Option<String>,
    pub(crate) at: TimeRef,
    #[serde(default = "link_dur")]
    pub(crate) dur: f32,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
}

/// 투영: 기본은 메르카토르 평면 지도, `globe`는 정사영 지구본
#[derive(Deserialize, Default, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Projection {
    #[default]
    Mercator,
    Globe,
}

#[derive(Deserialize, Default)]
pub(crate) struct DataJson {
    #[serde(default)]
    pub(crate) countries: Option<PathBuf>,
    #[serde(default)]
    pub(crate) shade: Option<PathBuf>,
}

#[derive(Deserialize)]
pub(crate) struct Body {
    pub(crate) color_scale: Option<crate::extras::Scale>,
    pub(crate) latitude_scale: Option<crate::extras::LatitudeScale>,
    #[serde(default)]
    pub(crate) circles: Vec<crate::extras::Circle>,
    pub(crate) inset: Option<crate::extras::Inset>,
    #[serde(default = "yes")]
    pub(crate) overview: bool,
    #[serde(default)]
    pub(crate) territory_period: Option<String>,
    pub(crate) camera: Vec<KeyJson>,
    #[serde(default)]
    pub(crate) highlight: Vec<HighlightJson>,
    #[serde(default)]
    pub(crate) pins: Vec<PinJson>,
    #[serde(default)]
    pub(crate) labels: Vec<LabelJson>,
    #[serde(default)]
    pub(crate) routes: Vec<RouteJson>,
    #[serde(default)]
    pub(crate) markers: Vec<MarkerJson>,
    #[serde(default)]
    pub(crate) callouts: Vec<CalloutJson>,
    #[serde(default)]
    pub(crate) links: Vec<LinkJson>,
    #[serde(default = "grain_default")]
    pub(crate) grain: f32,
    #[serde(default = "shade_default")]
    pub(crate) shade: f32,
    #[serde(default = "yes")]
    pub(crate) shake: bool,
    #[serde(default)]
    pub(crate) data: DataJson,
    #[serde(default)]
    pub(crate) projection: Projection,
    /// 지구본 원반 가운데(화면 비율 [x, y]). 기본 16:9 [0.5, 0.44], 9:16 [0.5, 0.28]
    #[serde(default)]
    pub(crate) globe_center: Option<[f64; 2]>,
    /// 지구본 지형 음영(음영기복 래스터). 지구본 기본 켬, 평면 지도에서는 쓰지 않는다(평면은 `shade`)
    #[serde(default)]
    pub(crate) relief: Option<bool>,
    /// 지구본 지형 음영 세기 0–1(기본 0.55)
    #[serde(default)]
    pub(crate) relief_strength: Option<f32>,
    /// 위성 사진 층(평면 지도만). 확대하면 지도 판 위에 서서히 겹친다
    #[serde(default)]
    pub(crate) imagery: Option<imagery::ImageryJson>,
}

/// 장면 카메라 키를 초 단위로 푼다. 9:16 평면 지도는 `tall_key`로 맞춘다. 렌더·검수·위성 사진 타일 계산이 함께 쓴다.
pub(crate) fn camera_keys(
    b: &Body,
    tl: &Timeline,
    size: (u32, u32),
    span: (f32, f32),
) -> Vec<CamKey> {
    let tall_flat = size.0 < size.1 && b.projection != Projection::Globe;
    let keys: Vec<_> = b
        .camera
        .iter()
        .map(|k| {
            let (lon, lat, zoom) = if tall_flat {
                tall_key(k.lon, k.lat, k.zoom, size.1 as f64)
            } else {
                (k.lon, k.lat, k.zoom)
            };
            CamKey {
                t: tl.resolve(&k.at),
                lon,
                lat,
                zoom,
                ease: k.ease,
            }
        })
        .collect();
    crate::overview::expand(b, keys, size, span)
}

pub(crate) fn blank(s: Option<&str>) -> bool {
    s.is_none_or(|x| x.trim().is_empty())
}

/// 문자열 열거 필드 값이 허용 목록에 있는지(serde 오류에는 필드 이름이 없어서 따로 본다)
pub(crate) fn enum_field(
    v: &serde_json::Value,
    key: &str,
    allowed: &[&str],
    place: &str,
    out: &mut Vec<String>,
) -> bool {
    match v.get(key) {
        None => true,
        Some(x) => match x.as_str() {
            Some(s) if allowed.contains(&s) => true,
            _ => {
                out.push(format!(
                    "{place}.{key} {x}는 {} 가운데 하나여야 합니다",
                    allowed.join("|")
                ));
                false
            }
        },
    }
}

pub(crate) fn check_line(
    place: &str,
    curve: f64,
    width: f32,
    color: Option<&str>,
    out: &mut Vec<String>,
) {
    if !(-1.0..=1.0).contains(&curve) {
        out.push(format!(
            "{place}.curve {curve}는 -1 이상 1 이하여야 합니다(0 = 직선)"
        ));
    }
    if !(width > 0.0 && width <= 40.0) {
        out.push(format!(
            "{place}.width {width}는 0보다 크고 40 이하여야 합니다"
        ));
    }
    if let Some(c) = color {
        if parse_hex(c).is_none() {
            out.push(format!("{place}.color가 #RRGGBB가 아닙니다: {c}"));
        }
    }
}

/// map 본문 검사(레지스트리 `validate_body` 훅): routes 모양·travel, markers, callouts, links의 형식과 값 범위
pub fn validate_body(kind: &str, body: &serde_json::Value) -> Vec<vengine_core::ValidationError> {
    if kind != "map" {
        return Vec::new();
    }
    let mut out: Vec<String> = Vec::new();
    let items = |k: &str| {
        body.get(k)
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default()
    };
    for (i, label) in items("labels").iter().enumerate() {
        if label["territory"] == true && blank(label["iso"].as_str()) {
            out.push(format!(
                "labels[{i}].territory에 경계 코드 iso가 필요합니다"
            ));
        }
    }
    if let Some(period) = body.get("territory_period") {
        let period = period.as_str().unwrap_or_default().trim();
        if period.is_empty()
            || (period != "현대" && blank(body["data"]["countries"].as_str()))
            || !body["credit"].as_str().is_some_and(|c| c.contains(period))
        {
            out.push("역사 영토에는 시대별 data.countries 경계 파일과 territory_period를 밝힌 credit이 필요합니다".into());
        }
    }
    if enum_field(body, "projection", &["mercator", "globe"], "map", &mut out)
        && body.get("projection").and_then(|v| v.as_str()) == Some("globe")
    {
        for (i, k) in items("camera").iter().enumerate() {
            if let Some(z) = k.get("zoom").and_then(|v| v.as_f64()) {
                if !(globe::ZOOM_MIN..=globe::ZOOM_MAX).contains(&z) {
                    out.push(format!(
                        "camera[{i}].zoom {z}: 지구본(projection: globe)의 zoom은 {}–{} 범위여야 합니다(1 = 지구 전체)",
                        globe::ZOOM_MIN, globe::ZOOM_MAX
                    ));
                }
            }
        }
    }
    if let Some(c) = body.get("globe_center") {
        let ok = c.as_array().is_some_and(|a| {
            a.len() == 2
                && a.iter()
                    .all(|v| v.as_f64().is_some_and(|x| (0.0..=1.0).contains(&x)))
        });
        if !ok {
            out.push(format!("globe_center {c}는 [x, y](각각 0–1)여야 합니다"));
        }
    }
    if let Some(v) = body.get("relief") {
        if !v.is_boolean() {
            out.push(format!("relief {v}는 true 또는 false여야 합니다"));
        }
    }
    if let Some(v) = body.get("relief_strength") {
        if !v.as_f64().is_some_and(|x| (0.0..=1.0).contains(&x)) {
            out.push(format!("relief_strength {v}는 0 이상 1 이하여야 합니다"));
        }
    }
    if let Some(im) = body.get("imagery") {
        match serde_json::from_value::<imagery::ImageryJson>(im.clone()) {
            Err(e) => out.push(format!("imagery: {e}")),
            Ok(im) => match imagery::source(&im.source) {
                None => out.push(format!(
                    "imagery.source {}는 {} 가운데 하나여야 합니다",
                    im.source,
                    imagery::source_ids()
                )),
                Some(src) => {
                    if body.get("projection").and_then(|v| v.as_str()) == Some("globe") {
                        out.push("imagery는 평면 지도(projection: mercator)에서만 씁니다".into());
                    }
                    if !(im.from_zoom > 0.0 && im.full_zoom >= im.from_zoom) {
                        out.push(format!(
                            "imagery: from_zoom {}은 0보다 크고 full_zoom {} 이하여야 합니다",
                            im.from_zoom, im.full_zoom
                        ));
                    }
                    let min_from = imagery::min_from_zoom(src);
                    if im.from_zoom <= min_from {
                        out.push(format!(
                            "imagery {}: 타일이 z{}부터 있어 from_zoom {}은 {:.0}보다 커야 합니다",
                            src.id,
                            src.min_z,
                            im.from_zoom,
                            min_from.ceil()
                        ));
                    }
                    let credit = body.get("credit").and_then(|v| v.as_str()).unwrap_or("");
                    if !credit.contains(src.credit_needs) {
                        out.push(format!(
                            "imagery {}: 장면 credit에 출처 표기({})가 있어야 합니다. 예: \"{}\"",
                            src.id, src.credit_needs, src.credit
                        ));
                    }
                }
            },
        }
    }
    const STYLES: [&str; 3] = ["solid", "dashed", "dotted"];
    for (i, v) in items("routes").iter().enumerate() {
        let place = format!("routes[{i}]");
        if !enum_field(v, "style", &STYLES, &place, &mut out) {
            continue;
        }
        match serde_json::from_value::<RouteJson>(v.clone()) {
            Err(e) => out.push(format!("{place}: {e}")),
            Ok(r) => {
                if r.points.len() < 2 {
                    out.push(format!("{place}.points는 2개 이상이어야 합니다"));
                }
                check_line(&place, r.curve, r.width, r.color.as_deref(), &mut out);
                if let Some(tr) = &r.travel {
                    if tr.dur.is_some_and(|d| d <= 0.) {
                        out.push(format!("{place}.travel.dur는 0보다 커야 합니다"));
                    }
                    if let Some(cue) = &tr.cue {
                        if crate::movement::classify(cue).is_none() {
                            out.push(format!(
                                "{place}.travel.cue에서 이동 표현을 찾지 못했습니다."
                            ));
                        }
                        if tr.image.is_some() || !r.arrow || tr.dur.is_some() || tr.at != r.from {
                            out.push(format!("{place}: 이동 아이콘은 arrow=true, travel.at=from이며 image와 dur를 생략합니다."));
                        }
                        if r.points.windows(2).all(|w| w[0] == w[1])
                            || r.points
                                .iter()
                                .any(|[x, y]| x.abs() > 180. || y.abs() > 90.)
                        {
                            out.push(format!(
                                "{place}: 이동 경로의 출발지와 도착지 좌표를 확인하세요."
                            ));
                        }
                    } else if tr.icon.is_some() {
                        out.push(format!("{place}.travel.icon에는 cue가 필요합니다."));
                    }
                    if tr.image.is_some() && blank(tr.rights.as_deref()) {
                        out.push(format!(
                            "{place}.travel: image에는 rights(사용 근거)가 필요합니다"
                        ));
                    }
                    if !(16.0..=200.0).contains(&tr.size) {
                        out.push(format!(
                            "{place}.travel.size {}는 16 이상 200 이하여야 합니다",
                            tr.size
                        ));
                    }
                }
            }
        }
    }
    let mut ids: Vec<String> = Vec::new();
    for (i, v) in items("markers").iter().enumerate() {
        let place = format!("markers[{i}]");
        if !enum_field(
            v,
            "label_side",
            &["right", "left", "above", "below"],
            &place,
            &mut out,
        ) {
            continue;
        }
        match serde_json::from_value::<MarkerJson>(v.clone()) {
            Err(e) => out.push(format!("{place}: {e}")),
            Ok(m) => {
                if m.rights.trim().is_empty() {
                    out.push(format!("{place}: image에는 rights(사용 근거)가 필요합니다"));
                }
                if !(24.0..=240.0).contains(&m.size) {
                    out.push(format!(
                        "{place}.size {}는 24 이상 240 이하여야 합니다",
                        m.size
                    ));
                }
                if let Some(cross) = &m.cross {
                    if cross.dur.is_some_and(|d| d <= 0.0) {
                        out.push(format!("{place}.cross.dur는 0보다 커야 합니다"));
                    }
                    if cross
                        .color
                        .as_deref()
                        .is_some_and(|c| parse_hex(c).is_none())
                    {
                        out.push(format!("{place}.cross.color는 #RRGGBB여야 합니다"));
                    }
                }
                if let Some(c) = &m.ring {
                    if parse_hex(c).is_none() {
                        out.push(format!("{place}.ring이 #RRGGBB가 아닙니다: {c}"));
                    }
                }
                if let Some(id) = m.id {
                    if ids.contains(&id) {
                        out.push(format!("{place}.id {id}가 겹칩니다"));
                    }
                    ids.push(id);
                }
            }
        }
    }
    for (i, v) in items("callouts").iter().enumerate() {
        let place = format!("callouts[{i}]");
        if !enum_field(v, "side", &["auto", "left", "right"], &place, &mut out) {
            continue;
        }
        match serde_json::from_value::<CalloutJson>(v.clone()) {
            Err(e) => out.push(format!("{place}: {e}")),
            Ok(c) => {
                if let Some(e) = c.error() {
                    out.push(format!("{place}: {e}"));
                }
            }
        }
    }
    for (i, v) in items("links").iter().enumerate() {
        let place = format!("links[{i}]");
        if !enum_field(v, "style", &STYLES, &place, &mut out) {
            continue;
        }
        match serde_json::from_value::<LinkJson>(v.clone()) {
            Err(e) => out.push(format!("{place}: {e}")),
            Ok(l) => {
                for (k, end) in [("from", &l.from), ("to", &l.to)] {
                    if let EndJson::Marker(id) = end {
                        if !ids.contains(id) {
                            out.push(format!(
                                "{place}.{k}: 마커 id {id}가 markers에 없습니다(id 또는 [lon, lat])"
                            ));
                        }
                    }
                }
                check_line(&place, l.curve, l.width, l.color.as_deref(), &mut out);
                if (l.dur).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
                    out.push(format!("{place}.dur {}는 0보다 커야 합니다", l.dur));
                }
            }
        }
    }
    if out.is_empty() {
        match serde_json::from_value::<Body>(body.clone()) {
            Ok(body) => out.extend(body.extra_errors()),
            Err(e) => out.push(format!("본문 형식 오류: {e}")),
        }
    }
    out.into_iter()
        .map(|msg| vengine_core::ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg,
        })
        .collect()
}

impl CalloutJson {
    pub(crate) fn error(&self) -> Option<&'static str> {
        if self.title.trim().is_empty() {
            Some("title이 비어 있습니다.")
        } else if self
            .image
            .as_ref()
            .is_some_and(|p| p.as_os_str().is_empty() || blank(self.rights.as_deref()))
        {
            Some("image에는 사용 근거 rights가 필요합니다.")
        } else if !crate::extras::geo_ok(self.lon, self.lat)
            || !(-1000.0..=1000.0).contains(&self.offset_y)
        {
            Some("경위도와 offset_y(-1000~1000)를 확인하세요.")
        } else {
            None
        }
    }
}

impl Body {
    pub(crate) fn extra_errors(&self) -> Vec<String> {
        let mut errors = Vec::new();
        if let Some(latitude) = &self.latitude_scale {
            if self.projection != Projection::Mercator || self.imagery.is_some() {
                errors
                    .push("latitude_scale은 위성 사진 층이 없는 평면 지도에서 사용하세요.".into());
            }
            if self
                .color_scale
                .as_ref()
                .is_none_or(|s| !s.latitude_stops_valid())
            {
                errors.push(
                    "latitude_scale에는 위도가 -90~90도인 color_scale 기준점이 필요합니다.".into(),
                );
            }
            if !self.highlight.is_empty() {
                errors.push("latitude_scale을 쓸 때에는 highlight를 생략하세요.".into());
            }
            if latitude
                .equator_label
                .as_ref()
                .is_some_and(|label| label.trim().is_empty())
            {
                errors.push("latitude_scale.equator_label에는 빈 문자열을 쓸 수 없습니다.".into());
            }
        }
        if let Some(scale) = &self.color_scale {
            if let Err(e) = scale.colors() {
                errors.push(e.to_string());
            }
            if self.latitude_scale.is_none() && !self.highlight.iter().any(|h| h.value.is_some()) {
                errors.push("color_scale에는 값이 지정된 highlight가 필요합니다.".into());
            }
        }
        for (i, h) in self.highlight.iter().enumerate() {
            if h.value.is_some() && (self.color_scale.is_none() || h.color.is_some()) {
                errors.push(format!(
                    "highlight[{i}].value는 color_scale과 함께 쓰고 color는 생략하세요."
                ));
            }
        }
        if let Some(inset) = &self.inset {
            if let Err(e) = inset.validate(self.projection) {
                errors.push(e.to_string());
            }
        }
        for (i, circle) in self.circles.iter().enumerate() {
            errors.extend(
                circle
                    .validate()
                    .into_iter()
                    .map(|e| format!("circles[{i}]: {e}")),
            );
        }
        errors
    }
}
