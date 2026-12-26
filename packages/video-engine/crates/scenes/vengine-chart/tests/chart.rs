use tiny_skia::Pixmap;
use vengine_chart::{ChartScene, validate_body};
use vengine_core::validate::validate_with;
use vengine_core::{DrawCtx, Episode, Error, PrepareCtx, SceneRenderer, Theme, Timeline};

const W: u32 = 1920;
const H: u32 = 1080;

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

fn fx_with(body: &str, files: &[(&str, &str)]) -> Fx {
    fx_sized(body, files, (W, H))
}

fn fx_sized(body: &str, files: &[(&str, &str)], size: (u32, u32)) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
    for (name, text) in files {
        std::fs::write(dir.path().join(name), text).unwrap();
    }
    let ep = episode(body);
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = ChartScene::from_scene(&ep.scenes[0]).unwrap();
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

fn fx(body: &str) -> Fx {
    fx_with(body, &[])
}

impl Fx {
    fn at(&self, t: f32) -> Pixmap {
        let sc = self
            .scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed: {e}"));
        let span = self.tl.scene_span(&self.ep.scenes[0]);
        let mut pm = Pixmap::new(self.size.0, self.size.1).unwrap();
        sc.draw(
            &mut pm,
            &DrawCtx {
                t,
                frame: (t * 30.0) as u32,
                span,
                size: self.size,
                theme: &self.theme,
                timeline: &self.tl,
            },
        );
        pm
    }
    fn start(&self, id: &str) -> f32 {
        self.tl.lines.iter().find(|l| l.id == id).unwrap().start
    }
}

fn px(pm: &Pixmap, x: u32, y: u32) -> [u8; 3] {
    let c = pm.pixel(x, y).unwrap();
    [c.red(), c.green(), c.blue()]
}

fn dist(a: [u8; 3], b: [u8; 3]) -> i32 {
    a.iter()
        .zip(b)
        .map(|(x, y)| (*x as i32 - y as i32).abs())
        .sum()
}

const INK: [u8; 3] = [255, 255, 255];

/// Group of ink-colored columns more than 100px tall = a bar. (x start, x end, longest vertical length)
fn bars(pm: &Pixmap) -> Vec<(u32, u32, u32)> {
    let mut out: Vec<(u32, u32, u32)> = Vec::new();
    for x in 0..W {
        let (mut best, mut run) = (0u32, 0u32);
        for y in 0..H {
            if dist(px(pm, x, y), INK) < 30 {
                run += 1;
                best = best.max(run);
            } else {
                run = 0;
            }
        }
        if best > 100 {
            match out.last_mut() {
                Some(l) if l.1 + 1 == x => {
                    l.1 = x;
                    l.2 = l.2.max(best);
                }
                _ => out.push((x, x, best)),
            }
        }
    }
    out
}

const BAR: &str = r#""type":"bar","unit":"%","source":"통계청","data":[{"label":"가","value":1},{"label":"나","value":2}]"#;

