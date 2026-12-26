use std::path::Path;

use vengine_core::{Episode, Timeline};
use vengine_map::audit::{MapFinding, audit_scene};

const W: u32 = 1920;
const H: u32 = 1080;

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

/// Makes an episode with a map scene (n02, 6 seconds) after a first scene (n01, 3 seconds) and audits the map scene.
fn audit(map_body: &str, size: (u32, u32)) -> Vec<MapFinding> {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_wav(&dir.path().join("audio/n02.wav"), 6.0);
    let aspect = if size.0 < size.1 { "9:16" } else { "16:9" };
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}},{{"id":"n02","narration":"나"}}],
          "scenes":[{{"kind":"card","lines":["n01"]}},{{"kind":"map","lines":["n02"],{map_body}}}]}}"#
    );
    let ep: Episode = serde_json::from_str(&ep).unwrap();
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let sc = &ep.scenes[1];
    audit_scene(sc, &tl, size, tl.scene_span(sc))
}

fn codes(f: &[MapFinding]) -> Vec<&'static str> {
    f.iter().map(|x| x.code).collect()
}

const STILL: &str = r#""camera":[{"at":"n02.start","lon":127.0,"lat":37.5,"zoom":3200}]"#;

#[test]
fn clean_scene_has_no_findings() {
    let f = audit(
        &format!(
            r#"{STILL},"pins":[{{"lon":127.0,"lat":37.5,"at":"n02.start+0.5","label":"서울"}}]"#
        ),
        (W, H),
    );
    assert!(f.is_empty(), "{f:?}");
}

#[test]
fn camera_moving_before_scene_start() {
    let f = audit(
        r#""camera":[{"at":0,"lon":-96,"lat":39,"zoom":700,"ease":false},{"at":"n02.start+1","lon":-80.8,"lat":38.7,"zoom":3200}]"#,
        (W, H),
    );
    assert_eq!(codes(&f), ["camera_moving_at_start"], "{f:?}");
    assert!(f[0].message.contains('%'));
}

#[test]
fn camera_holding_before_scene_is_fine() {
    let f = audit(
        r#""camera":[{"at":0,"lon":-96,"lat":39,"zoom":700,"ease":false},{"at":"n02.start","lon":-96,"lat":39,"zoom":700},{"at":"n02.start+2","lon":-80.8,"lat":38.7,"zoom":3200}]"#,
        (W, H),
    );
    assert!(f.is_empty(), "{f:?}");
}

#[test]
fn pin_sliding_while_camera_pans() {
    let f = audit(
        r#""camera":[{"at":"n02.start","lon":-96,"lat":39,"zoom":700},{"at":"n02.start+1.5","lon":-96,"lat":39,"zoom":700},{"at":"n02.end","lon":-80.8,"lat":38.7,"zoom":3200}],
           "pins":[{"lon":-81.9,"lat":38.9,"at":"n02.start+0.2","label":"데이터센터"}]"#,
        (W, H),
    );
    assert!(codes(&f).contains(&"mark_slides"), "{f:?}");
}

#[test]
fn pin_after_camera_settles_does_not_slide() {
    let f = audit(
        r#""camera":[{"at":"n02.start","lon":-96,"lat":39,"zoom":700},{"at":"n02.start+2","lon":-81.9,"lat":39.5,"zoom":3200}],
           "pins":[{"lon":-81.9,"lat":38.9,"at":"n02.start+2","label":"데이터센터"}]"#,
        (W, H),
    );
    assert!(f.is_empty(), "{f:?}");
}

