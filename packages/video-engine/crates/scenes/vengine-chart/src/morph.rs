use serde::Deserialize;
use serde_json::Value;
use tiny_skia::Pixmap;
use vengine_core::effects::{ease, prog};
use vengine_core::{DrawCtx, TextBox, TimeRef};
use vengine_text::{Align, Layout, Weight};

use crate::body::{Body, Datum, Labels};
use crate::draw::share::diverge_band;
use crate::geo::{Geo, axis, edge_fit};
use crate::paint::{fill_circle, fill_rect, mix, stroke_line, stroke_rect};
use crate::ready::{
    Kind, Ready, declutter, fit, fmt_num, format_value, layout, signed_value, stack_rows,
    text_bottom,
};
use crate::{DIVERGE_MAX_ROWS, Fonts, LABEL_PX, VALUE_PX};

/// 전환 시간(초)
pub(crate) const MORPH: f32 = 0.6;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct StepSpec {
    pub at: TimeRef,
    pub data: Vec<Datum>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub subtitle: Option<String>,
    #[serde(default)]
    pub highlight: Option<String>,
    /// 있으면 차트 type과 같아야 한다
    #[serde(default, rename = "type")]
    pub ty: Option<String>,
}

fn dup_label(data: &[Datum]) -> Option<&str> {
    data.iter()
        .enumerate()
        .find(|(i, d)| data[..*i].iter().any(|x| x.label == d.label))
        .map(|(_, d)| d.label.as_str())
}

/// 단계를 푼다(형식 오류는 문장으로).
pub(crate) fn parse(b: &Body) -> Result<Vec<StepSpec>, Vec<String>> {
    let mut out = Vec::new();
    let mut e = Vec::new();
    for (k, v) in b.steps.iter().enumerate() {
        match serde_json::from_value::<StepSpec>(v.clone()) {
            Ok(s) => out.push(s),
            Err(err) => e.push(format!("steps[{k}]: {err}")),
        }
    }
    if e.is_empty() { Ok(out) } else { Err(e) }
}

/// steps 검사(validate_body·prepare 공용). `base`는 처음 data(data_file이면 비어 있을 수 있다).
pub(crate) fn check(b: &Body, base: &[Datum]) -> Vec<String> {
    let mut e = Vec::new();
    if b.steps.is_empty() {
        return e;
    }
    let ty = b.ty.as_str();
    if !matches!(ty, "bar" | "diverge" | "line" | "share") {
        e.push(format!(
            "steps는 bar·diverge·line·share에서만 쓴다 (현재 type: {ty})"
        ));
        return e;
    }
    if b.zoom.is_some() || !b.annotations.is_empty() || b.series.is_some() || b.baseline.is_some() {
        e.push("steps는 zoom·annotations·series·baseline과 함께 쓰지 않는다".to_string());
    }
    if let Some(l) = dup_label(base) {
        e.push(format!(
            "data: label \"{l}\"가 두 번 나온다(steps는 label로 항목을 짝짓는다)"
        ));
    }
    let steps = match parse(b) {
        Ok(s) => s,
        Err(errs) => {
            e.extend(errs);
            return e;
        }
    };
    let floor = b.y_min.as_ref().and_then(Value::as_f64);
    for (k, st) in steps.iter().enumerate() {
        if let Some(t) = &st.ty {
            if t != ty {
                e.push(format!("steps[{k}].type \"{t}\"가 차트 type \"{ty}\"와 다르다(같은 type 안에서만 바꾼다)"));
            }
        }
        if st.data.is_empty() {
            e.push(format!("steps[{k}].data가 비어 있다"));
            continue;
        }
        if ty == "diverge" && st.data.len() > DIVERGE_MAX_ROWS {
            e.push(format!(
                "steps[{k}]: diverge는 {DIVERGE_MAX_ROWS}행까지 쓴다 (현재 {}행)",
                st.data.len()
            ));
        }
        for (i, d) in st.data.iter().enumerate() {
            let ok = d.value.is_finite() && (ty == "diverge" || d.value >= 0.0);
            if !ok {
                let rule = if ty == "diverge" {
                    "숫자"
                } else {
                    "0 이상의 숫자"
                };
                e.push(format!(
                    "steps[{k}] 항목 {i}({}): value는 {rule}여야 한다",
                    d.label
                ));
            }
            if d.color.is_some() || d.icon.is_some() || d.change.is_some() || !d.children.is_empty()
            {
                e.push(format!(
                    "steps[{k}] 항목 {i}({}): 단계 data에는 label·value(share는 empty)만 쓴다",
                    d.label
                ));
            }
        }
        if let Some(l) = dup_label(&st.data) {
            e.push(format!(
                "steps[{k}].data: label \"{l}\"가 두 번 나온다(label로 항목을 짝짓는다)"
            ));
        }
        if let Some(h) = &st.highlight {
            if !st.data.iter().any(|d| &d.label == h) {
                e.push(format!(
                    "steps[{k}].highlight \"{h}\"에 해당하는 label이 없다"
                ));
            }
        }
        if let Some(y) = floor {
            let max = st
                .data
                .iter()
                .map(|d| d.value)
                .fold(f64::NEG_INFINITY, f64::max);
            if y >= max {
                e.push(format!(
                    "steps[{k}]: y_min {}은 value 최댓값 {}보다 작아야 한다",
                    fmt_num(y),
                    fmt_num(max)
                ));
            }
        }
        if k > 0 {
            let (p, q) = (&steps[k - 1].at, &st.at);
            if p.line == q.line
                && p.anchor == q.anchor
                && p.word.is_none()
                && q.word.is_none()
                && q.offset <= p.offset
            {
                e.push(format!(
                    "steps[{k}].at이 앞 단계보다 빠르거나 같다(시간 순서로 쓴다)"
                ));
            }
        }
    }
    e
}

