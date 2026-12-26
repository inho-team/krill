mod card_effects;
mod title;
pub use title::*;

use vengine_core::{Error, Scene, SceneRenderer, ValidationError};

/// Scene kind definition. The registry and `vengine schema` read it.
pub const TITLE: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "title",
    desc: "Closing message (only as the last scene, without sentences)",
    fields: &[
        vengine_core::kind::field("text", "string", true, "Large text"),
        vengine_core::kind::field("subtitle", "string", false, "Small text"),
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

/// Scene kind definition. The registry and `vengine schema` read it.
pub const CARD: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "card",
    desc: "Text card (heading or quote)",
    fields: &[
        vengine_core::kind::field("heading", "string", false, "Heading at the top left"),
        vengine_core::kind::field("quote", "{text, by?, source?}", false, "Quote card"),
        vengine_core::kind::field(
            "countdown",
            "{style, start}",
            false,
            "Turning calendar pages (calendar), crossing out dates (calendar_grid) or a stamping clock (clock)",
        ),
        vengine_core::kind::field(
            "balance",
            "{left: {label, weight}, right: {label, weight}}",
            false,
            "A balance that tilts by the weight of two items",
        ),
        vengine_core::kind::field(
            "backdrop",
            "{file or clip, rights, blur?, dim?}",
            false,
            "Blurred photo or silent video behind the card",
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
