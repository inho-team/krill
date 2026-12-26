use super::*;
use glam::Vec3;
use serde_json::{Value, json};
use std::path::Path;

const SIZE: (u32, u32) = (192, 108);

/// Makes a GLB of box nodes from name, size (mm), color and metalness.
fn boxes(items: &[(&str, [f32; 3], [f32; 3], f32)]) -> Vec<u8> {
    let (mut bin, mut views, mut accessors) = (Vec::<u8>::new(), vec![], vec![]);
    let (mut meshes, mut nodes, mut materials) = (vec![], vec![], vec![]);
    for (i, (name, size, color, metal)) in items.iter().enumerate() {
        // GLB is in meters with Y up.
        let half = [size[0], size[2], size[1]].map(|v| v / 2000.);
        let mut points: Vec<[f32; 3]> = vec![];
        for axis in 0..3 {
            for side in [-1f32, 1.] {
                let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
                let mut quad = [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)].map(|(a, b)| {
                    let mut p = [0f32; 3];
                    p[axis] = side * half[axis];
                    p[u] = a * half[u];
                    p[v] = b * half[v];
                    p
                });
                if side < 0. {
                    quad.reverse();
                }
                points.extend([0, 1, 2, 0, 2, 3].map(|k| quad[k]));
            }
        }
        views.push(json!({"buffer":0,"byteOffset":bin.len(),"byteLength":points.len()*12}));
        bin.extend(points.iter().flatten().flat_map(|v| v.to_le_bytes()));
        accessors.push(
            json!({"bufferView":i,"componentType":5126,"count":points.len(),"type":"VEC3",
            "min":half.map(|v| -v),"max":half}),
        );
        materials.push(
            json!({"pbrMetallicRoughness":{"baseColorFactor":[color[0],color[1],color[2],1],
            "metallicFactor":metal,"roughnessFactor":0.5}}),
        );
        meshes.push(json!({"primitives":[{"attributes":{"POSITION":i},"material":i}]}));
        nodes.push(json!({"name":name,"mesh":i}));
    }
    let ids: Vec<_> = (0..items.len()).collect();
    pack(
        json!({"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":ids}],"nodes":nodes,"meshes":meshes,
            "materials":materials,"accessors":accessors,"bufferViews":views,"buffers":[{"byteLength":bin.len()}]}),
        bin,
    )
}

fn pack(json: Value, bin: Vec<u8>) -> Vec<u8> {
    let mut doc = json.to_string().into_bytes();
    doc.resize(doc.len().next_multiple_of(4), b' ');
    let (n, m) = (doc.len() as u32, bin.len() as u32);
    let word = |v: [u32; 2]| v.into_iter().flat_map(u32::to_le_bytes);
    let mut out: Vec<u8> = word([0x46546c67, 2]).collect();
    out.extend((28 + n + m).to_le_bytes());
    out.extend(word([n, 0x4e4f534a]));
    out.extend(doc);
    out.extend(word([m, 0x004e4942]));
    out.extend(bin);
    out
}

const RED: [f32; 3] = [1., 0., 0.];
const BLUE: [f32; 3] = [0., 0., 1.];

/// A folder with a model.glb that holds two boxes (a red, b blue)
fn folder() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let glb = boxes(&[
        ("a", [30., 20., 10.], RED, 0.),
        ("b", [8., 8., 8.], BLUE, 1.),
    ]);
    std::fs::write(dir.path().join("model.glb"), glb).unwrap();
    dir
}

/// Adds model.glb and the basis for use to part.
fn part(mut extra: Value) -> Value {
    extra["file"] = json!("model.glb");
    extra["rights"] = json!("시험");
    extra
}

fn renderer(body: Value, dir: &Path) -> gpu::Renderer {
    let cfg = Config::parse(&body).unwrap();
    let mesh = mesh::build(&cfg, dir).unwrap();
    gpu::Renderer::at(SIZE, &cfg, &mesh, dir).unwrap()
}

