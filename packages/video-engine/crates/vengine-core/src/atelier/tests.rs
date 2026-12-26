use super::*;

fn sample(seed: u32, turn: f32, land: bool) -> Pixmap {
    let mut pm = Pixmap::new(192, 192).unwrap();
    let mut c = Canvas {
        target: &mut pm,
        seed,
        finish: Finish::Wash,
        colors: Palette {
            sky: [200, 90, 80, 255],
            glow: [255, 220, 160, 255],
            dark: [45, 20, 15, 255],
            cloth: [110, 70, 40, 255],
            skin: [222, 155, 129, 255],
        },
    };
    if land {
        c.landscape(0.5)
    } else {
        c.portrait(turn, false, 0.);
        c.bristles(300)
    }
    pm
}
#[test]
fn fixed_seed_repeats() {
    let a = sample(42, 0., false);
    assert_eq!(a, sample(42, 0., false));
    assert_ne!(a, sample(42, 1., false));
}
#[test]
fn terrain_depends_on_seed() {
    let a = sample(1, 0., true);
    assert_ne!(a, sample(2, 0., true));
    assert!(a.pixels().iter().all(|p| p.alpha() == 255));
}

/// Checks that the short-hair silhouette changes with the seed even with the same palette.
#[test]
fn short_hair_varies() {
    let render = |seed| {
        let mut pm = Pixmap::new(192, 192).unwrap();
        Canvas {
            target: &mut pm,
            seed,
            finish: Finish::Ink,
            colors: Palette {
                sky: [200; 4],
                glow: [255; 4],
                dark: [10, 10, 10, 255],
                cloth: [100; 4],
                skin: [180; 4],
            },
        }
        .portrait(0., true, 0.);
        pm
    };
    assert_ne!(render(1), render(2));
}

/// Checks the opacity of single-color input and the edge handling of small non-square buffers.
#[test]
fn illustration_limits() {
    let mut source = Pixmap::new(7, 4).unwrap();
    source.fill(Color::WHITE);
    for finish in [Finish::Soft, Finish::Wash, Finish::Ink, Finish::Print] {
        let mut image = Pixmap::new(3, 2).unwrap();
        let mut layer = Canvas {
            target: &mut image,
            seed: 4,
            finish,
            colors: Palette {
                sky: [255; 4],
                glow: [255; 4],
                dark: [0, 0, 0, 255],
                cloth: [255; 4],
                skin: [255; 4],
            },
        };
        layer.illustrate(&source);
        assert!(image.pixels().iter().all(|p| p.alpha() == 255));
    }
}

/// Checks that a foreground and background of the same color are separated by a mask of a different resolution.
#[test]
fn foreground_matte_overrides_flood_fill() {
    let mut source = Pixmap::new(8, 4).unwrap();
    source.fill(Color::BLACK);
    let mut mask = Pixmap::new(2, 1).unwrap();
    mask.fill(Color::BLACK);
    mask.data_mut()[4..].fill(255);
    let mut target = Pixmap::new(4, 2).unwrap();
    Canvas {
        target: &mut target,
        seed: 7,
        finish: Finish::Print,
        colors: Palette {
            sky: [255; 4],
            glow: [255; 4],
            dark: [0, 0, 0, 255],
            cloth: [255; 4],
            skin: [255; 4],
        },
    }
    .illustrate_masked(&source, Some(&mask));
    assert_eq!(target.pixels()[0].red(), 255);
    assert_eq!(target.pixels()[3].red(), 0);
}

/// Checks that accumulated brightness is exact for areas touching the edge and for single-pixel samples.
#[test]
fn local_tone_clips_to_image() {
    let mut base = Pixmap::new(3, 2).unwrap();
    base.fill(Color::BLACK);
    base.data_mut()[..4].fill(255);
    let tones = ToneField::new(&base);
    assert_eq!(tones.mean(0, 0, 0), 1.);
    assert_eq!(tones.mean(0, 0, 1), 0.25);
    assert_eq!(tones.mean(2, 1, 1), 0.);
    assert_eq!(tones.mean(1, 0, 30), 1. / 6.);
}

/// Checks that paint right on either side of a light-dark edge does not mix.
#[test]
fn brush_preserves_edges() {
    let mut base = Pixmap::new(12, 9).unwrap();
    base.fill(Color::BLACK);
    for row in base.data_mut().chunks_exact_mut(48) {
        row[24..].fill(255);
    }
    let field = ToneField::new(&base);
    assert!(field.brush(5, 4, 4) < 0.01);
    assert!(field.brush(6, 4, 4) > 0.99);
}

/// Checks that skin and clothes get different color steps even in two areas of equal brightness.
#[test]
fn material_bands() {
    let mut base = Pixmap::new(48, 24).unwrap();
    base.fill(Color::from_rgba8(103, 103, 103, 255));
    let mut labels = Pixmap::new(2, 1).unwrap();
    labels
        .data_mut()
        .copy_from_slice(&[1, 1, 1, 255, 4, 4, 4, 255]);
    let mut result = base.clone();
    Canvas {
        target: &mut result,
        seed: 13,
        finish: Finish::Print,
        colors: Palette {
            sky: [255; 4],
            glow: [255; 4],
            skin: [209, 184, 141, 255],
            cloth: [42, 42, 42, 255],
            dark: [12, 12, 12, 255],
        },
    }
    .illustrate_surfaces(&base, None, Some(&labels));
    assert!(i16::from(result.pixels()[12].red()) > i16::from(result.pixels()[36].red()) + 50);
}

