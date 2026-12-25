use std::{
    io::{self, Write},
    path::PathBuf,
};
use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Episode, PrepareCtx, SceneRenderer, Theme, Timeline, validate_with};
use vengine_map::{MapScene, validate_body};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = PathBuf::from(std::env::args_os().nth(1).ok_or("missing episode")?);
    let dir = path.parent().ok_or("missing episode directory")?;
    let ep: Episode = serde_json::from_slice(&std::fs::read(&path)?)?;
    if ep.scenes.len() != 1 || ep.scenes[0].kind != "map" || ep.format.fps != 24 {
        return Err("expected one 24fps map scene".into());
    }
    validate_with(&ep, &validate_body).map_err(|e| format!("{e:?}"))?;
    let tl = Timeline::build(&ep, &dir.join("audio"))?;
    let size = (1920, 1080);
    let theme = Theme::default();
    let mut sc = MapScene::from_scene(&ep.scenes[0])?;
    sc.prepare(&PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir,
    })?;
    let span = tl.scene_span(&ep.scenes[0]);
    let mut pm = Pixmap::new(size.0, size.1).ok_or("invalid size")?;
    let mut out = io::stdout().lock();
    let duration = span.1 - span.0;
    for frame in 0..(duration * 24.).round() as u32 {
        pm.fill(tiny_skia::Color::BLACK);
        sc.draw(
            &mut pm,
            &DrawCtx {
                t: span.0 + frame as f32 / 24.,
                frame,
                span,
                size,
                theme: &theme,
                timeline: &tl,
            },
        );
        out.write_all(pm.data())?;
    }
    Ok(())
}
