mod bars;
mod parts;
mod steps;

use bars::{bar, line};
use parts::{diverge, share};
pub(crate) use steps::{StepSpec, check, parse};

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

/// Transition time (seconds)
pub(crate) const MORPH: f32 = 0.6;

/// An item of one step
pub(crate) struct Entry {
    label: String,
    value: f64,
    hl: bool,
    empty: bool,
    /// Color of the bar, point and value text
    fill: [u8; 4],
    name: Layout,
    /// Whether this cell shows its name (x_every)
    show_name: bool,
    /// line: whether this point gets value text (labels)
    label_flag: bool,
    /// Width of the final value text (used for the left and right margins of diverge)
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
    /// diverge bar colors (up, down, 0): during a transition, picked by the sign of the current value (a mixed color looks muddy).
    sign_colors: ([u8; 4], [u8; 4], [u8; 4]),
}

/// Values used to make items (filled in by prepare). Same as the items rules in lib.rs.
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
    /// diverge text factor
    pub dk: f32,
    pub unit: &'a str,
    pub dec: Option<usize>,
    /// Tight canvas (minimum font size): names are cut with an ellipsis (2 lines for bars, 1 for line and diverge)
    pub tight: bool,
    /// Width of the diverge name column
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

/// Items of one step (same text and color rules as the bar, line, share and diverge items of prepare in lib.rs)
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

    /// Largest height of the names in all steps (used to compute the axis position on a tight canvas)
    pub(crate) fn max_name_h(&self) -> f32 {
        self.states
            .iter()
            .flat_map(|s| s.entries.iter().map(|e| e.name.height))
            .fold(0.0, f32::max)
    }

    /// Height of the value text (same size as the text made on the fly during a transition)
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

    /// Transition at time t: (previous step, next step, progress 0–1 (before the ease)). None before the first step.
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

    /// Title and subtitle to draw now, with their opacity. Text that changes disappears in the first half and appears in the second half.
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

/// For the same text, uses that of the next step as it is; for different text, the previous one disappears in the first half and the next one appears in the second half.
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

/// Pair of previous and next steps: (previous number and item, next number and item). In the previous order, then the new items.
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

/// a·(1−u) + b·u (exactly b when u=1)
fn lerp(a: f32, b: f32, u: f32) -> f32 {
    a * (1.0 - u) + b * u
}

fn lerp64(a: f64, b: f64, u: f32) -> f64 {
    a * (1.0 - u as f64) + b * u as f64
}

/// Graphics alpha: 1 when both exist, 1−u when leaving, u when new. Text alpha: first half when leaving, second half when new.
fn alphas(p: &Pair, u: f32) -> (f32, f32) {
    match (p.0.is_some(), p.1.is_some()) {
        (true, true) => (1.0, 1.0),
        (true, false) => (1.0 - u, (1.0 - 2.0 * u).max(0.0)),
        _ => (u, (2.0 * u - 1.0).max(0.0)),
    }
}

/// Names: the previous step's text in the first half and the next step's in the second (no visible difference for the same text). The opacity mixes whether each is shown.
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

/// Center x ratio of item i (of n)
fn fx(i: usize, n: usize) -> f32 {
    (i as f32 + 0.5) / n as f32
}

/// (previous x ratio, next x ratio). When it is missing on one side, the same place as the other.
fn fxs(p: &Pair, na: usize, nb: usize) -> (f32, f32) {
    let a = p.0.map(|(i, _)| fx(i, na));
    let b = p.1.map(|(i, _)| fx(i, nb));
    (a.or(b).unwrap_or(0.5), b.or(a).unwrap_or(0.5))
}

fn fmt(m: &Morph, kind: Kind, v: f64) -> String {
    value_text(kind, v, &m.unit, m.dec)
}

/// While morphing, draws that chart and returns true. false before the first step (drawn as usual).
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

/// Transition phases. When the label order (or list) changes, only the values change in the first half (new items appear in the end cells and leaving items disappear),
/// and items move to the new order in the second half (Heer & Robertson's staged transitions). When the order is the same, only the values change over the whole time.
struct Stage {
    /// Progress of values, colors and appearance (after the ease)
    uv: f32,
    /// Progress of the position change (after the ease)
    up: f32,
    na: usize,
    /// Number of cells at the end of the value phase (previous step + new items)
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
    /// Current number of cells
    fn n(&self) -> f32 {
        if self.up > 0.0 {
            lerp(self.nmid as f32, self.nb as f32, self.up)
        } else {
            lerp(self.na as f32, self.nmid as f32, self.uv)
        }
    }
    /// Current place of each pair (cell number, from 0). In the value phase, new items are in the end cells and leaving items stay in place.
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

/// Centered text drawn later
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

/// Tight canvas: removes overlapping visible text. Places the names (bottom row) first, then the value text from the first item.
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