/// Checks that the complementary contrast of background and clothes does not depend on the color order and disappears for grays.
#[test]
fn complementary_pigments() {
    let a = [32, 213, 49, 255];
    let b = [201, 12, 169, 255];
    assert!(Palette::opposition(a, b) > 0.8);
    assert_eq!(Palette::opposition(a, b), Palette::opposition(b, a));
    assert_eq!(Palette::opposition(a, [85, 85, 85, 255]), 0.);
    assert_eq!(Palette::opposition(a, a), 0.);
}

/// Checks that a bright light on a dark ink background does not brighten the whole paper.
#[test]
fn ink_low_key() {
    let palette = Palette {
        sky: [30, 24, 18, 255],
        glow: [255, 213, 95, 255],
        cloth: [88, 76, 32, 255],
        skin: [201, 160, 130, 255],
        dark: [12, 10, 10, 255],
    };
    let mut peak = 0;
    for y in 0..12 {
        for x in 0..12 {
            let tone = palette.ink_ground(x as f32 / 12., y as f32 / 12., 0.095);
            peak = peak.max(tone[0]);
        }
    }
    assert!(peak < 90 && peak > 20);
}

/// Checks that enlarging a low-resolution clothes map does not drop the ribbing and shoulders or spill into the background.
#[test]
fn knit_resampling() {
    let mut map = Pixmap::new(10, 10).unwrap();
    for y in 4..10 {
        for x in if y < 7 { 3..7 } else { 1..9 } {
            let i = (y * 10 + x) * 4;
            map.data_mut()[i..i + 4].copy_from_slice(&[4, 4, 4, 255]);
        }
    }
    let mut image = Pixmap::new(80, 80).unwrap();
    image.fill(Color::WHITE);
    Canvas {
        target: &mut image,
        seed: 1,
        finish: Finish::Print,
        colors: Palette {
            sky: [255; 4],
            glow: [255; 4],
            dark: [15, 15, 15, 255],
            cloth: [42, 42, 42, 255],
            skin: [200, 142, 101, 255],
        },
    }
    .ink_knit(&map, 1., false);
    for (i, p) in image.pixels().iter().enumerate() {
        let cloth = Surface::sample(Some(&map), i % 80, i / 80, 80, 80) == Surface::Knit;
        assert_eq!(p.red() < 64, cloth);
    }
}

/// Checks that nostril wings of different projected widths get separate boundaries and small noise is left out.
#[test]
fn projected_nostrils() {
    let mut map = Pixmap::new(100, 100).unwrap();
    for x in [2, 30, 31, 32, 33, 34, 38, 39, 40] {
        for y in 20..24 {
            map.data_mut()[(y * 100 + x) * 4..(y * 100 + x) * 4 + 4]
                .copy_from_slice(&[0, 0, 180, 255]);
        }
    }
    assert_eq!(
        nostril_spans(&map),
        vec![[30, 20, 34, 23], [38, 20, 40, 23]]
    );
}

/// Checks that semi-realistic skin keeps its mid brightness and excessive brightness differences are smoothly reduced.
#[test]
fn oil_skin_range() {
    let shade = Palette::oil_skin(0.19, 0.58, 0.75);
    let light = Palette::oil_skin(0.81, 0.58, 0.75);
    assert!(shade > 0.19 && light < 0.81 && light > shade);
    assert_eq!(Palette::oil_skin(0.5, 0.5, 0.5), 0.5);
    assert!(Palette::oil_skin(0.1, 0.1, 0.05) < 0.15);
}

/// Checks that paint layer shading is stronger on a dark ground and bright parts are kept.
#[test]
fn oil_ground() {
    let shade = Palette::oil_density(0.2, 0.08);
    let light = Palette::oil_density(0.9, 0.08);
    assert!(shade < light && light <= 1.);
    assert!(shade < Palette::oil_density(0.2, 0.85));
}

/// Checks that light on the right gets stronger when the surface tilts right and empty areas are not painted.
#[test]
fn painted_light_direction() {
    let mut map = Pixmap::new(3, 1).unwrap();
    map.data_mut()
        .copy_from_slice(&[1, 128, 128, 255, 128, 128, 128, 255, 255, 128, 128, 255]);
    let left = Plane::read(Some(&map), 0, 0, 6, 2).unwrap();
    let right = Plane::read(Some(&map), 5, 0, 6, 2).unwrap();
    assert!(left.side() < 0.1 && right.side() > 0.9);
    assert!(Plane::read(Some(&map), 2, 1, 6, 2).is_none());
    assert!(Plane::read(None, 0, 0, 6, 2).is_none());
}

/// Checks that repeated vertical stripes give the same direction even though the brightness gradients on the two sides are opposite.
#[test]
fn stroke_follows_stripes() {
    let mut base = Pixmap::new(41, 41).unwrap();
    base.fill(Color::BLACK);
    for (i, pixel) in base.data_mut().chunks_exact_mut(4).enumerate() {
        if i % 41 % 8 < 4 {
            pixel.fill(255);
        }
    }
    let field = ToneField::new(&base);
    assert!(field.tangent(20, 20, 2, 0.).sin().abs() > 0.99);
    assert_eq!(
        ToneField::new(&Pixmap::new(3, 3).unwrap()).tangent(0, 0, 3, 0.7),
        0.7
    );
}

/// Checks that the lip, eye and nose areas project onto the right pixels when input and output resolutions differ.
#[test]
fn face_masks_resample() {
    let mut map = Pixmap::new(2, 2).unwrap();
    map.data_mut()[12..].copy_from_slice(&[255, 51, 0, 255]);
    assert_eq!(facial_masks(Some(&map), 3, 3, 4, 4), [1., 0.2, 0.]);
    assert_eq!(facial_masks(None, 0, 0, 1, 1), [0.; 3]);
}