/// 한 단계의 항목
pub(crate) struct Entry {
    label: String,
    value: f64,
    hl: bool,
    empty: bool,
    /// 막대·점·값 글자 색
    fill: [u8; 4],
    name: Layout,
    /// 이름 글자를 쓰는 칸인지(x_every)
    show_name: bool,
    /// line: 값 글자를 붙이는 점인지(labels)
    label_flag: bool,
    /// 최종 값 글자 폭(diverge 좌우 여백 계산)
    value_w: f32,
}

pub(crate) struct State {
    pub at: f32,
    entries: Vec<Entry>,
    pub title: Option<Layout>,
    pub subtitle: Option<Layout>,
}

pub(crate) struct Morph {
    pub states: Vec<State>,
    unit: String,
    dec: Option<usize>,
    value_px: f32,
    /// diverge 막대 색(상승·하락·0): 전환 중에는 지금 값의 부호로 고른다(섞은 색은 탁하다).
    sign_colors: ([u8; 4], [u8; 4], [u8; 4]),
}

/// 항목을 만들 때 쓰는 값(prepare가 채운다). lib.rs의 items 규칙과 같다.
pub(crate) struct EntryCtx<'a> {
    pub kind: Kind,
    pub te: &'a Fonts,
    pub theme: &'a vengine_core::Theme,
    pub s: f32,
    pub width: f32,
    pub labels: &'a Labels,
    pub x_every: Option<usize>,
    pub up: [u8; 4],
    pub down: [u8; 4],
    /// diverge 글자 배율
    pub dk: f32,
    pub unit: &'a str,
    pub dec: Option<usize>,
    /// 빡빡한 캔버스(최소 글자 크기): 이름을 말줄임한다(막대 2줄, 선·diverge 1줄)
    pub tight: bool,
    /// diverge 이름 칸 폭
    pub name_cap: f32,
}

impl EntryCtx<'_> {
    fn value_text(&self, v: f64) -> String {
        value_text(self.kind, v, self.unit, self.dec)
    }
}

fn value_text(kind: Kind, v: f64, unit: &str, dec: Option<usize>) -> String {
    match kind {
        Kind::Diverge => signed_value(v, unit, dec),
        _ => match dec {
            Some(_) => format!("{}{unit}", format_value(v, dec, true)),
            None => format!("{}{unit}", fmt_num(v)),
        },
    }
}

/// 한 단계의 항목들(lib.rs prepare의 bar·line·share·diverge 항목과 같은 글자·색 규칙)
pub(crate) fn entries(cx: &EntryCtx, data: &[Datum], highlight: Option<&str>) -> Vec<Entry> {
    let c = &cx.theme.color;
    let s = cx.s;
    let n = data.len().max(1);
    let slot = (cx.width * 0.84) / n as f32;
    let every = match (cx.x_every, cx.kind) {
        (Some(k), _) => k.max(1),
        (None, Kind::Line) => n.div_ceil(12).max(1),
        _ => 1,
    };
    data.iter()
        .enumerate()
        .map(|(i, d)| {
            let hl = highlight == Some(d.label.as_str());
            if cx.kind == Kind::Diverge {
                let fill = if d.value > 0.0 {
                    cx.up
                } else if d.value < 0.0 {
                    cx.down
                } else {
                    c.muted
                };
                let (nc, nw) = if hl {
                    (c.highlight, Weight::Bold)
                } else {
                    (c.ink, Weight::Medium)
                };
                let vt = layout(
                    cx.te,
                    &cx.value_text(d.value),
                    LABEL_PX * s * cx.dk,
                    Weight::Bold,
                    fill,
                    1.0e6,
                );
                return Entry {
                    label: d.label.clone(),
                    value: d.value,
                    hl,
                    empty: false,
                    fill,
                    name: if cx.tight {
                        fit(
                            cx.te,
                            &d.label,
                            LABEL_PX * s * cx.dk,
                            nw,
                            nc,
                            cx.name_cap,
                            1,
                        )
                    } else {
                        layout(cx.te, &d.label, LABEL_PX * s * cx.dk, nw, nc, cx.name_cap)
                    },
                    show_name: true,
                    label_flag: false,
                    value_w: vt.width,
                };
            }
            let fill = if hl { c.highlight } else { c.ink };
            let name_color = if hl { c.highlight } else { c.muted };
            let label_flag = match cx.labels {
                Labels::Last => hl,
                Labels::All => true,
                Labels::Pick(v) => hl || v.contains(&i),
            };
            Entry {
                label: d.label.clone(),
                value: d.value,
                hl,
                empty: d.empty,
                fill,
                name: match (cx.tight, cx.kind) {
                    (true, Kind::Bar) => crate::ready::fit_two(
                        cx.te,
                        &d.label,
                        LABEL_PX * s,
                        Weight::Medium,
                        name_color,
                        slot * 0.95 * every as f32,
                    ),
                    (true, Kind::Share) => fit(
                        cx.te,
                        &d.label,
                        LABEL_PX * s,
                        Weight::Medium,
                        name_color,
                        cx.width * 0.84 * 0.5,
                        1,
                    ),
                    (true, _) => fit(
                        cx.te,
                        &d.label,
                        LABEL_PX * s,
                        Weight::Medium,
                        name_color,
                        slot * 0.95 * every as f32,
                        1,
                    ),
                    _ => layout(
                        cx.te,
                        &d.label,
                        LABEL_PX * s,
                        Weight::Medium,
                        name_color,
                        slot * 0.95 * every as f32,
                    ),
                },
                show_name: i % every == 0,
                label_flag,
                value_w: 0.0,
            }
        })
        .collect()
}

