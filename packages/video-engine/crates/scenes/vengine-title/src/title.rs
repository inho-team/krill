mod signed;
#[cfg(test)]
mod tests;

pub use signed::Signed;

use crate::card_effects::{Balance, Countdown, CountdownStyle, Effect};

use std::path::Path;
use std::sync::Arc;

use serde::Deserialize;
use tiny_skia::{Color, IntSize, Paint, PathBuilder, Pixmap, PixmapPaint, Transform};
use vengine_core::effects::ease;
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox};
use vengine_text::{Align, Layout, Run, TextEngine, Weight, color, engine_for};

pub type Result<T> = std::result::Result<T, Error>;

pub(crate) fn run(text: &str, c: [u8; 4]) -> Vec<Run> {
    vec![Run {
        text: text.to_string(),
        color: c,
    }]
}

#[derive(Deserialize)]
struct TitleBody {
    text: String,
    #[serde(default)]
    subtitle: Option<String>,
}

pub struct Title {
    body: TitleBody,
    prepared: Option<(Arc<TextEngine>, Layout, Option<Layout>)>,
}

/// Left and right text margins: 80px on portrait screens (9:16), 120px on landscape
/// (48px on small canvases under 900px wide, such as split-screen panels)
fn margin(size: (u32, u32)) -> f32 {
    if size.0 < 900 {
        48.0
    } else if size.0 < size.1 {
        80.0
    } else {
        120.0
    }
}

impl Title {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        let body = serde_json::from_value(s.body.clone())
            .map_err(|e| Error::Scene(format!("title scene: {e}")))?;
        Ok(Title {
            body,
            prepared: None,
        })
    }
}

impl SceneRenderer for Title {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let te = engine_for(ctx.theme)?;
        let maxw = ctx.size.0 as f32 - 2.0 * margin(ctx.size);
        let main = te.layout(
            &run(&self.body.text, ctx.theme.color.ink),
            72.0,
            Weight::ExtraBold,
            maxw,
        );
        let sub = self
            .body
            .subtitle
            .as_ref()
            .map(|s| te.layout(&run(s, ctx.theme.color.muted), 36.0, Weight::Medium, maxw));
        self.prepared = Some((te, main, sub));
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        pm.fill(color(ctx.theme.color.bg));
        let Some((te, main, sub)) = &self.prepared else {
            return;
        };
        let alpha = ((ctx.t - ctx.span.0) / 0.5).clamp(0.0, 1.0);
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let gap = 24.0;
        let total = main.height + sub.as_ref().map_or(0.0, |s| gap + s.height);
        let y = (h - total) / 2.0;
        log.push(te.draw(pm, main, w / 2.0, y, Align::Center, alpha, 0.0));
        if let Some(s) = sub {
            log.push(te.draw(
                pm,
                s,
                w / 2.0,
                y + main.height + gap,
                Align::Center,
                alpha,
                0.0,
            ));
        }
    }
}

struct CardBody {
    heading: Option<String>,
    quote: Option<QuoteBody>,
    countdown: Option<Countdown>,
    balance: Option<Balance>,
}

/// Quote card (`card.quote`): the quote, who said it, the source
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QuoteBody {
    text: String,
    #[serde(default)]
    by: Option<String>,
    #[serde(default)]
    source: Option<String>,
}

/// Font sizes of the quote card (px): quotation mark, quote (shrinks down to QUOTE_MIN_PX when there are many lines), speaker, source
const MARK_PX: f32 = 180.0;
const QUOTE_PX: f32 = 60.0;
const QUOTE_MIN_PX: f32 = 44.0;
const QUOTE_MAX_LINES: usize = 5;
/// Smallest size allowed when the quote block does not fit on a small canvas (split-screen panels)
const QUOTE_FIT_MIN_PX: f32 = 32.0;
const BY_PX: f32 = 38.0;
const SOURCE_PX: f32 = 30.0;
/// Width of the accent bar left of the quote and the gap to the text
const BAR_W: f32 = 8.0;
const BAR_GAP: f32 = 36.0;