/// Checks the cheek tangent and the default direction facing the front.
#[test]
fn oil_flow() {
    let cheek = Plane {
        x: 0.8,
        y: -0.4,
        z: 0.45,
    };
    let (dy, dx) = cheek.flow(0.).sin_cos();
    assert!((dx * cheek.x + dy * cheek.y).abs() < 0.001);
    assert_eq!(
        Plane {
            x: 0.,
            y: 0.,
            z: 1.
        }
        .flow(0.6),
        0.6
    );
}

/// Checks that wide brush marks are weakened only in the detailed areas of the face.
#[test]
fn thin_glaze() {
    let plain = Palette::glaze_weight([0.; 3], 0.2);
    let mouth = Palette::glaze_weight([1., 0., 0.], 0.2);
    let orbit = Palette::glaze_weight([0., 1., 0.], 0.2);
    assert_eq!(plain, 1.);
    assert!(mouth > 0. && mouth < orbit && orbit < 0.5);
}

/// Checks that a curve follows a vertical light-dark edge and does not leave the screen.
#[test]
fn pigment_path() {
    let mut source = Pixmap::new(64, 64).unwrap();
    for (i, p) in source.data_mut().chunks_exact_mut(4).enumerate() {
        if i % 64 >= 32 {
            p.fill(255);
        }
    }
    let field = ToneField::new(&source);
    let path = field.trace([32., 32.], 1.45, 3., 26);
    assert!(path.len() > 8);
    for [x, y] in path {
        assert!((x - 32.).abs() < 1.);
        assert!((0.0..64.).contains(&y));
    }
}

/// Checks that the dark edge of the lips stays under a thin color layer and no color is added outside the face.
#[test]
fn glaze_detail() {
    let dark = Palette::detail_weight([0.88, 0., 0.], -0.19);
    let flat = Palette::detail_weight([0.88, 0., 0.], 0.);
    assert!(dark > flat && dark <= 1.);
    assert_eq!(Palette::detail_weight([0.; 3], 0.39), 0.);
}

/// Checks that the upper highlight and inner shadow of the shoulders have the same strength on the left and right.
#[test]
fn pleat_edges() {
    assert_eq!(Palette::pleat(-1.6, 0.04), Palette::pleat(1.6, 0.04));
    assert!(Palette::pleat(1.6, 0.01) > Palette::pleat(1.6, 0.23));
    assert_eq!(Palette::pleat(0., 0.8), 0.);
}

/// Checks that background strokes do not bleed into the foreground and color remains on both sides.
#[test]
fn wash_respects_foreground() {
    let mut image = Pixmap::new(96, 96).unwrap();
    image.fill(Color::from_rgba8(130, 130, 130, 255));
    let background = (0..96 * 96)
        .map(|i| !(32..64).contains(&(i % 96)))
        .collect::<Vec<_>>();
    Canvas {
        target: &mut image,
        seed: 492,
        finish: Finish::Wash,
        colors: Palette {
            sky: [255; 4],
            glow: [24, 220, 218, 255],
            dark: [0, 0, 0, 255],
            cloth: [255, 21, 121, 255],
            skin: [255; 4],
        },
    }
    .wash_ground(&background, 0.096, true);
    for row in image.pixels().chunks_exact(96) {
        assert!(
            row[32..64]
                .iter()
                .all(|p| p.red() == 130 && p.green() == 130 && p.blue() == 130)
        );
    }
    assert!(image.pixels().iter().any(|p| p.red() != 130));
}

/// Checks that the paint relief repeats for the same seed and does not appear on the eyes.
#[test]
fn relief_protects_eyes() {
    let mut map = Pixmap::new(64, 64).unwrap();
    for row in map.data_mut().chunks_exact_mut(64 * 4) {
        for pixel in row[..32 * 4].chunks_exact_mut(4) {
            pixel.copy_from_slice(&[2, 2, 2, 255]);
        }
    }
    let draw = |map: &Pixmap| {
        let mut image = Pixmap::new(64, 64).unwrap();
        image.fill(Color::from_rgba8(125, 125, 125, 255));
        Canvas {
            target: &mut image,
            seed: 11,
            finish: Finish::Soft,
            colors: Palette {
                sky: [255; 4],
                glow: [255; 4],
                dark: [0; 4],
                cloth: [0; 4],
                skin: [0; 4],
            },
        }
        .oil_relief(map, None, None, false);
        image
    };
    let image = draw(&map);
    assert_eq!(image.data(), draw(&map).data());
    assert!(
        image
            .pixels()
            .chunks_exact(64)
            .all(|row| row[..32].iter().all(|p| p.red() == 125))
    );
    assert!(image.pixels().iter().any(|p| p.red() != 125));
    let bare = draw(&Pixmap::new(64, 64).unwrap());
    for (masked, original) in image
        .pixels()
        .chunks_exact(64)
        .zip(bare.pixels().chunks_exact(64))
    {
        assert!(masked[48..] == original[48..]);
    }
}

/// The highlight must be strong only on the bright ridge inside a lock and must not appear on outlines or dark grooves.
#[test]
fn hair_sheen_mask() {
    let bright = Palette::hair_sheen(0.37, 0.22, 1.);
    assert!(bright > 0.5 && bright <= 1.);
    assert_eq!(Palette::hair_sheen(0.13, 0.28, 1.), 0.);
    assert_eq!(Palette::hair_sheen(0.57, 0.26, 0.45), 0.);
}

/// Checks that bounce light contributes differently on upward-facing planes and in shadow.
#[test]
fn oil_facet_range() {
    let plane = Plane {
        x: 0.,
        y: -0.6,
        z: 0.8,
    };
    let lower = Plane { y: 0.6, ..plane };
    assert!(plane.oil_facet(0.58, 0.52) > lower.oil_facet(0.58, 0.52));
    assert!(lower.oil_facet(0.17, 0.40) > 0.0);
}