impl Morph {
    pub(crate) fn new(states: Vec<State>, cx: &EntryCtx) -> Morph {
        let value_px = if cx.kind == Kind::Diverge {
            LABEL_PX * cx.s * cx.dk
        } else {
            VALUE_PX * cx.s
        };
        Morph {
            states,
            unit: cx.unit.to_string(),
            dec: cx.dec,
            value_px,
            sign_colors: (cx.up, cx.down, cx.theme.color.muted),
        }
    }

    /// 모든 단계 이름 글자 중 가장 큰 높이(빡빡한 캔버스의 축 자리 계산)
    pub(crate) fn max_name_h(&self) -> f32 {
        self.states
            .iter()
            .flat_map(|s| s.entries.iter().map(|e| e.name.height))
            .fold(0.0, f32::max)
    }

    /// 값 글자 높이(전환 중에 그때그때 만드는 글자와 같은 크기)
    pub(crate) fn value_h(&self, te: &Fonts) -> f32 {
        layout(te, "0", self.value_px, Weight::Bold, [0, 0, 0, 255], 1.0e6).height
    }

    pub(crate) fn state(
        at: f32,
        entries: Vec<Entry>,
        title: Option<Layout>,
        subtitle: Option<Layout>,
    ) -> State {
        State {
            at,
            entries,
            title,
            subtitle,
        }
    }

    /// 시각 t의 전환: (앞 단계, 뒤 단계, 진행도 0–1(ease 전)). 첫 단계 전이면 None.
    pub(crate) fn phase(&self, t: f32) -> Option<(usize, usize, f32)> {
        let k = self.states.iter().rposition(|s| s.at <= t)?;
        if k == 0 {
            return None;
        }
        Some((
            k - 1,
            k,
            prog(t, self.states[k].at, self.states[k].at + MORPH),
        ))
    }

    /// 지금 그릴 제목·부제와 불투명도. 바뀌는 글자는 앞 절반에 사라지고 뒤 절반에 나타난다.
    pub(crate) fn heads(&self, t: f32) -> (Option<&Layout>, Option<&Layout>, f32, f32) {
        let Some((a, b, u)) = self.phase(t) else {
            let s = &self.states[0];
            return (s.title.as_ref(), s.subtitle.as_ref(), 1.0, 1.0);
        };
        let (sa, sb) = (&self.states[a], &self.states[b]);
        let (t1, a1) = pick_head(&sa.title, &sb.title, u);
        let (t2, a2) = pick_head(&sa.subtitle, &sb.subtitle, u);
        (t1, t2, a1, a2)
    }
}

/// 같은 글자면 뒤 단계 것을 그대로, 다르면 앞 절반에 앞 글자가 사라지고 뒤 절반에 뒤 글자가 나타난다.
fn pick_head<'s>(
    x: &'s Option<Layout>,
    y: &'s Option<Layout>,
    u: f32,
) -> (Option<&'s Layout>, f32) {
    let same = match (x, y) {
        (Some(p), Some(q)) => p.text() == q.text(),
        (None, None) => true,
        _ => false,
    };
    if same {
        (y.as_ref(), 1.0)
    } else if u < 0.5 {
        (x.as_ref(), 1.0 - 2.0 * u)
    } else {
        (y.as_ref(), 2.0 * u - 1.0)
    }
}

/// 앞·뒤 단계 짝: (앞 번호·항목, 뒤 번호·항목). 앞 순서, 그다음 새 항목.
type Pair<'a> = (Option<(usize, &'a Entry)>, Option<(usize, &'a Entry)>);

fn pairs<'a>(a: &'a State, b: &'a State) -> Vec<Pair<'a>> {
    let mut out: Vec<Pair> = a
        .entries
        .iter()
        .enumerate()
        .map(|(i, e)| {
            (
                Some((i, e)),
                b.entries
                    .iter()
                    .enumerate()
                    .find(|(_, x)| x.label == e.label),
            )
        })
        .collect();
    for (j, e) in b.entries.iter().enumerate() {
        if !a.entries.iter().any(|x| x.label == e.label) {
            out.push((None, Some((j, e))));
        }
    }
    out
}

/// a·(1−u) + b·u (u=1이면 정확히 b)
fn lerp(a: f32, b: f32, u: f32) -> f32 {
    a * (1.0 - u) + b * u
}

fn lerp64(a: f64, b: f64, u: f32) -> f64 {
    a * (1.0 - u as f64) + b * u as f64
}

/// 그림 알파: 둘 다 있으면 1, 빠지면 1−u, 새로 오면 u. 글자 알파: 빠지면 앞 절반에, 새로 오면 뒤 절반에.
fn alphas(p: &Pair, u: f32) -> (f32, f32) {
    match (p.0.is_some(), p.1.is_some()) {
        (true, true) => (1.0, 1.0),
        (true, false) => (1.0 - u, (1.0 - 2.0 * u).max(0.0)),
        _ => (u, (2.0 * u - 1.0).max(0.0)),
    }
}

/// 이름 글자: 앞 절반은 앞 단계, 뒤 절반은 뒤 단계 글자(같은 글자면 차이가 보이지 않는다). 불투명도는 보임 여부를 섞는다.
fn name_of<'a>(p: &Pair<'a>, u: f32) -> (&'a Layout, f32) {
    let show =
        |e: Option<(usize, &Entry)>| e.map_or(0.0, |(_, e)| if e.show_name { 1.0 } else { 0.0 });
    let (_, ta) = alphas(p, u);
    let both = p.0.is_some() && p.1.is_some();
    let vis = if both {
        lerp(show(p.0), show(p.1), u)
    } else {
        ta * show(p.0.or(p.1))
    };
    let l = match (p.0, p.1) {
        (Some((_, a)), Some((_, b))) => {
            if u < 0.5 {
                &a.name
            } else {
                &b.name
            }
        }
        (Some((_, a)), None) => &a.name,
        (_, Some((_, b))) => &b.name,
        _ => unreachable!(),
    };
    (l, vis)
}

