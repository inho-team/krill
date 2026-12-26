use std::f64::consts::PI;
use std::path::Path;

use tiny_skia::Pixmap;
use vengine_core::{DrawCtx, Episode, PrepareCtx, SceneRenderer, Theme, Timeline};
use vengine_map::camera::{CamKey, interpolate, merc};
use vengine_map::countries::parse_countries;
use vengine_map::labels::anchor;
use vengine_map::shade::{load_shade, load_shade_cached};
use vengine_map::{MapScene, partial_polyline};

const W: u32 = 1920;
const H: u32 = 1080;

fn feature(iso: &str, ring: &[(f64, f64)]) -> String {
    let pts: Vec<String> = ring.iter().map(|(x, y)| format!("[{x},{y}]")).collect();
    format!(
        r#"{{"type":"Feature","properties":{{"ADM0_A3":"{iso}"}},"geometry":{{"type":"Polygon","coordinates":[[{}]]}}}}"#,
        pts.join(",")
    )
}

fn boxed(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<(f64, f64)> {
    vec![(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]
}

fn geojson(features: &[String]) -> String {
    format!(
        r#"{{"type":"FeatureCollection","features":[{}]}}"#,
        features.join(",")
    )
}

/// An 8×4 grayscale TIFF. Every value is flat land (206).
fn write_tiff(path: &Path) {
    use tiff::encoder::{TiffEncoder, colortype::Gray8};
    let mut data = vec![206u8; 8 * 4];
    data[0] = 64;
    let f = std::fs::File::create(path).unwrap();
    TiffEncoder::new(f)
        .unwrap()
        .write_image::<Gray8>(8, 4, &data)
        .unwrap();
}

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

struct Fixture {
    dir: tempfile::TempDir,
}

impl Fixture {
    fn new() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        std::fs::write(
            p.join("countries.geojson"),
            geojson(&[
                feature("AAA", &boxed(10.0, 0.0, 30.0, 20.0)),
                feature("BBB", &boxed(-40.0, -20.0, -10.0, 20.0)),
            ]),
        )
        .unwrap();
        std::fs::write(p.join("empty.geojson"), geojson(&[])).unwrap();
        write_tiff(&p.join("shade.tif"));
        std::fs::create_dir_all(p.join("audio")).unwrap();
        write_wav(&p.join("audio/n01.wav"), 3.0);
        Fixture { dir }
    }

    /// scene_body: fields other than kind, lines and data (a string of the inside of a JSON object)
    fn render(&self, countries: &str, scene_body: &str, t: f32) -> Pixmap {
        self.render_with(&Theme::default(), countries, scene_body, t)
    }

    fn prepare(
        &self,
        theme: &Theme,
        countries: &str,
        scene_body: &str,
    ) -> (Result<MapScene, vengine_core::Error>, Timeline, Episode) {
        let p = self.dir.path();
        let ep = format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
              "lines":[{{"id":"n01","narration":"가"}}],
              "scenes":[{{"kind":"map","lines":["n01"],"grain":0,"shake":false,
                "data":{{"countries":"{countries}","shade":"shade.tif"}},{scene_body}}}]}}"#
        );
        let ep: Episode = serde_json::from_str(&ep).unwrap();
        let tl = Timeline::build(&ep, &p.join("audio")).unwrap();
        let mut sc = MapScene::from_scene(&ep.scenes[0]).unwrap();
        let r = sc
            .prepare(&PrepareCtx {
                size: (W, H),
                theme,
                timeline: &tl,
                episode_dir: p,
            })
            .map(|_| sc);
        (r, tl, ep)
    }

    fn render_with(&self, theme: &Theme, countries: &str, scene_body: &str, t: f32) -> Pixmap {
        let (sc, tl, ep) = self.prepare(theme, countries, scene_body);
        let sc = sc.unwrap();
        let span = tl.scene_span(&ep.scenes[0]);
        let mut pm = Pixmap::new(W, H).unwrap();
        sc.draw(
            &mut pm,
            &DrawCtx {
                t,
                frame: (t * 30.0) as u32,
                span,
                size: (W, H),
                theme,
                timeline: &tl,
            },
        );
        pm
    }
}

fn px(pm: &Pixmap, x: u32, y: u32) -> [u8; 3] {
    let c = pm.pixel(x, y).unwrap();
    [c.red(), c.green(), c.blue()]
}

fn near(a: [u8; 3], b: [u8; 3], tol: i32) -> bool {
    a.iter()
        .zip(b)
        .all(|(x, y)| (*x as i32 - y as i32).abs() <= tol)
}

#[test]
fn merc_known() {
    assert_eq!(merc(0.0, 0.0), (0.0, 0.0));
    assert!((merc(180.0, 0.0).0 - PI).abs() < 1e-12);
}

#[test]
fn camera_short_way() {
    let keys = [
        CamKey {
            t: 0.0,
            lon: 170.0,
            lat: 0.0,
            zoom: 1000.0,
            ease: false,
        },
        CamKey {
            t: 1.0,
            lon: -170.0,
            lat: 0.0,
            zoom: 1000.0,
            ease: false,
        },
    ];
    let lon = interpolate(&keys, 0.5).cx.to_degrees();
    assert!((lon.abs() - 180.0).abs() < 1e-6, "lon = {lon}");
    let end = interpolate(&keys, 1.0).cx.to_degrees();
    assert!(((end - (-170.0)).rem_euclid(360.0)) < 1e-6, "end = {end}");
}

#[test]
fn camera_zoom_is_log_interpolated() {
    let keys = [
        CamKey {
            t: 0.0,
            lon: 0.0,
            lat: 0.0,
            zoom: 100.0,
            ease: false,
        },
        CamKey {
            t: 1.0,
            lon: 0.0,
            lat: 0.0,
            zoom: 400.0,
            ease: false,
        },
    ];
    assert!((interpolate(&keys, 0.5).s - 200.0).abs() < 1e-6);
    assert!((interpolate(&keys, -1.0).s - 100.0).abs() < 1e-6);
    assert!((interpolate(&keys, 5.0).s - 400.0).abs() < 1e-6);
}

#[test]
fn highlight_color_after_at() {
    let fx = Fixture::new();
    let body =
        r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}],"highlight":[{"iso":"AAA","at":1.0}]"#;
    let theme = Theme::default().color;
    let mix = |a: u8, b: u8, k: f32| (a as f32 + (b as f32 - a as f32) * k).round() as u8;
    let land = [
        mix(theme.bg[0], theme.muted[0], 0.45),
        mix(theme.bg[1], theme.muted[1], 0.45),
        mix(theme.bg[2], theme.muted[2], 0.45),
    ];
    let hl = [theme.highlight[0], theme.highlight[1], theme.highlight[2]];

    let before = px(&fx.render("countries.geojson", body, 0.5), W / 2, H / 2);
    assert!(
        near(before, land, 6),
        "before the highlight {before:?}, land color {land:?}"
    );
    let after = px(&fx.render("countries.geojson", body, 2.0), W / 2, H / 2);
    assert!(
        near(after, hl, 6),
        "after the highlight {after:?}, highlight color {hl:?}"
    );
}

#[test]
fn wraps_dateline() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":170,"lat":0,"zoom":330}]"#;
    let map = fx.render("countries.geojson", body, 1.0);
    let sea = fx.render("empty.geojson", body, 1.0);
    let x = W - 1;
    let land_rows = (0..H)
        .filter(|&y| !near(px(&map, x, y), px(&sea, x, y), 3))
        .count();
    assert!(
        land_rows > 50,
        "{land_rows} land pixels in the rightmost column"
    );
}

#[test]
fn label_inside_crescent() {
    let mut ring = Vec::new();
    for i in 0..=40 {
        let a = PI / 2.0 + PI * i as f64 / 40.0;
        ring.push((10.0 * a.cos(), 10.0 * a.sin()));
    }
    for i in 0..=40 {
        let a = -PI / 2.0 - PI * i as f64 / 40.0;
        ring.push((4.0 + 7.0 * a.cos(), 7.0 * a.sin()));
    }
    ring.push(ring[0]);
    let cs = parse_countries(&geojson(&[feature("CRS", &ring)])).unwrap();
    let (lon, lat) = anchor(&cs[0]);
    let inside_outer = lon * lon + lat * lat < 100.0;
    let outside_inner = (lon - 4.0).powi(2) + lat * lat > 49.0;
    assert!(
        inside_outer && outside_inner && lon < 0.0,
        "anchor = ({lon}, {lat})"
    );
}

