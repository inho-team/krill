use std::path::Path;

use tiny_skia::{Color, Pixmap};
use vengine_core::{
    DrawCtx, Episode, Error, PrepareCtx, Scene, SceneRenderer, TextBox, Theme, Timeline,
    ValidationError,
};
use vengine_panels::{PanelsScene, child_scenes, rects, validate_body};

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

/// 시험용 하위 장면: 본문 `rgb` 색으로 채우고 왼쪽 위(10,10)에 40×30 글자 상자를 하나 기록한다.
/// 준비 때 받은 크기를 기억해 그 크기로 그려졌는지 확인한다.
struct Solid {
    rgb: [u8; 3],
    size: Option<(u32, u32)>,
}

impl SceneRenderer for Solid {
    fn prepare(&mut self, ctx: &PrepareCtx) -> Result<(), Error> {
        self.size = Some(ctx.size);
        Ok(())
    }
    fn draw(&self, pm: &mut Pixmap, ctx: &DrawCtx) {
        self.draw_logged(pm, ctx, &mut Vec::new());
    }
    fn draw_logged(&self, pm: &mut Pixmap, ctx: &DrawCtx, log: &mut Vec<TextBox>) {
        assert_eq!(Some(ctx.size), self.size, "그리는 크기 = 준비한 크기");
        assert_eq!((pm.width(), pm.height()), ctx.size, "패널 크기 픽스맵");
        pm.fill(Color::from_rgba8(
            self.rgb[0],
            self.rgb[1],
            self.rgb[2],
            255,
        ));
        log.push(TextBox {
            frame: 0,
            x: 10.0,
            y: 10.0,
            w: 40.0,
            h: 30.0,
            px: 32.0,
            lines: 1,
            kind: Default::default(),
        });
    }
}

fn build(s: &Scene) -> Result<Box<dyn SceneRenderer>, Error> {
    let rgb = s
        .body
        .get("rgb")
        .and_then(|v| serde_json::from_value::<[u8; 3]>(v.clone()).ok())
        .unwrap_or([255, 0, 0]);
    Ok(Box::new(Solid { rgb, size: None }))
}

struct Fx {
    _dir: tempfile::TempDir,
    scene: PanelsScene,
    tl: Timeline,
    ep: Episode,
    theme: Theme,
    size: (u32, u32),
}

fn fx(aspect: &str, body: &str) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 4.0);
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"panels","lines":["n01"],{body}}}]}}"#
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

fn px(pm: &Pixmap, x: f32, y: f32) -> [u8; 3] {
    let c = pm.pixel(x as u32, y as u32).unwrap();
    [c.red(), c.green(), c.blue()]
}

const TWO: &str = r#""panels":[{"kind":"image","rgb":[255,0,0],"label":"서울"},{"kind":"image","rgb":[0,0,255],"label":"도쿄"}]"#;

