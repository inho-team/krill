mod card_effects;
mod title;
pub use title::*;

use vengine_core::{Error, Scene, SceneRenderer, ValidationError};

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const TITLE: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "title",
    desc: "끝 인사(문장 없이 마지막 장면에만)",
    fields: &[
        vengine_core::kind::field("text", "문자열", true, "큰 글자"),
        vengine_core::kind::field("subtitle", "문자열", false, "작은 글자"),
    ],
    example: r#"{"kind":"title","text":"끝"}"#,
    build: title_build,
    validate: title_validate,
};

fn title_build(
    s: &Scene,
    _: &vengine_core::kind::SceneBuilder,
) -> std::result::Result<Box<dyn SceneRenderer>, Error> {
    Ok(Box::new(Title::from_scene(s)?))
}

fn title_validate(_: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    Vec::new()
}

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const CARD: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "card",
    desc: "글자 카드(제목 또는 인용)",
    fields: &[
        vengine_core::kind::field("heading", "문자열", false, "왼쪽 위 제목"),
        vengine_core::kind::field("quote", "{text, by?, source?}", false, "인용 카드"),
        vengine_core::kind::field(
            "countdown",
            "{style, start}",
            false,
            "달력 넘김(calendar), 날짜 지우기(calendar_grid) 또는 도장 찍는 시계(clock)",
        ),
        vengine_core::kind::field(
            "balance",
            "{left: {label, weight}, right: {label, weight}}",
            false,
            "두 항목의 무게에 따라 기우는 저울",
        ),
        vengine_core::kind::field(
            "backdrop",
            "{file 또는 clip, rights, blur?, dim?}",
            false,
            "카드 뒤 흐린 사진 또는 무음 영상",
        ),
    ],
    example: r#"{"kind":"card","lines":["n01"],"heading":"제목"}"#,
    build: card_build,
    validate: card_validate,
};

fn card_build(
    s: &Scene,
    _: &vengine_core::kind::SceneBuilder,
) -> std::result::Result<Box<dyn SceneRenderer>, Error> {
    Ok(Box::new(Card::from_scene(s)?))
}

fn card_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    validate_card_body(body)
        .into_iter()
        .map(|msg| ValidationError::InvalidBody {
            scene: 0,
            kind: "card".into(),
            msg,
        })
        .collect()
}
