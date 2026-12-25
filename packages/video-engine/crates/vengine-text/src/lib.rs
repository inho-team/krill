use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};

use cosmic_text::fontdb::Database;
use cosmic_text::{
    Attrs, Buffer, Color, Family, FontSystem, LayoutGlyph, Metrics, Shaping, SwashCache,
    Weight as CtWeight, Wrap,
};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

thread_local! {
    static POOL: RefCell<HashMap<u64, (FontSystem, SwashCache)>> = RefCell::new(HashMap::new());
}
use tiny_skia::{FillRule, Paint, PathBuilder, Pixmap, PixmapPaint, Transform};
use vengine_core::TextBox;
use vengine_core::Theme;

const FALLBACK_FONT: &str = "/System/Library/Fonts/AppleSDGothicNeo.ttc";
const PRIMARY_FAMILY: &str = "Pretendard";
const FALLBACK_FAMILY: &str = "Apple SD Gothic Neo";
const LINE_HEIGHT: f32 = 1.3;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("글꼴 파일을 읽을 수 없음 {0}: {1}")]
    Font(PathBuf, std::io::Error),
}

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Weight {
    Medium,
    SemiBold,
    Bold,
    ExtraBold,
}

impl Weight {
    fn value(self) -> u16 {
        match self {
            Weight::Medium => 500,
            Weight::SemiBold => 600,
            Weight::Bold => 700,
            Weight::ExtraBold => 800,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Align {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone)]
pub struct Run {
    pub text: String,
    pub color: [u8; 4],
}

/// 글자 그림자: 글자 모양을 흐리게 번진 검정 층으로 (dx, dy)만큼 밀어 글자 아래에 깐다.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shadow {
    pub dx: f32,
    pub dy: f32,
    /// 번짐 반경(px). 상자 흐림 3회로 가우스 흐림에 가깝게 만든다.
    pub blur: f32,
    /// 그림자 진하기(0–1)
    pub opacity: f32,
}

/// 한 색 구간(run)이 한 줄에서 차지하는 가로 구간. 좌표는 레이아웃 상자 왼쪽 위 기준이다.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RunSpan {
    /// `layout`에 준 `runs`의 순번
    pub run: usize,
    pub x0: f32,
    pub x1: f32,
    /// 그 줄의 baseline y
    pub baseline: f32,
}

const MAX_LAYER_BYTES: usize = 32 * 1024 * 1024;
static LAYERS: Mutex<VecDeque<Arc<TextLayers>>> = Mutex::new(VecDeque::new());

#[derive(PartialEq)]
struct LayerKey {
    engine: u64,
    width: f32,
    height: f32,
    align: Align,
    outline: f32,
    shadow: Option<Shadow>,
}

struct LayerEntry {
    key: LayerKey,
    pixels: Weak<TextLayers>,
}

struct TextLayers {
    glyphs: Pixmap,
    effect: Option<Pixmap>,
}

impl TextLayers {
    /// 글자와 효과의 RGBA 버퍼가 차지하는 바이트 수를 반환한다.
    fn bytes(&self) -> usize {
        self.glyphs.data().len() + self.effect.as_ref().map_or(0, |p| p.data().len())
    }
}

/// 셰이핑·줄바꿈이 끝난 글자 덩어리. `draw`가 그대로 그린다.
pub struct Layout {
    pub lines: usize,
    pub width: f32,
    pub height: f32,
    /// .notdef(글리프 없음)로 해석된 글리프 수
    pub missing_glyphs: usize,
    px: f32,
    text: Box<str>,
    /// (글리프, 줄 baseline y, 줄 너비). 글꼴 시스템에 묶이지 않은 값이다.
    glyphs: Box<[(LayoutGlyph, f32, f32)]>,
    /// glyphs와 같은 순서. 공백 글리프인지
    spaces: Box<[bool]>,
    layers: Mutex<Option<Box<LayerEntry>>>,
}

