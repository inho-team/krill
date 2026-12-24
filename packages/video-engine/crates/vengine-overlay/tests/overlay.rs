use std::path::Path;

use serde_json::{Value, json};
use tiny_skia::{Color, Pixmap};
use vengine_core::{
    BoxKind, DrawCtx, Episode, PrepareCtx, SceneRenderer, TextBox, Theme, Timeline,
};
use vengine_overlay::{Overlaid, OverlayLayer, format_count, validate};

const WIDE: (u32, u32) = (1920, 1080);
const TALL: (u32, u32) = (1080, 1920);
const BG: [u8; 3] = [10, 60, 30];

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

/// 문장 n01(0.6–3.6초), n02 하나씩 있는 시간표와 그림 파일 폴더
struct Fx {
    dir: tempfile::TempDir,
    tl: Timeline,
    theme: Theme,
}

fn fx() -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
    let img = image::RgbaImage::from_fn(200, 100, |x, _| {
        if x < 100 {
            image::Rgba([230, 20, 20, 255])
        } else {
            image::Rgba([0, 0, 0, 0])
        }
    });
    img.save(dir.path().join("cut.png")).unwrap();
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"채널 다","format":{"aspect":"16:9","fps":30},
            "lines":[{"id":"n01","narration":"가"},{"id":"n02","narration":"나"}],
            "scenes":[{"kind":"card","lines":["n01","n02"]}]}"#,
    )
    .unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    Fx {
        dir,
        tl,
        theme: Theme::default(),
    }
}

impl Fx {
    fn layer(&self, items: Value, size: (u32, u32)) -> Result<OverlayLayer, vengine_core::Error> {
        let items = items
            .as_array()
            .unwrap()
            .iter()
            .enumerate()
            .map(|(i, v)| (format!("장면 0 overlays[{i}]"), v.clone()))
            .collect();
        let mut l = OverlayLayer::new(items);
        l.prepare(&PrepareCtx {
            size,
            theme: &self.theme,
            timeline: &self.tl,
            episode_dir: self.dir.path(),
        })?;
        Ok(l)
    }

    fn draw(&self, l: &OverlayLayer, size: (u32, u32), t: f32) -> (Pixmap, Vec<TextBox>) {
        let mut pm = Pixmap::new(size.0, size.1).unwrap();
        pm.fill(Color::from_rgba8(BG[0], BG[1], BG[2], 255));
        let mut log = Vec::new();
        l.draw(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span: (0.0, 10.0),
                size,
                theme: &self.theme,
                timeline: &self.tl,
            },
            &mut log,
        );
        (pm, log)
    }
}

fn px(pm: &Pixmap, x: u32, y: u32) -> [u8; 3] {
    let c = pm.pixel(x, y).unwrap();
    [c.red(), c.green(), c.blue()]
}

/// 영역 안에서 바탕과 다른 픽셀 수
fn changed(pm: &Pixmap, x0: u32, y0: u32, x1: u32, y1: u32) -> usize {
    let mut n = 0;
    for y in y0..y1.min(pm.height()) {
        for x in x0..x1.min(pm.width()) {
            let p = px(pm, x, y);
            if p.iter()
                .zip(BG)
                .map(|(a, b)| (*a as i32 - b as i32).abs())
                .sum::<i32>()
                > 40
            {
                n += 1;
            }
        }
    }
    n
}

fn msgs(v: Value) -> String {
    validate(&v).join("\n")
}

#[test]
fn validate_names_index_type_and_field() {
    let m = msgs(json!([{ "type": "sparkle", "at": 0 }]));
    assert!(m.contains("overlays[0]") && m.contains("sparkle"), "{m}");
    let m = msgs(
        json!([{ "type": "text", "text": "가", "x": 0.1, "y": 0.1, "at": 0 }, { "type": "text", "text": "작다", "x": 0.1, "y": 0.1, "px": 20, "at": 0 }]),
    );
    assert!(
        m.contains("overlays[1](text)") && m.contains("px") && !m.contains("overlays[0]"),
        "{m}"
    );
    let m = msgs(
        json!([{ "type": "image", "file": "a.png", "x": 0, "y": 0, "w": 0.2, "h": 0.2, "at": 0 }]),
    );
    assert!(
        m.contains("overlays[0](image)") && m.contains("rights"),
        "{m}"
    );
    let m = msgs(json!([{ "type": "box", "x": 0, "y": 0, "w": 0, "h": 0.2, "at": 0 }]));
    assert!(m.contains("overlays[0](box)") && m.contains("w"), "{m}");
    let m = msgs(json!([{ "type": "tag", "text": "가", "at": 3, "until": 2 }]));
    assert!(m.contains("overlays[0](tag)") && m.contains("until"), "{m}");
    let m = msgs(json!([{ "type": "tag", "text": "가", "corner": "middle", "at": 0 }]));
    assert!(
        m.contains("overlays[0](tag)") && m.contains("corner"),
        "{m}"
    );
    let m = msgs(json!([{ "type": "text", "x": 0.1, "y": 0.1, "at": 0 }]));
    assert!(m.contains("overlays[0](text)") && m.contains("text"), "{m}");
    let m = msgs(json!({ "type": "text" }));
    assert!(m.contains("overlays") && m.contains("배열"), "{m}");
    assert!(msgs(json!([
        { "type": "text", "text": "가", "x": 0.1, "y": 0.1, "at": "n01.start", "until": "n01.end", "box": true },
        { "type": "lower_third", "name": "홍길동", "role": "연구원", "at": 0 },
        { "type": "slate", "lines": ["2019년 1월 3일", "일본 도쿄"], "at": 0 },
        { "type": "tag", "text": "자료 화면", "corner": "tl", "at": 0 },
        { "type": "callout", "title": "80%", "sub": "설명", "x": 0.6, "y": 0.1, "at": 0 },
        { "type": "circle", "x": 0.1, "y": 0.1, "w": 0.2, "h": 0.2, "at": 0 },
        { "type": "arrow", "from": [0.1, 0.1], "to": [0.3, 0.3], "at": 0 },
        { "type": "image", "file": "a.png", "rights": "자체", "x": 0, "y": 0, "w": 0.2, "h": 0.2, "at": 0 },
        { "type": "count", "to": 100, "x": 0.5, "y": 0.5, "at": 0 },
        { "type": "band", "text": "질문", "position": "bottom", "at": 0 }
    ]))
    .is_empty());
}

