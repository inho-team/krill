mod background;
mod paint;
mod prepare;
mod spec;

use background::{for_white, hash01, ink_color, make_bg};
use paint::{chalk_noise, draw_block, draw_bullet, draw_photo, draw_stamp, screen_fit};
use prepare::{Ctx, prepare_item};
pub use spec::validate_body;
use spec::{
    ArrowItem, Body, ImageItem, ListItem, RectItem, StampItem, TextItem, TextMarkItem,
    default_accent, default_dur,
};

mod line;

use std::path::Path;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{Color, FillRule, LineJoin, PathBuilder, Pixmap, PixmapPaint, Stroke, Transform};
use vengine_core::BoxKind;
use vengine_core::camera::{Camera, View, place};
use vengine_core::draw::{
    Strokes, arrow_paths, box_path, ellipse_path, rounded_rect, solid_paint as paint,
};
use vengine_core::effects::{EXIT_FADE, ease, exit_alpha, prog};
use vengine_core::{
    DrawCtx, Error, Ink, PrepareCtx, Scene, SceneRenderer, TextBox, Theme, TimeRef, ValidationError,
};
use vengine_text::{Align, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

const WHITEBOARD_BG: [u8; 4] = [0xF7, 0xF7, 0xF2, 255];
const MARKER_INK: [u8; 4] = [0x1C, 0x24, 0x30, 255];
const CHALKBOARD_BG: [u8; 3] = [0x1F, 0x3A, 0x2E];
const CHALK_INK: [u8; 4] = [0xF2, 0xF0, 0xE6, 255];
const RED: [u8; 4] = [0xD6, 0x34, 0x3C, 255];
/// Old paper: warm paper background. Text uses the channel background color (when dark) or ink black.
const PAPER_BG: [u8; 3] = [0xEE, 0xE4, 0xCC];
const PAPER_INK: [u8; 4] = [0x2A, 0x26, 0x20, 255];
/// Newspaper: yellowish gray paper, a double line at the top, a line at the bottom, black type.
const NEWS_BG: [u8; 3] = [0xE6, 0xE2, 0xD6];
const NEWS_RULE: [u8; 3] = [0xB8, 0xB2, 0xA4];
const NEWS_INK: [u8; 4] = [0x1A, 0x1A, 0x1A, 255];
/// Blueprint: blue drawing background, grid, white lines.
const BLUEPRINT_BG: [u8; 3] = [0x1B, 0x4A, 0x7E];
const BLUEPRINT_INK: [u8; 4] = [0xEA, 0xF2, 0xFF, 255];
const BLUEPRINT_Y: [u8; 4] = [0xFF, 0xD5, 0x6B, 255];
const BLUEPRINT_R: [u8; 4] = [0xFF, 0x8A, 0x80, 255];
/// Available board names (scene `style`, episode `board_style`)
pub const STYLES: [&str; 6] = [
    "whiteboard",
    "chalkboard",
    "flat",
    "paper",
    "newsprint",
    "blueprint",
];
const LINE_HEIGHT: f32 = 1.3;
const PAD: f32 = 4.0;
const DEFAULT_DUR: f32 = 0.8;
const DEFAULT_PX: f32 = 64.0;
/// Minimum size of text drawn on the screen (px at 1080p)
pub const MIN_PX: f32 = 28.0;
/// Photo items: default time to appear (seconds) and frame border width (px at 1080p)
const IMAGE_DUR: f32 = 0.4;
const PHOTO_FRAME: f32 = 10.0;
/// Stamp items: default font size and tilt, border width (px at 1080p), pop time (seconds) and starting scale
const STAMP_PX: f32 = 96.0;
const STAMP_ROTATE: f32 = -8.0;
const STAMP_LINE: f32 = 6.0;
const STAMP_POP: f32 = 0.25;
const STAMP_FROM: f32 = 1.6;

#[derive(Clone, Copy, PartialEq)]
enum Style {
    White,
    Chalk,
    /// Draws in the channel's text and accent colors on the channel background color (no texture).
    Flat,
    /// Old paper (fiber specks, shaded edges)
    Paper,
    /// Newspaper (column rules, double line at the top)
    News,
    /// Blueprint (grid)
    Blueprint,
}

impl Style {
    /// On a bright background, bright accent colors are darkened.
    fn light(self) -> bool {
        matches!(self, Style::White | Style::Paper | Style::News)
    }

    fn parse(name: &str) -> Option<Style> {
        Some(match name {
            "whiteboard" => Style::White,
            "chalkboard" => Style::Chalk,
            "flat" => Style::Flat,
            "paper" => Style::Paper,
            "newsprint" => Style::News,
            "blueprint" => Style::Blueprint,
            _ => return None,
        })
    }
}

/// One line of text. Reveals a pre-drawn bitmap by cutting it horizontally.
struct Line {
    bitmap: Pixmap,
    width: f32,
}

struct Block {
    lines: Vec<Line>,
    x: f32,
    y: f32,
    /// Layout font size (px on the virtual canvas)
    px: f32,
    line_h: f32,
    at: f32,
    dur: f32,
    until: Option<f32>,
}

struct Entry {
    block: Block,
    bullet: (f32, f32, f32),
}

/// Photo composited in advance with its border. Placed rotated around its center (cx, cy).
struct Photo {
    bitmap: Pixmap,
    cx: f32,
    cy: f32,
    rotate: f32,
    at: f32,
    dur: f32,
    until: Option<f32>,
}

/// Stamp bitmap with the border and text drawn in advance
struct Stamp {
    bitmap: Pixmap,
    cx: f32,
    cy: f32,
    rotate: f32,
    at: f32,
    until: Option<f32>,
    /// Text box before rotation (top left offset from the center, width, height), layout px and line count
    text_box: (f32, f32, f32, f32),
    px: f32,
    lines: usize,
}

enum Prepared {
    Text(Block),
    Stroke(Strokes, Option<f32>),
    List {
        entries: Vec<Entry>,
        bullet_color: [u8; 4],
    },
    Photo(Photo),
    Stamp(Stamp),
}

struct Ready {
    style: Style,
    bg: Pixmap,
    items: Vec<Prepared>,
    /// On portrait screens (9:16), the size of the virtual canvas the 16:9 composition is drawn on
    virt: Option<(u32, u32)>,
    /// Canvas size the items were prepared for (composition size × pre)
    lay: (u32, u32),
    camera: Option<Camera>,
}

/// Left and right margins for placing the composition on portrait screens, px
const TALL_MARGIN: f32 = 80.0;

/// Vertical center of the composition (ratio of the screen height). Slightly above the middle to avoid the subtitles (at 62%)
const TALL_CENTER_Y: f32 = 0.44;

/// Scale that fits the virtual 16:9 canvas to the screen width (without margins) and its top left coordinates
fn tall_fit(frame: (u32, u32), virt: (u32, u32)) -> (f32, f32, f32) {
    let k = (frame.0 as f32 - 2.0 * TALL_MARGIN) / virt.0 as f32;
    (
        k,
        TALL_MARGIN,
        frame.1 as f32 * TALL_CENTER_Y - virt.1 as f32 * k / 2.0,
    )
}

pub struct BoardScene {
    scene: Scene,
    ready: Option<Ready>,
}

impl BoardScene {
    /// Builds the object used for rendering from the scene definition s.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(BoardScene {
            scene: s.clone(),
            ready: None,
        })
    }
}