#[test]
fn pin_outside_frame() {
    let f = audit(
        &format!(r#"{STILL},"pins":[{{"lon":-74.0,"lat":40.7,"at":"n02.start","label":"뉴욕"}}]"#),
        (W, H),
    );
    assert!(codes(&f).contains(&"mark_offscreen"), "{f:?}");
}

#[test]
fn pin_in_caption_band() {
    let f = audit(
        &format!(r#"{STILL},"pins":[{{"lon":127.0,"lat":30.0,"at":"n02.start"}}]"#),
        (W, H),
    );
    assert!(codes(&f).contains(&"mark_in_caption"), "{f:?}");
}

#[test]
fn globe_far_side_pin() {
    let f = audit(
        r#""projection":"globe","camera":[{"at":"n02.start","lon":127.0,"lat":37.5,"zoom":1.0}],
           "pins":[{"lon":-58.4,"lat":-34.6,"at":"n02.start","label":"부에노스아이레스"}]"#,
        (W, H),
    );
    assert!(codes(&f).contains(&"mark_far_side"), "{f:?}");
}

#[test]
fn mercator_latitude_limit() {
    let f = audit(
        r#""camera":[{"at":"n02.start","lon":15.6,"lat":88.0,"zoom":700}]"#,
        (W, H),
    );
    assert!(codes(&f).contains(&"lat_clipped"), "{f:?}");
    let g = audit(
        r#""projection":"globe","camera":[{"at":"n02.start","lon":15.6,"lat":88.0,"zoom":1.0}]"#,
        (W, H),
    );
    assert!(!codes(&g).contains(&"lat_clipped"), "{g:?}");
}

#[test]
fn zoom_beyond_shade_resolution() {
    let f = audit(
        r#""camera":[{"at":"n02.start","lon":127.0,"lat":37.5,"zoom":40000}]"#,
        (W, H),
    );
    assert_eq!(codes(&f), ["zoom_soft"], "{f:?}");
}

/// Wherever in the world the pin is placed (the date line, the equator, the prime meridian, high north and south latitudes), when the camera is on that place
/// the pin is near the middle of the screen and the audit is clean. The same at 9:16.
#[test]
fn pins_anywhere_in_the_world() {
    let places: &[(&str, f64, f64)] = &[
        ("Seoul", 126.98, 37.57),
        ("Suva (west of the date line)", 178.44, -18.14),
        ("Apia (east of the date line)", -171.76, -13.83),
        ("Quito (equator)", -78.47, -0.18),
        ("Greenwich", 0.0, 51.48),
        ("Longyearbyen", 15.63, 78.22),
        ("Ushuaia", -68.30, -54.80),
        ("McMurdo Station", 166.67, -77.85),
        ("Honolulu", -157.86, 21.31),
        ("Cape Town", 18.42, -33.92),
        ("Reykjavik", -21.94, 64.15),
        ("Sydney", 151.21, -33.87),
    ];
    for &(name, lon, lat) in places {
        for size in [(W, H), (1080, 1920)] {
            for (proj, zoom) in [("mercator", 3200.0), ("globe", 1.5)] {
                let body = format!(
                    r#""projection":"{proj}","camera":[{{"at":"n02.start","lon":{lon},"lat":{lat},"zoom":{zoom}}}],
                       "pins":[{{"lon":{lon},"lat":{lat},"at":"n02.start+0.3","label":"{name}"}}]"#
                );
                let f = audit(&body, size);
                assert!(f.is_empty(), "{name} {proj} {size:?}: {f:?}");
            }
        }
    }
}

/// Satellite imagery: at the zoom where it covers, measures by the limit of the photo source instead of the shading limit, and reports tiles missing from the cache.
/// The cache location (HOME) is changed to an empty temporary folder, so all checks that use HOME are gathered in this one test.
#[test]
fn imagery_zoom_limit_and_missing_tiles() {
    let home = tempfile::tempdir().unwrap();
    unsafe { std::env::set_var("HOME", home.path()) };
    let live = audit(
        r#""credit":"브이월드","imagery":{"source":"vworld-base"},"camera":[{"at":"n02.start","lon":126.978,"lat":37.567,"zoom":40000}]"#,
        (W, H),
    );
    assert!(live.is_empty(), "{live:?}");
    let credit = r#""credit":"위성 사진: USGS The National Map: Orthoimagery""#;
    let f = audit(
        &format!(
            r#"{credit},"imagery":{{"source":"usgs"}},"camera":[{{"at":"n02.start","lon":-77.04,"lat":38.9,"zoom":40000}}]"#
        ),
        (W, H),
    );
    assert_eq!(codes(&f), ["imagery_missing"], "{f:?}");
    assert!(f[0].message.contains("vengine data imagery"), "{f:?}");
    let f = audit(
        &format!(
            r#"{credit},"imagery":{{"source":"usgs"}},"camera":[{{"at":"n02.start","lon":-77.04,"lat":38.9,"zoom":8000000}}]"#
        ),
        (W, H),
    );
    let c = codes(&f);
    assert!(
        c.contains(&"zoom_soft") && c.contains(&"imagery_missing"),
        "{f:?}"
    );
    assert!(f.iter().any(|x| x.message.contains("usgs")), "{f:?}");
    let f = audit(
        &format!(
            r#"{credit},"imagery":{{"source":"usgs"}},"camera":[{{"at":"n02.start","lon":-77.04,"lat":38.9,"zoom":2000}}]"#
        ),
        (W, H),
    );
    assert!(f.is_empty(), "{f:?}");
}

#[test]
fn default_closeup_establishes_location_at_scene_time() {
    let dir = tempfile::tempdir().unwrap();
    write_wav(&dir.path().join("a.wav"), 8.);
    write_wav(&dir.path().join("b.wav"), 8.);
    let ep: Episode = serde_json::from_value(serde_json::json!({
        "channel":"test","format":{"aspect":"16:9","fps":30},
        "lines":[{"id":"a","narration":"앞"},{"id":"b","narration":"뒤"}],
        "scenes":[{"kind":"card","lines":["a"]},{"kind":"map","lines":["b"],
            "camera":[{"at":0,"lon":108.8,"lat":34.37,"zoom":6000}]}]
    }))
    .unwrap();
    let tl = Timeline::build(&ep, dir.path()).unwrap();
    let sc = &ep.scenes[1];
    let (start, end) = tl.scene_span(sc);
    let point = |t| {
        vengine_map::audit::screen_point(sc, &tl, (W, H), t, 118.8, 34.37)
            .unwrap()
            .0
    };
    assert!(point(start) < 1200.);
    assert_eq!(point(start), point(start + 0.8));
    assert!(point(start + 3.) > point(start) && point(start + 3.) < point(end));
    assert!((point(end) - 2007.2).abs() < 1.);
    assert!(audit_scene(sc, &tl, (W, H), (start, end)).is_empty());
}

#[test]
fn held_closeup_and_invisible_territory_are_reported() {
    let f = audit(
        r#""overview":false,"camera":[{"at":0,"lon":110,"lat":34,"zoom":6000}],
        "labels":[{"text":"중국","iso":"CHN","at":"n02.start"}],
        "highlight":[{"iso":"CHN","at":0,"until":1}]"#,
        (W, H),
    );
    assert!(codes(&f).contains(&"overview_missing"), "{f:?}");
    assert!(codes(&f).contains(&"territory_missing"), "{f:?}");
}

#[test]
fn historical_fill_needs_period_boundaries_and_credit() {
    let mut body = serde_json::json!({"camera":[{"at":0,"lon":110,"lat":34,"zoom":1100}],"territory_period":"진대","credit":"진대 추정","labels":[{"text":"진","iso":"QIN","at":0}]});
    assert!(!vengine_map::validate_body("map", &body).is_empty());
    body["data"] = serde_json::json!({"countries":"qin.geojson"});
    assert!(vengine_map::validate_body("map", &body).is_empty());
    body["credit"] = "현대".into();
    assert!(!vengine_map::validate_body("map", &body).is_empty());
}

#[test]
fn country_reference_and_authored_zoom_are_preserved() {
    let f = audit(
        r#""camera":[{"at":"n02.start","lon":108.8,"lat":34.37,"zoom":1110},
        {"at":"n02.start+1.5","lon":108.8,"lat":34.37,"zoom":1110},
        {"at":"n02.start+4","lon":108.8,"lat":34.37,"zoom":6000}],
        "labels":[{"iso":"CHN","territory":false,"text":"중국","at":"n02.start","until":"n02.start+0.5"}]"#,
        (W, H),
    );
    assert!(f.is_empty(), "{f:?}");
}

#[test]
fn rushed_zoom_triggers_review() {
    let f = audit(
        r#""camera":[{"at":"n02.start","lon":108,"lat":34,"zoom":1110},
        {"at":"n02.start+0.3","lon":108,"lat":34,"zoom":6000}]"#,
        (W, H),
    );
    assert!(codes(&f).contains(&"overview_timing"));
}