#[test]
fn shade_reads_tiff() {
    let fx = Fixture::new();
    let s = load_shade(&fx.dir.path().join("shade.tif")).unwrap();
    assert!((s.sample(0.0, 0.0) - 206.0).abs() < 1e-3);
    assert!((s.sample(-157.5, 67.5) - 64.0).abs() < 1e-3);
}

#[test]
fn missing_data_says_fetch() {
    let fx = Fixture::new();
    let p = fx.dir.path();
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"채널 다","format":{"aspect":"16:9","fps":30},"lines":[{"id":"n01","narration":"가"}],
            "scenes":[{"kind":"map","lines":["n01"],"camera":[{"at":0,"lon":0,"lat":0,"zoom":330}],
            "data":{"countries":"없음.geojson","shade":"없음.tif"}}]}"#,
    )
    .unwrap();
    let tl = Timeline::build(&ep, &p.join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = MapScene::from_scene(&ep.scenes[0]).unwrap();
    let err = sc
        .prepare(&PrepareCtx {
            size: (W, H),
            theme: &theme,
            timeline: &tl,
            episode_dir: p,
        })
        .unwrap_err();
    assert!(err.to_string().contains("vengine data fetch"), "{err}");
}

#[test]
fn partial_polyline_by_length() {
    let pts = [(0.0, 0.0), (10.0, 0.0), (10.0, 10.0)];
    let half = partial_polyline(&pts, 0.75);
    assert_eq!(half.len(), 3);
    assert!(
        (half[2].0 - 10.0).abs() < 1e-5 && (half[2].1 - 5.0).abs() < 1e-5,
        "{half:?}"
    );
    assert_eq!(partial_polyline(&pts, 1.0), pts.to_vec());
    assert!(partial_polyline(&pts, 0.0).len() <= 1);
}

#[test]
fn route_draws_progressively() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}],
                  "routes":[{"points":[[15,10],[25,10]],"from":1.0,"to":2.0}]"#;
    let accent = Theme::default().color.accent;
    let accent = [accent[0], accent[1], accent[2]];
    let pm = fx.render("countries.geojson", body, 1.5);
    assert!(
        near(px(&pm, 820, H / 2), accent, 6),
        "front of the route {:?}",
        px(&pm, 820, H / 2)
    );
    assert!(
        !near(px(&pm, 1100, H / 2), accent, 40),
        "back of the route {:?}",
        px(&pm, 1100, H / 2)
    );
    let done = fx.render("countries.geojson", body, 2.5);
    assert!(
        near(px(&done, 1100, H / 2), accent, 6),
        "after it is fully drawn {:?}",
        px(&done, 1100, H / 2)
    );
}

#[test]
fn two_highlights_both_visible() {
    let fx = Fixture::new();
    let body = r##""camera":[{"at":0,"lon":0,"lat":0,"zoom":1000}],
                   "highlight":[{"iso":"AAA","at":0.5,"color":"#FF0000"},{"iso":"BBB","at":1.0,"until":2.8,"color":"#00FF00"}]"##;
    let pm = fx.render("countries.geojson", body, 2.0);
    let a = px(&pm, 1309, 365);
    let b = px(&pm, 524, 540);
    assert!(near(a, [255, 0, 0], 8), "A {a:?}");
    assert!(near(b, [0, 255, 0], 8), "B {b:?}");
}

#[test]
fn highlight_until_must_follow_at() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":0,"lat":0,"zoom":1000}],"highlight":[{"iso":"AAA","at":2.0,"until":1.0}]"#;
    let (r, _, _) = fx.prepare(&Theme::default(), "countries.geojson", body);
    let err = r.err().expect("an error is expected").to_string();
    assert!(
        err.contains("map scene(n01)") && err.contains("until"),
        "{err}"
    );
}

#[test]
fn pin_uses_ink_on_same_color_highlight() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}],
                  "highlight":[{"iso":"AAA","at":0}],"pins":[{"lon":20,"lat":10,"at":0}]"#;
    let mut same = Theme::default();
    same.color.highlight = [0xFF, 0xD2, 0x3F, 255];
    same.color.accent = [0xFF, 0xD2, 0x3F, 255];
    same.color.ink = [0xF6, 0xF1, 0xE3, 255];
    let pm = fx.render_with(&same, "countries.geojson", body, 2.0);
    let c = px(&pm, W / 2, H / 2 - 30);
    assert!(
        near(c, [0xF6, 0xF1, 0xE3], 6),
        "pin on the same color {c:?}"
    );

    let def = Theme::default();
    let pm = fx.render_with(&def, "countries.geojson", body, 2.0);
    let c = px(&pm, W / 2, H / 2 - 30);
    assert!(
        near(
            c,
            [
                def.color.accent[0],
                def.color.accent[1],
                def.color.accent[2]
            ],
            6
        ),
        "pin on a different color {c:?}"
    );
}

#[test]
fn shade_cache_shares_arc() {
    let fx = Fixture::new();
    let p = fx.dir.path().join("shade.tif");
    let a = load_shade_cached(&p).unwrap();
    let b = load_shade_cached(&p).unwrap();
    assert!(std::sync::Arc::ptr_eq(&a, &b));
}

#[test]
fn validate_rejects_unknown_line_in_map_body() {
    let ep: Episode = serde_json::from_str(
        r#"{"channel":"채널 다","format":{"aspect":"16:9","fps":30},
          "lines":[{"id":"n01","narration":"가"}],
          "scenes":[{"kind":"map","lines":["n01"],
            "camera":[{"at":"n01.start","lon":0,"lat":0,"zoom":300}],
            "highlight":[{"iso":"AAA","at":"n77.end-0.2"}]}]}"#,
    )
    .unwrap();
    let errs = vengine_core::validate(&ep).unwrap_err();
    let m = errs.iter().map(|e| e.to_string()).collect::<String>();
    assert!(
        m.contains("scene 1(map).highlight[0].at") && m.contains("n77"),
        "{m}"
    );
    assert_eq!(errs.len(), 1);
}

#[test]
fn tall_frame_applies_zoom_075() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":650}]"#;
    let render = |size: (u32, u32), countries: &str| {
        let p = fx.dir.path();
        let ep = format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"9:16","fps":30}},
              "lines":[{{"id":"n01","narration":"가"}}],
              "scenes":[{{"kind":"map","lines":["n01"],"grain":0,"shake":false,
                "data":{{"countries":"{countries}","shade":"shade.tif"}},{body}}}]}}"#
        );
        let ep: Episode = serde_json::from_str(&ep).unwrap();
        let tl = Timeline::build(&ep, &p.join("audio")).unwrap();
        let theme = Theme::default();
        let mut sc = MapScene::from_scene(&ep.scenes[0]).unwrap();
        sc.prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: p,
        })
        .unwrap();
        let span = tl.scene_span(&ep.scenes[0]);
        let mut pm = Pixmap::new(size.0, size.1).unwrap();
        sc.draw(
            &mut pm,
            &DrawCtx {
                t: 1.0,
                frame: 30,
                span,
                size,
                theme: &theme,
                timeline: &tl,
            },
        );
        pm
    };
    let width_on_center_row = |size: (u32, u32)| {
        let (map, sea) = (
            render(size, "countries.geojson"),
            render(size, "empty.geojson"),
        );
        let y = size.1 / 2;
        (size.0 / 2 - 120..size.0 / 2 + 120)
            .filter(|&x| !near(px(&map, x, y), px(&sea, x, y), 3))
            .count() as f32
    };
    let wide = width_on_center_row((1920, 1080));
    let tall = width_on_center_row((1080, 1920));
    assert!((wide - 226.9).abs() < 8.0, "landscape {wide}");
    assert!((tall - 170.2).abs() < 8.0, "portrait {tall}");
}

const ROUTE_BODY: &str = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}]"#;

fn accent3() -> [u8; 3] {
    let a = Theme::default().color.accent;
    [a[0], a[1], a[2]]
}

fn ink3() -> [u8; 3] {
    let a = Theme::default().color.ink;
    [a[0], a[1], a[2]]
}

