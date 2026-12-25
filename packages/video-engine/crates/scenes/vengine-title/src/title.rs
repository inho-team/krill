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

/// 첫 장면 앞에 1.6초 시그니처(점 이동 → 로고 정착)를 붙이는 래퍼.
/// 시간표(`Timeline::signature_span`)가 0–1.6초를 시그니처 몫으로 비워 두므로 내레이션·자막과 겹치지 않는다.
pub struct Signed {
    inner: Box<dyn SceneRenderer>,
    logo: Option<Pixmap>,
    name: Option<(Arc<TextEngine>, Layout)>,
    tag: Option<(Arc<TextEngine>, Layout)>,
}

impl Signed {
    /// 렌더러 inner에 채널 서명을 덧붙이는 렌더러를 만든다.
    pub fn new(inner: Box<dyn SceneRenderer>) -> Self {
        Signed {
            inner,
            logo: None,
            name: None,
            tag: None,
        }
    }

    /// `style = "rise"`: 0–0.75초 강조색 지그재그 상승 선이 왼쪽 아래에서 오른쪽 위로 그려지고(끝에 화살촉),
    /// 0.55–1.05초 로고가 떠오르며 선은 옅어진다. 1.0초부터 태그라인이 나타나 1.6초에 정착한다.
    fn draw_rise(&self, pm: &mut Pixmap, ctx: &DrawCtx, u: f32, log: &mut Vec<TextBox>) {
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let s = w.min(h) / 1080.0;
        let pts: [(f32, f32); 7] = [
            (0.0, 1.0),
            (0.22, 0.72),
            (0.34, 0.84),
            (0.52, 0.5),
            (0.64, 0.62),
            (0.82, 0.22),
            (1.0, 0.0),
        ];
        let (bw, bh) = (w.min(h * 1.4) * 0.62, h.min(w) * 0.42);
        let (ox, oy) = ((w - bw) / 2.0, (h - bh) / 2.0);
        let map = |p: (f32, f32)| (ox + p.0 * bw, oy + p.1 * bh);
        let draw_p = ease((u / 0.75).clamp(0.0, 1.0));
        let line_a = 1.0 - ((u - 0.7) / 0.45).clamp(0.0, 1.0) * 0.92;
        let seg: Vec<f32> = pts
            .windows(2)
            .map(|q| {
                let (a, b) = (map(q[0]), map(q[1]));
                ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt()
            })
            .collect();
        let total: f32 = seg.iter().sum();
        let mut left = total * draw_p;
        let mut pb = PathBuilder::new();
        let p0 = map(pts[0]);
        pb.move_to(p0.0, p0.1);
        let mut tip = p0;
        let mut dir = (1.0f32, 0.0f32);
        for (i, l) in seg.iter().enumerate() {
            if left <= 0.0 {
                break;
            }
            let (a, b) = (map(pts[i]), map(pts[i + 1]));
            let k = (left / l).min(1.0);
            tip = (a.0 + (b.0 - a.0) * k, a.1 + (b.1 - a.1) * k);
            dir = ((b.0 - a.0) / l, (b.1 - a.1) / l);
            pb.line_to(tip.0, tip.1);
            left -= l;
        }
        let ac = ctx.theme.color.accent;
        let mut paint = Paint {
            anti_alias: true,
            ..Paint::default()
        };
        paint.set_color(Color::from_rgba8(
            ac[0],
            ac[1],
            ac[2],
            (255.0 * line_a) as u8,
        ));
        if draw_p > 0.0 {
            if let Some(path) = pb.finish() {
                let stroke = tiny_skia::Stroke {
                    width: 14.0 * s,
                    line_cap: tiny_skia::LineCap::Round,
                    line_join: tiny_skia::LineJoin::Round,
                    ..Default::default()
                };
                pm.stroke_path(&path, &paint, &stroke, Transform::identity(), None);
            }
            let (al, aw) = (46.0 * s, 26.0 * s);
            let (nx, ny) = (-dir.1, dir.0);
            let mut ab = PathBuilder::new();
            ab.move_to(tip.0 + dir.0 * al * 0.6, tip.1 + dir.1 * al * 0.6);
            ab.line_to(
                tip.0 - dir.0 * al * 0.4 + nx * aw,
                tip.1 - dir.1 * al * 0.4 + ny * aw,
            );
            ab.line_to(
                tip.0 - dir.0 * al * 0.4 - nx * aw,
                tip.1 - dir.1 * al * 0.4 - ny * aw,
            );
            ab.close();
            if let Some(path) = ab.finish() {
                pm.fill_path(
                    &path,
                    &paint,
                    tiny_skia::FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        }
        let fade = ((u - 0.55) / 0.5).clamp(0.0, 1.0);
        let settle = ease(((u - 0.55) / 1.0).clamp(0.0, 1.0));
        let scale_dy = 16.0 * s * (1.0 - settle);
        let tag_h = self
            .tag
            .as_ref()
            .map(|(_, l)| l.height + 28.0 * s)
            .unwrap_or(0.0);
        if fade > 0.0 {
            if let Some(logo) = &self.logo {
                let paint = PixmapPaint {
                    opacity: fade,
                    ..PixmapPaint::default()
                };
                let x = ((w - logo.width() as f32) / 2.0).round() as i32;
                let y = ((h - logo.height() as f32 - tag_h) / 2.0 + scale_dy).round() as i32;
                pm.draw_pixmap(x, y, logo.as_ref(), &paint, Transform::identity(), None);
                if let Some((te, l)) = &self.tag {
                    let ta = ((u - 1.0) / 0.4).clamp(0.0, 1.0);
                    if ta > 0.0 {
                        let ty = y as f32 + logo.height() as f32 + 28.0 * s;
                        log.push(te.draw(pm, l, w / 2.0, ty, Align::Center, ta, 0.0));
                    }
                }
            } else if let Some((te, l)) = &self.name {
                log.push(te.draw(
                    pm,
                    l,
                    w / 2.0,
                    (h - l.height) / 2.0 + scale_dy,
                    Align::Center,
                    fade,
                    0.0,
                ));
            }
        }
    }
}

impl Signed {
    /// `style = "paper"`: 시그니처 바탕(종이색) 위를 양쪽 책장(조금 어두운 종이, 안쪽 그늘)이 덮고 있다가 0–0.6초에 바깥으로 열린다. 0.2–0.8초 로고가 1.06배에서 제 크기로 자리 잡으며 나타나고, 1.0초부터 태그라인이 나타나 1.6초에 정착한다.
    fn draw_paper(&self, pm: &mut Pixmap, ctx: &DrawCtx, u: f32, log: &mut Vec<TextBox>) {
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let s = w.min(h) / 1080.0;
        let bg = ctx.theme.signature.bg.unwrap_or(ctx.theme.color.bg);
        let fade = ease(((u - 0.2) / 0.6).clamp(0.0, 1.0));
        let zoom = 1.0 + 0.06 * (1.0 - ease(((u - 0.2) / 1.0).clamp(0.0, 1.0)));
        let tag_h = self
            .tag
            .as_ref()
            .map(|(_, l)| l.height + 24.0 * s)
            .unwrap_or(0.0);
        if fade > 0.0 {
            if let Some(logo) = &self.logo {
                let paint = PixmapPaint {
                    opacity: fade,
                    quality: tiny_skia::FilterQuality::Bicubic,
                    ..PixmapPaint::default()
                };
                let (lw, lh) = (logo.width() as f32, logo.height() as f32);
                let (cx, cy) = (w / 2.0, (h - tag_h) / 2.0);
                let tf = Transform::from_row(
                    zoom,
                    0.0,
                    0.0,
                    zoom,
                    cx - lw * zoom / 2.0,
                    cy - lh * zoom / 2.0,
                );
                pm.draw_pixmap(0, 0, logo.as_ref(), &paint, tf, None);
                if let Some((te, l)) = &self.tag {
                    let ta = ((u - 1.0) / 0.4).clamp(0.0, 1.0);
                    if ta > 0.0 {
                        let ty = cy + lh / 2.0 + 24.0 * s - l.height * 0.15;
                        log.push(te.draw(pm, l, w / 2.0, ty, Align::Center, ta, 0.0));
                    }
                }
            } else if let Some((te, l)) = &self.name {
                log.push(te.draw(
                    pm,
                    l,
                    w / 2.0,
                    (h - l.height) / 2.0,
                    Align::Center,
                    fade,
                    0.0,
                ));
            }
        }
        let open = ease((u / 0.6).clamp(0.0, 1.0));
        if open < 1.0 {
            let half = w / 2.0 * (1.0 - open);
            let a = 1.0 - open * 0.35;
            let page = [
                (bg[0] as f32 * 0.9) as u8,
                (bg[1] as f32 * 0.88) as u8,
                (bg[2] as f32 * 0.84) as u8,
            ];
            for (x0, inner) in [(0.0, half), (w - half, w - half)] {
                if half < 1.0 {
                    break;
                }
                if let Some(r) = tiny_skia::Rect::from_xywh(x0, 0.0, half, h) {
                    let mut p = Paint::default();
                    p.set_color(Color::from_rgba8(
                        page[0],
                        page[1],
                        page[2],
                        (255.0 * a) as u8,
                    ));
                    pm.fill_rect(r, &p, Transform::identity(), None);
                }
                let sw = (28.0 * s).min(half);
                let sx = if x0 == 0.0 { inner - sw } else { inner };
                if let Some(r) = tiny_skia::Rect::from_xywh(sx, 0.0, sw, h) {
                    let mut p = Paint::default();
                    p.set_color(Color::from_rgba8(0, 0, 0, (60.0 * a) as u8));
                    pm.fill_rect(r, &p, Transform::identity(), None);
                }
            }
        }
    }
}

fn load_logo(path: &Path, size: (u32, u32), big: bool) -> Result<Pixmap> {
    let img =
        image::open(path).map_err(|e| Error::Scene(format!("로고 {}: {e}", path.display())))?;
    let (fw, fh) = if big { (0.6, 0.62) } else { (0.5, 0.3) };
    let (mw, mh) = ((size.0 as f32 * fw) as u32, (size.1 as f32 * fh) as u32);
    let img = img
        .resize(mw, mh, image::imageops::FilterType::Lanczos3)
        .to_rgba8();
    let (w, h) = img.dimensions();
    let mut data = img.into_raw();
    for p in data.chunks_mut(4) {
        let a = p[3] as u32;
        for c in &mut p[..3] {
            *c = ((*c as u32 * a + 127) / 255) as u8;
        }
    }
    Pixmap::from_vec(
        data,
        IntSize::from_wh(w, h).ok_or_else(|| Error::Scene("로고 크기 0".into()))?,
    )
    .ok_or_else(|| Error::Scene("로고 픽셀 변환 실패".into()))
}

impl SceneRenderer for Signed {
    fn failure(&self) -> Option<String> {
        self.inner.failure()
    }

    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        self.inner.prepare(ctx)?;
        match ctx.theme.signature.logo.as_deref() {
            Some(p) if !p.is_file() => {
                return Err(Error::Scene(format!(
                    "theme.signature.logo: 로고 파일이 없다: {}",
                    p.display()
                )));
            }
            Some(p) => {
                let paper = ctx.theme.signature.style.as_deref() == Some("paper");
                self.logo = Some(load_logo(p, ctx.size, paper)?);
                if let Some(tag) = ctx.theme.signature.tagline.as_deref() {
                    let te = engine_for(ctx.theme)?;
                    let ink = ctx.theme.signature.ink.unwrap_or(if paper {
                        ctx.theme.color.bg
                    } else {
                        ctx.theme.color.ink
                    });
                    let l = te.layout(
                        &run(tag, ink),
                        44.0,
                        Weight::Bold,
                        ctx.size.0 as f32 - 2.0 * margin(ctx.size),
                    );
                    self.tag = Some((te, l));
                }
            }
            None => {
                let te = engine_for(ctx.theme)?;
                let l = te.layout(
                    &run(&ctx.theme.name, ctx.theme.color.ink),
                    96.0,
                    Weight::ExtraBold,
                    ctx.size.0 as f32 - 2.0 * margin(ctx.size),
                );
                self.name = Some((te, l));
            }
        }
        Ok(())
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let Some((sig0, sig1)) = ctx.timeline.signature_span() else {
            return self.inner.draw_logged(pm, ctx, log);
        };
        if ctx.t >= sig1 {
            return self.inner.draw_logged(pm, ctx, log);
        }
        let u = ctx.t - sig0;
        pm.fill(color(ctx.theme.signature.bg.unwrap_or(ctx.theme.color.bg)));
        if ctx.theme.signature.style.as_deref() == Some("paper") {
            return self.draw_paper(pm, ctx, u, log);
        }
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        if ctx.theme.signature.style.as_deref() == Some("rise") {
            return self.draw_rise(pm, ctx, u, log);
        }
        let p = ease((u / 0.6).clamp(0.0, 1.0));
        let dot_a = 1.0 - ((u - 0.6) / 0.4).clamp(0.0, 1.0);
        if dot_a > 0.0 {
            let x = w * 0.15 + (w * 0.5 - w * 0.15) * p;
            let mut pb = PathBuilder::new();
            pb.push_circle(x, h / 2.0, 14.0);
            if let Some(path) = pb.finish() {
                let mut paint = Paint::default();
                let a = ctx.theme.color.accent;
                paint.set_color(Color::from_rgba8(a[0], a[1], a[2], (255.0 * dot_a) as u8));
                paint.anti_alias = true;
                pm.fill_path(
                    &path,
                    &paint,
                    tiny_skia::FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        }
        let fade = ((u - 0.6) / 0.6).clamp(0.0, 1.0);
        let settle = ease(((u - 0.6) / 1.0).clamp(0.0, 1.0));
        let dy = 12.0 * (1.0 - settle);
        if fade > 0.0 {
            if let Some(logo) = &self.logo {
                let paint = PixmapPaint {
                    opacity: fade,
                    ..PixmapPaint::default()
                };
                let x = ((w - logo.width() as f32) / 2.0).round() as i32;
                let y = ((h - logo.height() as f32) / 2.0 + dy).round() as i32;
                pm.draw_pixmap(x, y, logo.as_ref(), &paint, Transform::identity(), None);
            } else if let Some((te, l)) = &self.name {
                log.push(te.draw(
                    pm,
                    l,
                    w / 2.0,
                    (h - l.height) / 2.0 + dy,
                    Align::Center,
                    fade,
                    0.0,
                ));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vengine_core::{Episode, Theme, Timeline};

    /// 세로 화면에서 긴 제목이 좌우 여백 80px 안에서 줄바꿈된다.
    #[test]
    fn card_and_title_wrap_inside_tall_margins() {
        let dir = tempfile::tempdir().unwrap();
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w = hound::WavWriter::create(dir.path().join("n01.wav"), spec).unwrap();
        for _ in 0..48000 {
            w.write_sample(0i16).unwrap();
        }
        w.finalize().unwrap();
        let long = "아주 긴 제목이 한 줄에 다 들어가지 않아서 반드시 여러 줄로 나뉘어야 하는 경우";
        let ep: Episode = serde_json::from_str(&format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"9:16","fps":30}},
              "lines":[{{"id":"n01","narration":"가"}}],
              "scenes":[{{"kind":"card","lines":["n01"],"heading":"{long}"}},
                        {{"kind":"title","text":"{long}","subtitle":"{long}"}}]}}"#
        ))
        .unwrap();
        let tl = Timeline::build(&ep, dir.path()).unwrap();
        let theme = Theme::default();
        let size = (1080u32, 1920u32);
        let bg = theme.color.bg;
        for sc in &ep.scenes {
            let mut r: Box<dyn SceneRenderer> = if sc.kind == "card" {
                Box::new(Card::from_scene(sc).unwrap())
            } else {
                Box::new(Title::from_scene(sc).unwrap())
            };
            r.prepare(&PrepareCtx {
                size,
                theme: &theme,
                timeline: &tl,
                episode_dir: dir.path(),
            })
            .unwrap();
            let span = tl.scene_span(sc);
            let mut pm = Pixmap::new(size.0, size.1).unwrap();
            r.draw(
                &mut pm,
                &DrawCtx {
                    t: span.0 + 1.0,
                    frame: 30,
                    span,
                    size,
                    theme: &theme,
                    timeline: &tl,
                },
            );
            let (mut inside, mut outside) = (0, 0);
            for y in 0..size.1 {
                for x in 0..size.0 {
                    let p = pm.pixel(x, y).unwrap();
                    let d = (p.red() as i32 - bg[0] as i32).abs()
                        + (p.green() as i32 - bg[1] as i32).abs()
                        + (p.blue() as i32 - bg[2] as i32).abs();
                    if d > 12 {
                        if (80..1000).contains(&x) {
                            inside += 1
                        } else {
                            outside += 1
                        }
                    }
                }
            }
            assert!(inside > 1000, "{}: 글자가 그려지지 않았다", sc.kind);
            assert_eq!(outside, 0, "{}: 여백 밖에 글자가 그려졌다", sc.kind);
        }
    }

    fn silent_dir() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 48000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut w = hound::WavWriter::create(dir.path().join("n01.wav"), spec).unwrap();
        for _ in 0..48000 * 3 {
            w.write_sample(0i16).unwrap();
        }
        w.finalize().unwrap();
        dir
    }