#[test]
fn missing_source_rejected() {
    for body in [
        r#""type":"bar","data":[{"label":"a","value":1}]"#,
        r#""type":"bar","source":"  ","data":[]"#,
    ] {
        let ep = episode(body);
        let errs = validate_with(&ep, &validate_body).unwrap_err();
        let m = errs.iter().map(|e| e.to_string()).collect::<String>();
        assert!(m.contains("scene 1") && m.contains("source"), "{m}");
    }
    let ep = episode(r#""type":"bar","rights":"자체","data":[]"#);
    assert!(validate_with(&ep, &validate_body).is_err());
    assert!(validate_with(&episode(BAR), &validate_body).is_ok());
}

/// A highlight that points to a label not in data (or the timeline events) is caught by the body check before rendering (same rule as prepare).
#[test]
fn highlight_must_name_a_label_in_validation() {
    let msg = |body: &str| {
        validate_with(&episode(body), &validate_body)
            .err()
            .map(|e| e.iter().map(|x| x.to_string()).collect::<String>())
            .unwrap_or_default()
    };
    let m = msg(
        r#""type":"donut","unit":"%","source":"예시","highlight":"없음","data":[{"label":"가","value":1},{"label":"나","value":2}]"#,
    );
    assert!(
        m.contains("no item has the label of highlight \"없음\""),
        "{m}"
    );
    let m = msg(
        r#""type":"line","unit":"%","source":"예시","highlight":"없음","series":[{"name":"A","data":[{"label":"가","value":1}]}]"#,
    );
    assert!(m.contains("highlight \"없음\""), "{m}");
    let m = msg(
        r#""type":"timeline","source":"예시","highlight":"없음","events":[{"date":"2020","label":"가","at":"n01.start"}]"#,
    );
    assert!(
        m.contains("no event has the label of highlight \"없음\""),
        "{m}"
    );
    assert!(msg(r#""type":"donut","unit":"%","source":"예시","highlight":"가","data":[{"label":"가","value":1},{"label":"나","value":2}]"#).is_empty());
}

#[test]
fn bar_heights_proportional() {
    let f = fx(BAR);
    let b = bars(&f.at(f.start("n01") + 2.0));
    assert_eq!(b.len(), 2, "{b:?}");
    let (h1, h2) = (b[0].2 as f32, b[1].2 as f32);
    assert!((h2 - 2.0 * h1).abs() <= 3.0, "{h1} {h2}");
}

#[test]
fn reveal_order() {
    let f = fx(&format!(
        r#"{BAR},"reveal":[{{"at":"n01.start","upto":1}},{{"at":"n02.start","upto":2}}]"#
    ));
    let t2 = f.start("n02");
    assert_eq!(bars(&f.at(t2 - 0.1)).len(), 1, "not the second one yet");
    assert!(bars(&f.at(t2 - 0.1))[0].2 > 100);
    assert_eq!(bars(&f.at(t2 + 1.0)).len(), 2);
}

#[test]
fn csv_input() {
    let f = fx_with(
        r#""type":"bar","source":"자체","data_file":"data.csv""#,
        &[(
            "data.csv",
            "label,value\n서울,3\n부산,2\n대구,1.5\n광주,1\n",
        )],
    );
    assert_eq!(bars(&f.at(f.start("n01") + 2.0)).len(), 4);
    let bad = fx_with(
        r#""type":"bar","source":"자체","data_file":"data.csv""#,
        &[("data.csv", "label,value\n서울,3\n부산,abc\n")],
    );
    let e = bad.scene.err().expect("an error is expected").to_string();
    assert!(e.contains("line 3") && e.contains("data.csv"), "{e}");
    let nohdr = fx_with(
        r#""type":"bar","source":"자체","data_file":"data.csv""#,
        &[("data.csv", "서울,3\n")],
    );
    assert!(
        nohdr
            .scene
            .err()
            .unwrap()
            .to_string()
            .contains("label,value")
    );
}

#[test]
fn timeline_events_in_order() {
    let f = fx(r#""type":"timeline","source":"기록","events":[
            {"date":"1997","label":"외환위기","at":"n01.start"},
            {"date":"2008","label":"금융위기","at":"n01.start+1.0"},
            {"date":"2020","label":"팬데믹","at":"n02.start"}]"#);
    let t = f.start("n01") + 1.0 + 0.7;
    let pm = f.at(t);
    let x = |i: u32| (W as f32 * (0.1 + 0.8 * i as f32 / 2.0)) as u32;
    let y = H / 2;
    let muted = f.theme.color.muted;
    assert!(
        dist(px(&pm, x(0), y), [muted[0], muted[1], muted[2]]) < 6,
        "the first one is muted: {:?}",
        px(&pm, x(0), y)
    );
    assert!(
        dist(px(&pm, x(1), y), INK) < 6,
        "the second one is the latest: {:?}",
        px(&pm, x(1), y)
    );
    let bg = [
        f.theme.color.bg[0],
        f.theme.color.bg[1],
        f.theme.color.bg[2],
    ];
    for yy in (H / 5)..(H * 4 / 5) {
        for xx in (x(2) - 60)..(x(2) + 60) {
            assert!(
                dist(px(&pm, xx, yy), bg) < 6,
                "the third event is visible {xx},{yy}"
            );
        }
    }
    let later = f.at(f.start("n02") + 1.0);
    assert!(dist(px(&later, x(2), y), INK) < 6);
}

#[test]
fn partial_reveal_keeps_rest_hidden() {
    let data = r#""source":"s","unit":"","data":[{"label":"a","value":1},{"label":"b","value":2},{"label":"c","value":3}],"reveal":[{"at":"n01.start","upto":1}]"#;
    for ty in ["bar", "line", "share", "table"] {
        let f = fx(&format!(r#""type":"{ty}",{data}"#));
        let bg = [
            f.theme.color.bg[0],
            f.theme.color.bg[1],
            f.theme.color.bg[2],
        ];
        let count = |pm: &Pixmap| {
            let mut n = 0;
            for y in 0..H - 200 {
                for x in 0..W {
                    if dist(px(pm, x, y), bg) > 30 {
                        n += 1;
                    }
                }
            }
            n
        };
        let one = fx(&format!(
            r#""type":"{ty}","source":"s","unit":"","data":[{{"label":"a","value":1}},{{"label":"b","value":2}},{{"label":"c","value":3}}],"reveal":[{{"at":"n01.start","upto":1}}]"#
        ));
        let end = f.start("n02") + 2.0;
        let n = count(&f.at(end));
        assert!(n > 0, "{ty}: the first item must be visible");
        assert_eq!(n, count(&one.at(end)));
        let all = fx(&format!(
            r#""type":"{ty}","source":"s","unit":"","data":[{{"label":"a","value":1}},{{"label":"b","value":2}},{{"label":"c","value":3}}],"reveal":[{{"at":"n01.start","upto":3}}]"#
        ));
        assert!(
            count(&all.at(end)) > n + 2000,
            "{ty}: an item that should be hidden was drawn"
        );
    }
}

/// At 9:16 (1080x1920), what is drawn by every chart type stays inside the 80px left and right margins.
#[test]
fn tall_frame_keeps_every_chart_kind_inside_side_margins() {
    let data = r#""source":"출처 표기","unit":"%","data":[{"label":"가나다라마바","value":1},{"label":"나","value":2},{"label":"다라마바사아자차","value":3},{"label":"라","value":4}]"#;
    let timeline = r#""type":"timeline","source":"기록","events":[
        {"date":"1997","label":"외환위기와 구제금융","at":"n01.start"},
        {"date":"2008","label":"글로벌 금융위기","at":"n01.start+0.5"},
        {"date":"2020","label":"팬데믹 충격","at":"n02.start"}]"#;
    let bodies = [
        format!(r#""type":"bar",{data}"#),
        format!(r#""type":"line",{data}"#),
        format!(r#""type":"share",{data}"#),
        format!(r#""type":"table",{data}"#),
        timeline.to_string(),
        format!(r#""type":"hemicycle","center":"가결",{data}"#),
        format!(r#""type":"waffle","cols":5,{data}"#),
        format!(r#""type":"donut","center":"가결",{data}"#),
        r#""type":"diverge","source":"출처 표기","unit":"%","data":[{"label":"정보기술 섹터","value":1.8},{"label":"나","value":-2.1},{"label":"다라마바사아자차","value":0.4},{"label":"라","value":-0.3}]"#.to_string(),
    ];
    let size = (1080u32, 1920u32);
    for body in bodies {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("audio")).unwrap();
        write_wav(&dir.path().join("audio/n01.wav"), 3.0);
        write_wav(&dir.path().join("audio/n02.wav"), 3.0);
        let ep = episode(&body);
        let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
        let theme = Theme::default();
        let mut sc = ChartScene::from_scene(&ep.scenes[0]).unwrap();
        sc.prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .unwrap();
        let span = tl.scene_span(&ep.scenes[0]);
        let t = tl.lines[1].start + 2.0;
        let mut pm = Pixmap::new(size.0, size.1).unwrap();
        sc.draw(
            &mut pm,
            &DrawCtx {
                t,
                frame: (t * 30.0) as u32,
                span,
                size,
                theme: &theme,
                timeline: &tl,
            },
        );
        let bg = [theme.color.bg[0], theme.color.bg[1], theme.color.bg[2]];
        let (mut inside, mut outside) = (0, 0);
        for y in 0..size.1 {
            for x in 0..size.0 {
                if dist(px(&pm, x, y), bg) > 12 {
                    if (80..=1000).contains(&x) {
                        inside += 1
                    } else {
                        outside += 1
                    }
                }
            }
        }
        assert!(inside > 2000, "nothing was drawn: {body}");
        assert_eq!(outside, 0, "drawn outside the margins: {body}");
    }
}

impl Fx {
    fn logged(&self, t: f32) -> (Pixmap, Vec<vengine_core::TextBox>) {
        let sc = self
            .scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed: {e}"));
        let span = self.tl.scene_span(&self.ep.scenes[0]);
        let mut pm = Pixmap::new(W, H).unwrap();
        let mut log = Vec::new();
        sc.draw_logged(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span,
                size: (W, H),
                theme: &self.theme,
                timeline: &self.tl,
            },
            &mut log,
        );
        (pm, log)
    }
}

fn rgb(c: [u8; 4]) -> [u8; 3] {
    [c[0], c[1], c[2]]
}

/// Number of pixels in the area close to color c
fn count(pm: &Pixmap, c: [u8; 3], x0: u32, y0: u32, x1: u32, y1: u32) -> usize {
    (y0..y1)
        .flat_map(|y| (x0..x1).map(move |x| (x, y)))
        .filter(|&(x, y)| dist(px(pm, x, y), c) < 24)
        .count()
}

const HEMI: &str = r##""type":"hemicycle","unit":"석","source":"국회","center":"가결","highlight":"찬성",
    "data":[{"label":"찬성","value":204},{"label":"반대","value":85,"color":"#3366CC"},{"label":"불참","value":11,"empty":true}],
    "reveal":[{"at":"n01.start","upto":1},{"at":"n02.start","upto":3}]"##;

#[test]
fn hemicycle_fills_wedges_left_to_right_with_reveal() {
    let f = fx(HEMI);
    let hl = rgb(f.theme.color.highlight);
    let blue = [0x33, 0x66, 0xCC];
    let early = f.at(f.start("n02") - 0.1);
    assert!(
        count(&early, hl, 0, 0, 960, 700) > 3000,
        "no 'for' seats on the left"
    );
    assert_eq!(
        count(&early, blue, 0, 0, W, H),
        0,
        "the 'against' seats were visible first"
    );
    let (late, log) = f.logged(f.start("n02") + 2.0);
    assert!(
        count(&late, blue, 1000, 0, W, 700) > 2000,
        "no 'against' seats on the right"
    );
    assert_eq!(
        count(&late, blue, 0, 0, 900, 700),
        0,
        "there are 'against' seats on the left"
    );
    let texts: Vec<_> = log.iter().map(|b| b.w).collect();
    assert_eq!(log.len(), 5, "{log:?} {texts:?}");
    for b in &log {
        assert!(b.px >= 28.0, "{b:?}");
    }
    for b in &log[..log.len() - 1] {
        assert!(
            b.y + b.h <= (H - 220) as f32,
            "overlaps the subtitle band: {b:?}"
        );
    }
}

#[test]
fn hemicycle_and_waffle_reject_bad_data() {
    let e = fx(r#""type":"hemicycle","source":"x","data":[{"label":"a","value":1.5}]"#)
        .scene
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("integer"), "{e}");
    let e = fx(r#""type":"waffle","source":"x","data":[{"label":"a","value":3000}]"#)
        .scene
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("total"), "{e}");
    let e = fx(r#""type":"waffle","source":"x","data":[{"label":"a","value":3,"color":"red"}]"#)
        .scene
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("item 0") && e.contains("color"), "{e}");
}

const WAFFLE: &str = r##""type":"waffle","source":"통계청","unit":"명","highlight":"청년",
    "data":[{"label":"청년","value":60},{"label":"중장년","value":140,"color":"#3366CC"},{"label":"노년","value":100}]"##;

#[test]
fn waffle_fills_row_major_and_dims_non_highlight() {
    let f = fx(WAFFLE);
    let (pm, log) = f.logged(f.start("n02"));
    let hl = rgb(f.theme.color.highlight);
    assert!(
        count(&pm, hl, 0, 0, W, 400) > 5000,
        "the highlighted group is not at the top"
    );
    assert_eq!(
        count(&pm, hl, 0, 500, W, H),
        0,
        "there is accent color at the bottom"
    );
    assert_eq!(
        count(&pm, [0x33, 0x66, 0xCC], 0, 0, W, H),
        0,
        "the groups that are not highlighted were not faded"
    );
    let bg = f.theme.color.bg;
    let dim = [0, 1, 2].map(|i| (bg[i] as f32 + (0x33 as f32 - bg[i] as f32) * 0.35) as u8);
    let dim = [dim[0], dim[1], dim[2]];
    assert!(count(&pm, dim, 0, 300, W, 900) > 5000, "no faded blue");
    assert_eq!(log.len(), 4, "{log:?}");
    for b in &log[..3] {
        assert!(b.px >= 28.0 && b.y + b.h <= (H - 220) as f32, "{b:?}");
    }
}

#[test]
fn waffle_reveal_fills_groups_in_order() {
    let f = fx(
        r##""type":"waffle","source":"x","data":[{"label":"a","value":100},{"label":"b","value":100,"color":"#3366CC"}],
        "reveal":[{"at":"n01.start","upto":1},{"at":"n02.start","upto":2}]"##,
    );
    let blue = [0x33, 0x66, 0xCC];
    assert_eq!(count(&f.at(f.start("n02") - 0.1), blue, 0, 0, W, H), 0);
    let half = count(&f.at(f.start("n02") + 0.3), blue, 0, 0, W, H);
    let full = count(&f.at(f.start("n02") + 1.0), blue, 0, 0, W, H);
    assert!(half > 0 && half < full * 3 / 4, "{half} / {full}");
}

const LINE4: &str = r#""type":"line","unit":"%","source":"s","highlight":"d",
    "data":[{"label":"a","value":29.6},{"label":"b","value":31},{"label":"c","value":33},{"label":"d","value":35.2}]"#;

/// Number of value text (40px) boxes in the log
fn value_boxes(log: &[vengine_core::TextBox]) -> usize {
    log.iter().filter(|b| (b.px - 40.0).abs() < 0.5).count()
}

#[test]
fn line_labels_last_all_and_indices() {
    let t = |f: &Fx| f.start("n02") + 2.0;
    let last = fx(LINE4);
    assert_eq!(
        value_boxes(&last.logged(t(&last)).1),
        1,
        "only the highlighted point by default"
    );
    let last2 = fx(&format!(r#"{LINE4},"labels":"last""#));
    assert_eq!(value_boxes(&last2.logged(t(&last2)).1), 1);
    let all = fx(&format!(r#"{LINE4},"labels":"all""#));
    let (_, log) = all.logged(t(&all));
    assert_eq!(value_boxes(&log), 4, "{log:?}");
    for b in &log {
        assert!(b.px >= 28.0, "{b:?}");
    }
    let pick = fx(&format!(r#"{LINE4},"labels":[0,2]"#));
    assert_eq!(value_boxes(&pick.logged(t(&pick)).1), 3);
    let early = all.logged(all.start("n01") + 0.1).1;
    assert_eq!(value_boxes(&early), 1, "{early:?}");
}

#[test]
fn labels_and_x_every_rejected_when_invalid() {
    for (extra, key) in [
        (r#""labels":"some""#, "labels"),
        (r#""labels":[0,9]"#, "labels"),
        (r#""labels":[-1]"#, "labels"),
        (r#""x_every":0"#, "x_every"),
    ] {
        let body = format!(r#"{LINE4},{extra}"#);
        let errs = validate_with(&episode(&body), &validate_body).unwrap_err();
        let m = errs.iter().map(|e| e.to_string()).collect::<String>();
        assert!(m.contains(key), "{extra}: {m}");
        let e = fx(&body)
            .scene
            .err()
            .expect("prepare rejects it too")
            .to_string();
        assert!(e.contains(key), "{extra}: {e}");
    }
    let m = validate_with(
        &episode(&format!(r#"{BAR},"labels":"all""#)),
        &validate_body,
    )
    .unwrap_err();
    assert!(m.iter().any(|e| e.to_string().contains("labels")), "{m:?}");
}

#[test]
fn x_every_thins_category_names() {
    let data: Vec<String> = (0..6)
        .map(|i| format!(r#"{{"label":"{i}","value":{}}}"#, i + 1))
        .collect();
    let body = |extra: &str| {
        format!(
            r#""type":"line","source":"s","data":[{}]{extra}"#,
            data.join(",")
        )
    };
    let names = |f: &Fx| {
        f.logged(f.start("n02") + 2.0)
            .1
            .iter()
            .filter(|b| (b.px - 32.0).abs() < 0.5)
            .count()
    };
    assert_eq!(names(&fx(&body(""))), 7);
    assert_eq!(names(&fx(&body(r#","x_every":3"#))), 3);
}

#[test]
fn y_min_raises_baseline_for_bars() {
    let body = r#""type":"bar","unit":"%","source":"s","data":[{"label":"a","value":31},{"label":"b","value":35}]"#;
    let plain = bars(&fx(body).at(3.0));
    assert_eq!(plain.len(), 2, "{plain:?}");
    let r0 = plain[1].2 as f32 / plain[0].2 as f32;
    assert!((r0 - 35.0 / 31.0).abs() < 0.05, "{r0}");
    let f = fx(&format!(r#"{body},"y_min":29"#));
    let b = bars(&f.at(3.0));
    assert_eq!(b.len(), 2, "{b:?}");
    let r = b[1].2 as f32 / b[0].2 as f32;
    assert!((r - 3.0).abs() < 0.1, "{r} {b:?}");
}

#[test]
fn y_min_must_be_below_max_value() {
    for (ty, ymin) in [("bar", "35"), ("line", "40"), ("bar", "\"a\"")] {
        let body = format!(
            r#""type":"{ty}","source":"s","data":[{{"label":"a","value":31}},{{"label":"b","value":35}}],"y_min":{ymin}"#
        );
        let e = fx(&body)
            .scene
            .err()
            .expect("it must be rejected")
            .to_string();
        assert!(e.contains("y_min"), "{e}");
    }
    let errs = validate_with(
        &episode(r#""type":"line","source":"s","data":[{"label":"a","value":31}],"y_min":31"#),
        &validate_body,
    )
    .unwrap_err();
    assert!(
        errs.iter().any(|e| e.to_string().contains("y_min")),
        "{errs:?}"
    );
    assert!(
        validate_with(
            &episode(
                r#""type":"line","source":"s","data":[{"label":"a","value":31}],"y_min":29.6"#
            ),
            &validate_body
        )
        .is_ok()
    );
}

const DONUT: &str = r##""type":"donut","unit":"%","source":"한국갤럽","center":"54%","highlight":"부정",
    "data":[{"label":"긍정","value":35,"color":"#3366CC"},
            {"label":"부정","value":54,"children":[{"label":"매우 부정","value":30},{"label":"다소 부정","value":20}]},
            {"label":"모름/응답거절","value":11}],
    "reveal":[{"at":"n01.start","upto":1},{"at":"n01.start+1.0","upto":3}],
    "drill":{"slice":"부정","steps":["n02.start","n02.start+0.8"]}"##;

/// A point at an angle (degrees) clockwise from 12 o'clock, on the middle radius of the ring of the 1920x1080 donut (outer 0.28H, inner 0.65 times)
fn donut_pt(deg: f32) -> (u32, u32) {
    let (cx, cy) = (W as f32 / 2.0, H as f32 * 0.42);
    let r = H as f32 * 0.28 * (1.0 + 0.65) / 2.0;
    let a = deg.to_radians();
    (
        (cx + r * a.sin()).round() as u32,
        (cy - r * a.cos()).round() as u32,
    )
}

#[test]
fn donut_sweeps_in_reveal_order_and_drill_tints_child() {
    let f = fx(DONUT);
    let blue = [0x33, 0x66, 0xCC];
    let hl = rgb(f.theme.color.highlight);
    let bg = rgb(f.theme.color.bg);
    let s1 = f.start("n01");
    let (gx, gy) = donut_pt(63.0);
    let (nx, ny) = donut_pt(180.0);
    let first = f.at(s1 + 0.8);
    assert!(
        dist(px(&first, gx, gy), blue) < 12,
        "the positive slice must be visible: {:?}",
        px(&first, gx, gy)
    );
    assert!(
        dist(px(&first, nx, ny), bg) < 12,
        "not the negative slice yet: {:?}",
        px(&first, nx, ny)
    );
    let before = f.at(f.start("n02") - 0.1);
    assert!(
        dist(px(&before, nx, ny), hl) < 12,
        "the negative slice has the accent color: {:?}",
        px(&before, nx, ny)
    );
    let (late, log) = f.logged(f.start("n02") + 2.0);
    let tint = px(&late, nx, ny);
    assert!(
        dist(tint, hl) > 40 && dist(tint, bg) > 100,
        "the very negative slice must have a different tint: {tint:?}"
    );
    let (dx, dy) = donut_pt(270.0);
    let tint2 = px(&late, dx, dy);
    assert!(
        dist(tint2, hl) > 40 && dist(tint2, tint) > 20,
        "{tint2:?} {tint:?}"
    );
    let (rx, ry) = donut_pt(313.0);
    assert!(
        dist(px(&late, rx, ry), hl) < 16,
        "the remaining share has the parent color: {:?}",
        px(&late, rx, ry)
    );
    let dim =
        [0, 1, 2].map(|i| (bg[i] as f32 + (blue[i] as f32 - bg[i] as f32) * 0.35).round() as u8);
    assert!(
        dist(px(&late, gx, gy), dim) < 12,
        "the positive slice must be faded: {:?} {dim:?}",
        px(&late, gx, gy)
    );
    assert_eq!(log.len(), 7, "{log:?}");
    for b in &log {
        assert!(b.px >= 28.0, "{b:?}");
    }
    for b in &log[..log.len() - 1] {
        assert!(
            b.y >= 0.0 && b.y + b.h <= (H - 220) as f32 && b.x >= 0.0 && b.x + b.w <= W as f32,
            "{b:?}"
        );
    }
    assert_eq!(f.logged(f.start("n02") - 0.1).1.len(), 5);
}

#[test]
fn share_empty_item_is_outline_only() {
    let body = r#""type":"share","unit":"%","source":"x","data":[{"label":"A","value":50},{"label":"B","value":30},{"label":"C","value":20,"empty":true}]"#;
    let f = fx(body);
    let pm = f.at(f.start("n02") - 0.1);
    let bg = rgb(f.theme.color.bg);
    let ink = rgb(f.theme.color.ink);
    let mid_y = (0..H)
        .find(|&y| px(&pm, (W as f32 * 0.25) as u32, y) == ink)
        .expect("no band A")
        + 20;
    let cx = (W as f32 * 0.82) as u32;
    assert!(
        dist(px(&pm, cx, mid_y), bg) < 12,
        "C must be hollow: {:?}",
        px(&pm, cx, mid_y)
    );
}

#[test]
fn donut_child_text_overrides_value_label() {
    let base = fx(DONUT);
    let (_, a) = base.logged(base.start("n02") + 2.0);
    let long = DONUT.replace(
        r#"{"label":"매우 부정","value":30}"#,
        r#"{"label":"매우 부정","value":30,"text":"부정 응답자 가운데 열아홉 퍼센트"}"#,
    );
    let f = fx(&long);
    let (_, b) = f.logged(f.start("n02") + 2.0);
    assert_eq!(a.len(), b.len());
    let wmax = |l: &[vengine_core::TextBox]| l.iter().map(|t| t.w).fold(0.0f32, f32::max);
    assert!(wmax(&b) > wmax(&a) + 100.0, "{} {}", wmax(&b), wmax(&a));
}

#[test]
fn donut_rejects_bad_drill() {
    let base = r#""type":"donut","source":"s","data":[{"label":"긍정","value":35},{"label":"부정","value":54,"children":[{"label":"매우","value":30},{"label":"다소","value":20}]}]"#;
    for (drill, want) in [
        (r#"{"slice":"부정","steps":["n02.start"]}"#, "steps"),
        (r#"{"slice":"없음","steps":["n02.start"]}"#, "drill.slice"),
        (r#"{"slice":"긍정","steps":[]}"#, "children"),
    ] {
        let body = format!(r#"{base},"drill":{drill}"#);
        let errs = validate_with(&episode(&body), &validate_body).unwrap_err();
        let m = errs.iter().map(|e| e.to_string()).collect::<String>();
        assert!(m.contains(want), "{drill}: {m}");
        let e = fx(&body)
            .scene
            .err()
            .expect("prepare rejects it too")
            .to_string();
        assert!(e.contains(want), "{drill}: {e}");
    }
    let big = r#""type":"donut","source":"s","data":[{"label":"부정","value":54,"children":[{"label":"매우","value":40},{"label":"다소","value":20}]}],"drill":{"slice":"부정","steps":["n02.start","n02.start+0.5"]}"#;
    let m = validate_with(&episode(big), &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(m.contains("children") && m.contains("total"), "{m}");
    let m = validate_with(
        &episode(&format!(r#"{BAR},"drill":{{"slice":"가","steps":[]}}"#)),
        &validate_body,
    )
    .unwrap_err();
    assert!(m.iter().any(|e| e.to_string().contains("drill")), "{m:?}");
    let e = fx(r#""type":"donut","source":"s","data":[{"label":"a","value":0}]"#)
        .scene
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("total"), "{e}");
    let ok = format!(r#"{base},"drill":{{"slice":"부정","steps":["n02.start","n02.start+0.5"]}}"#);
    assert!(validate_with(&episode(&ok), &validate_body).is_ok());
}

#[test]
fn donut_empty_slice_is_outline_only() {
    let f = fx(
        r#""type":"donut","source":"s","data":[{"label":"a","value":50},{"label":"b","value":50,"empty":true}]"#,
    );
    let pm = f.at(3.0);
    let bg = rgb(f.theme.color.bg);
    let (x, y) = donut_pt(270.0);
    assert!(
        dist(px(&pm, x, y), bg) < 12,
        "the inside of an empty slice is empty"
    );
    let (x, y) = donut_pt(90.0);
    assert!(dist(px(&pm, x, y), bg) > 30, "filled slice");
}

#[test]
fn zoom_x_maps_window_to_plot_width() {
    use vengine_chart::zoom_x;
    let (x0, x1) = (100.0, 1100.0);
    assert!((zoom_x(0, 10, Some((4, 7)), 0.0, x0, x1) - 150.0).abs() < 1e-3);
    assert!((zoom_x(3, 10, None, 1.0, x0, x1) - 450.0).abs() < 1e-3);
    let first = zoom_x(4, 10, Some((4, 7)), 1.0, x0, x1);
    let last = zoom_x(7, 10, Some((4, 7)), 1.0, x0, x1);
    assert!((first - (x0 + 125.0)).abs() < 1e-3, "{first}");
    assert!((last - (x1 - 125.0)).abs() < 1e-3, "{last}");
    let mid = zoom_x(4, 10, Some((4, 7)), 0.5, x0, x1);
    assert!(mid < 550.0 && mid > first, "{mid}");
}

#[test]
fn zoom_validation() {
    let line = r#""type":"line","source":"s","data":[{"label":"a","value":1},{"label":"b","value":2},{"label":"c","value":3}]"#;
    for z in [
        r#"{"at":"n02.start","from":2,"to":1}"#,
        r#"{"at":"n02.start","from":0,"to":3}"#,
        r#"{"at":"n02.start","from":0,"to":1,"dur":0}"#,
    ] {
        let body = format!(r#"{line},"zoom":{z}"#);
        let errs = validate_with(&episode(&body), &validate_body).unwrap_err();
        assert!(
            errs.iter().any(|e| e.to_string().contains("zoom")),
            "{z}: {errs:?}"
        );
        assert!(
            fx(&body)
                .scene
                .err()
                .expect("prepare rejects it too")
                .to_string()
                .contains("zoom"),
            "{z}"
        );
    }
    let ok = format!(r#"{line},"zoom":{{"at":"n02.start","from":1,"to":2}}"#);
    assert!(validate_with(&episode(&ok), &validate_body).is_ok());
    let m = validate_with(&episode(r#""type":"share","source":"s","data":[{"label":"a","value":1}],"zoom":{"at":"n02.start","from":0,"to":0}"#), &validate_body).unwrap_err();
    assert!(m.iter().any(|e| e.to_string().contains("zoom")), "{m:?}");
}

#[test]
fn zoomed_line_and_bar_render_inside_plot() {
    let data: Vec<String> = (0..10)
        .map(|i| {
            format!(
                r#"{{"label":"{}","value":{}}}"#,
                2015 + i,
                30.0 + i as f32 * 0.6
            )
        })
        .collect();
    for ty in ["line", "bar"] {
        let f = fx(&format!(
            r#""type":"{ty}","unit":"%","source":"s","labels":{},"y_min":28,"data":[{}],"zoom":{{"at":"n02.start","from":6,"to":9,"dur":1.0}}"#,
            if ty == "line" {
                r#""all""#
            } else {
                r#""last""#
            },
            data.join(",")
        ));
        if ty == "bar" {
            assert!(f.scene.is_err(), "labels is only for line");
            let f = fx(&format!(
                r#""type":"bar","unit":"%","source":"s","y_min":28,"data":[{}],"zoom":{{"at":"n02.start","from":6,"to":9,"dur":1.0}}"#,
                data.join(",")
            ));
            check_zoom_frame(&f);
        } else {
            check_zoom_frame(&f);
        }
    }
}

fn check_zoom_frame(f: &Fx) {
    let (x0, x1) = (W as f32 * 0.08 - 20.0, W as f32 * 0.92 + 20.0);
    let before = f.logged(f.start("n02") - 0.1).1;
    let (pm, after) = f.logged(f.start("n02") + 1.5);
    let names = |log: &[vengine_core::TextBox]| {
        log[..log.len() - 1]
            .iter()
            .filter(|b| (b.px - 32.0).abs() < 0.5)
            .count()
    };
    assert_eq!(names(&before), 10, "{before:?}");
    assert_eq!(names(&after), 4, "{after:?}");
    for b in &after[..after.len() - 1] {
        assert!(
            b.x >= x0 - 1.0 && b.x + b.w <= x1 + 1.0,
            "text outside the zoomed area: {b:?}"
        );
    }
    let bg = rgb(f.theme.color.bg);
    for y in 100..H {
        for x in (0..(x0 as u32 - 2)).chain((x1 as u32 + 2)..W) {
            assert!(
                dist(px(&pm, x, y), bg) < 12,
                "drawn outside the axis area {x},{y}"
            );
        }
    }
}

const DIVERGE: &str = r##""type":"diverge","unit":"%","source":"S&P","highlight":"에너지",
    "data":[{"label":"기술","value":1.8},{"label":"금융","value":0.6},{"label":"부동산","value":0},
            {"label":"유틸리티","value":-0.9},{"label":"에너지","value":-2.1}]"##;

const UP: [u8; 3] = [0xD9, 0x48, 0x3B];
const DOWN: [u8; 3] = [0x3D, 0x7B, 0xD9];

/// Longest run of color c in the horizontal line y (x start, x end)
fn run_x(pm: &Pixmap, y: u32, c: [u8; 3]) -> Option<(u32, u32)> {
    let mut best: Option<(u32, u32)> = None;
    let mut cur: Option<(u32, u32)> = None;
    for x in 0..pm.width() {
        if dist(px(pm, x, y), c) < 24 {
            cur = Some(cur.map_or((x, x), |(a, _)| (a, x)));
            if best.is_none_or(|b| cur.unwrap().1 - cur.unwrap().0 > b.1 - b.0) {
                best = cur;
            }
        } else {
            cur = None;
        }
    }
    best
}

/// Middle y of the horizontal lines with color c
fn rows_of(pm: &Pixmap, c: [u8; 3]) -> Vec<u32> {
    let ys: Vec<u32> = (0..pm.height())
        .filter(|&y| run_x(pm, y, c).is_some_and(|(a, b)| b - a > 20))
        .collect();
    let mut groups: Vec<(u32, u32)> = Vec::new();
    for y in ys {
        match groups.last_mut() {
            Some(g) if g.1 + 1 == y => g.1 = y,
            _ => groups.push((y, y)),
        }
    }
    groups
        .into_iter()
        .filter(|g| g.1 - g.0 > 10)
        .map(|g| (g.0 + g.1) / 2)
        .collect()
}

#[test]
fn diverge_validation() {
    assert!(validate_with(&episode(DIVERGE), &validate_body).is_ok());
    assert!(
        fx(DIVERGE).scene.is_ok(),
        "{:?}",
        fx(DIVERGE).scene.err().map(|e| e.to_string())
    );
    let e = fx(r#""type":"bar","source":"s","data":[{"label":"a","value":-1}]"#)
        .scene
        .err()
        .expect("bar rejects negative values")
        .to_string();
    assert!(e.contains("at least 0"), "{e}");
    let rows: Vec<String> = (0..15)
        .map(|i| format!(r#"{{"label":"r{i}","value":{}}}"#, i as f32 - 7.0))
        .collect();
    let body = format!(
        r#""type":"diverge","source":"s","data":[{}]"#,
        rows.join(",")
    );
    let m = validate_with(&episode(&body), &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(m.contains("14"), "{m}");
    assert!(
        fx(&body)
            .scene
            .err()
            .expect("prepare rejects it too")
            .to_string()
            .contains("14")
    );
    let ok = format!(
        r#""type":"diverge","source":"s","data":[{}]"#,
        rows[..14].join(",")
    );
    assert!(validate_with(&episode(&ok), &validate_body).is_ok());
    let m = validate_with(
        &episode(r#""type":"diverge","source":"s","data":[]"#),
        &validate_body,
    )
    .unwrap_err();
    assert!(m.iter().any(|e| e.to_string().contains("data")), "{m:?}");
    for extra in [r#""up_color":"red""#, r##""down_color":"#12345""##] {
        let body = format!("{DIVERGE},{extra}");
        let m = validate_with(&episode(&body), &validate_body)
            .unwrap_err()
            .iter()
            .map(|e| e.to_string())
            .collect::<String>();
        assert!(m.contains("#RRGGBB"), "{extra}: {m}");
        assert!(
            fx(&body)
                .scene
                .err()
                .expect("prepare rejects it too")
                .to_string()
                .contains("#RRGGBB")
        );
    }
    assert!(
        validate_with(
            &episode(&format!(
                r##"{DIVERGE},"up_color":"#00AA00","down_color":"#AA0000""##
            )),
            &validate_body
        )
        .is_ok()
    );
    for key in ["up_color", "down_color"] {
        let body = format!(r##"{BAR},"{key}":"#00AA00""##);
        let m = validate_with(&episode(&body), &validate_body)
            .unwrap_err()
            .iter()
            .map(|e| e.to_string())
            .collect::<String>();
        assert!(m.contains(key) && m.contains("diverge"), "{m}");
    }
}

#[test]
fn diverge_signed_value_labels() {
    use vengine_chart::signed_label;
    assert_eq!(signed_label(1.8, "%"), "+1.8%");
    assert_eq!(signed_label(-2.1, "%"), "\u{2212}2.1%");
    assert_eq!(signed_label(0.0, "%"), "0%");
    assert_eq!(signed_label(-0.25, ""), "\u{2212}0.25");
    let t = Theme::default();
    let te = vengine_text::TextEngine::new(&[t.font.medium.clone(), t.font.bold.clone()]).unwrap();
    let l = te.layout(
        &[vengine_text::Run {
            text: signed_label(-2.1, "%"),
            color: [255; 4],
        }],
        32.0,
        vengine_text::Weight::Bold,
        1.0e6,
    );
    assert_eq!(l.missing_glyphs, 0);
}

#[test]
fn diverge_positive_red_right_negative_blue_left() {
    let f = fx(DIVERGE);
    let (pm, log) = f.logged(f.start("n02") + 2.0);
    let ups = rows_of(&pm, UP);
    let downs = rows_of(&pm, DOWN);
    assert_eq!(ups.len(), 2, "2 positive bars: {ups:?}");
    assert_eq!(downs.len(), 2, "2 negative bars: {downs:?}");
    assert!(ups[1] < downs[0], "{ups:?} {downs:?}");
    let (u0, u1) = run_x(&pm, ups[0], UP).unwrap();
    let (d0, d1) = run_x(&pm, downs[1], DOWN).unwrap();
    assert!(
        (u0 as i32 - d1 as i32).abs() <= 3,
        "the zero points do not match {u0} {d1}"
    );
    assert!(u1 > u0 + 100 && d0 + 100 < d1, "{u0}..{u1} {d0}..{d1}");
    let r = (u1 - u0) as f32 / (d1 - d0) as f32;
    assert!((r - 1.8 / 2.1).abs() < 0.03, "{r}");
    let (a, b) = run_x(&pm, ups[1], UP).unwrap();
    assert!(((b - a) as f32 / (u1 - u0) as f32 - 1.0 / 3.0).abs() < 0.03);
    assert_eq!(log.len(), 11, "{log:?}");
    for b in &log {
        assert!(b.px >= 28.0, "{b:?}");
        assert!(b.x >= 0.0 && b.x + b.w <= W as f32, "{b:?}");
    }
    for b in &log[..log.len() - 1] {
        assert!(
            b.y >= 0.0 && b.y + b.h <= (H - 220) as f32,
            "overlaps the subtitle band: {b:?}"
        );
    }
    let hl = rgb(f.theme.color.highlight);
    assert!(
        count(&pm, hl, 0, 0, u0, H - 220) > 50,
        "no highlighted name"
    );
}

#[test]
fn diverge_custom_colors_and_all_positive_zero_at_plot_left() {
    let body = r##""type":"diverge","unit":"%","source":"s","up_color":"#00AA00","down_color":"#AA00AA",
        "data":[{"label":"a","value":1},{"label":"b","value":2},{"label":"c","value":-1}]"##;
    let f = fx(body);
    let pm = f.at(f.start("n02") + 2.0);
    assert_eq!(rows_of(&pm, [0x00, 0xAA, 0x00]).len(), 2);
    assert_eq!(rows_of(&pm, [0xAA, 0x00, 0xAA]).len(), 1);
    assert_eq!(rows_of(&pm, UP).len(), 0);
    let pos = r#""type":"diverge","unit":"%","source":"s","data":[{"label":"가나다","value":1},{"label":"나","value":2}]"#;
    let f = fx(pos);
    let (pm, log) = f.logged(f.start("n02") + 2.0);
    let ys = rows_of(&pm, UP);
    assert_eq!(ys.len(), 2);
    let (a0, a1) = run_x(&pm, ys[0], UP).unwrap();
    let (b0, b1) = run_x(&pm, ys[1], UP).unwrap();
    assert!((a0 as i32 - b0 as i32).abs() <= 1, "{a0} {b0}");
    assert!((((b1 - b0) as f32) / ((a1 - a0) as f32) - 2.0).abs() < 0.05);
    let name_right = log[..log.len() - 1]
        .iter()
        .filter(|b| b.x + b.w < a0 as f32)
        .map(|b| b.x + b.w)
        .fold(0.0f32, f32::max);
    assert!(
        name_right > 0.0 && (a0 as f32 - name_right) < 60.0,
        "{name_right} {a0}"
    );
    let neg = r#""type":"diverge","unit":"%","source":"s","data":[{"label":"a","value":-1},{"label":"b","value":-2}]"#;
    let f = fx(neg);
    let pm = f.at(f.start("n02") + 2.0);
    let ys = rows_of(&pm, DOWN);
    assert_eq!(ys.len(), 2);
    let (_, a1) = run_x(&pm, ys[0], DOWN).unwrap();
    let (_, b1) = run_x(&pm, ys[1], DOWN).unwrap();
    assert!(
        (a1 as i32 - b1 as i32).abs() <= 1 && a1 > W * 3 / 4,
        "{a1} {b1}"
    );
}

#[test]
fn diverge_reveal_grows_rows_in_order() {
    let body = format!(
        r#"{DIVERGE},"reveal":[{{"at":"n01.start","upto":2}},{{"at":"n02.start","upto":5}}]"#
    );
    let f = fx(&body);
    let early = f.logged(f.start("n02") - 0.1);
    assert_eq!(rows_of(&early.0, UP).len(), 2);
    assert_eq!(rows_of(&early.0, DOWN).len(), 0);
    assert_eq!(early.1.len(), 5, "two rows × 2 + source");
    let mid = f.at(f.start("n02") + 0.15);
    let full = f.at(f.start("n02") + 2.0);
    let ys = rows_of(&full, DOWN);
    let len = |pm: &Pixmap| run_x(pm, ys[1], DOWN).map_or(0, |(a, b)| b - a);
    assert!(
        len(&mid) < len(&full) * 3 / 4,
        "{} {}",
        len(&mid),
        len(&full)
    );
}

#[test]
fn diverge_fourteen_rows_fit_both_frames() {
    let rows: Vec<String> = (0..14)
        .map(|i| {
            format!(
                r#"{{"label":"섹터{i}","value":{}}}"#,
                (i as f32 - 6.5) * 0.4
            )
        })
        .collect();
    let body = format!(
        r#""type":"diverge","unit":"%","source":"s","data":[{}]"#,
        rows.join(",")
    );
    let f = fx(&body);
    let (_, log) = f.logged(f.start("n02") + 2.0);
    assert_eq!(log.len(), 29);
    for b in &log[..28] {
        assert!(
            b.px >= 28.0 && b.y + b.h <= (H - 220) as f32 && b.x >= 0.0 && b.x + b.w <= W as f32,
            "{b:?}"
        );
    }
    for (i, a) in log.iter().enumerate() {
        for b in &log[i + 1..] {
            let overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
            assert!(!overlap, "{a:?} {b:?}");
        }
    }
}

/// Text boxes drawn on a portrait screen (1080×1920)
fn logged_tall(body: &str) -> Vec<vengine_core::TextBox> {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
    let ep = episode(body);
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let size = (1080u32, 1920u32);
    let mut sc = ChartScene::from_scene(&ep.scenes[0]).unwrap();
    sc.prepare(&PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    })
    .unwrap();
    let span = tl.scene_span(&ep.scenes[0]);
    let t = tl.lines[1].start + 2.0;
    let mut pm = Pixmap::new(size.0, size.1).unwrap();
    let mut log = Vec::new();
    sc.draw_logged(
        &mut pm,
        &DrawCtx {
            t,
            frame: 0,
            span,
            size,
            theme: &theme,
            timeline: &tl,
        },
        &mut log,
    );
    log
}

#[test]
fn source_sits_top_right_on_wide_and_bottom_left_on_tall() {
    let body = r#""type":"bar","unit":"%","source":"출처: Yahoo Finance(SPDR 섹터 ETF)","data":[{"label":"가","value":1},{"label":"나","value":2}]"#;
    let f = fx(body);
    let (_, log) = f.logged(f.start("n02") + 2.0);
    let src = log.last().unwrap();
    assert!(src.px >= 28.0, "{src:?}");
    assert!(src.y + src.h <= 100.0, "not at the top: {src:?}");
    let inset = W as f32 - 96.0 - (src.x + src.w);
    assert!((-2.0..24.0).contains(&inset), "not right-aligned: {src:?}");
    let log = logged_tall(body);
    let src = log.last().unwrap();
    assert!(
        src.x >= 79.0
            && src.x < 100.0
            && src.y > 1920.0 * 0.62 + 200.0
            && src.y + src.h <= 1920.0 - 79.0,
        "{src:?}"
    );
}

/// (image, text boxes) drawn at size
fn logged_at_size(body: &str, size: (u32, u32)) -> (Pixmap, Vec<vengine_core::TextBox>, Theme) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
    let ep = episode(body);
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = ChartScene::from_scene(&ep.scenes[0]).unwrap();
    sc.prepare(&PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    })
    .unwrap_or_else(|e| panic!("{body}: {e}"));
    let span = tl.scene_span(&ep.scenes[0]);
    let t = tl.lines[1].start + 2.0;
    let mut pm = Pixmap::new(size.0, size.1).unwrap();
    let mut log = Vec::new();
    sc.draw_logged(
        &mut pm,
        &DrawCtx {
            t,
            frame: 0,
            span,
            size,
            theme: &theme,
            timeline: &tl,
        },
        &mut log,
    );
    (pm, log, theme)
}

fn chart_bodies() -> Vec<String> {
    let data = r#""source":"출처 표기","unit":"%","data":[{"label":"가나다라마바","value":1},{"label":"나","value":2},{"label":"다라마바사아자차","value":3},{"label":"라","value":4}]"#;
    vec![
        format!(r#""type":"bar",{data}"#),
        format!(r#""type":"line","labels":"all",{data}"#),
        format!(r#""type":"share",{data}"#),
        format!(r#""type":"table",{data}"#),
        r#""type":"timeline","source":"기록","events":[
            {"date":"1997","label":"외환위기","at":"n01.start"},
            {"date":"2008","label":"금융위기","at":"n01.start+0.5"},
            {"date":"2020","label":"팬데믹","at":"n02.start"}]"#.to_string(),
        format!(r#""type":"hemicycle","center":"가결",{data}"#),
        format!(r#""type":"waffle","cols":5,{data}"#),
        format!(r#""type":"donut","center":"가결",{data}"#),
        r#""type":"diverge","source":"출처 표기","unit":"%","data":[{"label":"정보기술","value":1.8},{"label":"나","value":-2.1},{"label":"다라","value":0.4},{"label":"라","value":-0.3}]"#.to_string(),
    ]
}

/// The title is 64px bold at the top left, with the subtitle in small text below it. The plot area shrinks to below the title so that no text or graphics overlap.
#[test]
fn title_and_subtitle_sit_top_left_and_plot_shrinks_below() {
    for size in [(1920u32, 1080u32), (1080, 1920)] {
        let (w, h) = (size.0 as f32, size.1 as f32);
        for body in chart_bodies() {
            let body = format!(r#"{body},"title":"제목","subtitle":"12월 11일 종가 기준""#);
            let (pm, log, theme) = logged_at_size(&body, size);
            let title = log
                .iter()
                .find(|b| (b.px - 64.0).abs() < 0.5)
                .unwrap_or_else(|| panic!("no title {size:?} {body}"));
            let sub = log
                .iter()
                .find(|b| (b.px - 36.0).abs() < 0.5)
                .unwrap_or_else(|| panic!("no subtitle {size:?} {body}"));
            assert!(
                title.x >= 79.0 && title.x < w * 0.1 && title.y < h * 0.12,
                "{size:?} {title:?}"
            );
            assert!(
                sub.y >= title.y + title.h - 1.0 && (sub.x - title.x).abs() < 1.0,
                "{sub:?}"
            );
            let head_bottom = sub.y + sub.h;
            let wide = size.0 > size.1;
            for (i, b) in log.iter().enumerate() {
                if std::ptr::eq(b, title) || std::ptr::eq(b, sub) {
                    continue;
                }
                let is_source = i == log.len() - 1;
                if is_source && wide {
                    assert!(b.x > title.x + title.w, "{b:?} {title:?}");
                    continue;
                }
                assert!(
                    b.y >= head_bottom,
                    "{size:?} {body}: not below the title {b:?} (title ends at {head_bottom})"
                );
            }
            let bg = rgb(theme.color.bg);
            for y in 0..head_bottom as u32 {
                for x in (size.0 * 2 / 5)..(size.0 * 4 / 5) {
                    assert!(
                        dist(px(&pm, x, y), bg) < 12,
                        "{size:?} {body}: graphics in the title band {x},{y}"
                    );
                }
            }
        }
    }
}

#[test]
fn title_is_optional_and_must_be_text() {
    let m = validate_with(&episode(&format!(r#"{BAR},"title":3"#)), &validate_body);
    let _ = m;
    assert!(fx(&format!(r#"{BAR},"title":3"#)).scene.is_err());
    assert!(fx(&format!(r#"{BAR},"title":"제목만""#)).scene.is_ok());
}

#[test]
fn decimals_formats_fixed_digits_with_thousands_separators() {
    use vengine_chart::{format_value, signed_value};
    assert_eq!(format_value(1.0, None, false), "1");
    assert_eq!(format_value(0.80, None, false), "0.8");
    assert_eq!(format_value(7066.1699, None, true), "7,066.17");
    assert_eq!(format_value(7066.1699, Some(2), true), "7,066.17");
    assert_eq!(format_value(48993.8789, Some(0), true), "48,994");
    assert_eq!(format_value(1234567.5, Some(1), true), "1,234,567.5");
    assert_eq!(format_value(-2646.16, Some(2), true), "\u{2212}2,646.16");
    assert_eq!(format_value(4.879, Some(2), false), "4.88");
    assert_eq!(signed_value(1.0, "%", Some(2)), "+1.00%");
    assert_eq!(signed_value(-0.31, "%", Some(2)), "\u{2212}0.31%");
    assert_eq!(signed_value(-0.004, "bp", Some(2)), "0.00bp");
    assert_eq!(signed_value(1.0, "%", None), "+1%");
}

#[test]
fn decimals_validation() {
    for (body, ok) in [
        (format!(r#"{DIVERGE},"decimals":2"#), true),
        (format!(r#"{DIVERGE},"decimals":0"#), true),
        (format!(r#"{DIVERGE},"decimals":5"#), false),
        (format!(r#"{DIVERGE},"decimals":1.5"#), false),
        (format!(r#"{DIVERGE},"decimals":-1"#), false),
        (
            r#""type":"table","source":"s","decimals":2,"data":[{"label":"a","value":1}]"#
                .to_string(),
            true,
        ),
        (format!(r#"{BAR},"decimals":2"#), false),
    ] {
        let v = validate_with(&episode(&body), &validate_body);
        assert_eq!(v.is_ok(), ok, "{body}: {v:?}");
        assert_eq!(fx(&body).scene.is_ok(), ok, "prepare {body}");
        if !ok {
            let m = v
                .unwrap_err()
                .iter()
                .map(|e| e.to_string())
                .collect::<String>();
            assert!(m.contains("decimals"), "{m}");
        }
    }
}

const TILES: &str = r#""type":"tiles","source":"Yahoo Finance","decimals":2,"highlight":"나스닥",
    "data":[{"label":"S&P 500","value":7066.17,"change":0.28},{"label":"나스닥","value":23587.96,"change":1.09},
            {"label":"다우","value":48993.88,"change":-0.31},{"label":"러셀 2000","value":2646.16,"change":-0.26}]"#;

fn tiles_body(n: usize) -> String {
    let d: Vec<String> = (0..n)
        .map(|i| {
            format!(
                r#"{{"label":"지수{i}","value":{},"change":{}}}"#,
                1000.0 * (i + 1) as f64 + 0.5,
                if i % 2 == 0 { 0.5 } else { -0.5 }
            )
        })
        .collect();
    format!(r#""type":"tiles","source":"s","data":[{}]"#, d.join(","))
}

fn no_overlap(log: &[vengine_core::TextBox]) {
    for (i, a) in log.iter().enumerate() {
        for b in &log[i + 1..] {
            assert!(!vengine_core::boxes_overlap(a, b), "overlap {a:?} {b:?}");
        }
    }
}

#[test]
fn tiles_validation() {
    assert!(validate_with(&episode(TILES), &validate_body).is_ok());
    assert!(
        fx(TILES).scene.is_ok(),
        "{:?}",
        fx(TILES).scene.err().map(|e| e.to_string())
    );
    for (body, key) in [
        (tiles_body(7), "6"),
        (
            r#""type":"tiles","source":"s","data":[]"#.to_string(),
            "data",
        ),
        (
            format!(r#"{BAR},"data":[{{"label":"a","value":1,"change":0.5}}]"#).replace(
                r#","data":[{"label":"가","value":1},{"label":"나","value":2}]"#,
                "",
            ),
            "change",
        ),
        (format!(r#"{BAR},"change_unit":"%""#), "change_unit"),
        (format!(r#"{BAR},"arrows":true"#), "arrows"),
    ] {
        let m = validate_with(&episode(&body), &validate_body)
            .unwrap_err()
            .iter()
            .map(|e| e.to_string())
            .collect::<String>();
        assert!(m.contains(key), "{body}: {m}");
        assert!(fx(&body).scene.is_err(), "prepare rejects it too: {body}");
    }
    assert!(validate_with(&episode(&tiles_body(6)), &validate_body).is_ok());
    assert!(
        fx(r#""type":"tiles","source":"s","data":[{"label":"a","value":-3,"change":-1}]"#)
            .scene
            .is_ok()
    );
    let t = Theme::default();
    let te = vengine_text::TextEngine::new(&[t.font.medium.clone(), t.font.bold.clone()]).unwrap();
    let l = te.layout(
        &[vengine_text::Run {
            text: "▲ +0.28% ▼ \u{2212}0.31%".into(),
            color: [255; 4],
        }],
        40.0,
        vengine_text::Weight::Bold,
        1.0e6,
    );
    assert_eq!(l.missing_glyphs, 0);
}

#[test]
fn tiles_four_make_a_two_by_two_grid_with_colored_changes() {
    let f = fx(TILES);
    let (pm, log) = f.logged(f.start("n02") + 2.0);
    assert_eq!(
        log.len(),
        13,
        "4 tiles × (name, value, change) + source: {log:?}"
    );
    let tiles = &log[..12];
    for b in tiles {
        assert!(
            b.px >= 28.0 && b.x >= 0.0 && b.x + b.w <= W as f32 && b.y + b.h <= (H - 220) as f32,
            "{b:?}"
        );
    }
    no_overlap(&log);
    let maxpx = tiles.iter().map(|b| b.px).fold(0.0, f32::max);
    let values: Vec<_> = tiles
        .iter()
        .filter(|b| (b.px - maxpx).abs() < 0.5)
        .collect();
    assert_eq!(values.len(), 4);
    assert!(maxpx >= 64.0, "the value text is large: {maxpx}");
    let cx = |b: &vengine_core::TextBox| b.x + b.w / 2.0;
    let cy = |b: &vengine_core::TextBox| b.y + b.h / 2.0;
    assert!(
        (cy(values[0]) - cy(values[1])).abs() < 1.0 && (cy(values[2]) - cy(values[3])).abs() < 1.0
    );
    assert!(cy(values[2]) > cy(values[0]) + 100.0);
    assert!((cx(values[0]) - cx(values[2])).abs() < 1.0 && cx(values[1]) > cx(values[0]) + 300.0);
    assert!(((cx(values[0]) + cx(values[1])) / 2.0 - W as f32 / 2.0).abs() < 2.0);
    let change = |k: usize| &tiles[k * 3 + 2];
    let in_box = |b: &vengine_core::TextBox, c: [u8; 3]| {
        count(
            &pm,
            c,
            b.x as u32,
            b.y as u32,
            (b.x + b.w) as u32,
            (b.y + b.h) as u32,
        )
    };
    assert!(in_box(change(0), UP) > 30 && in_box(change(0), DOWN) == 0);
    assert!(in_box(change(2), DOWN) > 30 && in_box(change(2), UP) == 0);
    let hl = rgb(f.theme.color.highlight);
    let v = values[1];
    assert!(
        count(
            &pm,
            hl,
            (v.x - 80.0) as u32,
            (v.y - 200.0) as u32,
            (v.x + v.w + 80.0) as u32,
            (v.y + v.h + 200.0) as u32
        ) > 200,
        "highlight border"
    );
}

#[test]
fn tiles_reveal_per_tile() {
    let body = format!(
        r#"{TILES},"reveal":[{{"at":"n01.start","upto":2}},{{"at":"n02.start","upto":4}}]"#
    );
    let f = fx(&body);
    let (_, early) = f.logged(f.start("n02") - 0.1);
    assert_eq!(early.len(), 7, "2 tiles × 3 + source");
    let (_, late) = f.logged(f.start("n02") + 2.0);
    assert_eq!(late.len(), 13);
}

#[test]
fn tiles_fit_wide_and_tall_frames_for_one_to_six() {
    for n in 1..=6 {
        let body = tiles_body(n);
        for size in [(1920u32, 1080u32), (1080, 1920)] {
            let (_, log, _) = logged_at_size(&body, size);
            assert_eq!(log.len(), n * 3 + 1, "{n} {size:?}");
            no_overlap(&log);
            let (w, h) = (size.0 as f32, size.1 as f32);
            let limit = if w > h { h - 220.0 } else { h * 0.62 - 100.0 };
            let side = if w > h { 0.0 } else { 80.0 };
            for b in &log[..n * 3] {
                assert!(
                    b.px >= 28.0
                        && b.x >= side - 0.5
                        && b.x + b.w <= w - side + 0.5
                        && b.y + b.h <= limit,
                    "{n} {size:?} {b:?}"
                );
            }
        }
    }
}

#[test]
fn table_change_column_is_signed_and_colored() {
    let body = r#""type":"table","source":"Yahoo Finance","decimals":2,"change_unit":"%",
        "data":[{"label":"미 10년물 금리","value":4.88,"change":-0.4,"change_unit":"bp"},{"label":"달러 인덱스","value":105.81,"change":0.28},
                {"label":"WTI 유가","value":77.76,"change":0.73},{"label":"금","value":3726,"change":0}]"#;
    assert!(validate_with(&episode(body), &validate_body).is_ok());
    let f = fx(body);
    let (pm, log) = f.logged(f.start("n02") + 2.0);
    assert_eq!(
        log.len(),
        13,
        "4 rows × (name, value, change) + source: {log:?}"
    );
    no_overlap(&log);
    let rows: Vec<&[vengine_core::TextBox]> = log[..12].chunks(3).collect();
    let right = rows[0][2].x + rows[0][2].w;
    for r in &rows {
        let (name, value, change) = (&r[0], &r[1], &r[2]);
        assert!(
            name.x + name.w < value.x && value.x + value.w < change.x,
            "{r:?}"
        );
        assert!((change.x + change.w - right).abs() < 1.0);
        assert!(change.px >= 28.0 && change.y + change.h <= (H - 220) as f32);
    }
    assert!((rows[0][1].x + rows[0][1].w - (rows[1][1].x + rows[1][1].w)).abs() < 1.0);
    let in_box = |b: &vengine_core::TextBox, c: [u8; 3]| {
        count(
            &pm,
            c,
            b.x as u32,
            b.y as u32,
            (b.x + b.w) as u32,
            (b.y + b.h) as u32,
        )
    };
    assert!(
        in_box(&rows[0][2], DOWN) > 30 && in_box(&rows[0][2], UP) == 0,
        "falling is blue"
    );
    assert!(
        in_box(&rows[1][2], UP) > 30 && in_box(&rows[1][2], DOWN) == 0,
        "rising is red"
    );
    assert!(
        in_box(&rows[3][2], UP) == 0 && in_box(&rows[3][2], DOWN) == 0,
        "0 has the muted color"
    );
    let plain = fx(
        r#""type":"table","source":"s","data":[{"label":"a","value":1},{"label":"b","value":2}]"#,
    );
    assert_eq!(plain.logged(plain.start("n02") + 2.0).1.len(), 5);
    let custom = body.replace(
        r#""decimals":2"#,
        r##""decimals":2,"up_color":"#00AA00","down_color":"#AA00AA""##,
    );
    let f = fx(&custom);
    let (pm, log) = f.logged(f.start("n02") + 2.0);
    let b = &log[5];
    assert!(
        count(
            &pm,
            [0x00, 0xAA, 0x00],
            b.x as u32,
            b.y as u32,
            (b.x + b.w) as u32,
            (b.y + b.h) as u32
        ) > 30
    );
}

#[test]
fn diverge_few_rows_grow_up_to_cap_and_many_rows_stay() {
    let four = r#""type":"diverge","unit":"%","source":"s","decimals":2,
        "data":[{"label":"S&P 500","value":0.28},{"label":"나스닥","value":1.09},{"label":"다우","value":-0.31},{"label":"러셀 2000","value":-0.26}]"#;
    for size in [(1920u32, 1080u32), (1080, 1920)] {
        let (pm, log, _) = logged_at_size(four, size);
        let rows = log[..8]
            .chunks(2)
            .map(|r| r[0].y + r[0].h / 2.0)
            .collect::<Vec<_>>();
        let pitch = rows[1] - rows[0];
        let px = log[0].px;
        assert!(
            pitch > 72.0 * 1.2 && pitch <= 72.0 * 1.6 + 0.5,
            "{size:?} pitch {pitch}"
        );
        assert!(
            (px / 32.0 - pitch / 72.0).abs() < 0.02,
            "{size:?} px {px} pitch {pitch}"
        );
        no_overlap(&log);
        let limit = if size.0 > size.1 {
            size.1 as f32 - 220.0
        } else {
            size.1 as f32 * 0.62 - 100.0
        };
        for b in &log[..8] {
            assert!(
                b.y + b.h <= limit && b.x >= 0.0 && b.x + b.w <= size.0 as f32,
                "{size:?} {b:?}"
            );
        }
        let _ = pm;
    }
    let rows: Vec<String> = (0..14)
        .map(|i| {
            format!(
                r#"{{"label":"섹터{i}","value":{}}}"#,
                (i as f32 - 6.5) * 0.4
            )
        })
        .collect();
    let f = fx(&format!(
        r#""type":"diverge","unit":"%","source":"s","data":[{}]"#,
        rows.join(",")
    ));
    let (_, log) = f.logged(f.start("n02") + 2.0);
    assert!((log[0].px - 32.0).abs() < 0.01);
}

/// 10 points: they go up and down around the reference line 5.
const LINE_BASE: &str = r#""type":"line","unit":"","source":"s","y_min":0,"baseline":{"value":5,"label":"전일 종가"},
    "data":[{"label":"09:30","value":5},{"label":"a","value":6},{"label":"b","value":7},{"label":"c","value":6},{"label":"d","value":4},
            {"label":"e","value":3},{"label":"f","value":2},{"label":"g","value":4},{"label":"h","value":6},{"label":"16:00","value":8}]"#;

#[test]
fn baseline_validation() {
    assert!(validate_with(&episode(LINE_BASE), &validate_body).is_ok());
    assert!(
        fx(LINE_BASE).scene.is_ok(),
        "{:?}",
        fx(LINE_BASE).scene.err().map(|e| e.to_string())
    );
    for (body, key) in [
        (format!(r#"{BAR},"baseline":{{"value":1}}"#), "baseline"),
        (
            format!(r#"{BAR},"color_by_baseline":true"#),
            "color_by_baseline",
        ),
        (
            LINE_BASE.replace(
                r#""baseline":{"value":5,"label":"전일 종가"},"#,
                r#""color_by_baseline":true,"#,
            ),
            "color_by_baseline",
        ),
        (
            LINE_BASE.replace(
                r#""value":5,"label":"전일 종가""#,
                r#""value":-1,"label":"x""#,
            ),
            "baseline",
        ),
    ] {
        let m = validate_with(&episode(&body), &validate_body)
            .unwrap_err()
            .iter()
            .map(|e| e.to_string())
            .collect::<String>();
        assert!(m.contains(key), "{body}: {m}");
        assert!(fx(&body).scene.is_err(), "prepare rejects it too: {body}");
    }
}

#[test]
fn baseline_draws_dashed_reference_with_label_and_optional_side_colors() {
    let f = fx(LINE_BASE);
    let (pm, log) = f.logged(f.start("n02") + 2.0);
    let muted = rgb(f.theme.color.muted);
    let (x0, x1) = ((W as f32 * 0.08) as u32, (W as f32 * 0.92) as u32);
    let dashed_row = (0..H - 220).find(|&y| {
        let n = (x0..x1)
            .filter(|&x| dist(px(&pm, x, y), muted) < 30)
            .count();
        let frac = n as f32 / (x1 - x0) as f32;
        (0.3..0.85).contains(&frac)
    });
    let y = dashed_row.expect("no dashed reference line");
    let mut runs = 0;
    let mut prev = false;
    for x in x0..x1 {
        let on = dist(px(&pm, x, y), muted) < 30;
        if on && !prev {
            runs += 1;
        }
        prev = on;
    }
    assert!(runs >= 20, "{runs} dash segments");
    let label = log.iter().find(|b| {
        (b.x + b.w - x1 as f32).abs() < 2.0 && (b.y - y as f32).abs() < 80.0 && b.px >= 28.0
    });
    assert!(label.is_some(), "no reference line name: y={y} {log:?}");
    no_overlap(&log);
    assert_eq!(count(&pm, UP, 0, 0, W, H - 220), 0);
    let f = fx(&LINE_BASE.replace(r#""y_min":0,"#, r#""y_min":0,"color_by_baseline":true,"#));
    let pm = f.at(f.start("n02") + 2.0);
    let up = count(&pm, UP, 0, 0, W, y - 4);
    let up_below = count(&pm, UP, 0, y + 16, W, H - 220);
    let down = count(&pm, DOWN, 0, y + 4, W, H - 220);
    let down_above = count(&pm, DOWN, 0, 0, W, y - 16);
    assert!(up > 500 && down > 500, "y={y} {up} {down}");
    assert!(up_below < 20 && down_above < 20, "{up_below} {down_above}");
}

#[test]
fn baseline_above_max_extends_range_and_many_points_keep_small_dots() {
    let pts: Vec<String> = (0..78)
        .map(|i| {
            format!(
                r#"{{"label":"t{i}","value":{}}}"#,
                7000.0 + (i as f64 * 0.3).sin() * 20.0
            )
        })
        .collect();
    let body = format!(
        r#""type":"line","source":"s","y_min":6950,"x_every":12,"decimals":2,"baseline":{{"value":7046.57,"label":"전일 종가"}},"data":[{}]"#,
        pts.join(",")
    );
    let f = fx(&body);
    let (_, log) = f.logged(f.start("n02") + 2.0);
    let label = log.iter().find(|b| {
        b.px >= 28.0 && b.y < (H as f32 * 0.68) && (b.x + b.w - W as f32 * 0.92).abs() < 2.0
    });
    assert!(label.is_some(), "{log:?}");
    no_overlap(&log);
}

#[test]
fn change_decimals_override_per_chart_and_datum() {
    use vengine_chart::signed_value;
    let body = r#""type":"table","source":"s","decimals":2,"change_unit":"%","change_decimals":2,
        "data":[{"label":"금리","value":4.88,"change":-0.4,"change_unit":"bp","change_decimals":1},{"label":"달러","value":105.81,"change":0.28}]"#;
    assert!(validate_with(&episode(body), &validate_body).is_ok());
    assert!(fx(body).scene.is_ok());
    let bad = body.replace(r#""change_decimals":1"#, r#""change_decimals":7"#);
    assert!(
        validate_with(&episode(&bad), &validate_body)
            .unwrap_err()
            .iter()
            .any(|e| e.to_string().contains("change_decimals"))
    );
    let m = validate_with(
        &episode(&format!(r#"{BAR},"change_decimals":1"#)),
        &validate_body,
    )
    .unwrap_err();
    assert!(
        m.iter().any(|e| e.to_string().contains("change_decimals")),
        "{m:?}"
    );
    let f = fx(body);
    let (_, log) = f.logged(f.start("n02") + 2.0);
    let t = Theme::default();
    let te = vengine_text::TextEngine::new(&[t.font.medium.clone(), t.font.bold.clone()]).unwrap();
    let w = |s: &str| {
        te.layout(
            &[vengine_text::Run {
                text: s.into(),
                color: [255; 4],
            }],
            40.0,
            vengine_text::Weight::Bold,
            1.0e6,
        )
        .width
    };
    assert!(
        (log[2].w - w(&signed_value(-0.4, "bp", Some(1)))).abs() < 0.5,
        "{:?}",
        log[2]
    );
    assert!((log[5].w - w(&signed_value(0.28, "%", Some(2)))).abs() < 0.5);
}

/// Tile base: slightly brighter on a very dark background and darker on a medium-bright one (channel 라 #6E2F24), to raise the contrast of the change text.
#[test]
fn tile_panel_darkens_on_mid_tone_background() {
    for (bg, darker) in [
        ([0x6E, 0x2F, 0x24, 255], true),
        (Theme::default().color.bg, false),
    ] {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("audio")).unwrap();
        write_wav(&dir.path().join("audio/n01.wav"), 3.0);
        write_wav(&dir.path().join("audio/n02.wav"), 3.0);
        let ep = episode(&tiles_body(1));
        let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
        let mut theme = Theme::default();
        theme.color.bg = bg;
        let mut sc = ChartScene::from_scene(&ep.scenes[0]).unwrap();
        sc.prepare(&PrepareCtx {
            size: (W, H),
            theme: &theme,
            timeline: &tl,
            episode_dir: dir.path(),
        })
        .unwrap();
        let t = tl.lines[1].start + 2.0;
        let mut pm = Pixmap::new(W, H).unwrap();
        let mut log = Vec::new();
        sc.draw_logged(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span: tl.scene_span(&ep.scenes[0]),
                size: (W, H),
                theme: &theme,
                timeline: &tl,
            },
            &mut log,
        );
        let name = &log[0];
        let p = px(&pm, (name.x - 40.0) as u32, (name.y + 4.0) as u32);
        let sum = |c: [u8; 3]| c.iter().map(|v| *v as i32).sum::<i32>();
        let b = sum([bg[0], bg[1], bg[2]]);
        if darker {
            assert!(sum(p) < b - 20, "{p:?}")
        } else {
            assert!(sum(p) > b + 10, "{p:?}")
        }
    }
}

const RED_S: [u8; 3] = [0xE5, 0x48, 0x4D];
const BLUE_S: [u8; 3] = [0x3D, 0x7B, 0xD9];

fn series_body(extra: &str) -> String {
    format!(
        r##""type":"line","unit":"","source":"s","y_min":0,{extra}
          "series":[{{"name":"코스피","color":"#E5484D","data":[{{"label":"1월","value":2}},{{"label":"2월","value":3}},{{"label":"3월","value":4}},{{"label":"4월","value":3}}]}},
                    {{"name":"코스닥","color":"#3D7BD9","data":[{{"label":"1월","value":5}},{{"label":"2월","value":6}},{{"label":"3월","value":8}},{{"label":"4월","value":7}}]}}]"##
    )
}

#[test]
fn series_validation() {
    let bad = [
        (
            r#""type":"line","source":"s","series":[{"name":"a","data":[{"label":"x","value":1},{"label":"y","value":2}]},{"name":"b","data":[{"label":"x","value":1}]}]"#,
            "series[1]",
        ),
        (
            r#""type":"bar","source":"s","series":[{"name":"a","data":[{"label":"x","value":1}]}]"#,
            "only for line",
        ),
        (
            r#""type":"line","source":"s","data":[{"label":"x","value":1}],"series":[{"name":"a","data":[{"label":"x","value":1}]}]"#,
            "series",
        ),
        (r#""type":"line","source":"s","series":[]"#, "series"),
        (
            r#""type":"line","source":"s","series":[{"name":"a","color":"red","data":[{"label":"x","value":1}]}]"#,
            "color",
        ),
        (
            r#""type":"line","source":"s","series":[{"name":" ","data":[{"label":"x","value":1}]}]"#,
            "name",
        ),
        (
            r#""type":"line","source":"s","series":[{"name":"a","data":[{"label":"x","value":1}]},{"name":"b","data":[{"label":"z","value":1}]}]"#,
            "label",
        ),
    ];
    for (body, key) in bad {
        let m = validate_with(&episode(body), &validate_body)
            .unwrap_err()
            .iter()
            .map(|e| e.to_string())
            .collect::<String>();
        assert!(m.contains(key), "{body}: {m}");
        assert!(fx(body).scene.is_err(), "prepare rejects it too: {body}");
    }
    assert!(validate_with(&episode(&series_body("")), &validate_body).is_ok());
}

#[test]
fn series_draw_in_their_colors_with_legend_and_shared_scale() {
    let f = fx(&series_body(r#""labels":"all","#));
    let (pm, log) = f.logged(f.start("n02") + 2.0);
    assert!(count(&pm, RED_S, 0, 0, W, H) > 800, "red series");
    assert!(count(&pm, BLUE_S, 0, 0, W, H) > 800, "blue series");
    let legend: Vec<_> = log
        .iter()
        .filter(|b| b.px >= 28.0 && b.y < H as f32 * 0.3 && b.x < W as f32 * 0.6)
        .collect();
    assert!(legend.len() >= 2, "{log:?}");
    no_overlap(&log);
    let legend_bottom = legend.iter().map(|b| (b.y + b.h) as u32).max().unwrap();
    let top_of = |c: [u8; 3]| {
        (legend_bottom + 4..H)
            .find(|&y| (0..W).step_by(2).any(|x| dist(px(&pm, x, y), c) < 20))
            .unwrap()
    };
    assert!(
        top_of(BLUE_S) + 100 < top_of(RED_S),
        "{} {}",
        top_of(BLUE_S),
        top_of(RED_S)
    );
}

#[test]
fn series_at_reveals_a_series_later() {
    let body = series_body("").replace(
        r#"{"name":"코스닥","#,
        r#"{"name":"코스닥","at":"n02.start","#,
    );
    let f = fx(&body);
    let early = f.at(f.start("n01") + 2.0);
    assert!(count(&early, RED_S, 0, 0, W, H) > 800);
    assert!(
        count(&early, BLUE_S, 0, 200, W, H) < 50,
        "no second series before n02"
    );
    let late = f.at(f.start("n02") + 2.0);
    assert!(count(&late, BLUE_S, 0, 200, W, H) > 800);
}

const ANNOTS: &str = r#""annotations":[
    {"type":"event","label":"2월","text":"금리 인하","at":"n02.start"},
    {"type":"delta","from":"1월","to":"3월","text":"+2","at":"n02.start"},
    {"type":"badge","target":"4월","text":"최근","at":"n02.start"}],"#;

#[test]
fn annotations_validation() {
    let bad = [
        (
            r#""type":"donut","source":"s","data":[{"label":"x","value":1}],"annotations":[{"type":"badge","target":"x","text":"t","at":0}]"#,
            "line and bar",
        ),
        (
            r#""type":"bar","source":"s","data":[{"label":"x","value":1}],"annotations":[{"type":"arrow","target":"x","text":"t","at":0}]"#,
            "annotations[0]",
        ),
        (
            r#""type":"bar","source":"s","data":[{"label":"x","value":1}],"annotations":[{"type":"badge","target":"없음","text":"t","at":0}]"#,
            "없음",
        ),
        (
            r#""type":"bar","source":"s","data":[{"label":"x","value":1},{"label":"y","value":2}],"annotations":[{"type":"delta","from":"x","to":"x","text":"t","at":0}]"#,
            "annotations[0]",
        ),
        (
            r#""type":"bar","source":"s","data":[{"label":"x","value":1}],"annotations":[{"type":"event","label":"x","text":" ","at":0}]"#,
            "text",
        ),
        (
            r#""type":"bar","source":"s","data":[{"label":"x","value":1}],"annotations":[{"type":"badge","target":"x","text":"t"}]"#,
            "at",
        ),
        (
            r#""type":"bar","source":"s","data":[{"label":"x","value":1}],"annotations":[{"type":"badge","target":"x","text":"t","at":0,"series":1}]"#,
            "series",
        ),
    ];
    for (body, key) in bad {
        let m = validate_with(&episode(body), &validate_body)
            .unwrap_err()
            .iter()
            .map(|e| e.to_string())
            .collect::<String>();
        assert!(m.contains(key), "{body}: {m}");
        assert!(fx(body).scene.is_err(), "prepare rejects it too: {body}");
    }
}

/// Annotation text boxes: 28px or more, inside the plot area (x0..x1 horizontally, above the top of the screen and the subtitle band), and no overlap with each other or other text. None before at.
fn check_annotations(body: &str, size: (u32, u32)) {
    let (_, before, _) = logged_at_size_t(body, size, false);
    let (_, after, _) = logged_at_size_t(body, size, true);
    assert_eq!(
        after.len(),
        before.len() + 3,
        "the 3 annotation texts appear at at: {after:?}"
    );
    let (w, h) = (size.0 as f32, size.1 as f32);
    let (x0, x1) = if w < h {
        (80.0, w - 80.0)
    } else {
        (w * 0.08, w * 0.92)
    };
    let new: Vec<_> = after
        .iter()
        .filter(|a| {
            !before
                .iter()
                .any(|b| b.x == a.x && b.y == a.y && b.w == a.w)
        })
        .collect();
    assert_eq!(new.len(), 3, "{new:?}");
    for b in &new {
        assert!(b.px >= 28.0, "{b:?}");
        assert!(
            b.x >= x0 - 1.0 && b.x + b.w <= x1 + 1.0,
            "outside the plot area to the left or right: {b:?}"
        );
        assert!(
            b.y >= 0.0 && b.y + b.h <= if w < h { h * 0.6 } else { h - 250.0 },
            "outside the area above or below: {b:?}"
        );
    }
    no_overlap(&after);
}

/// Image and text boxes before at (around the end of n01) or after it (n02 + 2 seconds)
fn logged_at_size_t(
    body: &str,
    size: (u32, u32),
    late: bool,
) -> (Pixmap, Vec<vengine_core::TextBox>, Theme) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
    let ep = episode(body);
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = ChartScene::from_scene(&ep.scenes[0]).unwrap();
    sc.prepare(&PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    })
    .unwrap_or_else(|e| panic!("{body}: {e}"));
    let span = tl.scene_span(&ep.scenes[0]);
    let t = if late {
        tl.lines[1].start + 2.0
    } else {
        tl.lines[0].end
    };
    let mut pm = Pixmap::new(size.0, size.1).unwrap();
    let mut log = Vec::new();
    sc.draw_logged(
        &mut pm,
        &DrawCtx {
            t,
            frame: 0,
            span,
            size,
            theme: &theme,
            timeline: &tl,
        },
        &mut log,
    );
    (pm, log, theme)
}

#[test]
fn line_annotations_event_delta_badge_inside_plot() {
    let body = series_body(ANNOTS);
    check_annotations(&body, (W, H));
    check_annotations(&body, (1080, 1920));
    let (pm, _, theme) = logged_at_size_t(&body, (W, H), true);
    let muted = rgb(theme.color.muted);
    let xs: Vec<u32> = (0..W)
        .filter(|&x| {
            (200..H - 300)
                .filter(|&y| dist(px(&pm, x, y), muted) < 30)
                .count()
                > 150
        })
        .collect();
    assert!(!xs.is_empty(), "no vertical dashed line");
}

#[test]
fn bar_annotations_event_delta_badge_inside_plot() {
    let body = format!(
        r#""type":"bar","unit":"%","source":"s",{ANNOTS} "data":[{{"label":"1월","value":2}},{{"label":"2월","value":3}},{{"label":"3월","value":4}},{{"label":"4월","value":3}}]"#
    );
    check_annotations(&body, (W, H));
    check_annotations(&body, (1080, 1920));
}

fn frame_hash(pm: &Pixmap) -> u64 {
    pm.data().iter().fold(0xcbf29ce484222325u64, |h, b| {
        (h ^ *b as u64).wrapping_mul(0x100000001b3)
    })
}

const SCALE_LINE: &str = r##""type":"scale","source":"예시","title":"회수 기간","min":0,"max":10,"value":4.1,"unit":"년","segments":[{"from":0,"to":5,"color":"#6FCBB0"},{"from":5,"to":10,"color":"#D89564"}]"##;

fn has_color(
    pm: &Pixmap,
    x: std::ops::Range<u32>,
    y: std::ops::Range<u32>,
    color: [u8; 3],
) -> bool {
    y.clone()
        .any(|yy| x.clone().any(|xx| dist(px(pm, xx, yy), color) <= 12))
}

#[test]
fn scale_line_default_unchanged() {
    let f = fx(SCALE_LINE);
    let hashes = [f.at(f.start("n01") + 0.2), f.at(f.start("n01") + 2.5)].map(|pm| frame_hash(&pm));
    assert_eq!(
        hashes, SCALE_LINE_HASHES,
        "the frame of a scale without shape changed"
    );
}
const SCALE_LINE_HASHES: [u64; 2] = [16252259352881555964, 4831603064165728570];

#[test]
fn arc_needle_moves_toward_value() {
    let f = fx(
        r#""type":"scale","source":"예시","shape":"arc","min":0,"max":100,"from":0,"value":100,"unit":"점""#,
    );
    let hi = Theme::default().color.highlight;
    let hi = [hi[0], hi[1], hi[2]];
    let end = f.at(f.start("n01") + 2.5);
    let right = has_color(&end, 1200..1700, 300..1000, hi);
    let left = has_color(&end, 220..720, 300..1000, hi);
    assert!(
        right,
        "the needle must be visible on the right in the last frame"
    );
    assert!(
        !left,
        "there must be no accent color on the left in the last frame"
    );
    let begin = f.at(f.tl.scene_span(&f.ep.scenes[0]).0);
    assert!(
        has_color(&begin, 220..720, 300..1000, hi) || has_color(&begin, 720..1200, 300..1000, hi),
        "points to the min side (left) at the start"
    );
    assert!(!has_color(&begin, 1200..1700, 300..1000, hi));
}

#[test]
fn clock_parses_hhmm_and_rejects_bad() {
    let ok = |body: &str| {
        validate_body(
            "chart",
            &serde_json::from_str(&format!("{{{body}}}")).unwrap(),
        )
        .is_empty()
    };
    assert!(ok(
        r#""type":"scale","source":"예시","shape":"clock","from":"09:00","to":"15:30""#
    ));
    assert!(!ok(
        r#""type":"scale","source":"예시","shape":"clock","from":"25:00","to":"15:30""#
    ));
    assert!(!ok(
        r#""type":"scale","source":"예시","shape":"clock","from":"9시","to":"15:30""#
    ));
    assert!(!ok(
        r#""type":"scale","source":"예시","shape":"clock","from":"09:00""#
    ));
    assert!(!ok(
        r#""type":"scale","source":"예시","shape":"line","value":3,"from":"09:00""#
    ));
    assert!(!ok(
        r#""type":"scale","source":"예시","shape":"ring","value":3"#
    ));
    assert!(!ok(
        r#""type":"scale","source":"예시","shape":"arc","orient":"vertical","value":3"#
    ));
    assert!(!ok(
        r#""type":"scale","source":"예시","orient":"diagonal","value":3"#
    ));
    let f = fx(r#""type":"scale","source":"예시","shape":"clock","from":"09:00","to":"15:30""#);
    assert!(f.scene.is_ok());
}

#[test]
fn clock_hands_turn_by_the_elapsed_time() {
    let f = fx(r#""type":"scale","source":"예시","shape":"clock","from":"09:00","to":"12:00""#);
    let a = f.at(f.start("n01") + 0.1);
    let b = f.at(f.start("n01") + 5.9);
    assert_ne!(frame_hash(&a), frame_hash(&b));
}

#[test]
fn vertical_scale_fits_tall() {
    let body = r#""type":"scale","source":"예시","title":"금리와 물가","orient":"vertical","min":0,"max":6,"unit":"%","markers":[{"label":"금리","from":2,"value":3.5,"at":"n01.start+0.2"},{"label":"물가","from":5,"value":2.5,"at":"n01.start+0.4"}]"#;
    let f = fx_sized(body, &[], (1080, 1920));
    let hi = Theme::default().color.highlight;
    let hi = [hi[0], hi[1], hi[2]];
    for t in [0.0, 1.0, 2.5, 5.0] {
        let pm = f.at(f.start("n01") + t);
        assert!(
            !has_color(&pm, 0..1080, 1700..1920, hi),
            "a marker is inside the bottom 220px (t={t})"
        );
        assert!(
            !has_color(&pm, 0..1080, 1056..1344, hi),
            "a marker is inside the subtitle band (55–70% of the height) (t={t})"
        );
    }
    let pm = f.at(f.start("n01") + 5.0);
    assert!(
        has_color(&pm, 0..1080, 300..1700, hi),
        "the marker must be visible"
    );
}

#[test]
fn markers_conflict_with_single_marker() {
    let ok = |body: &str| {
        validate_body(
            "chart",
            &serde_json::from_str(&format!("{{{body}}}")).unwrap(),
        )
        .is_empty()
    };
    let m = r#""markers":[{"label":"가","value":3}]"#;
    assert!(ok(&format!(r#""type":"scale","source":"예시",{m}"#)));
    assert!(!ok(&format!(
        r#""type":"scale","source":"예시","value":3,{m}"#
    )));
    assert!(!ok(&format!(
        r#""type":"scale","source":"예시","from":1,{m}"#
    )));
    assert!(!ok(r#""type":"scale","source":"예시","markers":[]"#));
    assert!(!ok(
        r#""type":"scale","source":"예시","markers":[{"label":"","value":3}]"#
    ));
    assert!(!ok(
        r#""type":"scale","source":"예시","markers":[{"label":"가","value":300}]"#
    ));
    assert!(!ok(&format!(
        r#""type":"scale","source":"예시","shape":"arc",{m}"#
    )));
    let five: Vec<String> = (0..5)
        .map(|i| format!(r#"{{"label":"{i}","value":3}}"#))
        .collect();
    assert!(!ok(&format!(
        r#""type":"scale","source":"예시","markers":[{}]"#,
        five.join(",")
    )));
}

#[test]
fn arc_and_clock_stay_above_caption_band() {
    let bodies = [
        r#""type":"scale","source":"예시","shape":"arc","title":"지수","subtitle":"부제","min":0,"max":100,"value":100"#,
        r#""type":"scale","source":"예시","shape":"clock","title":"시간","subtitle":"부제","from":"09:00","to":"15:30""#,
    ];
    for body in bodies {
        let f = fx_sized(body, &[], (1080, 1920));
        let pm = f.at(f.tl.scene_span(&f.ep.scenes[0]).0 + 2.5);
        let bg = px(&pm, 5, 1200);
        let busy = (1056..1344u32).any(|y| (0..1080u32).any(|x| dist(px(&pm, x, y), bg) > 30));
        assert!(
            !busy,
            "graphics inside the 9:16 subtitle band (55–70% of the height): {body}"
        );
    }
}

const RED: [u8; 3] = [0xCC, 0x33, 0x33];

/// Bounding box of the pixels close to color c (x0, y0, x1, y1, ends included). Searches only inside the area.
fn bbox(pm: &Pixmap, c: [u8; 3], area: (u32, u32, u32, u32)) -> Option<(u32, u32, u32, u32)> {
    let mut out: Option<(u32, u32, u32, u32)> = None;
    for y in area.1..area.3 {
        for x in area.0..area.2 {
            if dist(px(pm, x, y), c) < 24 {
                out = Some(match out {
                    None => (x, y, x, y),
                    Some((a, b, c2, d)) => (a.min(x), b.min(y), c2.max(x), d.max(y)),
                });
            }
        }
    }
    out
}

fn moves_body(extra: &str) -> String {
    format!(
        r##""type":"waffle","source":"예시","cols":5,"data":[{{"label":"A","value":10,"color":"#CC3333"}},{{"label":"B","value":10,"empty":true,"color":"#3366CC"}}]{}"##,
        if extra.is_empty() {
            String::new()
        } else {
            format!(",{extra}")
        }
    )
}

/// Cell size and top left of the 5-column, 4-row grid (worked out from the box of group A: the top two rows = A)
fn grid_of(f: &Fx) -> (f32, f32, f32) {
    let before = f.at(0.5 + f.start("n01"));
    let (x0, y0, x1, _) = bbox(&before, RED, (0, 0, 1300, H)).expect("no group A");
    let cell = ((x1 - x0) as f32 + 4.0) / 5.0;
    (x0 as f32, y0 as f32, cell)
}

fn center_of(g: (f32, f32, f32), col: usize, row: usize) -> (u32, u32) {
    let (x0, y0, c) = g;
    (
        (x0 + col as f32 * c + (c - 4.0) / 2.0) as u32,
        (y0 + row as f32 * c + (c - 4.0) / 2.0) as u32,
    )
}

#[test]
fn moves_fill_empty_group() {
    let f = fx(&moves_body(
        r#""moves":[{"from":"A","n":4,"to":"B","at":1}]"#,
    ));
    let g = grid_of(&f);
    let end = f.at(4.0);
    let is_red = |col, row| {
        let (x, y) = center_of(g, col, row);
        dist(px(&end, x, y), RED) < 24
    };
    for col in 0..4 {
        assert!(
            is_red(col, 2),
            "cell {col} of the first 4 of B does not have the color of A"
        );
    }
    assert!(!is_red(4, 2));
    assert!(!is_red(0, 3));
    assert!(is_red(0, 1));
    for col in 1..5 {
        assert!(
            !is_red(col, 1),
            "the place of cell {col} of the last 4 of A is not empty"
        );
    }
}

#[test]
fn moves_start_after_at_with_stagger() {
    let f = fx(&moves_body(
        r#""moves":[{"from":"A","n":4,"to":"B","at":1}]"#,
    ));
    let g = grid_of(&f);
    let (x, y) = center_of(g, 4, 1);
    assert!(dist(px(&f.at(0.9), x, y), RED) < 24, "in place before at");
    let (bx, by) = center_of(g, 3, 2);
    assert!(
        dist(px(&f.at(1.15), bx, by), RED) >= 24,
        "the last cell arrived too early"
    );
}

#[test]
fn moves_too_many_rejected() {
    let f = fx(&moves_body(
        r#""moves":[{"from":"A","n":11,"to":"B","at":1}]"#,
    ));
    let e = f.scene.err().expect("an error is expected").to_string();
    assert!(
        e.contains("moves[0]: 11 cells to move is more than the 10 empty cells of the target"),
        "{e}"
    );
    let e = fx(&moves_body(r#""moves":[{"from":"B","to":"A","at":1}]"#))
        .scene
        .err()
        .unwrap()
        .to_string();
    assert!(e.contains("moves[0]") && e.contains("empty"), "{e}");
    let ep = episode(&moves_body(
        r#""moves":[{"from":"A","n":11,"to":"B","at":1}]"#,
    ));
    let m = validate_with(&ep, &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(
        m.contains("more than the 10 empty cells of the target"),
        "{m}"
    );
}

#[test]
fn moves_reject_unknown_and_misplaced() {
    let m = |extra: &str| {
        fx(&moves_body(extra))
            .scene
            .err()
            .map(|e| e.to_string())
            .unwrap_or_default()
    };
    assert!(m(r#""moves":[{"from":"Z","to":"B","at":1}]"#).contains("no group has this label"));
    assert!(m(r#""moves":[]"#).contains("1 to 8 entries"));
    assert!(
        m(r#""moves":[{"from":"A","to":{"x":0.8,"y":0.5,"w":0.5,"h":0.2},"at":1}]"#)
            .contains("inside the screen")
    );
    assert!(m(r#""moves":[{"from":"A","to":"scatter","at":1,"dur":0}]"#).contains("dur"));
    assert!(
        m(r#""layout":"disc","moves":[{"from":"A","to":"scatter","at":1}]"#)
            .contains("only for a grid waffle")
    );
    let bar = fx(
        r#""type":"bar","source":"x","data":[{"label":"a","value":1}],"moves":[{"from":"a","to":"scatter","at":1}]"#,
    );
    assert!(
        bar.scene
            .err()
            .unwrap()
            .to_string()
            .contains("only for waffle")
    );
}

#[test]
fn moves_reveal_requires_group_shown() {
    let body = r##""type":"waffle","source":"예시","cols":5,"data":[{"label":"A","value":10,"color":"#CC3333"},{"label":"B","value":10,"empty":true}],
        "reveal":[{"at":"n01.start","upto":1},{"at":"n02.start","upto":2}],"moves":[{"from":"A","n":4,"to":"B","at":0.1}]"##;
    let e = fx(body)
        .scene
        .err()
        .expect("an error is expected")
        .to_string();
    assert!(
        e.contains("moves[0]") && e.contains("has fully appeared"),
        "{e}"
    );
    let ok = body.replace(r#""at":0.1"#, r#""at":"n02.start""#);
    assert!(fx(&ok).scene.is_ok());
}

#[test]
fn moves_to_box_stacks() {
    let body = r##""type":"waffle","source":"예시","cols":10,"data":[{"label":"A","value":40,"color":"#CC3333"},{"label":"B","value":40,"color":"#3366CC"}],
        "moves":[{"from":"A","n":4,"to":{"x":0.7,"y":0.62,"w":0.25,"h":0.28},"at":1}]"##;
    let f = fx(body);
    let before = f.at(0.5 + f.start("n01"));
    let (ax0, _, ax1, _) = bbox(&before, RED, (0, 0, 1300, H)).unwrap();
    let cell = ((ax1 - ax0) as f32 + 4.0) / 10.0;
    let area = (1344u32, 670u32, 1824u32, 972u32);
    assert!(
        bbox(&before, RED, area).is_none(),
        "there are cells in the box before the move"
    );
    let end = f.at(4.0);
    let (x0, y0, x1, y1) = bbox(&end, RED, (1344, 600, 1900, 1000)).expect("no cells in the box");
    assert!(
        ((y1 - y0) as f32) < cell,
        "not in one row {y0}..{y1} cell {cell}"
    );
    assert!(((x1 - x0) as f32) > cell * 3.0, "{x0}..{x1}");
    let bottom = 0.62 * H as f32 + 0.28 * H as f32;
    assert!(
        (y1 as f32) < bottom && (y1 as f32) > bottom - cell * 0.5,
        "{y1} / {bottom}"
    );
}

/// Two moves to the same box stack one after the other without overlapping.
#[test]
fn moves_to_same_box_do_not_overlap() {
    let body = r##""type":"waffle","source":"예시","cols":10,"data":[{"label":"A","value":40,"color":"#CC3333"},{"label":"B","value":40,"color":"#3366CC"}],
        "moves":[{"from":"A","n":2,"to":{"x":0.7,"y":0.62,"w":0.25,"h":0.28},"at":1},{"from":"B","n":2,"to":{"x":0.7,"y":0.62,"w":0.25,"h":0.28},"at":2}]"##;
    let end = fx(body).at(4.5);
    let area = (1344, 600, 1900, 1000);
    let a = bbox(&end, RED, area).expect("the cells of the first move are hidden");
    let b = bbox(&end, [0x33, 0x66, 0xCC], area).expect("no cells from the second move");
    assert!(b.0 > a.2, "cells overlap: {a:?} {b:?}");
}

/// moves also applies to groups read from data_file, and a wrong group name is an error.
#[test]
fn moves_work_with_data_file() {
    let csv: &[(&str, &str)] = &[("data.csv", "label,value\nA,10\nB,10\n")];
    let body = |from: &str, mv: bool| {
        let mv = if mv {
            format!(r#","moves":[{{"from":"{from}","n":4,"to":"scatter","at":1}}]"#)
        } else {
            String::new()
        };
        format!(r#""type":"waffle","source":"예시","cols":5,"data_file":"data.csv"{mv}"#)
    };
    let (moved, still) = (
        fx_with(&body("A", true), csv),
        fx_with(&body("A", false), csv),
    );
    assert!(moved.scene.is_ok());
    assert_ne!(
        frame_hash(&moved.at(4.0)),
        frame_hash(&still.at(4.0)),
        "moves was ignored"
    );
    let e = fx_with(&body("Z", true), csv)
        .scene
        .err()
        .expect("an error is expected")
        .to_string();
    assert!(e.contains("no group has this label"), "{e}");
}

#[test]
fn moves_scatter_is_deterministic() {
    let body = moves_body(r#""moves":[{"from":"A","n":4,"to":"scatter","at":1}]"#);
    let (a, b) = (fx(&body), fx(&body));
    let t = 1.3;
    assert_eq!(
        frame_hash(&a.at(t)),
        frame_hash(&b.at(t)),
        "the frames differ for the same input"
    );
    assert_ne!(
        frame_hash(&a.at(t)),
        frame_hash(&a.at(0.5)),
        "the frame did not change while scattering"
    );
    let g = grid_of(&a);
    let end = a.at(4.0);
    for col in 1..5 {
        let (x, y) = center_of(g, col, 1);
        assert!(dist(px(&end, x, y), RED) >= 24);
    }
}

#[test]
fn moves_word_ref_resolves() {
    let dir = tempfile::tempdir().unwrap();
    let audio = dir.path().join("audio");
    std::fs::create_dir_all(&audio).unwrap();
    write_wav(&audio.join("n01.wav"), 6.0);
    std::fs::write(
        audio.join("n01.words.json"),
        r#"{"id":"n01","words":[{"text":"점이","start":0.0,"end":0.5},{"text":"옮겨","start":2.0,"end":2.5},{"text":"갑니다","start":3.0,"end":3.5}]}"#,
    )
    .unwrap();
    let body = moves_body(r#""moves":[{"from":"A","n":4,"to":"B","at":"n01@옮겨"}]"#);
    let ep: Episode = serde_json::from_str(&format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},"lines":[{{"id":"n01","narration":"점이 옮겨 갑니다"}}],
          "scenes":[{{"kind":"chart","lines":["n01"],{body}}}]}}"#
    ))
    .unwrap();
    assert!(validate_with(&ep, &validate_body).is_ok());
    let tl = Timeline::build(&ep, &audio).unwrap();
    let theme = Theme::default();
    let mut sc = ChartScene::from_scene(&ep.scenes[0]).unwrap();
    sc.prepare(&PrepareCtx {
        size: (W, H),
        theme: &theme,
        timeline: &tl,
        episode_dir: dir.path(),
    })
    .unwrap();
    let span = tl.scene_span(&ep.scenes[0]);
    let start = tl.lines[0].start;
    let draw = |t: f32| {
        let mut pm = Pixmap::new(W, H).unwrap();
        sc.draw(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span,
                size: (W, H),
                theme: &theme,
                timeline: &tl,
            },
        );
        pm
    };
    let at = tl.resolve(&serde_json::from_str::<vengine_core::TimeRef>(r#""n01@옮겨""#).unwrap());
    assert!(at > start + 0.3 && at < tl.lines[0].end, "{at}");
    let (before, after) = (draw(at - 0.1), draw(at + 1.2 + 0.3));
    let a_bottom = bbox(&before, RED, (0, 0, 1300, H)).unwrap().3;
    let in_b = |pm: &Pixmap| bbox(pm, RED, (0, a_bottom + 10, 1300, H)).is_some();
    assert!(!in_b(&before));
    assert!(in_b(&after));
}

#[test]
fn waffle_without_moves_unchanged() {
    let f = fx(&moves_body(""));
    let hashes = [f.at(0.25), f.at(f.start("n02") + 1.0)].map(|pm| frame_hash(&pm));
    assert_eq!(
        hashes, WAFFLE_PLAIN_HASHES,
        "the frame of a waffle without moves changed"
    );
}
const WAFFLE_PLAIN_HASHES: [u64; 2] = [2345510544197755779, 6141950991909779432];

/// Charts that draw their source separately (scales, bubbles, small multiples) also keep the minimum font size (28px).
#[test]
fn source_text_is_at_least_28px_in_extra_charts() {
    for body in [
        SCALE_LINE.to_string(),
        r#""type":"scale","source":"예시","orient":"vertical","min":0,"max":6,"markers":[{"label":"가","value":3}]"#.to_string(),
        r#""type":"bubble","source":"예시","data":[{"label":"가","value":2},{"label":"나","value":1}]"#.to_string(),
        r#""type":"slope","source":"예시","data":[{"label":"가","before":2,"after":3},{"label":"나","before":1,"after":2}]"#.to_string(),
    ] {
        let f = fx(&body);
        let (_, log) = f.logged(f.start("n02") + 2.0);
        let src = log.iter().find(|b| b.y < 80.0 && b.x > W as f32 * 0.5).unwrap_or_else(|| panic!("no source text: {body} {log:?}"));
        assert!(src.px >= 28.0, "{body}: {src:?}");
    }
}

/// Text of the vertical ladder: ticks 36px, names 48px. Even while moving, the decimals of the value follow the start and end values.
#[test]
fn vertical_scale_text_is_large_and_keeps_decimals() {
    let body = |v: &str| {
        format!(
            r#""type":"scale","source":"예시","orient":"vertical","min":1820,"max":1860,"unit":"원","markers":[{{"label":"지난주","from":1852.2,"value":{v},"at":"n01.start","dur":2}}]"#
        )
    };
    let f = fx(&body("1833.5"));
    let (_, moving) = f.logged(f.start("n01") + 1.03);
    let (_, done) = f.logged(f.start("n01") + 3.0);
    let label = |log: &[vengine_core::TextBox]| {
        log.iter()
            .find(|b| (b.px - 48.0).abs() < 0.1)
            .map(|b| b.w)
            .expect("48px name")
    };
    assert!(
        done.iter().filter(|b| (b.px - 36.0).abs() < 0.1).count() == 5,
        "{done:?}"
    );
    const MAX_LABEL_WIDTH_CHANGE_PX: f32 = 20.0;
    assert!(
        (label(&moving) - label(&done)).abs() < MAX_LABEL_WIDTH_CHANGE_PX,
        "{} {}",
        label(&moving),
        label(&done)
    );
}

/// The legend of a landscape grid is 44px. When a long name would push the grid away, and on portrait screens, it stays 32px.
#[test]
fn wide_waffle_legend_is_large_unless_it_squeezes_the_grid() {
    let body = |name: &str| {
        format!(
            r#""type":"waffle","source":"예시","cols":10,"unit":"원","data":[{{"label":"{name}","value":62}},{{"label":"유류세","value":38}}]"#
        )
    };
    let count = |f: &Fx, px: f32| {
        f.logged(f.start("n02") + 2.0)
            .1
            .iter()
            .filter(|b| (b.px - px).abs() < 0.1)
            .count()
    };
    assert_eq!(count(&fx(&body("기름값과 유통 비용")), 44.0), 2);
    assert_eq!(
        count(
            &fx(&body(
                "아주아주 긴 이름이라서 격자를 왼쪽으로 크게 밀어내는 무리의 이름입니다"
            )),
            44.0
        ),
        0
    );
    assert_eq!(
        count(&fx_sized(&body("기름값"), &[], (1080, 1920)), 44.0),
        0
    );
}
