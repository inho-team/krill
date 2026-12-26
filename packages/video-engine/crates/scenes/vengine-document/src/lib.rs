mod page;
mod paint;
mod spec;
#[cfg(test)]
mod tests;

use paint::{
    PageLevel, blur_rows, draw_mark, edge_fade, fill, mark_state, scroll_radius, text_bands,
};
pub use spec::validate_body;
use spec::{Target, check};

mod pages;

use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{
    BlendMode, Color, FilterQuality, GradientStop, LinearGradient, Paint, Pixmap, PixmapPaint,
    Point, Rect, SpreadMode, Transform,
};
use vengine_core::camera::{Camera, View, place};
use vengine_core::draw::{Correction, Strokes, mix, rounded_rect};
use vengine_core::effects::{EXIT_FADE, ease, exit_alpha, presence, prog, source_anchor};
use vengine_core::scene::BackgroundCache;
use vengine_core::{
    BoxKind, DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, TimeRef, ValidationError,
};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

/// Stage: 16:9 leaves this much empty at the bottom of the screen (for subtitles).
const WIDE_RESERVE: f32 = 250.0;
/// Stage: 9:16 leaves this much empty at the top and this much above the middle of the subtitles (62% of the screen).
const TALL_TOP: f32 = 140.0;
const TALL_CAPTION_Y: f32 = 0.62;
const TALL_CAPTION_HALF: f32 = 150.0;
/// Margin between the page and the stage edges (px)
const MARGIN: f32 = 40.0;
/// Bands at the top and bottom of the stage where the page fades into the desk (px). Text is recorded only inside them.
const EDGE_FADE: f32 = 28.0;
/// Paper: width (16:9), inner margin, font size
const PAPER_W_WIDE: f32 = 1100.0;
const PAPER_PAD_X: f32 = 72.0;
const PAPER_PAD_Y: f32 = 64.0;
const TITLE_PX: f32 = 50.0;
const META_PX: f32 = 28.0;
const BODY_PX: f32 = 34.0;
const LINE_H: f32 = 1.3;
/// Default highlighter time (seconds) and opacity (multiply blend)
const HL_DUR: f32 = 0.6;
const HL_ALPHA: f32 = 0.85;
/// Darkening outside the focus
const DIM_ALPHA: f32 = 0.62;
const FOCUS_FADE: f32 = 0.4;
/// Quote panel
const QUOTE_ORIG_PX: f32 = 32.0;
const QUOTE_TRANS_PX: f32 = 42.0;
const QUOTE_ONLY_PX: f32 = 40.0;
const QUOTE_PAD: f32 = 30.0;
const QUOTE_GAP: f32 = 14.0;
const QUOTE_BAR: f32 = 8.0;
const QUOTE_FADE: f32 = 0.35;
const CREDIT_PX: f32 = 32.0;

/// One line of the paper (page units = screen px at zoom 1)
struct PLine {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    px: f32,
}

/// Preparation values of one paper line: (text, size, weight, color, paragraph number, character range in the paragraph)
type LineSpec = (String, f32, Weight, [u8; 4], Option<usize>, (usize, usize));

/// Prepared highlighter: areas in page units (in line order), times, color
struct Mark {
    style: Option<Correction>,
    rects: Vec<[f32; 4]>,
    at: f32,
    dur: f32,
    until: Option<f32>,
    color: [u8; 4],
}

struct Focus {
    rect: [f32; 4],
    at: f32,
    until: Option<f32>,
}

struct Quote {
    original: Layout,
    translation: Option<Layout>,
    at: f32,
    until: Option<f32>,
    /// Panel box (screen px)
    panel: [f32; 4],
}

struct PaperLook {
    paper: [u8; 4],
    rule: [u8; 4],
}

/// Compares the page's scale and position, and the progress and opacity of each highlighter drawn under the text.
#[derive(PartialEq)]
struct PageKey {
    placement: (f32, f32, f32),
    highlights: Vec<(f32, f32)>,
}