#[test]
fn count_format_uses_commas_decimals_and_unit() {
    assert_eq!(format_count(1234567.0, 0, "", "명"), "1,234,567명");
    assert_eq!(format_count(9.2, 1, "", "조 원"), "9.2조 원");
    assert_eq!(format_count(-1234.5, 2, "$", ""), "−$1,234.50");
    assert_eq!(format_count(0.0, 0, "", "%"), "0%");
}

/// text: at부터 dur 동안 나타나고, until부터 0.4초 동안 사라진다. 그려진 동안 장면 글자 상자로 기록한다.
#[test]
fn text_appears_and_exits_with_fade() {
    let f = fx();
    let l = f.layer(json!([{ "type": "text", "text": "큰 글자", "x": 0.1, "y": 0.1, "px": 120, "at": 1.0, "dur": 0.4, "until": 3.0 }]), WIDE).unwrap();
    let region = |pm: &Pixmap| changed(pm, 150, 90, 700, 280);
    let (before, log0) = f.draw(&l, WIDE, 0.9);
    assert_eq!(region(&before), 0);
    assert!(log0.is_empty());
    let (on, log) = f.draw(&l, WIDE, 2.0);
    assert!(region(&on) > 2000);
    assert_eq!(log.len(), 1);
    assert_eq!(log[0].kind, BoxKind::Scene);
    assert!(
        (log[0].px - 120.0).abs() < 0.5
            && (log[0].x - 192.0).abs() < 2.0
            && (log[0].y - 108.0).abs() < 2.0,
        "{:?}",
        log[0]
    );
    let (gone, log) = f.draw(&l, WIDE, 3.5);
    assert_eq!(region(&gone), 0);
    assert!(log.is_empty());
}

/// box: true면 글자 뒤에 테마 배경색 판을 깐다(글자 상자 바깥 여백까지).
#[test]
fn text_box_draws_panel_behind() {
    let f = fx();
    let l = f.layer(json!([{ "type": "text", "text": "판", "x": 0.5, "y": 0.5, "px": 64, "align": "center", "box": true, "at": 0 }]), WIDE).unwrap();
    let (pm, log) = f.draw(&l, WIDE, 1.0);
    let b = &log[0];
    assert!((b.x + b.w / 2.0 - 960.0).abs() < 2.0, "가운데 정렬: {b:?}");
    let bg = Theme::default().color.bg;
    let c = px(&pm, (b.x - 8.0) as u32, (b.y + b.h / 2.0) as u32);
    let d: i32 = c
        .iter()
        .zip(&bg[..3])
        .map(|(a, b)| (*a as i32 - *b as i32).abs())
        .sum();
    assert!(d < 40, "판 색 {c:?} vs {bg:?}");
}

/// 9:16: x·y는 1920×1080 가상 캔버스 좌표이고, 화면 폭에 맞춰 줄여 세로 44% 지점 중심에 놓는다. 글자는 28px 아래로 줄지 않는다.
#[test]
fn tall_frame_maps_virtual_canvas_and_keeps_28px() {
    let f = fx();
    let l = f.layer(json!([{ "type": "text", "text": "가운데", "x": 0.5, "y": 0.5, "px": 40, "align": "center", "at": 0 }]), TALL).unwrap();
    let (_, log) = f.draw(&l, TALL, 1.0);
    let b = &log[0];
    assert!(b.px >= 28.0, "{b:?}");
    assert!((b.x + b.w / 2.0 - 540.0).abs() < 2.0, "{b:?}");
    assert!(
        (b.y - 1920.0 * 0.44).abs() < 4.0,
        "가상 캔버스 세로 가운데 = 화면 44%: {b:?}"
    );
}

/// lower_third: 16:9는 왼쪽 아래 자막 띠 위(아래 끝 ≤ 화면 높이 − 240px), 9:16은 자막(62%) 아래(위 끝 ≥ 69%).
#[test]
fn lower_third_sits_clear_of_caption_band() {
    let f = fx();
    let items =
        json!([{ "type": "lower_third", "name": "아베 신조", "role": "당시 일본 총리", "at": 0 }]);
    let (pm, log) = f.draw(&f.layer(items.clone(), WIDE).unwrap(), WIDE, 1.0);
    assert_eq!(log.len(), 2);
    let bottom = log.iter().map(|b| b.y + b.h).fold(0.0, f32::max);
    let left = log.iter().map(|b| b.x).fold(f32::MAX, f32::min);
    assert!(
        bottom <= 1080.0 - 240.0 && bottom > 600.0 && left < 300.0,
        "{log:?}"
    );
    assert!(changed(&pm, 60, 600, 500, 840) > 2000, "판이 그려진다");
    let (_, log) = f.draw(&f.layer(items, TALL).unwrap(), TALL, 1.0);
    let top = log.iter().map(|b| b.y).fold(f32::MAX, f32::min);
    assert!(top >= 1920.0 * 0.69, "{log:?}");
}

#[test]
fn tag_goes_to_its_corner() {
    let f = fx();
    for (corner, cx, cy) in [
        ("tl", 0.0, 0.0),
        ("tr", 1.0, 0.0),
        ("bl", 0.0, 1.0),
        ("br", 1.0, 1.0),
    ] {
        let (_, log) = f.draw(
            &f.layer(
                json!([{ "type": "tag", "text": "자료 화면", "corner": corner, "at": 0 }]),
                WIDE,
            )
            .unwrap(),
            WIDE,
            1.0,
        );
        let b = &log[0];
        let (mx, my) = ((b.x + b.w / 2.0) / 1920.0, (b.y + b.h / 2.0) / 1080.0);
        assert!(
            (mx - cx).abs() < 0.2 && (my - cy).abs() < 0.3,
            "{corner}: {b:?}"
        );
        assert!(b.px >= 28.0);
        if corner.starts_with('b') {
            assert!(b.y + b.h <= 1080.0 - 240.0, "아래 태그는 자막 띠 위: {b:?}");
        }
    }
}

