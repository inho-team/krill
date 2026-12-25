use serde::Deserialize;
use serde_json::Value;
use vengine_core::{TimeRef, ValidationError};

use crate::annot;
use crate::gantt;
use crate::icon;
use crate::morph;
use crate::ready::fmt_num;
use crate::{DIVERGE_MAX_ROWS, TILES_MAX};
use vengine_core::draw::parse_hex;

#[derive(Deserialize)]
pub(crate) struct Datum {
    pub(crate) label: String,
    pub(crate) value: f64,
    /// hemicycle·waffle 전용: 칸 색("#RRGGBB"). 없으면 강조색·차분한 색
    #[serde(default)]
    pub(crate) color: Option<String>,
    /// hemicycle·waffle·share·donut: 테두리만 그린다(불참·기권·유보 같은 빈 자리)
    #[serde(default)]
    pub(crate) empty: bool,
    /// donut 전용: `drill`로 이 조각을 쪼갤 때 나타나는 하위 항목
    #[serde(default)]
    pub(crate) children: Vec<Child>,
    /// table·tiles: 등락 값(부호를 붙여 up/down 색으로 쓴다)
    #[serde(default)]
    pub(crate) change: Option<f64>,
    /// table·tiles: 이 항목만의 등락 단위·소수 자릿수(없으면 차트의 change_unit·change_decimals)
    #[serde(default)]
    pub(crate) change_unit: Option<String>,
    #[serde(default)]
    pub(crate) change_decimals: Option<Value>,
    /// waffle 전용: 이 무리 칸 모양(차트 `icon`보다 우선)
    #[serde(default)]
    pub(crate) icon: Option<String>,
}

#[derive(Deserialize)]
pub(crate) struct Child {
    pub(crate) label: String,
    pub(crate) value: f64,
    /// 글자에 값 대신 보일 문구(예: 부정 응답자 중 비율 "19%"). 없으면 value+unit
    #[serde(default)]
    pub(crate) text: Option<String>,
}

/// donut 드릴다운: `slice` 조각의 children이 steps[k] 시각에 하나씩 나타난다.
#[derive(Deserialize)]
pub(crate) struct Drill {
    pub(crate) slice: String,
    #[serde(default)]
    pub(crate) steps: Vec<TimeRef>,
}

/// line·bar 확대: `at`부터 `dur`초 동안 from..=to 항목이 그림 폭을 채우도록 x 범위를 좁힌다.
#[derive(Deserialize)]
pub(crate) struct Zoom {
    pub(crate) at: TimeRef,
    pub(crate) from: usize,
    pub(crate) to: usize,
    #[serde(default = "zoom_dur")]
    pub(crate) dur: f32,
}

pub(crate) fn zoom_dur() -> f32 {
    1.2
}

/// line 기준선(예: 전일 종가): 점선 가로줄과 오른쪽 끝 작은 이름
#[derive(Deserialize)]
pub(crate) struct Baseline {
    pub(crate) value: f64,
    #[serde(default)]
    pub(crate) label: String,
}

#[derive(Deserialize)]
pub(crate) struct Reveal {
    pub(crate) at: TimeRef,
    pub(crate) upto: usize,
}

#[derive(Deserialize)]
pub(crate) struct Event {
    pub(crate) date: String,
    pub(crate) label: String,
    pub(crate) at: TimeRef,
}

/// line 여러 계열 중 하나. x 이름(label)은 모든 계열이 같아야 한다(첫 계열 것을 쓴다).
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SeriesSpec {
    pub(crate) name: String,
    /// 선 색("#RRGGBB"). 없으면 테마 색을 차례로(잉크·강조·차분한 색·highlight)
    #[serde(default)]
    pub(crate) color: Option<String>,
    #[serde(default)]
    pub(crate) data: Vec<Datum>,
    #[serde(default)]
    pub(crate) data_file: Option<String>,
    /// 이 계열이 그려지기 시작하는 시각(없으면 첫 계열과 같이). 그 뒤 앞에서부터 차례로 그어진다.
    #[serde(default)]
    pub(crate) at: Option<TimeRef>,
}