struct Ready {
    background: Option<BackgroundCache<PageKey>>,
    te: Arc<TextEngine>,
    /// Page size at zoom 1 (screen px)
    page: (f32, f32),
    /// Document photos or text layers prepared per scale
    levels: Vec<PageLevel>,
    paper: Option<PaperLook>,
    lines: Vec<PLine>,
    /// Line under the title (y in page units)
    rule_y: Option<f32>,
    marks: Vec<Mark>,
    focus: Vec<Focus>,
    quotes: Vec<Quote>,
    credit: Option<Layout>,
    camera: Option<Camera>,
    scroll_blur: bool,
    stage: (f32, f32, f32, f32),
    desk: [u8; 4],
}

pub struct DocumentScene {
    scene: Scene,
    ready: Option<Ready>,
    stage_override: Option<(f32, f32, f32, f32)>,
    pages: Option<pages::Ready>,
}

impl DocumentScene {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(DocumentScene {
            scene: s.clone(),
            ready: None,
            stage_override: None,
            pages: None,
        })
    }

    fn who(&self) -> String {
        format!("document scene [{}]", self.scene.lines.join(", "))
    }
}

/// Stage without the space for subtitles (x, y, width, height)
fn stage(size: (u32, u32)) -> (f32, f32, f32, f32) {
    let (w, h) = (size.0 as f32, size.1 as f32);
    if w < h {
        let bottom = h * TALL_CAPTION_Y - TALL_CAPTION_HALF;
        (0.0, TALL_TOP, w, bottom - TALL_TOP)
    } else {
        (0.0, 0.0, w, h - WIDE_RESERVE)
    }
}

fn luma(c: [u8; 4]) -> f32 {
    (0.2126 * c[0] as f32 + 0.7152 * c[1] as f32 + 0.0722 * c[2] as f32) / 255.0
}

/// Finds the character range [start, end) in the original string for each wrapped line.
/// Line breaking either replaces a space with `\n` or inserts a `\n` (`TextEngine::layout`).
fn line_ranges(orig: &str, wrapped: &str) -> Vec<(usize, usize)> {
    let o: Vec<char> = orig.chars().collect();
    let mut out = Vec::new();
    let (mut i, mut start) = (0usize, 0usize);
    for c in wrapped.chars() {
        if i < o.len() && c == o[i] && c != '\n' {
            i += 1;
        } else if c == '\n' {
            out.push((start, i));
            if i < o.len() && (o[i] == ' ' || o[i] == '\n') {
                i += 1;
            }
            start = i;
        } else {
            i += 1;
        }
    }
    out.push((start, o.len()));
    out
}

fn substr(s: &str, from: usize, to: usize) -> String {
    s.chars().skip(from).take(to.saturating_sub(from)).collect()
}

impl SceneRenderer for DocumentScene {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let who = self.who();
        if self.scene.body.get("pages").is_some() || self.scene.body.get("page_layout").is_some() {
            self.pages = Some(
                pages::Ready::prepare(&self.scene, ctx)
                    .map_err(|e| Error::Scene(format!("{who}: {e}")))?,
            );
            return Ok(());
        }
        let c = check(&self.scene.body)
            .map_err(|e| Error::Scene(format!("{who}: {}", e.join("; "))))?;
        let camera = Camera::parse_for(
            self.scene.body.get("camera"),
            ctx.timeline,
            ctx.size.0 < ctx.size.1,
        )
        .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let pre = camera.as_ref().map_or(1.0, Camera::max_zoom);
        let mut scales = vec![1.0];
        if pre > 2.5 {
            scales.push(2.0);
        }
        if pre > 1.0 {
            scales.push(pre);
        }
        let theme = ctx.theme;
        let te = Arc::new(
            TextEngine::new(&[
                theme.font.medium.clone(),
                theme.font.bold.clone(),
                theme.font.extrabold.clone(),
            ])
            .map_err(|e| Error::Scene(e.to_string()))?,
        );
        let st = self.stage_override.unwrap_or_else(|| stage(ctx.size));
        let tall = ctx.size.0 < ctx.size.1;
        let tl = ctx.timeline;
        let times =
            |name: String, at: &TimeRef, until: &Option<TimeRef>| -> Result<(f32, Option<f32>)> {
                let a = tl.resolve(at);
                let u = until.as_ref().map(|u| tl.resolve(u));
                match u {
                    Some(u) if u <= a => Err(Error::Scene(format!(
                        "{who}: {name}: until ({u:.2}s) must be later than at ({a:.2}s)"
                    ))),
                    _ => Ok((a, u)),
                }
            };