/// Checks that paint takes more light on strongly side-lit planes and mixes in less reflected color on dark ones.
#[test]
fn oil_scumble_range() {
    let front = Plane {
        x: 0.,
        y: 0.,
        z: 1.,
    };
    let edge = Plane {
        x: 0.74,
        y: -0.2,
        z: 0.64,
    };
    assert!(edge.scumble(0.75, 0.62) > front.scumble(0.75, 0.62));
    assert!(edge.scumble(0.75, 0.62) > edge.scumble(0.75, 0.12));
    assert_eq!(edge.scumble(0., 0.5), 0.);
}

/// Checks that more pigment stays on ridges and the density drops around the eyes and mouth when the direction changes.
#[test]
fn pigment_relief() {
    let ridge = Palette::dry_brush(0.8, 0.15, 0.);
    assert!(ridge > Palette::dry_brush(0.2, 0.15, 0.));
    assert!(ridge > Palette::dry_brush(0.8, 0.15, 1.));
    assert_eq!(ridge, Palette::dry_brush(0.8, -0.15, 0.));
    assert!(Palette::dry_brush(2., 1., 0.) <= 1.);
}

/// Checks that cool bounce light is suppressed in skin midtones while both ends of light and shade are kept.
#[test]
fn oil_glaze_midtones() {
    let cool = Palette::oil_glaze([94, 163, 171, 255], 0.5, true);
    let warm = Palette::oil_glaze([210, 102, 132, 255], 0.5, true);
    assert!(cool[1] < 163 && cool[1] > cool[0]);
    assert!(warm[0] > 190 && warm[1] < 102);
    assert_eq!(Palette::oil_glaze([0, 0, 0, 255], 0., true), [0, 0, 0, 255]);
    assert_eq!(Palette::oil_glaze([255; 4], 1., false), [255; 4]);
}

/// Checks that hair is drawn where the material map marks it, even on a small non-square screen.
#[test]
fn crown_pixel_space() {
    let mut image = Pixmap::new(240, 140).unwrap();
    let mut regions = image.clone();
    regions.fill(Color::from_rgba8(Surface::Hair as u8, 0, 0, 255));
    Canvas {
        target: &mut image,
        seed: 492,
        finish: Finish::Ink,
        colors: Palette {
            sky: [255; 4],
            glow: [24, 220, 218, 255],
            dark: [0, 0, 0, 255],
            cloth: [255, 21, 121, 255],
            skin: [255; 4],
        },
    }
    .crown(&regions, [110, 55, 210, 95], true);
    assert!(
        image.pixels()[52 * 240..70 * 240]
            .iter()
            .any(|p| p.alpha() > 0)
    );
    assert!(image.pixels()[..40 * 240].iter().all(|p| p.alpha() == 0));
}

/// Checks that the signs of dark hairs and bright brush marks are kept and flat skin and eye whites are not overpainted.
#[test]
fn facial_grain_range() {
    assert_eq!(Palette::grain(Surface::Eye, -0.23, 0.2), 0.);
    assert_eq!(Palette::grain(Surface::Skin, 0.009, 0.2), 0.);
    assert!(Palette::grain(Surface::Skin, -0.125, 0.2) < -0.2);
    assert!(Palette::grain(Surface::Skin, 0.16, 0.52) > 0.08);
}

/// Checks that frontal color planes are skipped when only one eye is visible, and follow the real eye and collar positions when both are.
#[test]
fn cel_frame_requires_pair() {
    let mut map = Pixmap::new(80, 120).unwrap();
    for x in 19..28 {
        map.data_mut()[(40 * 80 + x) * 4] = Surface::Eye as u8;
    }
    for x in 22..58 {
        map.data_mut()[(85 * 80 + x) * 4] = Surface::Knit as u8;
    }
    assert!(CelFrame::read(&map, 80, 120).is_none());
    for x in 51..60 {
        map.data_mut()[(40 * 80 + x) * 4] = Surface::Eye as u8;
    }
    let frame = CelFrame::read(&map, 80, 120).unwrap();
    assert!((frame.center - 39.).abs() < 1.);
    assert_eq!(frame.eye, 40.);
    assert_eq!(frame.height, 45.);
}

/// Checks that the colors of the two side lights on the knit vary by position and the base color stays where there is no reflection.
#[test]
fn yarn_reflection() {
    let palette = Palette {
        sky: [0; 4],
        dark: [0; 4],
        cloth: [255, 22, 129, 255],
        glow: [25, 251, 199, 255],
        skin: [0; 4],
    };
    let base = [37, 20, 36, 255];
    let left = palette.yarn(base, -0.84, 0.98);
    let right = palette.yarn(base, 0.84, 0.98);
    assert!(left[0] > left[1] && right[0] < right[1]);
    assert_eq!(palette.yarn(base, 0., 0.), base);
}

/// Checks that planes facing opposite ways get different side lights and no light leaks onto back faces or a black ground.
#[test]
fn oil_crosslight() {
    let plane = Plane {
        x: 0.67,
        y: -0.12,
        z: 0.73,
    };
    let [left, right] = plane.crosslight(0.46);
    assert!(right > left + 0.32);
    assert_eq!(
        Plane {
            x: -plane.x,
            ..plane
        }
        .crosslight(0.46),
        [right, left]
    );
    assert_eq!(plane.crosslight(0.), [0.; 2]);
    assert_eq!(Plane { z: -0.73, ..plane }.crosslight(0.46), [0.; 2]);
}

