use tiny_skia::Pixmap;
use vengine_chart::ChartScene;
use vengine_core::{DrawCtx, Episode, Error, PrepareCtx, SceneRenderer, TextBox, Theme, Timeline};

const FLOOR: f32 = 28.0;

/// Panel canvas sizes (for a 1080p output, close to the values from the layout of vengine-panels): four cells side by side at 16:9 (portrait canvas) / 2×2 grid at 16:9 / upper cell of a 9:16 grid (portrait) / lower cell of a 9:16 grid / lower of two cells at 9:16 / three cells side by side at 16:9 (portrait canvas) / small square canvas
const CANVASES: [(u32, u32); 7] = [
    (471, 749),
    (954, 413),
    (534, 950),
    (534, 534),
    (1080, 603),
    (632, 749),
    (471, 471),
];

fn write_wav(path: &std::path::Path, secs: f32) {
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

fn episode(body: &str) -> Episode {
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}},{{"id":"n02","narration":"나"}}],
          "scenes":[{{"kind":"chart","lines":["n01","n02"],{body}}}]}}"#
    );
    serde_json::from_str(&ep).unwrap()
}

struct Fx {
    _dir: tempfile::TempDir,
    scene: Result<ChartScene, Error>,
    tl: Timeline,
    ep: Episode,
    theme: Theme,
    size: (u32, u32),
}