fn shot(gpu: &gpu::Renderer, t: f32) -> Pixmap {
    let mut pm = Pixmap::new(SIZE.0, SIZE.1).unwrap();
    gpu.draw(&mut pm, t).unwrap();
    pm
}

#[test]
fn reads_glb_units_axes_and_material() {
    let dir = folder();
    let cfg = Config::parse(&json!({"parts":[part(json!({}))]})).unwrap();
    let mesh = mesh::build(&cfg, dir.path()).unwrap();
    assert_eq!(mesh.len(), 72);
    let max = mesh
        .iter()
        .fold(Vec3::NEG_INFINITY, |m, v| m.max(v.pos.into()));
    assert!(max.abs_diff_eq(Vec3::new(15., 10., 5.), 0.001), "{max}");
    let blue = mesh.iter().find(|v| v.color == BLUE).unwrap();
    assert_eq!(
        blue.material,
        [1., 0.5],
        "uses the GLB material values even without textures"
    );
}

#[test]
fn node_selects_one_model() {
    let dir = folder();
    let build = |node: &str| {
        let cfg = Config::parse(&json!({"parts":[part(json!({"node":node}))]})).unwrap();
        mesh::build(&cfg, dir.path())
    };
    let b = build("b").unwrap();
    assert_eq!(b.len(), 36);
    assert!(b.iter().all(|v| v.color == BLUE));
    let e = build("c").err().unwrap();
    assert!(e.contains("parts[0]") && e.contains("a, b"), "{e}");
}

#[test]
fn node_keeps_parent_transform_and_children() {
    let dir = tempfile::tempdir().unwrap();
    let glb = boxes(&[("a", [2.; 3], RED, 0.), ("b", [2.; 3], BLUE, 0.)]);
    let n = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
    let mut doc: Value = serde_json::from_slice(&glb[20..20 + n]).unwrap();
    doc["scenes"][0]["nodes"] = json!([2]);
    let nodes = doc["nodes"].as_array_mut().unwrap();
    nodes[0]["children"] = json!([1]);
    nodes.push(json!({"name":"root","translation":[0.1,0,0],"children":[0]}));
    std::fs::write(
        dir.path().join("model.glb"),
        pack(doc, glb[28 + n..].to_vec()),
    )
    .unwrap();
    let build = |node: &str| {
        let cfg = Config::parse(&json!({"parts":[part(json!({"node":node}))]})).unwrap();
        mesh::build(&cfg, dir.path()).unwrap()
    };
    assert_eq!(build("a").len(), 72);
    let b = build("b");
    assert_eq!(b.len(), 36);
    assert!(
        b.iter().all(|v| v.pos[0] >= 98.9),
        "the parent node's position is kept"
    );
}

#[test]
fn same_file_and_node_share_vertices() {
    let dir = folder();
    let cfg = Config::parse(
        &json!({"parts":[part(json!({"node":"a"})), part(json!({"node":"a","at":[40,0,0]})),
        part(json!({"node":"b"}))]}),
    )
    .unwrap();
    let mesh = mesh::build(&cfg, dir.path()).unwrap();
    let (vertices, ids, groups) = batches::pack(&mesh, |_| false);
    assert_eq!((mesh.len(), vertices.len(), groups.len()), (108, 72, 2));
    assert_eq!(ids, [0, 1, 2]);
}

