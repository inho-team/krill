use serde::Deserialize;
use tiny_skia::{FillRule, PathBuilder, Pixmap, Transform};
use vengine_core::draw::{rounded_rect, solid_paint, with_alpha};
use vengine_core::effects::{ease, prog};
use vengine_core::{TextBox, TimeRef};
use vengine_text::{Align, Layout, TextEngine, Weight};

use crate::prep::{Prep, resolve};
use crate::spec::{px40, receipt_w};

/// 한 장에 찍는 항목 수 상한
pub(crate) const MAX_ROWS: usize = 8;
/// 한 줄이 찍히는 시간과 새 줄 강조가 옅어지는 시간(초)
const PRINT: f32 = 0.45;
const FLASH: f32 = 1.4;
/// 종이·글자·보조 글자·점선·강조색. 종이는 테마와 관계없이 밝다.
const PAPER: [u8; 4] = [0xFF, 0xFD, 0xF4, 255];
const INK: [u8; 4] = [0x22, 0x33, 0x3B, 255];
const SUB: [u8; 4] = [0x49, 0x56, 0x5B, 255];
const RULE: [u8; 4] = [0xB4, 0xB6, 0xAA, 255];
const MARK: [u8; 4] = [0xFF, 0xCA, 0x3C, 255];
const MARK_ALPHA: f32 = 0.52;
const TEETH: usize = 24;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RowSpec {
    pub(crate) label: String,
    pub(crate) value: String,
    pub(crate) at: TimeRef,
    /// 합계 줄: 굵은 글자와 굵은 윗줄
    #[serde(default)]
    pub(crate) strong: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ReceiptSpec {
    pub(crate) title: String,
    #[serde(default)]
    pub(crate) subtitle: Option<String>,
    pub(crate) rows: Vec<RowSpec>,
    pub(crate) x: f32,
    pub(crate) y: f32,
    #[serde(default = "receipt_w")]
    pub(crate) w: f32,
    #[serde(default = "px40")]
    pub(crate) px: f32,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

pub(crate) fn errors(s: &ReceiptSpec) -> Vec<String> {
    let mut out = Vec::new();
    if s.title.trim().is_empty() {
        out.push("title이 비어 있습니다".into());
    }
    if s.rows.is_empty() || s.rows.len() > MAX_ROWS {
        out.push(format!(
            "rows는 1–{MAX_ROWS}개여야 합니다({}개)",
            s.rows.len()
        ));
    }
    for (i, r) in s.rows.iter().enumerate() {
        if r.label.trim().is_empty() || r.value.trim().is_empty() {
            out.push(format!("rows[{i}]의 label과 value를 모두 적어야 합니다"));
        }
    }
    if !(s.w > 0.0 && s.w <= 1.0) {
        out.push(format!("w {}는 0보다 크고 1 이하여야 합니다", s.w));
    }
    out
}

struct Row {
    at: f32,
    strong: bool,
    label: Layout,
    value: Layout,
}

pub(crate) struct Receipt {
    x: f32,
    y: f32,
    w: f32,
    pad: f32,
    /// 첫 항목 위까지의 높이, 항목 한 줄의 높이, 마지막 항목 아래 여백
    head: f32,
    pitch: f32,
    foot: f32,
    title: Layout,
    subtitle: Option<Layout>,
    rows: Vec<Row>,
}

impl Receipt {
    pub(crate) fn new(p: &Prep, s: &ReceiptSpec, at: f32) -> Result<Self, String> {
        let g = p.g;
        let (x, y) = g.pt(s.x, s.y);
        let w = s.w * g.vw;
        let px = g.vpx(s.px);
        let pad = px;
        let inner = w - 2.0 * pad;
        let one_line = |text: &str, px: f32, weight: Weight, color: [u8; 4]| {
            p.layout(text, px, weight, color, 1.0e6)
        };
        let fits = |what: String, width: f32| {
            if width <= inner {
                Ok(())
            } else {
                Err(format!(
                    "{what} 글자({width:.0}px)가 종이 안쪽 폭({inner:.0}px)을 넘는다. w를 키우거나 px·글자 수를 줄인다"
                ))
            }
        };
        let title = one_line(&s.title, px * 1.25, Weight::ExtraBold, INK);
        fits("title".into(), title.width)?;
        let subtitle = s
            .subtitle
            .as_deref()
            .filter(|t| !t.trim().is_empty())
            .map(|t| {
                one_line(
                    t,
                    (px * 0.75).max(g.vpx(crate::MIN_PX)),
                    Weight::Medium,
                    SUB,
                )
            });
        if let Some(l) = &subtitle {
            fits("subtitle".into(), l.width)?;
        }
        let mut rows = Vec::new();
        let mut last = at;
        for (i, r) in s.rows.iter().enumerate() {
            let (t, _) = resolve(p.tl, &r.at, None)?;
            if t < last {
                return Err(format!(
                    "rows[{i}].at({t:.2}초)은 앞 항목이나 영수증이 나오는 시각({last:.2}초)보다 빠를 수 없다"
                ));
            }
            last = t;
            let weight = if r.strong {
                Weight::ExtraBold
            } else {
                Weight::Bold
            };
            let (label, value) = (
                one_line(&r.label, px, weight, INK),
                one_line(&r.value, px, weight, INK),
            );
            fits(format!("rows[{i}]"), label.width + px * 0.5 + value.width)?;
            rows.push(Row {
                at: t,
                strong: r.strong,
                label,
                value,
            });
        }
        let head =
            pad + title.height + subtitle.as_ref().map_or(0.0, |l| px * 0.15 + l.height) + px * 0.5;
        Ok(Receipt {
            x,
            y,
            w,
            pad,
            head,
            pitch: px * 1.9,
            foot: px * 0.6,
            title,
            subtitle,
            rows,
        })
    }

    /// 시각 `t`에 줄마다 펴진 정도(0–1)
    fn printed(&self, t: f32) -> impl Iterator<Item = f32> + '_ {
        self.rows
            .iter()
            .map(move |r| ease(prog(t, r.at, r.at + PRINT)))
    }

    pub(crate) fn draw(
        &self,
        te: &TextEngine,
        pm: &mut Pixmap,
        t: f32,
        a: f32,
        push: &mut dyn FnMut(TextBox),
    ) {
        let h = self.head + self.printed(t).sum::<f32>() * self.pitch + self.foot;
        let fill = |pm: &mut Pixmap, x: f32, y: f32, w: f32, h: f32, color: [u8; 4], alpha: f32| {
            if let Some(path) = rounded_rect(x, y, w, h, 0.0) {
                pm.fill_path(
                    &path,
                    &solid_paint(with_alpha(color, alpha)),
                    FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        };
        let mut b = PathBuilder::new();
        let (r, bottom, tooth) = (self.x + self.w, self.y + h, self.w / TEETH as f32);
        b.move_to(self.x, self.y);
        b.line_to(r, self.y);
        b.line_to(r, bottom);
        for i in 0..TEETH {
            b.line_to(r - (i as f32 + 0.5) * tooth, bottom + tooth * 0.7);
            b.line_to(r - (i as f32 + 1.0) * tooth, bottom);
        }
        b.close();
        if let Some(path) = b.finish() {
            pm.fill_path(
                &path,
                &solid_paint(with_alpha(PAPER, a)),
                FillRule::Winding,
                Transform::identity(),
                None,
            );
        }
        let (px, mid) = (self.pitch / 1.9, self.x + self.w / 2.0);
        push(te.draw(
            pm,
            &self.title,
            mid,
            self.y + self.pad,
            Align::Center,
            a,
            0.0,
        ));
        if let Some(l) = &self.subtitle {
            push(te.draw(
                pm,
                l,
                mid,
                self.y + self.pad + self.title.height + px * 0.15,
                Align::Center,
                a,
                0.0,
            ));
        }
        let mut y = self.y + self.head;
        for (row, k) in self.rows.iter().zip(self.printed(t)) {
            if k <= 0.0 {
                break;
            }
            let (left, right) = (self.x + self.pad, self.x + self.w - self.pad);
            let glow = 1.0 - prog(t, row.at, row.at + FLASH);
            fill(
                pm,
                self.x + self.pad * 0.5,
                y + px * 0.15,
                (self.w - self.pad) * k,
                self.pitch * k - px * 0.15,
                MARK,
                a * MARK_ALPHA * glow,
            );
            if row.strong {
                fill(pm, left, y, right - left, (px * 0.09).max(2.0), INK, a * k);
            } else {
                let dash = px * 0.35;
                let mut dx = left;
                while dx < right {
                    fill(
                        pm,
                        dx,
                        y,
                        dash.min(right - dx),
                        (px * 0.06).max(1.5),
                        RULE,
                        a * k,
                    );
                    dx += dash * 1.8;
                }
            }
            let ink = a * prog(k, 0.75, 1.0);
            if ink > 0.0 {
                let ty = y + (self.pitch * k - row.label.height) / 2.0 + px * 0.05;
                push(te.draw(pm, &row.label, left, ty, Align::Left, ink, 0.0));
                push(te.draw(pm, &row.value, right, ty, Align::Right, ink, 0.0));
            }
            y += self.pitch * k;
        }
    }
}