/// Checks that low-saturation pigment keeps its brightness and dark glaze is added only to the midtones of the two side lights.
#[test]
fn oil_shadow_transmission() {
    let pigment = [178, 116, 87, 255];
    let warm = Palette::oil_shadow(pigment, 0.44, 0.0, true);
    assert!(warm[0] < pigment[0] && warm[1] < pigment[1]);
    assert_eq!(warm[3], 255);
    assert_eq!(Palette::oil_shadow(pigment, 0.44, 0., false), pigment);
    assert_eq!(Palette::oil_shadow(pigment, 1., 0., true), pigment);
    assert!(Palette::oil_shadow(pigment, 0.44, 1., true)[1] > warm[1]);
}

/// Checks that light fades inside the neckline and bright yarn appears toward the shoulders.
#[test]
fn wool_rim_falloff() {
    let center = Palette::wool_rim(0., 0., 0.8);
    let shoulder = Palette::wool_rim(-1.8, 0., 0.8);
    let interior = Palette::wool_rim(-1.8, 0.8, 0.8);
    assert_eq!(center, 0.);
    assert!(shoulder > 0.65 && interior < 0.08);
    assert!(Palette::wool_rim(-1.8, 0., 0.) < shoulder);
}

/// Checks that shading appears only under both eyes and the nose bridge, forehead and mouth area keep their colors.
#[test]
fn orbital_shadow_limits() {
    let center = Palette::orbital_shadow(0., 0.06);
    let left = Palette::orbital_shadow(-0.32, 0.09);
    assert!(left > 0.7 && center < 0.05);
    assert_eq!(left, Palette::orbital_shadow(0.32, 0.09));
    assert_eq!(Palette::orbital_shadow(0.32, -0.18), 0.);
    assert_eq!(Palette::orbital_shadow(0.32, 0.6), 0.);
}

/// Checks that soft shading around the eyes and mouth is blended while the pupils and strong contrast are kept.
#[test]
fn sfumato_threshold() {
    let skin = Palette::sfumato(0.42, 0.48, 0.0);
    assert!(skin > 0.3 && skin < 0.7);
    assert!(Palette::sfumato(0.42, 0.48, 1.) < skin * 0.4);
    assert_eq!(Palette::sfumato(0.1, 0.85, 0.0), 0.);
}

/// Checks that only the dark line between the lips spreads and the separate pupils and other fine lines stay as they are.
#[test]
fn lip_transfer() {
    let mut map = Pixmap::new(48, 48).unwrap();
    let mut mask = map.clone();
    let mut target = map.clone();
    for y in 0..48 {
        for x in 0..48 {
            let i = (y * 48 + x) * 4;
            let region = if y == 24 {
                Surface::Detail
            } else if y == 27 {
                Surface::Eye
            } else {
                Surface::Skin
            };
            map.data_mut()[i..i + 4].copy_from_slice(&[region as u8, 0, 0, 255]);
            mask.data_mut()[i..i + 4].copy_from_slice(&[
                if x < 24 && y != 24 { 255 } else { 0 },
                0,
                0,
                255,
            ]);
            let value = if region == Surface::Skin { 165 } else { 15 };
            target.data_mut()[i..i + 4].copy_from_slice(&[value, value, value, 255]);
        }
    }
    Canvas {
        target: &mut target,
        finish: Finish::Soft,
        seed: 0,
        colors: Palette {
            sky: [0; 4],
            glow: [0; 4],
            dark: [0; 4],
            cloth: [0; 4],
            skin: [0; 4],
        },
    }
    .soften_features(&map, &mask);
    let lip = target.pixels()[24 * 48 + 12].red();
    assert!(lip > 15 && lip < 115);
    assert_eq!(target.pixels()[24 * 48 + 36].red(), 15);
    assert_eq!(target.pixels()[27 * 48 + 12].red(), 15);
}

/// Checks that loose hairs extending along both head contours put no paint on the forehead or eyes.
#[test]
fn hair_boundary_strokes() {
    let mut map = Pixmap::new(320, 320).unwrap();
    for y in 14..165 {
        for x in 63..257 {
            if !(85..=235).contains(&x) || y < 44 {
                let i = (y * 320 + x) * 4;
                map.data_mut()[i..i + 4].copy_from_slice(&[Surface::Hair as u8, 0, 0, 255]);
            }
        }
    }
    let mut target = Pixmap::new(320, 320).unwrap();
    Canvas {
        target: &mut target,
        finish: Finish::Soft,
        seed: 42,
        colors: Palette {
            sky: [0; 4],
            glow: [255; 4],
            dark: [22, 18, 20, 255],
            cloth: [50, 24, 18, 255],
            skin: [208, 139, 75, 255],
        },
    }
    .loose_hair(&map, false);
    assert!(
        target
            .pixels()
            .iter()
            .enumerate()
            .any(|(i, p)| (i % 320 < 63 || i % 320 > 256) && p.alpha() > 0)
    );
    assert!((60..140).all(|y| (110..210).all(|x| target.pixels()[320 * y + x].alpha() == 0)));
}

/// Checks that the height difference of the Bezier control points reverses when the highest measured point of the upper eyelid moves.
#[test]
fn eyelid_asymmetry() {
    let mut columns: Vec<_> = (0..61)
        .map(|x| {
            let t = x as f32 / 60.;
            vec![(40. - 3. * t * (1. - t) * (26. - 16. * t)).round() as usize]
        })
        .collect();
    let left = Canvas::lid_controls(&columns, 40., [0., 0.], 20., Lid::Upper);
    columns.reverse();
    let right = Canvas::lid_controls(&columns, 40., [0., 0.], 20., Lid::Upper);
    assert!(left[0] < left[1] - 10.);
    assert!((left[0] - right[1]).abs() < 0.01);
    assert!((left[1] - right[0]).abs() < 0.01);
}

