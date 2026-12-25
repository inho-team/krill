use serde::Deserialize;
use serde_json::{Map, Value, json};
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, TimeRef};

type Result<T> = std::result::Result<T, Error>;

/// 확대율 허용 범위(footage·image와 같다)
const ZOOM_MAX: f32 = 3.0;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CutSpec {
    at: TimeRef,
    #[serde(default)]
    clip: Option<String>,
    #[serde(default)]
    image: Option<String>,
    #[serde(default, rename = "in")]
    from: Option<f64>,
    #[serde(default)]
    zoom: Option<[f32; 2]>,
    #[serde(default)]
    fit: Option<String>,
    #[serde(default)]
    grade: Option<Value>,
    #[serde(default)]
    focus: Option<[f32; 2]>,
    #[serde(default)]
    rights: Option<String>,
}

/// 장면에 컷이 하나라도 있는지
pub fn has_cuts(scene: &Scene) -> bool {
    scene
        .body
        .get("cuts")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty())
}

fn spec_errors(c: &CutSpec) -> Vec<String> {
    let mut out = Vec::new();
    let blank = |s: &Option<String>| s.as_deref().is_some_and(|s| s.trim().is_empty());
    match (&c.clip, &c.image) {
        (Some(_), Some(_)) => out.push("clip과 image 중 하나만 씁니다".to_string()),
        (None, None) => out.push("clip(영상) 또는 image(사진) 중 하나가 필요합니다".to_string()),
        _ => {}
    }
    if blank(&c.clip) || blank(&c.image) {
        out.push("clip·image 경로가 비어 있습니다".to_string());
    }
    if let Some(v) = c.from {
        if c.image.is_some() {
            out.push("in은 clip 컷에서만 씁니다".to_string());
        } else if !(v.is_finite() && v >= 0.0) {
            out.push(format!("in {v}은 0 이상이어야 합니다"));
        }
    }
    if let Some(f) = c.focus {
        if f.iter().any(|v| !(0.0..=1.0).contains(v)) {
            out.push(format!("focus [{}, {}]는 0–1 범위여야 합니다", f[0], f[1]));
        }
    }
    let fit = c.fit.as_deref().unwrap_or("cover");
    if fit != "cover" && fit != "contain" {
        out.push(format!("fit \"{fit}\"는 cover 또는 contain이어야 합니다"));
    }
    for (i, z) in c.zoom.iter().flatten().enumerate() {
        if !(z.is_finite() && *z > 0.0 && *z <= ZOOM_MAX) {
            out.push(format!(
                "zoom[{i}] {z}는 0보다 크고 {ZOOM_MAX} 이하여야 합니다"
            ));
        } else if fit == "cover" && *z < 1.0 {
            out.push(format!("zoom[{i}] {z}: cover에서는 1.0 이상이어야 합니다"));
        }
    }
    if let Some(Err(e)) = c.grade.as_ref().map(vengine_core::grade::Grade::parse) {
        out.extend(e);
    }
    if blank(&c.rights) {
        out.push("rights가 비어 있습니다(컷의 rights를 주려면 사용 근거를 씁니다)".to_string());
    }
    out
}

/// 시간표 없이도 `b`가 `a`보다 늦지 않다고 확실히 말할 수 있는지(둘 다 절대 초, 또는 같은 문장·같은 기준의 문장 시각).
fn surely_not_after(a: &TimeRef, b: &TimeRef) -> bool {
    let comparable = a.line == b.line
        && a.word.is_none()
        && b.word.is_none()
        && (a.line.is_none() || a.anchor == b.anchor);
    comparable && b.offset <= a.offset
}

/// 첫 컷 시각(초). 컷이 없거나 형식이 틀리면 None. 장면 `clip_audio`를 첫 구간에서 끊는 데 쓴다.
pub fn first_cut_at(scene: &Scene, tl: &vengine_core::Timeline) -> Option<f32> {
    let first = scene.body.get("cuts")?.as_array()?.first()?;
    let at: TimeRef = serde_json::from_value(first.get("at")?.clone()).ok()?;
    Some(tl.resolve(&at))
}

