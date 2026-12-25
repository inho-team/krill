//! 항목의 이름, 값과 범례 글자를 칸에 맞춰 배치한다

use super::*;

/// 항목 배치에 쓰는 글자 엔진과 화면 규격, 종류별 치수를 묶는다.
pub(super) struct ItemCtx<'a> {
    pub(super) who: &'a str,
    pub(super) kind: Kind,
    pub(super) body: &'a Body,
    pub(super) te: &'a Fonts,
    pub(super) theme: &'a vengine_core::Theme,
    pub(super) s: f32,
    pub(super) floor: f32,
    pub(super) tight: bool,
    pub(super) size: (u32, u32),
    pub(super) plot_w: f32,
    pub(super) pg: &'a Geo,
    pub(super) slot: f32,
    pub(super) up: [u8; 4],
    pub(super) down: [u8; 4],
    pub(super) dec: Option<usize>,
    pub(super) dk: f32,
    pub(super) tile_inner_w: f32,
    pub(super) tile_cell: (f32, f32),
    pub(super) tight_every: Option<usize>,
    pub(super) legend_px: f32,
    pub(super) reveal_at: &'a [f32],
    pub(super) labels: &'a Labels,
}

impl ItemCtx<'_> {
    /// 자료 data를 순서대로 항목으로 만든다.
    pub(super) fn items(&self, data: &[Datum]) -> Result<Vec<Item>> {
        let &Self {
            who,
            kind,
            body,
            te,
            s,
            tight,
            size,
            plot_w,
            pg,
            slot,
            up,
            down,
            dec,
            dk,
            tile_inner_w,
            tight_every,
            legend_px,
            reveal_at,
            labels,
            ..
        } = self;
        let c = &self.theme.color;
        let n = data.len();
        let mut items = Vec::with_capacity(n);
        let mut plain = 0;
        for (i, d) in data.iter().enumerate() {
            let hl = body.highlight.as_deref() == Some(d.label.as_str());
            if kind == Kind::Diverge {
                let fill = if d.value > 0.0 {
                    up
                } else if d.value < 0.0 {
                    down
                } else {
                    c.muted
                };
                let (name_c, name_wt) = if hl {
                    (c.highlight, Weight::Bold)
                } else {
                    (c.ink, Weight::Medium)
                };
                items.push(Item {
                    name: if tight {
                        fit(
                            te,
                            &d.label,
                            LABEL_PX * s * dk,
                            name_wt,
                            name_c,
                            plot_w * DIVERGE_NAME_TIGHT,
                            1,
                        )
                    } else {
                        layout(
                            te,
                            &d.label,
                            LABEL_PX * s * dk,
                            name_wt,
                            name_c,
                            size.0 as f32 * 0.3,
                        )
                    },
                    value_text: layout(
                        te,
                        &signed_value(d.value, &body.unit, dec),
                        LABEL_PX * s * dk,
                        Weight::Bold,
                        fill,
                        1.0e6,
                    ),
                    legend: layout(te, "", LABEL_PX * s, Weight::Medium, c.ink, 1.0e6),
                    fill,
                    empty: false,
                    value: d.value,
                    at: reveal_at[i],
                    highlight: hl,
                    label: false,
                    change: None,
                    icon: icon::Icon::Square,
                });
                continue;
            }
            let change = d.change.map(|v| {
                let cu = d
                    .change_unit
                    .as_deref()
                    .or(body.change_unit.as_deref())
                    .unwrap_or(if kind == Kind::Tiles { "%" } else { "" });
                let cdec = d
                    .change_decimals
                    .as_ref()
                    .or(body.change_decimals.as_ref())
                    .and_then(parse_decimals)
                    .or(dec);
                let text = signed_value(v, cu, cdec);
                let zero = !text.starts_with('+') && !text.starts_with('\u{2212}');
                let color = if zero {
                    c.muted
                } else if v > 0.0 {
                    up
                } else {
                    down
                };
                let text = match (body.arrows == Some(true), zero, v > 0.0) {
                    (true, false, true) => format!("▲ {text}"),
                    (true, false, false) => format!("▼ {text}"),
                    _ => text,
                };
                let px = if kind == Kind::Tiles {
                    TILE_CHANGE_PX
                } else {
                    VALUE_PX
                } * s;
                layout(te, &text, px, Weight::Bold, color, 1.0e6)
            });
            if kind == Kind::Tiles {
                let (name_c, name_wt) = if hl {
                    (c.highlight, Weight::Bold)
                } else {
                    (c.muted, Weight::Medium)
                };
                let value = format!("{}{}", format_value(d.value, dec, true), body.unit);
                items.push(Item {
                    name: if tight {
                        fit(
                            te,
                            &d.label,
                            TILE_LABEL_PX * s,
                            name_wt,
                            name_c,
                            tile_inner_w,
                            1,
                        )
                    } else {
                        layout(
                            te,
                            &d.label,
                            TILE_LABEL_PX * s,
                            name_wt,
                            name_c,
                            tile_inner_w,
                        )
                    },
                    value_text: layout(
                        te,
                        &value,
                        TILE_VALUE_PX * s,
                        Weight::ExtraBold,
                        c.ink,
                        1.0e6,
                    ),
                    legend: layout(
                        te,
                        &value,
                        TILE_VALUE_PX * s,
                        Weight::ExtraBold,
                        c.ink,
                        1.0e6,
                    ),
                    fill: c.ink,
                    empty: false,
                    value: d.value,
                    at: reveal_at[i],
                    highlight: hl,
                    label: false,
                    change,
                    icon: icon::Icon::Square,
                });
                continue;
            }
            let fill = match &d.color {
                Some(h) => parse_hex(h).ok_or_else(|| {
                    Error::Scene(format!(
                        "{who}: 항목 {i}({}): color \"{h}\"는 #RRGGBB여야 한다",
                        d.label
                    ))
                })?,
                None if hl => c.highlight,
                None if d.empty => c.muted,
                None => {
                    plain += 1;
                    if plain % 2 == 1 {
                        c.muted
                    } else {
                        mix(c.muted, c.bg, 0.45)
                    }
                }
            };
            let legend_text = format!("{} {}{}", d.label, fmt_num(d.value), body.unit);
            let color = if hl { c.highlight } else { c.ink };
            let name_color = if hl { c.highlight } else { c.muted };
            let every = match (tight_every, &body.x_every, kind) {
                (Some(k), _, _) => k as f32,
                (None, Some(v), _) => v.as_u64().unwrap_or(1).max(1) as f32,
                (None, None, Kind::Line) => n.div_ceil(12).max(1) as f32,
                _ => 1.0,
            };
            let name_w = if kind == Kind::Table {
                size.0 as f32 * 0.5
            } else {
                slot * 0.95 * every
            };
            let value_text = match dec {
                Some(_) => format!("{}{}", format_value(d.value, dec, true), body.unit),
                None => format!("{}{}", fmt_num(d.value), body.unit),
            };
            items.push(Item {
                name: {
                    let nc = if kind == Kind::Table {
                        color
                    } else {
                        name_color
                    };
                    match kind {
                        Kind::Bar if tight => {
                            fit_two(te, &d.label, LABEL_PX * s, Weight::Medium, nc, name_w)
                        }
                        Kind::Line if tight => {
                            fit(te, &d.label, LABEL_PX * s, Weight::Medium, nc, name_w, 1)
                        }
                        Kind::Hemicycle | Kind::Waffle | Kind::Donut | Kind::Share if tight => fit(
                            te,
                            &d.label,
                            LABEL_PX * s,
                            Weight::Medium,
                            nc,
                            plot_w * 0.5,
                            1,
                        ),
                        _ => layout(te, &d.label, LABEL_PX * s, Weight::Medium, nc, name_w),
                    }
                },
                value_text: layout(te, &value_text, VALUE_PX * s, Weight::Bold, color, 1.0e6),
                legend: if tight {
                    let (max_w, lines) = if kind == Kind::Donut {
                        (donut_label_w(pg), 2)
                    } else {
                        (plot_w - 42.0 * s, 1)
                    };
                    fit(
                        te,
                        &legend_text,
                        LABEL_PX * s,
                        Weight::Bold,
                        if hl { c.highlight } else { c.ink },
                        max_w,
                        lines,
                    )
                } else {
                    layout(
                        te,
                        &legend_text,
                        legend_px * s,
                        Weight::Bold,
                        if hl { c.highlight } else { c.ink },
                        1.0e6,
                    )
                },
                fill,
                empty: d.empty,
                value: d.value,
                at: reveal_at[i],
                highlight: hl,
                label: match labels {
                    Labels::Last => hl,
                    Labels::All => true,
                    Labels::Pick(v) => hl || v.contains(&i),
                },
                change,
                icon: d
                    .icon
                    .as_deref()
                    .or(body.icon.as_deref())
                    .and_then(icon::Icon::parse)
                    .unwrap_or(icon::Icon::Square),
            });
        }
        Ok(items)
    }

    /// 타일의 값 글자를 가장 넓은 값에 맞춰 줄이고, 좁은 화면에서는 등락 글자를 빼서라도 칸에 넣는다.
    pub(super) fn fit_tiles(&self, items: &mut [Item]) -> Result<()> {
        let &Self {
            who,
            te,
            s,
            floor,
            tight,
            size,
            tile_inner_w,
            tile_cell,
            ..
        } = self;
        let c = &self.theme.color;
        let n = items.len();
        let probe = TILE_VALUE_PX * s;
        let widest = items
            .iter()
            .map(|it| it.value_text.width)
            .fold(1.0, f32::max);
        let label_h = items.iter().map(|it| it.name.height).fold(0.0, f32::max);
        let change_h = items
            .iter()
            .filter_map(|it| it.change.as_ref())
            .map(|l| l.height)
            .fold(0.0, f32::max);
        let room_h =
            tile_cell.1 - 2.0 * TILE_PAD * s - label_h - change_h - 2.0 * TILE_LINE_GAP * s;
        let height_ratio = items[0].value_text.height / probe.max(te.floor);
        let px = probe
            .min(probe * tile_inner_w / widest)
            .min(room_h / height_ratio)
            .max(TILE_VALUE_MIN_PX * s);
        for it in items.iter_mut() {
            let text = it.value_text.text().to_string();
            it.value_text = layout(te, &text, px, Weight::ExtraBold, c.ink, 1.0e6);
        }
        if tight {
            let gap = TILE_LINE_GAP * s;
            let stack = |it: &Item, change: bool| {
                it.name.height
                    + gap
                    + it.value_text.height
                    + if change {
                        it.change.as_ref().map_or(0.0, |l| gap + l.height)
                    } else {
                        0.0
                    }
            };
            if items.iter().any(|it| stack(it, true) > tile_cell.1) {
                for it in items.iter_mut() {
                    it.change = None;
                }
            }
            let wide = items
                .iter()
                .map(|it| it.value_text.width)
                .fold(0.0, f32::max);
            if items.iter().any(|it| stack(it, false) > tile_cell.1) || wide > tile_cell.0 {
                return Err(Error::Scene(format!(
                    "{who}: tiles {n}개를 이 캔버스({}×{})에 최소 글자 {floor:.0}px로 넣을 수 없다(타일 {:.0}×{:.0}px). 패널 수를 줄이거나 tiles를 나눈다",
                    size.0, size.1, tile_cell.0, tile_cell.1
                )));
            }
        }
        Ok(())
    }

    /// 좁은 화면의 표에서 값과 등락 글자를 뺀 나머지 폭에 이름 labels_of를 맞춘다.
    pub(super) fn fit_table_names(&self, items: &mut [Item], labels_of: &[String]) {
        let &Self {
            te, s, floor, pg, ..
        } = self;
        let c = &self.theme.color;
        let change_w = items
            .iter()
            .filter_map(|it| it.change.as_ref())
            .map(|l| l.width)
            .fold(-1.0, f32::max);
        let value_right = if change_w >= 0.0 {
            pg.x1 - change_w - 56.0 * s
        } else {
            pg.x1
        };
        let value_w = items
            .iter()
            .map(|it| it.value_text.width)
            .fold(0.0, f32::max);
        let name_w = (value_right - value_w - 32.0 * s - pg.x0).max(floor * 2.0);
        for (it, label) in items.iter_mut().zip(labels_of) {
            let color = if it.highlight { c.highlight } else { c.ink };
            it.name = fit(te, label, LABEL_PX * s, Weight::Medium, color, name_w, 1);
        }
    }
}
