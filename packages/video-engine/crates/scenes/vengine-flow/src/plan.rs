//! Order and placement of nodes

use super::*;

/// Assigns stages (from 0) along the edges. Uses `rank` when given. Cycles run at most as many times as there are nodes and then stop.
fn ranks(b: &Body) -> Vec<usize> {
    let n = b.nodes.len();
    let idx = |id: &str| b.nodes.iter().position(|x| x.id == id);
    if b.bidirectional && b.nodes.iter().all(|n| n.rank.is_none()) {
        return vec![0, 1];
    }
    let mut r: Vec<usize> = b
        .nodes
        .iter()
        .map(|x| x.rank.unwrap_or(0) as usize)
        .collect();
    for _ in 0..n {
        let mut changed = false;
        for e in &b.edges {
            let (Some(a), Some(z)) = (idx(&e.from), idx(&e.to)) else {
                continue;
            };
            if b.nodes[z].rank.is_none() && r[z] < r[a] + 1 {
                r[z] = r[a] + 1;
                changed = true;
            }
        }
        if !changed {
            break;
        }
    }
    let mut used: Vec<usize> = r.clone();
    used.sort_unstable();
    used.dedup();
    r.iter()
        .map(|v| used.iter().position(|u| u == v).unwrap_or(0))
        .collect()
}

/// Node label position
#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) enum LabelAt {
    Below,
    Right,
}

pub(super) struct Plan {
    pub(super) centers: Vec<(f32, f32)>,
    pub(super) r: f32,
    pub(super) label_at: LabelAt,
    pub(super) label_w: f32,
}

pub(super) fn label_lines_h(lines: usize) -> f32 {
    LABEL_PX * 1.3 * lines.max(1) as f32
}

/// Height of a node box (circle + label)
fn box_h(r: f32, lh: f32, at: LabelAt) -> f32 {
    match at {
        LabelAt::Below => 2.0 * r + LABEL_GAP + lh,
        LabelAt::Right => (2.0 * r).max(lh),
    }
}

/// y of the circle center when the box sits in the middle of its slot (`mid`)
fn center_y(mid: f32, r: f32, lh: f32, at: LabelAt) -> f32 {
    match at {
        LabelAt::Below => mid - box_h(r, lh, at) / 2.0 + r,
        LabelAt::Right => mid,
    }
}

/// Pushes a node box that touches the 9:16 subtitle band up or down (whichever is closer).
fn avoid_band(st: &Stage, cy: f32, r: f32, lh: f32, at: LabelAt) -> f32 {
    let top = cy
        - match at {
            LabelAt::Below => r,
            LabelAt::Right => box_h(r, lh, at) / 2.0,
        };
    let bh = box_h(r, lh, at);
    if top < st.band.1 && top + bh > st.band.0 {
        let up = st.band.0 - bh;
        let down = st.band.1;
        let new_top = if (top - up).abs() <= (down - top).abs() {
            up
        } else {
            down
        };
        cy + (new_top - top)
    } else {
        cy
    }
}