#[test]
fn dropped_and_broken_fields_are_explained() {
    for (body, want) in [
        (
            json!({"parts":[{"solid":{"type":"box","size":[1,1,1]}}]}),
            "Sculta",
        ),
        (
            json!({"parts":[part(json!({"fillet":1}))]}),
            "parts[0].fillet",
        ),
        (
            json!({"physics":{"seconds":1},"parts":[part(json!({}))]}),
            "physics",
        ),
        (json!({"cycles":{},"parts":[part(json!({}))]}), "cycles"),
        (json!({"parts":[{"file":"a.3dm","rights":"시험"}]}), ".glb"),
        (json!({"parts":[{"file":"a.glb"}]}), "rights"),
        (json!({"parts":[part(json!({"node":" "}))]}), "node"),
        (json!({"parts":[part(json!({"color":"#12한3"}))]}), "color"),
        (json!({"parts":[]}), "1 to 128"),
    ] {
        let e = Config::parse(&body).err().unwrap();
        assert!(e.contains(want), "{e}");
    }
}

#[test]
fn invalid_tracks() {
    for extra in [
        json!({"id":"a","parent":"a"}),
        json!({"parent":"missing"}),
        json!({"animation":[{"time":0},{"time":0}]}),
        json!({"animation":[{"time":1.1}]}),
        json!({"animation":[{"time":0,"scale":[1,0,1]}]}),
        json!({"animation":[{"time":1}],"move_by":[1,0,0]}),
    ] {
        assert!(Config::parse(&json!({"parts":[part(extra)]})).is_err());
    }
}

#[test]
fn hinge_moves_children_and_frames_repeat() {
    let dir = folder();
    let body = json!({"parts":[
        part(json!({"id":"hinge","at":[0,42,20],"animation":[{"time":0},{"time":0.6,"rotation":[0,0,-90]}]})),
        part(json!({"node":"b","parent":"hinge","at":[0,-42,0]}))]});
    let cfg = Config::parse(&body).unwrap();
    let motion = motion::Motion::new(&cfg.parts).unwrap();
    let at = |t: f32| motion.pose(t).unwrap()[1].w_axis.truncate();
    assert!(at(0.).abs_diff_eq(Vec3::new(0., 0., 20.), 1e-3));
    assert!(at(1.).abs_diff_eq(Vec3::new(-42., 42., 20.), 1e-3));
    let gpu = renderer(body, dir.path());
    let first = shot(&gpu, 0.3);
    assert_ne!(first.data(), shot(&gpu, 1.).data());
    assert_eq!(first.data(), shot(&gpu, 0.3).data());
}

fn assembly() -> Value {
    json!({"parts":[part(json!({"explode_by":[0,0,-41]})),
            part(json!({"id":"core","explode_by":[0,0,4]})),
            part(json!({"node":"b","parent":"core","at":[0,0,8.5]}))],
        "assembly":[{"time":0.1,"amount":0},{"time":0.44,"amount":1,"ease":"smooth"},
            {"time":0.62,"amount":1},{"time":0.94,"amount":0,"ease":"smooth"}],
        "camera_path":{"follow":"core","keys":[
            {"time":0,"eye":[165,-255,175],"target":[0,0,0],"fov_y":24},
            {"time":0.46,"eye":[80,-290,120],"target":[0,0,-4],"fov_y":33},
            {"time":1,"eye":[-144,-240,156],"target":[0,0,0],"fov_y":23}]}})
}

#[test]
fn camera_follows_assembly_and_returns() {
    let cfg = Config::parse(&assembly()).unwrap();
    let motion = motion::Motion::new(&cfg.parts).unwrap();
    assert_eq!(motion.pose(0.).unwrap(), motion.pose(1.).unwrap());
    let middle = motion.pose(0.46).unwrap();
    assert_eq!(middle[0].w_axis.z, -41.);
    assert_eq!(middle[2].w_axis.z, 12.5);
    let config::Camera::Fixed {
        eye, target, fov_y, ..
    } = cfg.camera_path.unwrap().sample(0.46, &middle)
    else {
        panic!()
    };
    assert_eq!(
        (eye, target, fov_y),
        ([80., -290., 124.], [0.; 3], Some(33.))
    );
}