impl Layout {
    /// 같은 key가 반복될 때만 build 결과를 보관하고 전체 픽셀 예산을 넘으면 오래된 층을 내보낸다.
    fn layers(
        &self,
        key: LayerKey,
        build: impl FnOnce() -> Option<TextLayers>,
    ) -> Option<Arc<TextLayers>> {
        let mut last = self.layers.lock().unwrap_or_else(|e| e.into_inner());
        let Some(cached) = last.as_mut().filter(|entry| entry.key == key) else {
            *last = Some(Box::new(LayerEntry {
                key,
                pixels: Weak::new(),
            }));
            drop(last);
            return build().map(Arc::new);
        };
        if let Some(hit) = cached.pixels.upgrade() {
            return Some(hit);
        }
        let layers = Arc::new(build()?);
        if layers.bytes() <= MAX_LAYER_BYTES {
            let mut pool = LAYERS.lock().unwrap_or_else(|e| e.into_inner());
            pool.retain(|p| Arc::weak_count(p) > 0);
            let mut bytes = pool.iter().map(|p| p.bytes()).sum::<usize>() + layers.bytes();
            while bytes > MAX_LAYER_BYTES {
                let Some(old) = pool.pop_front() else { break };
                bytes -= old.bytes();
            }
            cached.pixels = Arc::downgrade(&layers);
            pool.push_back(layers.clone());
        }
        Some(layers)
    }

    /// 줄바꿈이 반영된 텍스트(줄 구분은 `\n`)
    pub fn text(&self) -> &str {
        &self.text
    }

    /// 글자 크기(px)
    pub fn px(&self) -> f32 {
        self.px
    }

    /// 첫 글리프의 색(색 구간이 하나인 글자에서 다시 레이아웃할 때 쓴다)
    pub fn first_color(&self) -> Option<[u8; 4]> {
        self.glyphs
            .first()
            .and_then(|(g, _, _)| g.color_opt)
            .map(|c| [c.r(), c.g(), c.b(), c.a()])
    }

    /// 색 구간마다 줄별 가로 구간(앞뒤 공백 제외). `align`은 `draw`에 줄 정렬과 같아야 한다.
    /// 밑줄처럼 특정 구간에 붙는 장식을 그릴 때 쓴다.
    pub fn run_spans(&self, align: Align) -> Vec<RunSpan> {
        let mut out: Vec<RunSpan> = Vec::new();
        for ((g, line_y, line_w), &space) in self.glyphs.iter().zip(&self.spaces) {
            if space {
                continue;
            }
            let shift = match align {
                Align::Left => 0.0,
                Align::Center => (self.width - line_w) / 2.0,
                Align::Right => self.width - line_w,
            };
            let (x0, x1) = (shift + g.x, shift + g.x + g.w);
            match out.last_mut() {
                Some(last) if last.run == g.metadata && last.baseline == *line_y => {
                    last.x0 = last.x0.min(x0);
                    last.x1 = last.x1.max(x1);
                }
                _ => out.push(RunSpan {
                    run: g.metadata,
                    x0,
                    x1,
                    baseline: *line_y,
                }),
            }
        }
        out
    }
}

pub struct TextEngine {
    id: u64,
    db: Arc<Database>,
    family: String,
}

