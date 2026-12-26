use serde::Deserialize;
use serde_json::Value;
use tiny_skia::Pixmap;
use vengine_core::effects::{ease, prog};
use vengine_core::{DrawCtx, TimeRef};

use crate::geo::{Geo, pr};
use crate::paint::stroke_rect;
use crate::ready::Ready;
use crate::{CELL_GAP, DIMMED, icon};

/// How much later each next cell departs (seconds)
const STAGGER: f32 = 0.02;
/// Default move time (seconds)
const DUR: f32 = 1.2;
/// Maximum number of moves
const MAX_MOVES: usize = 8;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct MoveSpec {
    from: String,
    #[serde(default)]
    n: Option<Value>,
    to: Value,
    at: TimeRef,
    #[serde(default)]
    dur: Option<f64>,
}

/// One group: (label, number of cells, whether it is a group of empty cells)
pub(crate) struct Group {
    pub(crate) label: String,
    pub(crate) count: usize,
    pub(crate) empty: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Dest {
    /// Empty group (group number)
    Group(usize),
    /// Box in screen ratios x, y, w, h
    Box(f32, f32, f32, f32),
    Scatter,
}

/// One move that was read and checked (times are still references)
pub(crate) struct Parsed {
    pub(crate) from: usize,
    pub(crate) from_off: usize,
    pub(crate) n: usize,
    pub(crate) slot_off: usize,
    pub(crate) to: Dest,
    pub(crate) at: TimeRef,
    pub(crate) dur: f32,
}

/// One move with its times resolved
pub(crate) struct MoveReady {
    /// Number of the departing group, and the first cell of the block of cells to move within that group (cells move from the end of the group first)
    pub(crate) from: usize,
    pub(crate) from_off: usize,
    pub(crate) n: usize,
    /// Cell at which filling starts within the target (an empty group or the same box)
    pub(crate) slot_off: usize,
    pub(crate) to: Dest,
    pub(crate) at: f32,
    pub(crate) dur: f32,
}

pub(crate) fn groups_of(body: &Value) -> Vec<Group> {
    body["data"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| Group {
            label: d["label"].as_str().unwrap_or("").to_string(),
            count: d["value"]
                .as_f64()
                .filter(|v| *v > 0.0)
                .map_or(0, |v| v as usize),
            empty: d["empty"].as_bool().unwrap_or(false),
        })
        .collect()
}

/// Reads and checks the `moves` value. When `groups` is empty (data_file), checks about groups are left to prepare.
pub(crate) fn parse(v: &Value, groups: &[Group]) -> Result<Vec<Parsed>, Vec<String>> {
    let Some(arr) = v.as_array() else {
        return Err(vec!["moves must be an array".into()]);
    };
    if arr.is_empty() || arr.len() > MAX_MOVES {
        return Err(vec![format!(
            "moves must have 1 to {MAX_MOVES} entries (now {})",
            arr.len()
        )]);
    }
    let mut errs = Vec::new();
    let mut remaining: Vec<usize> = groups.iter().map(|g| g.count).collect();
    let mut free: Vec<usize> = groups
        .iter()
        .map(|g| if g.empty { g.count } else { 0 })
        .collect();
    let mut taken = vec![0usize; groups.len()];
    let mut out: Vec<Parsed> = Vec::new();
    for (i, m) in arr.iter().enumerate() {
        let spec: MoveSpec = match serde_json::from_value(m.clone()) {
            Ok(s) => s,
            Err(e) => {
                errs.push(format!("moves[{i}]: invalid format: {e}"));
                continue;
            }
        };
        let before = errs.len();
        let n_given = match &spec.n {
            None => None,
            Some(x) => match x.as_u64().filter(|n| *n >= 1) {
                Some(n) => Some(n as usize),
                None => {
                    errs.push(format!("moves[{i}]: n must be an integer of at least 1"));
                    None
                }
            },
        };
        let dur = spec.dur.unwrap_or(DUR as f64);
        if !(0.1..=3600.0).contains(&dur) {
            errs.push(format!("moves[{i}]: dur must be from 0.1 to 3600 seconds"));
        }
        let to_box = |o: &serde_json::Map<String, Value>| -> Result<Dest, String> {
            let g = |k: &str| o.get(k).and_then(Value::as_f64).filter(|x| x.is_finite());
            let (Some(x), Some(y), Some(w), Some(h)) = (g("x"), g("y"), g("w"), g("h")) else {
                return Err(format!(
                    "moves[{i}]: a to box needs all of the numbers x, y, w and h (screen ratios 0–1)"
                ));
            };
            if o.len() != 4 {
                return Err(format!("moves[{i}]: a to box takes only x, y, w and h"));
            }
            if x < 0.0
                || y < 0.0
                || w <= 0.0
                || h <= 0.0
                || x + w > 1.0 + 1e-6
                || y + h > 1.0 + 1e-6
            {
                return Err(format!(
                    "moves[{i}]: the to box must be inside the screen (0 ≤ x, y, x+w ≤ 1, y+h ≤ 1, w and h > 0)"
                ));
            }
            Ok(Dest::Box(x as f32, y as f32, w as f32, h as f32))
        };
        let mut to: Option<Dest> = None;
        let mut to_label: Option<&str> = None;
        match &spec.to {
            Value::String(s) if s == "scatter" => to = Some(Dest::Scatter),
            Value::String(s) => to_label = Some(s),
            Value::Object(o) => match to_box(o) {
                Ok(d) => to = Some(d),
                Err(e) => errs.push(e),
            },
            _ => errs.push(format!(
                "moves[{i}]: to must be one of a group label, a box {{x,y,w,h}} or \"scatter\""
            )),
        }
        if groups.is_empty() {
            continue;
        }
        let Some(from) = groups.iter().position(|g| g.label == spec.from) else {
            errs.push(format!(
                "moves[{i}]: from \"{}\": no group has this label",
                spec.from
            ));
            continue;
        };
        if groups[from].empty {
            errs.push(format!(
                "moves[{i}]: from \"{}\" is an empty group, so it has no cells to move",
                spec.from
            ));
        }
        let n = n_given.unwrap_or(remaining[from]);
        let mut slots = None;
        if let Some(l) = to_label {
            match groups.iter().position(|g| g.label == l) {
                None => errs.push(format!("moves[{i}]: to \"{l}\": no group has this label")),
                Some(t) if !groups[t].empty => errs.push(format!(
                    "moves[{i}]: to \"{l}\" must be a group with empty: true (outline only)"
                )),
                Some(t) => {
                    if n > free[t] {
                        errs.push(format!(
                            "moves[{i}]: {n} cells to move is more than the {} empty cells of the target",
                            free[t]
                        ));
                    }
                    to = Some(Dest::Group(t));
                    slots = Some(t);
                }
            }
        }
        if n == 0 || n > remaining[from] {
            errs.push(format!(
                "moves[{i}]: {n} cells to move does not fit \"{}\", which has {} cells left",
                spec.from, remaining[from]
            ));
        }
        if errs.len() > before {
            continue;
        }
        let Some(to) = to else { continue };
        let from_off = remaining[from] - n;
        remaining[from] -= n;
        let slot_off = match slots {
            Some(t) => {
                let o = taken[t];
                taken[t] += n;
                free[t] -= n;
                o
            }
            None if matches!(to, Dest::Box(..)) => {
                out.iter().filter(|p| p.to == to).map(|p| p.n).sum()
            }
            None => 0,
        };
        out.push(Parsed {
            from,
            from_off,
            n,
            slot_off,
            to,
            at: spec.at,
            dur: dur as f32,
        });
    }
    if errs.is_empty() { Ok(out) } else { Err(errs) }
}

/// Check called by `validate_body`. Does nothing without moves.
pub(crate) fn validate(body: &Value) -> Vec<String> {
    let Some(mv) = body.get("moves") else {
        return Vec::new();
    };
    let ty = body["type"].as_str().unwrap_or("");
    if ty != "waffle" {
        return vec![format!("moves is only for waffle (type here: {ty})")];
    }
    if body.get("mask").is_some()
        || body.get("layout").is_some_and(|l| l != "grid")
        || body.get("transfer").is_some()
    {
        return vec![
            "moves is only for a grid waffle (not together with layout, mask or transfer)".into(),
        ];
    }
    match parse(mv, &groups_of(body)) {
        Ok(_) => Vec::new(),
        Err(e) => e,
    }
}

/// Progress of one cell's movement (0 = not departed yet, 1 = arrived). Each next cell departs a little later, and every move ends within `at + dur`.
fn raw(m: &MoveReady, rank: usize, t: f32) -> f32 {
    let max_delay = ((m.n.saturating_sub(1)) as f32 * STAGGER).min(m.dur * 0.5);
    let delay = (rank as f32 * STAGGER).min(max_delay);
    let travel = (m.dur - max_delay).max(0.05);
    prog(t, m.at + delay, m.at + delay + travel)
}

/// Fixed seed made from the cell order and the move number (no randomness)
fn seed(k: usize, mi: usize) -> u32 {
    let mut h = (k as u32).wrapping_mul(0x9E37_79B1) ^ (mi as u32 + 1).wrapping_mul(0x85EB_CA6B);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^ (h >> 12)
}

/// State of the cell moves in one frame
pub(crate) struct Anim<'a> {
    r: &'a Ready,
    t: f32,
    /// Number of the first cell of each group
    start: Vec<usize>,
    /// Cell number → (move number, order within the block): departing cells, empty cells being filled
    leave: Vec<Option<(usize, usize)>>,
    fill: Vec<Option<(usize, usize)>>,
}