#[test]
fn invalid_direction() {
    for (pointer, value) in [
        ("/camera_path/follow", json!("unknown")),
        ("/camera_path/keys/1/time", json!(0)),
        ("/camera_path/keys/1/eye", json!([-165, 255, 120])),
        ("/assembly/1/amount", json!(1.1)),
        ("/assembly/1/time", json!("no_cue")),
        ("/assembly/2/time", json!(0.3)),
    ] {
        let mut body = assembly();
        *body.pointer_mut(pointer).unwrap() = value;
        assert!(Config::parse(&body).is_err(), "{pointer}");
    }
}

#[test]
fn fixed_lens_and_blueprint() {
    let dir = tempfile::tempdir().unwrap();
    let cube = boxes(&[("a", [2.; 3], [0.5; 3], 0.)]);
    std::fs::write(dir.path().join("model.glb"), cube).unwrap();
    let draw = |distance: i32, ortho: bool, style: &str| {
        let mut camera = json!({"eye":[0,-distance,0],"target":[0,0,0]});
        if ortho {
            camera["ortho_height"] = json!(6);
        } else {
            camera["fov_y"] = json!(60);
        }
        shot(
            &renderer(
                json!({"parts":[part(json!({}))],"background":"#ffffff","camera":camera,"style":style}),
                dir.path(),
            ),
            0.,
        )
    };
    let width = |pm: Pixmap| {
        let (w, y) = (SIZE.0 as usize, SIZE.1 as usize / 2);
        let row = &pm.pixels()[y * w..(y + 1) * w];
        row.iter().filter(|p| p.red() != 255).count()
    };
    assert_eq!(width(draw(6, true, "shaded")), 36);
    assert_eq!(width(draw(12, true, "shaded")), 36);
    assert!(width(draw(6, false, "shaded")) > width(draw(12, false, "shaded")));
    let ink = draw(6, true, "blueprint");
    assert!(
        ink.pixels()
            .iter()
            .any(|p| p.red() < 120 && p.blue() > p.red())
    );
}

#[test]
fn invalid_cameras() {
    let camera = json!({"eye":[0,0,100],"target":[0,0,0],"ortho_height":10});
    let parse = |camera: Value| Config::parse(&json!({"parts":[part(json!({}))],"camera":camera}));
    parse(camera.clone()).unwrap();
    for (key, v) in [
        ("eye", json!([0, 0, 0])),
        ("fov_y", json!(55)),
        ("ortho_height", json!(0)),
        ("zoom", json!([1, 1])),
        ("target", json!(null)),
    ] {
        let mut bad = camera.clone();
        bad[key] = v;
        assert!(parse(bad).is_err(), "{key}");
    }
}

#[test]
fn cinema_samples_and_environment() {
    let dir = folder();
    let file = std::fs::File::create(dir.path().join("test.hdr")).unwrap();
    image::codecs::hdr::HdrEncoder::new(file)
        .encode(&[image::Rgb([3., 0.1, 0.2]); 32], 8, 4)
        .unwrap();
    let render = |cinema: Value| {
        let body = json!({"parts":[part(json!({"move_by":[80,0,0]}))],
            "camera":{"eye":[40,-150,90],"target":[40,0,0],"fov_y":42},"cinema":cinema});
        shot(&renderer(body, dir.path()), 0.5)
    };
    let base = render(json!({}));
    for settings in [
        json!({"hdri":"test.hdr"}),
        json!({"samples":4,"shutter":0.2}),
        json!({"samples":4,"focus_mm":75,"aperture_mm":12}),
    ] {
        let other = render(settings);
        assert_ne!(base.data(), other.data());
        assert!(other.pixels().iter().all(|p| p.alpha() == 255));
    }
}