/// Checks a card body: `quote` needs `text`, and unknown fields are errors.
pub fn validate_card_body(body: &serde_json::Value) -> Vec<String> {
    let mut errors = vengine_backdrop::validate(body);
    errors.extend(check_card_body(body).err());
    errors
}

fn check_card_body(body: &serde_json::Value) -> std::result::Result<CardBody, String> {
    let invalid = |key, e| format!("{key}: {e}");
    let card = CardBody {
        heading: body
            .get("heading")
            .map(|v| serde_json::from_value(v.clone()).map_err(|e| invalid("heading", e)))
            .transpose()?
            .flatten(),
        quote: body
            .get("quote")
            .map(|v| serde_json::from_value(v.clone()).map_err(|e| invalid("quote", e)))
            .transpose()?,
        countdown: body
            .get("countdown")
            .map(|v| serde_json::from_value(v.clone()).map_err(|e| invalid("countdown", e)))
            .transpose()?,
        balance: body
            .get("balance")
            .map(|v| serde_json::from_value(v.clone()).map_err(|e| invalid("balance", e)))
            .transpose()?,
    };
    if body.get("quote").is_some() && card.quote.as_ref().is_none_or(|q| q.text.trim().is_empty()) {
        return Err("quote.text needs the quote".into());
    }
    if body.get("countdown").is_some()
        && card
            .countdown
            .as_ref()
            .is_none_or(|c| !(1..=99).contains(&c.start))
    {
        return Err("countdown.start must be an integer from 1 to 99".into());
    }
    if card
        .countdown
        .as_ref()
        .is_some_and(|c| matches!(c.style, CountdownStyle::CalendarGrid) && c.start > 30)
    {
        return Err("with calendar_grid, countdown.start must be 1 to 30".into());
    }
    if body.get("balance").is_some() {
        let b = card
            .balance
            .as_ref()
            .ok_or("balance needs left and right items")?;
        for (name, item) in [("left", &b.left), ("right", &b.right)] {
            if item.label.trim().is_empty() || item.label.chars().count() > 24 {
                return Err(format!("balance.{name}.label must be 1 to 24 characters"));
            }
            if !item.weight.is_finite() || item.weight < 0.0 {
                return Err(format!(
                    "balance.{name}.weight must be a finite number of at least 0"
                ));
            }
        }
        if b.left.weight == 0.0 && b.right.weight == 0.0 {
            return Err("both weights of balance cannot be 0".into());
        }
    }
    if [
        card.quote.is_some(),
        card.countdown.is_some(),
        card.balance.is_some(),
    ]
    .into_iter()
    .filter(|x| *x)
    .count()
        > 1
    {
        return Err("only one of quote, countdown and balance can be set".into());
    }
    Ok(card)
}

struct QuoteReady {
    mark: Layout,
    /// Size of the quotation mark (shrinks at the same ratio as the quote)
    mark_px: f32,
    text: Layout,
    by: Option<Layout>,
    source: Option<Layout>,
    accent: [u8; 4],
}

/// A card with only an optional heading on the theme background color (or a blurred `backdrop`), for openings and text cards. A quote card when `quote` is given.
pub struct Card {
    scene: Scene,
    backdrop: Option<vengine_backdrop::Backdrop>,
    body: CardBody,
    prepared: Option<(Arc<TextEngine>, Option<Layout>)>,
    quote: Option<QuoteReady>,
    effect: Option<(Effect, f32, f32)>,
}

impl Card {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        let body =
            check_card_body(&s.body).map_err(|e| Error::Scene(format!("card scene: {e}")))?;
        Ok(Card {
            scene: s.clone(),
            backdrop: None,
            body,
            prepared: None,
            quote: None,
            effect: None,
        })
    }
}