#[test]
fn wide_row_splits_side_by_side_and_tall_stacks_around_caption_band() {
    let r = rects((1920, 1080), 2, "row");
    assert_eq!(r.len(), 2);
    assert!(
        r[0].0 < r[1].0 && (r[0].1 - r[1].1).abs() < 0.5,
        "16:9는 나란히 {r:?}"
    );
    assert!(r[0].0 + r[0].2 <= r[1].0, "겹치지 않는다");
    let t = rects((1080, 1920), 2, "row");
    assert!(
        t[0].1 < t[1].1 && (t[0].0 - t[1].0).abs() < 0.5,
        "9:16은 위아래 {t:?}"
    );
    for p in &t {
        assert!(
            p.1 + p.3 <= 1920.0 * 0.55 || p.1 >= 1920.0 * 0.70,
            "자막 띠(세로 55–70%)를 비운다 {p:?}"
        );
    }
    for n in 2..=4 {
        for (size, layout) in [
            ((1920, 1080), "row"),
            ((1920, 1080), "grid"),
            ((1080, 1920), "row"),
            ((1080, 1920), "grid"),
        ] {
            let rs = rects(size, n, layout);
            assert_eq!(rs.len(), n);
            for (i, a) in rs.iter().enumerate() {
                assert!(
                    a.0 >= 0.0
                        && a.1 >= 0.0
                        && a.0 + a.2 <= size.0 as f32 + 0.5
                        && a.1 + a.3 <= size.1 as f32 + 0.5,
                    "{a:?}"
                );
                assert!(a.2 >= 200.0 && a.3 >= 200.0, "{n} {layout} 너무 작다 {a:?}");
                for b in &rs[i + 1..] {
                    let ov =
                        a.0 < b.0 + b.2 && b.0 < a.0 + a.2 && a.1 < b.1 + b.3 && b.1 < a.1 + a.3;
                    assert!(!ov, "{n} {layout} 겹친다 {a:?} {b:?}");
                }
                if size.0 < size.1 {
                    assert!(
                        a.1 + a.3 <= 1920.0 * 0.55 || a.1 >= 1920.0 * 0.70,
                        "{n} {layout} 자막 띠 {a:?}"
                    );
                }
            }
        }
    }
    let g = rects((1920, 1080), 4, "grid");
    assert!(
        g[0].1 < g[2].1 && (g[0].1 - g[1].1).abs() < 0.5,
        "2×2 {g:?}"
    );
}

#[test]
fn panels_render_children_offscreen_and_shift_text_boxes() {
    let f = fx("16:9", TWO);
    let (pm, log) = f.draw(2.0);
    let r = rects((1920, 1080), 2, "row");
    let mid = |k: usize| (r[k].0 + r[k].2 / 2.0, r[k].1 + r[k].3 / 2.0);
    assert_eq!(px(&pm, mid(0).0, mid(0).1), [255, 0, 0]);
    assert_eq!(px(&pm, mid(1).0, mid(1).1), [0, 0, 255]);
    let kids: Vec<&TextBox> = log.iter().filter(|b| b.w == 40.0 && b.h == 30.0).collect();
    assert_eq!(kids.len(), 2, "{log:?}");
    assert!(
        (kids[1].x - (r[1].0 + 10.0)).abs() < 0.5 && (kids[1].y - (r[1].1 + 10.0)).abs() < 0.5,
        "{:?}",
        kids[1]
    );
    let labels: Vec<&TextBox> = log
        .iter()
        .filter(|b| !(b.w == 40.0 && b.h == 30.0))
        .collect();
    assert_eq!(labels.len(), 2);
    assert!(labels.iter().all(|b| b.px >= 28.0));
    assert!(labels[1].x >= r[1].0 && labels[1].x + labels[1].w <= r[1].0 + r[1].2);
}

#[test]
fn panel_appears_at_its_time() {
    let body =
        r#""panels":[{"kind":"image","rgb":[255,0,0]},{"kind":"image","rgb":[0,0,255],"at":2.0}]"#;
    let f = fx("16:9", body);
    let r = rects((1920, 1080), 2, "row");
    let c = (r[1].0 + r[1].2 / 2.0, r[1].1 + r[1].3 / 2.0);
    let (before, log0) = f.draw(1.5);
    assert_ne!(px(&before, c.0, c.1), [0, 0, 255], "등장 전");
    assert_eq!(log0.len(), 1, "등장 전 패널의 글자는 기록하지 않는다");
    let (after, log1) = f.draw(3.0);
    assert_eq!(px(&after, c.0, c.1), [0, 0, 255]);
    assert_eq!(log1.len(), 2);
}

