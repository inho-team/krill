//! Checks the item data and resolves the times of step changes and cell moves

use super::*;
use crate::moves::{Group, MoveReady};

/// Checks that the kind kind can take the data data. Errors start with the scene name who.
pub(super) fn check_data(who: &str, kind: Kind, body: &Body, data: &[Datum]) -> Result<()> {
    if data.is_empty() {
        return Err(Error::Scene(format!("{who}: data is empty")));
    }
    if let Some(m) = check_body(body, data).into_iter().next() {
        return Err(Error::Scene(format!("{who}: {m}")));
    }
    for (i, d) in data.iter().enumerate() {
        let signed_ok = matches!(kind, Kind::Diverge | Kind::Tiles) && d.value.is_finite();
        if !signed_ok && (!d.value.is_finite() || d.value < 0.0) {
            return Err(Error::Scene(format!(
                "{who}: item {i}({}): value must be a number of at least 0",
                d.label
            )));
        }
    }
    if let Some(m) = highlight_error(body, data) {
        return Err(Error::Scene(format!("{who}: {m}")));
    }
    let seat_kind = matches!(kind, Kind::Hemicycle | Kind::Waffle);
    if seat_kind {
        let limit = if kind == Kind::Hemicycle {
            MAX_SEATS
        } else {
            MAX_CELLS
        };
        for (i, d) in data.iter().enumerate() {
            if d.value.fract() != 0.0 {
                return Err(Error::Scene(format!(
                    "{who}: item {i}({}): {} value must be an integer (number of seats or cells)",
                    d.label, body.ty
                )));
            }
        }
        let total: f64 = data.iter().map(|d| d.value).sum();
        if total < 1.0 || total > limit {
            return Err(Error::Scene(format!(
                "{who}: {} value total {total} must be in 1..={limit}",
                body.ty
            )));
        }
        if body.cols == Some(0) {
            return Err(Error::Scene(format!("{who}: cols must be at least 1")));
        }
    }
    Ok(())
}

/// Lays out the data and titles heads of each step in step_specs and groups them as changes in time order.
pub(super) fn morph_states(
    ecx: &morph::EntryCtx,
    step_specs: &[morph::StepSpec],
    heads: Vec<(Option<Layout>, Option<Layout>)>,
    data: &[Datum],
    highlight: Option<String>,
    ctx: &PrepareCtx,
    who: &str,
) -> Result<morph::Morph> {
    let mut heads = heads.into_iter();
    let (t0, s0) = heads.next().unwrap_or((None, None));
    let mut states = vec![morph::Morph::state(
        f32::NEG_INFINITY,
        morph::entries(ecx, data, highlight.as_deref()),
        t0,
        s0,
    )];
    let mut hl = highlight;
    let mut prev = f32::NEG_INFINITY;
    for (k, sp) in step_specs.iter().enumerate() {
        let at = ctx.timeline.resolve(&sp.at);
        if at <= prev {
            return Err(Error::Scene(format!(
                "{who}: steps[{k}].at must be later than the previous step (write steps in time order)"
            )));
        }
        if at < prev + morph::MORPH {
            return Err(Error::Scene(format!(
                "{who}: steps[{k}].at must be at least {} seconds after the previous step (the transition time)",
                morph::MORPH
            )));
        }
        prev = at;
        if sp.highlight.is_some() {
            hl = sp.highlight.clone();
        }
        let (tk, sk) = heads.next().unwrap_or((None, None));
        states.push(morph::Morph::state(
            at,
            morph::entries(ecx, &sp.data, hl.as_deref()),
            tk,
            sk,
        ));
    }
    Ok(morph::Morph::new(states, ecx))
}

/// Resolves the cell moves mv to places in the groups groups and checks that each starts after its departing group has fully appeared.
pub(super) fn ready_moves(
    mv: &Value,
    groups: &[Group],
    items: &[Item],
    body: &Body,
    ctx: &PrepareCtx,
    who: &str,
) -> Result<Vec<MoveReady>> {
    let mut moves = Vec::new();
    let parsed = crate::moves::parse(mv, groups)
        .map_err(|e| Error::Scene(format!("{who}: {}", e.join(", "))))?;
    for (i, p) in parsed.into_iter().enumerate() {
        let at = ctx.timeline.resolve(&p.at);
        let shown = items[p.from].at + crate::SWEEP + crate::POP;
        if !body.reveal.is_empty() && at + 1e-3 < shown {
            return Err(Error::Scene(format!(
                "{who}: moves[{i}]: at {at:.2}s is before the departing group \"{}\" has fully appeared at {shown:.2}s",
                groups[p.from].label
            )));
        }
        moves.push(MoveReady {
            from: p.from,
            from_off: p.from_off,
            n: p.n,
            slot_off: p.slot_off,
            to: p.to,
            at,
            dur: p.dur,
        });
    }
    Ok(moves)
}