/// Checks that warm skin midtones and cool light midtones stay distinct and the alpha channel is kept.
#[test]
fn skin_pigment_temperature() {
    let mut palette = Palette {
        sky: [92, 64, 54, 255],
        glow: [255; 4],
        dark: [0; 4],
        cloth: [0; 4],
        skin: [210, 135, 85, 255],
    };
    let sample = [110, 90, 72, 189];
    let warm = palette.skin_pigment(sample, 0.5, 0.4, false);
    palette.skin = [87, 119, 178, 255];
    let cool = palette.skin_pigment(sample, 0.5, 0.4, false);
    assert!(warm[0] > sample[0] && warm[2] < sample[2]);
    assert!(cool[2] > sample[2]);
    assert_eq!((warm[3], cool[3]), (sample[3], sample[3]));
}

/// Checks that the boundary between the two side lights moves with the cheekbone plane, while the face center and the ears each stay under one light.
#[test]
fn cel_cheek_light() {
    let frame = CelFrame {
        center: 300.,
        eye: 200.,
        span: 200.,
        height: 250.,
    };
    let colors = Palette {
        sky: [0; 4],
        glow: [29, 214, 222, 255],
        dark: [20, 14, 43, 255],
        cloth: [238, 16, 126, 255],
        skin: [200, 98, 145, 255],
    };
    for ink in [true, false] {
        let inward = frame.light(368, 270, 0.05, 0.58, &colors, ink);
        let outward = frame.light(368, 270, 0.95, 0.58, &colors, ink);
        assert!(outward[1] > inward[1] + 30);
        assert!(frame.light(290, 270, 0.95, 0.58, &colors, ink)[0] > 160);
        assert!(frame.light(448, 270, 0.05, 0.58, &colors, ink)[1] > 155);
    }
}

/// Checks that the highlight weakens away from the silhouette and disappears on planes facing the other way.
#[test]
fn contour_falloff() {
    let outer = Palette::contour_light(0., 0.85, 0.05);
    assert!(outer > Palette::contour_light(0.44, 0.85, 0.05));
    assert_eq!(Palette::contour_light(0., -0.8, 0.14), 0.);
    assert_eq!(Palette::contour_light(1., 0.8, 0.14), 0.);
    assert!(outer <= 1.);
}

/// Checks that for the same brightness difference, sharper paint builds up on the dark eyelid edge and the nose bridge highlight.
#[test]
fn focused_glaze() {
    let shade = [0.21, 0.38, 0.45];
    let light = [0.79, 0.59, 0.51];
    let plain = [0.; 3];
    assert!(
        Palette::plane_glaze([0., 1., 0.], shade, true)[0]
            < Palette::plane_glaze(plain, shade, true)[0]
    );
    assert!(
        Palette::plane_glaze([0., 0., 1.], light, false)[0]
            > Palette::plane_glaze(plain, light, false)[0]
    );
}

/// Checks that semi-realistic flat skin keeps its brightness and the lip highlight and nostril shadow stay distinct.
#[test]
fn facial_planes() {
    let flat = Palette::plane_glaze([0.; 3], [0.46; 3], false);
    assert_eq!(flat, [0.; 3]);
    let lip = Palette::plane_glaze([1., 0., 0.], [0.59, 0.47, 0.4], true);
    let nose = Palette::plane_glaze([0., 0., 1.], [0.15, 0.36, 0.49], true);
    assert!(lip[0] > lip[1] && lip[2] > lip[1] && lip[1] > 0.);
    assert!(nose.iter().all(|v| *v < 0. && *v > -40.));
}

/// Checks that the area outside the eyes and flat skin are unchanged and dark strands are denser than bright ones.
#[test]
fn brow_detail() {
    assert_eq!(Palette::brow_stroke(0., -0.6), 0.);
    assert_eq!(Palette::brow_stroke(1., 0.01), 0.);
    let dark = Palette::brow_stroke(0.4, -0.1);
    let bright = Palette::brow_stroke(0.4, 0.1);
    assert!(-dark > bright && bright > 0.);
    assert!(Palette::brow_stroke(1., -0.9) >= -0.19);
}

/// Checks that only the midtones around the eyes are matched to nearby skin, keeping the pupils, catchlights and opacity.
#[test]
fn orbit_pigment() {
    let shadow = [22, 16, 14, 255];
    let glint = [250, 248, 242, 255];
    for color in [shadow, glint] {
        assert_eq!(Palette::orbit_pigment(color, [131, 102, 94, 255]), color);
    }
    let iris = Palette::orbit_pigment([52, 49, 46, 255], [84, 82, 80, 255]);
    assert!(iris[0] > iris[2] + 18);
    let sclera = [189, 177, 169, 255];
    let glazed = Palette::orbit_pigment(sclera, [121, 99, 88, 255]);
    assert!(glazed[0] < sclera[0] && glazed[0] > 121);
    assert_eq!(glazed[3], 255);
}

/// Checks that for the same sunlight, snow builds up with altitude and bare rock shows on steep slopes.
#[test]
fn snow_deposit() {
    let high = Palette::snow_cover(0.19, 0.31, 0.45, 0.52);
    let low = Palette::snow_cover(0.34, 0.31, 0.45, 0.52);
    let cliff = Palette::snow_cover(0.19, 2.1, 0.45, 0.52);
    assert!(high > low + 0.4 && high > cliff + 0.4);
    assert!((0.0..=1.0).contains(&high) && low >= 0. && cliff >= 0.);
}