        let mut lines = Vec::new();
        let mut rule_y = None;
        let mut para_lines: Vec<Vec<(usize, usize, usize)>> = Vec::new();
        let mut look = None;
        let (page, levels) = if let Some(p) = &c.paper {
            let paper_c = mix([253, 252, 248, 255], theme.color.ink, 0.35);
            let title_c = mix(theme.color.bg, [0, 0, 0, 255], 0.35);
            let body_c = [34, 34, 38, 255];
            let meta_c = [96, 96, 104, 255];
            look = Some(PaperLook {
                paper: paper_c,
                rule: title_c,
            });
            let pw = if tall {
                st.2 - 2.0 * MARGIN
            } else {
                PAPER_W_WIDE.min(st.2 - 2.0 * MARGIN)
            };
            let tw = pw - 2.0 * PAPER_PAD_X;
            let mut specs: Vec<LineSpec> = Vec::new();
            let mut y = PAPER_PAD_Y;
            let mut ys = Vec::new();
            let mut push_block = |text: &str,
                                  px: f32,
                                  wt: Weight,
                                  col: [u8; 4],
                                  para: Option<usize>,
                                  y: &mut f32,
                                  gap_after: f32| {
                let lay = te.layout(
                    &[Run {
                        text: text.to_string(),
                        color: col,
                    }],
                    px,
                    wt,
                    tw,
                );
                let ranges = line_ranges(text, lay.text());
                for (k, l) in lay.text().split('\n').enumerate() {
                    ys.push(*y);
                    specs.push((
                        l.to_string(),
                        px,
                        wt,
                        col,
                        para,
                        ranges.get(k).copied().unwrap_or((0, 0)),
                    ));
                    *y += px * LINE_H;
                }
                *y += gap_after;
            };
            if let Some(t) = p.title.as_deref().filter(|s| !s.trim().is_empty()) {
                push_block(
                    t.trim(),
                    TITLE_PX,
                    Weight::ExtraBold,
                    title_c,
                    None,
                    &mut y,
                    10.0,
                );
            }
            if let Some(m) = p.meta.as_deref().filter(|s| !s.trim().is_empty()) {
                push_block(m.trim(), META_PX, Weight::Medium, meta_c, None, &mut y, 0.0);
            }
            if p.title.is_some() || p.meta.is_some() {
                y += 18.0;
                rule_y = Some(y);
                y += 34.0;
            }
            for (pi, para) in p.paragraphs.iter().enumerate() {
                push_block(
                    para,
                    BODY_PX,
                    Weight::Medium,
                    body_c,
                    Some(pi),
                    &mut y,
                    BODY_PX * 0.75,
                );
            }
            let content_h = y - BODY_PX * 0.75 + PAPER_PAD_Y;
            let min_h = (st.3 - 2.0 * MARGIN).min(pw * 1.3);
            let ph = content_h.max(min_h);
            para_lines = vec![Vec::new(); p.paragraphs.len()];
            for (k, (text, px, wt, col, para, range)) in specs.iter().enumerate() {
                let lay = te.layout(
                    &[Run {
                        text: text.clone(),
                        color: *col,
                    }],
                    *px,
                    *wt,
                    1.0e6,
                );
                if let Some(pi) = para {
                    para_lines[*pi].push((lines.len(), range.0, range.1));
                }
                lines.push(PLine {
                    x: PAPER_PAD_X,
                    y: ys[k],
                    w: lay.width,
                    h: lay.height,
                    px: *px,
                });
            }
            let mut levels = Vec::new();
            for &s in &scales {
                let (lw, lh) = ((pw * s).ceil() as u32, (ph * s).ceil() as u32);
                let mut pm = Pixmap::new(lw.max(1), lh.max(1))
                    .ok_or_else(|| Error::Scene(format!("{who}: page size is 0")))?;
                for (k, (text, px, wt, col, _, _)) in specs.iter().enumerate() {
                    let lay = te.layout(
                        &[Run {
                            text: text.clone(),
                            color: *col,
                        }],
                        px * s,
                        *wt,
                        1.0e6,
                    );
                    te.draw(
                        &mut pm,
                        &lay,
                        lines[k].x * s,
                        lines[k].y * s,
                        Align::Left,
                        1.0,
                        0.0,
                    );
                }
                levels.push(PageLevel {
                    scale: s,
                    bands: text_bands(&pm),
                    image: pm,
                });
            }
            ((pw, ph), levels)
        } else {
            let file = c.file.as_deref().unwrap_or_default();
            let path = ctx.episode_dir.join(file);
            if !path.is_file() {
                return Err(Error::Scene(format!(
                    "{who}: file image not found: {}",
                    path.display()
                )));
            }
            let probe = vengine_image::load_fitted(&path, 64, 64, vengine_image::Fit::Contain)
                .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
            let aspect = probe.height() as f32 / probe.width() as f32;
            let (bw, bh) = (st.2 - 2.0 * MARGIN, st.3 - 2.0 * MARGIN);
            let (pw, ph) = if tall || bw * aspect <= bh {
                (bw, bw * aspect)
            } else {
                (bh / aspect, bh)
            };
            let mut levels = Vec::new();
            for &s in &scales {
                let pm = vengine_image::load_fitted(
                    &path,
                    (pw * s).round() as u32,
                    (ph * s).round() as u32,
                    vengine_image::Fit::Cover,
                )
                .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
                levels.push(PageLevel {
                    scale: s,
                    bands: None,
                    image: pm,
                });
            }
            ((pw, ph), levels)
        };