fn for_style_highlight(c: &Ctx) -> [u8; 4] {
    let h = c.theme.color.highlight;
    match c.style {
        Style::Blueprint => BLUEPRINT_R,
        st if st.light() => for_white(h),
        _ => h,
    }
}

impl SceneRenderer for BoardScene {
    /// Prepares the scene from the output format and timeline in ctx.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let lines = self.scene.lines.join(", ");
        let body: Body = serde_json::from_value(self.scene.body.clone())
            .map_err(|e| Error::Scene(format!("board scene [{lines}]: {e}")))?;
        let name = body
            .style
            .as_deref()
            .or(ctx.timeline.board_style.as_deref())
            .unwrap_or("whiteboard");
        let style = Style::parse(name).ok_or_else(|| {
            Error::Scene(format!(
                "board scene [{lines}]: unknown style \"{name}\" ({})",
                STYLES.join(", ")
            ))
        })?;
        let te: Arc<TextEngine> = TextEngine::new(&[
            ctx.theme.font.medium.clone(),
            ctx.theme.font.bold.clone(),
            ctx.theme.font.extrabold.clone(),
        ])
        .map(Arc::new)
        .map_err(|e| Error::Scene(e.to_string()))?;
        let virt = (ctx.size.0 < ctx.size.1).then_some((1920, 1080));
        let camera = Camera::parse_for(body.camera.as_ref(), ctx.timeline, ctx.size.0 < ctx.size.1)
            .map_err(|e| Error::Scene(format!("board scene [{lines}]: {e}")))?;
        let pre = camera.as_ref().map_or(1.0, Camera::max_zoom);
        let base = virt.unwrap_or(ctx.size);
        let lay_size = (
            (base.0 as f32 * pre).round() as u32,
            (base.1 as f32 * pre).round() as u32,
        );
        let s = base.0.min(base.1) as f32 / 1080.0 * pre;
        let min_px = match virt {
            Some(v) => MIN_PX / tall_fit(ctx.size, v).0 * pre + 0.01,
            None => MIN_PX * s,
        };
        let c = Ctx {
            scene: &self.scene,
            size: lay_size,
            s,
            style,
            theme: ctx.theme,
            te: &te,
            tl: ctx.timeline,
            min_px,
            dir: ctx.episode_dir,
        };
        let mut items = Vec::new();
        let mut kinds: Vec<&'static str> = Vec::new();
        for (i, v) in body.items.iter().enumerate() {
            let (p, k) = prepare_item(&c, i, v, &items, &kinds)?;
            items.push(p);
            kinds.push(k);
        }
        self.ready = Some(Ready {
            style,
            bg: make_bg(style, ctx.size, ctx.theme)?,
            items,
            virt,
            lay: lay_size,
            camera,
        });
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let Some(r) = &self.ready else { return };
        if (pm.width(), pm.height()) == (r.bg.width(), r.bg.height()) {
            pm.data_mut().copy_from_slice(r.bg.data());
        } else {
            pm.fill(Color::from_rgba8(
                WHITEBOARD_BG[0],
                WHITEBOARD_BG[1],
                WHITEBOARD_BG[2],
                255,
            ));
        }
        let (lw, lh) = r.lay;
        let Some(mut layer) = Pixmap::new(lw, lh) else {
            return;
        };
        let (k, tx, ty) = screen_fit(r, (pm.width(), pm.height()), ctx.t);
        let to_screen = Transform::from_row(k, 0.0, 0.0, k, tx, ty);
        let needs_fit = r.virt.is_some() || r.camera.is_some();
        let mut any = false;
        let mut shown: Vec<(f32, f32, f32, f32, f32, usize)> = Vec::new();
        let block_box = |b: &Block| {
            let w = b.lines.iter().map(|l| l.width).fold(0.0, f32::max);
            (
                b.x,
                b.y,
                w,
                b.line_h * b.lines.len() as f32,
                b.px,
                b.lines.len(),
            )
        };
        for it in &r.items {
            any |= match it {
                Prepared::Text(b) => {
                    let d = draw_block(&mut layer, b, ctx.t);
                    if d {
                        shown.push(block_box(b));
                    }
                    d
                }
                Prepared::Stroke(s, until) => {
                    s.draw(&mut layer, ctx.t, exit_alpha(ctx.t, *until, EXIT_FADE))
                }
                Prepared::List {
                    entries,
                    bullet_color,
                } => {
                    let mut a = false;
                    for e in entries {
                        a |= draw_bullet(&mut layer, e, *bullet_color, ctx.t);
                        if draw_block(&mut layer, &e.block, ctx.t) {
                            shown.push(block_box(&e.block));
                            a = true;
                        }
                    }
                    a
                }
                Prepared::Photo(p) => {
                    draw_photo(pm, p, to_screen, ctx.t);
                    false
                }
                Prepared::Stamp(st) => {
                    let d = draw_stamp(&mut layer, st, ctx.t);
                    if d {
                        let (ox, oy, w, h) = st.text_box;
                        shown.push((st.cx + ox, st.cy + oy, w, h, st.px, st.lines));
                    }
                    d
                }
            };
        }
        if !any {
            return;
        }
        let (sw, sh) = (pm.width() as f32, pm.height() as f32);
        for (x, y, w, h, px, lines) in shown {
            let (mut x0, mut y0, mut x1, mut y1) =
                (x * k + tx, y * k + ty, (x + w) * k + tx, (y + h) * k + ty);
            if r.camera.is_some() {
                (x0, y0, x1, y1) = (x0.max(0.0), y0.max(0.0), x1.min(sw), y1.min(sh));
                if x1 <= x0 || y1 <= y0 {
                    continue;
                }
            }
            log.push(TextBox {
                frame: ctx.frame,
                x: x0,
                y: y0,
                w: x1 - x0,
                h: y1 - y0,
                px: px * k,
                lines,
                kind: BoxKind::Scene,
            });
        }
        if needs_fit {
            let Some(mut fit) = Pixmap::new(pm.width(), pm.height()) else {
                return;
            };
            let paint = PixmapPaint {
                quality: tiny_skia::FilterQuality::Bicubic,
                ..PixmapPaint::default()
            };
            fit.draw_pixmap(0, 0, layer.as_ref(), &paint, to_screen, None);
            layer = fit;
        }
        if r.style == Style::Chalk {
            chalk_noise(&mut layer);
        }
        pm.draw_pixmap(
            0,
            0,
            layer.as_ref(),
            &PixmapPaint::default(),
            Transform::identity(),
            None,
        );
    }
}

/// Scene kind definition. The registry and `vengine schema` read it.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "board",
    desc: "Text, arrows, boxes, photos and stamps on a blackboard or whiteboard",
    fields: &[
        vengine_core::kind::field(
            "style",
            "\"whiteboard\"|\"chalkboard\"",
            false,
            "Board look (default whiteboard)",
        ),
        vengine_core::kind::field(
            "items",
            "[{type, ...}]",
            false,
            "Items: text line arrow box circle underline strike cross list image stamp",
        ),
        vengine_core::kind::field(
            "camera",
            "array",
            false,
            "Keyframe camera in board coordinates (0–1)",
        ),
    ],
    example: r#"{"kind":"board","lines":["n01"],"items":[{"type":"text","text":"가","x":0.1,"y":0.1,"at":"n01.start"}]}"#,
    build: kind_build,
    validate: kind_validate,
};

/// Creates the renderer for the scene definition s.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(BoardScene::from_scene(s)?))
}

/// Checks the format of the scene body and returns the invalid fields and reasons.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("board", body)
}