#[derive(Deserialize)]
pub(crate) struct Body {
    #[serde(rename = "type")]
    pub(crate) ty: String,
    #[serde(default)]
    pub(crate) data: Vec<Datum>,
    #[serde(default)]
    pub(crate) data_file: Option<String>,
    #[serde(default)]
    pub(crate) unit: String,
    #[serde(default)]
    pub(crate) source: String,
    #[serde(default)]
    pub(crate) highlight: Option<String>,
    #[serde(default)]
    pub(crate) reveal: Vec<Reveal>,
    #[serde(default)]
    pub(crate) events: Vec<Event>,
    /// hemicycle: 반원 가운데 아래 큰 글자(예: "가결")
    #[serde(default)]
    pub(crate) center: Option<String>,
    /// waffle: 열 수(기본 20)
    #[serde(default)]
    pub(crate) cols: Option<usize>,
    /// line: 값 글자를 붙일 점. "last"(기본, 강조 점만)·"all"·점 번호 배열
    #[serde(default)]
    pub(crate) labels: Option<Value>,
    /// line·bar: 기준선 값(기본 0)
    #[serde(default)]
    pub(crate) y_min: Option<Value>,
    /// line·bar: 이름 글자를 몇 개마다 하나씩 쓸지
    #[serde(default)]
    pub(crate) x_every: Option<Value>,
    /// line·bar: 확대
    #[serde(default)]
    pub(crate) zoom: Option<Zoom>,
    /// donut: 드릴다운
    #[serde(default)]
    pub(crate) drill: Option<Drill>,
    /// diverge: 상승(양수)·하락(음수) 막대 색("#RRGGBB")
    #[serde(default)]
    pub(crate) up_color: Option<String>,
    #[serde(default)]
    pub(crate) down_color: Option<String>,
    /// 모든 type: 왼쪽 위 제목(64px 굵게)과 그 아래 부제(36px 차분한 색). 그림 영역은 그 아래로 줄어든다.
    #[serde(default)]
    pub(crate) title: Option<String>,
    /// diverge·table·tiles·line: 값 글자 소수 자릿수(0–4). 없으면 소수 둘째 자리까지 쓰고 끝 0을 지운다.
    #[serde(default)]
    pub(crate) decimals: Option<Value>,
    /// table·tiles: 등락 단위(예: "%", "bp"). tiles 기본 "%", table 기본 없음
    #[serde(default)]
    pub(crate) change_unit: Option<String>,
    /// table·tiles: 등락 소수 자릿수(0–4). 없으면 decimals를 따른다
    #[serde(default)]
    pub(crate) change_decimals: Option<Value>,
    /// table·tiles: 등락 글자 앞에 ▲/▼를 붙인다
    #[serde(default)]
    pub(crate) arrows: Option<bool>,
    /// line: 기준선
    #[serde(default)]
    pub(crate) baseline: Option<Baseline>,
    /// line: 기준선 위 선·점은 up 색, 아래는 down 색
    #[serde(default)]
    pub(crate) color_by_baseline: Option<bool>,
    #[serde(default)]
    pub(crate) subtitle: Option<String>,
    /// line: 여러 계열(첫 계열이 data 역할: highlight·labels·zoom·baseline·reveal 기준). data·data_file과 함께 쓰지 않는다.
    #[serde(default)]
    pub(crate) series: Option<Vec<SeriesSpec>>,
    /// line·bar: 주석(event·delta·badge, `annot` 모듈)
    #[serde(default)]
    pub(crate) annotations: Vec<Value>,
    /// waffle: 칸 모양(square 기본·circle·person·house·car)
    #[serde(default)]
    pub(crate) icon: Option<String>,
    /// gantt: 이정표 `[{at_value, label, at?}]`(`gantt` 모듈이 푼다)
    #[serde(default)]
    pub(crate) milestones: Vec<Value>,
    /// gantt: 오늘 표시(값 또는 `{at_value, label?, at?}`)
    #[serde(default)]
    pub(crate) today: Option<Value>,
    /// bar·diverge·line·share: 변형 단계 `[{at, data, title?, subtitle?, highlight?}]`(`morph` 모듈)
    #[serde(default)]
    pub(crate) steps: Vec<Value>,
}

/// 계열 수(series가 없으면 1)
pub(crate) fn series_count(b: &Body) -> usize {
    b.series.as_ref().map_or(1, |s| s.len().max(1))
}

