use tiny_skia::Pixmap;
use vengine_chart::ChartScene;
use vengine_core::{DrawCtx, Episode, Error, PrepareCtx, SceneRenderer, TextBox, Theme, Timeline};

const FLOOR: f32 = 28.0;

/// 패널 캔버스 크기(1080p 출력 기준, vengine-panels의 배치에서 나오는 값과 비슷하게) 16:9 4칸 나란히(세로 캔버스) / 16:9 2×2 격자 / 9:16 격자 위 칸(세로) / 9:16 격자 아래 칸 / 9:16 두 칸 아래 칸 / 16:9 3칸 나란히(세로 캔버스) / 작은 정사각 캔버스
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
            .unwrap_or_else(|e| panic!("prepare 실패 {:?}: {e}", self.size));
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

/// 크기·겹침·영역 검사. 실패하면 무엇이 문제인지 글로 돌려준다.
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
            out.push(format!("작은 글자 {}", tag(b)));
        }
        if b.x < -0.5 || b.y < -0.5 || b.x + b.w > w + 0.5 || b.y + b.h > bottom + 0.5 {
            out.push(format!("영역 밖 {}", tag(b)));
        }
    }
    for (i, a) in log.iter().enumerate() {
        for b in &log[i + 1..] {
            if overlap(a, b) > 1.0 {
                out.push(format!("겹침 {} ↔ {}", tag(a), tag(b)));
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

/// 모든 차트 종류를 모든 패널 캔버스에 최소 28px로 그리면: 작은 글자·겹침·영역 밖이 없다(끝 시각과 변형 중간).
/// 행 차트는 가장 낮은 캔버스(16:9 2×2 격자, 954×413)에 들어가는 행 수(table 5행·diverge 5행·gantt 3행)로 시험한다.
#[test]
fn every_chart_type_keeps_28px_without_overlap_in_panel_canvases() {
    let mut fails = Vec::new();
    for (name, body) in bodies() {
        for size in CANVASES {
            let f = fx(&body, size, FLOOR);
            if let Err(e) = &f.scene {
                fails.push(format!("{name} {size:?}: prepare 실패 {e}"));
                continue;
            }
            for t in [2.0, 3.4, 5.9] {
                fails.extend(check(name, &f, t));
            }
        }
    }
    assert!(
        fails.is_empty(),
        "{}개 문제:\n{}",
        fails.len(),
        fails
            .iter()
            .take(400)
            .cloned()
            .collect::<Vec<_>>()
            .join("\n")
    );
}

/// 최소 크기 0(기본)이나, 전체 화면처럼 글자가 이미 28px 이상인 크기에서는 그림이 예전과 같다.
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
                    "{name} {size:?} t={t}: 픽셀이 다르다"
                );
                assert_eq!(la.len(), lb.len(), "{name} {size:?}");
            }
        }
    }
}

/// 행을 다 28px로 넣을 수 없는 좁은 캔버스면 prepare가 행 수 상한을 알리는 오류를 낸다.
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
    assert!(e.contains("행") && e.contains("최대"), "{e}");
    assert!(fx(&body, (1920, 1080), FLOOR).scene.is_ok());
}

/// 제목·부제가 다 들어가지 않는 낮은 캔버스면 부제를 먼저 뺀다(제목은 남는다).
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
        "제목만 남아야 한다(출처 포함 2개 이하): {heads:?}"
    );
}