impl<'a> Anim<'a> {
    pub(crate) fn new(r: &'a Ready, t: f32) -> Self {
        let mut start = Vec::with_capacity(r.items.len());
        let mut total = 0usize;
        for it in &r.items {
            start.push(total);
            total += it.value as usize;
        }
        let (mut leave, mut fill) = (Vec::new(), Vec::new());
        if !r.moves.is_empty() {
            leave = vec![None; total];
            fill = vec![None; total];
            for (mi, m) in r.moves.iter().enumerate() {
                for rank in 0..m.n {
                    leave[start[m.from] + m.from_off + rank] = Some((mi, rank));
                    if let Dest::Group(t) = m.to {
                        fill[start[t] + m.slot_off + rank] = Some((mi, rank));
                    }
                }
            }
        }
        Anim {
            r,
            t,
            start,
            leave,
            fill,
        }
    }

    fn u(&self, mi: usize, rank: usize) -> f32 {
        raw(&self.r.moves[mi], rank, self.t)
    }

    /// Whether this cell has already left (it is not drawn in its place)
    pub(crate) fn vacated(&self, k: usize) -> bool {
        self.leave
            .get(k)
            .copied()
            .flatten()
            .is_some_and(|(mi, rk)| self.u(mi, rk) > 0.0)
    }