#[test]
fn slate_and_callout_log_each_text() {
    let f = fx();
    let l = f
        .layer(
            json!([
                { "type": "slate", "lines": ["2019년 1월 3일", "일본 도쿄"], "x": 0.5, "y": 0.4, "align": "center", "at": 0 },
                { "type": "callout", "title": "80% 넘게", "sub": "이란 석유를 산 나라", "x": 0.62, "y": 0.1, "w": 0.3, "at": 0 }
            ]),
            WIDE,
        )
        .unwrap();
    let (pm, log) = f.draw(&l, WIDE, 1.0);
    assert_eq!(log.len(), 4, "{log:?}");
    assert!(log[0].px > log[1].px, "슬레이트 첫 줄이 더 크다");
    assert!(log[1].y > log[0].y + log[0].h - 1.0);
    assert!(changed(&pm, 1200, 120, 1760, 200) > 2000);
    assert!(
        log[2].x >= 0.62 * 1920.0 && log[2].x + log[2].w <= 0.92 * 1920.0 + 1.0,
        "{:?}",
        log[2]
    );
}

/// box·circle·arrow는 dur 동안 그어진다. until 뒤에는 사라진다.
#[test]
fn strokes_draw_and_exit() {
    let f = fx();
    let l = f
        .layer(
            json!([
                { "type": "box", "x": 0.1, "y": 0.1, "w": 0.3, "h": 0.3, "at": 1.0, "dur": 0.5, "until": 3.0 },
                { "type": "arrow", "from": [0.6, 0.5], "to": [0.9, 0.5], "at": 1.0, "dur": 0.5 }
            ]),
            WIDE,
        )
        .unwrap();
    let (pm, log) = f.draw(&l, WIDE, 2.0);
    assert!(log.is_empty());
    assert!(changed(&pm, 180, 100, 780, 120) > 1000, "상자 윗변");
    assert!(changed(&pm, 1160, 530, 1720, 550) > 1000, "화살표 몸통");
    let (pm, _) = f.draw(&l, WIDE, 3.5);
    assert_eq!(changed(&pm, 180, 100, 780, 120), 0);
}

/// image: PNG 알파를 지키고(투명한 곳은 바탕이 보인다) 상자 안에 비율을 지켜 맞춘다.
#[test]
fn image_overlay_keeps_alpha() {
    let f = fx();
    let l = f.layer(json!([{ "type": "image", "file": "cut.png", "rights": "자체", "x": 0.25, "y": 0.25, "w": 0.5, "h": 0.5, "at": 0 }]), WIDE).unwrap();
    let (pm, _) = f.draw(&l, WIDE, 1.0);
    let red = px(&pm, 700, 540);
    assert!(red[0] > 200 && red[1] < 60, "{red:?}");
    assert_eq!(px(&pm, 1200, 540), BG, "투명한 곳은 바탕");
    let e = f.layer(json!([{ "type": "image", "file": "없음.png", "rights": "자체", "x": 0, "y": 0, "w": 0.2, "h": 0.2, "at": 0 }]), WIDE).err().unwrap().to_string();
    assert!(e.contains("overlays[0]") && e.contains("없음.png"), "{e}");
}

/// count: at부터 dur 동안 from→to로 세고 멈춘다(글자 폭이 늘어난다).
#[test]
fn count_counts_up_then_settles() {
    let f = fx();
    let l = f.layer(json!([{ "type": "count", "from": 0, "to": 1234567, "unit": "명", "x": 0.3, "y": 0.4, "px": 120, "at": 1.0, "dur": 1.0 }]), WIDE).unwrap();
    let w = |t: f32| f.draw(&l, WIDE, t).1.first().map(|b| b.w).unwrap_or(0.0);
    assert_eq!(w(1.0), 0.0, "at에서는 아직 투명");
    let (start, end, later) = (w(1.02), w(2.2), w(4.0));
    assert!(start > 0.0 && end > start * 1.2, "{start} {end}");
    assert_eq!(end, later, "끝나면 멈춘다");
}

/// band: 화면 폭 전체 띠. 9:16 top이면 맨 위, 글자는 가운데.
#[test]
fn band_spans_full_width() {
    let f = fx();
    let l = f.layer(json!([{ "type": "band", "text": "한국 증시 고질병, 대수술 들어가나?", "position": "top", "at": 0 }]), TALL).unwrap();
    let (pm, log) = f.draw(&l, TALL, 1.0);
    let b = &log[0];
    assert!(
        (b.x + b.w / 2.0 - 540.0).abs() < 2.0 && b.y < 400.0,
        "{b:?}"
    );
    let bg = Theme::default().color.bg;
    for x in [3, 540, 1076] {
        let c = px(&pm, x, (b.y - 10.0) as u32);
        let d: i32 = c
            .iter()
            .zip(&bg[..3])
            .map(|(a, b)| (*a as i32 - *b as i32).abs())
            .sum();
        assert!(d < 40, "x {x}: {c:?}");
    }
    let l = f
        .layer(
            json!([{ "type": "band", "text": "아래 띠", "position": "bottom", "at": 0 }]),
            WIDE,
        )
        .unwrap();
    let (_, log) = f.draw(&l, WIDE, 1.0);
    assert!(
        log[0].y + log[0].h <= 1080.0 - 240.0,
        "16:9 아래 띠는 자막 위: {:?}",
        log[0]
    );
}

/// 시각이 풀린 뒤 until ≤ at이면 prepare 오류(위치 표시)
#[test]
fn resolved_until_before_at_is_error() {
    let f = fx();
    let e = f
        .layer(
            json!([{ "type": "tag", "text": "가", "at": "n01.end", "until": "n01.start" }]),
            WIDE,
        )
        .err()
        .unwrap()
        .to_string();
    assert!(
        e.contains("장면 0 overlays[0]") && e.contains("until"),
        "{e}"
    );
}

