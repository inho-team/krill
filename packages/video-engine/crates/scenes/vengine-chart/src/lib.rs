use vengine_core::{Error, Scene, SceneRenderer, ValidationError};
use vengine_text::TextEngine;

mod annot;
mod body;
mod draw;
mod extra;
mod gantt;
mod geo;
mod icon;
mod media;
mod morph;
mod moves;
mod paint;
mod ready;
mod scene;
mod series_extra;
mod shape_extra;
#[cfg(test)]
mod tests;

pub use body::validate_body;
pub use geo::{zoom_window, zoom_x};
pub use ready::{format_value, signed_label, signed_value};

use ready::Ready;

type Result<T> = std::result::Result<T, Error>;

/// 막대가 자라는 시간(초)
const GROW: f32 = 0.6;
/// 글자 크기(1080 기준 px)
const LABEL_PX: f32 = 32.0;
/// 가로 화면 격자(waffle) 범례
const WAFFLE_LEGEND_PX: f32 = 44.0;
const VALUE_PX: f32 = 40.0;
/// 차트 제목·부제 글자 크기(1080 기준 px)와 제목 위 여백(16:9는 px, 9:16은 화면 높이 비율)
const TITLE_PX: f32 = 64.0;
const SUBTITLE_PX: f32 = 36.0;
const TITLE_Y: f32 = 40.0;
const TALL_TITLE_Y: f32 = 0.1;
/// 제목 아래와 그림 사이 간격(1080 기준 px)
const TITLE_GAP: f32 = 28.0;
/// 세로 화면(9:16)에서 차트 구성의 세로 중심(화면 높이 비율). 자막(62% 지점)과 겹치지 않게 화면 중앙보다 조금 위
const TALL_CENTER_Y: f32 = 0.44;
/// 시간축의 좌우 위치(프레임 폭 비율). 첫 사건 0.1, 마지막 사건 0.9.
const TIMELINE_X0: f32 = 0.1;
const TIMELINE_X1: f32 = 0.9;
/// 좌석도: 한 무리의 좌석이 왼쪽에서 오른쪽으로 다 나타나는 시간(초)
const SWEEP: f32 = 0.6;
/// 좌석 하나·칸 하나가 튀어나오는 시간(초)
const POP: f32 = 0.18;
/// 좌석도 안쪽 반지름(바깥 1 기준)
const HEMI_INNER: f32 = 0.4;
/// 좌석·칸 개수 상한
const MAX_SEATS: f64 = 1000.0;
const MAX_CELLS: f64 = 2000.0;
/// 격자: 칸 사이 간격(1080 기준 px), 기본 열 수, 강조가 아닌 무리의 불투명도
const CELL_GAP: f32 = 4.0;
const WAFFLE_COLS: usize = 20;
const DIMMED: f32 = 0.35;
/// 가운데 글자(hemicycle `center`) 크기
const CENTER_PX: f32 = 72.0;
/// 도넛: 바깥 반지름(구성 상자 높이 비율), 안쪽/바깥 반지름 비, 중심 높이(구성 상자 높이 비율)
const DONUT_R: f32 = 0.28;
const DONUT_HOLE: f32 = 0.65;
const DONUT_CY: f32 = 0.42;
/// 도넛 드릴다운: 하위 조각이 자라는 시간(초), 쪼개는 조각이 빠져나오는 거리(바깥 반지름 비율)
const DRILL_GROW: f32 = 0.5;
const PULL: f32 = 0.03;
/// 등락 막대(diverge): 최대 행 수, 행 높이 상한(1080 기준 px), 기본 상승·하락 색(한국 시장 관례: 상승 빨강, 하락 파랑)
const DIVERGE_MAX_ROWS: usize = 14;
const DIVERGE_ROW_PX: f32 = 72.0;
/// 행이 적어 세로 공간이 남을 때 행 높이·글자를 키우는 상한(배)
const DIVERGE_GROW_MAX: f32 = 1.6;
const UP_COLOR: [u8; 4] = [0xD9, 0x48, 0x3B, 255];
const DOWN_COLOR: [u8; 4] = [0x3D, 0x7B, 0xD9, 255];