#[test]
fn rig_skin_blend_morph_and_ik() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata");
    let body =
        |rig: Value| json!({"parts":[{"file":"arm.glb","rights":"자체 제작한 로봇 팔","rig":rig}]});
    let build = |rig: Value| mesh::build(&Config::parse(&body(rig)).unwrap(), &base).unwrap();
    let blend = json!({"clip":"lift","blend_to":"reach"});
    let mix = build(blend.clone());
    let lift = build(json!({"clip":"lift"}));
    let reach = build(json!({"clip":"reach"}));
    let center = |mesh: &mesh::Mesh, t: f32, i: usize| {
        let frame = mesh.rigs[0].sample(t).unwrap();
        let cube = &frame[i * 36..(i + 1) * 36];
        cube.iter().map(|v| Vec3::from(v.pos)).sum::<Vec3>() / 36.
    };
    assert!(center(&mix, 0., 3).abs_diff_eq(center(&lift, 0., 3), 0.001));
    assert!(center(&mix, 1., 3).abs_diff_eq(center(&reach, 1., 3), 0.001));
    let gap = |m: &mesh::Mesh, t| center(m, t, 4).distance(center(m, t, 5));
    assert!((gap(&mix, 0.5) - 18.).abs() < 0.001);
    assert!((gap(&lift, 0.5) - 26.).abs() < 0.001);
    let ik = build(json!({"ik":[{"end":"tip","chain":2,"target":[80,0,65]}]}));
    assert!(center(&ik, 0., 3).distance(Vec3::new(80., 0., 65.)) < 0.03);
    let gpu = renderer(body(blend), &base);
    assert_ne!(shot(&gpu, 0.).data(), shot(&gpu, 0.5).data());
}

#[test]
fn embedded_maps_and_uv_orientation() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("testdata");
    let gpu = renderer(
        json!({"background":"#E1E8EF","light":[-2,-5,4],
            "parts":[{"file":"texture.glb","rights":"자체 제작한 색상 시험판"}],
            "camera":{"eye":[0,-180,0],"target":[0,0,0],"fov_y":33}}),
        &base,
    );
    let frame = shot(&gpu, 0.);
    for (x, y, channel) in [(60, 30, 0), (130, 30, 1), (60, 78, 2)] {
        let p = frame.pixel(x, y).unwrap();
        let rgb = [p.red(), p.green(), p.blue()];
        assert_eq!(rgb[channel], *rgb.iter().max().unwrap(), "{x},{y} {rgb:?}");
    }
}

/// A frame that could not be drawn does not pass as a success, and its reason is kept.
#[test]
fn unprepared_scene_reports_failure() {
    let scene: Scene =
        serde_json::from_value(json!({"kind":"model3d","lines":[],"parts":[part(json!({}))]}))
            .unwrap();
    let model = ModelScene::from_scene(&scene).unwrap();
    assert_eq!(model.failure(), None);
    let theme = vengine_core::theme::load_theme("example", None).unwrap();
    let ep: vengine_core::Episode = serde_json::from_value(json!({"channel":"example",
        "format":{"aspect":"16:9","fps":30},"lines":[],"scenes":[{"kind":"title","text":"끝"}]}))
    .unwrap();
    let timeline = vengine_core::Timeline::build(&ep, Path::new(".")).unwrap();
    let ctx = DrawCtx {
        t: 0.,
        frame: 7,
        span: (0., 1.),
        size: SIZE,
        theme: &theme,
        timeline: &timeline,
    };
    model.draw(&mut Pixmap::new(SIZE.0, SIZE.1).unwrap(), &ctx);
    assert!(model.failure().unwrap().contains("frame 7"));
}

#[test]
fn animation_keys_at_the_same_time_name_the_key() {
    let body = json!({"parts":[{"file":"a.glb","rights":"직접 제작","animation":[
        {"time":0.0,"position":[0,0,1]},{"time":0.0,"position":[0,0,1]},{"time":1.0,"position":[0,0,0]}
    ]}]});
    let e = Config::parse(&body).err().unwrap().to_string();
    assert!(e.contains("animation[1]"), "{e}");
}

