mod spotlight;

use std::path::Path;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use tiny_skia::{Color, FilterQuality, IntSize, Paint, Pixmap, PixmapPaint, Rect, Transform};
use vengine_core::camera::{Camera, View, place};
use vengine_core::effects::{prog, source_anchor};
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, ValidationError};
use vengine_text::{Align, Layout, Run, TextEngine, Weight};

type Result<T> = std::result::Result<T, Error>;

/// 출처(credit) 글자 크기. 자리는 차트 `source`와 같다(`vengine_core::effects::source_anchor`: 16:9 오른쪽 위, 9:16 왼쪽 아래).
const CREDIT_PX: f32 = 32.0;
/// 제목(heading) 글자 크기와 자리: 왼쪽 120px, 위 96px
const HEADING_PX: f32 = 72.0;
const HEADING_X: f32 = 120.0;
const HEADING_Y: f32 = 96.0;
/// 제목 뒤 어두운 띠: 위쪽 불투명도. 제목 아래 BAND_TAIL px에서 0이 된다.
const BAND_ALPHA: f32 = 0.62;
const BAND_TAIL: f32 = 110.0;
/// 확대율 허용 범위
const ZOOM_MAX: f32 = 3.0;

/// 그림을 상자에 맞추는 방식
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fit {
    /// 상자를 덮게 키우고 넘치는 가장자리를 가운데 기준으로 자른다. 결과는 정확히 상자 크기.
    Cover,
    /// 상자 안에 다 들게 줄인다. 결과는 비율을 지킨 상자 이하 크기.
    Contain,
}

/// PNG·JPEG를 읽어 `(w, h)` 상자에 맞춘 프리멀티플라이드 Pixmap으로 만든다(Lanczos3).
pub fn load_fitted(path: &Path, w: u32, h: u32, fit: Fit) -> std::result::Result<Pixmap, String> {
    let (w, h) = (w.max(1), h.max(1));
    let mut file = std::fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let slot = vengine_core::scene::raster::RasterSlot::open(
        &mut file,
        &format!("image:{fit:?}:{w}:{h}"),
        4,
    )
    .map_err(|e| format!("{}: {e}", path.display()))?;
    if let Some((iw, ih, data)) = slot.as_ref().and_then(|s| s.load()) {
        if let Some(pm) = IntSize::from_wh(iw, ih).and_then(|size| Pixmap::from_vec(data, size)) {
            eprintln!("prepare_cache image hit");
            return Ok(pm);
        }
    }
    let mut reader = image::ImageReader::new(std::io::BufReader::new(file));
    if let Ok(format) = image::ImageFormat::from_path(path) {
        reader.set_format(format);
    }
    let img = reader
        .with_guessed_format()
        .map_err(|e| format!("{}: {e}", path.display()))?
        .decode()
        .map_err(|e| format!("{}: 그림을 읽을 수 없다(PNG·JPEG만): {e}", path.display()))?;
    let img = match fit {
        Fit::Cover => img.resize_to_fill(w, h, image::imageops::FilterType::Lanczos3),
        Fit::Contain => img.resize(w, h, image::imageops::FilterType::Lanczos3),
    }
    .to_rgba8();
    let (iw, ih) = img.dimensions();
    let mut data = img.into_raw();
    for p in data.chunks_mut(4) {
        let a = p[3] as u32;
        for c in &mut p[..3] {
            *c = ((*c as u32 * a + 127) / 255) as u8;
        }
    }
    let size =
        IntSize::from_wh(iw, ih).ok_or_else(|| format!("{}: 그림 크기가 0이다", path.display()))?;
    if let Some(slot) = slot {
        if let Err(e) = slot.save(iw, ih, &data) {
            eprintln!("그림 캐시 저장 실패 ({}): {e}", path.display());
        }
    }
    Pixmap::from_vec(data, size).ok_or_else(|| format!("{}: 픽셀 변환 실패", path.display()))
}

fn default_zoom() -> [f32; 2] {
    [1.0, 1.06]
}

#[derive(Deserialize)]
struct Body {
    file: String,
    #[serde(default)]
    credit: Option<String>,
    #[serde(default)]
    fit: Option<String>,
    #[serde(default = "default_zoom")]
    zoom: [f32; 2],
    #[serde(default)]
    focus: Option<[f32; 2]>,
    #[serde(default)]
    heading: Option<String>,
    focus_region: Option<spotlight::Spec>,
    #[serde(default)]
    dim: f32,
    #[serde(default)]
    grade: Option<Value>,
    /// 키프레임 카메라(`vengine_core::camera`). 있으면 zoom·focus 대신 쓴다.
    #[serde(default)]
    camera: Option<Value>,
}

