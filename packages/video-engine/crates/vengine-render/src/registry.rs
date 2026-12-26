use vengine_core::audio::ClipAudio;
use vengine_core::kind::{KindDef, SceneBuilder};
use vengine_core::{Error, Scene, SceneRenderer};
use vengine_title::Signed;

type Result<T> = std::result::Result<T, Error>;

/// footage 모듈 없이 빌드됐을 때 footage 자리를 채우는 정의. 표(`vengine schema`)는 그대로 보이고 만들기만 오류를 낸다.
#[cfg(not(feature = "footage"))]
const FOOTAGE_OFF: KindDef = KindDef {
    name: "footage",
    desc: "영상 클립",
    fields: &[
        vengine_core::kind::field("frame", "{x, y, w, h}", false, "화면 비율로 정한 영상 상자"),
        vengine_core::kind::field("clip", "경로", true, "클립 파일(base_dir 기준)"),
        vengine_core::kind::field("in", "초", false, "시작 지점(기본 0)"),
        vengine_core::kind::field("out", "초", true, "끝 지점(in보다 크고 클립 길이 이하)"),
        vengine_core::kind::field("rights", "문자열", true, "사용 근거(비면 검증 오류)"),
        vengine_core::kind::field(
            "clip_audio",
            "{use?, gain_db?}",
            false,
            "클립 원음을 믹스에 넣는다",
        ),
        vengine_core::kind::field("credit", "문자열", false, "작은 출처 글자"),
        vengine_core::kind::field("caption_box", "불리언", false, "자막 뒤 배경 상자"),
        vengine_core::kind::field(
            "embedded_captions",
            "불리언",
            false,
            "기존 영상에 자막이 합성된 경우 중복 표시를 생략한다",
        ),
        vengine_core::kind::field("grade", "객체", false, "색 처리"),
        vengine_core::kind::field("fit", "\"cover\"|\"contain\"", false, "맞춤(기본 cover)"),
        vengine_core::kind::field("zoom", "[처음, 끝]", false, "천천히 확대"),
        vengine_core::kind::field("cuts", "배열", false, "장면 안 컷 전환"),
    ],
    example: r#"{"kind":"footage","lines":["n01"],"clip":"a.mp4","in":0,"out":1,"rights":"자체 촬영"}"#,
    build: |_, _| Err(no_footage()),
    validate: |_, _| Vec::new(),
};

/// 장면 종류 목록(`vengine schema`가 이 순서로 보인다). 새 종류는 크레이트에 `KIND`를 두고 여기에 한 줄을 더한다.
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

/// 이름으로 장면 종류 정의를 찾는다.
pub fn find(name: &str) -> Option<&'static KindDef> {
    kinds().iter().copied().find(|k| k.name == name)
}

/// 컷 분기와 화면 추천에 앞서 현재 빌드에서 실행 가능한 정의인지 확인한다.
pub(crate) fn renderer_def(name: &str) -> Result<&'static KindDef> {
    #[cfg(not(feature = "footage"))]
    if name == "footage" {
        return Err(no_footage());
    }
    find(name).ok_or_else(|| {
        let names: Vec<&str> = kinds().iter().map(|k| k.name).collect();
        Error::Scene(format!(
            "알 수 없는 장면 종류: {name} (가능: {})",
            names.join(" ")
        ))
    })
}

/// 장면 종류 이름으로 렌더러를 만든다. 모르는 종류는 오류.
/// 장면 `overlays`, map·footage(·컷이 있는 image) `credit`이 있으면 오버레이 층으로 감싼다. 시그니처는 그 바깥이다.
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
                format!("장면 {}({}) overlays[{i}]", index + 1, scene.kind),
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

/// episode 최상위 `overlays` 층(없으면 None). 장면 위·자막 아래에 한 번만 그리고, 시그니처 동안은 그리지 않는다.
pub fn episode_layer(ep: &vengine_core::Episode) -> Option<Box<dyn SceneRenderer>> {
    vengine_overlay::EpisodeLayer::new(&ep.overlays).map(|l| Box::new(l) as Box<dyn SceneRenderer>)
}

/// 장면 종류별 본문 검사(+ 모든 종류 공통 `overlays`, map·footage `credit`). `validate_with`에 넘긴다.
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
        out.push(err("credit은 문자열이어야 합니다".into()));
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

/// episode 전체 검증: 장면 검사(`validate_with` + 종류별 본문)와 최상위 `overlays` 항목 검사.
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
            msg: "follow_camera는 image 장면의 overlays에서만 쓸 수 있습니다".into(),
        });
    }
    if errs.is_empty() { Ok(()) } else { Err(errs) }
}

#[cfg(not(feature = "footage"))]
const FOOTAGE_DISABLED: &str =
    "C++ 모듈 없이 빌드됨(vengine-cli를 기본 기능 footage를 켜고 다시 빌드)";

#[cfg(not(feature = "footage"))]
fn no_footage() -> Error {
    Error::Scene(format!("footage 장면: {FOOTAGE_DISABLED}"))
}

/// footage 장면 중 `clip_audio.use`인 것의 원음(48kHz 모노)을 장면 시작 시각과 함께 모은다.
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

/// footage 모듈 없이 빌드되면 footage 장면이 있을 때 오류.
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
            Some("깨짐".into())
        }
    }

    /// 다른 장면을 감싸는 장면은 안쪽의 그리기 실패를 숨기지 않는다.
    #[test]
    fn wrappers_pass_failures_on() {
        let layer = vengine_overlay::OverlayLayer::new(vec![]);
        let overlaid = vengine_overlay::Overlaid::new(Box::new(Broken), layer);
        let signed = Signed::new(Box::new(overlaid));
        assert_eq!(signed.failure().as_deref(), Some("깨짐"));

        let scene: Scene =
            serde_json::from_value(json!({"kind":"panels","lines":["n01"],"panels":[
            {"kind":"card","heading":"가"},{"kind":"card","heading":"나"}]}))
            .unwrap();
        let sub: SceneBuilder =
            std::sync::Arc::new(|_: &Scene| Ok(Box::new(Broken) as Box<dyn SceneRenderer>));
        let panels = (vengine_panels::KIND.build)(&scene, &sub).unwrap();
        assert_eq!(panels.failure().as_deref(), Some("깨짐"));
    }
}
