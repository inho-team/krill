use tiny_skia::{Color, Pixmap};
use vengine_core::book::{BOOK_DUR, BookAssets, PAGE_DUR, book_swap, page_turn};
use vengine_core::transition::{TransitionKind, parse, resolve};
use vengine_core::*;

fn solid(c: [u8; 3]) -> Pixmap {
    let mut p = Pixmap::new(192, 108).unwrap();
    p.fill(Color::from_rgba8(c[0], c[1], c[2], 255));
    p
}

fn no_assets() -> BookAssets {
    BookAssets {
        paper: None,
        desk: None,
        leather: None,
        logo_gold: None,
    }
}

#[test]
fn parse_page_and_book() {
    let t = parse(&serde_json::json!({"transition": {"type": "page"}}))
        .unwrap()
        .unwrap();
    assert_eq!(
        (t.kind, t.dur, t.part),
        (TransitionKind::Page, PAGE_DUR, None)
    );
    let t = parse(&serde_json::json!({"transition": {"type": "book", "part": 3}}))
        .unwrap()
        .unwrap();
    assert_eq!(
        (t.kind, t.dur, t.part),
        (TransitionKind::Book, BOOK_DUR, Some(3))
    );
    assert!(
        parse(&serde_json::json!({"transition": {"type": "book", "dur": 3.8}}))
            .unwrap()
            .is_some()
    );
    assert!(parse(&serde_json::json!({"transition": {"type": "book", "dur": 4.5}})).is_err());
    assert!(parse(&serde_json::json!({"transition": {"type": "page", "dur": 1.5}})).is_err());
    let e = parse(&serde_json::json!({"transition": {"type": "page", "part": 2}}))
        .err()
        .unwrap();
    assert!(e.contains("part"), "{e}");
}

#[test]
fn resolve_uses_theme_default_and_numbers_books() {
    let ep: Episode = serde_json::from_value(serde_json::json!({
        "channel": "c", "format": {"aspect": "16:9", "fps": 30},
        "lines": [{"id": "n01", "narration": "가"}, {"id": "n02", "narration": "나"}, {"id": "n03", "narration": "다"}, {"id": "n04", "narration": "라"}],
        "scenes": [
            {"kind": "card", "lines": ["n01"]},
            {"kind": "card", "lines": ["n02"], "transition": {"type": "book"}},
            {"kind": "card", "lines": ["n03"]},
            {"kind": "card", "lines": ["n04"], "transition": {"type": "book"}}
        ]
    }))
    .unwrap();
    let mut theme = Theme::default();
    let plain = resolve(&ep, &theme);
    assert!(plain[0].is_none() && plain[2].is_none());
    theme.book.default_transition = Some("page".into());
    let t = resolve(&ep, &theme);
    assert!(
        t[0].is_none(),
        "the first scene does not get the default transition"
    );
    assert_eq!(t[2].unwrap().kind, TransitionKind::Page);
    assert_eq!(t[1].unwrap().part, Some(2));
    assert_eq!(t[3].unwrap().part, Some(3));
}

#[test]
fn page_turn_starts_on_a_and_ends_on_b() {
    let (a, b) = (solid([200, 10, 10]), solid([10, 10, 200]));
    let mut out = Pixmap::new(192, 108).unwrap();
    page_turn(&mut out, &a, &b, &no_assets(), 0.0);
    assert_eq!(out.pixel(96, 54).unwrap().red(), 200);
    page_turn(&mut out, &a, &b, &no_assets(), 1.0);
    let p = out.pixel(96, 54).unwrap();
    assert!(
        p.blue() > 150 && p.red() < 30,
        "only B is visible at the end: {p:?}"
    );
    page_turn(&mut out, &a, &b, &no_assets(), 0.25);
    assert!(out.pixel(190, 106).unwrap().blue() > 60);
    assert_eq!(out.pixel(2, 2).unwrap().red(), 200);
}

#[test]
fn book_swap_starts_on_a_and_ends_on_b() {
    let (a, b) = (solid([200, 10, 10]), solid([10, 10, 200]));
    let mut out = Pixmap::new(192, 108).unwrap();
    let theme = Theme::default();
    book_swap(&mut out, &a, &b, &no_assets(), &theme, 2, 0.0);
    assert_eq!(out.pixel(96, 54).unwrap().red(), 200);
    book_swap(&mut out, &a, &b, &no_assets(), &theme, 2, 1.0);
    assert_eq!(out.pixel(96, 54).unwrap().blue(), 200);
    book_swap(&mut out, &a, &b, &no_assets(), &theme, 2, 0.45);
    let p = out.pixel(5, 5).unwrap();
    assert!(!matches!((p.red(), p.blue()), (200, 10) | (10, 200)));
}