impl SceneRenderer for Card {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let te = engine_for(ctx.theme)?;
        let maxw = ctx.size.0 as f32 - 2.0 * margin(ctx.size);
        let head = self
            .body
            .heading
            .as_ref()
            .map(|h| te.layout(&run(h, ctx.theme.color.ink), 64.0, Weight::Bold, maxw));
        let top = head
            .as_ref()
            .map_or(ctx.size.1 as f32 * 0.08, |h| 120.0 + h.height + 40.0);
        let tall = ctx.size.0 < ctx.size.1;
        let bottom = ctx.size.1 as f32 * if tall { 0.52 } else { 0.74 };
        let scale = ((bottom - top) / 510.0)
            .min(ctx.size.0 as f32 / 800.0)
            .min(1.35);
        if scale <= 0.0 && (self.body.countdown.is_some() || self.body.balance.is_some()) {
            return Err(Error::Scene(
                "card scene: no room to draw the effect below the heading".into(),
            ));
        }
        if let Some(effect) = self
            .body
            .countdown
            .as_ref()
            .map(|c| Effect::countdown(&te, c, ctx.theme.color.ink, scale))
            .or_else(|| {
                self.body
                    .balance
                    .as_ref()
                    .map(|b| Effect::balance(&te, b, ctx.theme.color.ink, scale))
            })
        {
            self.effect = Some((effect, bottom, scale));
        }
        if let Some(q) = &self.body.quote {
            let c = &ctx.theme.color;
            let tw = (maxw - BAR_W - BAR_GAP).min(1400.0);
            let mut px = QUOTE_PX;
            let mut text = te.layout(&run(q.text.trim(), c.ink), px, Weight::Bold, tw);
            while text.lines > QUOTE_MAX_LINES && px > QUOTE_MIN_PX {
                px = (px - 4.0).max(QUOTE_MIN_PX);
                text = te.layout(&run(q.text.trim(), c.ink), px, Weight::Bold, tw);
            }
            let line = |s: &Option<String>, prefix: &str, px: f32, col: [u8; 4], wt: Weight| {
                s.as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| te.layout(&run(&format!("{prefix}{s}"), col), px, wt, tw))
            };
            let mut by = line(&q.by, "— ", BY_PX, c.accent, Weight::Bold);
            let mut source = line(&q.source, "", SOURCE_PX, c.muted, Weight::Medium);
            let top = head.as_ref().map_or(60.0, |h| 120.0 + h.height + 40.0);
            let avail = quote_bottom(ctx.size) - top;
            let block = |k: f32, text: &Layout, by: &Option<Layout>, source: &Option<Layout>| {
                MARK_PX * k * 0.62
                    + text.height
                    + by.as_ref().map_or(0.0, |l| 28.0 * k + l.height)
                    + source.as_ref().map_or(0.0, |l| 8.0 + l.height)
            };
            let mut k = px / QUOTE_PX;
            while block(k, &text, &by, &source) > avail && px > QUOTE_FIT_MIN_PX {
                px = (px - 4.0).max(QUOTE_FIT_MIN_PX);
                k = px / QUOTE_PX;
                text = te.layout(&run(q.text.trim(), c.ink), px, Weight::Bold, tw);
                by = line(&q.by, "— ", (BY_PX * k).max(30.0), c.accent, Weight::Bold);
                source = line(
                    &q.source,
                    "",
                    (SOURCE_PX * k).max(28.0),
                    c.muted,
                    Weight::Medium,
                );
            }
            let k = (px / QUOTE_PX).min(1.0);
            self.quote = Some(QuoteReady {
                mark: te.layout(
                    &run("\u{201C}", c.accent),
                    MARK_PX * k,
                    Weight::ExtraBold,
                    1.0e6,
                ),
                mark_px: MARK_PX * k,
                text,
                by,
                source,
                accent: c.accent,
            });
        }
        self.backdrop = vengine_backdrop::prepare(&self.scene, &self.scene.body, ctx)?;
        self.prepared = Some((te, head));
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        pm.fill(color(ctx.theme.color.bg));
        if let Some(b) = &self.backdrop {
            b.draw(pm, ctx);
        }
        let Some((te, head)) = &self.prepared else {
            return;
        };
        let mut top = if self.effect.is_some() {
            ctx.size.1 as f32 * 0.08
        } else {
            60.0
        };
        if let Some(head) = head {
            log.push(te.draw(pm, head, margin(ctx.size), 120.0, Align::Left, 1.0, 0.0));
            top = 120.0 + head.height + 40.0;
        }
        if let Some(q) = &self.quote {
            draw_quote(te, q, pm, ctx, top, log);
        }
        if let Some((effect, bottom, scale)) = &self.effect {
            effect.draw(te, pm, ctx, (top, *bottom), *scale, log);
        }
    }
}

