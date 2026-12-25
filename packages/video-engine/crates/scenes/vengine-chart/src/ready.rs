use std::sync::Arc;
use vengine_core::{Error, Theme};
use vengine_text::{Layout, Run, Weight};

use crate::annot;
use crate::body::Datum;
use crate::draw::share::diverge_band;
use crate::gantt;
use crate::geo::Geo;
use crate::icon;
use crate::morph;
use crate::{Fonts, LABEL_PX, Result};

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Kind {
    Bar,
    Line,
    Share,
    Table,
    Timeline,
    Hemicycle,
    Waffle,
    Donut,
    Diverge,
    Tiles,
    Gantt,
}

pub(crate) struct Item {
    pub(crate) value: f64,
    /// 이 항목이 나타나는 시각(초). 공개되지 않으면 무한대.
    pub(crate) at: f32,
    pub(crate) highlight: bool,
    /// 범주 이름(막대·선: 아래, 표: 왼쪽)
    pub(crate) name: Layout,
    /// 값 글자
    pub(crate) value_text: Layout,
    /// hemicycle·waffle: 칸 색, 테두리만 그릴지, 범례 글자("이름 값단위")
    pub(crate) fill: [u8; 4],
    pub(crate) empty: bool,
    pub(crate) legend: Layout,
    /// line: 값 글자를 붙이는 점인지(`labels`)
    pub(crate) label: bool,
    /// table·tiles: 부호를 붙인 등락 글자(up/down 색)
    pub(crate) change: Option<Layout>,
    /// waffle 칸 모양
    pub(crate) icon: icon::Icon,
}

/// donut 드릴다운의 하위 항목
pub(crate) struct Kid {
    pub(crate) value: f64,
    /// 나타나는 시각(초)
    pub(crate) at: f32,
    /// "이름 값단위"
    pub(crate) legend: Layout,
}

pub(crate) struct DrillReady {
    /// 쪼개는 조각(items 번호)
    pub(crate) slice: usize,
    pub(crate) kids: Vec<Kid>,
}

pub(crate) struct ZoomReady {
    pub(crate) at: f32,
    pub(crate) from: usize,
    pub(crate) to: usize,
    pub(crate) dur: f32,
}

/// 좌석(단위 반원 좌표, 중심 원점·위가 음수)과 무리 안 순서(0–1, 왼쪽부터)
pub(crate) struct Seat {
    pub(crate) ux: f32,
    pub(crate) uy: f32,
    pub(crate) group: usize,
    pub(crate) delay: f32,
}

pub(crate) struct Ev {
    pub(crate) at: f32,
    pub(crate) date: String,
    pub(crate) label: String,
    pub(crate) highlight: bool,
}

pub(crate) struct Ready {
    pub(crate) kind: Kind,
    pub(crate) te: Arc<Fonts>,
    /// 최소 글자 크기 때문에 글자가 그림 축척보다 큰 캔버스(패널). 배치를 바꿔 겹침·잘림을 막는다.
    pub(crate) tight: bool,
    /// 글자 축척(캔버스 짧은 변 / 1080). 세로 캔버스의 `Geo::s`(1)와 달리 글자 크기에 쓴다.
    pub(crate) ts: f32,
    /// 빡빡한 16:9 캔버스에서 출처를 제목 위 줄에 둘 때 제목 앞에 비우는 높이(출처 높이 + 간격). 그 밖에는 0.
    pub(crate) lead: f32,
    pub(crate) items: Vec<Item>,
    pub(crate) events: Vec<Ev>,
    pub(crate) source: Layout,
    /// hemicycle 좌석과 좌석 반지름(바깥 반지름 1 기준)
    pub(crate) seats: Vec<Seat>,
    pub(crate) seat_r: f32,
    pub(crate) center: Option<Layout>,
    /// waffle 열 수
    pub(crate) cols: usize,
    /// waffle 점 이동
    pub(crate) moves: Vec<crate::moves::MoveReady>,
    /// highlight가 지정됐는지(waffle은 나머지를 흐리게)
    pub(crate) any_highlight: bool,
    /// line·bar 기준선 값
    pub(crate) y_min: Option<f64>,
    /// line·bar 이름 글자 간격
    pub(crate) x_every: Option<usize>,
    pub(crate) zoom: Option<ZoomReady>,
    pub(crate) drill: Option<DrillReady>,
    pub(crate) title: Option<Layout>,
    pub(crate) subtitle: Option<Layout>,
    /// line 기준선: 값, 이름 글자, 위·아래 색(color_by_baseline일 때만)
    pub(crate) baseline: Option<(f64, Option<Layout>)>,
    pub(crate) side_colors: Option<([u8; 4], [u8; 4])>,
    /// line 첫 계열 선·점 색(series가 없으면 잉크색)
    pub(crate) line_color: [u8; 4],
    /// line 둘째 계열부터
    pub(crate) extra: Vec<SeriesReady>,
    /// line 여러 계열 범례: (이름 글자, 색, 나타나는 시각). series가 없으면 비어 있다.
    pub(crate) legend: Vec<(Layout, [u8; 4], f32)>,
    /// line·bar 주석
    pub(crate) annots: Vec<annot::Annot>,
    /// gantt 행·표시
    pub(crate) gantt: Option<gantt::GanttReady>,
    /// steps 변형 단계(없으면 None)
    pub(crate) morph: Option<morph::Morph>,
    /// 그림 영역 계산에 쓰는 제목·부제 높이(steps가 있으면 모든 단계의 가장 큰 값으로 자리를 잡아 둔다)
    pub(crate) head_h: Vec<f32>,
    /// diverge 행 높이·글자 배율
    pub(crate) diverge_k: f32,
}