/// 빡빡한 캔버스의 diverge 이름 칸 폭(그림 폭 비율). 값 글자는 오른쪽 한 열에 모은다.
const DIVERGE_NAME_TIGHT: f32 = 0.3;

/// 스코어보드(tiles): 최대 개수, 글자 크기(1080 기준 px), 타일 사이 간격, 안쪽 여백, 타일 높이 상한
const TILES_MAX: usize = 6;
const TILE_LABEL_PX: f32 = 36.0;
const TILE_VALUE_PX: f32 = 96.0;
const TILE_VALUE_MIN_PX: f32 = 40.0;
const TILE_CHANGE_PX: f32 = 44.0;
const TILE_GAP: f32 = 32.0;
const TILE_PAD: f32 = 20.0;
const TILE_LINE_GAP: f32 = 6.0;
const TILE_MAX_H: f32 = 300.0;

/// 최소 글자 크기를 지키는 글꼴: 모든 글자 배치가 `layout`을 거쳐 `floor` 밑으로 줄지 않는다.
pub(crate) struct Fonts {
    te: TextEngine,
    /// 최소 글자 크기(px, 0이면 제한 없음)
    pub floor: f32,
}

impl std::ops::Deref for Fonts {
    type Target = TextEngine;
    fn deref(&self) -> &TextEngine {
        &self.te
    }
}
pub struct ChartScene {
    scene: Scene,
    ready: Option<Ready>,
    extra: Option<(extra::Extra, Fonts)>,
    media: media::Media,
    /// 최소 글자 크기(px, 이 캔버스 좌표). 0이면 제한 없음
    min_px: f32,
}

