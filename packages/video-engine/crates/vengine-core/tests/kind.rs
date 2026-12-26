use std::sync::Arc;

use serde_json::json;
use vengine_core::kind::{KindDef, SceneBuilder, field};
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, ValidationError};

struct Dummy;
impl SceneRenderer for Dummy {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, _: &mut tiny_skia::Pixmap, _: &DrawCtx) {}
}

fn build(_: &Scene, _: &SceneBuilder) -> Result<Box<dyn SceneRenderer>, Error> {
    Ok(Box::new(Dummy))
}
fn validate(_: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    Vec::new()
}

const FAKE: KindDef = KindDef {
    name: "fake",
    desc: "fake",
    fields: &[field("a", "string", true, "description")],
    example: r#"{"kind":"fake","lines":["n01"]}"#,
    build,
    validate,
};

#[test]
fn kind_def_build_and_validate_are_callable() {
    let scene: Scene = serde_json::from_str(FAKE.example).unwrap();
    let builder: SceneBuilder = Arc::new(|_| Ok(Box::new(Dummy)));
    assert!((FAKE.build)(&scene, &builder).is_ok());
    assert!((FAKE.validate)(&json!({}), &|_, _| vec![]).is_empty());
    assert!(FAKE.fields[0].required);
}