/// Checks that the reflection distance grows for different waterlines and the scale returns to 1 past the center of the sun's reflection.
#[test]
fn lake_projection() {
    for shore in [565., 602., 647.] {
        let distance = (846. - shore) / 1000.;
        let height = Canvas::reflected_height(shore, distance);
        assert!((height * 1000. - shore + 172.).abs() < 0.001);
        assert!((Canvas::reflected_height(shore, distance + 0.05) - height - 0.05).abs() < 1e-5);
        let samples = (0..400)
            .map(|i| Canvas::reflected_height(shore, i as f32 / 1000.))
            .collect::<Vec<_>>();
        assert_eq!(samples[0], 0.);
        assert!(samples.windows(2).all(|w| w[0] < w[1]));
    }
}

/// Checks that midtones change with the side light direction while black and white are kept.
#[test]
fn oil_scumble() {
    let mid = [104, 83, 84];
    let pink = Palette::oil_scumble(mid, 0.);
    let cool = Palette::oil_scumble(mid, 1.);
    assert!(pink[0] > mid[0] && pink[1] < mid[1]);
    assert!(cool[1] > mid[1] && cool[0] < mid[0]);
    for gray in [[0; 3], [255; 3]] {
        assert_eq!(Palette::oil_scumble(gray, 0.3), gray);
    }
}

/// Checks that a monochrome oil painting keeps white and black and varies brightness by plane direction only in the midtones.
#[test]
fn grisaille_planes() {
    for edge in [0., 255.] {
        assert_eq!(Palette::grisaille(edge, 1.), edge);
        assert_eq!(Palette::grisaille(edge, 0.), edge);
    }
    assert!(Palette::grisaille(120., 0.) < 120.);
    assert!(Palette::grisaille(120., 1.) > 120.);
}

/// Checks that the glaze raises color contrast while keeping dark brush marks and alpha.
#[test]
fn stain_chroma() {
    let mut dark = [0, 0, 0, 127];
    let mut warm = [112, 74, 93, 255];
    for pixel in [&mut dark, &mut warm] {
        Palette::stain(pixel, [235, 38, 16, 255], 0.7);
    }
    assert_eq!(dark, [0, 0, 0, 127]);
    assert!(warm[0] > 112 && warm[2] < 93);
    assert_eq!(warm[3], 255);
}

/// Checks that widening the shoulders keeps the pixels above the eyes and the material numbers and does not reverse the row order.
#[test]
fn bust_projection() {
    let mut map = Pixmap::new(100, 100).unwrap();
    assert!(BustFrame::measure(&map, Finish::Wash).is_none());
    for y in 0..100 {
        for x in 30..70 {
            let i = (y * 100 + x) * 4;
            let label = if y == 25 {
                2
            } else if y >= 58 {
                4
            } else {
                1
            };
            map.data_mut()[i..i + 4].copy_from_slice(&[label, 0, 0, 255]);
        }
    }
    let frame = BustFrame::measure(&map, Finish::Wash).unwrap();
    for layer in [BustLayer::Continuous, BustLayer::Labels] {
        let view = frame.project(&map, layer);
        assert_eq!(&view.data()[..58 * 400], &map.data()[..58 * 400]);
        assert_eq!(view.pixels()[90 * 100 + 28].red(), 4);
        if layer == BustLayer::Labels {
            assert!(
                view.pixels()
                    .iter()
                    .all(|p| matches!(p.red(), 0 | 1 | 2 | 4))
            );
        }
    }
    for k in 0..1000 {
        assert!(frame.row(k as f32 / 1000.).2 < frame.row((k + 1) as f32 / 1000.).2);
    }
}

/// Checks that uniform brightness is kept, and strokes darker than their surroundings and bright grain are emphasized within a limited range.
#[test]
fn pigment_relief_limits() {
    assert_eq!(Palette::pigment_relief(0.5, 0.5, 0.5), 0.);
    assert!(Palette::pigment_relief(0.1, 0.2, 0.35) < -0.04);
    assert!((0.02..=0.12).contains(&Palette::pigment_relief(0.9, 0.4, 0.2)));
}

/// Checks that overpainting is reduced at dark edges and fine mid-brightness grain is sharper than broad shading.
#[test]
fn pigment_pressure() {
    let dark = Palette::pigment_relief(0.08, 0.16, 0.16);
    let mid = Palette::pigment_relief(0.42, 0.5, 0.5);
    let broad = Palette::pigment_relief(0.42, 0.42, 0.5);
    assert!(dark.abs() < mid.abs() * 0.5);
    assert!(mid < broad && broad < 0.);
}

/// Checks that the nose-tip highlight is strong on upward-facing planes and weak under the nose and in the nostrils.
#[test]
fn nose_plane_light() {
    let tip = Plane {
        x: 0.,
        y: -0.32,
        z: 0.95,
    };
    let base = Plane {
        x: 0.,
        y: 0.73,
        z: 0.68,
    };
    assert!(tip.nose_light(0.62, 0.48) > 0.06);
    assert!(base.nose_light(0.28, 0.36) < -0.04);
    assert!(tip.nose_light(0.07, 0.23) <= 0.);
}