#[test]
fn divider_line_is_drawn_between_panels_unless_off() {
    let r = rects((1920, 1080), 2, "row");
    let gx = r[0].0 + r[0].2 + (r[1].0 - r[0].0 - r[0].2) / 2.0;
    let f = fx("16:9", TWO);
    let (pm, _) = f.draw(2.0);
    let ink = Theme::default().color.ink;
    let p = px(&pm, gx, 400.0);
    assert!(
        p.iter()
            .zip(&ink)
            .all(|(a, b)| (*a as i32 - *b as i32).abs() < 70),
        "구분선 {p:?}"
    );
    let off = fx("16:9", &format!("{TWO},\"divider\":false"));
    let (pm, _) = off.draw(2.0);
    let bg = Theme::default().color.bg;
    assert_eq!(px(&pm, gx, 400.0), [bg[0], bg[1], bg[2]]);
}

#[test]
fn child_scenes_take_parent_lines_and_strip_panel_fields() {
    let sc: Scene = serde_json::from_str(r#"{"kind":"panels","lines":["n01","n02"],"panels":[{"kind":"chart","label":"가","at":"n01.start+1","type":"bar"},{"kind":"map","camera":[]}]}"#).unwrap();
    let kids = child_scenes(&sc).unwrap();
    assert_eq!(kids.len(), 2);
    assert_eq!(kids[0].kind, "chart");
    assert_eq!(kids[0].lines, vec!["n01", "n02"]);
    assert!(
        kids[0].body.get("label").is_none()
            && kids[0].body.get("at").is_none()
            && kids[0].body.get("kind").is_none()
    );
    assert_eq!(
        kids[0].body.get("type").and_then(|v| v.as_str()),
        Some("bar")
    );
}

#[test]
fn validation_checks_count_kind_rights_and_children() {
    let child = |kind: &str, body: &serde_json::Value| -> Vec<ValidationError> {
        if kind == "chart" && body.get("type").is_none() {
            vec![ValidationError::InvalidBody {
                scene: 0,
                kind: kind.into(),
                msg: "type이 없습니다".into(),
            }]
        } else {
            Vec::new()
        }
    };
    let msgs = |v: serde_json::Value| {
        validate_body("panels", &v, &child)
            .into_iter()
            .map(|e| e.to_string())
            .collect::<Vec<_>>()
            .join("\n")
    };
    assert!(
        msgs(serde_json::json!({"panels":[{"kind":"image","file":"a.png","rights":"자체"}]}))
            .contains("2–4")
    );
    assert!(msgs(serde_json::json!({"panels":[{"kind":"footage"},{"kind":"image","file":"a.png","rights":"x"}]})).contains("footage"));
    let m = msgs(
        serde_json::json!({"panels":[{"kind":"image","file":"a.png"},{"kind":"chart","type":"bar"}]}),
    );
    assert!(m.contains("panels[0]") && m.contains("rights"), "{m}");
    let m = msgs(serde_json::json!({"panels":[{"kind":"chart"},{"kind":"chart","type":"bar"}]}));
    assert!(
        m.contains("panels[0](chart)") && m.contains("type이 없습니다"),
        "{m}"
    );
    let m = msgs(
        serde_json::json!({"panels":[{"kind":"chart","type":"bar","transition":{"type":"dissolve"}},{"kind":"chart","type":"bar"}]}),
    );
    assert!(m.contains("transition"), "{m}");
    let m = msgs(
        serde_json::json!({"layout":"diagonal","panels":[{"kind":"chart","type":"bar"},{"kind":"chart","type":"bar"}]}),
    );
    assert!(m.contains("layout"), "{m}");
    assert!(msgs(serde_json::json!({"layout":"grid","panels":[{"kind":"chart","type":"bar","label":"가"},{"kind":"image","file":"a.png","rights":"자체","at":"n01.start"}]})).is_empty());
}

/// 칸 안 chart의 highlight도 chart 단독 장면과 같은 본문 검사(vengine_chart::validate_body)로 걸린다.
#[test]
fn panel_chart_highlight_is_checked_before_render() {
    let child = |kind: &str, body: &serde_json::Value| vengine_chart::validate_body(kind, body);
    let body = serde_json::json!({"panels":[
        {"kind":"chart","type":"donut","unit":"%","source":"예시","highlight":"없음","data":[{"label":"수출","value":72},{"label":"내수","value":28}]},
        {"kind":"chart","type":"donut","unit":"%","source":"예시","highlight":"수입","data":[{"label":"자체","value":9},{"label":"수입","value":91}]}
    ]});
    let m = validate_body("panels", &body, &child)
        .into_iter()
        .map(|e| e.to_string())
        .collect::<Vec<_>>()
        .join("\n");
    assert!(
        m.contains("panels[0](chart)") && m.contains("highlight \"없음\""),
        "{m}"
    );
    assert!(!m.contains("panels[1]"), "{m}");
}

/// 16:9에서 글자 배치 종류(chart 등)는 세로 규칙을 쓰지 않도록 폭 이하 높이의 캔버스를 받고, 이름표 줄 아래에서 시작하며 글자 영역(캔버스 위 78%)이 자막 띠(화면 78%) 위에 든다. 사진·지도는 패널을 가득 채운다.
#[test]
fn layout_kinds_get_wide_canvas_above_caption_band_in_wide() {
    let body = r#""panels":[{"kind":"image","rgb":[255,0,0],"label":"사진"},{"kind":"chart","rgb":[0,255,0],"label":"차트"}]"#;
    let f = fx("16:9", body);
    let (pm, log) = f.draw(2.0);
    let r = rects((1920, 1080), 2, "row");
    let x1 = r[1].0 + r[1].2 / 2.0;
    assert_eq!(px(&pm, r[0].0 + 200.0, 1070.0), [255, 0, 0]);
    assert_eq!(px(&pm, x1, 500.0), [0, 255, 0]);
    assert_ne!(px(&pm, x1, 1075.0), [0, 255, 0]);
    let kid = log
        .iter()
        .filter(|b| b.w == 40.0 && b.h == 30.0)
        .nth(1)
        .unwrap();
    let label = log.iter().find(|b| b.w != 40.0 && b.x > r[1].0).unwrap();
    assert!(
        kid.y > label.y + label.h,
        "캔버스는 이름표 아래에서 시작 {kid:?} {label:?}"
    );
    let green: Vec<u32> = (0..1080)
        .filter(|&y| px(&pm, x1, y as f32) == [0, 255, 0])
        .collect();
    let (top, bottom) = (
        *green.first().unwrap() as f32,
        *green.last().unwrap() as f32 + 1.0,
    );
    assert!(bottom - top <= r[1].2 + 1.0, "캔버스 {top}..{bottom}");
    assert!(
        top + (bottom - top) * 0.78 <= 1080.0 * 0.78 + 1.0,
        "글자 영역이 자막 띠 위 {top}..{bottom}"
    );
}

#[test]
fn video_panel_checks_rights_and_rejects_clip_audio() {
    let mut body = serde_json::json!({"panels":[
        {"kind":"footage", "clip":"a.mp4", "out":2, "rights":"자체"},
        {"kind":"footage", "clip":"b.mp4", "out":3, "rights":"자체", "clip_audio":{"use":true}}
    ]});
    let child = |_: &str, _: &serde_json::Value| Vec::new();
    let errors = validate_body("panels", &body, &child);
    assert_eq!(errors.len(), 1);
    assert!(
        errors[0].to_string().contains("panels[1](footage)")
            && errors[0].to_string().contains("clip_audio.use")
    );
    body["panels"][1]["clip_audio"]["use"] = false.into();
    assert!(validate_body("panels", &body, &child).is_empty());
    body["panels"][0]["rights"] = " ".into();
    let errors = validate_body("panels", &body, &child);
    assert_eq!(errors.len(), 1);
    assert!(
        errors[0].to_string().contains("panels[0](footage)")
            && errors[0].to_string().contains("rights")
    );
}