impl TextEngine {
    /// 지정한 글꼴 파일을 등록한다. Pretendard가 없으면 AppleSDGothicNeo로 대체하고 경고한다.
    /// 시스템 글꼴은 혼합 문자 대체용으로 그대로 둔다.
    pub fn new(font_paths: &[PathBuf]) -> Result<Self> {
        let mut db = Database::new();
        db.load_system_fonts();
        let mut paths: Vec<PathBuf> = font_paths.to_vec();
        for p in font_paths {
            let (Some(stem), Some(ext)) = (
                p.file_stem().and_then(|s| s.to_str()),
                p.extension().and_then(|s| s.to_str()),
            ) else {
                continue;
            };
            if let Some(name) = stem.strip_suffix("-Bold") {
                let semi = p.with_file_name(format!("{name}-SemiBold.{ext}"));
                if semi.exists() && !paths.contains(&semi) {
                    paths.push(semi);
                }
            }
        }
        for p in &paths {
            match std::fs::read(p) {
                Ok(data) => db.load_font_data(data),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    eprintln!("경고: 글꼴 파일이 없어 건너뜀: {}", p.display());
                }
                Err(e) => return Err(Error::Font(p.clone(), e)),
            }
        }
        let family = if db
            .faces()
            .any(|f| f.families.iter().any(|(n, _)| n == PRIMARY_FAMILY))
        {
            PRIMARY_FAMILY
        } else {
            eprintln!("경고: Pretendard를 찾지 못해 AppleSDGothicNeo로 대체함");
            if let Ok(data) = std::fs::read(FALLBACK_FONT) {
                db.load_font_data(data);
            }
            FALLBACK_FAMILY
        };
        Ok(Self {
            id: NEXT_ID.fetch_add(1, Ordering::Relaxed),
            db: Arc::new(db),
            family: family.to_string(),
        })
    }

    /// 현재 스레드 전용 FontSystem·SwashCache로 실행한다. 같은 db를 복제하므로 글꼴 id가 스레드 간에 같다.
    fn with_fs<R>(&self, f: impl FnOnce(&mut FontSystem, &mut SwashCache) -> R) -> R {
        POOL.with(|pool| {
            let mut pool = pool.borrow_mut();
            let (fs, cache) = pool.entry(self.id).or_insert_with(|| {
                let fs =
                    FontSystem::new_with_locale_and_db("ko-KR".to_string(), (*self.db).clone());
                (fs, SwashCache::new())
            });
            f(fs, cache)
        })
    }

    fn attrs<'a>(&'a self, weight: Weight, color: [u8; 4], run: usize) -> Attrs<'a> {
        Attrs::new()
            .metadata(run)
            .family(Family::Name(&self.family))
            .weight(CtWeight(weight.value()))
            .color(Color::rgba(color[0], color[1], color[2], color[3]))
    }

    fn shape(
        &self,
        fs: &mut FontSystem,
        spans: &[(String, [u8; 4])],
        px: f32,
        weight: Weight,
    ) -> Buffer {
        let mut buf = Buffer::new(fs, Metrics::new(px, px * LINE_HEIGHT));
        buf.set_wrap(fs, Wrap::None);
        buf.set_size(fs, None, None);
        let default = self.attrs(weight, [255, 255, 255, 255], 0);
        buf.set_rich_text(
            fs,
            spans
                .iter()
                .enumerate()
                .map(|(i, (t, c))| (t.as_str(), self.attrs(weight, *c, i))),
            &default,
            Shaping::Advanced,
            None,
        );
        buf.shape_until_scroll(fs, false);
        buf
    }

    /// 셰이핑과 줄바꿈. 어절(공백) 단위로 나누고, 한 어절이 max_width를 넘을 때만 글자 단위로 끊는다.
    pub fn layout(&self, runs: &[Run], px: f32, weight: Weight, max_width: f32) -> Layout {
        self.with_fs(|fs, _| self.layout_in(fs, runs, px, weight, max_width))
    }

    fn layout_in(
        &self,
        fs: &mut FontSystem,
        runs: &[Run],
        px: f32,
        weight: Weight,
        max_width: f32,
    ) -> Layout {
        let spans: Vec<(String, [u8; 4])> =
            runs.iter().map(|r| (r.text.clone(), r.color)).collect();
        let full: String = spans.iter().map(|s| s.0.as_str()).collect();

        let probe = self.shape(fs, &spans, px, weight);
        let mut para_starts = vec![0usize];
        para_starts.extend(full.match_indices('\n').map(|(i, _)| i + 1));
        let mut breaks: Vec<(usize, bool)> = Vec::new();
        for run in probe.layout_runs() {
            let base = para_starts.get(run.line_i).copied().unwrap_or(0);
            let g = run.glyphs;
            let is_space = |i: usize| run.text.get(g[i].start..g[i].end) == Some(" ");
            let mut i = 0;
            let mut line_start = 0;
            let mut cand: Option<usize> = None;
            while i < g.len() {
                if is_space(i) {
                    if i > line_start {
                        cand = Some(i);
                    }
                    i += 1;
                    continue;
                }
                let origin = g[line_start].x;
                if g[i].x + g[i].w - origin > max_width && i > line_start {
                    if let Some(c) = cand.filter(|&c| c > line_start) {
                        breaks.push((base + g[c].start, true));
                        line_start = c + 1;
                        cand = None;
                        i = line_start;
                    } else {
                        breaks.push((base + g[i].start, false));
                        line_start = i;
                        cand = None;
                        i += 1;
                    }
                    continue;
                }
                i += 1;
            }
        }

        let mut out: Vec<(String, [u8; 4])> = Vec::new();
        let mut pos = 0usize;
        for (text, color) in &spans {
            let mut s = String::new();
            for (off, ch) in text.char_indices() {
                let b = pos + off;
                match breaks.iter().find(|(p, _)| *p == b) {
                    Some((_, true)) => {
                        s.push('\n');
                        continue;
                    }
                    Some((_, false)) => {
                        s.push('\n');
                        s.push(ch);
                    }
                    None => s.push(ch),
                }
            }
            pos += text.len();
            out.push((s, *color));
        }
        let wrapped: String = out.iter().map(|s| s.0.as_str()).collect();
        let buffer = self.shape(fs, &out, px, weight);

        let (mut lines, mut width, mut missing) = (0, 0f32, 0);
        let mut glyphs = Vec::new();
        let mut spaces = Vec::new();
        for run in buffer.layout_runs() {
            glyphs.extend(
                run.glyphs
                    .iter()
                    .map(|g| (g.clone(), run.line_y, run.line_w)),
            );
            spaces.extend(run.glyphs.iter().map(|g| {
                run.text
                    .get(g.start..g.end)
                    .is_none_or(|t| t.trim().is_empty())
            }));
            lines += 1;
            width = width.max(run.line_w);
            missing += run.glyphs.iter().filter(|g| g.glyph_id == 0).count();
        }
        Layout {
            lines,
            width,
            height: lines as f32 * px * LINE_HEIGHT,
            missing_glyphs: missing,
            px,
            text: wrapped.into_boxed_str(),
            glyphs: glyphs.into_boxed_slice(),
            spaces: spaces.into_boxed_slice(),
            layers: Mutex::default(),
        }
    }

    /// `x`를 기준으로 정렬하고 `y`는 상자 위쪽이다. `outline`(px)이 0보다 크면 검정 70% 외곽선을 먼저 그린다.
    #[expect(
        clippy::too_many_arguments,
        reason = "기존 장면 크레이트가 사용하는 공개 그리기 함수의 호출 규약을 유지한다"
    )]
    pub fn draw(
        &self,
        pm: &mut Pixmap,
        layout: &Layout,
        x: f32,
        y: f32,
        align: Align,
        alpha: f32,
        outline: f32,
    ) -> TextBox {
        self.draw_inner(pm, layout, x, y, align, alpha, outline, None, false)
    }

    /// `draw`와 같지만 글자 상자를 정수 픽셀로 반올림하지 않고 소수 픽셀 자리에 그린다(쌍선형 보간).
    /// 지도 라벨처럼 매 프레임 조금씩 움직이는 점에 붙은 글자에 쓴다. 반올림하면 글자만 1px씩 튄다.
    #[allow(clippy::too_many_arguments)]
    pub fn draw_subpixel(
        &self,
        pm: &mut Pixmap,
        layout: &Layout,
        x: f32,
        y: f32,
        align: Align,
        alpha: f32,
        outline: f32,
    ) -> TextBox {
        self.draw_inner(pm, layout, x, y, align, alpha, outline, None, true)
    }

    /// `draw`와 같지만 외곽선 대신 흐린 그림자(`shadow`)를 글자 아래에 깐다.
    #[expect(
        clippy::too_many_arguments,
        reason = "기존 장면 크레이트가 사용하는 공개 그리기 함수의 호출 규약을 유지한다"
    )]
    pub fn draw_shadowed(
        &self,
        pm: &mut Pixmap,
        layout: &Layout,
        x: f32,
        y: f32,
        align: Align,
        alpha: f32,
        shadow: Shadow,
    ) -> TextBox {
        self.draw_inner(pm, layout, x, y, align, alpha, 0.0, Some(shadow), false)
    }

    #[allow(clippy::too_many_arguments)]
    fn draw_inner(
        &self,
        pm: &mut Pixmap,
        layout: &Layout,
        x: f32,
        y: f32,
        align: Align,
        alpha: f32,
        outline: f32,
        shadow: Option<Shadow>,
        subpixel: bool,
    ) -> TextBox {
        let left = match align {
            Align::Left => x,
            Align::Center => x - layout.width / 2.0,
            Align::Right => x - layout.width,
        };
        let reach = shadow.map_or(0.0, |s| s.blur * 2.0 + s.dx.abs().max(s.dy.abs()));
        let pad = outline.max(reach).ceil().max(0.0) as i32 + 2;
        let (sw, sh) = (
            layout.width.ceil() as u32 + 2 * pad as u32,
            layout.height.ceil() as u32 + 2 * pad as u32,
        );
        let tb = TextBox {
            frame: 0,
            x: left,
            y,
            w: layout.width,
            h: layout.height,
            px: layout.px,
            lines: layout.lines,
            kind: Default::default(),
        };
        let key = LayerKey {
            engine: self.id,
            width: layout.width,
            height: layout.height,
            align,
            outline,
            shadow,
        };
        let Some(layers) = layout.layers(key, || {
            let mut scratch = Pixmap::new(sw.max(1), sh.max(1))?;
            self.with_fs(|fs, cache| {
                let (sw_i, sh_i) = (sw as i32, sh as i32);
                let data = scratch.data_mut();
                for (glyph, line_y, line_w) in &layout.glyphs {
                    let shift = match align {
                        Align::Left => 0.0,
                        Align::Center => (layout.width - line_w) / 2.0,
                        Align::Right => layout.width - line_w,
                    };
                    let phys = glyph.physical((shift + pad as f32, line_y + pad as f32), 1.0);
                    let base = glyph.color_opt.unwrap_or(Color::rgb(255, 255, 255));
                    cache.with_pixels(fs, phys.cache_key, base, |gx, gy, c| {
                        let (px, py) = (phys.x + gx, phys.y + gy);
                        if px < 0 || py < 0 || px >= sw_i || py >= sh_i || c.a() == 0 {
                            return;
                        }
                        let i = ((py * sw_i + px) * 4) as usize;
                        let a = c.a() as f32 / 255.0;
                        for (k, v) in [c.r(), c.g(), c.b()].into_iter().enumerate() {
                            let s = v as f32 * a;
                            data[i + k] =
                                (s + data[i + k] as f32 * (1.0 - a)).round().min(255.0) as u8;
                        }
                        data[i + 3] = (c.a() as f32 + data[i + 3] as f32 * (1.0 - a))
                            .round()
                            .min(255.0) as u8;
                    });
                }
            });

            let effect = if outline > 0. {
                Some(outline_mask(&scratch, outline))
            } else {
                shadow.map(|s| shadow_mask(&scratch, s.blur, s.opacity))
            };
            Some(TextLayers {
                glyphs: scratch,
                effect,
            })
        }) else {
            return tb;
        };
        let paint = PixmapPaint {
            opacity: alpha.clamp(0., 1.),
            ..PixmapPaint::default()
        };
        let mut blit = |src: &Pixmap, dx: f32, dy: f32| {
            if subpixel {
                vengine_core::draw::draw_pixmap_subpixel(
                    pm,
                    src.as_ref(),
                    &paint,
                    Transform::from_translate(left - pad as f32 + dx, y - pad as f32 + dy),
                );
            } else {
                pm.draw_pixmap(
                    left.round() as i32 - pad + dx.round() as i32,
                    y.round() as i32 - pad + dy.round() as i32,
                    src.as_ref(),
                    &paint,
                    Transform::identity(),
                    None,
                );
            }
        };
        if let Some(effect) = &layers.effect {
            let (dx, dy) = shadow.map_or((0., 0.), |s| (s.dx, s.dy));
            blit(effect, dx, dy);
        }
        blit(&layers.glyphs, 0., 0.);
        tb
    }
}

