use std::path::{Path, PathBuf};

use vengine_core::{Composer, Error};
use vengine_render::{Failure, RenderScope, draw_frame, prepare_render};

/// `vengine frame`: 시각 하나(초 또는 `n03.start`·`n03.end-0.3`·`n19@단어`)의 프레임을 PNG로 저장한다.
pub(crate) fn frame_cmd(
    episode: &Path,
    at: &str,
    out: &Path,
    audio: Option<PathBuf>,
    themes: Option<PathBuf>,
    page_numbers: bool,
    json: bool,
) -> std::result::Result<(), Failure> {
    let r: vengine_core::TimeRef = at.parse().map_err(|_| {
        Failure::Validation(vec![format!(
            "--at {at}: 시각은 초(12.5) 또는 n03.start·n03.end-0.3·n19@단어 꼴이어야 한다"
        )])
    })?;
    let p = prepare_render(RenderScope::Frame(&r), episode, audio, themes, page_numbers)?;
    let t = p.tl.resolve_checked(&p.ep, &p.audio_dir, &r)?;
    let t = t.clamp(0.0, p.tl.total);
    let size = p.ep.format.aspect.size();
    let fps = p.ep.format.fps as f32;
    let comp = Composer::new(&p.ep, &p.tl, &p.scenes, p.top.as_deref(), &p.theme);
    let pm = draw_frame(&comp, &p.overlays, size, fps, t)?;
    if let Some(dir) = out.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir).map_err(Error::from)?;
    }
    pm.save_png(out)
        .map_err(|e| Failure::Other(format!("PNG 저장 실패: {e}")))?;
    let frame = (t * fps) as u32;
    let scene = p.tl.scene_at(t);
    if json {
        let v = serde_json::json!({
            "ok": true, "out": out.display().to_string(), "at": at, "time": frame as f32 / fps,
            "frame": frame, "scene": scene, "kind": p.ep.scenes.get(scene).map(|s| s.kind.as_str()), "total": p.tl.total,
        });
        println!("{v}");
    } else {
        println!(
            "{}: {at} = {:.2}초(프레임 {frame}), 장면 {}({})",
            out.display(),
            frame as f32 / fps,
            scene + 1,
            p.ep.scenes.get(scene).map_or("", |s| s.kind.as_str())
        );
    }
    Ok(())
}