/// A fixed view from the front. The background is white.
fn front(parts: Value) -> Value {
    json!({"parts":parts,"background":"#ffffff",
        "camera":{"eye":[0,-200,0],"target":[0,0,0],"ortho_height":30}})
}
fn middle(pm: &Pixmap) -> [u8; 3] {
    let p = pm.pixel(SIZE.0 / 2, SIZE.1 / 2).unwrap();
    [p.red(), p.green(), p.blue()]
}
fn reddish([r, _, b]: [u8; 3]) -> bool {
    r > b.saturating_add(60)
}
fn bluish([r, _, b]: [u8; 3]) -> bool {
    b > r.saturating_add(60)
}

#[test]
fn stages_swap_nodes_at_their_time() {
    let dir = folder();
    let stages = json!([{"time":0.2,"node":"a"},{"time":0.5,"node":"b"},{"time":0.7,"node":null},
        {"time":0.9,"node":"a"}]);
    let body = front(json!([part(json!({"stages":stages}))]));
    let cfg = Config::parse(&body).unwrap();
    // Vertices are stored once even when the same node is shown twice.
    assert_eq!(mesh::build(&cfg, dir.path()).unwrap().len(), 72);
    let gpu = renderer(body, dir.path());
    let at = |t: f32| middle(&shot(&gpu, t));
    assert!(
        reddish(at(0.)),
        "the first stage shows from the start of the scene"
    );
    assert!(reddish(at(0.49)));
    assert!(bluish(at(0.5)));
    assert_eq!(at(0.8), [255; 3], "null hides it");
    assert!(reddish(at(1.)));
    let only = |node: &str| {
        shot(
            &renderer(front(json!([part(json!({"node":node}))])), dir.path()),
            0.,
        )
    };
    assert_eq!(shot(&gpu, 0.6).data(), only("b").data());
}

#[test]
fn stages_keep_framing_and_do_not_blur_together() {
    let dir = folder();
    let stages = json!([{"time":0,"node":"a"},{"time":0.5,"node":"b"}]);
    let cfg = Config::parse(&json!({"parts":[part(json!({"stages":stages}))]})).unwrap();
    let mesh = mesh::build(&cfg, dir.path()).unwrap();
    let motion = motion::Motion::new(&cfg.parts).unwrap();
    let (_, radius) = gpu::bounds(&cfg, &mesh, &motion).unwrap();
    assert!(
        (radius - Vec3::new(15., 10., 5.).length()).abs() < 0.01,
        "the size covers all stages together"
    );
    let mut body = front(json!([part(json!({"stages":stages}))]));
    body["camera"] = json!({"eye":[0,-200,0],"target":[0,0,0],"fov_y":10});
    body["cinema"] = json!({"shutter":0.2,"samples":4});
    let gpu = renderer(body.clone(), dir.path());
    body["parts"] = json!([part(json!({"node":"a"}))]);
    let a = renderer(body, dir.path());
    assert_eq!(shot(&gpu, 0.49).data(), shot(&a, 0.49).data());
}

#[test]
fn invalid_stages_and_opacity() {
    let stage = |t: Value, n: Value| json!({"time":t,"node":n});
    let many: Vec<_> = (0..65)
        .map(|i| stage(json!(i as f32 / 65.), json!("a")))
        .collect();
    for (extra, want) in [
        (
            json!({"stages":[stage(json!(0),json!("a"))],"node":"a"}),
            "node",
        ),
        (
            json!({"stages":[stage(json!(0),json!("a"))],"rig":{}}),
            "rig",
        ),
        (
            json!({"stages":[stage(json!(0),json!("a")),stage(json!(0),json!("b"))]}),
            "stages[1]",
        ),
        (
            json!({"stages":[stage(json!(1.5),json!("a"))]}),
            "between 0 and 1",
        ),
        (
            json!({"stages":[stage(json!(0),json!(null))]}),
            "at least one",
        ),
        (json!({"stages":[{"time":0}]}), "node"),
        (json!({"stages":many}), "64"),
        (json!({"opacity":0}), "opacity"),
        (json!({"opacity":1.1}), "opacity"),
    ] {
        let e = Config::parse(&json!({"parts":[part(extra.clone())]}))
            .err()
            .unwrap();
        assert!(e.contains(want), "{extra}: {e}");
    }
    let dir = folder();
    let body = json!({"parts":[part(json!({"stages":[stage(json!(0),json!("nope"))]}))]});
    let e = mesh::build(&Config::parse(&body).unwrap(), dir.path())
        .err()
        .unwrap();
    assert!(e.contains("nope") && e.contains("a, b"), "{e}");
}