/// 계열 형식 검사(데이터와 무관한 것): type, 빈 목록, data와 함께 씀, 이름·색, data·data_file 둘 다
pub(crate) fn series_meta_errors(b: &Body) -> Vec<String> {
    let Some(series) = &b.series else {
        return Vec::new();
    };
    let mut e = Vec::new();
    if b.ty != "line" {
        e.push(format!("series는 line에서만 쓴다 (현재 type: {})", b.ty));
    }
    if series.is_empty() {
        e.push("series가 비어 있다(계열 하나 이상)".to_string());
    }
    if !b.data.is_empty() || b.data_file.is_some() {
        e.push("data(data_file)와 series 중 하나만 쓴다(여러 계열이면 계열마다 data)".to_string());
    }
    for (k, sp) in series.iter().enumerate() {
        if sp.name.trim().is_empty() {
            e.push(format!("series[{k}].name이 비어 있다(범례 이름)"));
        }
        if let Some(c) = &sp.color {
            if parse_hex(c).is_none() {
                e.push(format!("series[{k}].color \"{c}\"는 #RRGGBB여야 한다"));
            }
        }
        if sp.data_file.is_some() && !sp.data.is_empty() {
            e.push(format!("series[{k}]: data와 data_file 중 하나만 쓴다"));
        }
        if sp.data_file.is_none() && sp.data.is_empty() {
            e.push(format!("series[{k}]: data가 비어 있다"));
        }
    }
    e
}

/// 계열 데이터 검사: 항목 수와 x 이름(label)이 첫 계열과 같아야 한다. `all[k]`가 비어 있으면(data_file 미확인) 건너뛴다.
pub(crate) fn series_data_errors(all: &[&[Datum]]) -> Vec<String> {
    let mut e = Vec::new();
    let Some(first) = all.first().filter(|d| !d.is_empty()) else {
        return e;
    };
    for (k, d) in all.iter().enumerate().skip(1) {
        if d.is_empty() {
            continue;
        }
        if d.len() != first.len() {
            e.push(format!(
                "series[{k}]: 항목 수 {}개가 series[0]의 {}개와 다르다(x 이름을 함께 쓴다)",
                d.len(),
                first.len()
            ));
            continue;
        }
        if let Some((i, (a, b))) = first
            .iter()
            .zip(d.iter())
            .enumerate()
            .find(|(_, (a, b))| a.label != b.label)
        {
            e.push(format!(
                "series[{k}]: 항목 {i}의 label \"{}\"가 series[0]의 \"{}\"와 다르다",
                b.label, a.label
            ));
        }
        for (i, x) in d.iter().enumerate() {
            if !x.value.is_finite() || x.value < 0.0 {
                e.push(format!(
                    "series[{k}] 항목 {i}({}): value는 0 이상의 숫자여야 한다",
                    x.label
                ));
            }
        }
    }
    e
}

/// line 값 글자를 붙일 점
pub(crate) enum Labels {
    Last,
    All,
    Pick(Vec<usize>),
}

/// `labels` 해석. `n`이 0이면(data_file 등으로 아직 모름) 범위는 보지 않는다.
pub(crate) fn parse_labels(v: &Value, n: usize) -> std::result::Result<Labels, String> {
    match v {
        Value::String(s) if s == "last" => Ok(Labels::Last),
        Value::String(s) if s == "all" => Ok(Labels::All),
        Value::Array(a) => {
            let mut out = Vec::new();
            for (k, x) in a.iter().enumerate() {
                match x.as_u64() {
                    Some(i) if n == 0 || (i as usize) < n => out.push(i as usize),
                    _ => {
                        let range = if n == 0 {
                            String::new()
                        } else {
                            format!(" 0..={}", n - 1)
                        };
                        return Err(format!(
                            "labels[{k}] {x}는{range} 범위의 점 번호(0부터)여야 한다"
                        ));
                    }
                }
            }
            Ok(Labels::Pick(out))
        }
        other => Err(format!(
            "labels는 \"last\", \"all\" 또는 점 번호 배열이어야 한다 (현재: {other})"
        )),
    }
}

/// 새 필드(labels·y_min·x_every·zoom·drill)와 donut 데이터 검사. `data`가 비어 있으면(data_file) 데이터가 필요한 검사는 건너뛴다.
/// validate_body와 prepare가 함께 쓴다.
pub(crate) fn highlight_error(b: &Body, data: &[Datum]) -> Option<String> {
    let h = b.highlight.as_ref()?;
    match b.ty.as_str() {
        "gantt" => None,
        "timeline" => (!b.events.is_empty() && !b.events.iter().any(|e| &e.label == h))
            .then(|| format!("highlight \"{h}\"에 해당하는 사건 label이 없다")),
        _ => (!data.is_empty() && !data.iter().any(|d| &d.label == h))
            .then(|| format!("highlight \"{h}\"에 해당하는 label이 없다")),
    }
}