        let default_marker = if luma(theme.color.accent) > 0.45 {
            theme.color.accent
        } else {
            [255, 216, 74, 255]
        };
        let mut marks = Vec::new();
        for (i, (h, target, color)) in c.highlight.iter().enumerate() {
            let (at, until) = times(format!("highlight[{i}]"), &h.at, &h.until)?;
            let rects = match target {
                Target::Rect([x, y, w, hh]) => {
                    vec![[x * page.0, y * page.1, w * page.0, hh * page.1]]
                }
                Target::Chars { para, from, to } => {
                    let paper = c.paper.as_ref().ok_or_else(|| {
                        Error::Scene(format!("{who}: highlight[{i}]: there is no paper"))
                    })?;
                    let text = &paper.paragraphs[*para];
                    let mut out = Vec::new();
                    for &(li, s, e) in &para_lines[*para] {
                        let (lo, hi) = ((*from).max(s), (*to).min(e));
                        if lo >= hi {
                            continue;
                        }
                        let l = &lines[li];
                        let width = |a: usize, b: usize| -> f32 {
                            if b <= a {
                                return 0.0;
                            }
                            te.layout(
                                &[Run {
                                    text: substr(text, a, b),
                                    color: [0, 0, 0, 255],
                                }],
                                l.px,
                                Weight::Medium,
                                1.0e6,
                            )
                            .width
                        };
                        let x0 = l.x + width(s, lo);
                        let x1 = l.x + width(s, hi);
                        out.push([x0 - 4.0, l.y + 0.06 * l.px, x1 - x0 + 8.0, 1.2 * l.px]);
                    }
                    out
                }
            };
            let ink = if h.style.is_some() {
                theme.color.highlight
            } else {
                default_marker
            };
            marks.push(Mark {
                style: h.style,
                rects,
                at,
                dur: h.dur.unwrap_or(HL_DUR),
                until,
                color: color.unwrap_or(ink),
            });
        }
        let mut focus = Vec::new();
        for (i, (f, target)) in c.focus.iter().enumerate() {
            let (at, until) = times(format!("focus[{i}]"), &f.at, &f.until)?;
            let rect = match target {
                Target::Rect([x, y, w, h]) => [x * page.0, y * page.1, w * page.0, h * page.1],
                Target::Chars { para, .. } => {
                    let ls: Vec<&PLine> = para_lines[*para]
                        .iter()
                        .map(|(li, _, _)| &lines[*li])
                        .collect();
                    let y0 = ls.first().map_or(0.0, |l| l.y) - 10.0;
                    let y1 = ls.last().map_or(0.0, |l| l.y + l.h) + 10.0;
                    [
                        PAPER_PAD_X - 18.0,
                        y0,
                        page.0 - 2.0 * PAPER_PAD_X + 36.0,
                        y1 - y0,
                    ]
                }
            };
            focus.push(Focus { rect, at, until });
        }
        let mut quotes = Vec::new();
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let panel_w = if tall {
            w - 120.0
        } else {
            1500.0f32.min(w - 240.0)
        };
        let tw = panel_w - 2.0 * QUOTE_PAD - QUOTE_BAR;
        for (i, q) in c.quote.iter().enumerate() {
            let (at, until) = times(format!("quote[{i}]"), &q.at, &q.until)?;
            let tr = q
                .translation
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let (opx, owt) = if tr.is_some() {
                (QUOTE_ORIG_PX, Weight::Medium)
            } else {
                (QUOTE_ONLY_PX, Weight::Bold)
            };
            let original = te.layout(
                &[Run {
                    text: q.original.trim().to_string(),
                    color: theme.color.ink,
                }],
                opx,
                owt,
                tw,
            );
            let translation = tr.map(|t| {
                te.layout(
                    &[Run {
                        text: t.to_string(),
                        color: theme.color.accent,
                    }],
                    QUOTE_TRANS_PX,
                    Weight::Bold,
                    tw,
                )
            });
            let inner =
                original.height + translation.as_ref().map_or(0.0, |t| QUOTE_GAP + t.height);
            let ph = inner + 2.0 * QUOTE_PAD;
            let px0 = (w - panel_w) / 2.0;
            let py0 = if tall {
                h * TALL_CAPTION_Y + TALL_CAPTION_HALF + 10.0
            } else {
                st.1 + st.3 - 24.0 - ph
            };
            quotes.push(Quote {
                original,
                translation,
                at,
                until,
                panel: [px0, py0, panel_w, ph],
            });
        }
        let credit = c.credit.as_deref().map(|s| {
            te.layout(
                &[Run {
                    text: s.to_string(),
                    color: theme.color.ink,
                }],
                CREDIT_PX,
                Weight::Medium,
                w * 0.6,
            )
        });
        self.ready = Some(Ready {
            background: self.stage_override.is_none().then(BackgroundCache::default),
            te,
            page,
            levels,
            paper: look,
            lines,
            rule_y,
            marks,
            focus,
            quotes,
            credit,
            camera,
            scroll_blur: c.scroll_blur,
            stage: st,
            desk: theme.color.bg,
        });
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        if let Some(pages) = &self.pages {
            pages.draw(pm, ctx, log);
            return;
        }
        let Some(r) = &self.ready else {
            pm.fill(Color::BLACK);
            return;
        };
        Self::draw_page(r, pm, ctx, log);
    }
}