impl TextEngine {
    /// 출처(credit·차트 source) 글자. 배경 밝기와 무관하게 읽히도록 글자 뒤에 반투명 띠(밝은 글자면 어두운 띠,
    /// 어두운 글자면 밝은 띠)를 깔고 얇은 외곽선을 둘러 그린다. 모든 장면 종류가 이 함수로 출처를 그린다.
    pub fn draw_credit(
        &self,
        pm: &mut Pixmap,
        layout: &Layout,
        x: f32,
        y: f32,
        align: Align,
        alpha: f32,
    ) -> TextBox {
        let a = alpha.clamp(0.0, 1.0);
        let (px, py) = (layout.px * CREDIT_BAND_PAD_X, layout.px * CREDIT_BAND_PAD_Y);
        let x = match align {
            Align::Left => x + px,
            Align::Center => x,
            Align::Right => x - px,
        };
        if a > 0.0 && layout.width > 0.0 {
            let left = match align {
                Align::Left => x,
                Align::Center => x - layout.width / 2.0,
                Align::Right => x - layout.width,
            };
            let band = credit_band_color(layout.first_color());
            let fill = [
                band[0],
                band[1],
                band[2],
                (band[3] as f32 * a).round() as u8,
            ];
            fill_round_rect(
                pm,
                left - px,
                y - py,
                layout.width + 2.0 * px,
                layout.height + 2.0 * py,
                layout.px * 0.3,
                fill,
            );
        }
        self.draw(pm, layout, x, y, align, a, CREDIT_OUTLINE)
    }
}

