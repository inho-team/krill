//! 항목 자료를 검사하고 단계 변화와 칸 이동의 시각을 푼다

use super::*;
use crate::moves::{Group, MoveReady};

/// 종류 kind가 받을 수 있는 자료 data인지 검사한다. 오류는 장면 이름 who로 시작한다.
pub(super) fn check_data(who: &str, kind: Kind, body: &Body, data: &[Datum]) -> Result<()> {
    if data.is_empty() {
        return Err(Error::Scene(format!("{who}: data가 비어 있다")));
    }
    if let Some(m) = check_body(body, data).into_iter().next() {
        return Err(Error::Scene(format!("{who}: {m}")));
    }
    for (i, d) in data.iter().enumerate() {
        let signed_ok = matches!(kind, Kind::Diverge | Kind::Tiles) && d.value.is_finite();
        if !signed_ok && (!d.value.is_finite() || d.value < 0.0) {
            return Err(Error::Scene(format!(
                "{who}: 항목 {i}({}): value는 0 이상의 숫자여야 한다",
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
                    "{who}: 항목 {i}({}): {} value는 정수(좌석·칸 수)여야 한다",
                    d.label, body.ty
                )));
            }
        }
        let total: f64 = data.iter().map(|d| d.value).sum();
        if total < 1.0 || total > limit {
            return Err(Error::Scene(format!(
                "{who}: {} value 합계 {total}는 1..={limit} 범위여야 한다",
                body.ty
            )));
        }
        if body.cols == Some(0) {
            return Err(Error::Scene(format!("{who}: cols는 1 이상이어야 한다")));
        }
    }
    Ok(())
}

/// 단계 step_specs마다 자료와 제목 heads를 배치해 시간 순서의 변화로 묶는다.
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
                "{who}: steps[{k}].at이 앞 단계보다 빠르거나 같다(시간 순서로 쓴다)"
            )));
        }
        if at < prev + morph::MORPH {
            return Err(Error::Scene(format!(
                "{who}: steps[{k}].at은 앞 단계와 {}초 이상 떨어져야 한다(전환 시간)",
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

/// 칸 이동 mv를 무리 groups의 자리로 풀고, 출발 무리가 다 나타난 뒤에 시작하는지 확인한다.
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
                "{who}: moves[{i}]: at {at:.2}초가 출발 무리 \"{}\"가 다 나타나는 {shown:.2}초보다 이르다",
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
