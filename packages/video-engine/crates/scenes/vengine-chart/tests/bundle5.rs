use tiny_skia::Pixmap;
use vengine_chart::{ChartScene, validate_body};
use vengine_core::validate::validate_with;
use vengine_core::{DrawCtx, Episode, Error, PrepareCtx, SceneRenderer, TextBox, Theme, Timeline};

const WIDE: (u32, u32) = (1920, 1080);
const TALL: (u32, u32) = (1080, 1920);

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

fn fx_at(body: &str, size: (u32, u32)) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 3.0);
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
    fx_at(body, WIDE)
}

impl Fx {
    fn logged(&self, t: f32) -> (Pixmap, Vec<TextBox>) {
        let sc = self
            .scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed: {e}"));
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
    fn at(&self, t: f32) -> Pixmap {
        self.logged(t).0
    }
    fn start(&self, id: &str) -> f32 {
        self.tl.lines.iter().find(|l| l.id == id).unwrap().start
    }
    fn err(&self) -> String {
        match &self.scene {
            Ok(_) => String::new(),
            Err(e) => e.to_string(),
        }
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

fn rgb(c: [u8; 4]) -> [u8; 3] {
    [c[0], c[1], c[2]]
}

fn count(pm: &Pixmap, c: [u8; 3]) -> usize {
    let mut n = 0;
    for y in 0..pm.height() {
        for x in 0..pm.width() {
            if dist(px(pm, x, y), c) < 24 {
                n += 1;
            }
        }
    }
    n
}

fn diff_pixels(a: &Pixmap, b: &Pixmap) -> usize {
    a.pixels()
        .iter()
        .zip(b.pixels())
        .filter(|(p, q)| p != q)
        .count()
}

fn errors(body: &str) -> String {
    match validate_with(&episode(body), &validate_body) {
        Ok(_) => String::new(),
        Err(e) => e
            .iter()
            .map(|e| e.to_string())
            .collect::<Vec<_>>()
            .join(" / "),
    }
}

/// Checks the scene text: 28px or more, no overlap, inside the left and right margins, and above the subtitles (220px at the bottom for 16:9, from 60px above the 62% point for 9:16).
/// The credit (the last text) is left out of the position check.
fn check_texts(log: &[TextBox], size: (u32, u32), what: &str) {
    check_texts_with(log, size, what, true)
}

/// When `overlap` is false, does not check overlap between text (rows that swap places during a morph pass each other for a moment; QA does not check overlap between scene text either).
fn check_texts_with(log: &[TextBox], size: (u32, u32), what: &str, overlap: bool) {
    assert!(log.len() >= 2, "{what}: no text {log:?}");
    let (w, h) = (size.0 as f32, size.1 as f32);
    let tall = w < h;
    for (i, a) in log.iter().enumerate() {
        assert!(a.px >= 28.0 - 1e-3, "{what}: text is too small {a:?}");
        for b in &log[i + 1..] {
            assert!(
                !overlap || !vengine_core::boxes_overlap(a, b),
                "{what}: text overlaps {a:?} {b:?}"
            );
        }
    }
    for b in &log[..log.len() - 1] {
        let limit = if tall { h * 0.62 - 60.0 } else { h - 220.0 };
        assert!(
            b.y + b.h <= limit,
            "{what}: overlaps the subtitles {b:?} (limit {limit})"
        );
        let margin = if tall { 79.0 } else { w * 0.08 - 1.0 };
        assert!(
            b.x >= margin && b.x + b.w <= w - margin,
            "{what}: outside the left and right margins {b:?}"
        );
    }
}

const GANTT: &str = r#""type":"gantt","source":"국회 의안정보시스템","title":"수사와 재판 일정",
    "data":[{"label":"1차 수사","start":"2025-01-01","end":"2025-04-01"},
            {"label":"2차 특검","start":"2025-03-01","end":"2025-09-01"},
            {"label":"재판","start":"2025-07-01","end":"2026-01-01","at":"n02.start"}]"#;

/// Gathers runs of color c longer than 40px in each row and groups them into bars (top y, bottom y, left x, right x).
fn hbars(pm: &Pixmap, c: [u8; 3]) -> Vec<(u32, u32, u32, u32)> {
    let mut out: Vec<(u32, u32, u32, u32)> = Vec::new();
    for y in 0..pm.height() {
        let (mut run, mut best, mut lo, mut hi) = (0u32, 0u32, u32::MAX, 0u32);
        for x in 0..pm.width() {
            if dist(px(pm, x, y), c) < 30 {
                run += 1;
                if run > 40 {
                    lo = lo.min(x + 1 - run);
                    hi = hi.max(x);
                }
                best = best.max(run);
            } else {
                run = 0;
            }
        }
        if best > 40 {
            match out.last_mut() {
                Some(b) if b.1 + 1 == y => {
                    b.1 = y;
                    b.2 = b.2.min(lo);
                    b.3 = b.3.max(hi);
                }
                _ => out.push((y, y, lo, hi)),
            }
        }
    }
    out.retain(|b| b.1 - b.0 >= 10);
    out
}

#[test]
fn gantt_validation() {
    assert_eq!(errors(GANTT), "");
    assert!(fx(GANTT).scene.is_ok(), "{}", fx(GANTT).err());
    let cases: Vec<(String, &str)> = vec![
        (r#""type":"gantt","source":"s","data":[{"label":"a","start":"2025-03-01","end":"2025-01-01"}]"#.into(), "end"),
        (r#""type":"gantt","source":"s","data":[{"label":"a","start":5,"end":2}]"#.into(), "end"),
        (r#""type":"gantt","source":"s","data":[]"#.into(), "is empty"),
        (
            format!(
                r#""type":"gantt","source":"s","data":[{}]"#,
                (0..15).map(|i| format!(r#"{{"label":"r{i}","start":{i},"end":{}}}"#, i + 1)).collect::<Vec<_>>().join(",")
            ),
            "14",
        ),
        (r#""type":"gantt","source":"s","data":[{"label":"a","start":"2025-13-01","end":"2025-12-01"}]"#.into(), "YYYY-MM-DD"),
        (r#""type":"gantt","source":"s","data":[{"label":"a","start":"2025-01-01","end":3}]"#.into(), "mix"),
        (r#""type":"gantt","source":"s","data":[{"label":"a","start":1,"end":3,"color":"red"}]"#.into(), "color"),
        (r#""type":"gantt","source":"s","data":[{"label":"a","start":1,"end":3}],"milestones":[{"at_value":"2025-01-01","label":"m"}]"#.into(), "mix"),
        (r#""type":"gantt","source":"s","data":[{"label":"a","start":1,"end":3}],"highlight":"없음""#.into(), "highlight"),
        (r#""type":"bar","source":"s","data":[{"label":"a","value":1}],"milestones":[{"at_value":1,"label":"m"}]"#.into(), "milestones"),
        (r#""type":"bar","source":"s","data":[{"label":"a","value":1}],"today":3"#.into(), "today"),
    ];
    for (body, key) in cases {
        let m = errors(&body);
        assert!(m.contains(key), "validation {body}: {m}");
        let e = fx(&body).err();
        assert!(e.contains(key), "prepare {body}: {e}");
    }
}

#[test]
fn gantt_bars_span_dates_and_grow_at_their_time() {
    let f = fx(GANTT);
    let ink = rgb(f.theme.color.ink);
    let t2 = f.start("n02");
    let early = hbars(&f.at(t2 - 0.05), ink);
    assert_eq!(early.len(), 2, "{early:?}");
    let late = hbars(&f.at(t2 + 2.0), ink);
    assert_eq!(late.len(), 3, "{late:?}");
    let (xa, xd) = (late[0].2 as f32, late[2].3 as f32);
    let x_of = |days: f32| xa + (xd - xa) * days / 365.0;
    let near = |a: u32, b: f32| (a as f32 - b).abs() <= 4.0;
    assert!(
        near(late[0].3, x_of(90.0)),
        "end of the first investigation {late:?}"
    );
    assert!(
        near(late[1].2, x_of(59.0)) && near(late[1].3, x_of(243.0)),
        "second special counsel {late:?} {} {}",
        x_of(59.0),
        x_of(243.0)
    );
    assert!(near(late[2].2, x_of(181.0)), "start of the trial {late:?}");
    assert!(late[0].0 < late[1].0 && late[1].0 < late[2].0);
    let mid = hbars(&f.at(t2 + 0.2), ink);
    assert_eq!(mid.len(), 3, "{mid:?}");
    assert!(
        near(mid[2].2, x_of(181.0)) && (mid[2].3 as f32) < late[2].3 as f32 - 40.0,
        "{mid:?}"
    );
    assert_eq!(diff_pixels(&f.at(t2 + 0.2), &f.at(t2 + 0.2)), 0);
}

#[test]
fn gantt_highlight_today_and_milestones() {
    let body = format!(
        r#"{GANTT},"highlight":"2차 특검","milestones":[{{"at_value":"2025-06-03","label":"대선"}}],"today":"2025-10-15""#
    );
    let f = fx(&body);
    let hl = rgb(f.theme.color.highlight);
    let ink = rgb(f.theme.color.ink);
    let (pm, _) = f.logged(f.start("n02") + 2.0);
    let ink_bars = hbars(&pm, ink);
    assert_eq!(
        ink_bars.len(),
        2,
        "the highlighted row has the accent color {ink_bars:?}"
    );
    let hl_bars = hbars(&pm, hl);
    assert_eq!(hl_bars.len(), 1, "{hl_bars:?}");
    let (xa, xd) = (ink_bars[0].2 as f32, ink_bars[1].3 as f32);
    let today_x = xa + (xd - xa) * 287.0 / 365.0;
    let (top, bottom) = (ink_bars[0].0, ink_bars[1].1);
    let col = |x: u32, c: [u8; 3]| {
        (top..bottom)
            .filter(|&y| dist(px(&pm, x, y), c) < 30)
            .count() as u32
    };
    let best = (today_x as u32 - 6..today_x as u32 + 6)
        .max_by_key(|&x| col(x, hl))
        .unwrap();
    assert!(
        col(best, hl) > (bottom - top) / 2,
        "no today line {best} {}",
        col(best, hl)
    );
    let muted = rgb(f.theme.color.muted);
    let m_x = xa + (xd - xa) * 153.0 / 365.0;
    let mbest = (m_x as u32 - 6..m_x as u32 + 6)
        .max_by_key(|&x| col(x, muted))
        .unwrap();
    assert!(
        col(mbest, muted) > (bottom - top) / 4,
        "no milestone dashed line {}",
        col(mbest, muted)
    );
}

#[test]
fn gantt_numeric_axis_and_layout_both_frames() {
    let rows: Vec<String> = (0..14)
        .map(|i| {
            format!(
                r#"{{"label":"{i}단계 작업 이름","start":{},"end":{}}}"#,
                i * 2,
                i * 2 + 5
            )
        })
        .collect();
    let many = format!(
        r#""type":"gantt","source":"자체 정리","unit":"주","title":"공정표","subtitle":"단위: 주",
           "data":[{}],"milestones":[{{"at_value":10,"label":"중간 점검"}},{{"at_value":11,"label":"예산 확정"}}],"today":20"#,
        rows.join(",")
    );
    let date_body = format!(
        r#"{GANTT},"highlight":"2차 특검","milestones":[{{"at_value":"2025-06-03","label":"대선"}}],"today":"2025-10-15""#
    );
    for size in [WIDE, TALL] {
        for body in [many.as_str(), date_body.as_str(), GANTT] {
            let f = fx_at(body, size);
            let (_, log) = f.logged(f.start("n02") + 2.0);
            check_texts(&log, size, &format!("{size:?} {body}"));
        }
    }
}

const WAFFLE: &str = r##""type":"waffle","source":"통계청","unit":"명","highlight":"청년",
    "data":[{"label":"청년","value":60},{"label":"중장년","value":140,"color":"#3366CC"},{"label":"노년","value":100}]"##;

#[test]
fn waffle_square_icon_is_the_default() {
    let a = fx(WAFFLE);
    let b = fx(&format!(r#"{WAFFLE},"icon":"square""#));
    let t = a.start("n02");
    assert_eq!(diff_pixels(&a.at(t), &b.at(t)), 0);
}

#[test]
fn waffle_icons_draw_vector_shapes() {
    let base = fx(WAFFLE);
    let t = base.start("n02");
    let hl = rgb(base.theme.color.highlight);
    let square = count(&base.at(t), hl);
    let mut seen = Vec::new();
    for icon in ["circle", "person", "house", "car"] {
        let f = fx(&format!(r#"{WAFFLE},"icon":"{icon}""#));
        let (pm, log) = f.logged(t);
        let n = count(&pm, hl);
        let ratio = n as f32 / square as f32;
        assert!(ratio > 0.25 && ratio < 0.92, "{icon}: {n} / {square}");
        if icon == "circle" {
            assert!(
                (ratio - std::f32::consts::FRAC_PI_4).abs() < 0.08,
                "circle area ratio {ratio}"
            );
        }
        assert!(
            !seen.contains(&n),
            "{icon} has the same shape as another icon"
        );
        seen.push(n);
        check_texts(&log, WIDE, icon);
        let tall = fx_at(&format!(r#"{WAFFLE},"icon":"{icon}""#), TALL);
        check_texts(&tall.logged(t).1, TALL, icon);
    }
}

#[test]
fn waffle_item_icon_overrides_chart_icon() {
    let t = fx(WAFFLE).start("n02");
    let plain = fx(WAFFLE);
    let one = fx(&WAFFLE.replace(
        r#"{"label":"청년","value":60}"#,
        r#"{"label":"청년","value":60,"icon":"person"}"#,
    ));
    let hl = rgb(plain.theme.color.highlight);
    let (a, b) = (plain.at(t), one.at(t));
    assert!(
        count(&b, hl) < count(&a, hl) * 9 / 10,
        "the cells of the young group are not person-shaped"
    );
    let bg = plain.theme.color.bg;
    let dim = [0, 1, 2]
        .map(|i| (bg[i] as f32 + ([0x33, 0x66, 0xCC][i] as f32 - bg[i] as f32) * 0.35) as u8);
    assert_eq!(count(&a, dim), count(&b, dim));
}

#[test]
fn waffle_icon_validation() {
    for (body, key) in [
        (format!(r#"{WAFFLE},"icon":"star""#), "icon"),
        (
            WAFFLE.replace(r#""value":60}"#, r#""value":60,"icon":"tree"}"#),
            "icon",
        ),
        (
            r#""type":"bar","source":"s","icon":"circle","data":[{"label":"a","value":1}]"#
                .to_string(),
            "icon",
        ),
        (
            r#""type":"bar","source":"s","data":[{"label":"a","value":1,"icon":"car"}]"#
                .to_string(),
            "icon",
        ),
    ] {
        let m = errors(&body);
        assert!(m.contains(key), "{body}: {m}");
        assert!(fx(&body).err().contains(key), "prepare {body}");
    }
    assert_eq!(errors(&format!(r#"{WAFFLE},"icon":"car""#)), "");
}

const BAR3: &str = r#""type":"bar","unit":"%","source":"s","highlight":"c",
    "data":[{"label":"a","value":1},{"label":"b","value":2},{"label":"c","value":3}]"#;
const BAR3_STEP: &str =
    r#"[{"label":"c","value":4},{"label":"a","value":2},{"label":"d","value":8}]"#;

/// Group of columns of color c more than 100px tall = a bar (x start, x end, longest vertical length)
fn vbars(pm: &Pixmap, c: [u8; 3]) -> Vec<(u32, u32, u32)> {
    let mut out: Vec<(u32, u32, u32)> = Vec::new();
    for x in 0..pm.width() {
        let (mut best, mut run) = (0u32, 0u32);
        for y in 0..pm.height() {
            if dist(px(pm, x, y), c) < 30 {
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

#[test]
fn bar_steps_morph_by_label_identity() {
    let body = format!(r#"{BAR3},"steps":[{{"at":"n02.start","data":{BAR3_STEP}}}]"#);
    let f = fx(&body);
    let plain = fx(BAR3);
    let target = fx(&format!(
        r#""type":"bar","unit":"%","source":"s","highlight":"c","data":{BAR3_STEP}"#
    ));
    let t2 = f.start("n02");
    assert_eq!(diff_pixels(&f.at(t2 - 0.1), &plain.at(t2 - 0.1)), 0);
    let end = f.at(t2 + 1.0);
    let want = target.at(t2 + 1.0);
    let d = diff_pixels(&end, &want);
    assert!(d < 200, "the picture differs after the transition: {d}");
    let ink = rgb(f.theme.color.ink);
    let hl = rgb(f.theme.color.highlight);
    assert_eq!(vbars(&end, ink).len(), 2);
    let cx = |pm: &Pixmap| {
        let b = vbars(pm, hl);
        assert_eq!(b.len(), 1, "{b:?}");
        ((b[0].0 + b[0].1) as f32 / 2.0, b[0].2)
    };
    let (x0, h0) = cx(&f.at(t2 - 0.1));
    let (xv, hv) = cx(&f.at(t2 + 0.15));
    let (xh, hh) = cx(&f.at(t2 + 0.3));
    let (xm, _) = cx(&f.at(t2 + 0.45));
    let (x1, h1) = cx(&end);
    let slot_x = |i: f32, n: f32| 153.6 + (i + 0.5) / n * (1766.4 - 153.6);
    assert!(
        (xh - slot_x(2.0, 4.0)).abs() < 3.0 && xv < x0 && xv > xh,
        "value phase {x0} {xv} {xh}"
    );
    assert!(x0 > xm + 20.0 && xm > x1 + 20.0, "{x0} {xm} {x1}");
    assert!(
        h0 > hv + 10 && hv > hh + 10 && (hh as i32 - h1 as i32).abs() <= 1,
        "{h0} {hv} {hh} {h1}"
    );
    let hm = hv;
    assert!((h1 as f32 - h0 as f32 / 2.0).abs() < 4.0, "{h0} {h1}");
    let _ = hm;
    assert!(count(&f.at(t2 + 0.3), ink) > 1000);
    assert_eq!(diff_pixels(&f.at(t2 + 0.3), &f.at(t2 + 0.3)), 0);
}

#[test]
fn step_title_and_highlight_replace_previous() {
    let body = format!(
        r#"{BAR3},"title":"처음 제목","steps":[{{"at":"n02.start","title":"바뀐 제목","highlight":"a","data":{BAR3_STEP}}}]"#
    );
    let f = fx(&body);
    let t2 = f.start("n02");
    let hl = rgb(f.theme.color.highlight);
    let (pm, log) = f.logged(t2 + 1.0);
    let b = vbars(&pm, hl);
    assert_eq!(b.len(), 1);
    let mid = (b[0].0 + b[0].1) / 2;
    assert!((mid as i32 - 960).abs() < 60, "{b:?}");
    let titles: Vec<_> = log.iter().filter(|b| (b.px - 64.0).abs() < 0.5).collect();
    assert_eq!(titles.len(), 1, "{titles:?}");
    for t in [t2 - 0.1, t2 + 0.1, t2 + 0.3, t2 + 0.5, t2 + 1.0] {
        let (_, log) = f.logged(t);
        assert!(
            log.iter().filter(|b| (b.px - 64.0).abs() < 0.5).count() <= 1,
            "{t}"
        );
        check_texts_with(&log, WIDE, &format!("t={t}"), t < t2 || t > t2 + 0.6);
    }
}

/// Average y of the ink-colored pixels (within the x range)
fn ink_mean_y(pm: &Pixmap, c: [u8; 3], x0: u32, x1: u32) -> f32 {
    let (mut s, mut n) = (0.0, 0.0);
    for y in 0..pm.height() {
        for x in x0..x1 {
            if dist(px(pm, x, y), c) < 30 {
                s += y as f32;
                n += 1.0;
            }
        }
    }
    assert!(n > 0.0);
    s / n
}

#[test]
fn line_steps_interpolate_points() {
    let line = r#""type":"line","source":"s","data":[{"label":"a","value":10},{"label":"b","value":12},{"label":"c","value":11},{"label":"d","value":5}]"#;
    let step = r#"[{"label":"a","value":10},{"label":"b","value":12},{"label":"c","value":11},{"label":"d","value":20}]"#;
    let f = fx(&format!(
        r#"{line},"steps":[{{"at":"n02.start","data":{step}}}]"#
    ));
    let target = fx(&format!(r#""type":"line","source":"s","data":{step}"#));
    let t2 = f.start("n02");
    let ink = rgb(f.theme.color.ink);
    let y = |pm: &Pixmap| ink_mean_y(pm, ink, 1500, 1610);
    let (y0, ym, y1) = (y(&f.at(t2 - 0.1)), y(&f.at(t2 + 0.3)), y(&f.at(t2 + 1.0)));
    assert!(y0 > ym + 20.0 && ym > y1 + 20.0, "{y0} {ym} {y1}");
    let d = diff_pixels(&f.at(t2 + 1.0), &target.at(t2 + 1.0));
    assert!(d < 200, "the picture differs after the transition: {d}");
}

#[test]
fn diverge_and_share_steps_end_at_new_data() {
    let div = r#""type":"diverge","unit":"%","source":"s","data":[{"label":"기술","value":1.8},{"label":"에너지","value":-2.1},{"label":"금융","value":0.6}]"#;
    let div_step = r#"[{"label":"에너지","value":1.2},{"label":"기술","value":-0.4},{"label":"유틸리티","value":0.3}]"#;
    let share = r#""type":"share","source":"s","data":[{"label":"긍정","value":35},{"label":"부정","value":54},{"label":"모름","value":11}]"#;
    let share_step =
        r#"[{"label":"긍정","value":42},{"label":"부정","value":50},{"label":"모름","value":8}]"#;
    for (base, step, ty) in [(div, div_step, "diverge"), (share, share_step, "share")] {
        let f = fx(&format!(
            r#"{base},"steps":[{{"at":"n02.start","data":{step}}}]"#
        ));
        let plain = fx(base);
        let target = fx(&format!(
            r#""type":"{ty}","unit":"%","source":"s","data":{step}"#
        ));
        let t2 = f.start("n02");
        assert_eq!(
            diff_pixels(&f.at(t2 - 0.1), &plain.at(t2 - 0.1)),
            0,
            "{ty}: before the step"
        );
        let d = diff_pixels(&f.at(t2 + 1.0), &target.at(t2 + 1.0));
        assert!(
            d < 300,
            "{ty}: the picture differs after the transition {d}"
        );
        let mid = f.at(t2 + 0.3);
        assert!(
            diff_pixels(&mid, &f.at(t2 - 0.1)) > 1000 && diff_pixels(&mid, &f.at(t2 + 1.0)) > 1000,
            "{ty}: middle frame"
        );
        for size in [WIDE, TALL] {
            let g = fx_at(
                &format!(r#"{base},"steps":[{{"at":"n02.start","data":{step}}}]"#),
                size,
            );
            for (t, settled) in [
                (t2 - 0.1, true),
                (t2 + 0.15, false),
                (t2 + 0.45, false),
                (t2 + 1.0, true),
            ] {
                check_texts_with(
                    &g.logged(t).1,
                    size,
                    &format!("{ty} {size:?} t={t}"),
                    settled,
                );
            }
        }
    }
}

#[test]
fn steps_validation() {
    let ok = format!(r#"{BAR3},"steps":[{{"at":"n02.start","data":{BAR3_STEP}}}]"#);
    assert_eq!(errors(&ok), "");
    let cases: Vec<(String, &str)> = vec![
        (
            r#""type":"donut","source":"s","data":[{"label":"a","value":1}],"steps":[{"at":"n02.start","data":[{"label":"a","value":2}]}]"#.into(),
            "steps",
        ),
        (format!(r#"{BAR3},"steps":[{{"at":"n02.start","type":"line","data":{BAR3_STEP}}}]"#), "type"),
        (format!(r#"{BAR3},"steps":[{{"at":"n02.start","data":[]}}]"#), "data"),
        (format!(r#"{BAR3},"steps":[{{"at":"n02.start+1","data":{BAR3_STEP}}},{{"at":"n02.start","data":{BAR3_STEP}}}]"#), "time order"),
        (format!(r#"{BAR3},"steps":[{{"at":"n02.start","highlight":"b","data":{BAR3_STEP}}}]"#), "highlight"),
        (format!(r#"{BAR3},"steps":[{{"at":"n02.start","data":[{{"label":"a","value":1}},{{"label":"a","value":2}}]}}]"#), "label"),
        (format!(r#"{BAR3},"steps":[{{"at":"n02.start","data":[{{"label":"a","value":-1}}]}}]"#), "value"),
        (format!(r#"{BAR3},"zoom":{{"at":"n01.start","from":0,"to":1}},"steps":[{{"at":"n02.start","data":{BAR3_STEP}}}]"#), "steps"),
    ];
    for (body, key) in cases {
        let m = errors(&body);
        assert!(m.contains(key), "validation {body}: {m}");
        assert!(
            fx(&body).err().contains(key),
            "prepare {body}: {}",
            fx(&body).err()
        );
    }
    let rev = format!(
        r#"{BAR3},"steps":[{{"at":"n02.start","data":{BAR3_STEP}}},{{"at":"n01.start+1","data":{BAR3_STEP}}}]"#
    );
    assert!(fx(&rev).err().contains("time order"), "{}", fx(&rev).err());
    let close = format!(
        r#"{BAR3},"steps":[{{"at":"n02.start","data":{BAR3_STEP}}},{{"at":"n02.start+0.3","data":{BAR3_STEP}}}]"#
    );
    assert!(fx(&close).err().contains("0.6"), "{}", fx(&close).err());
}