fn mix_c(a: [u8; 4], b: [u8; 4], u: f32) -> [u8; 4] {
    if u <= 0.0 {
        a
    } else if u >= 1.0 {
        b
    } else {
        mix(a, b, u)
    }
}

fn fill_of(p: &Pair, u: f32) -> [u8; 4] {
    match (p.0, p.1) {
        (Some((_, a)), Some((_, b))) => mix_c(a.fill, b.fill, u),
        (Some((_, a)), None) => a.fill,
        (_, Some((_, b))) => b.fill,
        _ => unreachable!(),
    }
}

fn max_of(s: &State) -> f64 {
    let m = s.entries.iter().map(|e| e.value).fold(0.0, f64::max);
    if m > 0.0 { m } else { 1.0 }
}

/// 항목 i(전체 n)의 가운데 x 비율
fn fx(i: usize, n: usize) -> f32 {
    (i as f32 + 0.5) / n as f32
}

/// (앞 x 비율, 뒤 x 비율). 한쪽에 없으면 다른 쪽과 같은 자리.
fn fxs(p: &Pair, na: usize, nb: usize) -> (f32, f32) {
    let a = p.0.map(|(i, _)| fx(i, na));
    let b = p.1.map(|(i, _)| fx(i, nb));
    (a.or(b).unwrap_or(0.5), b.or(a).unwrap_or(0.5))
}

fn fmt(m: &Morph, kind: Kind, v: f64) -> String {
    value_text(kind, v, &m.unit, m.dec)
}

/// 변형 중이면 그 차트를 그리고 true. 첫 단계 전이면 false(평소대로 그린다).
pub(crate) fn draw(
    pm: &mut Pixmap,
    r: &Ready,
    ctx: &DrawCtx,
    g: &Geo,
    log: &mut Vec<TextBox>,
) -> bool {
    let Some(m) = &r.morph else { return false };
    let Some((a, b, u)) = m.phase(ctx.t) else {
        return false;
    };
    let (sa, sb) = (&m.states[a], &m.states[b]);
    match r.kind {
        Kind::Bar => bar(pm, r, m, ctx, g, sa, sb, u, log),
        Kind::Line => line(pm, r, m, ctx, g, sa, sb, ease(u), log),
        Kind::Diverge => diverge(pm, r, m, ctx, g, sa, sb, u, log),
        Kind::Share => share(pm, r, m, ctx, g, sa, sb, u, log),
        _ => return false,
    }
    true
}

/// 전환 단계. label 순서(또는 목록)가 바뀌면 앞 절반에 값만 바꾸고(새 항목은 끝 칸에 나타나고 빠지는 항목은 사라진다)
/// 뒤 절반에 새 순서로 자리를 옮긴다(Heer & Robertson의 단계 전환). 순서가 같으면 전체 시간 동안 값만 바뀐다.
struct Stage {
    /// 값·색·나타남 진행도(ease 뒤)
    uv: f32,
    /// 자리 옮김 진행도(ease 뒤)
    up: f32,
    na: usize,
    /// 값 단계가 끝났을 때 칸 수(앞 단계 + 새 항목)
    nmid: usize,
    nb: usize,
}

fn stage(sa: &State, sb: &State, u: f32) -> Stage {
    let (na, nb) = (sa.entries.len(), sb.entries.len());
    let same = na == nb
        && sa
            .entries
            .iter()
            .zip(&sb.entries)
            .all(|(a, b)| a.label == b.label);
    if same {
        return Stage {
            uv: ease(u),
            up: 1.0,
            na,
            nmid: na,
            nb,
        };
    }
    let added = sb
        .entries
        .iter()
        .filter(|e| !sa.entries.iter().any(|x| x.label == e.label))
        .count();
    Stage {
        uv: ease((2.0 * u).min(1.0)),
        up: ease((2.0 * u - 1.0).max(0.0)),
        na,
        nmid: na + added,
        nb,
    }
}