impl Fixture {
    /// Makes a solid-color PNG (size×size).
    fn png(&self, name: &str, rgb: [u8; 3], size: u32) {
        let mut pm = Pixmap::new(size, size).unwrap();
        pm.fill(tiny_skia::Color::from_rgba8(rgb[0], rgb[1], rgb[2], 255));
        pm.save_png(self.dir.path().join(name)).unwrap();
    }

    fn render_logged(
        &self,
        size: (u32, u32),
        scene_body: &str,
        t: f32,
    ) -> (Pixmap, Vec<vengine_core::TextBox>) {
        let p = self.dir.path();
        let aspect = if size.0 < size.1 { "9:16" } else { "16:9" };
        let ep = format!(
            r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
              "lines":[{{"id":"n01","narration":"가"}}],
              "scenes":[{{"kind":"map","lines":["n01"],"grain":0,"shake":false,
                "data":{{"countries":"countries.geojson","shade":"shade.tif"}},{scene_body}}}]}}"#
        );
        let ep: Episode = serde_json::from_str(&ep).unwrap();
        let tl = Timeline::build(&ep, &p.join("audio")).unwrap();
        let theme = Theme::default();
        let mut sc = MapScene::from_scene(&ep.scenes[0]).unwrap();
        sc.prepare(&PrepareCtx {
            size,
            theme: &theme,
            timeline: &tl,
            episode_dir: p,
        })
        .unwrap();
        let span = tl.scene_span(&ep.scenes[0]);
        let mut pm = Pixmap::new(size.0, size.1).unwrap();
        let mut log = Vec::new();
        sc.draw_logged(
            &mut pm,
            &DrawCtx {
                t,
                frame: (t * 30.0) as u32,
                span,
                size,
                theme: &theme,
                timeline: &tl,
            },
            &mut log,
        );
        (pm, log)
    }
}

/// Horizontal route from longitude 15 to 25° (latitude 10°, screen y=540): x 785–1134
fn route(extra: &str) -> String {
    format!(r#"{ROUTE_BODY},"routes":[{{"points":[[15,10],[25,10]],"from":0.0,"to":0.5{extra}}}]"#)
}

#[test]
fn route_dashed_and_dotted_leave_gaps() {
    let fx = Fixture::new();
    let count = |body: &str| {
        let pm = fx.render("countries.geojson", body, 2.0);
        (820..1080)
            .filter(|&x| near(px(&pm, x, H / 2), accent3(), 20))
            .count()
    };
    let solid = count(&route(""));
    let dashed = count(&route(r#","style":"dashed""#));
    let dotted = count(&route(r#","style":"dotted""#));
    assert_eq!(solid, 260, "a solid line has no gaps");
    assert!(dashed > 80 && dashed < 230, "dashed line (dashed) {dashed}");
    assert!(
        dotted > 20 && dotted < dashed,
        "dots (dotted) {dotted}, dashed {dashed}"
    );
}

#[test]
fn route_arrow_can_be_turned_off() {
    let fx = Fixture::new();
    let with = fx.render("countries.geojson", &route(""), 2.0);
    let without = fx.render("countries.geojson", &route(r#","arrow":false"#), 2.0);
    assert!(
        near(px(&with, 1115, H / 2 + 7), accent3(), 20),
        "an arrowhead by default {:?}",
        px(&with, 1115, H / 2 + 7)
    );
    assert!(
        !near(px(&without, 1115, H / 2 + 7), accent3(), 60),
        "arrow:false {:?}",
        px(&without, 1115, H / 2 + 7)
    );
}

#[test]
fn route_width_and_color() {
    let fx = Fixture::new();
    let wide = fx.render(
        "countries.geojson",
        &route(r##","width":20,"color":"#00FF00""##),
        2.0,
    );
    assert!(
        near(px(&wide, 900, H / 2 + 8), [0, 255, 0], 10),
        "{:?}",
        px(&wide, 900, H / 2 + 8)
    );
    let thin = fx.render("countries.geojson", &route(""), 2.0);
    assert!(
        !near(px(&thin, 900, H / 2 + 8), accent3(), 40),
        "6px wide by default"
    );
}

#[test]
fn route_curve_bends_toward_pole() {
    let fx = Fixture::new();
    let pm = fx.render("countries.geojson", &route(r#","curve":0.5"#), 2.0);
    assert!(
        !near(px(&pm, 960, H / 2), accent3(), 40),
        "the straight place must be empty"
    );
    let hit = (H / 2 - 60..H / 2 - 25).find(|&y| near(px(&pm, 960, y), accent3(), 20));
    assert!(
        hit.is_some_and(|y| (y as i32 - (H / 2 - 44) as i32).abs() <= 6),
        "bent place {hit:?}"
    );
}

#[test]
fn route_travel_token_moves_along_path() {
    let fx = Fixture::new();
    let body = route(r#","arrow":false,"travel":{"at":1.0,"dur":2.0}"#);
    let tok = |t: f32, x: u32| px(&fx.render("countries.geojson", &body, t), x, H / 2);
    assert!(
        near(tok(0.8, 960), accent3(), 20),
        "no token before departure"
    );
    assert!(
        near(tok(2.0, 960), ink3(), 30),
        "the token is in the middle at the middle time {:?}",
        tok(2.0, 960)
    );
    assert!(
        !near(tok(2.0, 800), ink3(), 30),
        "not at the start point at the middle time"
    );
    assert!(
        near(tok(3.5, 1132), ink3(), 30),
        "stays at the end point after arriving {:?}",
        tok(3.5, 1132)
    );
}

#[test]
fn route_until_fades_out() {
    let fx = Fixture::new();
    let body = route(r#","until":1.0"#);
    assert!(near(
        px(&fx.render("countries.geojson", &body, 0.9), 900, H / 2),
        accent3(),
        20
    ));
    assert!(!near(
        px(&fx.render("countries.geojson", &body, 2.0), 900, H / 2),
        accent3(),
        60
    ));
}

#[test]
fn marker_badge_is_circular_and_pops_in() {
    let fx = Fixture::new();
    fx.png("flag.png", [255, 0, 0], 64);
    let body = format!(
        r#"{ROUTE_BODY},"markers":[{{"id":"a","lon":20,"lat":10,"at":1.0,"image":"flag.png","rights":"자체 제작","size":96,"label":"가나다"}}]"#
    );
    let (before, _) = fx.render_logged((W, H), &body, 0.9);
    assert!(
        !near(px(&before, W / 2, H / 2), [255, 0, 0], 40),
        "before appearing"
    );
    let (pm, log) = fx.render_logged((W, H), &body, 2.0);
    assert!(
        near(px(&pm, W / 2, H / 2), [255, 0, 0], 10),
        "middle {:?}",
        px(&pm, W / 2, H / 2)
    );
    assert!(
        near(px(&pm, W / 2 + 30, H / 2 - 30), [255, 0, 0], 10),
        "inside the circle"
    );
    assert!(
        !near(px(&pm, W / 2 + 46, H / 2 - 46), [255, 0, 0], 60),
        "corner outside the circle {:?}",
        px(&pm, W / 2 + 46, H / 2 - 46)
    );
    assert_eq!(log.len(), 1, "one label is recorded");
    assert!(
        log[0].px >= 28.0 && log[0].x > W as f32 / 2.0 + 48.0,
        "{:?}",
        log[0]
    );
    let (mid, _) = fx.render_logged((W, H), &body, 1.08);
    assert!(
        !near(px(&mid, W / 2 + 40, H / 2), [255, 0, 0], 40),
        "size while appearing"
    );
}

#[test]
fn callout_follows_camera_and_side() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000,"ease":false},{"at":3,"lon":23,"lat":10,"zoom":2000,"ease":false}],
        "callouts":[{"lon":20,"lat":10,"title":"호르무즈 해협","sub":"하루 2천만 배럴","side":"right","at":0.5},
                    {"lon":20,"lat":10,"title":"왼쪽","side":"left","at":0.5}]"#;
    let (_, a) = fx.render_logged((W, H), body, 1.0);
    let (_, b) = fx.render_logged((W, H), body, 2.0);
    assert_eq!(a.len(), 3, "title, subtitle, title {a:?}");
    assert!(a.iter().all(|t| t.px >= 28.0));
    let shift = b[0].x - a[0].x;
    assert!(
        (shift + 34.9).abs() < 1.5,
        "camera movement of 1° = -34.9px, actual {shift}"
    );
    let ax = 960.0 - 34.9;
    assert!(a[0].x > ax + 40.0, "right card {:?}", a[0]);
    assert!(a[2].x + a[2].w < ax - 40.0, "left card {:?}", a[2]);
}

#[test]
fn callout_avoids_caption_band_in_tall() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}],
        "callouts":[{"lon":20,"lat":3,"title":"자막 자리 근처","sub":"카드를 옮긴다","at":0}]"#;
    let (_, log) = fx.render_logged((1080, 1920), body, 1.0);
    assert_eq!(log.len(), 2);
    for t in &log {
        let (top, bot) = (t.y, t.y + t.h);
        assert!(
            bot < 1920.0 * 0.55 || top > 1920.0 * 0.70,
            "overlaps the subtitles {t:?}"
        );
        assert!(t.x >= 0.0 && t.x + t.w <= 1080.0, "off the screen {t:?}");
    }
}

#[test]
fn link_between_markers_draws_and_labels() {
    let fx = Fixture::new();
    fx.png("a.png", [255, 0, 0], 32);
    let body = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}],
        "markers":[{"id":"a","lon":15,"lat":10,"at":0,"image":"a.png","rights":"자체"},
                   {"id":"b","lon":25,"lat":10,"at":0,"image":"a.png","rights":"자체"}],
        "links":[{"from":"a","to":"b","label":"원유","at":1.0,"arrow":false}]"#;
    let (before, _) = fx.render_logged((W, H), body, 0.9);
    let (after, log) = fx.render_logged((W, H), body, 2.5);
    assert!(
        !near(px(&before, 860, H / 2), ink3(), 40),
        "before appearing"
    );
    assert!(
        near(px(&after, 860, H / 2), ink3(), 30),
        "link {:?}",
        px(&after, 860, H / 2)
    );
    assert_eq!(log.len(), 1);
    assert!(
        (log[0].x + log[0].w / 2.0 - 960.0).abs() < 4.0 && log[0].px >= 28.0,
        "the label is in the middle {:?}",
        log[0]
    );
}

#[test]
fn link_accepts_coordinates() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}],
        "links":[{"from":[15,10],"to":[25,10],"at":0,"style":"solid","arrow":false}]"#;
    let (pm, _) = fx.render_logged((W, H), body, 2.0);
    assert!(
        near(px(&pm, 900, H / 2), ink3(), 30),
        "{:?}",
        px(&pm, 900, H / 2)
    );
}

#[test]
fn map_extension_validation_messages() {
    let check = |body: &str| -> String {
        let v: serde_json::Value = serde_json::from_str(&format!("{{{body}}}")).unwrap();
        vengine_map::validate_body("map", &v)
            .iter()
            .map(|e| e.to_string())
            .collect::<Vec<_>>()
            .join("\n")
    };
    let cam = r#""camera":[{"at":0,"lon":0,"lat":0,"zoom":300}]"#;
    let m = check(&format!(
        r#"{cam},"routes":[{{"points":[[0,0],[1,1]],"from":0,"to":1,"style":"wavy","curve":2}}]"#
    ));
    assert!(m.contains("routes[0]") && m.contains("style"), "{m}");
    let m = check(&format!(
        r#"{cam},"routes":[{{"points":[[0,0],[1,1]],"from":0,"to":1,"curve":2}}]"#
    ));
    assert!(m.contains("routes[0]") && m.contains("curve"), "{m}");
    let m = check(&format!(
        r#"{cam},"markers":[{{"lon":0,"lat":0,"at":0,"image":"a.png"}}]"#
    ));
    assert!(m.contains("markers[0]") && m.contains("rights"), "{m}");
    let m = check(&format!(
        r#"{cam},"markers":[{{"lon":0,"lat":0,"at":0,"image":"a.png","rights":"x","colour":"red"}}]"#
    ));
    assert!(m.contains("markers[0]") && m.contains("colour"), "{m}");
    let m = check(&format!(
        r#"{cam},"links":[{{"from":"zz","to":[1,1],"at":0}}]"#
    ));
    assert!(m.contains("links[0]") && m.contains("zz"), "{m}");
    let m = check(&format!(
        r#"{cam},"callouts":[{{"lon":0,"lat":0,"title":" ","at":0,"side":"up"}}]"#
    ));
    assert!(m.contains("callouts[0]"), "{m}");
    assert_eq!(check(cam), "", "the existing body has no errors");
}

#[test]
fn marker_label_avoids_caption_band_in_tall() {
    let fx = Fixture::new();
    fx.png("a.png", [255, 0, 0], 32);
    let body = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}],
        "markers":[{"lon":20,"lat":8.55,"at":0,"image":"a.png","rights":"자체","size":96,"label":"싱가포르","label_side":"below"}]"#;
    let (_, log) = fx.render_logged((1080, 1920), body, 2.0);
    assert_eq!(log.len(), 1);
    let t = &log[0];
    assert!(
        t.y + t.h < 1920.0 * 0.55 || t.y > 1920.0 * 0.70,
        "overlaps the subtitles {t:?}"
    );
}