/// 본문의 형식·범위 오류를 사람이 읽는 문장으로. 없으면 빈 목록.
fn body_errors(b: &Body) -> Vec<String> {
    let mut out = Vec::new();
    if b.file.trim().is_empty() {
        out.push("file(그림 파일 경로)이 비어 있습니다".to_string());
    }
    let fit = b.fit.as_deref().unwrap_or("cover");
    if fit != "cover" && fit != "contain" {
        out.push(format!("fit \"{fit}\"는 cover 또는 contain이어야 합니다"));
    }
    for (i, z) in b.zoom.iter().enumerate() {
        if !(z.is_finite() && *z > 0.0 && *z <= ZOOM_MAX) {
            out.push(format!(
                "zoom[{i}] {z}는 0보다 크고 {ZOOM_MAX} 이하여야 합니다"
            ));
        } else if fit == "cover" && *z < 1.0 {
            out.push(format!(
                "zoom[{i}] {z}: cover에서는 1.0 이상이어야 합니다(작으면 가장자리가 비어 보인다)"
            ));
        }
    }
    if let Some(f) = b.focus {
        if f.iter().any(|v| !(0.0..=1.0).contains(v)) {
            out.push(format!("focus [{}, {}]는 0–1 범위여야 합니다", f[0], f[1]));
        }
    }
    if !(0.0..=1.0).contains(&b.dim) {
        out.push(format!("dim {}는 0–1 범위여야 합니다", b.dim));
    }
    if let Some(Err(e)) = b.grade.as_ref().map(vengine_core::grade::Grade::parse) {
        out.extend(e);
    }
    if let Some(c) = &b.camera {
        out.extend(vengine_core::camera::validate(c));
    }
    if let Some(region) = &b.focus_region {
        out.extend(region.errors());
    }
    out
}

/// image 본문 검사: file·fit·zoom·focus·dim. rights는 코어가 검사한다. 장면 번호는 코어가 채운다.
pub fn validate_body(kind: &str, body: &Value) -> Vec<ValidationError> {
    if kind != "image" {
        return Vec::new();
    }
    let err = |msg: String| ValidationError::InvalidBody {
        scene: 0,
        kind: kind.to_string(),
        msg,
    };
    match serde_json::from_value::<Body>(body.clone()) {
        Ok(b) => body_errors(&b)
            .into_iter()
            .chain(combination_errors(body))
            .map(err)
            .collect(),
        Err(e) => vec![err(format!("본문 형식 오류: {e}"))],
    }
}

fn combination_errors(body: &Value) -> Vec<String> {
    let following = body["overlays"]
        .as_array()
        .is_some_and(|items| items.iter().any(|item| item["follow_camera"] == true));
    let cuts = body["cuts"].as_array().is_some_and(|cuts| !cuts.is_empty());
    let camera = body["camera"]
        .as_array()
        .is_some_and(|keys| !keys.is_empty());
    let mut errors = Vec::new();
    if following && (!camera || cuts) {
        errors.push(
            "follow_camera를 쓰려면 camera 키가 하나 이상 필요하며 cuts는 함께 쓸 수 없습니다"
                .into(),
        );
    }
    if cuts && !body["focus_region"].is_null() {
        errors.push("focus_region과 cuts는 함께 쓸 수 없습니다".into());
    }
    errors
}

struct Ready {
    te: Arc<TextEngine>,
    /// 화면 × 최대 확대율 크기로 미리 맞춘 그림
    pic: Pixmap,
    /// pic이 화면 대비 몇 배로 만들어졌는지(최대 확대율, 1 이상)
    pre: f32,
    zoom: [f32; 2],
    focus: [f32; 2],
    dim: f32,
    heading: Option<Layout>,
    credit: Option<Layout>,
    camera: Option<Camera>,
    /// 화면 질감(비네트·그레인)이 있는 grade. 색 처리는 준비 때 pic에 이미 걸었다.
    grade: Option<vengine_core::grade::Grade>,
    focus_region: Option<spotlight::Ready>,
}

pub struct ImageScene {
    scene: Scene,
    ready: Option<Ready>,
}

impl ImageScene {
    /// 장면 정의 s를 읽어 렌더링에 사용할 객체를 만든다.
    pub fn from_scene(s: &Scene) -> Result<Self> {
        Ok(ImageScene {
            scene: s.clone(),
            ready: None,
        })
    }

    fn who(&self) -> String {
        format!("image 장면 [{}]", self.scene.lines.join(", "))
    }
}

/// 글자 좌우 여백: 세로 화면(9:16)은 80px, 가로 화면은 HEADING_X
fn margin(size: (u32, u32)) -> f32 {
    if size.0 < size.1 { 80.0 } else { HEADING_X }
}