impl Stage {
    /// 지금 칸 수
    fn n(&self) -> f32 {
        if self.up > 0.0 {
            lerp(self.nmid as f32, self.nb as f32, self.up)
        } else {
            lerp(self.na as f32, self.nmid as f32, self.uv)
        }
    }
    /// 짝마다 지금 자리(칸 번호, 0부터). 새 항목은 값 단계에서 끝 칸, 빠지는 항목은 제자리.
    fn slots(&self, ps: &[Pair]) -> Vec<f32> {
        let mut k = 0;
        ps.iter()
            .map(|p| {
                let pa = match p.0 {
                    Some((i, _)) => i as f32,
                    None => {
                        k += 1;
                        (self.na + k - 1) as f32
                    }
                };
                let pb = p.1.map_or(pa, |(i, _)| i as f32);
                lerp(pa, pb, self.up)
            })
            .collect()
    }
}

/// 미뤄 그리는 가운데 정렬 글자
enum Txt<'a> {
    Fixed(&'a Layout),
    Owned(Layout),
}

impl Txt<'_> {
    fn get(&self) -> &Layout {
        match self {
            Txt::Fixed(l) => l,
            Txt::Owned(l) => l,
        }
    }
}

/// 빡빡한 캔버스: 보이는 글자 중 겹치는 것을 뺀다. 이름(아래 줄)을 먼저, 값 글자는 앞 항목부터 놓는다.
fn thin<'a>(texts: Vec<(Txt<'a>, f32, f32, f32)>, g: &Geo) -> Vec<(Txt<'a>, f32, f32, f32)> {
    let rects: Vec<_> = texts
        .iter()
        .map(|(l, x, y, a)| {
            let l = l.get();
            if *a > 0.0 {
                (x - l.width / 2.0, *y, l.width, l.height)
            } else {
                (0.0, 0.0, 0.0, 0.0)
            }
        })
        .collect();
    let mut order: Vec<usize> = (0..texts.len()).filter(|&k| texts[k].3 > 0.0).collect();
    order.sort_by(|&a, &b| {
        texts[b]
            .3
            .total_cmp(&texts[a].3)
            .then((rects[b].1 > g.base).cmp(&(rects[a].1 > g.base)))
            .then(a.cmp(&b))
    });
    let keep = declutter(&rects, &order, 4.0 * g.s);
    texts
        .into_iter()
        .zip(keep)
        .filter(|(_, k)| *k)
        .map(|(t, _)| t)
        .collect()
}