/// `cuts` 본문 검사. 오류 문장은 `cuts[i]: …`로 시작한다. footage·image 밖에서 쓰면 오류.
pub fn validate(kind: &str, body: &Value) -> Vec<String> {
    let Some(v) = body.get("cuts") else {
        return Vec::new();
    };
    if !matches!(kind, "footage" | "image") {
        return vec![format!(
            "cuts는 footage·image 장면에서만 씁니다 (현재 kind: {kind})"
        )];
    }
    let Some(arr) = v.as_array() else {
        return vec!["cuts는 배열이어야 합니다".to_string()];
    };
    let mut out = Vec::new();
    let mut prev: Option<TimeRef> = None;
    for (i, c) in arr.iter().enumerate() {
        let p = |m: String| format!("cuts[{i}]: {m}");
        let spec: CutSpec = match serde_json::from_value(c.clone()) {
            Ok(s) => s,
            Err(e) => {
                out.push(p(format!("형식 오류: {e}")));
                prev = None;
                continue;
            }
        };
        out.extend(spec_errors(&spec).into_iter().map(p));
        if let Some(a) = &prev {
            if surely_not_after(a, &spec.at) {
                out.push(p(format!(
                    "at {}은 앞 컷의 at {a}보다 늦어야 합니다",
                    spec.at
                )));
            }
        }
        prev = Some(spec.at);
    }
    out
}

struct Seg {
    start: f32,
    end: f32,
    r: Box<dyn SceneRenderer>,
}

/// 컷이 있는 footage·image 장면 렌더러. 구간마다 footage·image 장면 렌더러를 만들어 그 구간을 장면 구간으로 넘긴다.
pub struct CutScene {
    scene: Scene,
    segs: Vec<Seg>,
}

impl CutScene {
    /// 장면 scene의 컷 전환을 처리할 렌더러를 만든다.
    pub fn new(scene: &Scene) -> Result<Self> {
        Ok(CutScene {
            scene: scene.clone(),
            segs: Vec::new(),
        })
    }

    fn who(&self) -> String {
        format!("{} 장면 [{}]", self.scene.kind, self.scene.lines.join(", "))
    }

    /// 장면 자신의 첫 구간: cuts·overlays·transition·credit(바깥 층이 그린다)을 뺀 장면
    fn base_scene(&self) -> Scene {
        let mut sc = self.scene.clone();
        sc.signature = false;
        if let Some(o) = sc.body.as_object_mut() {
            for k in ["cuts", "overlays", "transition", "credit"] {
                o.remove(k);
            }
        }
        sc
    }

    fn cut_scene(&self, c: &CutSpec, len: f32) -> Scene {
        let scene_rights = self
            .scene
            .body
            .get("rights")
            .cloned()
            .unwrap_or(Value::Null);
        let mut b = Map::new();
        b.insert(
            "rights".into(),
            c.rights.clone().map_or(scene_rights, Value::from),
        );
        for (k, v) in [
            ("zoom", c.zoom.map(|z| json!(z))),
            ("fit", c.fit.clone().map(Value::from)),
            ("grade", c.grade.clone()),
        ] {
            if let Some(v) = v {
                b.insert(k.into(), v);
            }
        }
        if let Some(f) = c.focus {
            b.insert("focus".into(), json!(f));
        }
        let kind = if let Some(clip) = &c.clip {
            let from = c.from.unwrap_or(0.0);
            b.insert("clip".into(), json!(clip));
            b.insert("in".into(), json!(from));
            b.insert("out".into(), json!(from + len as f64));
            "footage"
        } else {
            b.insert("file".into(), json!(c.image.clone().unwrap_or_default()));
            if self.scene.kind == "image" {
                for k in ["heading", "dim"] {
                    if let Some(v) = self.scene.body.get(k) {
                        b.insert(k.into(), v.clone());
                    }
                }
            }
            "image"
        };
        Scene {
            kind: kind.to_string(),
            lines: self.scene.lines.clone(),
            signature: false,
            screen: None,
            body: Value::Object(b),
        }
    }
}

fn renderer(sc: &Scene) -> Result<Box<dyn SceneRenderer>> {
    match sc.kind.as_str() {
        "image" => Ok(Box::new(vengine_image::ImageScene::from_scene(sc)?)),
        #[cfg(feature = "footage")]
        "footage" => Ok(Box::new(vengine_footage::FootageScene::from_scene(sc)?)),
        #[cfg(not(feature = "footage"))]
        "footage" => Err(Error::Scene(
            "footage 컷: C++ 모듈 없이 빌드됨(vengine-cli를 기본 기능 footage를 켜고 다시 빌드)"
                .into(),
        )),
        other => Err(Error::Scene(format!(
            "cuts는 footage·image 장면에서만 쓴다 (현재 kind: {other})"
        ))),
    }
}

/// 클립이 `need`초(in + 구간 길이)를 채우는지. 길이를 모르면(0) 통과.
#[cfg(feature = "footage")]
fn check_clip_len(path: &std::path::Path, need: f64) -> std::result::Result<(), String> {
    let dur = vengine_footage::clip_duration(path).map_err(|e| e.to_string())?;
    if dur > 0.0 && need > dur + 0.05 {
        Err(format!("길이 {dur:.2}초"))
    } else {
        Ok(())
    }
}