struct Solid;
impl SceneRenderer for Solid {
    fn prepare(&mut self, _: &PrepareCtx) -> Result<(), vengine_core::Error> {
        Ok(())
    }
    fn draw(&self, pm: &mut Pixmap, _: &DrawCtx) {
        pm.fill(Color::from_rgba8(200, 200, 200, 255));
    }
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        self.draw(pm, ctx);
        log.push(TextBox {
            frame: 0,
            x: 1.0,
            y: 1.0,
            w: 1.0,
            h: 1.0,
            px: 30.0,
            lines: 1,
            kind: BoxKind::Scene,
        });
    }
}

/// Overlaid: 장면을 그린 뒤 오버레이를 얹고, 글자 상자는 장면 것 다음에 붙는다. credit은 출처 자리(16:9 오른쪽 위).
#[test]
fn overlaid_draws_scene_then_overlays_and_credit() {
    let f = fx();
    let layer = OverlayLayer::new(vec![(
        "장면 0 overlays[0]".into(),
        json!({ "type": "tag", "text": "재구성", "corner": "bl", "at": 0 }),
    )])
    .with_credit(Some("자료: 자체 제작".into()));
    let mut sc = Overlaid::new(Box::new(Solid), layer);
    sc.prepare(&PrepareCtx {
        size: WIDE,
        theme: &f.theme,
        timeline: &f.tl,
        episode_dir: f.dir.path(),
    })
    .unwrap();
    let mut pm = Pixmap::new(WIDE.0, WIDE.1).unwrap();
    let mut log = Vec::new();
    sc.draw_logged(
        &mut pm,
        &DrawCtx {
            t: 1.0,
            frame: 0,
            span: (0.0, 10.0),
            size: WIDE,
            theme: &f.theme,
            timeline: &f.tl,
        },
        &mut log,
    );
    assert_eq!(log.len(), 3, "{log:?}");
    assert_eq!(log[0].x, 1.0, "장면 상자가 먼저");
    let credit = log
        .iter()
        .find(|b| b.y < 100.0 && b.x > 1000.0)
        .expect("credit 상자");
    let inset = 1920.0 - 96.0 - (credit.x + credit.w);
    assert!(
        (-2.0..24.0).contains(&inset) && (credit.px - 32.0).abs() < 0.5,
        "{credit:?}"
    );
    let behind = px(
        &pm,
        (credit.x - 6.0) as u32,
        (credit.y + credit.h / 2.0) as u32,
    );
    assert!(behind[0] < 120, "출처 뒤 띠가 어둡지 않다: {behind:?}");
    assert_eq!(px(&pm, 960, 540), [200, 200, 200]);
}

/// aspect: "9:16"(또는 "16:9")를 주면 그 화면에서만 그린다(본편에 쇼츠용 띠를 미리 넣어 둘 때).
#[test]
fn aspect_limits_item_to_one_frame_shape() {
    let f = fx();
    let items = json!([{ "type": "band", "text": "쇼츠 띠", "aspect": "9:16", "at": 0 }]);
    assert!(
        f.draw(&f.layer(items.clone(), WIDE).unwrap(), WIDE, 1.0)
            .1
            .is_empty()
    );
    assert_eq!(f.draw(&f.layer(items, TALL).unwrap(), TALL, 1.0).1.len(), 1);
    let m = msgs(json!([{ "type": "band", "text": "가", "aspect": "4:3", "at": 0 }]));
    assert!(
        m.contains("overlays[0](band)") && m.contains("aspect"),
        "{m}"
    );
}

/// fx "type": 한 글자씩 찍힌다(초당 cps 글자). 다 찍히면 전체 글자 상자와 같은 폭이다.
#[test]
fn text_fx_type_reveals_progressively() {
    let f = fx();
    let item = json!([{ "type": "text", "text": "나라가 망했다", "x": 0.1, "y": 0.1, "px": 96, "at": 1.0, "fx": "type", "cps": 10 }]);
    let l = f.layer(item, WIDE).unwrap();
    let (_, log0) = f.draw(&l, WIDE, 1.05);
    assert!(
        log0.is_empty() || log0[0].w < 1.0,
        "시작 직후에는 아직 글자가 없다: {log0:?}"
    );
    let (_, part) = f.draw(&l, WIDE, 1.35);
    let (_, full) = f.draw(&l, WIDE, 3.0);
    assert_eq!(full.len(), 1);
    assert!(
        part[0].w > 0.0 && part[0].w < full[0].w * 0.7,
        "{:?} {:?}",
        part[0],
        full[0]
    );
    assert!((part[0].x - full[0].x).abs() < 2.0, "왼쪽 끝은 제자리");
    let plain = f.layer(json!([{ "type": "text", "text": "나라가 망했다", "x": 0.1, "y": 0.1, "px": 96, "at": 1.0 }]), WIDE).unwrap();
    let (_, p) = f.draw(&plain, WIDE, 3.0);
    assert!(
        (p[0].w - full[0].w).abs() < 2.0 && (p[0].x - full[0].x).abs() < 2.0,
        "{:?} {:?}",
        p[0],
        full[0]
    );
}