impl ChartScene {
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(ChartScene {
            scene: s.clone(),
            ready: None,
            extra: None,
            media: media::Media::default(),
            min_px: 0.0,
        })
    }
}
/// 구성 상자 안에서 그림이 쓰는 세로 범위(상자 높이 비율). 제목이 있으면 위쪽 끝을 제목 아래로 맞추고 아래 끝은 그대로 둔다.
const PLOT_TOP: f32 = 0.08;
const PLOT_BOTTOM: f32 = 0.80;
/// 이보다 밝은 배경에서는 타일 바탕을 어둡게 깐다(WCAG 상대 휘도).
const PANEL_DARKEN_LUMA: f32 = 0.03;
/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "chart",
    desc: "차트(bar line share table timeline hemicycle waffle donut diverge tiles gantt scatter waterfall sankey area race multiples scale fill bubble slope dumbbell)",
    fields: &[
        vengine_core::kind::field("type", "문자열", true, "차트 종류"),
        vengine_core::kind::field("source", "문자열", true, "출처(비면 검증 오류)"),
        vengine_core::kind::field(
            "image_mode",
            "top | silhouette",
            false,
            "막대 위 사진 또는 그림 자체의 높이로 비교",
        ),
        vengine_core::kind::field("transfer", "객체", false, "원판 사이의 칸 이동"),
        vengine_core::kind::field(
            "backdrop",
            "{file 또는 clip, rights, blur?, dim?}",
            false,
            "차트 뒤 사진 또는 무음 영상",
        ),
        vengine_core::kind::field("layout", "grid | disc | rings", false, "격자 배치"),
        vengine_core::kind::field("mask", "ship | stadium", false, "격자 윤곽"),
        vengine_core::kind::field("nodes", "배열", false, "생키 차트의 지점"),
        vengine_core::kind::field("links", "배열", false, "생키 차트의 흐름"),
        vengine_core::kind::field(
            "data",
            "[{label, value, ...}]",
            false,
            "값. data_file·series와 셋 중 하나(timeline 제외)",
        ),
        vengine_core::kind::field("data_file", "경로", false, "CSV(머리글 label,value)"),
        vengine_core::kind::field(
            "series",
            "[{name, data | data_file, color?, at?}]",
            false,
            "line 여러 계열",
        ),
        vengine_core::kind::field("unit", "문자열", false, "값 단위"),
        vengine_core::kind::field("title", "문자열", false, "왼쪽 위 제목"),
        vengine_core::kind::field("subtitle", "문자열", false, "제목 아래 작은 글자"),
        vengine_core::kind::field("highlight", "문자열", false, "강조할 label 하나"),
        vengine_core::kind::field(
            "reveal",
            "[{at, upto}]",
            false,
            "앞에서 upto개까지 차례로 공개",
        ),
        vengine_core::kind::field(
            "events",
            "[{date, label, at}]",
            false,
            "timeline 사건(timeline 필수)",
        ),
        vengine_core::kind::field(
            "steps",
            "[{at, data, ...}]",
            false,
            "변형 단계(bar·diverge·line·share)",
        ),
        vengine_core::kind::field("annotations", "배열", false, "주석(line·bar)"),
        vengine_core::kind::field(
            "labels",
            "\"last\"|\"all\"|정수 배열",
            false,
            "값 글자 붙일 점(line)",
        ),
        vengine_core::kind::field("y_min", "숫자", false, "기준선 값(line·bar)"),
        vengine_core::kind::field("x_every", "정수", false, "이름 글자 간격(line·bar)"),
        vengine_core::kind::field("zoom", "{at, from, to, dur?}", false, "구간 확대(line·bar)"),
        vengine_core::kind::field("baseline", "{value, label?}", false, "기준선(line)"),
        vengine_core::kind::field(
            "color_by_baseline",
            "불리언",
            false,
            "기준선 위아래 색(line)",
        ),
        vengine_core::kind::field("drill", "{slice, steps}", false, "조각 쪼개기(donut)"),
        vengine_core::kind::field("center", "문자열", false, "가운데 큰 글자(hemicycle·donut)"),
        vengine_core::kind::field("cols", "정수", false, "격자 열 수(waffle)"),
        vengine_core::kind::field("icon", "문자열", false, "칸 모양(waffle)"),
        vengine_core::kind::field(
            "moves",
            "[{from, n?, to, at, dur?}]",
            false,
            "점 이동(waffle): 무리 일부가 빈 무리·상자로 옮겨 가거나 흩어진다",
        ),
        vengine_core::kind::field("milestones", "배열", false, "이정표(gantt)"),
        vengine_core::kind::field(
            "today",
            "값 | {at_value, label?, at?}",
            false,
            "오늘 표시(gantt)",
        ),
        vengine_core::kind::field("up_color", "\"#RRGGBB\"", false, "상승 색"),
        vengine_core::kind::field("down_color", "\"#RRGGBB\"", false, "하락 색"),
        vengine_core::kind::field("decimals", "0–4", false, "값 소수 자릿수"),
        vengine_core::kind::field("change_unit", "문자열", false, "등락 단위(table·tiles)"),
        vengine_core::kind::field(
            "change_decimals",
            "0–4",
            false,
            "등락 소수 자릿수(table·tiles)",
        ),
        vengine_core::kind::field("arrows", "불리언", false, "등락 ▲/▼(table·tiles)"),
        vengine_core::kind::field(
            "shape",
            "line | arc | clock",
            false,
            "눈금 모양(scale). 기본 line",
        ),
        vengine_core::kind::field(
            "orient",
            "horizontal | vertical",
            false,
            "눈금 방향(scale의 shape: line)",
        ),
        vengine_core::kind::field(
            "markers",
            "[{label, value, from?, at?, dur?}]",
            false,
            "표지 1~4개(scale의 shape: line)",
        ),
    ],
    example: r#"{"kind":"chart","lines":["n01"],"type":"bar","source":"통계청","data":[{"label":"가","value":1}]}"#,
    build: kind_build,
    validate: kind_validate,
};

/// 장면 정의 s에 해당하는 렌더러를 생성한다.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(ChartScene::from_scene(s)?))
}

/// 장면 본문 body의 형식을 검사해 잘못된 필드와 이유를 반환한다.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("chart", body)
}

pub mod cue_track;
