use serde_json::Value;
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Error, PrepareCtx, SceneRenderer, TextBox};

use crate::layer::OverlayLayer;

type Result<T> = std::result::Result<T, Error>;

pub struct Overlaid {
    inner: Box<dyn SceneRenderer>,
    layer: OverlayLayer,
}

impl Overlaid {
    /// 기존 렌더러 inner에 오버레이 층 layer를 결합한다.
    pub fn new(inner: Box<dyn SceneRenderer>, mut layer: OverlayLayer) -> Self {
        layer.enable_camera();
        Overlaid { inner, layer }
    }
}

impl SceneRenderer for Overlaid {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        self.inner.prepare(ctx)?;
        self.layer.prepare(ctx)
    }

    fn failure(&self) -> Option<String> {
        self.inner.failure()
    }

    fn set_min_text_px(&mut self, px: f32) {
        self.inner.set_min_text_px(px);
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        self.inner.draw_logged(pm, ctx, log);
        self.layer
            .draw_with_camera(pm, ctx, log, self.inner.camera_transform(ctx));
    }
}

/// episode 최상위 `overlays` 층: 장면 위·자막 아래에 한 번만 그린다(장면 전환 창에서도 섞지 않는다).
/// 시그니처 동안(첫 장면 시작 전)에는 그리지 않는다.
pub struct EpisodeLayer {
    layer: OverlayLayer,
}

impl EpisodeLayer {
    /// 항목이 없으면 None
    pub fn new(items: &[Value]) -> Option<Self> {
        let items: Vec<(String, Value)> = items
            .iter()
            .enumerate()
            .map(|(i, v)| (format!("최상위 overlays[{i}]"), v.clone()))
            .collect();
        (!items.is_empty()).then(|| EpisodeLayer {
            layer: OverlayLayer::new(items),
        })
    }
}

impl SceneRenderer for EpisodeLayer {
    /// ctx에 담긴 출력 규격과 시간표를 바탕으로 장면을 준비한다.
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<()> {
        self.layer.prepare(ctx)
    }

    /// ctx의 재생 시각과 출력 크기에 맞춰 pm에 장면을 그린다.
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }

    /// ctx의 현재 프레임을 pm에 그리고 검수할 글자 영역을 log에 추가한다.
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        if ctx
            .timeline
            .signature_span()
            .is_some_and(|(_, end)| ctx.t < end)
        {
            return;
        }
        self.layer.draw(pm, ctx, log);
    }
}