/// line 둘째 이후 계열
pub(crate) struct SeriesReady {
    pub(crate) values: Vec<f64>,
    /// 점별 공개 시각
    pub(crate) at: Vec<f32>,
    pub(crate) color: [u8; 4],
    pub(crate) value_text: Vec<Layout>,
}

/// 여러 계열 기본 색(테마): 잉크·강조·차분한 색·highlight 순
pub(crate) fn series_color(theme: &Theme, k: usize) -> [u8; 4] {
    let c = &theme.color;
    [c.ink, c.accent, c.muted, c.highlight][k % 4]
}

/// 부호를 붙인 값 글자: 양수 "+1.8%", 음수 "−2.1%"(U+2212 빼기 기호), 0은 "0%".
pub fn signed_label(v: f64, unit: &str) -> String {
    let sign = if v > 0.0 {
        "+"
    } else if v < 0.0 {
        "\u{2212}"
    } else {
        ""
    };
    format!("{sign}{}{unit}", fmt_num(v.abs()))
}

/// 값 글자. `decimals`가 있으면 그 자릿수로 고정(반올림), 없으면 예전처럼 소수 둘째 자리까지 쓰고 끝 0을 지운다.
/// `group`이면 정수부에 세 자리마다 쉼표를 넣는다. 음수는 U+2212 빼기 기호.
pub fn format_value(v: f64, decimals: Option<usize>, group: bool) -> String {
    let a = v.abs();
    let body = match decimals {
        Some(d) => format!("{a:.d$}"),
        None => fmt_num(a),
    };
    let body = if group { group_thousands(&body) } else { body };
    let zero = body.chars().all(|c| matches!(c, '0' | '.' | ','));
    if v < 0.0 && !zero {
        format!("\u{2212}{body}")
    } else {
        body
    }
}

/// 부호를 붙인 값 글자(`decimals` 반영). 반올림한 글자가 0이면 부호를 붙이지 않는다.
pub fn signed_value(v: f64, unit: &str, decimals: Option<usize>) -> String {
    let body = format_value(v.abs(), decimals, false);
    let zero = body.chars().all(|c| matches!(c, '0' | '.'));
    let sign = if zero {
        ""
    } else if v > 0.0 {
        "+"
    } else {
        "\u{2212}"
    };
    format!("{sign}{body}{unit}")
}