/// fx "glitch": 등장 직후에는 색 번짐(빨강·청록)이 보이고 0.5초 뒤에는 원래 글자만 남는다.
#[test]
fn slate_fx_glitch_settles() {
    let f = fx();
    let l = f.layer(json!([{ "type": "slate", "lines": ["IMF", "1997년 12월 3일"], "at": 1.0, "fx": "glitch" }]), WIDE).unwrap();
    let colorful = |pm: &Pixmap| {
        let mut n = 0;
        for p in pm.data().chunks_exact(4) {
            let (r, g, b) = (p[0] as i32, p[1] as i32, p[2] as i32);
            if (r - b).abs() > 120 || (g - r).abs() > 120 {
                n += 1;
            }
        }
        n
    };
    let (early, log) = f.draw(&l, WIDE, 1.1);
    assert_eq!(log.len(), 2);
    let (late, log) = f.draw(&l, WIDE, 2.0);
    assert_eq!(log.len(), 2);
    assert!(
        colorful(&early) > colorful(&late) + 200,
        "{} vs {}",
        colorful(&early),
        colorful(&late)
    );
    assert!(validate(&json!([{ "type": "text", "text": "가", "x": 0.1, "y": 0.1, "at": 0, "fx": "blink" }])).join("").contains("fx") || !validate(&json!([{ "type": "text", "text": "가", "x": 0.1, "y": 0.1, "at": 0, "fx": "blink" }])).is_empty());
    assert!(validate(&json!([{ "type": "text", "text": "가", "x": 0.1, "y": 0.1, "at": 0, "fx": "type", "cps": 0 }])).join("").contains("cps"));
}

/// 콜아웃 판은 바탕색과 같은 색 위(card 장면)에서도 테두리로 바탕과 구별되어야 한다.
#[test]
fn callout_panel_stands_out_on_theme_background() {
    let f = fx();
    let l = f
        .layer(
            json!([{ "type": "callout", "title": "80%", "x": 0.6, "y": 0.1, "w": 0.3, "at": 0 }]),
            WIDE,
        )
        .unwrap();
    let bg = f.theme.color.bg;
    let mut pm = Pixmap::new(WIDE.0, WIDE.1).unwrap();
    pm.fill(Color::from_rgba8(bg[0], bg[1], bg[2], 255));
    let mut log = Vec::new();
    l.draw(
        &mut pm,
        &DrawCtx {
            t: 5.0,
            frame: 0,
            span: (0.0, 10.0),
            size: WIDE,
            theme: &f.theme,
            timeline: &f.tl,
        },
        &mut log,
    );
    let p = (106..=110)
        .map(|y| px(&pm, 1500, y))
        .max_by_key(|p| p.iter().map(|v| *v as i32).sum::<i32>())
        .unwrap();
    let diff: i32 = p
        .iter()
        .zip(bg)
        .map(|(a, b)| (*a as i32 - b as i32).abs())
        .sum();
    assert!(
        diff >= 12,
        "콜아웃 테두리 {p:?}가 바탕 {bg:?}과 구별되지 않는다"
    );
    assert_eq!(px(&pm, 1900, 125), [bg[0], bg[1], bg[2]]);
}

/// 콜아웃 제목은 기본 흰색이고 `em` 구절만 강조색이다. title에 없는 em은 검증 오류다.
#[test]
fn callout_em_marks_phrase_in_accent() {
    assert!(validate(&json!([{ "type": "callout", "title": "원칙은 비현실적", "em": "비현실적", "x": 0.6, "y": 0.1, "at": 0 }])).is_empty());
    assert!(validate(&json!([{ "type": "callout", "title": "원칙은 비현실적", "em": ["원칙", "비현실적"], "x": 0.6, "y": 0.1, "at": 0 }])).is_empty());
    assert!(validate(&json!([{ "type": "callout", "title": "원칙은 비현실적", "em": "현실론", "x": 0.6, "y": 0.1, "at": 0 }])).join("").contains("em"));
    let f = fx();
    let draw = |em: serde_json::Value| {
        let l = f.layer(json!([{ "type": "callout", "title": "가가가 나나나", "em": em, "x": 0.1, "y": 0.1, "w": 0.5, "at": 0 }]), WIDE).unwrap();
        let mut pm = Pixmap::new(WIDE.0, WIDE.1).unwrap();
        pm.fill(Color::from_rgba8(0, 0, 0, 255));
        l.draw(
            &mut pm,
            &DrawCtx {
                t: 5.0,
                frame: 0,
                span: (0.0, 10.0),
                size: WIDE,
                theme: &f.theme,
                timeline: &f.tl,
            },
            &mut Vec::new(),
        );
        pm
    };
    let yellow = |pm: &Pixmap| {
        pm.pixels()
            .iter()
            .filter(|p| p.red() > 150 && p.green() > 120 && (p.blue() as i32) < p.red() as i32 - 80)
            .count()
    };
    let plain = draw(json!([]));
    let em = draw(json!("나나나"));
    assert!(
        yellow(&em) > yellow(&plain) + 200,
        "em 구절이 강조색으로 칠해지지 않았다: {} vs {}",
        yellow(&em),
        yellow(&plain)
    );
}

#[test]
fn correction_strokes_use_two_passes_for_cross() {
    let f = fx();
    let l = f
        .layer(
            json!([
                {"type":"cross","x":0.1,"y":0.1,"w":0.3,"h":0.3,"at":1,"dur":1},
                {"type":"strike","x":0.6,"y":0.4,"w":0.3,"h":0.2,"at":1,"dur":1}
            ]),
            WIDE,
        )
        .unwrap();
    let (mid, _) = f.draw(&l, WIDE, 1.5);
    let (end, _) = f.draw(&l, WIDE, 2.1);
    assert_eq!(changed(&mid, 730, 95, 780, 123), 0);
    assert!(changed(&end, 730, 95, 780, 123) > 0);
    assert!(changed(&end, 1160, 530, 1720, 550) > 1000);
}

fn count_item(extra: Value) -> Value {
    let mut v = json!({ "type": "count", "x": 0.3, "y": 0.4, "px": 120, "at": 1.0, "dur": 1.0 });
    for (k, val) in extra.as_object().unwrap() {
        v[k] = val.clone();
    }
    v
}