pub(crate) fn check_body(b: &Body, data: &[Datum]) -> Vec<String> {
    let mut e = Vec::new();
    let ty = b.ty.as_str();
    let line_bar = matches!(ty, "line" | "bar");
    let n = data.len();
    if let Some(v) = &b.labels {
        if ty != "line" {
            e.push(format!("labels는 line에서만 쓴다 (현재 type: {ty})"));
        } else if let Err(m) = parse_labels(v, n) {
            e.push(m);
        }
    }
    if let Some(v) = &b.y_min {
        match v.as_f64().filter(|y| y.is_finite()) {
            None => e.push(format!("y_min은 숫자여야 한다 (현재: {v})")),
            Some(_) if !line_bar => {
                e.push(format!("y_min은 line·bar에서만 쓴다 (현재 type: {ty})"))
            }
            Some(y) if n > 0 => {
                let max = data
                    .iter()
                    .map(|d| d.value)
                    .fold(f64::NEG_INFINITY, f64::max);
                if y >= max {
                    e.push(format!(
                        "y_min {}은 value 최댓값 {}보다 작아야 한다",
                        fmt_num(y),
                        fmt_num(max)
                    ));
                }
            }
            Some(_) => {}
        }
    }
    if let Some(v) = &b.x_every {
        if v.as_u64().is_none_or(|k| k < 1) {
            e.push(format!("x_every는 1 이상의 정수여야 한다 (현재: {v})"));
        } else if !line_bar {
            e.push(format!("x_every는 line·bar에서만 쓴다 (현재 type: {ty})"));
        }
    }
    if let Some(z) = &b.zoom {
        if !line_bar {
            e.push(format!("zoom은 line·bar에서만 쓴다 (현재 type: {ty})"));
        } else if z.from > z.to {
            e.push(format!(
                "zoom.from {}은 zoom.to {} 이하여야 한다",
                z.from, z.to
            ));
        } else if n > 0 && z.to >= n {
            e.push(format!(
                "zoom.to {}는 0..={} 범위(항목 번호, 0부터)여야 한다",
                z.to,
                n - 1
            ));
        }
        if !(z.dur.is_finite() && z.dur > 0.0) {
            e.push(format!("zoom.dur {}는 0보다 커야 한다", z.dur));
        }
    }
    if ty == "diverge" {
        if n > DIVERGE_MAX_ROWS {
            e.push(format!(
                "diverge는 {DIVERGE_MAX_ROWS}행까지 쓴다 (현재 {n}행)"
            ));
        }
        if n == 0 && b.data_file.is_none() {
            e.push("diverge data가 비어 있다".to_string());
        }
        for (i, d) in data.iter().enumerate() {
            if !d.value.is_finite() {
                e.push(format!("항목 {i}({}): value는 숫자여야 한다", d.label));
            }
        }
    }
    if let Some(v) = &b.decimals {
        match parse_decimals(v) {
            Some(_) => {
                if !matches!(ty, "diverge" | "table" | "tiles" | "line") {
                    e.push(format!(
                        "decimals는 diverge·table·tiles·line에서만 쓴다 (현재 type: {ty})"
                    ));
                }
            }
            None => e.push(format!("decimals는 0–4 정수여야 한다 (현재: {v})")),
        }
    }
    let change_decs = b
        .change_decimals
        .iter()
        .map(|v| ("change_decimals".to_string(), v))
        .chain(data.iter().enumerate().filter_map(|(i, d)| {
            d.change_decimals
                .as_ref()
                .map(|v| (format!("항목 {i}({}): change_decimals", d.label), v))
        }));
    for (key, v) in change_decs {
        if parse_decimals(v).is_none() {
            e.push(format!("{key}는 0–4 정수여야 한다 (현재: {v})"));
        } else if !matches!(ty, "table" | "tiles") {
            e.push(format!(
                "change_decimals는 table·tiles에서만 쓴다 (현재 type: {ty})"
            ));
        }
    }
    if let Some(bl) = &b.baseline {
        if ty != "line" {
            e.push(format!("baseline은 line에서만 쓴다 (현재 type: {ty})"));
        } else if !bl.value.is_finite() {
            e.push("baseline.value는 숫자여야 한다".to_string());
        } else {
            let floor = b.y_min.as_ref().and_then(Value::as_f64).unwrap_or(0.0);
            if bl.value < floor {
                e.push(format!(
                    "baseline.value {}는 y_min(없으면 0) {} 이상이어야 한다",
                    fmt_num(bl.value),
                    fmt_num(floor)
                ));
            }
        }
    }
    if b.color_by_baseline == Some(true) && (ty != "line" || b.baseline.is_none()) {
        e.push(format!(
            "color_by_baseline은 baseline이 있는 line에서만 쓴다 (현재 type: {ty})"
        ));
    }
    let table_tiles = matches!(ty, "table" | "tiles");
    if !table_tiles {
        if data
            .iter()
            .any(|d| d.change.is_some() || d.change_unit.is_some())
        {
            e.push(format!(
                "항목의 change·change_unit은 table·tiles에서만 쓴다 (현재 type: {ty})"
            ));
        }
        if b.change_unit.is_some() {
            e.push(format!(
                "change_unit은 table·tiles에서만 쓴다 (현재 type: {ty})"
            ));
        }
        if b.arrows.is_some() {
            e.push(format!("arrows는 table·tiles에서만 쓴다 (현재 type: {ty})"));
        }
    }
    if ty == "tiles" {
        if n > TILES_MAX {
            e.push(format!("tiles는 {TILES_MAX}개까지 쓴다 (현재 {n}개)"));
        }
        if n == 0 && b.data_file.is_none() {
            e.push("tiles data가 비어 있다".to_string());
        }
    }
    for (key, v) in [("up_color", &b.up_color), ("down_color", &b.down_color)] {
        if let Some(h) = v {
            if !matches!(ty, "diverge" | "table" | "tiles" | "line") {
                e.push(format!(
                    "{key}는 diverge·table·tiles·line에서만 쓴다 (현재 type: {ty})"
                ));
            } else if parse_hex(h).is_none() {
                e.push(format!("{key} \"{h}\"는 #RRGGBB여야 한다"));
            }
        }
    }
    if ty == "donut" && n > 0 {
        let total: f64 = data.iter().map(|d| d.value).sum();
        if (total).partial_cmp(&0.0) != Some(std::cmp::Ordering::Greater) {
            e.push(format!(
                "donut value 합계 {}는 0보다 커야 한다",
                fmt_num(total)
            ));
        }
        for (i, d) in data.iter().enumerate() {
            for (k, c) in d.children.iter().enumerate() {
                if !c.value.is_finite() || c.value < 0.0 {
                    e.push(format!(
                        "항목 {i}({}).children[{k}]({}): value는 0 이상의 숫자여야 한다",
                        d.label, c.label
                    ));
                }
            }
        }
    }
    if let Some(d) = &b.drill {
        if ty != "donut" {
            e.push(format!("drill은 donut에서만 쓴다 (현재 type: {ty})"));
        } else if n > 0 {
            match data.iter().find(|x| x.label == d.slice) {
                None => e.push(format!(
                    "drill.slice \"{}\"에 해당하는 label이 없다",
                    d.slice
                )),
                Some(p) if p.children.is_empty() => {
                    e.push(format!(
                        "drill.slice \"{}\" 조각에 children이 없다",
                        d.slice
                    ));
                }
                Some(p) => {
                    if d.steps.len() != p.children.len() {
                        e.push(format!(
                            "drill.steps는 {}개여야 한다 (조각 \"{}\"의 children 수와 같게, 현재 {}개)",
                            p.children.len(),
                            d.slice,
                            d.steps.len()
                        ));
                    }
                    let sum: f64 = p.children.iter().map(|c| c.value).sum();
                    if sum > p.value + 1e-9 {
                        e.push(format!(
                            "drill.slice \"{}\"의 children value 합계 {}가 조각 value {}보다 크다",
                            d.slice,
                            fmt_num(sum),
                            fmt_num(p.value)
                        ));
                    }
                }
            }
        }
    }
    if let Some(name) = &b.icon {
        if ty != "waffle" {
            e.push(format!("icon은 waffle에서만 쓴다 (현재 type: {ty})"));
        } else if icon::Icon::parse(name).is_none() {
            e.push(format!(
                "icon \"{name}\"는 {} 중 하나여야 한다",
                icon::NAMES
            ));
        }
    }
    for (i, d) in data.iter().enumerate() {
        if let Some(name) = &d.icon {
            if ty != "waffle" {
                e.push(format!(
                    "항목 {i}({}): icon은 waffle에서만 쓴다 (현재 type: {ty})",
                    d.label
                ));
            } else if icon::Icon::parse(name).is_none() {
                e.push(format!(
                    "항목 {i}({}): icon \"{name}\"는 {} 중 하나여야 한다",
                    d.label,
                    icon::NAMES
                ));
            }
        }
    }
    if ty != "gantt" {
        if !b.milestones.is_empty() {
            e.push(format!("milestones는 gantt에서만 쓴다 (현재 type: {ty})"));
        }
        if b.today.is_some() {
            e.push(format!("today는 gantt에서만 쓴다 (현재 type: {ty})"));
        }
    }
    e.extend(morph::check(b, data));
    if !b.annotations.is_empty() {
        if !line_bar {
            e.push(format!(
                "annotations는 line·bar에서만 쓴다 (현재 type: {ty})"
            ));
        } else {
            let labels: Vec<String> = data.iter().map(|d| d.label.clone()).collect();
            if let Err(errs) = annot::parse(&b.annotations, &labels, series_count(b)) {
                e.extend(errs);
            }
        }
    }
    e
}