#[cfg(not(feature = "footage"))]
fn check_clip_len(_path: &std::path::Path, _need: f64) -> std::result::Result<(), String> {
    Ok(())
}

impl SceneRenderer for CutScene {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        let who = self.who();
        let errs = validate(&self.scene.kind, &self.scene.body);
        if let Some(e) = errs.first() {
            return Err(Error::Scene(format!("{who}: {e}")));
        }
        let specs: Vec<CutSpec> =
            serde_json::from_value(self.scene.body.get("cuts").cloned().unwrap_or(Value::Null))
                .map_err(|e| Error::Scene(format!("{who}: cuts: {e}")))?;
        let span = ctx.timeline.scene_span(&self.scene);
        let ats: Vec<f32> = specs.iter().map(|c| ctx.timeline.resolve(&c.at)).collect();
        for (i, (c, at)) in specs.iter().zip(&ats).enumerate() {
            if *at < span.0 - 1e-3 || *at >= span.1 {
                return Err(Error::Scene(format!(
                    "{who}: cuts[{i}]: at {}({at:.2}초)이 장면 구간({:.2}–{:.2}초) 밖입니다",
                    c.at, span.0, span.1
                )));
            }
            if i > 0 && *at <= ats[i - 1] {
                return Err(Error::Scene(format!(
                    "{who}: cuts[{i}]: at {}({at:.2}초)은 앞 컷의 at {}({:.2}초)보다 늦어야 합니다",
                    c.at,
                    specs[i - 1].at,
                    ats[i - 1]
                )));
            }
        }
        let mut segs = Vec::new();
        let first_end = ats.first().copied().unwrap_or(span.1).max(span.0);
        segs.push(Seg {
            start: span.0,
            end: first_end,
            r: renderer(&self.base_scene())?,
        });
        for (i, c) in specs.iter().enumerate() {
            let start = ats[i].max(span.0);
            let end = ats.get(i + 1).copied().unwrap_or(span.1);
            if let Some(clip) = &c.clip {
                let need = c.from.unwrap_or(0.0) + (end - start) as f64;
                check_clip_len(&ctx.episode_dir.join(clip), need).map_err(|m| {
                    Error::Scene(format!(
                        "{who}: cuts[{i}]: 클립 {clip}이 짧습니다({m}). in {} + 구간 {:.2}초 = {need:.2}초 길이가 필요합니다",
                        c.from.unwrap_or(0.0),
                        end - start
                    ))
                })?;
            }
            segs.push(Seg {
                start,
                end,
                r: renderer(&self.cut_scene(c, end - start))?,
            });
        }
        for (i, s) in segs.iter_mut().enumerate() {
            s.r.prepare(ctx).map_err(|e| {
                let place = if i == 0 {
                    "장면 자신의 clip/file".to_string()
                } else {
                    format!("cuts[{}]", i - 1)
                };
                Error::Scene(format!("{who}: {place}: {e}"))
            })?;
        }
        self.segs = segs;
        Ok(())
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        if ctx.size.1 > ctx.size.0 {
            for pair in self.segs.windows(2) {
                let (a, b) = (&pair[0], &pair[1]);
                let half = 0.2_f32
                    .min((a.end - a.start) / 2.0)
                    .min((b.end - b.start) / 2.0);
                let dt = ctx.t - b.start;
                if dt.abs() >= half {
                    continue;
                }
                if let Some(mut next) = Pixmap::new(pm.width(), pm.height()) {
                    let draw = |s: &Seg, dst: &mut Pixmap, boxes: &mut Vec<TextBox>| {
                        let sub = DrawCtx {
                            t: ctx.t.clamp(s.start, s.end),
                            span: (s.start, s.end),
                            ..*ctx
                        };
                        s.r.draw_logged(dst, &sub, boxes);
                    };
                    draw(a, pm, log);
                    draw(b, &mut next, log);
                    let u = vengine_core::effects::ease(0.5 + dt / (2.0 * half));
                    vengine_core::transition::mix_into(pm.data_mut(), next.data(), u);
                    return;
                }
            }
        }
        let Some(seg) = self
            .segs
            .iter()
            .rev()
            .find(|s| s.start <= ctx.t && s.end > s.start)
            .or_else(|| self.segs.iter().find(|s| s.end > s.start))
        else {
            return;
        };
        let sub = DrawCtx {
            t: ctx.t,
            frame: ctx.frame,
            span: (seg.start, seg.end),
            size: ctx.size,
            theme: ctx.theme,
            timeline: ctx.timeline,
        };
        seg.r.draw_logged(pm, &sub, log);
    }
}