/// Draws one globe scene (with a given size, text boxes included). The shading raster is the fixture's small shade.tif.
fn globe(
    fx: &Fixture,
    size: (u32, u32),
    countries: &str,
    scene_body: &str,
    t: f32,
) -> (Pixmap, Vec<vengine_core::TextBox>) {
    globe_data(
        fx,
        size,
        &format!(r#""countries":"{countries}","shade":"shade.tif""#),
        scene_body,
        t,
    )
}

/// Same as `globe` but takes the inside of the data object directly
fn globe_data(
    fx: &Fixture,
    size: (u32, u32),
    data: &str,
    scene_body: &str,
    t: f32,
) -> (Pixmap, Vec<vengine_core::TextBox>) {
    let p = fx.dir.path();
    let aspect = if size.0 < size.1 { "9:16" } else { "16:9" };
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"{aspect}","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"map","lines":["n01"],"grain":0,"shake":false,"projection":"globe",
            "data":{{{data}}},{scene_body}}}]}}"#
    );
    let ep: Episode = serde_json::from_str(&ep).unwrap();
    let tl = Timeline::build(&ep, &p.join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = MapScene::from_scene(&ep.scenes[0]).unwrap();
    sc.prepare(&PrepareCtx {
        size,
        theme: &theme,
        timeline: &tl,
        episode_dir: p,
    })
    .unwrap();
    let span = tl.scene_span(&ep.scenes[0]);
    let mut pm = Pixmap::new(size.0, size.1).unwrap();
    let mut log = Vec::new();
    sc.draw_logged(
        &mut pm,
        &DrawCtx {
            t,
            frame: (t * 30.0) as u32,
            span,
            size,
            theme: &theme,
            timeline: &tl,
        },
        &mut log,
    );
    (pm, log)
}

fn lum3(c: [u8; 3]) -> i32 {
    c.iter().map(|v| *v as i32).sum::<i32>()
}

#[test]
fn globe_draws_ocean_disc_and_atmosphere() {
    let fx = Fixture::new();
    let (pm, _) = globe(
        &fx,
        (W, H),
        "empty.geojson",
        r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":1}]"#,
        1.0,
    );
    let (cx, cy, r) = vengine_map::globe::disc((W, H), 1.0);
    let center = px(&pm, cx as u32, cy as u32);
    let space = px(&pm, 40, 40);
    assert!(!near(center, space, 10), "sea {center:?} space {space:?}");
    let ring = px(&pm, (cx + r + 6.0) as u32, cy as u32);
    let far = px(&pm, (cx + r + 120.0) as u32, cy as u32);
    assert!(
        lum3(ring) > lum3(far) + 8,
        "atmosphere band {ring:?} outside {far:?}"
    );
    let (_, ty, tr) = vengine_map::globe::disc((1080, 1920), 1.0);
    assert!(
        ty + tr < 1920.0 * 0.55,
        "bottom end of the portrait disc {}",
        ty + tr
    );
}

