use serde_json::Value;
use std::sync::Arc;
use tiny_skia::{Color, Pixmap};
use vengine_core::effects::source_anchor;
use vengine_core::{DrawCtx, Error, PrepareCtx, SceneRenderer, TextBox, TimeRef};
use vengine_text::{Align, Layout, TextEngine, Weight};

use crate::annot;
use crate::body::{
    Body, Datum, Labels, Reveal, check_body, highlight_error, parse_decimals, parse_labels,
    series_count, series_data_errors, series_meta_errors, split_gantt,
};
use crate::draw::bar_line::{draw_bar, draw_line};
use crate::draw::donut::draw_donut;
use crate::draw::seats::{draw_hemicycle, draw_waffle, hemicycle};
use crate::draw::share::{
    diverge_grow, draw_diverge, draw_share, draw_table, draw_tiles, draw_timeline,
};
use crate::gantt;
use crate::geo::{Geo, geo_of, heads_h, plot_geo_h, tile_grid, title_y};
use crate::icon;
use crate::morph;
use crate::paint::mix;
use crate::ready::{
    DrillReady, Ev, Item, Kid, Kind, Ready, SeriesReady, ZoomReady, check_rows, donut_label_w, fit,
    fit_axes, fit_two, fmt_num, format_value, layout, read_csv, series_color, signed_value,
    text_bottom,
};
use crate::{
    CENTER_PX, ChartScene, DIVERGE_NAME_TIGHT, DONUT_HOLE, DONUT_R, DOWN_COLOR, Fonts, LABEL_PX,
    MAX_CELLS, MAX_SEATS, PLOT_TOP, Result, SUBTITLE_PX, TILE_CHANGE_PX, TILE_LABEL_PX,
    TILE_LINE_GAP, TILE_PAD, TILE_VALUE_MIN_PX, TILE_VALUE_PX, TITLE_GAP, TITLE_PX, UP_COLOR,
    VALUE_PX, WAFFLE_COLS, WAFFLE_LEGEND_PX,
};
use vengine_core::draw::parse_hex;

mod data;
mod items;

use data::{check_data, morph_states, ready_moves};
use items::ItemCtx;

/// On a landscape grid, when any legend entry exceeds this width ratio, all of them use the default font size.
const MAX_WAFFLE_LEGEND_WIDTH_RATIO: f32 = 0.35;

