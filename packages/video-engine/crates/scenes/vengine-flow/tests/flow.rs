use std::path::Path;

use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Episode, Error, PrepareCtx, SceneRenderer, TextBox, Theme, Timeline};
use vengine_flow::{FlowScene, ICONS, validate_body};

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

struct Fx {
    _dir: tempfile::TempDir,
    scene: Result<FlowScene, Error>,
    tl: Timeline,
    ep: Episode,
    theme: Theme,
    size: (u32, u32),
}

fn fx_in(aspect: &str, body: &str) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 6.0);
    let mut pm = Pixmap::new(40, 40).unwrap();
    pm.fill(tiny_skia::Color::from_rgba8(255, 0, 0, 255));
    pm.save_png(dir.path().join("red.png")).unwrap();
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"flow","lines":["n01"],{body}}}]}}"#
    );
    let ep: Episode = serde_json::from_str(&ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let size = ep.format.aspect.size();
    let scene = FlowScene::from_scene(&ep.scenes[0]).and_then(|mut sc| {
        sc.prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .map(|_| sc)
    });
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
    fn sc(&self) -> &FlowScene {
        self.scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed: {e}"))
    }
    fn draw(&self, t: f32) -> (Pixmap, Vec<TextBox>) {
        let span = self.tl.scene_span(&self.ep.scenes[0]);
        let mut pm = Pixmap::new(self.size.0, self.size.1).unwrap();
        let mut log = Vec::new();
        self.sc().draw_logged(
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
    fn t(&self, off: f32) -> f32 {
        self.tl.lines[0].start + off
    }
    fn center(&self, id: &str) -> (f32, f32) {
        self.sc()
            .node_centers()
            .into_iter()
            .find(|(i, _)| i == id)
            .map(|(_, c)| c)
            .unwrap()
    }
}

fn px(pm: &Pixmap, x: f32, y: f32) -> [u8; 3] {
    let c = pm.pixel(x as u32, y as u32).unwrap();
    [c.red(), c.green(), c.blue()]
}

fn same(a: [u8; 3], b: [u8; 3]) -> bool {
    a.iter()
        .zip(b)
        .all(|(x, y)| (*x as i32 - y as i32).abs() <= 6)
}

const CHAIN: &str = r#""nodes":[
    {"id":"a","label":"산유국","icon":"oil","at":0.2},
    {"id":"b","label":"유조선","icon":"ship","at":0.4},
    {"id":"c","label":"정유 공장","icon":"factory","at":0.6},
    {"id":"d","label":"주유소 가격","icon":"money","at":0.8}],
  "edges":[{"from":"a","to":"b","at":1.0},{"from":"b","to":"c","at":1.4,"label":"수입"},{"from":"c","to":"d","at":1.8,"style":"dashed"}]"#;

fn in_tall_band(b: &TextBox) -> bool {
    b.y < 1920.0 * 0.70 && b.y + b.h > 1920.0 * 0.55
}

#[test]
fn auto_layout_runs_left_to_right_in_wide() {
    let f = fx_in("16:9", CHAIN);
    let (a, b, c, d) = (f.center("a"), f.center("b"), f.center("c"), f.center("d"));
    assert!(
        a.0 < b.0 && b.0 < c.0 && c.0 < d.0,
        "{a:?} {b:?} {c:?} {d:?}"
    );
    assert!((a.1 - d.1).abs() < 1.0, "placed in one row");
    let (_, log) = f.draw(f.t(5.0));
    assert_eq!(log.len(), 5, "4 node labels + 1 edge label: {log:?}");
    for b in &log {
        assert!(b.px >= 28.0, "{b:?}");
        assert!(b.x >= 0.0 && b.x + b.w <= 1920.0, "{b:?}");
        assert!(b.y + b.h < 1080.0 * 0.78, "above the subtitle band {b:?}");
    }
}

#[test]
fn auto_layout_runs_top_to_bottom_in_tall_and_skips_caption_band() {
    let f = fx_in("9:16", CHAIN);
    let (a, b, c, d) = (f.center("a"), f.center("b"), f.center("c"), f.center("d"));
    assert!(
        a.1 < b.1 && b.1 < c.1 && c.1 < d.1,
        "{a:?} {b:?} {c:?} {d:?}"
    );
    assert!((a.0 - d.0).abs() < 1.0, "placed in one column");
    let (_, log) = f.draw(f.t(5.0));
    assert_eq!(log.len(), 5);
    for b in &log {
        assert!(!in_tall_band(b), "touches the subtitle band {b:?}");
        assert!(
            b.x >= 0.0 && b.x + b.w <= 1080.0 && b.y + b.h <= 1920.0,
            "{b:?}"
        );
        assert!(b.px >= 28.0);
    }
}

#[test]
fn branching_ranks_stack_nodes_in_a_rank() {
    let body = r#""nodes":[{"id":"src","label":"정부"},{"id":"x","label":"은행"},{"id":"y","label":"기업"},{"id":"z","label":"가계"}],
      "edges":[{"from":"src","to":"x"},{"from":"src","to":"y"},{"from":"src","to":"z"}]"#;
    let f = fx_in("16:9", body);
    let (s, x, y, z) = (f.center("src"), f.center("x"), f.center("y"), f.center("z"));
    assert!(x.0 > s.0 && (x.0 - y.0).abs() < 1.0 && (y.0 - z.0).abs() < 1.0);
    assert!(
        x.1 < y.1 && y.1 < z.1,
        "the same stage goes from top to bottom"
    );
    let (_, log) = f.draw(f.t(5.0));
    for (i, a) in log.iter().enumerate() {
        for b in &log[i + 1..] {
            assert!(
                !vengine_core::boxes_overlap(a, b),
                "labels overlap {a:?} {b:?}"
            );
        }
    }
}

#[test]
fn nodes_pop_in_at_their_time_and_labels_follow() {
    let f = fx_in("16:9", CHAIN);
    let c = f.center("c");
    let (before, log0) = f.draw(0.58);
    let (after, log1) = f.draw(1.2);
    let bg = Theme::default().color.bg;
    assert!(
        same(px(&before, c.0, c.1), [bg[0], bg[1], bg[2]]),
        "empty before appearing"
    );
    assert!(
        !same(px(&after, c.0, c.1), [bg[0], bg[1], bg[2]]),
        "node after appearing"
    );
    assert_eq!(log0.len(), 2, "only the labels of a and b {log0:?}");
    assert_eq!(log1.len(), 4);
}

#[test]
fn edges_draw_progressively() {
    let body = r#""nodes":[{"id":"a","label":"가","at":0},{"id":"b","label":"나","at":0}],
      "edges":[{"from":"a","to":"b","at":1.0,"dur":1.0}]"#;
    let f = fx_in("16:9", body);
    let (a, b) = (f.center("a"), f.center("b"));
    let q = (a.0 + (b.0 - a.0) * 0.75, a.1);
    let (early, _) = f.draw(1.3);
    let (done, _) = f.draw(2.5);
    let bg = Theme::default().color.bg;
    assert!(
        same(px(&early, q.0, q.1), [bg[0], bg[1], bg[2]]),
        "not drawn here yet"
    );
    assert!(
        !same(px(&done, q.0, q.1), [bg[0], bg[1], bg[2]]),
        "fully drawn edge"
    );
}

#[test]
fn highlight_rings_only_listed_nodes() {
    let body = r#""nodes":[{"id":"a","label":"가","at":0},{"id":"b","label":"나","at":0}],
      "edges":[{"from":"a","to":"b","at":0}],"highlight":["b"]"#;
    let f = fx_in("16:9", body);
    let (pm, _) = f.draw(f.t(3.0));
    let acc = Theme::default().color.accent;
    let r = f.sc().node_radius();
    let ring_hit = |c: (f32, f32)| {
        (0..360).step_by(10).any(|deg| {
            let a = (deg as f32).to_radians();
            let p = px(&pm, c.0 + (r + 3.0) * a.cos(), c.1 + (r + 3.0) * a.sin());
            same(p, [acc[0], acc[1], acc[2]])
                || p.iter()
                    .zip(&acc)
                    .all(|(x, y)| (*x as i32 - *y as i32).abs() <= 30)
        })
    };
    assert!(
        ring_hit(f.center("b")),
        "a highlighted node has an accent ring"
    );
    assert!(!ring_hit(f.center("a")), "a node that is not highlighted");
}

#[test]
fn every_builtin_icon_draws_and_image_node_needs_rights() {
    let bg = Theme::default().color.bg;
    for icon in ICONS {
        let body = format!(r#""nodes":[{{"id":"a","label":"{icon}","icon":"{icon}","at":0}}]"#);
        let f = fx_in("16:9", &body);
        let (pm, _) = f.draw(f.t(2.0));
        let c = f.center("a");
        let r = f.sc().node_radius() * 0.5;
        let ink = (0..20)
            .flat_map(|i| (0..20).map(move |j| (i, j)))
            .filter(|&(i, j)| {
                let p = px(
                    &pm,
                    c.0 - r + i as f32 * r / 10.0,
                    c.1 - r + j as f32 * r / 10.0,
                );
                p.iter().map(|v| *v as i32).sum::<i32>() > 600
            })
            .count();
        assert!(ink > 10, "{icon}: the icon strokes must be visible ({ink})");
        let _ = bg;
    }
    let ok = fx_in(
        "16:9",
        r#""nodes":[{"id":"a","label":"사진","image":"red.png","rights":"자체","at":0}]"#,
    );
    let (pm, _) = ok.draw(ok.t(2.0));
    let c = ok.center("a");
    let p = px(&pm, c.0, c.1);
    assert!(p[0] > 200 && p[1] < 60, "image node {p:?}");
    let e = validate_body(
        "flow",
        &serde_json::json!({"nodes":[{"id":"a","label":"사진","image":"red.png"}]}),
    );
    assert!(e.iter().any(|e| e.to_string().contains("rights")), "{e:?}");
}

#[test]
fn manual_positions_are_used_and_tall_band_is_avoided() {
    let body = r#""nodes":[{"id":"a","label":"왼쪽 위","x":0.1,"y":0.1,"at":0},{"id":"b","label":"가운데","x":0.5,"y":0.62,"at":0}]"#;
    let f = fx_in("16:9", body);
    let (a, b) = (f.center("a"), f.center("b"));
    assert!(
        a.0 < 500.0 && a.1 < 400.0 && b.0 > 900.0 && b.0 < 1020.0,
        "{a:?} {b:?}"
    );
    let t = fx_in("9:16", body);
    let (_, log) = t.draw(t.t(3.0));
    assert!(log.iter().all(|b| !in_tall_band(b)), "{log:?}");
}

#[test]
fn heading_is_drawn_and_logged() {
    let body = format!(r#""heading":"돈은 어떻게 흐르나",{CHAIN}"#);
    for aspect in ["16:9", "9:16"] {
        let f = fx_in(aspect, &body);
        let (_, log) = f.draw(f.t(5.0));
        assert_eq!(log.len(), 6, "{aspect}");
        let head = log
            .iter()
            .min_by(|a, b| a.y.partial_cmp(&b.y).unwrap())
            .unwrap();
        assert!(head.px >= 48.0, "{head:?}");
        for b in &log {
            if !std::ptr::eq(b, head) {
                assert!(
                    !vengine_core::boxes_overlap(b, head),
                    "{aspect}: overlaps the heading {b:?}"
                );
            }
        }
    }
}

#[test]
fn frames_are_deterministic() {
    let f = fx_in("16:9", CHAIN);
    let (a, _) = f.draw(f.t(1.55));
    let (b, _) = f.draw(f.t(1.55));
    assert_eq!(a.data(), b.data());
}

#[test]
fn validation_reports_bad_bodies() {
    let msgs = |v: serde_json::Value| {
        validate_body("flow", &v)
            .into_iter()
            .map(|e| e.to_string())
            .collect::<Vec<_>>()
            .join("\n")
    };
    let m = msgs(serde_json::json!({"nodes":[{"id":"a","label":"가"},{"id":"a","label":"나"}]}));
    assert!(m.contains("id a"), "{m}");
    let m = msgs(
        serde_json::json!({"nodes":[{"id":"a","label":"가"}],"edges":[{"from":"a","to":"zz"}]}),
    );
    assert!(m.contains("zz"), "{m}");
    let m = msgs(serde_json::json!({"nodes":[{"id":"a","label":"가","icon":"rocket"}]}));
    assert!(m.contains("icon"), "{m}");
    let m = msgs(
        serde_json::json!({"nodes":[{"id":"a","label":"가","x":0.2,"y":0.3},{"id":"b","label":"나"}]}),
    );
    assert!(m.contains("x and y"), "{m}");
    let m = msgs(
        serde_json::json!({"nodes":[{"id":"a","label":"가"}],"edges":[{"from":"a","to":"a","style":"wavy"}]}),
    );
    assert!(m.contains("style"), "{m}");
    let m = msgs(serde_json::json!({"nodes":[{"id":"a","label":"가"}],"highlight":["q"]}));
    assert!(m.contains("highlight"), "{m}");
    let m = msgs(serde_json::json!({"nodes":[]}));
    assert!(m.contains("nodes"), "{m}");
    assert!(
        msgs(serde_json::json!({"nodes":[{"id":"a","label":"가","icon":"bank"}],"edges":[]}))
            .is_empty()
    );
}

#[test]
fn reciprocal_arrows_have_separate_paths_and_labels() {
    let body = r#""bidirectional":true,"nodes":[{"id":"a","label":"정부"},{"id":"b","label":"가계"}],
        "edges":[{"from":"a","to":"b","label":"지원금 지급"},{"from":"b","to":"a","label":"세금 납부"}]"#;
    for aspect in ["16:9", "9:16"] {
        let f = fx_in(aspect, body);
        let (a, b) = (f.center("a"), f.center("b"));
        let (pm, log) = f.draw(f.t(5.0));
        assert_eq!(log.len(), 4);
        assert!(
            !vengine_core::boxes_overlap(&log[2], &log[3]),
            "{aspect}: {log:?}"
        );
        assert!(
            log.iter()
                .all(|b| b.x >= 0.0 && b.x + b.w <= f.size.0 as f32)
        );
        let bg = Theme::default().color.bg;
        let [r, g, bl, _] = bg;
        let o = f.sc().node_radius() * 0.70;
        let ((x, y), (dx, dy)) = if aspect == "16:9" {
            ((a.0 + (b.0 - a.0) * 0.32, a.1), (0.0, o))
        } else {
            ((a.0, a.1 + (b.1 - a.1) * 0.48), (o, 0.0))
        };
        assert!(!same(px(&pm, x + dx, y + dy), [r, g, bl]), "{aspect}");
        assert!(!same(px(&pm, x - dx, y - dy), [r, g, bl]), "{aspect}");
        assert!(same(px(&pm, x, y), [r, g, bl]), "{aspect}");
    }
}

#[test]
fn value_bands_reveal_and_keep_relative_widths() {
    let body = r#""nodes":[{"id":"a","at":0},{"id":"b","at":0},{"id":"c","at":0}],
        "edges":[{"from":"a","to":"b","value":70,"at":1},{"from":"a","to":"c","value":30,"at":1}]"#;
    let f = fx_in("16:9", body);
    let (a, b) = (f.center("a"), f.center("b"));
    let x = a.0 + (b.0 - a.0) * 0.77;
    let [r, g, bl, _] = Theme::default().color.bg;
    let (early, _) = f.draw(1.1);
    let (done, _) = f.draw(2.0);
    let width = |pm: &Pixmap, ys: std::ops::Range<u32>| {
        ys.filter(|y| !same(px(pm, x, *y as f32), [r, g, bl]))
            .count()
    };
    let split = a.1 as u32;
    assert_eq!(width(&early, 0..800), 0);
    let (thick, thin) = (width(&done, 0..split), width(&done, split..800));
    assert!(
        thin > 20 && (2.1..2.6).contains(&(thick as f32 / thin as f32)),
        "{thick}:{thin}"
    );
}

#[test]
fn validates_reciprocal_edges_and_weighted_values() {
    let body = |edges, bidirectional| serde_json::json!({"nodes":[{"id":"a"},{"id":"b"}],"edges":edges,"bidirectional":bidirectional});
    for e in [
        body(
            serde_json::json!([{"from":"a","to":"b"},{"from":"a","to":"b"}]),
            true,
        ),
        body(
            serde_json::json!([{"from":"a","to":"b","value":10},{"from":"b","to":"a"}]),
            false,
        ),
        body(serde_json::json!([{"from":"a","to":"b","value":0}]), false),
    ] {
        assert!(!validate_body("flow", &e).is_empty(), "{e}");
    }
}

#[test]
fn flow_backdrop_draws_dimmed_photo() {
    let nodes = r#""nodes":[{"id":"a","label":"가","icon":"oil","at":0.2}]"#;
    let with = fx_in(
        "16:9",
        &format!(r#"{nodes},"backdrop":{{"file":"red.png","rights":"테스트"}}"#),
    );
    let without = fx_in("16:9", nodes);
    let (a, _) = with.draw(with.t(3.0));
    let (b, _) = without.draw(without.t(3.0));
    let bg = Theme::default().color.bg;
    let (x, y) = (1800.0, 1000.0);
    let p = px(&a, x, y);
    assert!(
        same(px(&b, x, y), [bg[0], bg[1], bg[2]]),
        "a scene without a background shows the base color"
    );
    assert_ne!(p, [255, 0, 0], "blur and blending are applied");
    assert!(
        p[0] as i32 > bg[0] as i32 + 20,
        "the red component is larger than in the base color: {p:?} vs {bg:?}"
    );
}

#[test]
fn flow_backdrop_errors_are_reported() {
    let nodes = r#""nodes":[{"id":"a","label":"가","icon":"oil"}]"#;
    let e = validate_body(
        "flow",
        &serde_json::from_str(&format!("{{{nodes},\"backdrop\":{{\"file\":\"x.png\"}}}}")).unwrap(),
    );
    assert!(!e.is_empty());
}
