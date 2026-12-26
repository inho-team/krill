use super::spec::find_phrase;
use super::*;

/// Checks that text off the screen, translucent edges and subpixel moves give the same pixels as full interpolation.
#[test]
fn bands_match_full_page() {
    let mut image = Pixmap::new(131, 103).unwrap();
    assert!(text_bands(&image).unwrap().is_empty());
    for (x, y) in [(0, 0), (30, 20), (34, 24), (100, 50), (130, 102)] {
        image.data_mut()[(y * 131 + x) * 4..][..4].copy_from_slice(&[45, 12, 78, 137]);
    }
    let level = PageLevel {
        scale: 1.,
        bands: text_bands(&image),
        image,
    };
    assert_eq!(level.bands.as_ref().unwrap().len(), 4);
    for scale in [0.125, 0.51, 0.83, 1., 1.37, 2.] {
        for shift in [-31.5, -0.35, 0., 0.5, 5.1] {
            let tr = Transform::from_row(scale, 0., 0., scale, shift, shift);
            let mut pm = Pixmap::new(150, 118).unwrap();
            pm.fill(Color::from_rgba8(177, 143, 208, 230));
            let mut expected = pm.clone();
            let paint = PixmapPaint {
                quality: FilterQuality::Bicubic,
                ..PixmapPaint::default()
            };
            expected.draw_pixmap(0, 0, level.image.as_ref(), &paint, tr, None);
            level.draw(&mut pm, tr);
            assert!(pm.data() == expected.data(), "{scale} {shift}");
        }
    }
}

/// Checks that blur is off when still, zooming or at scene boundaries, and fast vertical movement follows the radius limit.
#[test]
fn scroll_blur_uses_local_motion() {
    let span = (1., 3.);
    let fast = |t: f32| (1., 0., t * 3000.);
    assert_eq!(scroll_radius(1., span, fast), 0);
    assert_eq!(scroll_radius(2., span, fast), 8);
    assert_eq!(scroll_radius(2., span, |_| (1., 5., 10.)), 0);
    assert_eq!(scroll_radius(2., span, |t| (t, 0., t * 1000.)), 0);
    assert_eq!(scroll_radius(2., span, |t| (1., t * 500., t * 1000.)), 0);
    assert_eq!(scroll_radius(2., span, |t| (1., 0., -t * 300.)), 2);
}

/// Checks that vertical averaging does not mix neighboring columns and keeps translucent colors and edge rows.
#[test]
fn scroll_blur_keeps_columns_separate() {
    let mut pm = Pixmap::new(2, 4).unwrap();
    pm.data_mut()[..4].copy_from_slice(&[60, 90, 0, 120]);
    blur_rows(&mut pm, 1);
    assert_eq!(&pm.data()[..4], &[40, 60, 0, 80]);
    assert_eq!(&pm.data()[8..12], &[20, 30, 0, 40]);
    assert!(
        pm.data()[4..8]
            .iter()
            .chain(&pm.data()[12..])
            .all(|b| *b == 0)
    );
}

/// Scroll effects cannot be set for several pages or a document without a camera.
#[test]
fn scroll_blur_requires_camera() {
    let mut body = serde_json::json!({"paper":{"paragraphs":["본문"]},"scroll_blur":true});
    assert!(!validate_body("document", &body).is_empty());
    body["camera"] = serde_json::json!([{"at":0,"zoom":1.5,"y":0.5,"dur":1.0}]);
    assert!(validate_body("document", &body).is_empty());
    body["pages"] = serde_json::json!([]);
    assert!(validate_body("document", &body).iter().any(
        |error| matches!(error, ValidationError::InvalidBody{msg,..} if msg.contains("scroll_blur"))
    ));
}

#[test]
fn line_ranges_follow_wrapping() {
    assert_eq!(
        line_ranges("가나 다라 마바", "가나 다라\n마바"),
        vec![(0, 5), (6, 8)]
    );
    assert_eq!(line_ranges("가나다라", "가나\n다라"), vec![(0, 2), (2, 4)]);
    assert_eq!(line_ranges("가나", "가나"), vec![(0, 2)]);
}

#[test]
fn phrase_is_found_by_char_index() {
    let p = vec!["첫 문단".to_string(), "둘째 문단의 구절과 구절".to_string()];
    assert_eq!(find_phrase(&p, "구절", 1), Some((1, 7, 9)));
    assert_eq!(find_phrase(&p, "구절", 2), Some((1, 11, 13)));
    assert_eq!(find_phrase(&p, "없음", 1), None);
}