pub(crate) fn group_thousands(s: &str) -> String {
    let (int, frac) = s.split_once('.').map_or((s, None), |(i, f)| (i, Some(f)));
    let mut out = String::new();
    for (k, ch) in int.chars().enumerate() {
        if k > 0 && (int.len() - k) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    if let Some(f) = frac {
        out.push('.');
        out.push_str(f);
    }
    out
}

pub(crate) fn fmt_num(v: f64) -> String {
    if (v - v.round()).abs() < 1e-9 {
        format!("{}", v.round() as i64)
    } else {
        let s = format!("{v:.2}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

/// `label,value` CSV. 첫 줄은 머리글이어야 한다. 줄 번호는 1부터.
pub(crate) fn read_csv(path: &std::path::Path, who: &str) -> Result<Vec<Datum>> {
    let name = path.file_name().map_or_else(
        || path.display().to_string(),
        |n| n.to_string_lossy().into_owned(),
    );
    let text = std::fs::read_to_string(path).map_err(|e| {
        Error::Scene(format!(
            "{who}: data_file {}을 읽을 수 없다: {e}",
            path.display()
        ))
    })?;
    let mut lines = text.lines().enumerate();
    let header = lines
        .next()
        .map_or("", |(_, l)| l.trim().trim_start_matches('\u{feff}'));
    if header != "label,value" {
        return Err(Error::Scene(format!(
            "{who}: {name} 첫 줄은 머리글 label,value여야 한다 (현재: \"{header}\")"
        )));
    }
    let mut out = Vec::new();
    for (i, line) in lines {
        if line.trim().is_empty() {
            continue;
        }
        let n = i + 1;
        let Some((label, value)) = line.rsplit_once(',') else {
            return Err(Error::Scene(format!(
                "{who}: {name} {n}번째 줄에 쉼표가 없다: \"{line}\""
            )));
        };
        let value: f64 = value.trim().parse().map_err(|_| {
            Error::Scene(format!(
                "{who}: {name} {n}번째 줄의 값이 숫자가 아니다: \"{}\"",
                value.trim()
            ))
        })?;
        out.push(Datum {
            label: label.trim().to_string(),
            value,
            color: None,
            empty: false,
            children: Vec::new(),
            change: None,
            change_unit: None,
            change_decimals: None,
            icon: None,
        });
    }
    Ok(out)
}

pub(crate) fn layout(
    te: &Fonts,
    text: &str,
    px: f32,
    w: Weight,
    color: [u8; 4],
    max_w: f32,
) -> Layout {
    te.layout(
        &[Run {
            text: text.to_string(),
            color,
        }],
        px.max(te.floor),
        w,
        max_w,
    )
}

/// `layout`과 같되 `max_lines`줄을 넘으면 뒤를 잘라 말줄임표(…)를 붙인다(폭 `max_w` 안, `max_lines`줄 이하).
#[allow(clippy::too_many_arguments)]
pub(crate) fn fit(
    te: &Fonts,
    text: &str,
    px: f32,
    w: Weight,
    color: [u8; 4],
    max_w: f32,
    max_lines: usize,
) -> Layout {
    let l = layout(te, text, px, w, color, max_w);
    if l.lines <= max_lines.max(1) {
        return l;
    }
    let chars: Vec<char> = text.chars().collect();
    let cut = |k: usize| format!("{}…", chars[..k].iter().collect::<String>().trim_end());
    let ok = |k: usize| layout(te, &cut(k), px, w, color, max_w).lines <= max_lines.max(1);
    let (mut lo, mut hi) = (0usize, chars.len());
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if ok(mid) { lo = mid } else { hi = mid }
    }
    layout(te, &cut(lo), px, w, color, max_w)
}

/// 두 줄 이름: 한 줄이 폭 `max_w`를 넘으면 두 줄 길이가 비슷하도록(예: "국민/의힘") 반 폭 남짓에서 끊는다.
/// 두 줄로도 안 되면 `fit`처럼 말줄임한다.
#[allow(clippy::too_many_arguments)]
pub(crate) fn fit_two(
    te: &Fonts,
    text: &str,
    px: f32,
    w: Weight,
    color: [u8; 4],
    max_w: f32,
) -> Layout {
    let natural = layout(te, text, px, w, color, 1.0e6).width;
    if natural > max_w && natural <= 2.0 * max_w {
        let half = (natural / 2.0 + px.max(te.floor) * 0.6).min(max_w);
        let l = layout(te, text, px, w, color, half);
        if l.lines <= 2 && l.width <= max_w + 0.5 {
            return l;
        }
    }
    fit(te, text, px, w, color, max_w, 2)
}

/// 빡빡한 캔버스에서 글자가 놓일 수 있는 아래 한계: 16:9 모양은 캔버스 78%(그 아래는 자막 띠 자리), 세로는 82%.
pub(crate) fn text_bottom(g: &Geo, size: (u32, u32)) -> f32 {
    if g.tall {
        size.1 as f32 * 0.82
    } else {
        size.1 as f32 * 0.78
    }
}

/// 상자 (x, y, 폭, 높이)가 겹치는지(맞닿는 것은 겹침이 아니다)
pub(crate) fn boxes_hit(a: (f32, f32, f32, f32), b: (f32, f32, f32, f32)) -> bool {
    a.0 < b.0 + b.2 && b.0 < a.0 + a.2 && a.1 < b.1 + b.3 && b.1 < a.1 + a.3
}

/// 우선순위 `order` 차례로 상자를 놓되 앞서 놓은 상자와 (간격 `gap`을 두고) 겹치면 뺀다. 남길지 여부를 돌려준다.
pub(crate) fn declutter(rects: &[(f32, f32, f32, f32)], order: &[usize], gap: f32) -> Vec<bool> {
    let mut keep = vec![false; rects.len()];
    let mut placed: Vec<(f32, f32, f32, f32)> = Vec::new();
    for &i in order {
        let r = rects[i];
        let grown = (r.0 - gap / 2.0, r.1 - gap / 2.0, r.2 + gap, r.3 + gap);
        if !placed.iter().any(|p| boxes_hit(grown, *p)) {
            placed.push(grown);
            keep[i] = true;
        }
    }
    keep
}

/// 가운데 x·폭이 주어진 글자들을 줄(0, 1, …, `max_rows`−1)에 나눠 놓는다. 우선순위 `order` 차례로 겹치지 않는 가장 위 줄.
/// 자리가 없으면 None(그리지 않는다).
pub(crate) fn stack_rows(
    items: &[(f32, f32)],
    order: &[usize],
    max_rows: usize,
    gap: f32,
) -> Vec<Option<usize>> {
    let mut out = vec![None; items.len()];
    let mut rows: Vec<Vec<(f32, f32)>> = vec![Vec::new(); max_rows];
    for &i in order {
        let (cx, w) = items[i];
        let (a, b) = (cx - w / 2.0 - gap / 2.0, cx + w / 2.0 + gap / 2.0);
        if let Some(k) = rows
            .iter()
            .position(|row| !row.iter().any(|&(p, q)| a < q && p < b))
        {
            rows[k].push((a, b));
            out[i] = Some(k);
        }
    }
    out
}

/// 빡빡한 도넛의 바깥 글자 폭: 고리 바깥 반지름을 그림 높이 13% 이상 남기고 오른쪽(왼쪽) 여백에 들어가는 폭
pub(crate) fn donut_label_w(g: &Geo) -> f32 {
    ((g.x1 - g.w / 2.0) - 58.0 * g.s - g.h * 0.13).max(80.0 * g.s)
}

/// 빡빡한 캔버스에서 행 차트(diverge·table·gantt)의 행을 최소 글자 크기로 다 넣을 수 있는지. 안 되면 최대 행 수를 알린다.
pub(crate) fn check_rows(
    kind: Kind,
    te: &Fonts,
    g: &Geo,
    size: (u32, u32),
    s: f32,
    n: usize,
) -> std::result::Result<(), String> {
    let text_h = layout(te, "가", LABEL_PX * s, Weight::Bold, [0, 0, 0, 255], 1.0e6).height;
    let (name, top, bottom, row) = match kind {
        Kind::Diverge => {
            let (t, b) = diverge_band(g, size);
            ("diverge", t, b, text_h + 2.0 * s)
        }
        Kind::Table => (
            "table",
            table_top(g),
            text_bottom(g, size),
            text_h + 4.0 * s,
        ),
        _ => return Ok(()),
    };
    let max = ((bottom - top) / row).floor().max(0.0) as usize;
    if n > max {
        return Err(format!(
            "{name} {n}행은 이 캔버스({}×{})에 최소 글자 {:.0}px로 넣을 수 없다(최대 {max}행). 행을 줄이거나 패널 수를 줄인다",
            size.0, size.1, te.floor
        ));
    }
    Ok(())
}

/// 표 첫 행의 위 y
pub(crate) fn table_top(g: &Geo) -> f32 {
    let top = g.oy + g.h * 0.16;
    if g.tight {
        if g.top > 0.0 { g.top } else { top }
    } else {
        top
    }
}

/// 빡빡한 line·bar: x 이름이 글자 영역 아래 한계 위에, 가장 높은 값 글자가 제목(출처) 아래에 들도록 기준선과 높이를 줄인다.
pub(crate) fn fit_axes(mut g: Geo, r: &Ready, size: (u32, u32)) -> Geo {
    let s = g.s;
    let mut name_h = r.items.iter().map(|i| i.name.height).fold(0.0, f32::max);
    let mut value_h = r
        .items
        .iter()
        .map(|i| i.value_text.height)
        .fold(0.0, f32::max);
    if let Some(m) = &r.morph {
        name_h = name_h.max(m.max_name_h());
        value_h = value_h.max(m.value_h(&r.te));
    }
    let above = if r.kind == Kind::Bar {
        16.0 * s
    } else {
        32.0 * s
    };
    let top_lim = if g.top > 0.0 { g.top } else { g.oy };
    let base = g
        .base
        .min(text_bottom(&g, size) - 18.0 * s - name_h - 2.0 * s);
    let max_h = (g.max_h - (g.base - base))
        .min(base - top_lim - above - value_h)
        .max(g.h * 0.08);
    g.base = base;
    g.max_h = max_h;
    g
}
