use std::path::Path;

use vengine_core::camera::{Camera, View, place, validate};
use vengine_core::*;

fn silent(path: &Path, secs: f32) {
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

fn timeline() -> (tempfile::TempDir, Timeline) {
    let dir = tempfile::tempdir().unwrap();
    silent(&dir.path().join("n01.wav"), 10.0);
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"채널 다","format":{"aspect":"16:9","fps":30},
            "lines":[{"id":"n01","narration":"가"}],
            "scenes":[{"kind":"card","lines":["n01"]}]}"#,
    )
    .unwrap();
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    (dir, tl)
}

const REST: View = View {
    x: 0.5,
    y: 0.5,
    zoom: 1.0,
};

fn close(a: f32, b: f32) -> bool {
    (a - b).abs() < 1e-3
}

#[test]
fn keys_ease_in_hold_and_return_to_rest() {
    let (_d, tl) = timeline();
    let v = serde_json::json!([
        {"at": 2.0, "x": 0.2, "y": 0.3, "zoom": 2.0, "dur": 1.0},
        {"at": 6.0, "zoom": 1.0, "dur": 1.0}
    ]);
    let cam = Camera::parse(Some(&v), &tl).unwrap().unwrap();
    assert!(close(cam.max_zoom(), 2.0));
    let s = cam.state(1.0, REST);
    assert!(close(s.zoom, 1.0) && close(s.x, 0.5));
    let s = cam.state(2.5, REST);
    assert!(close(s.x, 0.35) && close(s.y, 0.4), "{s:?}");
    assert!(close(s.zoom, 2.0f32.sqrt()), "{s:?}");
    let s = cam.state(4.0, REST);
    assert!(close(s.x, 0.2) && close(s.zoom, 2.0));
    let s = cam.state(8.0, REST);
    assert!(
        close(s.x, 0.5) && close(s.y, 0.5) && close(s.zoom, 1.0),
        "{s:?}"
    );
    let s = cam.state(
        8.0,
        View {
            x: 0.5,
            y: 0.0,
            zoom: 1.0,
        },
    );
    assert!(close(s.y, 0.0));
}

#[test]
fn next_key_starts_from_where_the_camera_is() {
    let (_d, tl) = timeline();
    let v = serde_json::json!([
        {"at": 2.0, "x": 0.0, "y": 0.5, "zoom": 2.0, "dur": 1.0},
        {"at": 2.5, "x": 1.0, "y": 0.5, "zoom": 2.0, "dur": 1.0}
    ]);
    let cam = Camera::parse(Some(&v), &tl).unwrap().unwrap();
    let before = cam.state(2.4999, REST);
    let after = cam.state(2.5001, REST);
    assert!((before.x - after.x).abs() < 0.01, "{before:?} {after:?}");
}

#[test]
fn missing_camera_is_none_and_bad_order_is_error() {
    let (_d, tl) = timeline();
    assert!(Camera::parse(None, &tl).unwrap().is_none());
    let v = serde_json::json!([{"at": 5.0, "zoom": 2.0}, {"at": 3.0, "zoom": 1.0}]);
    let e = Camera::parse(Some(&v), &tl).err().unwrap();
    assert!(e.contains("camera[1]"), "{e}");
}

#[test]
fn validate_names_field_and_index() {
    assert!(
        validate(
            &serde_json::json!([{"at": "n01.start", "x": 0.3, "y": 0.4, "zoom": 1.8, "dur": 1.2}])
        )
        .is_empty()
    );
    for (bad, word) in [
        (serde_json::json!({"at": 1}), "camera must be an array"),
        (serde_json::json!([{"x": 0.5}]), "camera[0]"),
        (
            serde_json::json!([{"at": 1, "zoom": 0.5}]),
            "camera[0].zoom",
        ),
        (serde_json::json!([{"at": 1, "zoom": 5}]), "camera[0].zoom"),
        (serde_json::json!([{"at": 1, "x": 1.5}]), "camera[0].x"),
        (serde_json::json!([{"at": 1, "dur": 0}]), "camera[0].dur"),
        (serde_json::json!([{"at": 1, "zom": 2}]), "zom"),
        (serde_json::json!([{"at": 4}, {"at": 2}]), "camera[1]"),
    ] {
        let e = validate(&bad);
        assert!(e.iter().any(|m| m.contains(word)), "{word}: {e:?}");
    }
}

#[test]
fn place_centers_small_page_and_clamps_big_page_inside_stage() {
    let stage = (0.0, 0.0, 1000.0, 500.0);
    let (s, l, t) = place(REST, (400.0, 300.0), stage, 0.0);
    assert!(
        close(s, 1.0) && close(l, 300.0) && close(t, 100.0),
        "{s} {l} {t}"
    );
    let (s, l, t) = place(
        View {
            x: 0.25,
            y: 0.5,
            zoom: 2.0,
        },
        (1000.0, 500.0),
        stage,
        0.0,
    );
    assert!(
        close(s, 2.0) && close(l, 0.0) && close(t, -250.0),
        "{s} {l} {t}"
    );
    let (_, l, _) = place(
        View {
            x: 0.0,
            y: 0.5,
            zoom: 2.0,
        },
        (1000.0, 500.0),
        stage,
        0.0,
    );
    assert!(close(l, 0.0), "{l}");
    let (_, l, _) = place(
        View {
            x: 1.0,
            y: 0.5,
            zoom: 2.0,
        },
        (1000.0, 500.0),
        stage,
        20.0,
    );
    assert!(close(l, 1000.0 - 20.0 - 2000.0), "{l}");
}

/// Keys with `aspect` are used only for that screen shape (derived shorts have separate portrait keys).
#[test]
fn aspect_keys_apply_only_to_their_frame() {
    let (_d, tl) = timeline();
    let v = serde_json::json!([
        {"at": 1.0, "x": 0.3, "zoom": 2.0, "aspect": "16:9"},
        {"at": 1.0, "x": 0.5, "zoom": 1.2, "aspect": "9:16"}
    ]);
    let wide = Camera::parse_for(Some(&v), &tl, false).unwrap().unwrap();
    let tall = Camera::parse_for(Some(&v), &tl, true).unwrap().unwrap();
    assert!(close(wide.state(5.0, REST).zoom, 2.0));
    assert!(close(tall.state(5.0, REST).zoom, 1.2));
    let only_tall = serde_json::json!([{"at": 1.0, "zoom": 1.5, "aspect": "9:16"}]);
    assert!(
        Camera::parse_for(Some(&only_tall), &tl, false)
            .unwrap()
            .is_none()
    );
    let e = validate(&serde_json::json!([{"at": 1.0, "aspect": "4:3"}]));
    assert!(e.iter().any(|m| m.contains("camera[0].aspect")), "{e:?}");
}
