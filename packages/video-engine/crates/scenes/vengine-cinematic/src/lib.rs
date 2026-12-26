mod worker;
use serde::{Deserialize, Serialize};
use std::sync::{Mutex, OnceLock};
use tiny_skia::Pixmap;
use vengine_core::{
    DrawCtx, Error, PrepareCtx, SceneRenderer, ValidationError,
    kind::{KindDef, field},
};

pub const KIND: KindDef = KindDef {
    name: "cinematic",
    desc: "Fictional Gangnam boulevard drawn with Blender Cycles",
    fields: &[
        field("environment", "city", false, "City environment"),
        field("style", "gangnam", false, "Gangnam-style boulevard"),
        field("time", "day | sunset", false, "Default sunset"),
        field(
            "traffic",
            "none | light | medium | heavy",
            false,
            "Car density, default medium",
        ),
        field(
            "crowd",
            "none | light | medium | heavy",
            false,
            "Pedestrian density, default medium",
        ),
        field(
            "camera",
            "{motion?, altitude?}",
            false,
            "motion is drone_forward (default) or fixed; altitude is 30–350m (default 120)",
        ),
        field(
            "quality",
            "draft | cinematic",
            false,
            "Default draft; cinematic is for the final output",
        ),
    ],
    example: r#"{"kind":"cinematic","lines":["n01"],"environment":"city","style":"gangnam","time":"sunset","traffic":"heavy","crowd":"medium","camera":{"motion":"drone_forward","altitude":120},"quality":"draft"}"#,
    build: |sc, _| {
        Ok(Box::new(City {
            config: parse(&sc.body).map_err(Error::Scene)?,
            worker: Mutex::default(),
            error: OnceLock::new(),
        }))
    },
    validate: |v, _| {
        parse(v)
            .err()
            .into_iter()
            .map(|msg| ValidationError::InvalidBody {
                scene: 0,
                kind: "cinematic".into(),
                msg,
            })
            .collect()
    },
};

macro_rules! choices {
    ($name:ident, $first:ident $(,$other:ident)*) => {
        #[derive(Serialize,Deserialize,Default)]
        #[serde(rename_all="snake_case")]
        enum $name { #[default] $first, $($other),* }
    }
}
choices!(Environment, City);
choices!(Style, Gangnam);
choices!(Light, Sunset, Day);
choices!(Density, Medium, None, Light, Heavy);
choices!(Quality, Draft, Cinematic);
choices!(Motion, DroneForward, Fixed);

#[derive(Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Camera {
    motion: Motion,
    altitude: f64,
}
impl Default for Camera {
    fn default() -> Self {
        Self {
            motion: Motion::default(),
            altitude: 120.,
        }
    }
}
#[derive(Serialize, Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
struct Config {
    environment: Environment,
    style: Style,
    time: Light,
    traffic: Density,
    crowd: Density,
    camera: Camera,
    quality: Quality,
}

fn parse(body: &serde_json::Value) -> Result<Config, String> {
    let mut settings = body.clone();
    if let Some(fields) = settings.as_object_mut() {
        fields.remove("overlays");
        fields.remove("transition");
    }
    let config: Config =
        serde_json::from_value(settings).map_err(|e| format!("invalid cinematic settings: {e}"))?;
    if !(30.0..=350.0).contains(&config.camera.altitude) {
        return Err("camera.altitude must be 30–350m".into());
    }
    Ok(config)
}

struct City {
    config: Config,
    worker: Mutex<Option<worker::Session>>,
    error: OnceLock<String>,
}
impl SceneRenderer for City {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), Error> {
        Ok(())
    }
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        if self.error.get().is_some() {
            return;
        }
        let duration = (ctx.span.1 - ctx.span.0).max(0.);
        let elapsed = (ctx.t - ctx.span.0).clamp(0., duration);
        let result = worker::frame(&self.worker, &self.config, pm, elapsed, duration);
        if let Err(err) = result {
            let _ = self
                .error
                .set(format!("failed to render the city scene: {err}"));
        }
    }
    fn failure(&self) -> Option<String> {
        self.error.get().cloned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn settings() {
        assert!(
            parse(
                &serde_json::from_str::<vengine_core::Scene>(KIND.example)
                    .unwrap()
                    .body
            )
            .is_ok()
        );
        assert!(parse(&json!({"camera":{"altitude":30},"time":"day","crowd":"none"})).is_ok());
        for bad in [
            json!({"camera":{"altitude":351}}),
            json!({"camera":{"motion":"push"}}),
            json!({"script":"foo"}),
            json!({"traffic":"high"}),
        ] {
            assert!(parse(&bad).is_err())
        }
    }
}
