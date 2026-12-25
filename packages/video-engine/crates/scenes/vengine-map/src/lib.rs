pub mod audit;
pub mod camera;
pub mod countries;
pub mod data;
pub mod globe;
pub mod imagery;
pub mod labels;
pub mod marks;
pub mod movement;
pub mod plates;
pub mod route_motion;
pub mod shade;

mod body;
mod draw;
mod extras;
mod layers;
mod overview;
mod prepared;
#[cfg(test)]
mod tall_tests;

use std::path::PathBuf;

use vengine_core::{Error, Scene, SceneRenderer};

pub use body::validate_body;
pub(crate) use body::{Body, Projection, camera_keys};
pub use overview::catalog_episode;
pub use prepared::{MapScene, partial_polyline};

type Result<T> = std::result::Result<T, Error>;

/// 지정한 공통 캐시 폴더를 우선하고 없으면 사용자 홈에서 지도 원본을 찾는다.
pub fn cache_dir() -> Result<PathBuf> {
    if let Some(directory) = std::env::var_os("VENGINE_CACHE_DIR").filter(|path| !path.is_empty()) {
        return Ok(PathBuf::from(directory));
    }
    match std::env::var("HOME") {
        Ok(h) if !h.is_empty() => Ok(PathBuf::from(h).join(".cache/video-engine")),
        _ => Err(Error::Scene(
            "HOME이 설정되지 않아 ~/.cache/video-engine을 찾을 수 없다".into(),
        )),
    }
}

pub const COUNTRIES_FILE: &str = "countries.geojson";
pub const SHADE_FILE: &str = "sr/SR_HR.tif";

/// 지구본 지형 음영 기본 세기
pub const RELIEF_STRENGTH_DEFAULT: f32 = 0.55;

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "map",
    desc: "지도 위 카메라 이동(`vengine data fetch` 필요)",
    fields: &[
        vengine_core::kind::field(
            "camera",
            "[{at, lon, lat, zoom, ease?}]",
            true,
            "카메라 키. 1개 이상, 시각 순서",
        ),
        vengine_core::kind::field(
            "overview",
            "불리언",
            false,
            "근접 평면 지도 한 키에 광역 도입과 확대 적용(기본 true)",
        ),
        vengine_core::kind::field(
            "territory_period",
            "문자열",
            false,
            "역사 영토의 시대. 시대별 data.countries와 시대를 포함한 credit 필요",
        ),
        vengine_core::kind::field(
            "highlight",
            "[{iso, at, until?, color? | value?}]",
            false,
            "나라 채우기(ADM0_A3 코드)",
        ),
        vengine_core::kind::field(
            "pins",
            "[{lon, lat, at, label?, style?}]",
            false,
            "핀(style pin|pulse)",
        ),
        vengine_core::kind::field(
            "labels",
            "[{text, at, iso | lon+lat, until?}]",
            false,
            "iso가 있으면 장면 끝까지 영토를 표시한다. until은 글자만 숨긴다. 위치 안내용이면 territory: false",
        ),
        vengine_core::kind::field(
            "routes",
            "[{points, from, to, ...}]",
            false,
            "경로선. travel.at=from, travel.cue에 이동 발화를 넣으면 주체 아이콘과 화살표가 to까지 함께 이동한다. travel.icon으로 주체를 지정할 수 있다.",
        ),
        vengine_core::kind::field(
            "markers",
            "[{lon, lat, at, image, rights, ...}]",
            false,
            "이미지 배지",
        ),
        vengine_core::kind::field(
            "callouts",
            "[{lon, lat, at, title, sub?, image?, rights?, side?, offset_y?, until?}]",
            false,
            "지시선 카드. 사진을 쓰면 rights 필요",
        ),
        vengine_core::kind::field(
            "color_scale",
            "{title, stops:[{value,color,label?}]}",
            false,
            "highlight[].value를 색으로 변환하고 범례를 표시",
        ),
        vengine_core::kind::field(
            "latitude_scale",
            "{equator_label?}",
            false,
            "평면 지도 육지를 위도별 색으로 채우고 적도를 표시(color_scale 필요)",
        ),
        vengine_core::kind::field(
            "circles",
            "[{lon, lat, radius_km, at, until?, dur?, style?, width?, color?}]",
            false,
            "실제 거리 반경",
        ),
        vengine_core::kind::field(
            "inset",
            "{lon,lat,at,until?,dur?,factor?,size?,center?,image? | clip?,rights?}",
            false,
            "원형 확대 창. 사진이나 영상을 쓰면 rights 필요",
        ),
        vengine_core::kind::field("links", "배열", false, "관계선"),
        vengine_core::kind::field("credit", "문자열", false, "작은 출처 글자"),
        vengine_core::kind::field("grain", "실수", false, "필름 입자"),
        vengine_core::kind::field("shade", "실수", false, "평면 지도 음영 세기"),
        vengine_core::kind::field("shake", "불리언", false, "손떨림(기본 true)"),
        vengine_core::kind::field(
            "data",
            "{countries?, shade?}",
            false,
            "지도 원본 경로(기본 ~/.cache/video-engine)",
        ),
        vengine_core::kind::field(
            "projection",
            "\"mercator\"|\"globe\"",
            false,
            "투영(기본 mercator)",
        ),
        vengine_core::kind::field(
            "globe_center",
            "[x, y]",
            false,
            "지구본 원반 가운데(화면 비율)",
        ),
        vengine_core::kind::field("relief", "불리언", false, "지구본 지형 음영"),
        vengine_core::kind::field(
            "relief_strength",
            "0–1",
            false,
            "지구본 지형 음영 세기(기본 0.55)",
        ),
        vengine_core::kind::field(
            "imagery",
            "{source, from_zoom?, full_zoom?}",
            false,
            "평면 지도 타일(credit 필수). s2cloudless-2016|usgs는 data imagery로 준비하고 vworld-satellite|vworld-base는 렌더 시 메모리로만 받습니다.",
        ),
    ],
    example: r#"{"kind":"map","lines":["n01"],"camera":[{"at":0,"lon":127,"lat":37,"zoom":4}]}"#,
    build: kind_build,
    validate: kind_validate,
};

/// 장면 정의 s에 해당하는 렌더러를 생성한다.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(MapScene::from_scene(s)?))
}

/// 장면 본문 body의 형식을 검사해 잘못된 필드와 이유를 반환한다.
fn kind_validate(
    body: &serde_json::Value,
    _: vengine_core::BodyCheck<'_>,
) -> Vec<vengine_core::ValidationError> {
    validate_body("map", body)
}
