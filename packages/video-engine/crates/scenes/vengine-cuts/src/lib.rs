use serde::Deserialize;
use serde_json::{Map, Value, json};
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, TextBox, TimeRef};

type Result<T> = std::result::Result<T, Error>;

/// Allowed zoom range (same as footage and image)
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

/// Whether the scene has any cut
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
        (Some(_), Some(_)) => out.push("use only one of clip and image".to_string()),
        (None, None) => out.push("either clip (video) or image (photo) is required".to_string()),
        _ => {}
    }
    if blank(&c.clip) || blank(&c.image) {
        out.push("the clip or image path is empty".to_string());
    }
    if let Some(v) = c.from {
        if c.image.is_some() {
            out.push("in is only for clip cuts".to_string());
        } else if !(v.is_finite() && v >= 0.0) {
            out.push(format!("in {v} must be at least 0"));
        }
    }
    if let Some(f) = c.focus {
        if f.iter().any(|v| !(0.0..=1.0).contains(v)) {
            out.push(format!(
                "focus [{}, {}] must be between 0 and 1",
                f[0], f[1]
            ));
        }
    }
    let fit = c.fit.as_deref().unwrap_or("cover");
    if fit != "cover" && fit != "contain" {
        out.push(format!("fit \"{fit}\" must be cover or contain"));
    }
    for (i, z) in c.zoom.iter().flatten().enumerate() {
        if !(z.is_finite() && *z > 0.0 && *z <= ZOOM_MAX) {
            out.push(format!(
                "zoom[{i}] {z} must be greater than 0 and at most {ZOOM_MAX}"
            ));
        } else if fit == "cover" && *z < 1.0 {
            out.push(format!("zoom[{i}] {z}: must be at least 1.0 with cover"));
        }
    }
    if let Some(Err(e)) = c.grade.as_ref().map(vengine_core::grade::Grade::parse) {
        out.extend(e);
    }
    if blank(&c.rights) {
        out.push(
            "rights is empty (when giving a cut its own rights, write the basis for use)"
                .to_string(),
        );
    }
    out
}

/// Whether `b` is certainly no later than `a` even without a timeline (both absolute seconds, or times in the same sentence with the same anchor).
fn surely_not_after(a: &TimeRef, b: &TimeRef) -> bool {
    let comparable = a.line == b.line
        && a.word.is_none()
        && b.word.is_none()
        && (a.line.is_none() || a.anchor == b.anchor);
    comparable && b.offset <= a.offset
}

/// Time of the first cut (seconds). None when there are no cuts or the format is wrong. Used to end the scene's `clip_audio` at the first section.
pub fn first_cut_at(scene: &Scene, tl: &vengine_core::Timeline) -> Option<f32> {
    let first = scene.body.get("cuts")?.as_array()?.first()?;
    let at: TimeRef = serde_json::from_value(first.get("at")?.clone()).ok()?;
    Some(tl.resolve(&at))
}

/// Checks the `cuts` body. Error messages start with `cuts[i]: …`. An error when used outside footage and image.
pub fn validate(kind: &str, body: &Value) -> Vec<String> {
    let Some(v) = body.get("cuts") else {
        return Vec::new();
    };
    if !matches!(kind, "footage" | "image") {
        return vec![format!(
            "cuts is only for footage and image scenes (kind here: {kind})"
        )];
    }
    let Some(arr) = v.as_array() else {
        return vec!["cuts must be an array".to_string()];
    };
    let mut out = Vec::new();
    let mut prev: Option<TimeRef> = None;
    for (i, c) in arr.iter().enumerate() {
        let p = |m: String| format!("cuts[{i}]: {m}");
        let spec: CutSpec = match serde_json::from_value(c.clone()) {
            Ok(s) => s,
            Err(e) => {
                out.push(p(format!("invalid format: {e}")));
                prev = None;
                continue;
            }
        };
        out.extend(spec_errors(&spec).into_iter().map(p));
        if let Some(a) = &prev {
            if surely_not_after(a, &spec.at) {
                out.push(p(format!(
                    "at {} must be later than at {a} of the previous cut",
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

/// Renderer for footage and image scenes with cuts. Makes a footage or image renderer per section and passes that section as the scene span.
pub struct CutScene {
    scene: Scene,
    segs: Vec<Seg>,
}

impl CutScene {
    /// Makes the renderer that handles the cuts of scene.
    pub fn new(scene: &Scene) -> Result<Self> {
        Ok(CutScene {
            scene: scene.clone(),
            segs: Vec::new(),
        })
    }

    fn who(&self) -> String {
        format!(
            "{} scene [{}]",
            self.scene.kind,
            self.scene.lines.join(", ")
        )
    }

    /// The scene's own first section: the scene without cuts, overlays, transition and credit (drawn by outer layers)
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
            "footage cut: built without the C++ module (rebuild vengine-cli with the default feature footage on)"
                .into(),
        )),
        other => Err(Error::Scene(format!(
            "cuts is only for footage and image scenes (kind here: {other})"
        ))),
    }
}

/// Whether the clip covers `need` seconds (in + section length). Passes when the length is unknown (0).
#[cfg(feature = "footage")]
fn check_clip_len(path: &std::path::Path, need: f64) -> std::result::Result<(), String> {
    let dur = vengine_footage::clip_duration(path).map_err(|e| e.to_string())?;
    if dur > 0.0 && need > dur + 0.05 {
        Err(format!("length {dur:.2}s"))
    } else {
        Ok(())
    }
}

#[cfg(not(feature = "footage"))]
fn check_clip_len(_path: &std::path::Path, _need: f64) -> std::result::Result<(), String> {
    Ok(())
}

impl SceneRenderer for CutScene {
    /// Prepares the scene from the output format and timeline in ctx.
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
                    "{who}: cuts[{i}]: at {} ({at:.2}s) is outside the scene span ({:.2}–{:.2}s)",
                    c.at, span.0, span.1
                )));
            }
            if i > 0 && *at <= ats[i - 1] {
                return Err(Error::Scene(format!(
                    "{who}: cuts[{i}]: at {} ({at:.2}s) must be later than at {} ({:.2}s) of the previous cut",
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
                        "{who}: cuts[{i}]: clip {clip} is too short ({m}). in {} + section {:.2}s = a length of {need:.2}s is needed",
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
                    "the scene's own clip/file".to_string()
                } else {
                    format!("cuts[{}]", i - 1)
                };
                Error::Scene(format!("{who}: {place}: {e}"))
            })?;
        }
        self.segs = segs;
        Ok(())
    }

    /// Draws the scene onto pm for the playback time and output size in ctx.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// Draws the current frame of ctx onto pm and adds the text areas to review to log.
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