impl SceneRenderer for ImageScene {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let who = self.who();
        let body: Body = serde_json::from_value(self.scene.body.clone())
            .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let rights = self
            .scene
            .body
            .get("rights")
            .and_then(Value::as_str)
            .unwrap_or("");
        if rights.trim().is_empty() {
            return Err(Error::Scene(format!("{who}: rights(사용 근거)가 필요하다")));
        }
        if let Some(e) = body_errors(&body)
            .into_iter()
            .chain(combination_errors(&self.scene.body))
            .next()
        {
            return Err(Error::Scene(format!("{who}: {e}")));
        }
        let path = ctx.episode_dir.join(&body.file);
        if !path.is_file() {
            return Err(Error::Scene(format!(
                "{who}: file 그림이 없다: {}",
                path.display()
            )));
        }
        let fit = if body.fit.as_deref() == Some("contain") {
            Fit::Contain
        } else {
            Fit::Cover
        };
        let camera = Camera::parse_for(body.camera.as_ref(), ctx.timeline, ctx.size.0 < ctx.size.1)
            .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let pre = match &camera {
            Some(c) => c.max_zoom(),
            None => body.zoom[0].max(body.zoom[1]).max(1.0),
        };
        let (w, h) = ctx.size;
        let mut pic = load_fitted(
            &path,
            (w as f32 * pre).round() as u32,
            (h as f32 * pre).round() as u32,
            fit,
        )
        .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        let grade = match body.grade.as_ref().map(vengine_core::grade::Grade::parse) {
            Some(Ok(g)) => {
                g.apply_scaled(&mut pic, w.min(h) as f32 / 1080.0 * pre);
                g.has_screen().then_some(g)
            }
            _ => None,
        };
        let theme = ctx.theme;
        let te = Arc::new(
            TextEngine::new(&[
                theme.font.medium.clone(),
                theme.font.bold.clone(),
                theme.font.extrabold.clone(),
            ])
            .map_err(|e| Error::Scene(e.to_string()))?,
        );
        let maxw = w as f32 - 2.0 * margin(ctx.size);
        let run = |t: &str, c: [u8; 4]| {
            vec![Run {
                text: t.to_string(),
                color: c,
            }]
        };
        let heading = body
            .heading
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                te.layout(
                    &run(s, theme.color.ink),
                    HEADING_PX,
                    Weight::ExtraBold,
                    maxw,
                )
            });
        let credit = body
            .credit
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|s| {
                te.layout(
                    &run(s, theme.color.ink),
                    CREDIT_PX,
                    Weight::Medium,
                    w as f32 * 0.6,
                )
            });
        let focus_region = body
            .focus_region
            .map(|region| region.prepare(ctx.timeline))
            .transpose()
            .map_err(|e| Error::Scene(format!("{who}: {e}")))?;
        self.ready = Some(Ready {
            te,
            pic,
            pre,
            zoom: body.zoom,
            focus: body.focus.unwrap_or([0.5, 0.5]),
            dim: body.dim,
            heading,
            credit,
            camera,
            grade,
            focus_region,
        });
        Ok(())
    }

    fn camera_transform(&self, ctx: &DrawCtx) -> Option<Transform> {
        let ready = self.ready.as_ref()?;
        ready.camera.as_ref()?;
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let photo = zoom_transform(ready, ctx, w, h);
        let (pw, ph) = (
            ready.pic.width() as f32 / ready.pre,
            ready.pic.height() as f32 / ready.pre,
        );
        let zoom = photo.sx * ready.pre;
        Some(Transform::from_row(
            zoom,
            0.0,
            0.0,
            zoom,
            photo.tx - (w - pw) * 0.5 * zoom,
            photo.ty - (h - ph) * 0.5 * zoom,
        ))
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let bg = ctx.theme.color.bg;
        pm.fill(Color::from_rgba8(bg[0], bg[1], bg[2], 255));
        let Some(r) = &self.ready else { return };
        let (w, h) = (ctx.size.0 as f32, ctx.size.1 as f32);
        let photo = zoom_transform(r, ctx, w, h);
        pm.draw_pixmap(
            0,
            0,
            r.pic.as_ref(),
            &PixmapPaint {
                quality: FilterQuality::Bilinear,
                ..PixmapPaint::default()
            },
            photo,
            None,
        );
        if r.dim > 0.0 {
            fill_rect(pm, 0.0, 0.0, w, h, [0, 0, 0, 255], r.dim);
        }
        if let Some(g) = &r.grade {
            g.apply_screen(pm, ctx.frame);
        }
        if let Some(region) = &r.focus_region {
            region.draw(
                pm,
                ctx,
                photo,
                (r.pic.width() as f32, r.pic.height() as f32),
            );
        }
        if let Some(head) = &r.heading {
            let band = HEADING_Y + head.height + BAND_TAIL;
            vengine_core::draw::black_band(
                pm,
                0.,
                band,
                &[(0., BAND_ALPHA), (0.55, BAND_ALPHA * 0.6), (1., 0.)],
            );
            log.push(r.te.draw(pm, head, margin(ctx.size), HEADING_Y, Align::Left, 1.0, 0.0));
        }
        if let Some(c) = &r.credit {
            let (x, y, right) = source_anchor(ctx.size, c.height);
            log.push(r.te.draw_credit(
                pm,
                c,
                x,
                y,
                if right { Align::Right } else { Align::Left },
                1.0,
            ));
        }
    }
}