/// roll: 끝 시각 프레임이 ease 끝 프레임과 픽셀까지 같다(자릿수 변화·음수·소수·단위 포함).
#[test]
fn roll_ends_exactly_on_to() {
    let f = fx();
    for extra in [
        json!({"from": 99, "to": 100}),
        json!({"from": -3.5, "to": 12.25, "decimals": 2}),
        json!({"from": 0, "to": 1234567, "unit": "원"}),
    ] {
        let mut roll = extra.clone();
        roll["style"] = json!("roll");
        let lr = f.layer(json!([count_item(roll)]), WIDE).unwrap();
        let le = f.layer(json!([count_item(extra.clone())]), WIDE).unwrap();
        for t in [2.0, 2.5, 4.0] {
            let (a, b) = (f.draw(&lr, WIDE, t).0, f.draw(&le, WIDE, t).0);
            assert!(a.data() == b.data(), "{extra} t={t}");
        }
    }
}

#[test]
fn roll_mid_differs_from_ease() {
    let f = fx();
    let lr = f
        .layer(
            json!([count_item(
                json!({"from": 0, "to": 1234567, "style": "roll"})
            )]),
            WIDE,
        )
        .unwrap();
    let le = f
        .layer(json!([count_item(json!({"from": 0, "to": 1234567}))]), WIDE)
        .unwrap();
    let (a, b) = (f.draw(&lr, WIDE, 1.4).0, f.draw(&le, WIDE, 1.4).0);
    assert!(a.data() != b.data());
    assert!(
        a.pixels().iter().any(|p| p.alpha() > 0 && (p.red() > 100)),
        "그려진 글자가 있다"
    );
}

/// unit·prefix에 든 숫자는 자릿수로 세지 않는다: 값 칸의 그림이 숫자 없는 unit과 같다.
#[test]
fn roll_ignores_digits_in_unit() {
    let f = fx();
    let item = |unit: &str| {
        json!([count_item(
            json!({"from": 0, "to": 480, "style": "roll", "align": "left", "unit": unit})
        )])
    };
    let (a, b) = (
        f.layer(item("2차"), WIDE).unwrap(),
        f.layer(item("차"), WIDE).unwrap(),
    );
    let (a, b) = (f.draw(&a, WIDE, 1.2).0, f.draw(&b, WIDE, 1.2).0);
    let x0 = (WIDE.0 as f32 * 0.3) as u32;
    let mut drawn = false;
    for y in 0..WIDE.1 {
        for x in x0..x0 + 100 {
            assert_eq!(px(&a, x, y), px(&b, x, y), "({x}, {y})");
            drawn |= px(&a, x, y) != [0, 0, 0];
        }
    }
    assert!(drawn, "값 칸이 그려지지 않았다");
}

#[test]
fn ease_is_default() {
    let f = fx();
    let la = f
        .layer(json!([count_item(json!({"from": 0, "to": 5000}))]), WIDE)
        .unwrap();
    let lb = f
        .layer(
            json!([count_item(json!({"from": 0, "to": 5000, "style": "ease"}))]),
            WIDE,
        )
        .unwrap();
    assert!(f.draw(&la, WIDE, 1.5).0.data() == f.draw(&lb, WIDE, 1.5).0.data());
}

#[test]
fn unknown_style_rejected() {
    let m = validate(&json!([count_item(json!({"to": 5, "style": "flip"}))])).join("\n");
    assert!(m.contains("style"), "{m}");
}

fn red_square(f: &Fx) {
    image::RgbaImage::from_pixel(100, 100, image::Rgba([230, 20, 20, 255]))
        .save(f.dir.path().join("red.png"))
        .unwrap();
}

fn pic_item(keys: Value) -> Value {
    json!({ "type": "image", "file": "red.png", "rights": "자체", "x": 0.1, "y": 0.3, "w": 0.1, "h": 0.178, "at": 0.0, "dur": 0.1, "keys": keys })
}

/// 빨강 픽셀 수와 무게중심(화면 비율)
fn red(pm: &Pixmap) -> (usize, f32, f32) {
    let (mut n, mut sx, mut sy) = (0usize, 0.0f64, 0.0f64);
    for y in 0..pm.height() {
        for x in 0..pm.width() {
            let [r, g, b] = px(pm, x, y);
            if r > 150 && g < 90 && b < 90 {
                n += 1;
                sx += x as f64;
                sy += y as f64;
            }
        }
    }
    if n == 0 {
        return (0, 0.0, 0.0);
    }
    (
        n,
        (sx / n as f64) as f32 / pm.width() as f32,
        (sy / n as f64) as f32 / pm.height() as f32,
    )
}

fn card_scene() -> vengine_core::Scene {
    serde_json::from_value(json!({"kind":"card","lines":["n01","n02"]})).unwrap()
}

#[test]
fn image_without_keys_unchanged() {
    let f = fx();
    red_square(&f);
    let mut item = pic_item(json!([]));
    item.as_object_mut().unwrap().remove("keys");
    let a = f.layer(json!([item.clone()]), WIDE).unwrap();
    item["keys"] = json!([]);
    let b = f.layer(json!([item]), WIDE).unwrap();
    let (pa, pb) = (f.draw(&a, WIDE, 2.0).0, f.draw(&b, WIDE, 2.0).0);
    assert!(pa.data() == pb.data());
    let (n, cx, cy) = red(&pa);
    assert!((n as i32 - 192 * 192).abs() < 400, "{n}");
    assert!(
        (cx - 0.15).abs() < 0.005 && (cy - 0.389).abs() < 0.01,
        "{cx} {cy}"
    );
}

#[test]
fn keys_move_image() {
    let f = fx();
    red_square(&f);
    let l = f
        .layer(
            json!([pic_item(json!([{"at": 1.0, "x": 0.7, "dur": 1.0}]))]),
            WIDE,
        )
        .unwrap();
    let (early, late) = (red(&f.draw(&l, WIDE, 0.5).0), red(&f.draw(&l, WIDE, 2.0).0));
    assert!(early.1 < 0.25, "{early:?}");
    assert!(late.1 > 0.7, "{late:?}");
    assert!((late.2 - early.2).abs() < 0.01, "세로는 그대로");
    let mid = red(&f.draw(&l, WIDE, 1.5).0);
    assert!(mid.1 > early.1 && mid.1 < late.1, "{mid:?}");
}

