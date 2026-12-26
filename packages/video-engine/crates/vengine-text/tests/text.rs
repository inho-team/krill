use std::path::PathBuf;
use tiny_skia::Pixmap;
use vengine_text::{Align, Run, TextEngine, Weight};

fn engine() -> TextEngine {
    let home = std::env::var("HOME").unwrap();
    let fonts: Vec<PathBuf> = ["Medium", "Bold", "ExtraBold"]
        .iter()
        .map(|w| PathBuf::from(format!("{home}/Library/Fonts/Pretendard-{w}.otf")))
        .collect();
    TextEngine::new(&fonts).unwrap()
}

fn run(t: &str) -> Vec<Run> {
    vec![Run {
        text: t.into(),
        color: [255, 255, 255, 255],
    }]
}

#[test]
fn measures_korean() {
    let l = engine().layout(&run("신장 위구르 자치구"), 54.0, Weight::Bold, 1600.0);
    assert!(l.width > 0.0);
    assert_eq!(l.lines, 1);
}

#[test]
fn wraps_long_caption() {
    let t = "신장 위구르 자치구에서는 지난 십 년 동안 인구 구성과 산업 구조가 크게 바뀌었고 그 변화가 지역 경제에 미친 영향이 크다";
    assert!(t.chars().count() >= 60);
    let l = engine().layout(&run(t), 54.0, Weight::Bold, 1600.0);
    assert!(l.lines >= 2, "lines {}", l.lines);
    assert!(l.width <= 1600.0, "width {}", l.width);
}

#[test]
fn wraps_at_spaces_not_inside_words() {
    let e = engine();
    let t = "대한민국 헌법재판소 결정문 요약";
    let l = e.layout(&run(t), 54.0, Weight::Bold, 520.0);
    assert!(l.lines >= 2);
    assert_eq!(l.text().replace('\n', " "), t);
    assert!(
        l.text()
            .lines()
            .all(|s| t.split(' ').any(|w| s.starts_with(w)))
    );
}

#[test]
fn breaks_overlong_word() {
    let l = engine().layout(
        &run("가나다라마바사아자차카타파하가나다라마바사아자차카타파하"),
        54.0,
        Weight::Bold,
        300.0,
    );
    assert!(l.lines >= 2);
    assert!(l.width <= 300.0);
}

#[test]
fn draws_pixels() {
    let e = engine();
    let l = e.layout(&run("신장 위구르 자치구"), 54.0, Weight::Bold, 1600.0);
    let mut pm = Pixmap::new(800, 200).unwrap();
    pm.fill(tiny_skia::Color::BLACK);
    let tb = e.draw(&mut pm, &l, 40.0, 40.0, Align::Left, 1.0, 0.0);
    let bright = pm.data().chunks(4).filter(|p| p[0] > 128).count();
    assert!(bright > 0);
    assert_eq!(tb.px, 54.0);
    assert_eq!(tb.lines, 1);
    assert_eq!(tb.frame, 0);
}

#[test]
fn outline_adds_dark_pixels_and_align_moves() {
    let e = engine();
    let l = e.layout(&run("Ab 가나"), 54.0, Weight::Bold, 1600.0);
    let mut pm = Pixmap::new(800, 200).unwrap();
    pm.fill(tiny_skia::Color::from_rgba8(128, 128, 128, 255));
    e.draw(&mut pm, &l, 400.0, 40.0, Align::Center, 1.0, 4.0);
    assert!(pm.data().chunks(4).any(|p| p[0] < 90));
    let left_col = |a: Align| {
        let mut pm = Pixmap::new(800, 200).unwrap();
        e.draw(&mut pm, &l, 400.0, 40.0, a, 1.0, 0.0);
        (0..800)
            .find(|&c| (0..200).any(|r| pm.pixel(c, r).unwrap().alpha() > 0))
            .unwrap()
    };
    let (a, b, c) = (
        left_col(Align::Left),
        left_col(Align::Center),
        left_col(Align::Right),
    );
    assert!(a > 350 && a <= 402 && b < a && c < b, "{a} {b} {c}");
}

#[test]
fn mixed_latin_digits() {
    let l = engine().layout(&run("규모 2.75, M4.0"), 54.0, Weight::Medium, 1600.0);
    assert_eq!(l.lines, 1);
    assert_eq!(l.missing_glyphs, 0);
}

#[test]
fn falls_back_when_missing() {
    let e = TextEngine::new(&[PathBuf::from("/nonexistent/Pretendard-Bold.otf")]).unwrap();
    let l = e.layout(&run("신장 위구르 자치구"), 54.0, Weight::Bold, 1600.0);
    assert_eq!(l.missing_glyphs, 0);
    assert!(l.width > 0.0);
}

#[test]
fn layout_is_send_sync() {
    fn ok<T: Send + Sync>() {}
    ok::<vengine_text::Layout>();
    ok::<TextEngine>();
}

#[test]
fn parallel_draw() {
    use rayon::prelude::*;
    let e = engine();
    let l = e.layout(&run("신장 위구르 자치구 M4.0"), 54.0, Weight::Bold, 1600.0);
    let render = || {
        let mut pm = Pixmap::new(800, 200).unwrap();
        e.draw(&mut pm, &l, 40.0, 40.0, Align::Left, 0.9, 3.0);
        pm.data().to_vec()
    };
    let single = render();
    assert!(single.iter().any(|&b| b != 0));
    let pool = rayon::ThreadPoolBuilder::new()
        .num_threads(8)
        .build()
        .unwrap();
    let all: Vec<Vec<u8>> = pool.install(|| (0..32).into_par_iter().map(|_| render()).collect());
    assert!(all.iter().all(|p| *p == single));
}

#[test]
fn draw_subpixel_follows_fractional_position() {
    let e = engine();
    let l = e.layout(&run("미국"), 40.0, Weight::Bold, 800.0);
    let centroid = |x: f32| {
        let mut pm = Pixmap::new(200, 80).unwrap();
        e.draw_subpixel(&mut pm, &l, x, 20.0, Align::Left, 1.0, 3.0);
        let (mut m, mut s) = (0.0f64, 0.0f64);
        for (i, c) in pm.pixels().iter().enumerate() {
            let a = c.alpha() as f64;
            m += ((i % 200) as f64 + 0.5) * a;
            s += a;
        }
        m / s
    };
    let base = centroid(40.0);
    for k in 1..=4 {
        let d = centroid(40.0 + k as f32 * 0.25) - base;
        assert!(
            (d - k as f64 * 0.25).abs() < 0.03,
            "moved {}px → centroid {d:.3}px",
            k as f32 * 0.25
        );
    }
}