impl SceneRenderer for ChartScene {
    fn set_min_text_px(&mut self, px: f32) {
        self.min_px = px;
    }

    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let who = format!("chart scene [{}]", self.scene.lines.join(", "));
        let body = &self.scene.body;
        let extra = crate::extra::Extra::kind(body);
        if extra.is_some()
            || body.get("image_mode").is_some()
            || body.get("transfer").is_some()
            || crate::extra::shaped_grid(body)
            || body.get("backdrop").is_some()
            || body.get("moves").is_some()
            || body["data"]
                .as_array()
                .is_some_and(|rows| rows.iter().any(|r| r.get("image").is_some()))
        {
            if let Some(err) = crate::validate_body("chart", body).first() {
                return Err(Error::Scene(format!("{who}: {err}")));
            }
        }
        self.media = crate::media::Media::prepare(&self.scene, ctx)?;
        if let Some(renderer) = extra {
            let f = &ctx.theme.font;
            let te = TextEngine::new(&[f.medium.clone(), f.bold.clone(), f.extrabold.clone()])
                .map_err(|e| Error::Scene(e.to_string()))?;
            self.extra = Some((
                renderer,
                Fonts {
                    te,
                    floor: self.min_px.max(0.0),
                },
            ));
            return Ok(());
        }
        let (body_v, gantt_rows) = split_gantt(&self.scene.body);
        let mut body: Body =
            serde_json::from_value(body_v).map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let kind = match body.ty.as_str() {
            "bar" => Kind::Bar,
            "line" => Kind::Line,
            "share" => Kind::Share,
            "table" => Kind::Table,
            "timeline" => Kind::Timeline,
            "hemicycle" => Kind::Hemicycle,
            "waffle" => Kind::Waffle,
            "donut" => Kind::Donut,
            "diverge" => Kind::Diverge,
            "tiles" => Kind::Tiles,
            "gantt" => Kind::Gantt,
            other => {
                return Err(Error::Scene(format!(
                    "{who}: unknown type \"{other}\" (one of bar, line, share, table, timeline, hemicycle, waffle, donut, diverge, tiles, gantt)"
                )));
            }
        };
        let theme = ctx.theme;
        let s = ctx.size.0.min(ctx.size.1) as f32 / 1080.0;
        let floor = if self.min_px.is_finite() {
            self.min_px.max(0.0)
        } else {
            0.0
        };
        let tight = floor > LABEL_PX * s + 1e-3;
        let te = Arc::new(Fonts {
            te: TextEngine::new(&[
                theme.font.medium.clone(),
                theme.font.bold.clone(),
                theme.font.extrabold.clone(),
            ])
            .map_err(|e| Error::Scene(e.to_string()))?,
            floor,
        });
        let c = &theme.color;
        let span = ctx.timeline.scene_span(&self.scene);
        let (fw, fh) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let g0 = Geo::new_fit(ctx.size, tight);
        let plot_w = g0.x1 - g0.x0;
        let source = if tight {
            fit(
                &te,
                &body.source,
                LABEL_PX * s,
                Weight::Medium,
                c.muted,
                if g0.tall { fw - 160.0 * s } else { plot_w },
                1,
            )
        } else {
            layout(
                &te,
                &body.source,
                LABEL_PX * s,
                Weight::Medium,
                c.muted,
                ctx.size.0 as f32 * 0.6,
            )
        };
        let lead = if tight && !g0.tall {
            source_anchor(ctx.size, source.height).1 + source.height + 8.0 * s
                - title_y(&g0, ctx.size)
        } else {
            0.0
        };
        let head_w = if tight {
            plot_w
        } else if fw < fh {
            fw - 160.0
        } else {
            fw * 0.84 - source.width - 48.0 * s
        };
        let text_of = |t: &Option<String>| {
            t.as_deref()
                .filter(|t| !t.trim().is_empty())
                .map(str::to_string)
        };
        let head_room = (text_bottom(&g0, ctx.size) - title_y(&g0, ctx.size)) * 0.34;
        let (title_lines, keep_subtitle) = if !tight {
            (usize::MAX, true)
        } else {
            let mut all: Vec<(Option<String>, Option<String>)> =
                vec![(text_of(&body.title), text_of(&body.subtitle))];
            if !body.steps.is_empty() {
                if let Ok(sp) = morph::parse(&body) {
                    all.extend(sp.iter().map(|x| {
                        (
                            x.title.as_ref().and_then(|t| text_of(&Some(t.clone()))),
                            x.subtitle.as_ref().and_then(|t| text_of(&Some(t.clone()))),
                        )
                    }));
                }
            }
            let tallest = |lines: usize, sub: bool| {
                all.iter()
                    .map(|(t, st)| {
                        let th = t.as_ref().map_or(0.0, |t| {
                            fit(&te, t, TITLE_PX * s, Weight::Bold, c.ink, head_w, lines).height
                        });
                        let sh = if sub {
                            st.as_ref().map_or(0.0, |t| {
                                fit(&te, t, SUBTITLE_PX * s, Weight::Medium, c.muted, head_w, 2)
                                    .height
                                    + 8.0 * s
                            })
                        } else {
                            0.0
                        };
                        th + sh
                    })
                    .fold(0.0, f32::max)
            };
            if lead + tallest(2, true) <= head_room {
                (2, true)
            } else if lead + tallest(2, false) <= head_room {
                (2, false)
            } else {
                (1, false)
            }
        };
        let make_title = |t: &str| {
            fit(
                &te,
                t,
                TITLE_PX * s,
                Weight::Bold,
                c.ink,
                head_w,
                title_lines,
            )
        };
        let make_sub = |t: &str| {
            fit(
                &te,
                t,
                SUBTITLE_PX * s,
                Weight::Medium,
                c.muted,
                head_w,
                if tight { 2 } else { usize::MAX },
            )
        };
        let mut title = text_of(&body.title).map(|t| make_title(&t));
        let mut subtitle = text_of(&body.subtitle)
            .filter(|_| keep_subtitle)
            .map(|t| make_sub(&t));
        let step_specs = if body.steps.is_empty() {
            Vec::new()
        } else {
            morph::parse(&body).map_err(|e| Error::Scene(format!("{who}: {}", e.join(", "))))?
        };
        let mut head_texts = vec![(text_of(&body.title), text_of(&body.subtitle))];
        for sp in &step_specs {
            let prev = head_texts.last().cloned().unwrap_or_default();
            let next = |v: &Option<String>, p: Option<String>| match v {
                Some(t) => text_of(&Some(t.clone())),
                None => p,
            };
            head_texts.push((next(&sp.title, prev.0), next(&sp.subtitle, prev.1)));
        }
        let mut state_heads: Vec<(Option<Layout>, Option<Layout>)> = if step_specs.is_empty() {
            Vec::new()
        } else {
            head_texts
                .iter()
                .map(|(t, st)| {
                    (
                        t.as_ref().map(|t| make_title(t)),
                        st.as_ref().filter(|_| keep_subtitle).map(|t| make_sub(t)),
                    )
                })
                .collect()
        };
        let mut head_h = heads_h(&title, &subtitle, &state_heads);
        let mut pg = plot_geo_h(ctx.size, &head_h, lead, tight);
        let has_sub = |sub: &Option<Layout>, st: &[(Option<Layout>, Option<Layout>)]| {
            sub.is_some() || st.iter().any(|h| h.1.is_some())
        };
        let multi_title = |t: &Option<Layout>, st: &[(Option<Layout>, Option<Layout>)]| {
            t.as_ref().is_some_and(|l| l.lines > 1)
                || st.iter().any(|h| h.0.as_ref().is_some_and(|l| l.lines > 1))
        };
        for _ in 0..2 {
            if !(tight && (has_sub(&subtitle, &state_heads) || multi_title(&title, &state_heads))) {
                break;
            }
            let n_rows = match kind {
                Kind::Gantt => gantt_rows
                    .as_ref()
                    .and_then(Value::as_array)
                    .map_or(0, Vec::len),
                Kind::Diverge | Kind::Table => {
                    let first = body
                        .series
                        .as_ref()
                        .and_then(|v| v.first())
                        .map_or(body.data.len(), |s| s.data.len());
                    std::iter::once(first)
                        .chain(step_specs.iter().map(|sp| sp.data.len()))
                        .max()
                        .unwrap_or(0)
                }
                _ => 0,
            };
            let short = match kind {
                Kind::Gantt => gantt::parse(gantt_rows.as_ref(), &body)
                    .ok()
                    .is_some_and(|p| {
                        gantt::ready(
                            p,
                            &body,
                            &te,
                            theme,
                            ctx.size,
                            &pg,
                            &vec![span.0; n_rows],
                            span.0,
                            &|t| ctx.timeline.resolve(t),
                        )
                        .is_err()
                    }),
                Kind::Diverge | Kind::Table => {
                    check_rows(kind, &te, &pg, ctx.size, s, n_rows).is_err()
                }
                _ => false,
            };
            if !short {
                break;
            }
            if has_sub(&subtitle, &state_heads) {
                subtitle = None;
                for h in state_heads.iter_mut() {
                    h.1 = None;
                }
            } else {
                let one = |l: &mut Option<Layout>| {
                    if let Some(x) = l.as_ref().filter(|x| x.lines > 1) {
                        *l = Some(fit(
                            &te,
                            &x.text().replace('\n', " "),
                            TITLE_PX * s,
                            Weight::Bold,
                            c.ink,
                            head_w,
                            1,
                        ));
                    }
                };
                one(&mut title);
                for h in state_heads.iter_mut() {
                    one(&mut h.0);
                }
            }
            head_h = heads_h(&title, &subtitle, &state_heads);
            pg = plot_geo_h(ctx.size, &head_h, lead, tight);
        }
        let mut gantt_ready = None;
        let mut morph_ready = None;
        let mut diverge_k = 1.0;

