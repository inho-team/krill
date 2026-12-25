//! `model3d` 장면: GLB 부품을 놓고 카메라와 부품을 움직여 GPU로 그린다.
mod batches;
mod cinema;
mod config;
mod direction;
mod glb;
mod gpu;
mod mesh;
mod motion;
mod rig;
#[cfg(test)]
mod tests;
mod texture;
use config::Config;
use std::sync::Mutex;
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Error, PrepareCtx, Scene, SceneRenderer, ValidationError};

fn error(msg: impl std::fmt::Display) -> Error {
    Error::Scene(format!("model3d: {msg}"))
}

pub struct ModelScene {
    scene: Scene,
    renderer: Option<gpu::Renderer>,
    /// 처음 그리지 못한 프레임의 이유
    failure: Mutex<Option<String>>,
}
impl ModelScene {
    /// 장면 scene에서 3D 렌더러를 만든다.
    pub fn from_scene(scene: &Scene) -> Result<Self, Error> {
        Config::parse(&scene.body).map_err(error)?;
        Ok(Self {
            scene: scene.clone(),
            renderer: None,
            failure: Mutex::new(None),
        })
    }
}
impl SceneRenderer for ModelScene {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<(), Error> {
        let config = Config::parse_with(&self.scene.body, Some((ctx.timeline, &self.scene)))
            .map_err(error)?;
        let mesh = mesh::build(&config, ctx.episode_dir).map_err(error)?;
        self.renderer =
            Some(gpu::Renderer::at(ctx.size, &config, &mesh, ctx.episode_dir).map_err(error)?);
        Ok(())
    }
    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다. 실패는 `failure`로 알린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        let p = vengine_core::effects::prog(ctx.t, ctx.span.0, ctx.span.1);
        let result = match &self.renderer {
            Some(renderer) => renderer.draw(pm, p),
            None => Err("준비하지 않은 장면입니다".into()),
        };
        if let Err(e) = result {
            let mut first = self.failure.lock().unwrap_or_else(|e| e.into_inner());
            first.get_or_insert(format!(
                "model3d: 프레임 {}을 그리지 못했습니다. {e}",
                ctx.frame
            ));
        }
    }
    fn failure(&self) -> Option<String> {
        self.failure
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
}

/// 장면 종류 정의. 레지스트리와 `vengine schema`가 이것을 읽는다.
pub const KIND: vengine_core::kind::KindDef = vengine_core::kind::KindDef {
    name: "model3d",
    desc: "3D 모델(GLB)을 놓고 카메라와 부품을 움직인다",
    fields: &[
        vengine_core::kind::field(
            "parts",
            "[{file, rights, node?, stages?, opacity?, id?, parent?, rig?, explode_by?, animation?, at?, rotation?, move_by?, color?, metallic?, roughness?}]",
            true,
            "부품 1~128개. file은 .glb(base_dir 기준)이고 rights는 사용 근거다. node는 GLB에서 쓸 노드 이름이다(그 아래까지, 없으면 전체). stages는 [{time, node}]이고 시각이 되면 보일 노드를 바꾼다(null이면 숨김, 최대 64개, node·rig와 함께 쓰지 않는다). opacity는 0.05~1이고 1보다 작으면 뒤가 비치며 그림자가 없다. 길이는 mm, Z축이 위다. animation은 time(진행률 0~1 또는 n01@단어), position, rotation, scale, ease(linear·smooth·step) 키를 쓴다",
        ),
        vengine_core::kind::field(
            "assembly",
            "[{time, amount, ease?}]",
            false,
            "각 부품의 explode_by 이동량을 0(조립)부터 1(분해)까지 조절한다",
        ),
        vengine_core::kind::field(
            "camera_path",
            "{follow?, keys:[{time, eye, target, fov_y, ease?}]}",
            false,
            "카메라 경로를 지정한다. follow는 기준 부품의 id이다. time은 진행률 또는 n01@단어 같은 시각이다",
        ),
        vengine_core::kind::field(
            "camera",
            "{azimuth?, elevation?, zoom?} | {eye, target, fov_y | ortho_height}",
            false,
            "회전은 [시작, 끝]으로 지정한다. 고정 시점은 위치·목표 [x,y,z]와 수직 시야각(도) 또는 직교 화면 높이(mm)를 쓴다",
        ),
        vengine_core::kind::field(
            "style",
            "shaded | blueprint",
            false,
            "기본 음영 또는 명도 경계를 강조하는 청색 선화",
        ),
        vengine_core::kind::field(
            "cinema",
            "{hdri?, exposure?, shadow_radius?, aperture_mm?, focus_mm?, shutter?, samples?}",
            false,
            "물리 기반 재질과 환경 조명, 렌즈 및 모션 블러를 적용한다",
        ),
        vengine_core::kind::field("light", "[x, y, z]", false, "광원 방향"),
        vengine_core::kind::field("background", "#RRGGBB", false, "배경색"),
    ],
    example: r#"{"kind":"model3d","lines":["n01"],"parts":[{"file":"model.glb","rights":"직접 제작"}]}"#,
    build: kind_build,
    validate: kind_validate,
};

fn kind_build(
    s: &Scene,
    _: &vengine_core::kind::SceneBuilder,
) -> Result<Box<dyn SceneRenderer>, Error> {
    Ok(Box::new(ModelScene::from_scene(s)?))
}

/// 장면 본문 body의 형식을 검사해 잘못된 필드와 이유를 반환한다.
fn kind_validate(body: &serde_json::Value, _: vengine_core::BodyCheck<'_>) -> Vec<ValidationError> {
    match Config::parse(body) {
        Ok(_) => vec![],
        Err(msg) => vec![ValidationError::InvalidBody {
            scene: 0,
            kind: "model3d".into(),
            msg,
        }],
    }
}
