use std::path::Path;

use tiny_skia::Pixmap;
use vengine_core::validate::validate_with;
use vengine_core::{DrawCtx, Episode, Error, PrepareCtx, SceneRenderer, TextBox, Theme, Timeline};
use vengine_image::{ImageScene, validate_body};

const W: u32 = 1920;
const H: u32 = 1080;
const RED: [u8; 3] = [220, 30, 30];
const BLUE: [u8; 3] = [30, 30, 220];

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

/// An image with a red left half and a blue right half
fn write_halves(path: &Path, w: u32, h: u32) {
    let img = image::RgbImage::from_fn(w, h, |x, _| image::Rgb(if x < w / 2 { RED } else { BLUE }));
    img.save(path).unwrap();
}

fn episode(body: &str) -> Episode {
    let ep = format!(
        r#"{{"channel":"채널 다","format":{{"aspect":"16:9","fps":30}},
          "lines":[{{"id":"n01","narration":"가"}}],
          "scenes":[{{"kind":"image","lines":["n01"],{body}}}]}}"#
    );
    serde_json::from_str(&ep).unwrap()
}

struct Fx {
    _dir: tempfile::TempDir,
    scene: Result<ImageScene, Error>,
    tl: Timeline,
    ep: Episode,
    theme: Theme,
}

