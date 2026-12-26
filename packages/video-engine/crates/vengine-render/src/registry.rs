use vengine_core::audio::ClipAudio;
use vengine_core::kind::{KindDef, SceneBuilder};
use vengine_core::{Error, Scene, SceneRenderer};
use vengine_title::Signed;

type Result<T> = std::result::Result<T, Error>;

/// Definition that stands in for footage when built without the footage module. The table (`vengine schema`) stays visible; only building returns an error.
#[cfg(not(feature = "footage"))]
const FOOTAGE_OFF: KindDef = KindDef {
    name: "footage",
    desc: "Video clip",
    fields: &[
        vengine_core::kind::field(
            "frame",
            "{x, y, w, h}",
            false,
            "Video box given as ratios of the screen",
        ),
        vengine_core::kind::field("clip", "path", true, "Clip file (relative to base_dir)"),
        vengine_core::kind::field("in", "seconds", false, "Start point (default 0)"),
        vengine_core::kind::field(
            "out",
            "seconds",
            true,
            "End point (greater than in, at most the clip length)",
        ),
        vengine_core::kind::field(
            "rights",
            "string",
            true,
            "Basis for use (validation error when empty)",
        ),
        vengine_core::kind::field(
            "clip_audio",
            "{use?, gain_db?}",
            false,
            "Puts the clip's original audio in the mix",
        ),
        vengine_core::kind::field("credit", "string", false, "Small credit text"),
        vengine_core::kind::field(
            "caption_box",
            "boolean",
            false,
            "Background box behind subtitles",
        ),
        vengine_core::kind::field(
            "embedded_captions",
            "boolean",
            false,
            "Leaves out our subtitles when the original video already has them burned in",
        ),
        vengine_core::kind::field("grade", "object", false, "Color treatment"),
        vengine_core::kind::field("fit", "\"cover\"|\"contain\"", false, "Fit (default cover)"),
        vengine_core::kind::field("zoom", "[start, end]", false, "Slow zoom"),
        vengine_core::kind::field("cuts", "array", false, "Cuts within the scene"),
    ],
    example: r#"{"kind":"footage","lines":["n01"],"clip":"a.mp4","in":0,"out":1,"rights":"자체 촬영"}"#,
    build: |_, _| Err(no_footage()),
    validate: |_, _| Vec::new(),
};

/// List of scene kinds (`vengine schema` shows them in this order). For a new kind, define `KIND` in its crate and add one line here.
pub fn kinds() -> &'static [&'static KindDef] {
    static KINDS: &[&KindDef] = &[
        &vengine_map::KIND,
        &vengine_board::KIND,
        &vengine_chart::KIND,
        #[cfg(feature = "footage")]
        &vengine_footage::KIND,
        #[cfg(not(feature = "footage"))]
        &FOOTAGE_OFF,
        &vengine_image::KIND,
        &vengine_document::KIND,
        &vengine_title::CARD,
        &vengine_flow::KIND,
        &vengine_panels::KIND,
        &vengine_3d::KIND,
        &vengine_cinematic::KIND,
        &vengine_title::TITLE,
    ];
    KINDS
}

/// Finds a scene kind definition by name.
pub fn find(name: &str) -> Option<&'static KindDef> {
    kinds().iter().copied().find(|k| k.name == name)
}

/// Checks that the definition can run in this build before branching on cuts or suggesting screens.
pub(crate) fn renderer_def(name: &str) -> Result<&'static KindDef> {
    #[cfg(not(feature = "footage"))]
    if name == "footage" {
        return Err(no_footage());
    }
    find(name).ok_or_else(|| {
        let names: Vec<&str> = kinds().iter().map(|k| k.name).collect();
        Error::Scene(format!(
            "unknown scene kind: {name} (available: {})",
            names.join(" ")
        ))
    })
}

/// Builds a renderer by scene kind name. An unknown kind is an error.
/// Wraps it in an overlay layer when the scene has `overlays`, or `credit` on map or footage (or image with cuts). The signature goes outside that.
pub fn build(scene: &Scene, index: usize) -> Result<Box<dyn SceneRenderer>> {
    let def = renderer_def(&scene.kind)?;
    let inner: Box<dyn SceneRenderer> =
        if matches!(scene.kind.as_str(), "image" | "footage") && vengine_cuts::has_cuts(scene) {
            #[cfg(not(feature = "footage"))]
            if let Some(i) = scene.body["cuts"]
                .as_array()
                .and_then(|cuts| cuts.iter().position(|c| c["clip"].is_string()))
            {
                return Err(Error::Scene(format!(
                    "{} cuts[{i}]: {FOOTAGE_DISABLED}",
                    scene.kind
                )));
            }
            Box::new(vengine_cuts::CutScene::new(scene)?)
        } else {
            let sub: SceneBuilder = std::sync::Arc::new(move |s: &Scene| build(s, index));
            (def.build)(scene, &sub)?
        };
    let items: Vec<(String, serde_json::Value)> = scene
        .body
        .get("overlays")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, v)| {
            (
                format!("scene {}({}) overlays[{i}]", index + 1, scene.kind),
                v.clone(),
            )
        })
        .collect();
    let credit = match scene.kind.as_str() {
        "map" | "footage" => scene
            .body
            .get("credit")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        "image" if vengine_cuts::has_cuts(scene) => scene
            .body
            .get("credit")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        _ => None,
    };
    let layer = vengine_overlay::OverlayLayer::new(items)
        .with_credit(credit)
        .with_scene(scene);
    let inner: Box<dyn SceneRenderer> = if layer.is_empty() {
        inner
    } else {
        Box::new(vengine_overlay::Overlaid::new(inner, layer))
    };
    if scene.signature {
        Ok(Box::new(Signed::new(inner)))
    } else {
        Ok(inner)
    }
}