fn fx(body: &str, size: (u32, u32), floor: f32) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
    let ep = episode(body);
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = ChartScene::from_scene(&ep.scenes[0]).unwrap();
    sc.set_min_text_px(floor);
    let scene = sc
        .prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .map(|_| sc);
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
    fn logged(&self, t: f32) -> (Pixmap, Vec<TextBox>) {
        let sc = self
            .scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed {:?}: {e}", self.size));
        let span = self.tl.scene_span(&self.ep.scenes[0]);
        let mut pm = Pixmap::new(self.size.0, self.size.1).unwrap();
        let mut log = Vec::new();
        sc.draw_logged(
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
    fn err(&self) -> String {
        match &self.scene {
            Ok(_) => String::new(),
            Err(e) => e.to_string(),
        }
    }
}

fn overlap(a: &TextBox, b: &TextBox) -> f32 {
    let w = (a.x + a.w).min(b.x + b.w) - a.x.max(b.x);
    let h = (a.y + a.h).min(b.y + b.h) - a.y.max(b.y);
    if w > 0.0 && h > 0.0 { w.min(h) } else { 0.0 }
}

/// Checks size, overlap and area. On failure, returns text saying what is wrong.
fn check(name: &str, f: &Fx, t: f32) -> Vec<String> {
    let (w, h) = (f.size.0 as f32, f.size.1 as f32);
    let bottom = if w >= h { h * 0.78 } else { h };
    let (_, log) = f.logged(t);
    let mut out = Vec::new();
    let tag = |b: &TextBox| {
        format!(
            "{name} {:?} t={t}: x={:.0} y={:.0} w={:.0} h={:.0} px={:.1}",
            f.size, b.x, b.y, b.w, b.h, b.px
        )
    };
    for b in &log {
        if b.px < FLOOR - 0.01 {
            out.push(format!("small text {}", tag(b)));
        }
        if b.x < -0.5 || b.y < -0.5 || b.x + b.w > w + 0.5 || b.y + b.h > bottom + 0.5 {
            out.push(format!("outside the area {}", tag(b)));
        }
    }
    for (i, a) in log.iter().enumerate() {
        for b in &log[i + 1..] {
            if overlap(a, b) > 1.0 {
                out.push(format!("overlap {} ↔ {}", tag(a), tag(b)));
            }
        }
    }
    out
}

const SRC: &str = r#""source":"자료: 한국갤럽 데일리 오피니언(2026.12)","title":"대통령 직무 긍정률 추이와 정당 지지도","subtitle":"전국 성인 1,002명 전화면접, 표본오차 ±3.1%p""#;

fn bodies() -> Vec<(&'static str, String)> {
    vec![
        (
            "bar",
            format!(
                r#""type":"bar","unit":"%",{SRC},"highlight":"더불어민주당","data":[{{"label":"더불어민주당","value":41.5}},{{"label":"국민의힘","value":33.2}},{{"label":"조국혁신당","value":8.1}},{{"label":"개혁신당","value":4.4}},{{"label":"진보당","value":1.2}},{{"label":"무당층","value":11.6}}]"#
            ),
        ),
        (
            "line",
            format!(
                r#""type":"line","unit":"%",{SRC},"labels":"all","data":[{}]"#,
                (1..=12)
                    .map(|m| format!(r#"{{"label":"2026.{m:02}","value":{}}}"#, 40 + (m * 7) % 13))
                    .collect::<Vec<_>>()
                    .join(",")
            ),
        ),
        (
            "line_annot",
            format!(
                r#""type":"line","unit":"%",{SRC},"annotations":[{{"type":"event","label":"5월","text":"지방선거 이후 첫 조사","at":"n01.start+1"}},{{"type":"badge","target":"8월","text":"최저치","at":"n02.start"}},{{"type":"delta","from":"1월","to":"8월","text":"−14%p","at":"n02.start"}}],"data":[{}]"#,
                (1..=8)
                    .map(|m| format!(r#"{{"label":"{m}월","value":{}}}"#, 52 - m * 2))
                    .collect::<Vec<_>>()
                    .join(",")
            ),
        ),
        (
            "share",
            format!(
                r#""type":"share",{SRC},"highlight":"잘하고 있다","data":[{{"label":"잘하고 있다","value":44}},{{"label":"잘못하고 있다","value":46}},{{"label":"어느 쪽도 아니다","value":4}},{{"label":"모름/응답거절","value":6,"empty":true}}]"#
            ),
        ),
        (
            "table",
            format!(
                r#""type":"table","unit":"%",{SRC},"change_unit":"%p","arrows":true,"data":[{{"label":"서울특별시","value":38,"change":-2}},{{"label":"인천·경기","value":45,"change":1}},{{"label":"대전·세종·충청","value":41,"change":0}},{{"label":"광주·전라","value":68,"change":3}},{{"label":"대구·경북","value":22,"change":-4}}]"#
            ),
        ),
        (
            "diverge",
            format!(
                r#""type":"diverge","unit":"%p",{SRC},"highlight":"20대","data":[{{"label":"18~29세 청년층","value":-6.5}},{{"label":"30대","value":-2.1}},{{"label":"40대","value":1.8}},{{"label":"50대","value":3.2}},{{"label":"20대","value":-3.3}}]"#
            ),
        ),
        (
            "tiles",
            format!(
                r#""type":"tiles","unit":"",{SRC},"decimals":2,"data":[{{"label":"코스피 지수","value":2834.12,"change":1.2}},{{"label":"코스닥","value":812.5,"change":-0.8}},{{"label":"원·달러 환율","value":1384.2,"change":0.3}},{{"label":"국고채 3년","value":2.91,"change":-0.05}}]"#
            ),
        ),
        (
            "timeline",
            format!(
                r#""type":"timeline",{SRC},"highlight":"국회 탄핵소추안 가결","events":[{{"date":"2025.4.4","label":"헌법재판소 파면 선고","at":"n01.start"}},{{"date":"2025.6.3","label":"제21대 대통령 선거","at":"n01.start+0.5"}},{{"date":"2026.6.3","label":"제9회 전국동시지방선거","at":"n01.start+1"}},{{"date":"2026.12.1","label":"국회 탄핵소추안 가결","at":"n02.start"}}]"#
            ),
        ),
        (
            "hemicycle",
            format!(
                r#""type":"hemicycle",{SRC},"center":"가결","highlight":"더불어민주당","data":[{{"label":"더불어민주당","value":170}},{{"label":"국민의힘","value":108}},{{"label":"조국혁신당","value":12}},{{"label":"기타·무소속","value":10}}]"#
            ),
        ),
        (
            "waffle",
            format!(
                r#""type":"waffle",{SRC},"highlight":"찬성","icon":"person","data":[{{"label":"찬성","value":58}},{{"label":"반대","value":32}},{{"label":"모름·무응답","value":10,"empty":true}}]"#
            ),
        ),
        (
            "donut",
            format!(
                r#""type":"donut",{SRC},"center":"1,002명","unit":"%","highlight":"긍정","data":[{{"label":"긍정","value":44}},{{"label":"부정","value":46}},{{"label":"어느 쪽도 아님","value":4}},{{"label":"모름·응답거절","value":6}}]"#
            ),
        ),
        (
            "gantt",
            format!(
                r#""type":"gantt",{SRC},"highlight":"특별검사 수사","data":[{{"label":"국정조사 특별위원회","start":"2026-01-05","end":"2026-03-20"}},{{"label":"특별검사 수사","start":"2026-02-01","end":"2026-06-30"}},{{"label":"재판(1심)","start":"2026-05-01","end":"2026-10-31"}}],"milestones":[{{"at_value":"2026-06-03","label":"지방선거"}}],"today":{{"at_value":"2026-09-01","label":"오늘"}}"#
            ),
        ),
        (
            "bar_steps",
            format!(
                r#""type":"bar","unit":"%",{SRC},"data":[{{"label":"더불어민주당","value":41}},{{"label":"국민의힘","value":33}},{{"label":"조국혁신당","value":8}}],"steps":[{{"at":"n02.start","data":[{{"label":"더불어민주당","value":38}},{{"label":"국민의힘","value":36}},{{"label":"조국혁신당","value":9}},{{"label":"개혁신당","value":5}}],"title":"한 달 뒤 정당 지지도"}}]"#
            ),
        ),
        (
            "diverge_steps",
            format!(
                r#""type":"diverge","unit":"%p",{SRC},"data":[{{"label":"서울특별시","value":-2.5}},{{"label":"경기도","value":1.5}},{{"label":"부산광역시","value":3.0}}],"steps":[{{"at":"n02.start","data":[{{"label":"서울특별시","value":1.5}},{{"label":"경기도","value":-2.0}},{{"label":"부산광역시","value":0.5}},{{"label":"대구광역시","value":-4.0}}]}}]"#
            ),
        ),
        (
            "line_series",
            format!(
                r#""type":"line","unit":"%",{SRC},"series":[{{"name":"더불어민주당","data":[{}]}},{{"name":"국민의힘","data":[{}]}}]"#,
                (1..=6)
                    .map(|m| format!(r#"{{"label":"{m}월","value":{}}}"#, 40 + m))
                    .collect::<Vec<_>>()
                    .join(","),
                (1..=6)
                    .map(|m| format!(r#"{{"label":"{m}월","value":{}}}"#, 38 - m))
                    .collect::<Vec<_>>()
                    .join(",")
            ),
        ),
    ]
}

/// When every chart type is drawn on every panel canvas at a minimum of 28px, there is no small text, overlap or text outside the area (at the end and in the middle of a morph).
/// Row charts are tested with the number of rows that fit on the lowest canvas (16:9 2×2 grid, 954×413): 5 for table, 5 for diverge, 3 for gantt.
#[test]
fn every_chart_type_keeps_28px_without_overlap_in_panel_canvases() {
    let mut fails = Vec::new();
    for (name, body) in bodies() {
        for size in CANVASES {
            let f = fx(&body, size, FLOOR);
            if let Err(e) = &f.scene {
                fails.push(format!("{name} {size:?}: prepare failed {e}"));
                continue;
            }
            for t in [2.0, 3.4, 5.9] {
                fails.extend(check(name, &f, t));
            }
        }
    }
    assert!(
        fails.is_empty(),
        "{} problems:\n{}",
        fails.len(),
        fails
            .iter()
            .take(400)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    );
}

/// With a minimum size of 0 (default), or at sizes where the text is already 28px or more such as full screen, the picture is the same as before.
#[test]
fn full_frame_is_pixel_identical_with_floor() {
    for (name, body) in bodies() {
        for size in [(1920, 1080), (1080, 1920)] {
            let a = fx(&body, size, 0.0);
            let b = fx(&body, size, FLOOR);
            for t in [2.0, 5.9] {
                let (pa, la) = a.logged(t);
                let (pb, lb) = b.logged(t);
                assert!(
                    pa.data() == pb.data(),
                    "{name} {size:?} t={t}: pixels differ"
                );
                assert_eq!(la.len(), lb.len(), "{name} {size:?}");
            }
        }
    }
}

/// On a narrow canvas where not all rows fit at 28px, prepare returns an error that gives the maximum number of rows.
#[test]
fn too_many_rows_for_panel_is_an_error() {
    let rows: Vec<String> = (0..14)
        .map(|i| format!(r#"{{"label":"항목{i}","value":{}}}"#, i as f32 - 6.5))
        .collect();
    let body = format!(
        r#""type":"diverge","source":"자료","data":[{}]"#,
        rows.join(",")
    );
    let f = fx(&body, (954, 413), FLOOR);
    let e = f.err();
    assert!(e.contains("rows") && e.contains("at most"), "{e}");
    assert!(fx(&body, (1920, 1080), FLOOR).scene.is_ok());
}

/// On a low canvas where the title and subtitle do not both fit, the subtitle is removed first (the title stays).
#[test]
fn subtitle_is_dropped_first_when_head_does_not_fit() {
    let body = format!(
        r#""type":"bar","unit":"%",{SRC},"data":[{{"label":"가","value":1}},{{"label":"나","value":2}}]"#
    );
    let f = fx(&body, (954, 413), FLOOR);
    let (_, log) = f.logged(5.9);
    let title_y = log.iter().map(|b| b.y).fold(f32::INFINITY, f32::min);
    let heads: Vec<&TextBox> = log
        .iter()
        .filter(|b| b.y < title_y + 120.0 && b.x < 200.0)
        .collect();
    assert!(!heads.is_empty());
    assert!(
        heads.len() <= 2,
        "only the title must remain (at most 2 including the source): {heads:?}"
    );
}