/// Prepares the scene in a folder with pic.png (1600×900, half and half) and wide.jpg (1600×400, half and half).
fn fx(body: &str) -> Fx {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir_all(dir.path().join("audio")).unwrap();
    write_wav(&dir.path().join("audio/n01.wav"), 3.0);
    write_halves(&dir.path().join("pic.png"), 1600, 900);
    write_halves(&dir.path().join("wide.jpg"), 1600, 400);
    let ep = episode(body);
    let tl = Timeline::build(&ep, &dir.path().join("audio")).unwrap();
    let theme = Theme::default();
    let mut sc = ImageScene::from_scene(&ep.scenes[0]).unwrap();
    let scene = sc
        .prepare(&PrepareCtx {
            size: (W, H),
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
    }
}

impl Fx {
    fn span(&self) -> (f32, f32) {
        self.tl.scene_span(&self.ep.scenes[0])
    }
    fn at_logged(&self, t: f32) -> (Pixmap, Vec<TextBox>) {
        let sc = self
            .scene
            .as_ref()
            .unwrap_or_else(|e| panic!("prepare failed: {e}"));
        let mut pm = Pixmap::new(W, H).unwrap();
        let mut log = Vec::new();
        sc.draw_logged(
            &mut pm,
            &DrawCtx {
                t,
                frame: 0,
                span: self.span(),
                size: (W, H),
                theme: &self.theme,
                timeline: &self.tl,
            },
            &mut log,
        );
        (pm, log)
    }
    fn at(&self, t: f32) -> Pixmap {
        self.at_logged(t).0
    }
}

fn px(pm: &Pixmap, x: u32, y: u32) -> [u8; 3] {
    let c = pm.pixel(x, y).unwrap();
    [c.red(), c.green(), c.blue()]
}

fn near(a: [u8; 3], b: [u8; 3]) -> bool {
    a.iter()
        .zip(b)
        .map(|(x, y)| (*x as i32 - y as i32).abs())
        .sum::<i32>()
        < 40
}

#[test]
fn validate_requires_rights_and_checks_fields() {
    let ep = episode(r#""file":"pic.png""#);
    let m = validate_with(&ep, &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(m.contains("scene 1(image)") && m.contains("rights"), "{m}");
    let ep = episode(r#""file":"pic.png","rights":"자체","fit":"stretch""#);
    let m = validate_with(&ep, &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(m.contains("scene 1(image)") && m.contains("fit"), "{m}");
    let ep = episode(r#""file":"pic.png","rights":"자체","zoom":[0.8,1.0]"#);
    let m = validate_with(&ep, &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(m.contains("zoom[0]"), "{m}");
    let ep = episode(r#""file":"pic.png","rights":"자체","focus":[1.5,0.5],"dim":2"#);
    let m = validate_with(&ep, &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(m.contains("focus") && m.contains("dim"), "{m}");
    let ep = episode(r#""file":"pic.png","rights":"자체","fit":"contain","zoom":[0.9,1.0]"#);
    assert!(validate_with(&ep, &validate_body).is_ok());
}

#[test]
fn prepare_errors_name_missing_file_and_rights() {
    let e = fx(r#""file":"없음.png","rights":"자체""#)
        .scene
        .err()
        .expect("missing file")
        .to_string();
    assert!(
        e.contains("n01") && e.contains("file") && e.contains("없음.png"),
        "{e}"
    );
    let e = fx(r#""file":"pic.png""#)
        .scene
        .err()
        .expect("no rights")
        .to_string();
    assert!(e.contains("rights"), "{e}");
}

#[test]
fn cover_fills_whole_frame() {
    let f = fx(r#""file":"pic.png","rights":"자체""#);
    let pm = f.at(f.span().0);
    assert!(
        near(px(&pm, 4, 4), RED) && near(px(&pm, 4, H - 4), RED),
        "{:?}",
        px(&pm, 4, 4)
    );
    assert!(near(px(&pm, W - 4, 4), BLUE) && near(px(&pm, W - 4, H - 4), BLUE));
}

#[test]
fn contain_letterboxes_on_theme_bg() {
    let f = fx(r#""file":"wide.jpg","rights":"자체","fit":"contain","zoom":[1,1]"#);
    let pm = f.at(f.span().0);
    let bg = f.theme.color.bg;
    assert!(
        near(px(&pm, W / 2, 100), [bg[0], bg[1], bg[2]]),
        "{:?}",
        px(&pm, W / 2, 100)
    );
    assert!(near(px(&pm, 200, H / 2), RED) && near(px(&pm, W - 200, H / 2), BLUE));
}

#[test]
fn zoom_scales_around_focus_over_span() {
    let (x, y) = ((W as f32 * 0.6) as u32, H / 2);
    let f = fx(r#""file":"pic.png","rights":"자체","zoom":[1,2]"#);
    let (a, b) = f.span();
    assert!(near(px(&f.at(a), x, y), BLUE));
    assert!(near(px(&f.at(b), x, y), BLUE));
    let f = fx(r#""file":"pic.png","rights":"자체","zoom":[1,2],"focus":[0.25,0.5]"#);
    assert!(near(px(&f.at(a), x, y), BLUE));
    assert!(near(px(&f.at(b), x, y), RED), "{:?}", px(&f.at(b), x, y));
}

#[test]
fn heading_and_credit_are_logged_and_legible() {
    let f = fx(
        r#""file":"pic.png","rights":"자체","heading":"대법원 앞","credit":"사진: 대법원","zoom":[1,1]"#,
    );
    let (pm, log) = f.at_logged(f.span().0);
    assert_eq!(log.len(), 2, "{log:?}");
    let head = &log[0];
    assert!(
        (head.px - 72.0).abs() < 0.1 && head.x >= 119.0 && head.y < 200.0,
        "{head:?}"
    );
    let credit = &log[1];
    assert!(
        credit.px >= 28.0 && credit.y + credit.h <= 100.0,
        "{credit:?}"
    );
    let inset = W as f32 - 96.0 - (credit.x + credit.w);
    assert!((-2.0..24.0).contains(&inset), "{credit:?}");
    let top = px(&pm, 20, 20);
    assert!(top[0] < 130, "the band is not dark: {top:?}");
}

#[test]
fn dim_darkens_picture() {
    let f = fx(r#""file":"pic.png","rights":"자체","dim":0.5"#);
    let p = px(&f.at(f.span().0), 300, H / 2);
    assert!((p[0] as i32 - 110).abs() < 12, "{p:?}");
}

/// grade applies only to the image layer (mono turns red and blue gray). The credit text is not treated (checked with dim).
#[test]
fn grade_applies_to_picture_not_credit() {
    let f =
        fx(r#""file":"pic.png","rights":"자체","zoom":[1,1],"grade":{"mode":"mono","strength":1}"#);
    let c = px(&f.at(1.0), 400, 600);
    assert!(
        (c[0] as i32 - c[2] as i32).abs() <= 2 && (c[0] as i32 - c[1] as i32).abs() <= 2,
        "{c:?}"
    );
    let f = fx(
        r#""file":"pic.png","rights":"자체","zoom":[1,1],"credit":"사진: 자체","grade":{"mode":"dim","strength":0.8}"#,
    );
    let (pm, log) = f.at_logged(1.0);
    assert!(
        px(&pm, 400, 600)[0] < 60,
        "the image gets darker: {:?}",
        px(&pm, 400, 600)
    );
    let b = &log[0];
    let brightest = (b.y as u32..(b.y + b.h) as u32)
        .flat_map(|y| (b.x as u32..(b.x + b.w) as u32).map(move |x| (x, y)))
        .map(|(x, y)| px(&pm, x, y)[1])
        .max()
        .unwrap();
    assert!(
        brightest > 200,
        "the credit text must stay outside grade: {brightest}"
    );
}

#[test]
fn grade_is_validated() {
    let ep = episode(r#""file":"pic.png","rights":"자체","grade":{"mode":"tint","strength":2}"#);
    let m = validate_with(&ep, &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(
        m.contains("grade.strength") && m.contains("grade.color"),
        "{m}"
    );
    let ep = episode(r#""file":"pic.png","rights":"자체","grade":{"mode":"neon"}"#);
    let m = validate_with(&ep, &validate_body)
        .unwrap_err()
        .iter()
        .map(|e| e.to_string())
        .collect::<String>();
    assert!(m.contains("grade"), "{m}");
}

/// With camera keys, pushes in and comes back along the keys instead of zoom (the focus moves to the screen center).
#[test]
fn camera_keys_push_into_focus_and_return() {
    let f = fx(r#""file":"pic.png","rights":"자체","zoom":[1.0,1.06],
        "camera":[{"at":"n01.start+0.5","x":0.25,"y":0.5,"zoom":2.0,"dur":0.5},
                  {"at":"n01.start+2.0","zoom":1.0,"dur":0.5}]"#);
    let (a, _) = f.span();
    let pm = f.at(a);
    assert!(near(px(&pm, 1900, H / 2), BLUE));
    let pm = f.at(a + 1.9);
    assert!(
        near(px(&pm, 1900, H / 2), RED),
        "{:?}",
        px(&pm, 1900, H / 2)
    );
    assert!(near(px(&pm, 20, H / 2), RED));
    let pm = f.at(a + 3.3);
    assert!(near(px(&pm, 1900, H / 2), BLUE));
    assert!(near(px(&pm, W / 2 - 4, H / 2), RED) && near(px(&pm, W / 2 + 4, H / 2), BLUE));
}

#[test]
fn camera_is_validated_in_image_body() {
    let e = validate_body(
        "image",
        &serde_json::json!({"file":"a.png","rights":"x","camera":[{"at":1,"zoom":9}]}),
    );
    assert!(
        e.iter().any(|e| e.to_string().contains("camera[0].zoom")),
        "{e:?}"
    );
}

#[test]
fn spotlight_preserves_photo_inside_ellipse_and_polygon() {
    for region in [
        r#"{"shape":"ellipse","x":0.15,"y":0.25,"w":0.2,"h":0.5}"#,
        r#"{"shape":"polygon","points":[[0.15,0.25],[0.35,0.25],[0.25,0.75]]}"#,
    ] {
        let f = fx(&format!(
            r#""file":"pic.png","rights":"자체","zoom":[1,1],"focus_region":{region}"#
        ));
        let pm = f.at(f.span().0);
        assert!(near(px(&pm, W / 4, H / 2), RED));
        assert!(px(&pm, W / 8, H / 2)[0] < RED[0] / 2);
        assert!(px(&pm, W * 3 / 4, H / 2)[2] < BLUE[2] / 2);
    }
}

#[test]
fn spotlight_and_follow_camera_validate_their_inputs() {
    let invalid = episode(
        r#""file":"pic.png","rights":"자체","focus_region":{"shape":"polygon","points":[[0,0],[1,1]]},"overlays":[{"type":"box","follow_camera":true}]"#,
    );
    let errors = validate_body("image", &invalid.scenes[0].body)
        .iter()
        .map(ToString::to_string)
        .collect::<String>();
    assert!(
        errors.contains("focus_region.points") && errors.contains("follow_camera"),
        "{errors}"
    );
}
