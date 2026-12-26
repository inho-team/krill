use serde::Deserialize;
use tiny_skia::{FillRule, LineCap, PathBuilder, Pixmap, Stroke, Transform};
use vengine_core::draw::{rounded_rect, solid_paint, with_alpha};
use vengine_core::{TextBox, TimeRef};
use vengine_text::{Align, Layout, TextEngine, Weight};

use crate::prep::{FADE_IN, Prep, resolve};
use crate::spec::{TYPE_CPS, px52, search_w};

/// Erasing speed (multiple of the typing speed)
const ERASE: f32 = 2.0;
/// The search box has dark text on a bright background regardless of the theme.
const FACE: [u8; 4] = [0xFF, 0xFF, 0xFF, 255];
const EDGE: [u8; 4] = [0xC4, 0xC9, 0xD1, 255];
const INK: [u8; 4] = [0x1F, 0x29, 0x37, 255];
const ICON: [u8; 4] = [0x5B, 0x64, 0x72, 255];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct NextSpec {
    pub(crate) text: String,
    pub(crate) at: TimeRef,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SearchSpec {
    pub(crate) text: String,
    /// Search text typed next, after erasing the previous one from `at`
    #[serde(default)]
    pub(crate) next: Option<NextSpec>,
    pub(crate) x: f32,
    pub(crate) y: f32,
    #[serde(default = "search_w")]
    pub(crate) w: f32,
    #[serde(default = "px52")]
    pub(crate) px: f32,
    #[serde(default)]
    pub(crate) cps: Option<f32>,
    pub(crate) at: TimeRef,
    #[serde(default)]
    pub(crate) until: Option<TimeRef>,
    #[serde(default)]
    pub(crate) dur: Option<f32>,
}

pub(crate) fn errors(s: &SearchSpec) -> Vec<String> {
    let mut out = Vec::new();
    if s.text.trim().is_empty() {
        out.push("text is empty".into());
    }
    if s.next.as_ref().is_some_and(|n| n.text.trim().is_empty()) {
        out.push("next.text is empty".into());
    }
    if !(s.w > 0.0 && s.w <= 1.0) {
        out.push(format!("w {} must be greater than 0 and at most 1", s.w));
    }
    out
}

pub(crate) struct Search {
    x: f32,
    y: f32,
    w: f32,
    px: f32,
    cps: f32,
    /// Time when the first character starts to be typed
    start: f32,
    /// `[n]` is the first n characters
    first: Vec<Layout>,
    next: Option<(f32, Vec<Layout>)>,
}

impl Search {
    pub(crate) fn new(p: &Prep, s: &SearchSpec, at: f32) -> Result<Self, String> {
        let g = p.g;
        let (x, y) = g.pt(s.x, s.y);
        let (w, px) = (s.w * g.vw, g.vpx(s.px));
        let cps = s.cps.unwrap_or(TYPE_CPS);
        let room = w - text_left(px) - px * 0.9;
        let prefixes = |text: &str| {
            let chars: Vec<char> = text.trim().chars().collect();
            let all: Vec<Layout> = (0..=chars.len())
                .map(|n| {
                    p.layout(
                        &chars[..n].iter().collect::<String>(),
                        px,
                        Weight::Bold,
                        INK,
                        1.0e6,
                    )
                })
                .collect();
            let width = all.last().map_or(0.0, |l| l.width);
            if width > room {
                return Err(format!(
                    "search text \"{text}\" ({width:.0}px) is wider than the inner width of the search box ({room:.0}px). Increase w or reduce px or the text length"
                ));
            }
            Ok(all)
        };
        let first = prefixes(&s.text)?;
        let start = at + s.dur.unwrap_or(FADE_IN);
        let typed = start + (first.len() - 1) as f32 / cps;
        let next = match &s.next {
            Some(n) => {
                let (t, _) = resolve(p.tl, &n.at, None)?;
                if t < typed {
                    return Err(format!(
                        "next.at ({t:.2}s) must come after the previous search text is fully typed ({typed:.2}s)"
                    ));
                }
                Some((t, prefixes(&n.text)?))
            }
            None => None,
        };
        Ok(Search {
            x,
            y,
            w,
            px,
            cps,
            start,
            first,
            next,
        })
    }

    /// The text visible at time `t` and whether it is being typed or erased
    fn state(&self, t: f32) -> (&Layout, bool) {
        let count = |from: f32, cps: f32| ((t - from) * cps + 1e-3).floor().max(0.0) as usize;
        let typing = |list: &'_ [Layout], n: usize| (n.min(list.len() - 1), n < list.len() - 1);
        if let Some((at, next)) = self.next.as_ref().filter(|(at, _)| t >= *at) {
            let len = self.first.len() - 1;
            let gone = count(*at, self.cps * ERASE);
            if gone < len {
                return (&self.first[len - gone], true);
            }
            let (n, busy) = typing(next, count(at + len as f32 / (self.cps * ERASE), self.cps));
            return (&next[n], busy);
        }
        let (n, busy) = typing(&self.first, count(self.start, self.cps));
        (&self.first[n], busy && t >= self.start)
    }

    pub(crate) fn draw(
        &self,
        te: &TextEngine,
        pm: &mut Pixmap,
        t: f32,
        a: f32,
        push: &mut dyn FnMut(TextBox),
    ) {
        let (px, h) = (self.px, self.px * 1.9);
        let id = Transform::identity();
        if let Some(path) = rounded_rect(self.x, self.y, self.w, h, h / 2.0) {
            pm.fill_path(
                &path,
                &solid_paint(with_alpha(FACE, a)),
                FillRule::Winding,
                id,
                None,
            );
            pm.stroke_path(
                &path,
                &solid_paint(with_alpha(EDGE, a)),
                &Stroke {
                    width: (px * 0.06).max(2.0),
                    ..Stroke::default()
                },
                id,
                None,
            );
        }
        let (cx, cy, r) = (self.x + px * 1.1, self.y + h * 0.47, px * 0.3);
        let mut b = PathBuilder::new();
        b.push_circle(cx, cy, r);
        b.move_to(cx + r * 0.72, cy + r * 0.72);
        b.line_to(cx + r * 1.6, cy + r * 1.6);
        if let Some(path) = b.finish() {
            let pen = Stroke {
                width: (px * 0.11).max(2.5),
                line_cap: LineCap::Round,
                ..Stroke::default()
            };
            pm.stroke_path(&path, &solid_paint(with_alpha(ICON, a)), &pen, id, None);
        }
        let (text, busy) = self.state(t);
        let left = self.x + text_left(px);
        if text.width > 0.0 {
            push(te.draw(
                pm,
                text,
                left,
                self.y + (h - text.height) / 2.0,
                Align::Left,
                a,
                0.0,
            ));
        }
        if busy || (t - self.start).rem_euclid(1.0) < 0.5 {
            let gap = if text.width > 0.0 { px * 0.08 } else { 0.0 };
            if let Some(path) = rounded_rect(
                left + text.width + gap,
                self.y + h * 0.24,
                (px * 0.06).max(2.0),
                h * 0.52,
                0.0,
            ) {
                pm.fill_path(
                    &path,
                    &solid_paint(with_alpha(INK, a)),
                    FillRule::Winding,
                    id,
                    None,
                );
            }
        }
    }
}

/// From the left edge of the search box to the text (space for the magnifier)
fn text_left(px: f32) -> f32 {
    px * 2.0
}
