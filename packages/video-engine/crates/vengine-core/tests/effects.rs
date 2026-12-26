use tiny_skia::{Color, Pixmap};
use vengine_core::draw::{Strokes, rounded_rect};
use vengine_core::effects::{EXIT_FADE, presence};
use vengine_core::grade::Grade;

/// Shared enter (fade_in from at) and exit (fade_out from until) alpha
#[test]
fn presence_fades_in_then_out_from_until() {
    assert_eq!(presence(0.9, 1.0, 0.5, None, EXIT_FADE), 0.0);
    assert!((presence(1.25, 1.0, 0.5, None, EXIT_FADE) - 0.5).abs() < 1e-4);
    assert_eq!(presence(100.0, 1.0, 0.5, None, EXIT_FADE), 1.0);
    assert_eq!(presence(3.0, 1.0, 0.5, Some(3.0), 0.4), 1.0);
    assert!((presence(3.2, 1.0, 0.5, Some(3.0), 0.4) - 0.5).abs() < 1e-4);
    assert_eq!(presence(3.4, 1.0, 0.5, Some(3.0), 0.4), 0.0);
    assert_eq!(presence(1.0, 1.0, 0.0, None, EXIT_FADE), 1.0);
}

fn solid(c: [u8; 3]) -> Pixmap {
    let mut pm = Pixmap::new(8, 8).unwrap();
    pm.fill(Color::from_rgba8(c[0], c[1], c[2], 255));
    pm
}

fn rgb(pm: &Pixmap, x: u32, y: u32) -> [u8; 3] {
    let p = pm.pixel(x, y).unwrap();
    [p.red(), p.green(), p.blue()]
}

fn grade(json: &str) -> Grade {
    serde_json::from_str(json).unwrap()
}

#[test]
fn grade_mono_makes_gray_and_strength_zero_is_noop() {
    let mut pm = solid([200, 40, 40]);
    grade(r#"{"mode":"mono","strength":1.0}"#).apply(&mut pm);
    let c = rgb(&pm, 3, 3);
    assert!(c[0] == c[1] && c[1] == c[2], "{c:?}");
    let mut pm = solid([200, 40, 40]);
    grade(r#"{"mode":"mono","strength":0.0}"#).apply(&mut pm);
    assert_eq!(rgb(&pm, 3, 3), [200, 40, 40]);
}

#[test]
fn grade_sepia_tint_dim() {
    let mut pm = solid([90, 120, 200]);
    grade(r#"{"mode":"sepia","strength":1.0}"#).apply(&mut pm);
    let c = rgb(&pm, 0, 0);
    assert!(
        c[0] > c[1] && c[1] > c[2],
        "sepia is red > green > blue: {c:?}"
    );

    let mut pm = solid([200, 200, 200]);
    grade(r##"{"mode":"tint","strength":1.0,"color":"#2EE66B"}"##).apply(&mut pm);
    let c = rgb(&pm, 0, 0);
    assert!(c[1] > c[0] && c[1] > c[2], "green tint: {c:?}");

    let mut pm = solid([200, 200, 200]);
    grade(r#"{"mode":"dim","strength":0.5}"#).apply(&mut pm);
    assert_eq!(rgb(&pm, 0, 0), [100, 100, 100]);
}

#[test]
fn grade_blur_softens_an_edge() {
    let mut pm = Pixmap::new(40, 10).unwrap();
    pm.fill(Color::BLACK);
    for y in 0..10 {
        for x in 20..40 {
            let i = ((y * 40 + x) * 4) as usize;
            pm.data_mut()[i..i + 3].copy_from_slice(&[255, 255, 255]);
        }
    }
    grade(r#"{"mode":"dim","strength":0.0,"blur":4}"#).apply(&mut pm);
    let c = rgb(&pm, 19, 5)[0];
    assert!(c > 40 && c < 215, "the edge must spread: {c}");
    assert!(rgb(&pm, 2, 5)[0] < 10 && rgb(&pm, 37, 5)[0] > 245);
}

#[test]
fn grade_errors_name_the_field() {
    let e = grade(r#"{"mode":"tint","strength":1.5}"#).errors();
    assert!(e.iter().any(|m| m.contains("strength")), "{e:?}");
    assert!(e.iter().any(|m| m.contains("color")), "{e:?}");
    let e = grade(r#"{"mode":"mono","strength":1,"blur":-2}"#).errors();
    assert!(e.iter().any(|m| m.contains("blur")), "{e:?}");
    assert!(serde_json::from_str::<Grade>(r#"{"mode":"neon"}"#).is_err());
    assert!(grade(r#"{"mode":"sepia"}"#).errors().is_empty());
}

#[test]
fn grade_vignette_darkens_corners_only_and_grain_varies_by_frame() {
    let mut pm = Pixmap::new(160, 90).unwrap();
    pm.fill(Color::from_rgba8(200, 200, 200, 255));
    let g = grade(r#"{"vignette":0.8}"#);
    assert!(g.errors().is_empty() && g.has_screen());
    g.apply_screen(&mut pm, 0);
    assert_eq!(rgb(&pm, 80, 45), [200, 200, 200], "the center is unchanged");
    let corner = rgb(&pm, 0, 0)[0];
    assert!(corner < 80, "the corner is dark: {corner}");
    let mut flat = Pixmap::new(16, 16).unwrap();
    flat.fill(Color::from_rgba8(120, 120, 120, 255));
    let g = grade(r#"{"grain":10}"#);
    g.apply(&mut flat);
    assert_eq!(rgb(&flat, 3, 3), [120, 120, 120]);
    let mut a = flat.clone();
    let mut b = flat.clone();
    g.apply_screen(&mut a, 1);
    g.apply_screen(&mut b, 2);
    assert_ne!(a.data(), b.data(), "grain changes every frame");
    assert_ne!(a.data(), flat.data());
    let e = grade(r#"{"vignette":1.5,"grain":99}"#).errors();
    assert!(
        e.iter().any(|m| m.contains("vignette")) && e.iter().any(|m| m.contains("grain")),
        "{e:?}"
    );
}

/// Progressive strokes: at half progress only the first half is drawn, multiplied by alpha.
#[test]
fn strokes_draw_progressively_with_alpha() {
    let s = Strokes::new(
        vec![vec![(10.0, 50.0), (190.0, 50.0)]],
        [255, 0, 0, 255],
        8.0,
        1.0,
        1.0,
    );
    let mut pm = Pixmap::new(200, 100).unwrap();
    assert!(!s.draw(&mut pm, 0.5, 1.0));
    assert!(s.draw(&mut pm, 1.5, 1.0));
    let red = |pm: &Pixmap, x| pm.pixel(x, 50).unwrap().red();
    assert!(red(&pm, 60) > 200);
    assert_eq!(
        red(&pm, 160),
        0,
        "at half progress the right end is still empty"
    );
    let mut pm = Pixmap::new(200, 100).unwrap();
    s.draw(&mut pm, 9.0, 0.5);
    let a = pm.pixel(100, 50).unwrap().alpha();
    assert!((120..=135).contains(&a), "alpha 0.5: {a}");
    assert!(rounded_rect(0.0, 0.0, 10.0, 10.0, 3.0).is_some());
}