#[test]
fn globe_shows_front_country_and_hides_back_country() {
    let fx = Fixture::new();
    let front = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":1}]"#;
    let back = r#""camera":[{"at":0,"lon":-160,"lat":-10,"zoom":1}]"#;
    let (cx, cy, _) = vengine_map::globe::disc((W, H), 1.0);
    let (a, _) = globe(&fx, (W, H), "countries.geojson", front, 1.0);
    let (a0, _) = globe(&fx, (W, H), "empty.geojson", front, 1.0);
    assert!(
        !near(
            px(&a, cx as u32, cy as u32),
            px(&a0, cx as u32, cy as u32),
            6
        ),
        "the country on the front must be visible"
    );
    let (b, _) = globe(&fx, (W, H), "countries.geojson", back, 1.0);
    let (b0, _) = globe(&fx, (W, H), "empty.geojson", back, 1.0);
    let diff = (0..H)
        .step_by(8)
        .flat_map(|y| (0..W).step_by(8).map(move |x| (x, y)))
        .filter(|&(x, y)| !near(px(&b, x, y), px(&b0, x, y), 6))
        .count();
    assert_eq!(diff, 0, "the country on the back is not drawn");
}

#[test]
fn globe_rotation_is_smooth_and_deterministic() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":0,"lat":10,"zoom":1,"ease":false},{"at":3,"lon":60,"lat":10,"zoom":1,"ease":false}],
        "labels":[{"text":"표지","lon":20,"lat":10,"at":0}]"#;
    let mut prev: Option<f32> = None;
    for k in 0..6 {
        let t = 0.5 + k as f32 * 0.4;
        let (_, log) = globe(&fx, (W, H), "countries.geojson", body, t);
        assert_eq!(log.len(), 1, "t={t}");
        let x = log[0].x + log[0].w / 2.0;
        if let Some(p) = prev {
            assert!(x < p && p - x < 80.0, "t={t}: {p} → {x}");
        }
        prev = Some(x);
    }
    let (a, la) = globe(&fx, (W, H), "countries.geojson", body, 1.3);
    let (b, lb) = globe(&fx, (W, H), "countries.geojson", body, 1.3);
    assert_eq!(a.data(), b.data(), "the same time gives the same frame");
    assert_eq!(la.len(), lb.len());
}

#[test]
fn globe_hides_labels_pins_and_callouts_on_back() {
    let fx = Fixture::new();
    let items = r#""labels":[{"text":"앞","lon":20,"lat":10,"at":0},{"text":"뒤","lon":-160,"lat":-10,"at":0}],
        "pins":[{"label":"뒤 핀","lon":-150,"lat":0,"at":0}],
        "callouts":[{"lon":-170,"lat":0,"title":"뒤 카드","at":0}]"#;
    let body = format!(r#""camera":[{{"at":0,"lon":20,"lat":10,"zoom":1}}],{items}"#);
    let (_, log) = globe(&fx, (W, H), "countries.geojson", &body, 2.0);
    assert_eq!(log.len(), 1, "only the one label on the front {log:?}");
    let (cx, _, _) = vengine_map::globe::disc((W, H), 1.0);
    assert!(
        (log[0].x + log[0].w / 2.0 - cx as f32).abs() < 4.0,
        "the front label is in the middle {:?}",
        log[0]
    );
    assert!(log[0].px >= 28.0);
}

#[test]
fn globe_route_follows_great_circle() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":0,"lat":30,"zoom":1}],
        "routes":[{"points":[[-30,40],[30,40]],"from":0,"to":0.5,"arrow":false}]"#;
    let (pm, _) = globe(&fx, (W, H), "empty.geojson", body, 2.0);
    let o = vengine_map::globe::Ortho::new(0.0, 30.0, 1.0, (W as f64, H as f64), (0.0, 0.0));
    let (on, _) = o.project(0.0, 44.1);
    let (off, _) = o.project(0.0, 40.0);
    assert!(
        near(px(&pm, on.0 as u32, on.1 as u32), accent3(), 30),
        "on the great circle {:?}",
        px(&pm, on.0 as u32, on.1 as u32)
    );
    assert!(
        !near(px(&pm, off.0 as u32, off.1 as u32), accent3(), 30),
        "not on the parallel"
    );
    let late = r#""camera":[{"at":0,"lon":0,"lat":30,"zoom":1}],
        "routes":[{"points":[[-30,40],[30,40]],"from":2.5,"to":3.0,"arrow":false}]"#;
    let (pm, _) = globe(&fx, (W, H), "empty.geojson", late, 2.0);
    assert!(!near(px(&pm, on.0 as u32, on.1 as u32), accent3(), 30));
}

#[test]
fn globe_highlight_fills_country() {
    let fx = Fixture::new();
    let body = r##""camera":[{"at":0,"lon":20,"lat":10,"zoom":1}],"highlight":[{"iso":"AAA","at":0,"color":"#FF0000"}]"##;
    let (pm, _) = globe(&fx, (W, H), "countries.geojson", body, 2.0);
    let (cx, cy, _) = vengine_map::globe::disc((W, H), 1.0);
    let c = px(&pm, cx as u32, cy as u32);
    assert!(
        c[0] > 150 && c[1] < 90 && c[2] < 90,
        "highlight color {c:?}"
    );
}

#[test]
fn globe_projection_is_validated() {
    let e = vengine_map::validate_body(
        "map",
        &serde_json::json!({"projection":"cylinder","camera":[{"at":0,"lon":0,"lat":0,"zoom":1}]}),
    );
    assert!(
        e.iter().any(|e| e.to_string().contains("projection")),
        "{e:?}"
    );
    let e = vengine_map::validate_body(
        "map",
        &serde_json::json!({"projection":"globe","camera":[{"at":0,"lon":0,"lat":0,"zoom":40}]}),
    );
    assert!(e.iter().any(|e| e.to_string().contains("zoom")), "{e:?}");
    let ok = vengine_map::validate_body(
        "map",
        &serde_json::json!({"projection":"globe","camera":[{"at":0,"lon":0,"lat":0,"zoom":1.5}]}),
    );
    assert!(ok.is_empty(), "{ok:?}");
}

fn lat_of(v: [f64; 3]) -> f64 {
    v[2].clamp(-1.0, 1.0).asin().to_degrees()
}

fn lon_of(v: [f64; 3]) -> f64 {
    v[1].atan2(v[0]).to_degrees()
}

#[test]
fn globe_curve_zero_is_exact_great_circle() {
    use vengine_map::globe::{arc, arc_curved};
    let pts = [[-30.0, 40.0], [30.0, 40.0], [100.0, -10.0]];
    assert_eq!(arc_curved(&pts, 0.0), arc(&pts));
}