        let mut items: Vec<Item> = Vec::new();
        let mut events = Vec::new();
        let mut drill = None;
        let mut zoom = None;
        let mut moves: Vec<crate::moves::MoveReady> = Vec::new();
        let mut labels_of: Vec<String> = Vec::new();
        let mut tight_every_all: Option<usize> = None;
        let mut line_color = c.ink;
        let mut extra: Vec<SeriesReady> = Vec::new();
        let mut legend: Vec<(Layout, [u8; 4], f32)> = Vec::new();
        if kind == Kind::Gantt {
            if let Some(m) = check_body(&body, &[]).into_iter().next() {
                return Err(Error::Scene(format!("{who}: {m}")));
            }
            let parsed = gantt::parse(gantt_rows.as_ref(), &body)
                .map_err(|e| Error::Scene(format!("{who}: {}", e.join(", "))))?;
            let times = reveal_times(&body.reveal, parsed.rows.len(), ctx, span.0, true, &who)?;
            let resolve = |t: &TimeRef| ctx.timeline.resolve(t);
            gantt_ready = Some(
                gantt::ready(
                    parsed, &body, &te, theme, ctx.size, &pg, &times, span.0, &resolve,
                )
                .map_err(|m| Error::Scene(format!("{who}: {m}")))?,
            );
        } else if kind == Kind::Timeline {
            if let Some(m) = check_body(&body, &[]).into_iter().next() {
                return Err(Error::Scene(format!("{who}: {m}")));
            }
            if body.events.is_empty() {
                return Err(Error::Scene(format!("{who}: timeline needs events")));
            }
            let mut prev = f32::NEG_INFINITY;
            for (i, e) in body.events.iter().enumerate() {
                let at = ctx.timeline.resolve(&e.at);
                if at < prev {
                    return Err(Error::Scene(format!(
                        "{who}: at of event {i} is earlier than the previous event"
                    )));
                }
                prev = at;
                events.push(Ev {
                    at,
                    date: e.date.clone(),
                    label: e.label.clone(),
                    highlight: body.highlight.as_deref() == Some(e.label.as_str()),
                });
            }
            if let Some(m) = highlight_error(&body, &[]) {
                return Err(Error::Scene(format!("{who}: {m}")));
            }
        } else {
            if let Some(m) = series_meta_errors(&body).into_iter().next() {
                return Err(Error::Scene(format!("{who}: {m}")));
            }
            let mut series_data: Vec<Vec<Datum>> = Vec::new();
            if let Some(series) = body.series.as_mut() {
                for sp in series.iter_mut() {
                    series_data.push(match &sp.data_file {
                        Some(f) => read_csv(&ctx.episode_dir.join(f), &who)?,
                        None => std::mem::take(&mut sp.data),
                    });
                }
                if let Some(m) =
                    series_data_errors(&series_data.iter().map(|d| &d[..]).collect::<Vec<_>>())
                        .into_iter()
                        .next()
                {
                    return Err(Error::Scene(format!("{who}: {m}")));
                }
            }
            let data = if !series_data.is_empty() {
                series_data.remove(0)
            } else {
                match (&body.data_file, body.data.is_empty()) {
                    (Some(_), false) => {
                        return Err(Error::Scene(format!(
                            "{who}: use only one of data and data_file"
                        )));
                    }
                    (Some(f), true) => read_csv(&ctx.episode_dir.join(f), &who)?,
                    (None, _) => std::mem::take(&mut body.data),
                }
            };
            check_data(&who, kind, &body, &data)?;
            let n = data.len();
            let reveal_at = reveal_times(&body.reveal, n, ctx, span.0, kind == Kind::Line, &who)?;
            labels_of = data.iter().map(|d| d.label.clone()).collect();
            let groups: Vec<crate::moves::Group> = data
                .iter()
                .map(|d| crate::moves::Group {
                    label: d.label.clone(),
                    count: d.value.max(0.0) as usize,
                    empty: d.empty,
                })
                .collect();
            let step = if n > 1 { 1.2 / (n - 1) as f32 } else { 0.0 };
            let dec_x = body.decimals.as_ref().and_then(parse_decimals);
            let metas: Vec<(String, Option<String>, Option<TimeRef>)> = body
                .series
                .iter()
                .flatten()
                .map(|sp| (sp.name.clone(), sp.color.clone(), sp.at.clone()))
                .collect();
            for (k, (name, color, at)) in metas.iter().enumerate() {
                let color = color
                    .as_deref()
                    .and_then(parse_hex)
                    .unwrap_or_else(|| series_color(theme, k));
                let start = at.as_ref().map(|t| ctx.timeline.resolve(t));
                let times: Vec<f32> = match start {
                    Some(st) => (0..n).map(|i| st + step * i as f32).collect(),
                    None => reveal_at.clone(),
                };
                let ll = if tight {
                    fit(
                        &te,
                        name,
                        LABEL_PX * s,
                        Weight::Bold,
                        c.ink,
                        plot_w - 52.0 * s,
                        1,
                    )
                } else {
                    layout(
                        &te,
                        name,
                        LABEL_PX * s,
                        Weight::Bold,
                        c.ink,
                        ctx.size.0 as f32 * 0.8,
                    )
                };
                legend.push((ll, color, times.first().copied().unwrap_or(span.0)));
                if k == 0 {
                    line_color = color;
                    continue;
                }
                let d = &series_data[k - 1];
                let value_text = d
                    .iter()
                    .map(|x| {
                        let t = match dec_x {
                            Some(_) => {
                                format!("{}{}", format_value(x.value, dec_x, true), body.unit)
                            }
                            None => format!("{}{}", fmt_num(x.value), body.unit),
                        };
                        layout(&te, &t, VALUE_PX * s, Weight::Bold, color, 1.0e6)
                    })
                    .collect();
                extra.push(SeriesReady {
                    values: d.iter().map(|x| x.value).collect(),
                    at: times,
                    color,
                    value_text,
                });
            }
            let labels = match &body.labels {
                Some(v) => parse_labels(v, n).map_err(|m| Error::Scene(format!("{who}: {m}")))?,
                None => Labels::Last,
            };
            if let Some(z) = &body.zoom {
                zoom = Some(ZoomReady {
                    at: ctx.timeline.resolve(&z.at),
                    from: z.from,
                    to: z.to,
                    dur: z.dur,
                });
            }
            if let Some(d) = &body.drill {
                let slice = data.iter().position(|x| x.label == d.slice).unwrap_or(0);
                let kids = data[slice]
                    .children
                    .iter()
                    .zip(&d.steps)
                    .map(|(ch, at)| Kid {
                        value: ch.value,
                        at: ctx.timeline.resolve(at),
                        legend: {
                            let t = match &ch.text {
                                Some(t) => format!("{} {t}", ch.label),
                                None => format!("{} {}{}", ch.label, fmt_num(ch.value), body.unit),
                            };
                            if tight {
                                fit(
                                    &te,
                                    &t,
                                    LABEL_PX * s,
                                    Weight::Bold,
                                    c.ink,
                                    donut_label_w(&pg),
                                    2,
                                )
                            } else {
                                layout(&te, &t, LABEL_PX * s, Weight::Bold, c.ink, 1.0e6)
                            }
                        },
                    })
                    .collect();
                drill = Some(DrillReady { slice, kids });
            }
            let slot = (ctx.size.0 as f32 * 0.84) / n as f32;
            let tight_every = (tight && matches!(kind, Kind::Bar | Kind::Line)).then(|| {
                let user = body
                    .x_every
                    .as_ref()
                    .and_then(Value::as_u64)
                    .map(|k| k.max(1) as usize);
                let base = user.unwrap_or(if kind == Kind::Line {
                    n.div_ceil(12).max(1)
                } else {
                    1
                });
                let need = if kind == Kind::Line {
                    let natural = data
                        .iter()
                        .map(|d| {
                            layout(&te, &d.label, LABEL_PX * s, Weight::Medium, c.muted, 1.0e6)
                                .width
                        })
                        .fold(0.0, f32::max);
                    natural.min(plot_w * 0.3)
                } else {
                    floor * 2.2
                };
                let mut k = base;
                while k < n && slot * 0.95 * (k as f32) < need {
                    k += 1;
                }
                k
            });
            tight_every_all = tight_every;
            let up = body
                .up_color
                .as_deref()
                .and_then(parse_hex)
                .unwrap_or(UP_COLOR);
            let down = body
                .down_color
                .as_deref()
                .and_then(parse_hex)
                .unwrap_or(DOWN_COLOR);
            let dec = body.decimals.as_ref().and_then(parse_decimals);
            let tg = tile_grid(&pg, ctx.size, n);
            let tile_inner_w = tg.cw - 2.0 * TILE_PAD * s;
            let tile_cell = (tg.cw, tg.ch);
            let n_max = step_specs
                .iter()
                .map(|sp| sp.data.len())
                .fold(n, usize::max);
            let dk = if kind == Kind::Diverge && !tight {
                diverge_grow(&pg, ctx.size, n_max)
            } else {
                1.0
            };
            if tight {
                check_rows(kind, &te, &pg, ctx.size, s, n_max)
                    .map_err(|m| Error::Scene(format!("{who}: {m}")))?;
            }
            diverge_k = dk;
            if !step_specs.is_empty() {
                let ecx = morph::EntryCtx {
                    kind,
                    te: &te,
                    theme,
                    s,
                    width: ctx.size.0 as f32,
                    labels: &labels,
                    x_every: tight_every.or(body
                        .x_every
                        .as_ref()
                        .and_then(Value::as_u64)
                        .map(|k| k as usize)),
                    tight,
                    name_cap: if tight {
                        plot_w * DIVERGE_NAME_TIGHT
                    } else {
                        ctx.size.0 as f32 * 0.3
                    },
                    up,
                    down,
                    dk,
                    unit: &body.unit,
                    dec,
                };
                morph_ready = Some(morph_states(
                    &ecx,
                    &step_specs,
                    std::mem::take(&mut state_heads),
                    &data,
                    body.highlight.clone(),
                    ctx,
                    &who,
                )?);
            }
            let can_enlarge_legend = kind == Kind::Waffle
                && !tight
                && ctx.size.0 > ctx.size.1
                && data.iter().all(|d| {
                    let text = format!("{} {}{}", d.label, fmt_num(d.value), body.unit);
                    layout(&te, &text, WAFFLE_LEGEND_PX * s, Weight::Bold, c.ink, 1.0e6).width
                        <= plot_w * MAX_WAFFLE_LEGEND_WIDTH_RATIO
                });
            let legend_px = if can_enlarge_legend {
                WAFFLE_LEGEND_PX
            } else {
                LABEL_PX
            };
            let build = ItemCtx {
                who: &who,
                kind,
                body: &body,
                te: &te,
                theme,
                s,
                floor,
                tight,
                size: ctx.size,
                plot_w,
                pg: &pg,
                slot,
                up,
                down,
                dec,
                dk,
                tile_inner_w,
                tile_cell,
                tight_every,
                legend_px,
                reveal_at: &reveal_at,
                labels: &labels,
            };
            items = build.items(&data)?;
            if kind == Kind::Tiles {
                build.fit_tiles(&mut items)?;
            }
            if let Some(mv) = self.scene.body.get("moves") {
                moves = ready_moves(mv, &groups, &items, &body, ctx, &who)?;
            }
            if kind == Kind::Table && tight {
                build.fit_table_names(&mut items, &labels_of);
            }
        }
        let (seats, seat_r) = if kind == Kind::Hemicycle {
            hemicycle(&items.iter().map(|i| i.value as usize).collect::<Vec<_>>())
        } else {
            (Vec::new(), 0.0)
        };
        let box_h = if ctx.size.0 < ctx.size.1 {
            ctx.size.0 as f32 * 9.0 / 16.0
        } else {
            ctx.size.1 as f32
        };
        let center_w = if kind == Kind::Donut {
            box_h * DONUT_R * DONUT_HOLE * 1.7
        } else {
            ctx.size.0 as f32 * 0.3
        };
        let center = body
            .center
            .as_deref()
            .filter(|t| matches!(kind, Kind::Hemicycle | Kind::Donut) && !t.trim().is_empty())
            .map(|t| {
                if tight {
                    fit(&te, t, CENTER_PX * s, Weight::ExtraBold, c.ink, center_w, 2)
                } else {
                    layout(&te, t, CENTER_PX * s, Weight::ExtraBold, c.ink, center_w)
                }
            });
        let baseline = body.baseline.as_ref().map(|b| {
            let l = (!b.label.trim().is_empty()).then(|| {
                if tight {
                    fit(
                        &te,
                        &b.label,
                        LABEL_PX * s,
                        Weight::Medium,
                        c.muted,
                        plot_w * 0.4,
                        1,
                    )
                } else {
                    layout(
                        &te,
                        &b.label,
                        LABEL_PX * s,
                        Weight::Medium,
                        c.muted,
                        ctx.size.0 as f32 * 0.3,
                    )
                }
            });
            (b.value, l)
        });
        let side_colors = (body.color_by_baseline == Some(true)).then(|| {
            (
                body.up_color
                    .as_deref()
                    .and_then(parse_hex)
                    .unwrap_or(UP_COLOR),
                body.down_color
                    .as_deref()
                    .and_then(parse_hex)
                    .unwrap_or(DOWN_COLOR),
            )
        });
        let annots = if body.annotations.is_empty() {
            Vec::new()
        } else {
            let parsed = annot::parse(&body.annotations, &labels_of, series_count(&body))
                .map_err(|e| Error::Scene(format!("{who}: {}", e.join(", "))))?;
            let badge_ink = annot::badge_ink(c);
            parsed
                .into_iter()
                .map(|p| {
                    let (color, wt) = match p.spec {
                        annot::Spec::Badge { .. } => (badge_ink, Weight::Bold),
                        _ => (c.ink, Weight::Bold),
                    };
                    let max_w = if ctx.size.0 < ctx.size.1 {
                        ctx.size.0 as f32 - 220.0
                    } else {
                        ctx.size.0 as f32 * 0.4
                    };
                    let text = if tight {
                        fit(
                            &te,
                            &p.text,
                            annot::ANNOT_PX * s,
                            wt,
                            color,
                            plot_w * 0.6,
                            2,
                        )
                    } else {
                        layout(&te, &p.text, annot::ANNOT_PX * s, wt, color, max_w)
                    };
                    annot::Annot {
                        at: ctx.timeline.resolve(&p.at),
                        text,
                        spec: p.spec,
                    }
                })
                .collect()
        };
        let cols = body.cols.unwrap_or(WAFFLE_COLS);
        let any_highlight = body.highlight.is_some();
        let y_min = body.y_min.as_ref().and_then(Value::as_f64);
        let x_every = tight_every_all.or(body
            .x_every
            .as_ref()
            .and_then(Value::as_u64)
            .map(|k| k as usize));
        self.ready = Some(Ready {
            kind,
            te,
            tight,
            ts: s,
            lead,
            items,
            events,
            source,
            seats,
            seat_r,
            center,
            cols,
            moves,
            any_highlight,
            y_min,
            x_every,
            zoom,
            drill,
            title,
            subtitle,
            baseline,
            side_colors,
            line_color,
            extra,
            legend,
            annots,
            gantt: gantt_ready,
            morph: morph_ready,
            head_h,
            diverge_k,
        });
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let c = &ctx.theme.color;
        pm.fill(Color::from_rgba8(c.bg[0], c.bg[1], c.bg[2], 255));
        self.media.draw(pm, ctx);
        if let Some((renderer, fonts)) = &self.extra {
            renderer.draw(&self.scene.body, pm, ctx, log, fonts);
            return;
        }
        let Some(r) = &self.ready else { return };
        let mut g = geo_of(r, ctx.size);
        let mut y = title_y(&g, ctx.size) + r.lead;
        let heads = match &r.morph {
            Some(m) => m.heads(ctx.t),
            None => (r.title.as_ref(), r.subtitle.as_ref(), 1.0, 1.0),
        };
        for (l, a) in [(heads.0, heads.2), (heads.1, heads.3)] {
            let Some(l) = l else { continue };
            if a > 0.0 {
                log.push(r.te.draw(pm, l, g.x0, y, Align::Left, a, 0.0));
            }
            y += l.height + 8.0 * g.s;
        }
        if !r.legend.is_empty() {
            let ly = if g.top > 0.0 {
                g.top
            } else {
                g.oy + g.h * PLOT_TOP
            };
            annot::draw_legend(pm, r, ctx, &g, ly, log);
            let top = ly + annot::legend_height(r, &g) + TITLE_GAP * g.s;
            g = g.below(top);
        }
        if g.tight && matches!(r.kind, Kind::Bar | Kind::Line) {
            g = fit_axes(g, r, ctx.size);
        }
        if !morph::draw(pm, r, ctx, &g, log) {
            match r.kind {
                Kind::Bar => {
                    if !self.media.silhouette
                        && let Some(h) = self.media.icons.iter().map(Pixmap::height).max()
                    {
                        g.max_h = (g.max_h - h as f32 - 12.0 * g.s).max(g.max_h * 0.45);
                    }
                    draw_bar(pm, r, ctx, &g, log, &self.media);
                }
                Kind::Line => draw_line(pm, r, ctx, &g, log),
                Kind::Share => draw_share(pm, r, ctx, &g, log),
                Kind::Table => draw_table(pm, r, ctx, &g, log),
                Kind::Timeline => draw_timeline(pm, r, ctx, &g, log),
                Kind::Hemicycle => draw_hemicycle(pm, r, ctx, &g, log),
                Kind::Waffle if crate::extra::shaped_grid(&self.scene.body) => {
                    crate::shape_extra::draw_waffle(&self.scene.body, pm, r, ctx, &g, log)
                }
                Kind::Waffle => draw_waffle(pm, r, ctx, &g, log),
                Kind::Donut => draw_donut(pm, r, ctx, &g, log),
                Kind::Diverge => draw_diverge(pm, r, ctx, &g, log),
                Kind::Tiles => draw_tiles(pm, r, ctx, &g, log),
                Kind::Gantt => gantt::draw(pm, r, ctx, &g, log),
            }
        }
        let (sx, sy, right) = source_anchor(ctx.size, r.source.height);
        log.push(r.te.draw_credit(
            pm,
            &r.source,
            sx,
            sy,
            if right { Align::Right } else { Align::Left },
            1.0,
        ));
    }
}

/// Reveal time of each item. Without reveal, all at the scene start (line charts one after another from the front).
pub(crate) fn reveal_times(
    reveal: &[Reveal],
    n: usize,
    ctx: &PrepareCtx,
    start: f32,
    line: bool,
    who: &str,
) -> Result<Vec<f32>> {
    if reveal.is_empty() {
        let step = if line && n > 1 {
            1.2 / (n - 1) as f32
        } else {
            0.0
        };
        return Ok((0..n).map(|i| start + step * i as f32).collect());
    }
    let mut at = vec![f32::INFINITY; n];
    for (k, r) in reveal.iter().enumerate() {
        if r.upto == 0 || r.upto > n {
            return Err(Error::Scene(format!(
                "{who}: reveal[{k}].upto {} must be in 1..={n}",
                r.upto
            )));
        }
        let t = ctx.timeline.resolve(&r.at);
        for slot in at.iter_mut().take(r.upto) {
            *slot = slot.min(t);
        }
    }
    Ok(at)
}