#[test]
fn keys_rotate_and_fade() {
    let f = fx();
    red_square(&f);
    let l = f
        .layer(
            json!([pic_item(
                json!([{"at": 1.0, "rotate": 90, "opacity": 0, "dur": 1.0}])
            )]),
            WIDE,
        )
        .unwrap();
    assert!(red(&f.draw(&l, WIDE, 0.5).0).0 > 30000);
    assert_eq!(red(&f.draw(&l, WIDE, 2.0).0).0, 0);
    let r = f
        .layer(
            json!([pic_item(
                json!([{"at": 1.0, "rotate": 45, "dur": 1.0, "ease": "linear"}])
            )]),
            WIDE,
        )
        .unwrap();
    let (a, b) = (red(&f.draw(&r, WIDE, 0.5).0), red(&f.draw(&r, WIDE, 2.0).0));
    assert!(
        (a.1 - b.1).abs() < 0.005 && (a.2 - b.2).abs() < 0.005,
        "회전 중심은 그림 가운데"
    );
}

#[test]
fn keys_out_of_order_rejected() {
    let f = fx();
    red_square(&f);
    let e = f
        .layer(
            json!([pic_item(
                json!([{"at": 2.0, "x": 0.5}, {"at": 1.0, "x": 0.6}])
            )]),
            WIDE,
        )
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("keys[1]"), "{e}");
    let e = f
        .layer(
            json!([pic_item(
                json!([{"at": "n02.start", "x": 0.5}, {"at": "n01.start", "x": 0.6}])
            )]),
            WIDE,
        )
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("keys[1]"), "{e}");
    let ok = pic_item(
        json!([{"at": 5.0, "x": 0.5, "aspect": "16:9"}, {"at": 2.0, "x": 0.6, "aspect": "9:16"}]),
    );
    assert!(validate(&json!([ok])).is_empty());
}

#[test]
fn keys_after_scene_end_rejected() {
    let f = fx();
    red_square(&f);
    let scene = card_scene();
    let end = f.tl.scene_span(&scene).1;
    let items = |at: f32| {
        let items = vec![(
            "장면 1 overlays[0]".to_string(),
            pic_item(json!([{"at": at, "x": 0.5}])),
        )];
        let mut l = OverlayLayer::new(items).with_scene(&scene);
        l.prepare(&PrepareCtx {
            size: WIDE,
            theme: &f.theme,
            timeline: &f.tl,
            episode_dir: f.dir.path(),
        })
        .map(|_| l)
    };
    let e = items(end + 5.0).err().unwrap().to_string();
    assert!(e.contains("keys[0]") && e.contains("장면 끝"), "{e}");
    assert!(items(end - 0.5).is_ok());
    let l = vec![(
        "장면 1 overlays[0]".to_string(),
        pic_item(json!([{"at": "n02.end+3", "x": 0.5}])),
    )];
    let mut l = OverlayLayer::new(l).with_scene(&scene);
    let e = l
        .prepare(&PrepareCtx {
            size: WIDE,
            theme: &f.theme,
            timeline: &f.tl,
            episode_dir: f.dir.path(),
        })
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("keys[0]"), "{e}");
}

#[test]
fn keys_outside_frame_rejected() {
    let f = fx();
    red_square(&f);
    for k in [
        json!({"at": 1, "x": 1.2}),
        json!({"at": 1, "x": -0.2}),
        json!({"at": 1, "y": 1.1}),
        json!({"at": 1, "y": -0.3}),
    ] {
        let e = f
            .layer(json!([pic_item(json!([k.clone()]))]), WIDE)
            .err()
            .unwrap()
            .to_string();
        assert!(e.contains("keys[0]"), "{k}: {e}");
    }
    assert!(
        f.layer(json!([pic_item(json!([{"at": 1, "x": 0.95}]))]), WIDE)
            .is_ok()
    );
    for bad in [
        json!({"at": 1, "opacity": 2}),
        json!({"at": 1, "rotate": 800}),
        json!({"at": 1, "dur": 0}),
        json!({"at": 1, "w": 0}),
    ] {
        let m = validate(&json!([pic_item(json!([bad.clone()]))])).join("\n");
        assert!(m.contains("keys[0]"), "{bad}: {m}");
    }
    let m = validate(&json!([pic_item(json!([{"at": 1, "ease": "wobble"}]))])).join("\n");
    assert!(m.contains("keys[0].ease"), "{m}");
}

#[test]
fn bounce_ends_on_target() {
    let f = fx();
    red_square(&f);
    let mk = |ease: &str| {
        f.layer(
            json!([pic_item(
                json!([{"at": 1.0, "y": 0.5, "dur": 1.0, "ease": ease}])
            )]),
            WIDE,
        )
        .unwrap()
    };
    let (b, l) = (mk("bounce"), mk("linear"));
    for t in [2.0, 3.5] {
        assert!(
            f.draw(&b, WIDE, t).0.data() == f.draw(&l, WIDE, t).0.data(),
            "t={t}"
        );
    }
    let end = red(&f.draw(&b, WIDE, 2.0).0);
    assert!((end.2 - (0.5 + 0.089)).abs() < 0.01, "{end:?}");
    assert!(f.draw(&b, WIDE, 1.7).0.data() != f.draw(&l, WIDE, 1.7).0.data());
}

