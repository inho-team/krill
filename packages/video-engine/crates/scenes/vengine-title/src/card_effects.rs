use serde::Deserialize;
use tiny_skia::{FillRule, LineCap, PathBuilder, Pixmap, Stroke, Transform};
use vengine_core::draw::{mix, rounded_rect, solid_paint};
use vengine_core::effects::{ease, prog};
use vengine_core::{DrawCtx, TextBox};
use vengine_text::{Align, Layout, TextEngine, Weight};

use crate::title::run;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum CountdownStyle {
    Calendar,
    CalendarGrid,
    Clock,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Countdown {
    pub start: u32,
    pub style: CountdownStyle,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BalanceItem {
    pub label: String,
    pub weight: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Balance {
    pub left: BalanceItem,
    pub right: BalanceItem,
}

pub(crate) enum Effect {
    Countdown(CountdownStyle, Vec<Layout>),
    Balance {
        left: Layout,
        right: Layout,
        tilt: f32,
    },
}

impl Effect {
    /// Prepares a countdown with the text engine te, the card body, color ink and scale.
    pub fn countdown(te: &TextEngine, body: &Countdown, ink: [u8; 4], scale: f32) -> Self {
        let (numbers, px) = match body.style {
            CountdownStyle::CalendarGrid => (1..=body.start + 1, 31.0),
            _ => (0..=body.start, 94.0),
        };
        let pages = numbers
            .map(|n| {
                te.layout(
                    &run(&n.to_string(), ink),
                    px * scale,
                    Weight::ExtraBold,
                    f32::MAX,
                )
            })
            .collect();
        Self::Countdown(body.style, pages)
    }

    /// Prepares a balance effect with the text engine te, the card body, color ink and scale.
    pub fn balance(te: &TextEngine, body: &Balance, ink: [u8; 4], scale: f32) -> Self {
        let label = |item: &BalanceItem| {
            te.layout(
                &run(&item.label, ink),
                38.0 * scale,
                Weight::Bold,
                225.0 * scale,
            )
        };
        let max = body.left.weight.max(body.right.weight);
        let (a, b) = (body.left.weight / max, body.right.weight / max);
        Self::Balance {
            left: label(&body.left),
            right: label(&body.right),
            tilt: ((b - a) / (b + a)) as f32,
        }
    }

    /// Draws the frame of ctx onto pm with the text engine te. top and bottom are the vertical range, scale the scale, and log the text record.
    pub fn draw(
        &self,
        te: &TextEngine,
        pm: &mut Pixmap,
        ctx: &DrawCtx,
        (top, bottom): (f32, f32),
        scale: f32,
        log: &mut Vec<TextBox>,
    ) {
        let w = ctx.size.0 as f32;
        let c = &ctx.theme.color;
        let panel = mix(c.bg, c.muted, 0.25);
        let cx = w * 0.5;
        let cy = (top + bottom) * 0.5;
        let (start, end) = ctx.span;
        let finish = start + (end - start) * 0.82;
        let u = prog(ctx.t, start, finish);
        let pt = |x: f32, y: f32| (cx + x * scale, cy + y * scale);
        let line = |pm: &mut Pixmap, a: (f32, f32), b: (f32, f32), width: f32, color| {
            let mut pb = PathBuilder::new();
            pb.move_to(a.0, a.1);
            pb.line_to(b.0, b.1);
            if let Some(p) = pb.finish() {
                let stroke = Stroke {
                    width: width * scale,
                    line_cap: LineCap::Round,
                    ..Stroke::default()
                };
                pm.stroke_path(
                    &p,
                    &solid_paint(color),
                    &stroke,
                    Transform::identity(),
                    None,
                );
            }
        };
        let box_at = |pm: &mut Pixmap, x, y, w, h, radius, col| {
            let (x, y) = pt(x, y);
            if let Some(p) = rounded_rect(x, y, w * scale, h * scale, radius * scale) {
                pm.fill_path(
                    &p,
                    &solid_paint(col),
                    FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        };
        let circle = |pm: &mut Pixmap, x, y, radius: f32, col| {
            let (x, y) = pt(x, y);
            if let Some(p) = PathBuilder::from_circle(x, y, radius * scale) {
                pm.fill_path(
                    &p,
                    &solid_paint(col),
                    FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        };
        let ring = |pm: &mut Pixmap, x: f32, y: f32, radius: f32, width: f32| {
            let (x, y) = pt(x, y);
            if let Some(p) = PathBuilder::from_circle(x, y, radius * scale) {
                pm.stroke_path(
                    &p,
                    &solid_paint(c.accent),
                    &Stroke {
                        width: width * scale,
                        ..Stroke::default()
                    },
                    Transform::identity(),
                    None,
                );
            }
        };
        match self {
            Self::Countdown(style, pages) => {
                let start = pages.len() - 1;
                let elapsed = start as f32 * u;
                let n = start.saturating_sub(elapsed.floor() as usize);
                let page = &pages[n];
                match style {
                    CountdownStyle::Calendar => {
                        box_at(pm, -148.0, -126.0, 296.0, 264.0, 22.0, panel);
                        box_at(pm, -148.0, -126.0, 296.0, 66.0, 18.0, c.accent);
                        for x in [-86.0, 86.0] {
                            line(pm, pt(x, -145.0), pt(x, -106.0), 12.0, c.ink);
                        }
                        let turn = ease(((elapsed.fract() - 0.76) / 0.24).clamp(0.0, 1.0));
                        let (_, y) = pt(0.0, 32.0 - 42.0 * turn);
                        log.push(te.draw(
                            pm,
                            page,
                            cx,
                            y - page.height / 2.0,
                            Align::Center,
                            1.0 - turn * 0.94,
                            0.0,
                        ));
                    }
                    CountdownStyle::CalendarGrid => {
                        let rows = pages.len().div_ceil(7);
                        let grid_top = -(rows as f32 * 58.0) / 2.0;
                        box_at(
                            pm,
                            -224.0,
                            grid_top - 35.0,
                            448.0,
                            rows as f32 * 58.0 + 50.0,
                            16.0,
                            panel,
                        );
                        box_at(pm, -224.0, grid_top - 35.0, 448.0, 28.0, 12.0, c.accent);
                        for (i, day) in pages.iter().enumerate() {
                            let x = (i % 7) as f32 * 60.0 - 180.0;
                            let y = grid_top + (i / 7) as f32 * 58.0 + 29.0;
                            let (tx, ty) = pt(x, y);
                            log.push(te.draw(
                                pm,
                                day,
                                tx,
                                ty - day.height * 0.5,
                                Align::Center,
                                1.0,
                                0.0,
                            ));
                            if i < start && elapsed >= (i + 1) as f32 {
                                line(
                                    pm,
                                    pt(x - 17.0, y - 17.0),
                                    pt(x + 17.0, y + 17.0),
                                    4.0,
                                    c.accent,
                                );
                                line(
                                    pm,
                                    pt(x - 17.0, y + 17.0),
                                    pt(x + 17.0, y - 17.0),
                                    4.0,
                                    c.accent,
                                );
                            } else if i == start && u >= 1.0 {
                                ring(pm, x, y, 25.0, 4.0);
                            }
                        }
                    }
                    CountdownStyle::Clock => {
                        circle(pm, 0.0, -34.0, 115.0, panel);
                        for i in 0..12 {
                            let a = i as f32 * std::f32::consts::TAU / 12.0;
                            line(
                                pm,
                                pt(a.sin() * 97.0, -34.0 - a.cos() * 97.0),
                                pt(a.sin() * 105.0, -34.0 - a.cos() * 105.0),
                                4.0,
                                c.ink,
                            );
                        }
                        let angle = u * std::f32::consts::TAU;
                        line(
                            pm,
                            pt(0.0, -34.0),
                            pt(angle.sin() * 80.0, -34.0 - angle.cos() * 80.0),
                            8.0,
                            c.accent,
                        );
                        circle(pm, 0.0, -34.0, 8.0, c.accent);
                        let (_, y) = pt(0.0, 81.0);
                        log.push(te.draw(pm, page, cx, y, Align::Center, 1.0, 0.0));
                        if u >= 1.0 {
                            let stamp = ease(prog(ctx.t, finish, finish + (end - finish) * 0.45));
                            let x = 118.0 + 22.0 * (1.0 - stamp);
                            let y = 35.0 - 22.0 * (1.0 - stamp);
                            circle(pm, x, y, 32.0, c.bg);
                            ring(pm, x, y, 30.0, 5.0);
                            line(pm, pt(x - 13.0, y), pt(x - 4.0, y + 9.0), 5.0, c.accent);
                            line(
                                pm,
                                pt(x - 4.0, y + 9.0),
                                pt(x + 14.0, y - 10.0),
                                5.0,
                                c.accent,
                            );
                        }
                    }
                }
            }
            Self::Balance { left, right, tilt } => {
                let angle = (tilt * 0.30 * ease(u)).clamp(-0.30, 0.30);
                let dx = 222.0 * angle.cos();
                let dy = 222.0 * angle.sin();
                let beam = -66.0;
                let center = pt(0.0, beam);
                line(pm, center, pt(0.0, 143.0), 12.0, c.muted);
                box_at(pm, -102.0, 139.0, 204.0, 18.0, 9.0, c.muted);
                line(pm, pt(-dx, beam - dy), pt(dx, beam + dy), 12.0, c.accent);
                circle(pm, 0.0, beam, 13.0, c.ink);
                for (x, y, label) in [(-dx, beam - dy, left), (dx, beam + dy, right)] {
                    line(pm, pt(x, y), pt(x - 91.0, y + 91.0), 4.0, c.muted);
                    line(pm, pt(x, y), pt(x + 91.0, y + 91.0), 4.0, c.muted);
                    let (tx, ty) = pt(x, y + 89.0);
                    let half = 116.0 * scale;
                    if let Some(pan) = rounded_rect(
                        tx - half,
                        ty,
                        half * 2.0,
                        label.height + 30.0 * scale,
                        13.0 * scale,
                    ) {
                        pm.fill_path(
                            &pan,
                            &solid_paint(panel),
                            FillRule::Winding,
                            Transform::identity(),
                            None,
                        );
                    }
                    log.push(te.draw(pm, label, tx, ty + 15.0 * scale, Align::Center, 1.0, 0.0));
                }
            }
        }
    }
}
