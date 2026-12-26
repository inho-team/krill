use std::path::Path;

use tiny_skia::Pixmap;
use vengine_core::{
    DrawCtx, Episode, Error, PrepareCtx, Scene, SceneRenderer, TextBox, Theme, Timeline,
};
use vengine_panels::PanelsScene;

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

fn build(s: &Scene) -> Result<Box<dyn SceneRenderer>, Error> {
    Ok(Box::new(vengine_chart::ChartScene::from_scene(s)?))
}

const BAR: &str = r#"{"kind":"chart","label":"정당 지지도","type":"bar","unit":"%","source":"자료: 한국갤럽(2026.12)","title":"정당 지지도","highlight":"더불어민주당","data":[{"label":"더불어민주당","value":41},{"label":"국민의힘","value":33},{"label":"조국혁신당","value":8},{"label":"무당층","value":12}]}"#;
const LINE: &str = r#"{"kind":"chart","label":"직무 긍정률","type":"line","unit":"%","source":"자료: 한국갤럽","title":"대통령 직무 긍정률","subtitle":"월별 평균","data":[{"label":"7월","value":58},{"label":"8월","value":55},{"label":"9월","value":52},{"label":"10월","value":49},{"label":"11월","value":47},{"label":"12월","value":44}],"labels":"all"}"#;
const DIVERGE: &str = r#"{"kind":"chart","label":"연령별 변화","type":"diverge","unit":"%p","source":"자료: 한국갤럽","title":"한 달 새 긍정률 변화","data":[{"label":"18~29세","value":-6.5},{"label":"30대","value":-2.1},{"label":"40대","value":1.8},{"label":"50대","value":3.2},{"label":"60대 이상","value":-0.4}]}"#;
const TABLE: &str = r#"{"kind":"chart","label":"지역별","type":"table","unit":"%","source":"자료: 한국갤럽","title":"지역별 긍정률","change_unit":"%p","arrows":true,"data":[{"label":"서울","value":38,"change":-2},{"label":"인천·경기","value":45,"change":1},{"label":"광주·전라","value":68,"change":3},{"label":"대구·경북","value":22,"change":-4}]}"#;

struct Fx {
    _dir: tempfile::TempDir,
    scene: PanelsScene,
    tl: Timeline,
    ep: Episode,
    theme: Theme,
    size: (u32, u32),
}

fn fx(aspect: &str, layout: &str) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 4.0);
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"panels","lines":["n01"],"layout":"{layout}","panels":[{BAR},{LINE},{DIVERGE},{TABLE}]}}]}}"#
    );
    let ep: Episode = serde_json::from_str(&ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let size = ep.format.aspect.size();
    let mut scene = PanelsScene::from_scene(&ep.scenes[0], std::sync::Arc::new(build)).unwrap();
    scene
        .prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .unwrap();
    Fx {
        _dir: dir,
        scene,
        tl,
        ep,
        theme,
        size,
    }
}

impl Fx {
    fn draw(&self, t: f32) -> (Pixmap, Vec<TextBox>) {
        let span = self.tl.scene_span(&self.ep.scenes[0]);
        let mut pm = Pixmap::new(self.size.0, self.size.1).unwrap();
        let mut log = Vec::new();
        self.scene.draw_logged(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span,
                size: self.size,
                theme: &self.theme,
                timeline: &self.tl,
            },
            &mut log,
        );
        (pm, log)
    }
}

fn overlap(a: &TextBox, b: &TextBox) -> bool {
    let w = (a.x + a.w).min(b.x + b.w) - a.x.max(b.x);
    let h = (a.y + a.h).min(b.y + b.h) - a.y.max(b.y);
    w > 1.0 && h > 1.0
}

fn check(aspect: &str, layout: &str) {
    let f = fx(aspect, layout);
    let (w, h) = (f.size.0 as f32, f.size.1 as f32);
    for t in [1.0, 3.9] {
        let (_, log) = f.draw(t);
        assert!(
            log.len() >= 30,
            "{aspect} {layout}: too little text {}",
            log.len()
        );
        let small: Vec<_> = log.iter().filter(|b| b.px < 28.0 - 0.01).collect();
        assert!(
            small.is_empty(),
            "{aspect} {layout} t={t}: under 28px {small:?}"
        );
        for (i, a) in log.iter().enumerate() {
            for b in &log[i + 1..] {
                assert!(
                    !overlap(a, b),
                    "{aspect} {layout} t={t}: text overlaps {a:?} ↔ {b:?}"
                );
            }
            if w >= h {
                assert!(
                    a.y + a.h <= h * 0.78 + 0.5,
                    "{aspect} {layout}: enters the subtitle band {a:?}"
                );
            } else {
                assert!(
                    a.y + a.h <= 1056.5 || a.y >= 1343.5,
                    "{aspect} {layout}: enters the subtitle band {a:?}"
                );
            }
        }
    }
}

#[test]
fn four_charts_side_by_side_in_wide_keep_28px() {
    check("16:9", "row");
}

#[test]
fn four_charts_in_wide_grid_keep_28px() {
    check("16:9", "grid");
}

#[test]
fn four_charts_in_tall_grid_keep_28px() {
    check("9:16", "grid");
}

/// Four cells stacked (row) at 9:16 leave only about 1080×232 per cell in the lower area, so a 5-row diverge cannot fit at 28px: the error gives the maximum number of rows.
#[test]
fn four_charts_stacked_in_tall_reports_row_limit() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 4.0);
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"9:16","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"panels","lines":["n01"],"panels":[{BAR},{LINE},{DIVERGE},{TABLE}]}}]}}"#
    );
    let ep: Episode = serde_json::from_str(&ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let mut scene = PanelsScene::from_scene(&ep.scenes[0], std::sync::Arc::new(build)).unwrap();
    let e = scene
        .prepare(&PrepareCtx {
            size: ep.format.aspect.size(),
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("panels[2]") && e.contains("diverge") && e.contains("at most"),
        "{e}"
    );
}
