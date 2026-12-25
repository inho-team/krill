mod background;
pub mod raster;
pub use background::BackgroundCache;

use std::path::Path;

use tiny_skia::Pixmap;

use crate::theme::Theme;
use crate::{Result, TextBox, Timeline};

pub struct PrepareCtx<'a> {
    pub size: (u32, u32),
    pub theme: &'a Theme,
    pub timeline: &'a Timeline,
    pub episode_dir: &'a Path,
}

pub struct DrawCtx<'a> {
    pub t: f32,
    pub frame: u32,
    /// 그 장면의 (시작, 끝)
    pub span: (f32, f32),
    pub size: (u32, u32),
    pub theme: &'a Theme,
    pub timeline: &'a Timeline,
}

pub trait SceneRenderer: Send + Sync {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()>;
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx);

    /// 최종 출력 프레임 기준 최소 글자 크기(px, 이 장면 캔버스 좌표). 패널처럼 출력 프레임보다 작은 캔버스에 그릴 때 부모가 `prepare` 전에 알린다. 이것을 따르는 장면은 글자를 이 크기 밑으로 줄이지 않고 배치를 바꿔 맞춘다. 기본은 무시(0이면 제한 없음).
    fn set_min_text_px(&mut self, px: f32) {
        let _ = px;
    }

    /// 확대 전 화면 좌표를 현재 카메라 좌표로 옮긴다.
    fn camera_transform(&self, _ctx: &DrawCtx) -> Option<tiny_skia::Transform> {
        None
    }

    /// `draw`와 같이 그리고, 그린 글자 상자를 `log`에 남긴다(QA 최소 글자 크기 검사용). 글자를 그리는 장면은 이것을 구현하고 `draw`는 버리는 로그로 이것을 부른다. 기본은 기록 없이 `draw`. 프레임 번호와 종류(`BoxKind::Scene`)는 렌더 루프가 채운다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        let _ = log;
        self.draw(pm, ctx);
    }

    /// 지금까지 그리지 못한 프레임이 있으면 처음 이유. 렌더 루프가 프레임마다 확인해 렌더를 실패로 끝낸다. 다른 장면을 감싸는 장면은 안쪽 것을 그대로 돌려준다.
    fn failure(&self) -> Option<String> {
        None
    }
}

/// 자막처럼 모든 장면 위에 그리는 층
pub trait Overlay: Send + Sync {
    /// ctx의 현재 프레임 위에 오버레이를 그리고 pm에 표시한 글자의 위치를 log에 남긴다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>);
}