/// Decides node positions and sizes. `lh(i, max_w)` is the height of the label of node i wrapped to width max_w.
pub(super) fn plan(
    b: &Body,
    st: &Stage,
    tall: bool,
    top: f32,
    lh: &dyn Fn(usize, f32) -> f32,
) -> Plan {
    let n = b.nodes.len();
    let manual = n > 0 && b.nodes.iter().all(|x| x.x.is_some() && x.y.is_some());
    let rk = ranks(b);
    let nr = rk.iter().copied().max().map_or(1, |m| m + 1);
    let per_rank: Vec<Vec<usize>> = (0..nr)
        .map(|k| (0..n).filter(|&i| rk[i] == k).collect())
        .collect();
    let max_k = per_rank.iter().map(Vec::len).max().unwrap_or(1).max(1);
    let r0 = st.r0;

    if manual {
        let (x0, x1) = (st.x0, st.x1);
        let label_w = if tall { 420.0 } else { 360.0 };
        let r = r0;
        let at = LabelAt::Below;
        let centers = (0..n)
            .map(|i| {
                let nd = &b.nodes[i];
                let h = lh(i, label_w);
                let cx = x0 + nd.x.unwrap_or(0.5) * (x1 - x0);
                if tall {
                    let cy = top + nd.y.unwrap_or(0.5) * (st.b.1 - top);
                    let cy = cy.clamp(top + r, st.b.1 - box_h(r, h, at) + r);
                    (cx, avoid_band(st, cy, r, h, at))
                } else {
                    let cy = top + r + nd.y.unwrap_or(0.5) * (st.bottom - top - r);
                    (cx, cy.min(st.bottom - box_h(r, h, at) + r))
                }
            })
            .collect();
        return Plan {
            centers,
            r,
            label_at: at,
            label_w,
        };
    }

    let mut centers = vec![(0.0, 0.0); n];
    if !tall {
        let (x0, x1) = (st.x0, st.x1);
        let sx = (x1 - x0) / nr as f32;
        let sy = (st.bottom - top) / max_k as f32;
        let label_w = (sx * 0.92).min(380.0);
        let lh_max = (0..n).map(|i| lh(i, label_w)).fold(0.0f32, f32::max);
        let r = r0
            .min(sx * 0.24)
            .min((sy - LABEL_GAP - lh_max - 16.0) / 2.0)
            .max(R_MIN);
        for (k, members) in per_rank.iter().enumerate() {
            let cx = x0 + (k as f32 + 0.5) * sx;
            let sy_k = (st.bottom - top) / members.len().max(1) as f32;
            for (j, &i) in members.iter().enumerate() {
                let mid = top + (j as f32 + 0.5) * sy_k;
                centers[i] = (cx, center_y(mid, r, lh(i, label_w), LabelAt::Below));
            }
        }
        return Plan {
            centers,
            r,
            label_at: LabelAt::Below,
            label_w,
        };
    }

    let (x0, x1) = (st.x0, st.x1);
    let ha = st.a_end - top;
    let hb = st.b.1 - st.b.0;
    let ka = if nr == 1 {
        1
    } else {
        ((nr as f32 * ha / (ha + hb)).round() as usize).clamp(1, nr - 1)
    };
    let kb = nr - ka;
    let slot = |k: usize| -> (f32, f32) {
        if k < ka {
            let s = ha / ka as f32;
            (top + (k as f32 + 0.5) * s, s)
        } else {
            let s = hb / kb.max(1) as f32;
            (st.b.0 + ((k - ka) as f32 + 0.5) * s, s)
        }
    };
    let min_slot = (0..nr).map(|k| slot(k).1).fold(f32::MAX, f32::min);
    let at = if max_k <= 2 {
        LabelAt::Right
    } else {
        LabelAt::Below
    };
    let sw = (x1 - x0) / max_k as f32;
    let r = r0.min(sw * 0.2).max(R_MIN);
    let label_w = match at {
        LabelAt::Right => (sw - 2.0 * r - SIDE_GAP - 40.0).max(200.0),
        LabelAt::Below => (sw * 0.92).min(380.0),
    };
    let lh_max = (0..n).map(|i| lh(i, label_w)).fold(0.0f32, f32::max);
    let r = match at {
        LabelAt::Below => r
            .min((min_slot - LABEL_GAP - lh_max - 16.0) / 2.0)
            .max(R_MIN),
        LabelAt::Right => r.min((min_slot - 16.0) / 2.0).max(R_MIN),
    };
    for (k, members) in per_rank.iter().enumerate() {
        let (mid, _) = slot(k);
        let m = members.len().max(1) as f32;
        for (j, &i) in members.iter().enumerate() {
            let cx = match at {
                LabelAt::Right => x0 + (j as f32) * (x1 - x0) / m + (x1 - x0) / m * 0.12 + r,
                LabelAt::Below => x0 + (j as f32 + 0.5) * (x1 - x0) / m,
            };
            centers[i] = (cx, center_y(mid, r, lh(i, label_w), at));
        }
    }
    Plan {
        centers,
        r,
        label_at: at,
        label_w,
    }
}