    /// 인용 카드: 큰 따옴표 + 인용문 + 말한 이 + 출처. 글자는 모두 기록되고 28px 이상이며 자막 자리를 피한다.
    #[test]
    fn card_quote_lays_out_above_caption_band() {
        let dir = silent_dir();
        for (aspect, size) in [("16:9", (1920u32, 1080u32)), ("9:16", (1080, 1920))] {
            let ep: Episode = serde_json::from_str(&format!(
                r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
                  "lines":[{{"id":"n01","narration":"가"}}],
                  "scenes":[{{"kind":"card","lines":["n01"],
                    "quote":{{"text":"법 앞에 모든 국민은 평등하며, 누구도 그 위에 설 수 없다는 원칙을 지키겠습니다","by":"홍길동 대법원장","source":"2026년 12월 1일 취임사"}}}}]}}"#
            ))
            .unwrap();
            let tl = Timeline::build(&ep, dir.path()).unwrap();
            let theme = Theme::default();
            let mut r = Card::from_scene(&ep.scenes[0]).unwrap();
            r.prepare(&PrepareCtx {
                size,
                theme: &theme,
                timeline: &tl,
                episode_dir: dir.path(),
            })
            .unwrap();
            let span = tl.scene_span(&ep.scenes[0]);
            let mut pm = Pixmap::new(size.0, size.1).unwrap();
            let mut log = Vec::new();
            r.draw_logged(
                &mut pm,
                &DrawCtx {
                    t: span.0 + 1.5,
                    frame: 45,
                    span,
                    size,
                    theme: &theme,
                    timeline: &tl,
                },
                &mut log,
            );
            assert!(log.len() >= 3, "{aspect}: 인용문·말한 이·출처: {log:?}");
            assert!(log[0].px >= 48.0, "{aspect}: 인용문은 크게: {:?}", log[0]);
            let (w, h) = (size.0 as f32, size.1 as f32);
            let cap = if w < h {
                (h * 0.62 - 140.0, h * 0.62 + 140.0)
            } else {
                (h - 260.0, h)
            };
            for b in &log {
                assert!(b.px >= 28.0, "{aspect}: {b:?}");
                assert!(
                    b.x >= 79.0 && b.x + b.w <= w - 79.0,
                    "{aspect}: 여백 밖 {b:?}"
                );
                assert!(
                    b.y + b.h <= cap.0 || b.y >= cap.1,
                    "{aspect}: 자막 띠와 겹침 {b:?}"
                );
            }
        }
    }

    #[test]
    fn countdown_and_balance_change_over_the_scene() {
        let dir = silent_dir();
        for (aspect, extra) in [
            ("16:9", r#""countdown":{"style":"calendar","start":12}"#),
            ("9:16", r#""countdown":{"style":"clock","start":12}"#),
            (
                "16:9",
                r#""balance":{"left":{"label":"투자","weight":10},"right":{"label":"유지비","weight":40}}"#,
            ),
        ] {
            let ep: Episode = serde_json::from_str(&format!(
                r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
                "lines":[{{"id":"n01","narration":"가"}}],
                "scenes":[{{"kind":"card","lines":["n01"],{extra}}}]}}"#
            ))
            .unwrap();
            let tl = Timeline::build(&ep, dir.path()).unwrap();
            let theme = Theme::default();
            let size = ep.format.aspect.size();
            let mut card = Card::from_scene(&ep.scenes[0]).unwrap();
            card.prepare(&PrepareCtx {
                size,
                theme: &theme,
                timeline: &tl,
                episode_dir: dir.path(),
            })
            .unwrap();
            let span = tl.scene_span(&ep.scenes[0]);
            let draw = |t| {
                let mut pm = Pixmap::new(size.0, size.1).unwrap();
                let mut log = Vec::new();
                card.draw_logged(
                    &mut pm,
                    &DrawCtx {
                        t,
                        frame: 0,
                        span,
                        size,
                        theme: &theme,
                        timeline: &tl,
                    },
                    &mut log,
                );
                (pm, log)
            };
            let (early, first) = draw(span.0);
            let (late, last) = draw(span.0 + (span.1 - span.0) * 0.94);
            assert_ne!(early.data(), late.data());
            assert!(last.iter().all(|b| b.y + b.h < super::quote_bottom(size)));
            if extra.contains("balance") {
                assert_eq!(first.len(), 2);
                assert!((first[0].y - first[1].y).abs() < 0.1);
                assert!(last[1].y > last[0].y + 30.0);
            } else {
                assert_eq!(last.len(), 1);
                assert!(first[0].w > last[0].w * 1.5);
            }
        }
    }

    #[test]
    fn countdown_marks_calendar_dates_and_stamps_the_stopped_clock() {
        let dir = silent_dir();
        for style in ["calendar_grid", "clock"] {
            let ep: Episode = serde_json::from_str(&format!(
                r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
                "lines":[{{"id":"n01","narration":"가"}}],
                "scenes":[{{"kind":"card","lines":["n01"],"countdown":{{"style":"{style}","start":3}}}}]}}"#
            )).unwrap();
            let tl = Timeline::build(&ep, dir.path()).unwrap();
            let theme = Theme::default();
            let size = ep.format.aspect.size();
            let mut card = Card::from_scene(&ep.scenes[0]).unwrap();
            card.prepare(&PrepareCtx {
                size,
                theme: &theme,
                timeline: &tl,
                episode_dir: dir.path(),
            })
            .unwrap();
            let span = tl.scene_span(&ep.scenes[0]);
            let (_, bottom, scale) = card.effect.as_ref().unwrap();
            let cx = size.0 as f32 * 0.5;
            let cy = (size.1 as f32 * 0.08 + bottom) * 0.5;
            let draw = |p| {
                let mut pm = Pixmap::new(size.0, size.1).unwrap();
                let t = span.0 + (span.1 - span.0) * p;
                card.draw(
                    &mut pm,
                    &DrawCtx {
                        t,
                        frame: 0,
                        span,
                        size,
                        theme: &theme,
                        timeline: &tl,
                    },
                );
                pm
            };
            let has_accent = |pm: &Pixmap, x: f32, y: f32| {
                let (x, y) = ((cx + x * scale) as u32, (cy + y * scale) as u32);
                let pixel = pm.pixel(x, y).unwrap();
                [pixel.red(), pixel.green(), pixel.blue()] == theme.color.accent[..3]
            };
            let (early, mid, late) = (draw(0.0), draw(0.29), draw(0.96));
            if style == "calendar_grid" {
                assert!(!has_accent(&early, -192.0, 12.0));
                assert!(has_accent(&mid, -192.0, 12.0));
                assert!(!has_accent(&mid, -132.0, 12.0));
                assert!(has_accent(&late, -132.0, 12.0));
                assert!(!has_accent(&mid, 0.0, 25.0));
                assert!(has_accent(&late, 0.0, 25.0));
            } else {
                assert!(!has_accent(&mid, 148.0, 35.0));
                assert!(has_accent(&late, 148.0, 35.0));
            }
        }
    }

    #[test]
    fn card_effects_validate_their_inputs() {
        for body in [
            serde_json::json!({"countdown":{"style":"timer","start":5}}),
            serde_json::json!({"countdown":{"style":"clock","start":0}}),
            serde_json::json!({"countdown":{"style":"calendar_grid","start":31}}),
            serde_json::json!({"balance":{"left":{"label":"투자","weight":-1},"right":{"label":"유지비","weight":2}}}),
            serde_json::json!({"balance":{"left":{"label":"투자","weight":0},"right":{"label":"유지비","weight":0}}}),
            serde_json::json!({"quote":{"text":"가"},"countdown":{"style":"clock","start":4}}),
        ] {
            assert!(!super::validate_card_body(&body).is_empty(), "{body}");
        }
    }

    #[test]
    fn card_quote_requires_text() {
        let e = super::validate_card_body(&serde_json::json!({"quote": {"by": "누구"}}));
        assert!(e.iter().any(|m| m.contains("quote")), "{e:?}");
        let e =
            super::validate_card_body(&serde_json::json!({"quote": {"text": "가", "who": "누구"}}));
        assert!(e.iter().any(|m| m.contains("who")), "{e:?}");
        assert!(
            super::validate_card_body(
                &serde_json::json!({"quote": {"text": "가", "by": "나", "source": "다"}})
            )
            .is_empty()
        );
    }
}
