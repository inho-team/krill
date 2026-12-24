use std::sync::Arc;

use serde::Serialize;

use crate::validate::BodyCheck;
use crate::{Error, Scene, SceneRenderer, ValidationError};

/// 장면 종류의 본문 필드 한 줄(`vengine schema` 표의 한 행).
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Field {
    pub name: &'static str,
    #[serde(rename = "type")]
    pub ty: &'static str,
    pub required: bool,
    pub desc: &'static str,
}

/// 하위 장면을 만드는 함수(panels가 칸마다 쓴다). 레지스트리의 `build`를 감싼다.
pub type SceneBuilder = Arc<dyn Fn(&Scene) -> Result<Box<dyn SceneRenderer>, Error> + Send + Sync>;

/// 장면과 하위 장면 생성기를 받아 렌더러를 만든다.
pub type BuildScene = fn(&Scene, &SceneBuilder) -> Result<Box<dyn SceneRenderer>, Error>;

/// 장면 종류 하나의 정의.
pub struct KindDef {
    pub name: &'static str,
    pub desc: &'static str,
    /// 장면 공통 필드(kind·lines·signature·screen·overlays·transition) 밖의 본문 필드
    pub fields: &'static [Field],
    /// 레지스트리로 만들어지고 본문 검사를 통과하는 가장 작은 장면
    pub example: &'static str,
    /// 장면에서 렌더러를 만든다. 두 번째 인자는 하위 장면용 builder(panels만 쓴다).
    pub build: BuildScene,
    /// 본문 검사. 두 번째 인자는 하위 본문 검사 훅(panels만 쓴다).
    pub validate: fn(&serde_json::Value, BodyCheck<'_>) -> Vec<ValidationError>,
}

/// 이름 name, 타입 ty, 필수 여부 required와 설명 desc로 스키마 필드를 만든다.
pub const fn field(
    name: &'static str,
    ty: &'static str,
    required: bool,
    desc: &'static str,
) -> Field {
    Field {
        name,
        ty,
        required,
        desc,
    }
}