/// Checks that woodcut and watercolor give different face proportions for the same eyes and collar, with the top and bottom hem fixed.
#[test]
fn portrait_proportions() {
    let mut map = Pixmap::new(200, 200).unwrap();
    for y in 0..200 {
        for x in 50usize..150 {
            let id = if y < 24 {
                3
            } else if y > 118 {
                4
            } else if (58..63).contains(&y) && (12..20).contains(&x.abs_diff(100)) {
                2
            } else {
                1
            };
            map.data_mut()[4 * (y * 200 + x)..4 * (y * 200 + x) + 4]
                .copy_from_slice(&[id, 0, 0, 255]);
        }
    }
    let print = BustFrame::measure(&map, Finish::Print).unwrap();
    let wash = BustFrame::measure(&map, Finish::Wash).unwrap();
    assert!(print.row(0.30).2 < wash.row(0.30).2);
    let soft = BustFrame::measure(&map, Finish::Soft).unwrap();
    assert!(soft.row(0.59).2 < wash.row(0.59).2 - 0.01);
    assert!(soft.row(0.42).2 > 0.425);
    assert!(soft.orbit_shift(0.58, 0.30) > 0.);
    assert_eq!(soft.orbit_shift(0.95, 0.30), 0.);
    assert_eq!(wash.orbit_shift(0.58, 0.30), 0.);
    assert_eq!(soft.orbit_shift(soft.eye_center, soft.eye_line), 0.);
    let source = |u| u - soft.orbit_shift(u, soft.eye_line);
    for k in 0..1000 {
        assert!(source(k as f32 / 1000.) < source((k + 1) as f32 / 1000.));
    }
    for frame in [print, wash, soft] {
        assert_eq!(frame.row(0.).2, 0.);
        assert_eq!(frame.row(1.).2, 1.);
        for k in 0..1000 {
            assert!(frame.row(k as f32 / 1000.).2 < frame.row((k + 1) as f32 / 1000.).2);
        }
    }
}

/// Checks that collar grooves and bright yarn alternate and the side highlight is stronger than the center.
#[test]
fn ribbed_collar_light() {
    for ink in [false, true] {
        let samples: Vec<f32> = (0..1000)
            .map(|x| Palette::ribbed_collar(x as f32 / 1000., 0.34, ink))
            .collect();
        assert!(samples.iter().all(|x| (0.0..=1.0).contains(x)));
        assert!(samples[800..].iter().sum::<f32>() > samples[..200].iter().sum::<f32>() * 1.6);
        assert!(
            samples
                .windows(2)
                .filter(|p| (p[0] - p[1]).abs() > 0.025)
                .count()
                > 12
        );
    }
}

/// Checks that when the upper and lower contours of an eyeball bend in different directions, each curve reflects its own.
#[test]
fn lower_lid_follows_globe() {
    let columns: Vec<_> = (0..61)
        .map(|i| {
            let t = i as f32 / 60.;
            let v = 3. * t * (1. - t);
            vec![
                (40. - v * 16.).round() as usize,
                (40. + v * (9. + 13. * t)).round() as usize,
            ]
        })
        .collect();
    let lower = Canvas::lid_controls(&columns, 40., [0.; 2], 20., Lid::Lower);
    assert!((lower[0] - 9.).abs() < 0.5 && (lower[1] - 22.).abs() < 0.5);
}

/// Checks that both lights gather at the edges of the knit shoulders and collar and disappear on the front and in inner grooves.
#[test]
fn grazing_yarn_light() {
    let peak = Palette::yarn_edge(1., 0., 1.);
    assert!(peak > 0.38);
    assert_eq!(peak, Palette::yarn_edge(-1., 0., 1.));
    assert_eq!(Palette::yarn_edge(0., 0., 1.), 0.);
    assert!(Palette::yarn_edge(1., 0.6, 1.) < 0.03);
    assert!(Palette::yarn_edge(1., 0., 0.) < peak * 0.51);
}

/// Checks that the two nostrils are separate and the nose tip and outer skin are not covered in black.
#[test]
fn alar_ink_limits() {
    for u in [-0.30, 0.30] {
        assert!(Palette::alar_ink(u, 0.) > 0.85);
        assert!(Palette::alar_ink(u, 0.18) < 0.03);
    }
    assert_eq!(Palette::alar_ink(0., 0.), 0.);
    assert_eq!(Palette::alar_ink(0.55, 0.), 0.);
}

/// Checks that the side-lit planes of the nose and the shadow below it are separate.
#[test]
fn nose_facets() {
    let (lit, top) = Palette::nose_facet(0.35, -0.19);
    let (dark, _) = Palette::nose_facet(-0.35, -0.19);
    let (_, bottom) = Palette::nose_facet(0.35, 0.11);
    assert!(lit - dark > 0.7);
    assert!(top - bottom > 0.25);
}

/// Checks that in semi-realistic eyeballs the pupils and catchlights of the underdrawing stay and the whites do not float brighter than the skin.
#[test]
fn painted_cornea() {
    let glaze = [152, 127, 110, 255];
    let pupil = Palette::cornea_glaze(glaze, [19, 15, 13, 255], 0.5);
    let glint = Palette::cornea_glaze(glaze, [237, 231, 219, 255], 0.5);
    let edge = Palette::cornea_glaze(glaze, [170, 152, 143, 255], 0.02);
    assert!(pupil[0] < 65 && glint[0] > 193 && edge[0] < glaze[0]);
}

/// Checks that the highlight band narrows on both sides past its bright center and does not exceed the given length.
#[test]
fn lock_ribbon() {
    let map = Pixmap::new(101, 101).unwrap();
    let field = ToneField::new(&map);
    let line = field.lock_ribbon([50., 50.], 0., 30., 3.);
    assert!((line[0][0] - 20.).abs() < 0.001 && (line[0][1] - 50.).abs() < 0.001);
    assert!(line.contains(&[50., 53.]) && line.contains(&[50., 47.]));
    assert!(line.contains(&[80., 50.]));
    assert!(line.iter().all(|p| (p[1] - 50.).abs() <= 3.));
}

/// Checks that the convex plane of the eyelid gets brighter and the fold and lash roots get darker.
#[test]
fn lid_planes() {
    let root = Palette::lid_plane(0.03, 0.5);
    let arch = Palette::lid_plane(0.28, 0.5);
    let crease = Palette::lid_plane(0.57, 0.5);
    assert!(root < 0. && arch > 0. && crease < 0.);
    assert_eq!(Palette::lid_plane(0.28, 1.), 0.);
    assert_eq!(Palette::lid_plane(-0.7, 0.5), 0.);
}