/// 소수 자릿수 값: 0–4 정수만
pub(crate) fn parse_decimals(v: &Value) -> Option<usize> {
    v.as_u64().filter(|d| *d <= 4).map(|d| d as usize)
}

/// gantt 본문이면 `data`(start·end 행)를 떼어 낸 본문과 그 행 목록. 그 밖에는 그대로.
pub(crate) fn split_gantt(body: &Value) -> (Value, Option<Value>) {
    let mut v = body.clone();
    if v.get("type").and_then(Value::as_str) == Some("gantt") {
        let rows = v.as_object_mut().and_then(|o| o.remove("data"));
        return (v, rows);
    }
    (v, None)
}

/// 장면 종류별 본문 검사. `source`가 없거나 비어 있으면 오류. 장면 번호는 코어가 채운다.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "chart" {
        return Vec::new();
    }
    let blank = body
        .get("source")
        .and_then(Value::as_str)
        .is_none_or(|s| s.trim().is_empty());
    if blank {
        return vec![ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg: "차트에는 source(출처)가 필요합니다".to_string(),
        }];
    }
    let mut errors = crate::media::validate(body);
    errors.extend(crate::moves::validate(body));
    let extra = crate::extra::Extra::kind(body);
    if let Some(renderer) = extra {
        errors.extend(renderer.validate(body));
    } else if body["type"] == "waffle" {
        errors.extend(crate::shape_extra::validate(body));
    }
    if extra.is_some() || !errors.is_empty() {
        return errors
            .into_iter()
            .map(|msg| ValidationError::InvalidBody {
                scene: 0,
                kind: kind.into(),
                msg,
            })
            .collect();
    }
    let (body_v, gantt_rows) = split_gantt(body);
    let Ok(b) = serde_json::from_value::<Body>(body_v) else {
        let mut out = Vec::new();
        if let Some(Err(e)) = body
            .get("series")
            .map(|v| serde_json::from_value::<Vec<SeriesSpec>>(v.clone()))
        {
            out.push(format!("series 형식 오류: {e}"));
        }
        return out
            .into_iter()
            .map(|msg| ValidationError::InvalidBody {
                scene: 0,
                kind: kind.to_string(),
                msg,
            })
            .collect();
    };
    let first: &[Datum] = b
        .series
        .as_ref()
        .and_then(|s| s.first())
        .map_or(&b.data, |s| &s.data);
    let mut msgs = check_body(&b, first);
    msgs.extend(highlight_error(&b, first));
    if b.ty == "gantt" {
        if let Err(errs) = gantt::parse(gantt_rows.as_ref(), &b) {
            msgs.extend(errs);
        }
    }
    msgs.extend(series_meta_errors(&b));
    if let Some(series) = &b.series {
        msgs.extend(series_data_errors(
            &series.iter().map(|s| &s.data[..]).collect::<Vec<_>>(),
        ));
    }
    msgs.into_iter()
        .map(|msg| ValidationError::InvalidBody {
            scene: 0,
            kind: kind.to_string(),
            msg,
        })
        .collect()
}