#[test]
fn globe_curve_offsets_midpoint_toward_pole() {
    use vengine_map::globe::{arc, arc_curved, arc_slice, unit};
    let pts = [[-30.0, 40.0], [30.0, 40.0]];
    let gc = arc(&pts);
    let mid = |v: &Vec<[f64; 3]>| *arc_slice(v, 0.0, 0.5).last().unwrap();
    let ang = {
        let (a, b) = (unit(-30.0, 40.0), unit(30.0, 40.0));
        (a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
            .acos()
            .to_degrees()
    };
    let base = lat_of(mid(&gc));
    assert!(
        (base - 44.1).abs() < 0.2,
        "latitude of the middle of the great circle {base}"
    );
    for curve in [0.5, -0.5, 1.0] {
        let c = arc_curved(&pts, curve);
        assert!((lat_of(c[0]) - 40.0).abs() < 1e-9 && (lon_of(c[0]) + 30.0).abs() < 1e-9);
        let last = *c.last().unwrap();
        assert!((lat_of(last) - 40.0).abs() < 1e-9 && (lon_of(last) - 30.0).abs() < 1e-9);
        let m = mid(&c);
        assert!(
            lon_of(m).abs() < 1e-3,
            "longitude of the middle {}",
            lon_of(m)
        );
        let want = base + curve * ang / 4.0;
        assert!(
            (lat_of(m) - want).abs() < 0.05,
            "curve {curve}: latitude of the middle {} expected {want}",
            lat_of(m)
        );
        assert!(
            c.iter()
                .all(|v| ((v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt() - 1.0).abs() < 1e-9)
        );
    }
    let s = arc_curved(&[[-30.0, -40.0], [30.0, -40.0]], 0.5);
    assert!(
        lat_of(mid(&s)) < -44.1 - 1.0,
        "middle in the southern hemisphere {}",
        lat_of(mid(&s))
    );
}

#[test]
fn globe_route_curve_draws_bent_path_and_token_follows() {
    use vengine_map::globe::{Ortho, arc, arc_curved, arc_slice};
    let fx = Fixture::new();
    let o = Ortho::new(0.0, 30.0, 1.0, (W as f64, H as f64), (0.0, 0.0));
    let pts = [[-30.0, 40.0], [30.0, 40.0]];
    let body = r#""camera":[{"at":0,"lon":0,"lat":30,"zoom":1}],
        "routes":[{"points":[[-30,40],[30,40]],"from":0,"to":0.5,"arrow":false,"curve":-0.8}]"#;
    let (pm, _) = globe(&fx, (W, H), "empty.geojson", body, 2.0);
    let bent = arc_curved(&pts, -0.8);
    let (on, _) = o.project_unit(*arc_slice(&bent, 0.0, 0.5).last().unwrap());
    let straight = arc(&pts);
    let (gc, _) = o.project_unit(*arc_slice(&straight, 0.0, 0.5).last().unwrap());
    assert!(
        near(px(&pm, on.0 as u32, on.1 as u32), accent3(), 30),
        "on the bent arc {:?}",
        px(&pm, on.0 as u32, on.1 as u32)
    );
    assert!(
        !near(px(&pm, gc.0 as u32, gc.1 as u32), accent3(), 30),
        "the middle of the great circle must be empty"
    );
    for style in ["dashed", "dotted"] {
        let body = format!(
            r#""camera":[{{"at":0,"lon":0,"lat":30,"zoom":1}}],
            "routes":[{{"points":[[-30,40],[30,40]],"from":0,"to":0.5,"arrow":false,"curve":-0.8,"style":"{style}"}}]"#
        );
        let (pm, _) = globe(&fx, (W, H), "empty.geojson", &body, 2.0);
        let hits = bent
            .iter()
            .filter(|v| {
                let (q, _) = o.project_unit(**v);
                near(px(&pm, q.0 as u32, q.1 as u32), accent3(), 30)
            })
            .count();
        assert!(
            hits >= 3 && hits < bent.len(),
            "{style}: highlight-colored points on the bent path {hits}/{}",
            bent.len()
        );
    }
    let body = r#""camera":[{"at":0,"lon":0,"lat":30,"zoom":1}],
        "routes":[{"points":[[-30,40],[30,40]],"from":0,"to":0.2,"arrow":false,"curve":-0.8,"travel":{"at":0,"dur":2}}]"#;
    let (pm, _) = globe(&fx, (W, H), "empty.geojson", body, 1.0);
    let tok = *arc_slice(&bent, 0.0, 0.5).last().unwrap();
    let (q, _) = o.project_unit(tok);
    assert!(
        near(px(&pm, q.0 as u32, q.1 as u32), ink3(), 40),
        "token {:?}",
        px(&pm, q.0 as u32, q.1 as u32)
    );
}

/// Brightness of the middle of the disc when facing a fixture raster in which only the northwest end cell (longitude -180..-135, latitude 45..90) is in shade
fn relief_center(fx: &Fixture, data: &str, extra: &str) -> [u8; 3] {
    let body = format!(r#""camera":[{{"at":0,"lon":-160,"lat":70,"zoom":1}}]{extra}"#);
    let (pm, _) = globe_data(fx, (W, H), data, &body, 1.0);
    let (cx, cy, _) = vengine_map::globe::disc((W, H), 1.0);
    px(&pm, cx as u32, cy as u32)
}

#[test]
fn globe_relief_darkens_shaded_terrain_and_can_be_turned_off() {
    let fx = Fixture::new();
    let data = r#""countries":"empty.geojson","shade":"shade.tif""#;
    let on = relief_center(&fx, data, "");
    let off = relief_center(&fx, data, r#","relief":false"#);
    let weak = relief_center(&fx, data, r#","relief_strength":0.2"#);
    assert!(lum3(on) + 20 < lum3(off), "shading on {on:?} off {off:?}");
    assert!(
        lum3(on) < lum3(weak) && lum3(weak) < lum3(off),
        "strength 0.2 is in between {weak:?}"
    );
    assert!(
        lum3(on) as f32 >= lum3(off) as f32 * 0.6,
        "too dark {on:?} / {off:?}"
    );
    let flat_body = r#""camera":[{"at":0,"lon":20,"lat":-20,"zoom":1}]"#;
    let (a, _) = globe_data(&fx, (W, H), data, flat_body, 1.0);
    let (b, _) = globe_data(
        &fx,
        (W, H),
        data,
        &format!(r#"{flat_body},"relief":false"#),
        1.0,
    );
    let (cx, cy, _) = vengine_map::globe::disc((W, H), 1.0);
    assert_eq!(px(&a, cx as u32, cy as u32), px(&b, cx as u32, cy as u32));
}

#[test]
fn globe_relief_missing_raster_renders_without_relief() {
    let fx = Fixture::new();
    let missing = relief_center(
        &fx,
        r#""countries":"empty.geojson","shade":"없는-음영.tif""#,
        "",
    );
    let off = relief_center(
        &fx,
        r#""countries":"empty.geojson","shade":"shade.tif""#,
        r#","relief":false"#,
    );
    assert_eq!(missing, off, "without a raster, drawn without shading");
}

#[test]
fn globe_relief_is_deterministic() {
    let fx = Fixture::new();
    let body = r#""camera":[{"at":0,"lon":-150,"lat":40,"zoom":1,"ease":false},{"at":3,"lon":-120,"lat":50,"zoom":2}]"#;
    let (a, _) = globe(&fx, (W, H), "countries.geojson", body, 1.7);
    let (b, _) = globe(&fx, (W, H), "countries.geojson", body, 1.7);
    assert_eq!(a.data(), b.data());
}

#[test]
fn relief_fields_are_validated() {
    let bad = vengine_map::validate_body(
        "map",
        &serde_json::json!({"projection":"globe","relief_strength":1.5,"relief":"yes","camera":[{"at":0,"lon":0,"lat":0,"zoom":1}]}),
    );
    assert!(
        bad.iter()
            .any(|e| e.to_string().contains("relief_strength")),
        "{bad:?}"
    );
    assert!(
        bad.iter().any(|e| e.to_string().contains("relief ")),
        "{bad:?}"
    );
    let ok = vengine_map::validate_body(
        "map",
        &serde_json::json!({"projection":"globe","relief":true,"relief_strength":0.4,"camera":[{"at":0,"lon":0,"lat":0,"zoom":1}]}),
    );
    assert!(ok.is_empty(), "{ok:?}");
}

#[test]
fn shade_reduced_averages_blocks() {
    let fx = Fixture::new();
    let s = load_shade(&fx.dir.path().join("shade.tif")).unwrap();
    let r = s.reduced(2);
    assert_eq!((r.w, r.h), (4, 2));
    assert_eq!(r.data[0], 171);
    assert_eq!(r.data[1], 206);
    assert_eq!(s.reduced(1).data, s.data);
}

#[test]
fn imagery_validation_needs_known_source_flat_map_and_credit() {
    let v = |body: serde_json::Value| -> Vec<String> {
        vengine_map::validate_body("map", &body)
            .into_iter()
            .map(|e| e.to_string())
            .collect()
    };
    let cam = serde_json::json!([{"at": 0, "lon": -77.0, "lat": 38.9, "zoom": 3000}]);
    let ok = v(
        serde_json::json!({"camera": cam, "imagery": {"source": "usgs"}, "credit": "위성 사진: USGS The National Map: Orthoimagery"}),
    );
    assert!(ok.is_empty(), "{ok:?}");
    let e = v(serde_json::json!({"camera": cam, "imagery": {"source": "usgs"}}));
    assert!(
        e.iter().any(|m| m.contains("credit") && m.contains("USGS")),
        "{e:?}"
    );
    let e = v(serde_json::json!({"camera": cam, "imagery": {"source": "google"}, "credit": "x"}));
    assert!(
        e.iter().any(|m| m.contains("s2cloudless-2016|usgs")),
        "{e:?}"
    );
    let e = v(
        serde_json::json!({"camera": [{"at": 0, "lon": 0, "lat": 0, "zoom": 1.5}], "projection": "globe", "imagery": {"source": "s2cloudless-2016"}, "credit": "EOX"}),
    );
    assert!(e.iter().any(|m| m.contains("flat map")), "{e:?}");
    let e = v(
        serde_json::json!({"camera": cam, "imagery": {"source": "usgs", "from_zoom": 9000, "full_zoom": 3000}, "credit": "USGS"}),
    );
    assert!(e.iter().any(|m| m.contains("from_zoom")), "{e:?}");
    let e = v(
        serde_json::json!({"camera": cam, "imagery": {"source": "usgs", "opacity": 1}, "credit": "USGS"}),
    );
    assert!(e.iter().any(|m| m.contains("imagery")), "{e:?}");
    let seoul = serde_json::json!([{"at": 0, "lon": 126.978, "lat": 37.567, "zoom": 3000}]);
    for id in ["vworld-satellite", "vworld-base"] {
        let e = v(
            serde_json::json!({"camera": seoul, "imagery": {"source": id}, "credit": "브이월드"}),
        );
        assert!(e.is_empty(), "{e:?}");
        let missing = v(serde_json::json!({"camera": seoul, "imagery": {"source": id}}));
        assert!(
            missing.iter().any(|m| m.contains("브이월드")),
            "{missing:?}"
        );
    }
}

#[test]
fn country_fill_outlasts_label_unless_explicitly_timed() {
    let fx = Fixture::new();
    let base = r#""camera":[{"at":0,"lon":20,"lat":10,"zoom":2000}],"labels":[{"iso":"AAA","text":"나라","at":0.6,"until":2.2}]"#;
    let manual = format!(r#"{base},"highlight":[{{"iso":"AAA","at":0.6}}]"#);
    let timed = format!(r#"{base},"highlight":[{{"iso":"AAA","at":0.6,"until":2.2}}]"#);
    let off = base.replace("\"iso\":", "\"territory\":false,\"iso\":");
    let sample = |body: &str, t| px(&fx.render("countries.geojson", body, t), 800, 390);
    let filled = sample(base, 1.6);
    assert_ne!(filled, sample(&off, 1.6));
    assert_eq!(sample(base, 2.9), filled);
    assert_ne!(sample(&timed, 2.9), filled);
    for t in [0.1, 1.6, 2.9] {
        assert_eq!(sample(base, t), sample(&manual, t));
    }
}

#[test]
fn movement_uses_cue_and_keeps_arrow_visible() {
    let f = Fixture::new();
    let body = |cue: &str| {
        format!(
            r#""camera":[{{"at":0,"lon":20,"lat":10,"zoom":2000}}],"routes":[{{"points":[[12,10],[28,10]],"from":0,"to":2,"travel":{{"at":0,"size":80,"cue":"{cue}"}}}}]"#
        )
    };
    let a = f.render("countries.geojson", &body("반란군이 진격했다"), 1.);
    let b = f.render("countries.geojson", &body("황제가 피신했다"), 1.);
    assert_ne!(px(&a, 960, 480), px(&b, 960, 480));
    assert_ne!(px(&a, 950, 540), px(&a, 950, 575));
    let c = f.render("countries.geojson", &body("반란군이 진격했다"), 2.5);
    assert_eq!(px(&c, 1239, 480), px(&a, 960, 480));
}

#[test]
fn movement_validation_rejects_ambiguous_routes() {
    for item in [
        r#"{"points":[[1,2],[1,2]],"from":0,"to":2,"travel":{"at":0,"cue":"왕이 피신했다"}}"#,
        r#"{"points":[[1,2],[3,4]],"arrow":false,"from":0,"to":2,"travel":{"at":0,"cue":"왕이 피신했다"}}"#,
        r#"{"points":[[1,2],[3,4]],"from":0,"to":2,"travel":{"at":0,"cue":"군대가 주둔했다"}}"#,
    ] {
        let body = serde_json::json!({"camera":[{"lon":0,"lat":0,"at":0,"zoom":1200}],"routes":[serde_json::from_str::<serde_json::Value>(item).unwrap()]});
        assert!(!vengine_map::validate_body("map", &body).is_empty());
    }
}

#[test]
fn marker_cross_draws_then_dims_badge() {
    let fx = Fixture::new();
    fx.png("badge.png", [0, 255, 0], 64);
    let body = format!(
        r##"{ROUTE_BODY},"markers":[{{"lon":20,"lat":10,"at":0,"image":"badge.png","rights":"자체","size":96,"cross":{{"at":1,"dur":1,"color":"#ff0000"}}}}]"##
    );
    let (mid, _) = fx.render_logged((W, H), &body, 1.5);
    let (end, _) = fx.render_logged((W, H), &body, 2.4);
    let sample = |pm: &Pixmap, dx| px(pm, W / 2 + dx, H / 2 - 20);
    assert!(near(sample(&mid, 20), [0, 255, 0], 10));
    assert!(near(sample(&end, 20), [255, 0, 0], 10));
    assert!(!near(sample(&end, 0), [0, 255, 0], 20));
}

#[test]
fn extras_reject_invalid_scale_distance_and_uncredited_images() {
    for (extra, expected) in [
        (
            serde_json::json!({"highlight": [{"iso":"AAA", "at":0, "value":3}]}),
            "color_scale",
        ),
        (
            serde_json::json!({"circles": [{"lon":0,"lat":0,"at":0,"radius_km":-2}]}),
            "radius_km",
        ),
        (
            serde_json::json!({"inset": {"lon":0,"lat":0,"at":0,"image":"test.png"}}),
            "rights",
        ),
        (
            serde_json::json!({"callouts": [{"lon":0,"lat":0,"at":0,"title":"사진","image":"test.png"}]}),
            "rights",
        ),
    ] {
        let mut body = extra;
        body["camera"] = serde_json::json!([{"at":0,"lon":0,"lat":0,"zoom":330}]);
        assert!(
            vengine_map::validate_body("map", &body)
                .iter()
                .any(|e| e.to_string().contains(expected))
        );
    }
}

#[test]
fn geographic_circle_expands_to_the_requested_radius() {
    let fixture = Fixture::new();
    let body = r##""overview":false,"shade":0,"camera":[{"at":0,"lon":0,"lat":0,"zoom":1000}],
      "circles":[{"lon":0,"lat":0,"at":0.5,"dur":0.5,"radius_km":637.10088,"style":"solid","width":8,"color":"#FF00FF"}]"##;
    let before = fixture.render("empty.geojson", body, 0.2);
    let after = fixture.render("empty.geojson", body, 1.3);
    let (x, y) = (W / 2 + 100, H / 2);
    assert_ne!(px(&before, x, y), px(&after, x, y));
    assert_eq!(px(&after, x, y), [255, 0, 255]);
    assert_eq!(px(&before, W / 2, y), px(&after, W / 2, y));
}

#[test]
fn inset_crops_photo_to_an_animated_circle() {
    let fixture = Fixture::new();
    image::RgbImage::from_pixel(50, 20, image::Rgb([230, 40, 80]))
        .save(fixture.dir.path().join("inset.png"))
        .unwrap();
    let body = r#""overview":false,"shade":0,"camera":[{"at":0,"lon":0,"lat":0,"zoom":330}],
        "inset":{"lon":0,"lat":0,"at":1,"dur":0.2,"size":0.4,"image":"inset.png","rights":"test"}"#;
    let before = fixture.render("empty.geojson", body, 0.6);
    let after = fixture.render("empty.geojson", body, 1.6);
    let (x, y) = (W / 2, H / 2);
    assert_ne!(px(&before, x, y), [230, 40, 80]);
    assert_eq!(px(&after, x, y), [230, 40, 80]);
    let corner = (x + 160, y + 160);
    assert_ne!(px(&after, corner.0, corner.1), [230, 40, 80]);
    assert_ne!(
        px(&after, corner.0, corner.1),
        px(&before, corner.0, corner.1)
    );
}

#[test]
fn scale_sets_country_fill_and_draws_legend() {
    let fixture = Fixture::new();
    let camera = r#""overview":false,"shade":0,"camera":[{"at":0,"lon":20,"lat":10,"zoom":700}]"#;
    let body = format!(
        r##"{camera},
      "highlight":[{{"iso":"AAA","at":0,"value":5}}],
      "color_scale":{{"title":"Index","stops":[{{"value":0,"color":"#200000"}},{{"value":10,"color":"#E00000"}}]}}"##
    );
    let before = fixture.render("countries.geojson", camera, 1.4);
    let after = fixture.render("countries.geojson", &body, 1.4);
    assert_eq!(px(&after, W / 2, H / 2), [128, 0, 0]);
    assert_ne!(px(&before, W - 80, 125), px(&after, W - 80, 125));
}

#[test]
fn callout_photo_is_drawn_inside_the_card() {
    let fixture = Fixture::new();
    image::RgbImage::from_pixel(24, 24, image::Rgb([22, 244, 88]))
        .save(fixture.dir.path().join("photo.png"))
        .unwrap();
    let body = r#""overview":false,"shade":0,"camera":[{"at":0,"lon":0,"lat":0,"zoom":330}],
      "callouts":[{"lon":0,"lat":0,"title":"항구","at":0,"side":"right","image":"photo.png","rights":"test"}]"#;
    let after = fixture.render("empty.geojson", body, 1.4);
    assert!(
        after
            .pixels()
            .iter()
            .filter(|p| p.green() > 180 && p.red() < 40)
            .count()
            > 10000
    );
}

#[cfg(feature = "footage")]
#[test]
fn inset_clip_starts_at_its_cue_and_advances() {
    let fixture = Fixture::new();
    let status = std::process::Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=red:size=32x32:duration=1",
            "-f",
            "lavfi",
            "-i",
            "color=green:size=32x32:duration=1",
            "-filter_complex",
            "[0:v][1:v]concat=n=2:v=1:a=0",
            "-c:v",
            "mpeg4",
        ])
        .arg(fixture.dir.path().join("clip.mp4"))
        .status()
        .unwrap();
    assert!(status.success());
    let body = r#""overview":false,"shade":0,"camera":[{"at":0,"lon":0,"lat":0,"zoom":330}],
      "inset":{"lon":0,"lat":0,"at":0.4,"dur":0.2,"size":0.4,"clip":"clip.mp4","rights":"test"}"#;
    let before = fixture.render("empty.geojson", body, 0.2);
    let first = fixture.render("empty.geojson", body, 0.8);
    let second = fixture.render("empty.geojson", body, 1.8);
    let center = (W / 2, H / 2);
    assert_ne!(
        px(&before, center.0, center.1),
        px(&first, center.0, center.1)
    );
    let early = px(&first, center.0, center.1);
    let late = px(&second, center.0, center.1);
    assert!(early[0] > 200 && early[1] < 20);
    assert!(late[1] > 100 && late[0] < 20);
}

#[test]
fn latitude_scale_colors_land_continuously_and_labels_equator() {
    let fixture = Fixture::new();
    let theme = Theme::default();
    let body = r##""overview":false,"shade":0,"camera":[{"at":0,"lon":-25,"lat":0,"zoom":900}],
      "latitude_scale":{"equator_label":"Equator"},
      "color_scale":{"title":"Latitude (°)","stops":[{"value":-20,"color":"#0000FF"},{"value":0,"color":"#00FF00"},{"value":20,"color":"#FF0000"}]}"##;
    let (scene, timeline, ep) = fixture.prepare(&theme, "countries.geojson", body);
    let mut pm = Pixmap::new(W, H).unwrap();
    let mut log = Vec::new();
    scene.unwrap().draw_logged(
        &mut pm,
        &DrawCtx {
            t: 1.0,
            frame: 30,
            span: timeline.scene_span(&ep.scenes[0]),
            size: (W, H),
            theme: &theme,
            timeline: &timeline,
        },
        &mut log,
    );
    let [r, g, b] = px(&pm, W / 2, H / 2 - 156);
    assert!(r > 115 && g > 115 && b < 5, "{r}, {g}, {b}");
    let [r, g, b] = px(&pm, W / 2, H / 2 + 156);
    assert!(r < 5 && g > 115 && b > 115, "{r}, {g}, {b}");
    assert!(
        log.iter()
            .any(|b| b.x < 200.0 && b.y > 450.0 && b.y < 540.0)
    );
    let mut input = ep.scenes[0].body.clone();
    input["projection"] = serde_json::json!("globe");
    input["camera"][0]["zoom"] = serde_json::json!(1);
    assert!(
        vengine_map::validate_body("map", &input)
            .iter()
            .any(|e| e.to_string().contains("latitude_scale"))
    );
}

/// Centroid of the signed gradient in the range [a, b) of the brightness of one row (subpixel position of the edge)
fn edge_x(pm: &Pixmap, y: u32, a: u32, b: u32) -> f64 {
    let lum = |x: u32| {
        let [r, g, bl] = px(pm, x, y);
        r as f64 + g as f64 + bl as f64
    };
    let (mut m, mut s) = (0.0, 0.0);
    for x in a..b {
        let d = lum(x + 1) - lum(x);
        m += (x as f64 + 0.5) * d;
        s += d;
    }
    m / s
}

#[test]
fn slow_pan_at_fixed_zoom_moves_map_by_subpixels() {
    let fx = Fixture::new();
    let zoom: f64 = 2000.0;
    let dlon = (3.0 / zoom).to_degrees();
    let body = format!(
        r#""overview":false,"shade":0,"camera":[{{"at":0,"lon":20,"lat":10,"zoom":{zoom}}},{{"at":3,"lon":{},"lat":10,"zoom":{zoom},"ease":false}}]"#,
        20.0 + dlon
    );
    let theme = Theme::default();
    let (sc, tl, ep) = fx.prepare(&theme, "countries.geojson", &body);
    let sc = sc.unwrap();
    let span = tl.scene_span(&ep.scenes[0]);
    let x0 = (W / 2) as f64 - 10f64.to_radians() * zoom;
    let (a, b) = ((x0 - 12.0) as u32, (x0 + 12.0) as u32);
    let edges: Vec<f64> = (0..=30)
        .map(|k| {
            let t = 1.0 + k as f32 / 30.0;
            let mut pm = Pixmap::new(W, H).unwrap();
            sc.draw(
                &mut pm,
                &DrawCtx {
                    t,
                    frame: (t * 30.0) as u32,
                    span,
                    size: (W, H),
                    theme: &theme,
                    timeline: &tl,
                },
            );
            edge_x(&pm, H / 2 + 40, a, b)
        })
        .collect();
    let step = 1.0 / 30.0;
    for (k, w) in edges.windows(2).enumerate() {
        let d = w[0] - w[1];
        assert!(
            (d - step).abs() < 0.02,
            "frame {k}→{}: edge moved {d:.3}px (expected {step:.3}px), edges {edges:?}",
            k + 1
        );
    }
}

#[test]
fn badge_at_fractional_position_is_not_snapped() {
    let mut badge = Pixmap::new(9, 9).unwrap();
    badge.fill(tiny_skia::Color::WHITE);
    let centroid = |x: f32| {
        let mut pm = Pixmap::new(40, 20).unwrap();
        vengine_map::marks::draw_badge(&mut pm, &badge, x, 10.0, 1.0, 1.0);
        let (mut m, mut s) = (0.0, 0.0);
        for xx in 0..40u32 {
            let v = pm.pixel(xx, 10).unwrap().alpha() as f64;
            m += (xx as f64 + 0.5) * v;
            s += v;
        }
        m / s
    };
    for k in 0..=4 {
        let x = 20.0 + k as f32 * 0.25;
        let c = centroid(x);
        assert!(
            (c - x as f64).abs() < 0.02,
            "badge center {x} → drawn centroid {c:.3}"
        );
    }
}

/// Downloads the satellite and base maps of Seoul with a real API key and draws them into a frame in memory.
#[test]
#[ignore = "needs a VWorld API key and a network connection"]
fn vworld_live_render() {
    use vengine_map::imagery;
    let fx = Fixture::new();
    let (_, tl, mut ep) = fx.prepare(
        &Theme::default(),
        "countries.geojson",
        r#""camera":[{"at":0,"lon":126.978,"lat":37.567,"zoom":1000000}]"#,
    );
    let scene = &mut ep.scenes[0];
    let (cx, cy) = merc(126.978, 37.567);
    let cam = vengine_map::camera::Cam {
        cx,
        cy,
        s: 1_000_000.0,
        w: 64.0,
        h: 64.0,
    };
    for id in ["vworld-satellite", "vworld-base"] {
        scene.body["credit"] = serde_json::json!("브이월드");
        scene.body["imagery"] = serde_json::json!({"source":id});
        let tiles = imagery::load(scene, &tl, (64, 64)).unwrap().unwrap();
        let mut frame = Pixmap::new(64, 64).unwrap();
        tiles.draw(&mut frame, &cam, tiles.alpha(&cam));
        assert!(
            frame.pixels().iter().all(|pixel| pixel.alpha() == 255),
            "{id}"
        );
    }
}