#[test]
fn zoom_keeps_territory_after_label_exit() {
    let body = r#""camera":[{"at":0,"lon":108,"lat":34,"zoom":6000}],
        "labels":[{"iso":"CHN","text":"중국","at":"n02.start","until":"n02.start+2"}]"#;
    assert!(audit(body, (W, H)).is_empty());
    let early =
        format!(r#"{body},"highlight":[{{"iso":"CHN","at":"n02.start","until":"n02.start+2"}}]"#);
    assert!(codes(&audit(&early, (W, H))).contains(&"territory_ends_early"));
}

#[test]
fn fixed_center_zoom_tracks_geography() {
    let marks = r#""pins":[{"lon":108.8,"lat":34.37,"label":"함양","at":"n02.start"}],"labels":[{"lon":111.9,"lat":38.6,"text":"황하","at":"n02.start"}]"#;
    for camera in [
        r#"[{"at":"n02.start","lon":108.9,"lat":36.3,"zoom":5000}]"#,
        r#"[{"at":"n02.start","lon":108.9,"lat":36.3,"zoom":1100},{"at":"n02.start+1","lon":108.9,"lat":36.3,"zoom":1100},{"at":"n02.start+3","lon":108.9,"lat":36.3,"zoom":5000}]"#,
    ] {
        let findings = audit(&format!(r#""camera":{camera},{marks}"#), (W, H));
        assert!(findings.is_empty(), "{findings:?}");
    }
}

#[test]
fn zoom_still_checks_edges_during_motion() {
    let f = audit(
        r#""camera":[{"at":"n02.start","lon":0,"lat":0,"zoom":1100},{"at":"n02.start+2","lon":0,"lat":0,"zoom":6000},{"at":"n02.end","lon":0,"lat":0,"zoom":1100}],"pins":[{"lon":11,"lat":0,"at":"n02.start","label":"점"}]"#,
        (W, H),
    );
    assert!(codes(&f).contains(&"mark_offscreen"), "{f:?}");
}

#[test]
fn movement_visibility_tracks_tip_and_badge() {
    let body = r#""camera":[{"at":"n02.start","lon":0,"lat":0,"zoom":2000}],"routes":[{"points":[[-5,0],[5,0]],"from":"n02.start","to":"n02.start+2","travel":{"at":"n02.start","cue":"장수가 퇴각했다"}}]"#;
    let clipped = |s: &str| {
        audit(s, (W, H))
            .iter()
            .any(|m| m.code == "movement_clipped")
    };
    assert!(!clipped(body));
    assert!(clipped(&body.replace("[5,0]", "[40,0]")));
    assert!(clipped(&body.replace("[5,0]", "[5,14]")));
}