/// Scene kind definition. The registry and `vengine schema` read it.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "document",
    desc: "Focus, highlighter and quotes on a document page (image or paper)",
    fields: &[
        vengine_core::kind::field(
            "pages",
            "[{file?, rights?, paper?, focus?, highlight?, at?, dur?}]",
            false,
            "Several pages to compare or turn in order",
        ),
        vengine_core::kind::field(
            "page_layout",
            r#""compare"|"turn""#,
            false,
            "compare takes two pages; turn takes two or more, with turn times",
        ),
        vengine_core::kind::field(
            "file",
            "path",
            false,
            "Image page. Use either this or paper",
        ),
        vengine_core::kind::field("rights", "string", false, "Required with file"),
        vengine_core::kind::field(
            "paper",
            "{title?, meta?, paragraphs}",
            false,
            "Paper page. Use either this or file",
        ),
        vengine_core::kind::field("credit", "string", false, "Credit text"),
        vengine_core::kind::field(
            "focus",
            "array",
            false,
            "Darkens everything outside the area",
        ),
        vengine_core::kind::field(
            "highlight",
            "array",
            false,
            "Highlighter, or style: strike, cross, underline",
        ),
        vengine_core::kind::field(
            "quote",
            "[{at, until?, original, translation?}]",
            false,
            "Panel with the original and its translation",
        ),
        vengine_core::kind::field(
            "scroll_blur",
            "bool",
            false,
            "Blurs only fast vertical camera movement on a single page. Default false.",
        ),
        vengine_core::kind::field(
            "camera",
            "array",
            false,
            "Keyframe camera in page coordinates",
        ),
    ],
    example: r#"{"kind":"document","lines":["n01"],"paper":{"paragraphs":["가나다"]}}"#,
    build: kind_build,
    validate: kind_validate,
};

/// Creates the renderer for the scene definition s.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(DocumentScene::from_scene(s)?))
}

/// Checks the format of the scene body and returns the invalid fields and reasons.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("document", body)
}