#[test]
fn clear_part_shows_what_is_behind_it() {
    let dir = folder();
    // Puts a red plate (a) in front of a blue box (b). The order they are listed in does not change the result.
    let draw = |opacity: f32, flip: bool| {
        let mut parts = vec![
            part(json!({"node":"a","at":[0,-40,0],"opacity":opacity})),
            part(json!({"node":"b"})),
        ];
        if flip {
            parts.reverse();
        }
        shot(&renderer(front(json!(parts)), dir.path()), 0.)
    };
    let [full, half] = [1., 0.4].map(|o| middle(&draw(o, false)));
    assert!(reddish(full) && full[2] < 90, "{full:?}");
    assert!(half[2] > full[2] + 40 && half[0] > 60, "{half:?}");
    assert_eq!(draw(0.4, false).data(), draw(0.4, true).data());
    assert!(draw(0.4, false).pixels().iter().all(|p| p.alpha() == 255));

    // Two see-through parts are blended from the farthest.
    let pair = |flip: bool| {
        let mut parts = vec![
            part(json!({"node":"a","at":[0,-40,0],"opacity":0.5})),
            part(json!({"node":"b","opacity":0.5})),
        ];
        if flip {
            parts.reverse();
        }
        shot(&renderer(front(json!(parts)), dir.path()), 0.)
    };
    assert_eq!(pair(false).data(), pair(true).data());

    // Hidden behind an opaque part, it is not visible.
    let hidden = shot(
        &renderer(
            front(json!([
                part(json!({"node":"b","at":[0,40,0],"opacity":0.4})),
                part(json!({"node":"a"}))
            ])),
            dir.path(),
        ),
        0.,
    );
    assert!(middle(&hidden)[2] < 90);
}

#[test]
fn clear_part_draws_only_its_front_and_casts_no_shadow() {
    let dir = folder();
    // With the whole file, b is inside a. Even when see-through, inner faces are not visible.
    let whole = shot(
        &renderer(front(json!([part(json!({"opacity":0.5}))])), dir.path()),
        0.,
    );
    let only = shot(
        &renderer(
            front(json!([part(json!({"node":"a","opacity":0.5}))])),
            dir.path(),
        ),
        0.,
    );
    assert_eq!(whole.data(), only.data());

    // Looks down from above. The shadow of the floating b falls to the side because of the slanted light.
    let ground = |parts: Value| {
        let body = json!({"parts":parts,"light":[-1,0,1],
            "camera":{"eye":[0,0,200],"target":[0,0,0],"ortho_height":40}});
        shot(&renderer(body, dir.path()), 0.)
    };
    let plate = part(json!({"node":"a"}));
    let far = |o: f32| part(json!({"node":"b","at":[-6,0,16],"opacity":o}));
    let (solid, clear) = (
        ground(json!([plate, far(1.)])),
        ground(json!([plate, far(0.05)])),
    );
    // The right side of the plate that b does not cover
    let at = |pm: &Pixmap| pm.pixel(SIZE.0 / 2 + 24, SIZE.1 / 2).unwrap().red();
    assert!(
        at(&clear) > at(&solid) + 20,
        "{} {}",
        at(&clear),
        at(&solid)
    );
}