#[test]
fn aspect_keys_filtered() {
    let f = fx();
    red_square(&f);
    let l = |size| {
        f.layer(json!([pic_item(json!([{"at": 1.0, "x": 0.7, "dur": 0.5, "aspect": "16:9"}, {"at": 1.0, "x": 0.1, "y": 0.5, "dur": 0.5, "aspect": "9:16"}]))]), size).unwrap()
    };
    let (wide, tall) = (l(WIDE), l(TALL));
    let (w0, w1) = (
        red(&f.draw(&wide, WIDE, 0.5).0),
        red(&f.draw(&wide, WIDE, 3.0).0),
    );
    assert!(
        w1.1 > w0.1 + 0.4 && (w1.2 - w0.2).abs() < 0.01,
        "가로는 16:9 키만: {w0:?} {w1:?}"
    );
    let (t0, t1) = (
        red(&f.draw(&tall, TALL, 0.5).0),
        red(&f.draw(&tall, TALL, 3.0).0),
    );
    assert!(
        (t1.1 - t0.1).abs() < 0.01 && t1.2 > t0.2 + 0.05,
        "세로는 9:16 키만: {t0:?} {t1:?}"
    );
    let only = f
        .layer(
            json!([pic_item(json!([{"at": 1.0, "x": 0.7, "aspect": "16:9"}]))]),
            TALL,
        )
        .unwrap();
    let (a, b) = (
        red(&f.draw(&only, TALL, 0.5).0),
        red(&f.draw(&only, TALL, 3.0).0),
    );
    assert_eq!(a, b);
}

/// w만 줄이면 그림이 납작해진다(문이 열리는 모양). 왼쪽 끝(x)은 그대로.
#[test]
fn keys_squeeze_width_keeps_left_edge() {
    let f = fx();
    red_square(&f);
    let l = f
        .layer(
            json!([pic_item(json!([{"at": 1.0, "w": 0.05, "dur": 1.0}]))]),
            WIDE,
        )
        .unwrap();
    let (a, b) = (red(&f.draw(&l, WIDE, 0.5).0), red(&f.draw(&l, WIDE, 2.5).0));
    assert!((b.0 as f32 / a.0 as f32 - 0.5).abs() < 0.03, "{a:?} {b:?}");
    assert!(
        (b.1 - (a.1 - 0.025)).abs() < 0.004,
        "왼쪽 끝 고정: {a:?} {b:?}"
    );
}

fn receipt() -> Value {
    json!({ "type": "receipt", "title": "한 달 이용료", "x": 0.1, "y": 0.1, "at": 1.0, "dur": 0.0, "rows": [
        { "label": "지도 표시", "value": "0원", "at": 2.0 },
        { "label": "합계", "value": "8만 원", "at": 4.0, "strong": true }
    ] })
}

/// 영수증: 항목은 제 시각에 찍히고 종이도 그만큼 길어진다. 거꾸로 찾아가도 같은 그림이다.
#[test]
fn receipt_prints_rows_at_their_cues() {
    let f = fx();
    let l = f.layer(json!([receipt()]), WIDE).unwrap();
    assert_eq!(f.draw(&l, WIDE, 0.9).1.len(), 0);
    let paper = |pm: &Pixmap| (0..1080).filter(|y| px(pm, 200, *y) != BG).count();
    let (a, log) = f.draw(&l, WIDE, 1.5);
    assert_eq!(log.len(), 1, "제목만");
    let (b, log) = f.draw(&l, WIDE, 3.0);
    assert_eq!(log.len(), 3, "첫 항목 이름·값");
    let (c, log) = f.draw(&l, WIDE, 5.6);
    assert_eq!(log.len(), 5);
    assert!(
        paper(&a) + 60 < paper(&b) && paper(&b) + 60 < paper(&c),
        "{} {} {}",
        paper(&a),
        paper(&b),
        paper(&c)
    );
    let bottom = 108.0 + paper(&c) as f32;
    assert!(
        log.iter()
            .all(|t| t.x >= 192.0 && t.x + t.w <= 192.0 + 0.34 * 1920.0 && t.y + t.h <= bottom),
        "{log:?}"
    );
    assert_eq!(f.draw(&l, WIDE, 3.0).0.data(), b.data());
}

#[test]
fn receipt_rejects_bad_rows() {
    let f = fx();
    let mut v = receipt();
    v["rows"] = json!([]);
    assert!(msgs(json!([v])).contains("rows는 1–8개"));
    let mut v = receipt();
    v["rows"][0]["value"] = json!(" ");
    assert!(msgs(json!([v])).contains("rows[0]"));
    let mut v = receipt();
    v["rows"][1]["at"] = json!(1.5);
    let e = f.layer(json!([v]), WIDE).err().unwrap().to_string();
    assert!(e.contains("rows[1].at"), "{e}");
    let mut v = receipt();
    v["rows"][0]["label"] = json!("종이 폭을 한참 넘길 만큼 아주 길게 적은 항목 이름입니다");
    let e = f.layer(json!([v]), WIDE).err().unwrap().to_string();
    assert!(e.contains("rows[0]") && e.contains("폭"), "{e}");
}

/// 검색창: 한 글자씩 늘고, next부터 지운 뒤 새 검색어를 친다.
#[test]
fn search_types_then_replaces_query() {
    let f = fx();
    let item = json!({ "type": "search", "text": "강남 맛집", "x": 0.2, "y": 0.2, "cps": 10, "at": 1.0, "dur": 0.0,
        "next": { "text": "강남 점심 특선", "at": 3.0 } });
    let l = f.layer(json!([item]), WIDE).unwrap();
    let width = |t: f32| f.draw(&l, WIDE, t).1.first().map_or(0.0, |b| b.w);
    assert_eq!(f.draw(&l, WIDE, 0.5).1.len(), 0);
    assert_eq!(width(1.05), 0.0, "아직 친 글자가 없다");
    let full = width(2.5);
    assert!(width(1.25) > 0.0 && width(1.25) < full);
    assert!(width(3.12) < full && width(3.12) > 0.0, "지우는 중");
    assert_eq!(width(3.27), 0.0, "다 지웠다");
    assert!(width(5.0) > full, "더 긴 새 검색어");
    let mut early = item.clone();
    early["next"]["at"] = json!(1.2);
    let e = f.layer(json!([early]), WIDE).err().unwrap().to_string();
    assert!(e.contains("next.at"), "{e}");
    let mut narrow = item.clone();
    narrow["w"] = json!(0.1);
    assert!(
        f.layer(json!([narrow]), WIDE)
            .err()
            .unwrap()
            .to_string()
            .contains("폭")
    );
    let mut fast = item;
    fast["cps"] = json!(0);
    assert!(msgs(json!([fast])).contains("cps"));
}