/// 장면 진행도에 따라 zoom[0]→zoom[1]로 천천히 확대한다(Ken Burns). focus 점은 화면에서 제자리에 있다.
/// `camera`가 있으면 그 키를 따른다(초점이 화면 가운데로 오고, 그림 가장자리 밖은 보이지 않게 당긴다).
fn zoom_transform(r: &Ready, ctx: &DrawCtx, w: f32, h: f32) -> Transform {
    if let Some(cam) = &r.camera {
        let (pw, ph) = (r.pic.width() as f32 / r.pre, r.pic.height() as f32 / r.pre);
        let view = cam.state(
            ctx.t,
            View {
                x: 0.5,
                y: 0.5,
                zoom: 1.0,
            },
        );
        let (z, left, top) = place(view, (pw, ph), (0.0, 0.0, w, h), 0.0);
        let s = z / r.pre;
        return Transform::from_row(s, 0.0, 0.0, s, left, top);
    }
    let u = prog(ctx.t, ctx.span.0, ctx.span.1);
    let z = r.zoom[0] + (r.zoom[1] - r.zoom[0]) * u;
    let (pw, ph) = (r.pic.width() as f32, r.pic.height() as f32);
    let s1 = 1.0 / r.pre;
    let s = z * s1;
    let (fx, fy) = (r.focus[0] * pw, r.focus[1] * ph);
    let (sx, sy) = ((w - pw * s1) / 2.0 + fx * s1, (h - ph * s1) / 2.0 + fy * s1);
    Transform::from_row(s, 0.0, 0.0, s, sx - fx * s, sy - fy * s)
}

fn fill_rect(pm: &mut Pixmap, x: f32, y: f32, w: f32, h: f32, c: [u8; 4], alpha: f32) {
    if let Some(rect) = Rect::from_xywh(x, y, w, h) {
        let mut p = Paint::default();
        p.set_color_rgba8(
            c[0],
            c[1],
            c[2],
            (255.0 * alpha.clamp(0.0, 1.0)).round() as u8,
        );
        pm.fill_rect(rect, &p, Transform::identity(), None);
    }
}

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "image",
    desc: "사진 한 장(Ken Burns 확대)",
    fields: &[
        vengine_core::kind::field("file", "경로", true, "PNG·JPEG(base_dir 기준)"),
        vengine_core::kind::field("rights", "문자열", true, "사용 근거(비면 검증 오류)"),
        vengine_core::kind::field("credit", "문자열", false, "작은 출처 글자"),
        vengine_core::kind::field("fit", "\"cover\"|\"contain\"", false, "맞춤(기본 cover)"),
        vengine_core::kind::field("zoom", "[처음, 끝]", false, "확대(기본 [1.0, 1.06])"),
        vengine_core::kind::field("focus", "[x, y]", false, "확대 중심(0–1)"),
        vengine_core::kind::field(
            "focus_region",
            "객체",
            false,
            "사진 좌표 ellipse 또는 polygon 구역 밖을 어둡게",
        ),
        vengine_core::kind::field("heading", "문자열", false, "왼쪽 위 제목"),
        vengine_core::kind::field("dim", "0–1", false, "검정으로 덮는 정도"),
        vengine_core::kind::field("caption_box", "불리언", false, "자막 뒤 배경 상자"),
        vengine_core::kind::field("grade", "객체", false, "색 처리"),
        vengine_core::kind::field("camera", "배열", false, "키프레임 카메라(zoom·focus 대신)"),
        vengine_core::kind::field("cuts", "배열", false, "장면 안 컷 전환"),
    ],
    example: r#"{"kind":"image","lines":["n01"],"file":"a.png","rights":"자체"}"#,
    build: kind_build,
    validate: kind_validate,
};

/// 장면 정의 s에 해당하는 렌더러를 생성한다.
fn kind_build(s: &Scene, _: &vengine_core::kind::SceneBuilder) -> Result<Box<dyn SceneRenderer>> {
    Ok(Box::new(ImageScene::from_scene(s)?))
}

/// 장면 본문 body의 형식을 검사해 잘못된 필드와 이유를 반환한다.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_body("image", body)
}
