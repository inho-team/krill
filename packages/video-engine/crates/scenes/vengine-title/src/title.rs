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

/// 글자 좌우 여백: 세로 화면(9:16)은 80px, 가로 화면은 120px
/// (분할 화면 패널처럼 폭 900px 미만인 작은 캔버스는 48px)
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
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        let body = serde_json::from_value(s.body.clone())
            .map_err(|e| Error::Scene(format!("title 장면: {e}")))?;
        Ok(Title {
            body,
            prepared: None,
        })
    }
}

impl SceneRenderer for Title {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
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

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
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

/// 인용 카드(`card.quote`): 인용문, 말한 이, 출처
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct QuoteBody {
    text: String,
    #[serde(default)]
    by: Option<String>,
    #[serde(default)]
    source: Option<String>,
}

/// 인용 카드 글자 크기(px): 따옴표, 인용문(줄이 많으면 QUOTE_MIN_PX까지 줄인다), 말한 이, 출처
const MARK_PX: f32 = 180.0;
const QUOTE_PX: f32 = 60.0;
const QUOTE_MIN_PX: f32 = 44.0;
const QUOTE_MAX_LINES: usize = 5;
/// 작은 캔버스(분할 화면 패널)에서 인용 블록이 자리를 넘칠 때 줄일 수 있는 최소 크기
const QUOTE_FIT_MIN_PX: f32 = 32.0;
const BY_PX: f32 = 38.0;
const SOURCE_PX: f32 = 30.0;
/// 인용문 왼쪽 강조 막대 폭과 글자까지 간격
const BAR_W: f32 = 8.0;
const BAR_GAP: f32 = 36.0;

/// card 본문 검사: `quote`가 있으면 `text`가 있어야 하고 모르는 필드는 오류.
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
        return Err("quote.text에 인용문이 필요합니다".into());
    }
    if body.get("countdown").is_some()
        && card
            .countdown
            .as_ref()
            .is_none_or(|c| !(1..=99).contains(&c.start))
    {
        return Err("countdown.start는 1~99의 정수여야 합니다".into());
    }
    if card
        .countdown
        .as_ref()
        .is_some_and(|c| matches!(c.style, CountdownStyle::CalendarGrid) && c.start > 30)
    {
        return Err("calendar_grid에서는 countdown.start를 1~30으로 지정합니다".into());
    }
    if body.get("balance").is_some() {
        let b = card
            .balance
            .as_ref()
            .ok_or("balance에 left와 right 항목이 필요합니다")?;
        for (name, item) in [("left", &b.left), ("right", &b.right)] {
            if item.label.trim().is_empty() || item.label.chars().count() > 24 {
                return Err(format!("balance.{name}.label은 1~24자여야 합니다"));
            }
            if !item.weight.is_finite() || item.weight < 0.0 {
                return Err(format!(
                    "balance.{name}.weight는 유한한 0 이상의 수여야 합니다"
                ));
            }
        }
        if b.left.weight == 0.0 && b.right.weight == 0.0 {
            return Err("balance의 두 무게를 모두 0으로 지정할 수 없습니다".into());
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
        return Err("quote, countdown, balance 중 하나만 지정할 수 있습니다".into());
    }
    Ok(card)
}

struct QuoteReady {
    mark: Layout,
    /// 따옴표 글자 크기(인용문을 줄이면 같은 비율로 줄인다)
    mark_px: f32,
    text: Layout,
    by: Option<Layout>,
    source: Option<Layout>,
    accent: [u8; 4],
}

/// 테마 배경색(또는 흐린 `backdrop`) 위에 선택적 제목만 두는 카드(도입·문구 카드용). `quote`가 있으면 인용 카드.
pub struct Card {
    scene: Scene,
    backdrop: Option<vengine_backdrop::Backdrop>,
    body: CardBody,
    prepared: Option<(Arc<TextEngine>, Option<Layout>)>,
    quote: Option<QuoteReady>,
    effect: Option<(Effect, f32, f32)>,
}

impl Card {
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        let body = check_card_body(&s.body).map_err(|e| Error::Scene(format!("card 장면: {e}")))?;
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
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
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
                "card 장면: 제목 아래에 효과를 그릴 공간이 없습니다".into(),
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

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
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

/// 인용 블록을 놓을 수 있는 아래 끝(자막 자리 위)
fn quote_bottom(size: (u32, u32)) -> f32 {
    let (w, h) = (size.0 as f32, size.1 as f32);
    if w < h { h * 0.62 - 150.0 } else { h - 260.0 }
}

/// 인용 카드 배치: 자막 자리(16:9 아래 260px, 9:16 화면 62% 지점 ±150px) 위 영역의 세로 가운데에
/// 따옴표 → (강조 막대 + 인용문) → 말한 이 → 출처를 쌓는다. 장면 시작부터 0.5초 동안 떠오르고, 말한 이·출처는 0.3초 늦게.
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
