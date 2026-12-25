use std::path::Path;

use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Episode, PrepareCtx, SceneRenderer, Theme, Timeline};
use vengine_map::audit::audit_scene;
use vengine_map::{COUNTRIES_FILE, MapScene, SHADE_FILE, cache_dir};

fn write_wav(path: &Path, secs: f32) {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 48000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut w = hound::WavWriter::create(path, spec).unwrap();
    for _ in 0..(48000.0 * secs) as usize {
        w.write_sample(0i16).unwrap();
    }
    w.finalize().unwrap();
}

/// 겨눈 자리 주변(핀 머리는 자리 위쪽 약 20–45px)에 accent 색 픽셀이 있는가
fn pin_drawn(pm: &Pixmap, x: f32, y: f32, accent: [u8; 4]) -> bool {
    let (x, y) = (x.round() as i32, y.round() as i32);
    for dy in -60..=4 {
        for dx in -14..=14 {
            let (px, py) = (x + dx, y + dy);
            if px < 0 || py < 0 || px >= pm.width() as i32 || py >= pm.height() as i32 {
                continue;
            }
            let c = pm.pixel(px as u32, py as u32).unwrap();
            let d = (c.red() as i32 - accent[0] as i32).abs()
                + (c.green() as i32 - accent[1] as i32).abs()
                + (c.blue() as i32 - accent[2] as i32).abs();
            if d < 24 {
                return true;
            }
        }
    }
    false
}

/// 화면 픽셀 값의 가짓수가 충분한가(판이 한 색으로 비지 않았는가)
fn varied(pm: &Pixmap) -> bool {
    let mut seen = std::collections::HashSet::new();
    for y in (0..pm.height()).step_by(37) {
        for x in (0..pm.width()).step_by(41) {
            let c = pm.pixel(x, y).unwrap();
            seen.insert((c.red() / 8, c.green() / 8, c.blue() / 8));
        }
    }
    seen.len() > 6
}

#[test]
#[ignore = "실제 지도 자료가 필요하다: vengine data fetch 뒤 --ignored로 실행"]
fn renders_pins_anywhere_with_real_data() {
    let data = cache_dir().unwrap();
    if !data.join(COUNTRIES_FILE).exists() || !data.join(SHADE_FILE).exists() {
        panic!(
            "지도 자료가 없다. `vengine data fetch`를 먼저 실행한다({})",
            data.display()
        );
    }
    let places: &[(&str, f64, f64)] = &[
        ("서울", 126.98, 37.57),
        ("수바", 178.44, -18.14),
        ("아피아", -171.76, -13.83),
        ("키토", -78.47, -0.18),
        ("그리니치", 0.0, 51.48),
        ("롱위에아르뷔엔", 15.63, 78.22),
        ("우수아이아", -68.30, -54.80),
        ("맥머도 기지", 166.67, -77.85),
        ("호놀룰루", -157.86, 21.31),
        ("케이프타운", 18.42, -33.92),
        ("레이캬비크", -21.94, 64.15),
        ("시드니", 151.21, -33.87),
        ("웨스트버지니아", -81.9, 38.9),
    ];
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    let theme = Theme::default();
    let mut failures = Vec::new();
    for &(name, lon, lat) in places {
        for (w, h) in [(1920u32, 1080u32), (1080, 1920)] {
            for (proj, zoom) in [("mercator", 700.0), ("mercator", 3200.0), ("globe", 1.5)] {
                let aspect = if w < h { "9:16" } else { "16:9" };
                let ep = format!(
                    r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
                      "lines":[{{"id":"n01","narration":"가"}}],
                      "scenes":[{{"kind":"map","lines":["n01"],"grain":0,"shake":false,"projection":"{proj}",
                        "camera":[{{"at":0,"lon":{lon},"lat":{lat},"zoom":{zoom}}}],
                        "pins":[{{"lon":{lon},"lat":{lat},"at":0}}]}}]}}"#
                );
                let ep: Episode = serde_json::from_str(&ep).unwrap();
                let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
                let span = tl.scene_span(&ep.scenes[0]);
                let tag = format!("{name} {proj} 줌 {zoom} {w}x{h}");
                let found = audit_scene(&ep.scenes[0], &tl, (w, h), span);
                if !found.is_empty() {
                    failures.push(format!("{tag}: 검수 {found:?}"));
                }
                let mut sc = MapScene::from_scene(&ep.scenes[0]).unwrap();
                if let Err(e) = sc.prepare(&PrepareCtx {
                    size: (w, h),
                    theme: &theme,
                    timeline: &tl,
                    episode_dir: dir.path(),
                }) {
                    failures.push(format!("{tag}: 준비 실패 {e}"));
                    continue;
                }
                let t = 2.0;
                let mut pm = Pixmap::new(w, h).unwrap();
                sc.draw(
                    &mut pm,
                    &DrawCtx {
                        t,
                        frame: 60,
                        span,
                        size: (w, h),
                        theme: &theme,
                        timeline: &tl,
                    },
                );
                if !varied(&pm) {
                    failures.push(format!("{tag}: 지도 판이 비었다"));
                }
                let at = vengine_map::audit::screen_point(&ep.scenes[0], &tl, (w, h), t, lon, lat);
                match at {
                    Some((x, y)) if pin_drawn(&pm, x, y, theme.color.accent) => {}
                    Some((x, y)) => {
                        failures.push(format!("{tag}: ({x:.0}, {y:.0})에 핀이 보이지 않는다"))
                    }
                    None => failures.push(format!("{tag}: 핀 자리를 구하지 못했다(지구본 뒷면)")),
                }
                if std::env::var_os("VENGINE_WORLD_PNG").is_some() {
                    let out = std::env::temp_dir()
                        .join(format!("vengine-world-{name}-{proj}-{zoom}-{w}x{h}.png"));
                    pm.save_png(&out).unwrap();
                }
            }
        }
    }
    assert!(
        failures.is_empty(),
        "{}건 실패:\n{}",
        failures.len(),
        failures.join("\n")
    );
}