fn flush(pm: &mut Pixmap, r: &Ready, texts: Vec<(Txt, f32, f32, f32)>, log: &mut Vec<TextBox>) {
    for (l, x, y, a) in texts {
        if a > 0.0 {
            log.push(r.te.draw(pm, l.get(), x, y, Align::Center, a, 0.0));
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn bar(
    pm: &mut Pixmap,
    r: &Ready,
    m: &Morph,
    ctx: &DrawCtx,
    g: &Geo,
    sa: &State,
    sb: &State,
    u: f32,
    log: &mut Vec<TextBox>,
) {
    let st = stage(sa, sb, u);
    let uv = st.uv;
    let n = st.n();
    let w = g.x1 - g.x0;
    let bar_w = (w / n * 0.6).min(220.0 * g.s);
    let ylo = r.y_min.unwrap_or(0.0);
    let yhi = lerp64(max_of(sa), max_of(sb), uv);
    let h = |v: f64| g.max_h * ((v - ylo) / (yhi - ylo)).max(0.0) as f32;
    let mut texts = Vec::new();
    let ps = pairs(sa, sb);
    for (p, pos) in ps.iter().zip(st.slots(&ps)) {
        let cx = g.x0 + (pos + 0.5) / n * w;
        let va = p.0.map_or(ylo, |(_, e)| e.value);
        let vb = p.1.map_or(ylo, |(_, e)| e.value);
        let hgt = h(lerp64(va, vb, uv));
        let (ga, ta) = alphas(p, uv);
        let color = fill_of(p, uv);
        fill_rect(pm, cx - bar_w / 2.0, g.base - hgt, bar_w, hgt, color, ga);
        let shown = match (p.0, p.1) {
            (Some(_), Some(_)) => lerp64(va, vb, uv),
            (Some((_, e)), None) | (None, Some((_, e))) => e.value,
            _ => unreachable!(),
        };
        let vt = layout(
            &r.te,
            &fmt(m, Kind::Bar, shown),
            m.value_px,
            Weight::Bold,
            color,
            1.0e6,
        );
        let vy = g.base - hgt - 16.0 * g.s - vt.height;
        texts.push((Txt::Owned(vt), cx, vy, ta));
        let (nl, na_) = name_of(p, uv);
        texts.push((
            Txt::Fixed(nl),
            edge_fit(g, cx, nl.width),
            g.base + 18.0 * g.s,
            na_,
        ));
    }
    axis(pm, r, ctx, g);
    let texts = if g.tight { thin(texts, g) } else { texts };
    flush(pm, r, texts, log);
}

/// 단계 s의 선 높이(값)를 x 비율 f에서 직선 보간(양 끝 밖은 끝 값)
fn line_at(s: &State, f: f32) -> f64 {
    let n = s.entries.len();
    if n == 0 {
        return 0.0;
    }
    let pos = f * n as f32 - 0.5;
    if pos <= 0.0 {
        return s.entries[0].value;
    }
    if pos >= (n - 1) as f32 {
        return s.entries[n - 1].value;
    }
    let i = pos.floor() as usize;
    let k = (pos - i as f32) as f64;
    s.entries[i].value * (1.0 - k) + s.entries[i + 1].value * k
}

#[allow(clippy::too_many_arguments)]
fn line(
    pm: &mut Pixmap,
    r: &Ready,
    m: &Morph,
    ctx: &DrawCtx,
    g: &Geo,
    sa: &State,
    sb: &State,
    u: f32,
    log: &mut Vec<TextBox>,
) {
    let c = &ctx.theme.color;
    let (na, nb) = (sa.entries.len(), sb.entries.len());
    let w = g.x1 - g.x0;
    let ylo = r.y_min.unwrap_or(0.0);
    let yhi = lerp64(max_of(sa), max_of(sb), u);
    let h = |v: f64| g.max_h * ((v - ylo) / (yhi - ylo)).max(0.0) as f32;
    axis(pm, r, ctx, g);
    struct P<'a> {
        x: f32,
        y: f32,
        f: f32,
        pair: Pair<'a>,
        v: f64,
    }
    let mut pts: Vec<P> = pairs(sa, sb)
        .into_iter()
        .map(|p| {
            let (fa, fb) = fxs(&p, na, nb);
            let f = lerp(fa, fb, u);
            let va = p.0.map_or_else(|| line_at(sa, fb), |(_, e)| e.value);
            let vb = p.1.map_or_else(|| line_at(sb, fa), |(_, e)| e.value);
            let v = lerp64(va, vb, u);
            P {
                x: g.x0 + f * w,
                y: g.base - h(v),
                f,
                pair: p,
                v,
            }
        })
        .collect();
    pts.sort_by(|a, b| a.f.total_cmp(&b.f));
    let on_line: Vec<&P> = pts
        .iter()
        .filter(|p| p.pair.1.is_some() || u < 1.0)
        .collect();
    for k in 1..on_line.len() {
        stroke_line(
            pm,
            (on_line[k - 1].x, on_line[k - 1].y),
            (on_line[k].x, on_line[k].y),
            8.0 * g.s,
            r.line_color,
        );
    }
    let mut texts = Vec::new();
    for p in &pts {
        let rad = |e: Option<(usize, &Entry)>, n: usize| {
            e.map_or(0.0, |(_, e)| {
                let slot = w / n as f32;
                if e.hl {
                    (20.0 * g.s).min(slot * 0.6)
                } else {
                    (12.0 * g.s).min(slot * 0.3)
                }
            })
        };
        let rr = lerp(rad(p.pair.0, na), rad(p.pair.1, nb), u);
        let col = |e: Option<(usize, &Entry)>| {
            e.map(|(_, e)| if e.hl { c.highlight } else { r.line_color })
        };
        let color = match (col(p.pair.0), col(p.pair.1)) {
            (Some(a), Some(b)) => mix_c(a, b, u),
            (Some(a), None) | (None, Some(a)) => a,
            _ => unreachable!(),
        };
        fill_circle(pm, p.x, p.y, rr, color);
        let flag = |e: Option<(usize, &Entry)>| {
            e.map_or(0.0, |(_, e)| if e.label_flag { 1.0 } else { 0.0 })
        };
        let (_, ta) = alphas(&p.pair, u);
        let la = if p.pair.0.is_some() && p.pair.1.is_some() {
            lerp(flag(p.pair.0), flag(p.pair.1), u)
        } else {
            ta * flag(p.pair.0.or(p.pair.1))
        };
        if la > 0.0 {
            let tc = match (p.pair.0, p.pair.1) {
                (Some((_, a)), Some((_, b))) => mix_c(a.fill, b.fill, u),
                (Some((_, e)), None) | (None, Some((_, e))) => e.fill,
                _ => unreachable!(),
            };
            let vt = layout(
                &r.te,
                &fmt(m, Kind::Line, p.v),
                m.value_px,
                Weight::Bold,
                tc,
                1.0e6,
            );
            let vy = p.y - 32.0 * g.s - vt.height;
            texts.push((Txt::Owned(vt), p.x, vy, la));
        }
        let (nl, a) = name_of(&p.pair, u);
        texts.push((
            Txt::Fixed(nl),
            edge_fit(g, p.x, nl.width),
            g.base + 18.0 * g.s,
            a,
        ));
    }
    let texts = if g.tight { thin(texts, g) } else { texts };
    flush(pm, r, texts, log);
}

/// 단계의 diverge 치수: (이름 폭, 음수 값 글자 여백, 양수 값 글자 여백, 최솟값(≤0), 최댓값(≥0))
fn div_dims(s: &State, gap: f32) -> (f32, f32, f32, f64, f64) {
    let name_w = s.entries.iter().map(|e| e.name.width).fold(0.0, f32::max);
    let pad = |neg: bool| {
        let w = s
            .entries
            .iter()
            .filter(|e| (e.value < 0.0) == neg)
            .map(|e| e.value_w)
            .fold(-1.0, f32::max);
        if w < 0.0 { 0.0 } else { w + gap }
    };
    let lo = s.entries.iter().map(|e| e.value).fold(0.0, f64::min);
    let hi = s.entries.iter().map(|e| e.value).fold(0.0, f64::max);
    (name_w, pad(true), pad(false), lo, hi)
}

#[allow(clippy::too_many_arguments)]
fn diverge(
    pm: &mut Pixmap,
    r: &Ready,
    m: &Morph,
    ctx: &DrawCtx,
    g: &Geo,
    sa: &State,
    sb: &State,
    u: f32,
    log: &mut Vec<TextBox>,
) {
    let s = g.s;
    let st = stage(sa, sb, u);
    let u = st.uv;
    let n = st.n().max(1.0);
    let (top, bottom) = diverge_band(g, ctx.size);
    let text_h = sa
        .entries
        .iter()
        .chain(&sb.entries)
        .map(|e| e.name.height)
        .fold(0.0, f32::max)
        .max(layout(&r.te, "0", m.value_px, Weight::Bold, [0, 0, 0, 255], 1.0e6).height);
    let row_h = crate::draw::share::diverge_row_h(g, r, n, bottom - top, text_h);
    let y0 = top + (bottom - top - row_h * n) / 2.0;
    let bar_t = row_h * 0.6;
    let gap = 16.0 * s;
    let (wa, nla, pra, loa, hia) = div_dims(sa, gap);
    let (wb, nlb, prb, lob, hib) = div_dims(sb, gap);
    let name_right = g.x0 + lerp(wa, wb, u);
    let plot_left = name_right + 24.0 * s;
    let value_col = sa
        .entries
        .iter()
        .chain(&sb.entries)
        .map(|e| e.value_w)
        .fold(0.0, f32::max);
    let (bl, br) = if g.tight {
        (plot_left, g.x1 - value_col - gap)
    } else {
        (plot_left + lerp(nla, nlb, u), g.x1 - lerp(pra, prb, u))
    };
    let (lo, hi) = (lerp64(loa, lob, u), lerp64(hia, hib, u));
    let range = if hi - lo > 0.0 { hi - lo } else { 1.0 };
    let span = (br - bl).max(0.0);
    let zx = bl + span * (-lo / range) as f32;
    fill_rect(
        pm,
        zx - 1.5 * s,
        y0,
        3.0 * s,
        row_h * n,
        ctx.theme.color.muted,
        0.8,
    );
    let ps = pairs(sa, sb);
    for (p, pos) in ps.iter().zip(st.slots(&ps)) {
        let ry = y0 + row_h * pos;
        let va = p.0.map_or(0.0, |(_, e)| e.value);
        let vb = p.1.map_or(0.0, |(_, e)| e.value);
        let v = lerp64(va, vb, u);
        let (ga, ta) = alphas(p, u);
        let (up_c, down_c, zero_c) = m.sign_colors;
        let color = if v > 0.0 {
            up_c
        } else if v < 0.0 {
            down_c
        } else {
            zero_c
        };
        let len = span * (v.abs() / range) as f32;
        let by = ry + (row_h - bar_t) / 2.0;
        if v > 0.0 {
            fill_rect(pm, zx, by, len, bar_t, color, ga);
        } else if v < 0.0 {
            fill_rect(pm, zx - len, by, len, bar_t, color, ga);
        }
        let (nl, na_) = name_of(p, u);
        if na_ > 0.0 {
            let nx = name_right.max(g.x0 + nl.width);
            log.push(r.te.draw(
                pm,
                nl,
                nx,
                ry + (row_h - nl.height) / 2.0,
                Align::Right,
                na_,
                0.0,
            ));
        }
        let shown = if p.0.is_some() && p.1.is_some() {
            v
        } else {
            p.0.or(p.1).map_or(0.0, |(_, e)| e.value)
        };
        if ta > 0.0 {
            let vt = layout(
                &r.te,
                &fmt(m, Kind::Diverge, shown),
                m.value_px,
                Weight::Bold,
                color,
                1.0e6,
            );
            let vy = ry + (row_h - vt.height) / 2.0;
            let (vx, align) = if g.tight {
                (g.x1, Align::Right)
            } else if v < 0.0 {
                ((zx - len - gap).max(plot_left + vt.width), Align::Right)
            } else {
                ((zx + len + gap).min(g.x1 - vt.width), Align::Left)
            };
            log.push(r.te.draw(pm, &vt, vx, vy, align, ta, 0.0));
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn share(
    pm: &mut Pixmap,
    r: &Ready,
    m: &Morph,
    ctx: &DrawCtx,
    g: &Geo,
    sa: &State,
    sb: &State,
    u: f32,
    log: &mut Vec<TextBox>,
) {
    let _ = m;
    let c = &ctx.theme.color;
    let total = |s: &State| {
        let t: f64 = s.entries.iter().map(|e| e.value).sum();
        if t > 0.0 { t } else { 1.0 }
    };
    let (ta_, tb_) = (total(sa), total(sb));
    let (mut top, mut band_h, gap) = (g.oy + g.h * 0.38, 150.0 * g.s, 4.0 * g.s);
    let name_h = sa
        .entries
        .iter()
        .chain(&sb.entries)
        .map(|e| e.name.height)
        .fold(0.0, f32::max);
    let mut name_top = 0.0;
    let mut max_rows = 1;
    if g.tight {
        let pct_h = layout(&r.te, "0%", VALUE_PX * r.ts, Weight::Bold, c.ink, 1.0e6).height;
        let top_lim = if g.top > 0.0 {
            g.top
        } else {
            g.oy + g.h * 0.08
        };
        let bottom = text_bottom(g, ctx.size);
        let rows = 3usize.min(sa.entries.len().max(sb.entries.len()));
        band_h = (bottom - top_lim - pct_h - 26.0 * g.s - rows as f32 * (name_h + 4.0 * g.s))
            .clamp(24.0 * g.s, 150.0 * g.s);
        top = top_lim + pct_h + 12.0 * g.s;
        name_top = top + band_h + 14.0 * g.s;
        max_rows = (((bottom - name_top) / (name_h + 4.0 * g.s))
            .floor()
            .max(0.0) as usize)
            .max(1);
    }
    let mut held: Vec<(Txt, f32, f32, f32, bool)> = Vec::new();
    let width = g.x1 - g.x0;
    let color_at = |e: &Entry, i: usize| {
        if e.hl {
            c.highlight
        } else if e.empty {
            c.muted
        } else if i % 2 == 0 {
            c.ink
        } else {
            c.muted
        }
    };
    let st = stage(sa, sb, u);
    let (u, up) = (st.uv, st.up);
    let pl = pairs(sa, sb);
    let mut ps: Vec<(f32, Pair)> = st.slots(&pl).into_iter().zip(pl).collect();
    ps.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut x = g.x0;
    for (_, p) in &ps {
        let fa = p.0.map_or(0.0, |(_, e)| e.value / ta_);
        let fb = p.1.map_or(0.0, |(_, e)| e.value / tb_);
        let frac = lerp64(fa, fb, u);
        let seg = width * frac as f32;
        let (ga, ta) = alphas(p, u);
        let ca = p.0.map(|(i, e)| color_at(e, i));
        let cb = p.1.map(|(i, e)| color_at(e, i));
        let cu = if st.nmid == st.na && st.na == st.nb && up >= 1.0 {
            u
        } else {
            up
        };
        let color = match (ca, cb) {
            (Some(a), Some(b)) => mix_c(a, b, cu),
            (Some(a), None) | (None, Some(a)) => a,
            _ => unreachable!(),
        };
        let empty = p.1.or(p.0).is_some_and(|(_, e)| e.empty);
        if ga > 0.0 && seg > 0.0 {
            if empty {
                stroke_rect(
                    pm,
                    (x, top, (seg - gap).max(0.5), band_h),
                    (3.0 * g.s).max(1.0),
                    color,
                    ga,
                );
            } else {
                fill_rect(pm, x, top, (seg - gap).max(0.5), band_h, color, ga);
            }
        }
        if ta > 0.0 {
            let shown = if p.0.is_some() && p.1.is_some() {
                frac
            } else if p.0.is_some() {
                fa
            } else {
                fb
            };
            let pct = format!("{}%", fmt_num((shown * 1000.0).round() / 10.0));
            let pl = layout(
                &r.te,
                &pct,
                VALUE_PX * if g.tight { r.ts } else { g.s },
                Weight::Bold,
                color,
                1.0e6,
            );
            if g.tight {
                let px = edge_fit(g, x + seg / 2.0, pl.width);
                let py = top - 12.0 * g.s - pl.height;
                held.push((Txt::Owned(pl), px, py, ta, false));
            } else {
                log.push(r.te.draw(
                    pm,
                    &pl,
                    g.fit(x + seg / 2.0, pl.width),
                    top - 16.0 * g.s - pl.height,
                    Align::Center,
                    ta,
                    0.0,
                ));
            }
        }
        let row =
            |e: Option<(usize, &Entry)>| e.map(|(i, _)| if i % 2 == 0 { 0.0 } else { 56.0 * g.s });
        let (ra, rb) = (row(p.0), row(p.1));
        let ry = lerp(ra.or(rb).unwrap_or(0.0), rb.or(ra).unwrap_or(0.0), up);
        let (nl, na_) = name_of(p, u);
        if na_ > 0.0 {
            if g.tight {
                held.push((
                    Txt::Fixed(nl),
                    edge_fit(g, x + seg / 2.0, nl.width),
                    name_top,
                    na_,
                    true,
                ));
            } else {
                log.push(r.te.draw(
                    pm,
                    nl,
                    g.fit(x + seg / 2.0, nl.width),
                    top + band_h + 20.0 * g.s + ry,
                    Align::Center,
                    na_,
                    0.0,
                ));
            }
        }
        x += seg;
    }
    if g.tight {
        let mut order: Vec<usize> = (0..held.len()).collect();
        order.sort_by(|&a, &b| held[b].3.total_cmp(&held[a].3).then(a.cmp(&b)));
        let pct_rects: Vec<_> = held
            .iter()
            .map(|(l, x, y, _, name)| {
                if *name {
                    (0.0, 0.0, 0.0, 0.0)
                } else {
                    (x - l.get().width / 2.0, *y, l.get().width, l.get().height)
                }
            })
            .collect();
        let pct_order: Vec<usize> = order.iter().copied().filter(|&k| !held[k].4).collect();
        let keep = declutter(&pct_rects, &pct_order, 6.0 * g.s);
        let items: Vec<(f32, f32)> = held
            .iter()
            .map(|(l, x, _, _, _)| (*x, l.get().width))
            .collect();
        let name_order: Vec<usize> = order.iter().copied().filter(|&k| held[k].4).collect();
        let rows = stack_rows(&items, &name_order, max_rows, 12.0 * g.s);
        for (k, (l, x, y, a, name)) in held.iter().enumerate() {
            if *name {
                if let Some(row) = rows[k] {
                    log.push(r.te.draw(
                        pm,
                        l.get(),
                        *x,
                        *y + row as f32 * (name_h + 4.0 * g.s),
                        Align::Center,
                        *a,
                        0.0,
                    ));
                }
            } else if keep[k] {
                log.push(r.te.draw(pm, l.get(), *x, *y, Align::Center, *a, 0.0));
            }
        }
    }
}