/// Layer for the episode's top-level `overlays` (None when absent). Drawn once above the scene and below the subtitles, and not during the signature.
pub fn episode_layer(ep: &vengine_core::Episode) -> Option<Box<dyn SceneRenderer>> {
    vengine_overlay::EpisodeLayer::new(&ep.overlays).map(|l| Box::new(l) as Box<dyn SceneRenderer>)
}

/// Body check per scene kind (plus `overlays` for every kind, and `credit` for map and footage). Passed to `validate_with`.
pub fn validate_body(kind: &str, body: &serde_json::Value) -> Vec<vengine_core::ValidationError> {
    let err = |msg: String| vengine_core::ValidationError::InvalidBody {
        scene: 0,
        kind: kind.to_string(),
        msg,
    };
    let mut out: Vec<vengine_core::ValidationError> = body
        .get("overlays")
        .map(vengine_overlay::validate)
        .unwrap_or_default()
        .into_iter()
        .map(err)
        .collect();
    if kind != "image" {
        out.extend(vengine_overlay::validate_follow_camera(body.get("overlays")).map(err));
    }
    if matches!(kind, "map" | "footage") && body.get("credit").is_some_and(|c| !c.is_string()) {
        out.push(err("credit must be a string".into()));
    }
    out.extend(vengine_cuts::validate(kind, body).into_iter().map(err));
    out.extend(kind_body(kind, body));
    out
}

fn kind_body(kind: &str, body: &serde_json::Value) -> Vec<vengine_core::ValidationError> {
    find(kind)
        .map(|d| (d.validate)(body, &validate_body))
        .unwrap_or_default()
}

/// Validates the whole episode: the scene check (`validate_with` + the body per kind) and the top-level `overlays` items.
pub fn validate(
    ep: &vengine_core::Episode,
) -> std::result::Result<(), Vec<vengine_core::ValidationError>> {
    let mut errs = vengine_core::validate_with(ep, &validate_body)
        .err()
        .unwrap_or_default();
    errs.extend(
        vengine_overlay::validate(&serde_json::Value::Array(ep.overlays.clone()))
            .into_iter()
            .map(|msg| vengine_core::ValidationError::InvalidOverlay { msg }),
    );
    if ep.overlays.iter().any(|item| item["follow_camera"] == true) {
        errs.push(vengine_core::ValidationError::InvalidOverlay {
            msg: "follow_camera can only be used in overlays of image scenes".into(),
        });
    }
    if errs.is_empty() { Ok(()) } else { Err(errs) }
}

#[cfg(not(feature = "footage"))]
const FOOTAGE_DISABLED: &str =
    "built without the C++ module (rebuild vengine-cli with the default feature footage on)";

#[cfg(not(feature = "footage"))]
fn no_footage() -> Error {
    Error::Scene(format!("footage scene: {FOOTAGE_DISABLED}"))
}

/// Collects the original audio (48kHz mono) of footage scenes with `clip_audio.use`, together with the scene start times.
#[cfg(feature = "footage")]
pub fn clip_audio(
    ep: &vengine_core::Episode,
    tl: &vengine_core::Timeline,
    dir: &std::path::Path,
) -> Result<Vec<ClipAudio>> {
    let mut out = Vec::new();
    for sc in ep.scenes.iter().filter(|s| s.kind == "footage") {
        let cut = vengine_cuts::first_cut_at(sc, tl);
        out.extend(vengine_footage::clip_audio(sc, tl, dir)?.map(|mut a| {
            if let Some(c) = cut {
                a.samples.truncate(
                    ((c - a.at).max(0.0) * vengine_core::wav::SAMPLE_RATE_HZ as f32).round()
                        as usize,
                );
            }
            a
        }));
    }
    Ok(out)
}

/// When built without the footage module, a footage scene is an error.
#[cfg(not(feature = "footage"))]
pub fn clip_audio(
    ep: &vengine_core::Episode,
    _tl: &vengine_core::Timeline,
    _dir: &std::path::Path,
) -> Result<Vec<ClipAudio>> {
    if ep.scenes.iter().any(|s| s.kind == "footage") {
        return Err(no_footage());
    }
    Ok(Vec::new())
}

#[cfg(test)]
mod failure_tests {
    use super::*;
    use serde_json::json;

    struct Broken;
    impl SceneRenderer for Broken {
        fn prepare(&mut self, _: &vengine_core::PrepareCtx) -> Result<()> {
            Ok(())
        }
        fn draw(&self, _: &mut tiny_skia::Pixmap, _: &vengine_core::DrawCtx) {}
        fn failure(&self) -> Option<String> {
            Some("broken".into())
        }
    }

    /// A scene that wraps another does not hide a drawing failure inside it.
    #[test]
    fn wrappers_pass_failures_on() {
        let layer = vengine_overlay::OverlayLayer::new(vec![]);
        let overlaid = vengine_overlay::Overlaid::new(Box::new(Broken), layer);
        let signed = Signed::new(Box::new(overlaid));
        assert_eq!(signed.failure().as_deref(), Some("broken"));

        let scene: Scene =
            serde_json::from_value(json!({"kind":"panels","lines":["n01"],"panels":[
            {"kind":"card","heading":"가"},{"kind":"card","heading":"나"}]}))
            .unwrap();
        let sub: SceneBuilder =
            std::sync::Arc::new(|_: &Scene| Ok(Box::new(Broken) as Box<dyn SceneRenderer>));
        let panels = (vengine_panels::KIND.build)(&scene, &sub).unwrap();
        assert_eq!(panels.failure().as_deref(), Some("broken"));
    }
}
