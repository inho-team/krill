//! Changes of bars and lines

use super::*;

#[allow(clippy::too_many_arguments)]
pub(super) fn bar(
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

/// Linearly interpolates the line height (value) of step s at x ratio f (the end values outside both ends)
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
pub(super) fn line(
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