    /// Whether the outline of an empty cell has been replaced by a cell that moved in
    pub(crate) fn filled(&self, k: usize) -> bool {
        self.fill
            .get(k)
            .copied()
            .flatten()
            .is_some_and(|(mi, rk)| self.u(mi, rk) >= 1.0)
    }

    /// Outline of the target box (drawn under the cells)
    pub(crate) fn draw_boxes(&self, pm: &mut Pixmap, ctx: &DrawCtx, g: &Geo) {
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        for m in &self.r.moves {
            if let Dest::Box(x, y, bw, bh) = m.to {
                let a = pr(self.t, m.at - 0.5, 0.4) * 0.85;
                if a > 0.0 {
                    stroke_rect(
                        pm,
                        (x * w, y * h, bw * w, bh * h),
                        (3.0 * g.s).max(1.5),
                        ctx.theme.color.muted,
                        a,
                    );
                }
            }
        }
    }

    /// Moving cells and arrived cells
    pub(crate) fn draw_cells(
        &self,
        pm: &mut Pixmap,
        ctx: &DrawCtx,
        g: &Geo,
        x0: f32,
        y0: f32,
        cell: f32,
    ) {
        let cols = self.r.cols.max(1);
        let gap = (CELL_GAP * g.s).min(cell * 0.25);
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let center = |k: usize| {
            (
                x0 + (k % cols) as f32 * cell + (cell - gap) / 2.0,
                y0 + (k / cols) as f32 * cell + (cell - gap) / 2.0,
            )
        };
        for (mi, m) in self.r.moves.iter().enumerate() {
            let it = &self.r.items[m.from];
            let a = if self.r.any_highlight && !it.highlight {
                DIMMED
            } else {
                1.0
            };
            for rank in 0..m.n {
                let u = self.u(mi, rank);
                if u <= 0.0 {
                    continue;
                }
                let e = ease(u);
                let k = self.start[m.from] + m.from_off + rank;
                let home = center(k);
                let (pos, alpha, size) = match m.to {
                    Dest::Group(t) => (center(self.start[t] + m.slot_off + rank), a, cell - gap),
                    Dest::Box(bx, by, bw, bh) => {
                        let (px, py, pw, ph) = (bx * w, by * h, bw * w, bh * h);
                        let inset = cell * 0.15;
                        let per = (((pw - 2.0 * inset) / cell).floor() as usize).max(1);
                        let slot = m.slot_off + rank;
                        let (col, row) = (slot % per, slot / per);
                        let left = px + inset + col as f32 * cell;
                        let bottom = py + ph - inset - row as f32 * cell;
                        (
                            (left + (cell - gap) / 2.0, bottom - (cell - gap) / 2.0),
                            a,
                            cell - gap,
                        )
                    }
                    Dest::Scatter => {
                        if u >= 1.0 {
                            continue;
                        }
                        let s = seed(k, mi);
                        let ang = (s & 0xFFFF) as f32 / 65536.0 * std::f32::consts::TAU;
                        let dist = w.min(h) * 0.2 * (0.6 + 0.4 * ((s >> 16) & 0xFF) as f32 / 255.0);
                        (
                            (home.0 + ang.cos() * dist, home.1 + ang.sin() * dist),
                            a,
                            cell - gap,
                        )
                    }
                };
                let (x, y) = (home.0 + (pos.0 - home.0) * e, home.1 + (pos.1 - home.1) * e);
                let (alpha, size) = if m.to == Dest::Scatter {
                    (alpha * (1.0 - e), size * (1.0 - 0.4 * e))
                } else {
                    (alpha, size)
                };
                icon::draw(
                    pm,
                    it.icon,
                    x,
                    y,
                    size,
                    it.fill,
                    alpha,
                    false,
                    (2.0 * g.s).max(1.0),
                );
            }
        }
    }
}