/// Lowest position for the quote block (above the subtitles)
fn quote_bottom(size: (u32, u32)) -> f32 {
    let (w, h) = (size.0 as f32, size.1 as f32);
    if w < h { h * 0.62 - 150.0 } else { h - 260.0 }
}

/// Quote card layout: in the vertical middle of the area above the subtitles (bottom 260px at 16:9, ±150px around 62% of the screen at 9:16),
/// it stacks the quotation mark → (accent bar + quote) → speaker → source. It rises for 0.5 seconds from the scene start, with the speaker and source 0.3 seconds later.
fn draw_quote(
    te: &TextEngine,
    q: &QuoteReady,
    pm: &mut Pixmap,
    ctx: &DrawCtx,
    top: f32,
    log: &mut Vec<TextBox>,
) {
    let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
    let tall = w < h;
    let bottom = quote_bottom(ctx.size);
    let mark_h = q.mark_px * 0.62;
    let tail_h = q.by.as_ref().map_or(0.0, |l| 28.0 + l.height)
        + q.source.as_ref().map_or(0.0, |l| 8.0 + l.height);
    let total = mark_h + q.text.height + tail_h;
    let y0 = (top + ((bottom - top) - total) / 2.0).max(top);
    let block_w = BAR_W
        + BAR_GAP
        + [Some(&q.text), q.by.as_ref(), q.source.as_ref()]
            .into_iter()
            .flatten()
            .map(|l| l.width)
            .fold(0.0, f32::max);
    let x0 = if tall {
        margin(ctx.size)
    } else {
        ((w - block_w) / 2.0).max(margin(ctx.size))
    };
    let u = ease(((ctx.t - ctx.span.0) / 0.5).clamp(0.0, 1.0));
    let u2 = ease(((ctx.t - ctx.span.0 - 0.3) / 0.5).clamp(0.0, 1.0));
    let rise = 16.0 * (1.0 - u);
    log.push(te.draw(
        pm,
        &q.text,
        x0 + BAR_W + BAR_GAP,
        y0 + mark_h + rise,
        Align::Left,
        u,
        0.0,
    ));
    let mut y = y0 + mark_h + q.text.height;
    if let Some(l) = &q.by {
        y += 28.0;
        log.push(te.draw(pm, l, x0 + BAR_W + BAR_GAP, y + rise, Align::Left, u2, 0.0));
        y += l.height;
    }
    if let Some(l) = &q.source {
        y += 8.0;
        log.push(te.draw(pm, l, x0 + BAR_W + BAR_GAP, y + rise, Align::Left, u2, 0.0));
    }
    if let Some(r) =
        tiny_skia::Rect::from_xywh(x0, y0 + mark_h + rise + 6.0, BAR_W, q.text.height - 12.0)
    {
        let mut p = Paint::default();
        let a = q.accent;
        p.set_color_rgba8(a[0], a[1], a[2], (255.0 * u) as u8);
        pm.fill_rect(r, &p, Transform::identity(), None);
    }
    log.push(te.draw(
        pm,
        &q.mark,
        x0,
        y0 - q.mark_px * 0.18 + rise,
        Align::Left,
        u,
        0.0,
    ));
}