/// 출처 띠 여백(글자 크기 배수)과 외곽선 두께(px)
const CREDIT_BAND_PAD_X: f32 = 0.45;
const CREDIT_BAND_PAD_Y: f32 = 0.12;
const CREDIT_OUTLINE: f32 = 1.5;

/// 글자 색의 밝기로 띠 색을 고른다: 밝은 글자 → 검정 60%, 어두운 글자 → 흰색 72%.
fn credit_band_color(text: Option<[u8; 4]>) -> [u8; 4] {
    let [r, g, b, _] = text.unwrap_or([255, 255, 255, 255]);
    let luma = 0.2126 * r as f32 + 0.7152 * g as f32 + 0.0722 * b as f32;
    if luma >= 128.0 {
        [0, 0, 0, 153]
    } else {
        [255, 255, 255, 184]
    }
}

fn fill_round_rect(pm: &mut Pixmap, x: f32, y: f32, w: f32, h: f32, r: f32, c: [u8; 4]) {
    if !(w > 0.0 && h > 0.0) || c[3] == 0 {
        return;
    }
    let r = r.min(w / 2.0).min(h / 2.0).max(0.0);
    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.quad_to(x + w, y, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.quad_to(x + w, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.quad_to(x, y + h, x, y + h - r);
    pb.line_to(x, y + r);
    pb.quad_to(x, y, x + r, y);
    pb.close();
    let Some(path) = pb.finish() else { return };
    let mut paint = Paint::default();
    paint.set_color_rgba8(c[0], c[1], c[2], c[3]);
    paint.anti_alias = true;
    pm.fill_path(
        &path,
        &paint,
        FillRule::Winding,
        Transform::identity(),
        None,
    );
}

/// 그림 src와 크기가 같은 투명한 층
fn blank_like(src: &Pixmap) -> Pixmap {
    let mut layer = src.clone();
    layer.data_mut().fill(0);
    layer
}

/// 글자 알파를 8방향으로 radius만큼 밀어 합친 뒤 검정 70%로 칠한 외곽선 층
fn outline_mask(src: &Pixmap, radius: f32) -> Pixmap {
    let (w, h) = (src.width() as i32, src.height() as i32);
    let mut dst = blank_like(src);
    let alpha: Vec<u8> = src.data().chunks(4).map(|p| p[3]).collect();
    let d = (radius / std::f32::consts::SQRT_2).round() as i32;
    let r = radius.round() as i32;
    let offs = [
        (r, 0),
        (-r, 0),
        (0, r),
        (0, -r),
        (d, d),
        (d, -d),
        (-d, d),
        (-d, -d),
    ];
    let out = dst.data_mut();
    for y in 0..h {
        for x in 0..w {
            let mut m = 0u8;
            for (ox, oy) in offs {
                let (sx, sy) = (x - ox, y - oy);
                if sx >= 0 && sy >= 0 && sx < w && sy < h {
                    m = m.max(alpha[(sy * w + sx) as usize]);
                }
            }
            out[((y * w + x) * 4 + 3) as usize] = (m as f32 * 0.7).round() as u8;
        }
    }
    dst
}

/// 글자 알파를 상자 흐림 3회(가로·세로)로 번지게 한 뒤 검정 `opacity`로 칠한 그림자 층
fn shadow_mask(src: &Pixmap, blur: f32, opacity: f32) -> Pixmap {
    let (w, h) = (src.width() as usize, src.height() as usize);
    let mut a: Vec<f32> = src.data().chunks(4).map(|p| p[3] as f32).collect();
    let r = (blur.round() as usize).max(1);
    let mut tmp = vec![0f32; a.len()];
    for _ in 0..3 {
        box_blur(&a, &mut tmp, w, h, r, true);
        box_blur(&tmp, &mut a, w, h, r, false);
    }
    let mut dst = blank_like(src);
    let k = opacity.clamp(0.0, 1.0);
    for (px, v) in dst.data_mut().chunks_mut(4).zip(&a) {
        px[3] = (v * k).round().clamp(0.0, 255.0) as u8;
    }
    dst
}

/// 반경 r 이동 평균(가장자리 밖은 0). `horiz`면 가로, 아니면 세로 방향
fn box_blur(src: &[f32], dst: &mut [f32], w: usize, h: usize, r: usize, horiz: bool) {
    let (n, m) = if horiz { (h, w) } else { (w, h) };
    let at = |o: usize, i: usize| if horiz { o * w + i } else { i * w + o };
    let norm = 1.0 / (2 * r + 1) as f32;
    for o in 0..n {
        let mut acc = 0f32;
        for i in 0..=r.min(m - 1) {
            acc += src[at(o, i)];
        }
        for i in 0..m {
            dst[at(o, i)] = acc * norm;
            if i + r + 1 < m {
                acc += src[at(o, i + r + 1)];
            }
            if i >= r {
                acc -= src[at(o, i - r)];
            }
        }
    }
}

/// 테마의 글꼴 세 가지로 글자 엔진을 만든다(제목·카드·자막·쪽 번호가 함께 쓴다).
pub fn engine_for(theme: &Theme) -> std::result::Result<Arc<TextEngine>, vengine_core::Error> {
    TextEngine::new(&[
        theme.font.medium.clone(),
        theme.font.bold.clone(),
        theme.font.extrabold.clone(),
    ])
    .map(Arc::new)
    .map_err(|e| vengine_core::Error::Scene(e.to_string()))
}

/// 색상 성분 c를 그리기 엔진의 RGBA 색상으로 변환한다.
pub fn color(c: [u8; 4]) -> tiny_skia::Color {
    tiny_skia::Color::from_rgba8(c[0], c[1], c[2], c[3])
}

#[cfg(test)]
mod layer_tests {
    use super::*;

    /// 반복 호출과 정렬·효과 변경, 소수점 이동에서 매번 새로 그린 결과와 비교한다.
    #[test]
    fn cached_layers_match_fresh_layout() {
        let engine = TextEngine::new(&[]).unwrap();
        let build = || {
            engine.layout(
                &[Run {
                    text: "Frame 1\nTwo".into(),
                    color: [243, 113, 71, 230],
                }],
                32.,
                Weight::Bold,
                255.,
            )
        };
        let layout = build();
        let shadow = Shadow {
            dx: 2.6,
            dy: 3.4,
            blur: 4.,
            opacity: 0.72,
        };
        for (align, outline, shade) in [
            (Align::Center, 0., Some(shadow)),
            (Align::Left, 1.5, None),
            (Align::Right, 0., None),
            (
                Align::Right,
                0.,
                Some(Shadow {
                    opacity: 0.35,
                    ..shadow
                }),
            ),
        ] {
            for i in 0..4 {
                let draw = |l: &Layout| {
                    let mut pm = Pixmap::new(360, 180).unwrap();
                    pm.fill(tiny_skia::Color::from_rgba8(83, 99, 201, 239));
                    engine.draw_inner(
                        &mut pm,
                        l,
                        155.3 + i as f32,
                        14.6,
                        align,
                        1. - 0.15 * i as f32,
                        outline,
                        shade,
                        i == 3,
                    );
                    pm
                };
                assert!(draw(&layout).data() == draw(&build()).data());
            }
        }
        assert!(
            layout
                .layers
                .lock()
                .unwrap()
                .as_ref()
                .unwrap()
                .pixels
                .upgrade()
                .is_some()
        );
    }
}
