use super::*;

impl Canvas<'_> {
    /// Draws the trunk and branches of a conifer with its base at x, y, using height and color.
    pub(super) fn pine(&mut self, x: f32, y: f32, height: f32, color: Rgba) {
        self.curve(
            color,
            color,
            height * 0.006,
            [x, y],
            &[[x, y, x, y - height, x, y - height]],
        );
        let scale = self.target.width().min(self.target.height()) as f32 / 1000.;
        let branches = (54. * scale).clamp(6., 54.) as usize;
        for i in 0..branches {
            let t = ((i as f32 + 1.) / (branches + 2) as f32).powf(1.25);
            let z = y - height + t * height * 0.88;
            let side = if i % 2 == 0 { 1. } else { -1. };
            let w = side * height * (0.016 + t * 0.198) * (0.44 + self.random() * 0.57);
            let c = mix(color, self.colors.glow, self.random().powi(2) * 0.24);
            let mut path = PathBuilder::new();
            path.move_to(x, z);
            for j in 1..13 {
                let u = j as f32 / 12.;
                path.line_to(x + w * u, z + height * (0.049 * u + self.random() * 0.028));
            }
            for j in (0..13).rev() {
                let u = j as f32 / 12.;
                path.line_to(x + w * u, z + height * (0.042 + self.random() * 0.031));
            }
            self.fill(path.finish(), c, color);
        }
    }
    /// Draws a foreground pine with drooping branches and needles with its base at x, y, using height h and color.
    pub(super) fn spruce(&mut self, x: f32, y: f32, h: f32, color: Rgba) {
        let bend = (self.random() - 0.5) * h * 0.09;
        let mut trunk = PathBuilder::new();
        trunk.move_to(x - h * 0.011, y);
        trunk.line_to(x + bend, y - h);
        trunk.line_to(x + h * 0.011, y);
        self.fill(trunk.finish(), color, color);
        for i in 0..58 {
            let t = (i as f32 + self.random()) / 61.;
            let side = if i % 2 == 0 { -1. } else { 1. };
            let base = x + bend * (1. - t);
            let level = y - h + t * h;
            let reach = (0.026 + 0.169 * t.sqrt()) * h * (0.37 + 0.63 * self.random());
            let fall = h * (0.004 + 0.063 * self.random());
            let tint = mix(color, self.colors.glow, 0.082 * self.random());
            self.curve(
                color,
                color,
                0.004 * h,
                [base, level],
                &[[
                    base,
                    level,
                    base + side * reach * 0.58,
                    level + fall,
                    base + side * reach,
                    level + fall * 0.71,
                ]],
            );
            for j in 0..18 {
                let u = j as f32 / 18.;
                let bx = base + side * reach * u;
                let by = level + fall * (1.8 * u - u * u);
                let r = h * (0.006 + self.random() * 0.017) * (1. - u * 0.57);
                let mut tip = PathBuilder::new();
                tip.move_to(bx, by);
                for k in 0..15 {
                    let angle = -1.75 + 3.26 * k as f32 / 14.;
                    let w = r * (0.36 + self.random() * 0.91);
                    tip.line_to(bx + side * w * angle.cos(), by + w * angle.sin() * 0.8);
                }
                tip.close();
                self.fill(tip.finish(), tint, color);
            }
        }
    }

    /// Converts the distance depth below the waterline to the height of the scenery to reflect, keeping the vertical proportions near the sun.
    pub(super) fn reflected_height(waterline: f32, depth: f32) -> f32 {
        const SUN_HEIGHT: f32 = 172.;
        const REFLECTED_SUN: f32 = 846.;
        let span = REFLECTED_SUN - waterline;
        let t = ((depth * 1000. / span - 0.32) / 0.68).clamp(0., 1.);
        let weight = t * (1. + t * (1. - t));
        depth + weight * (waterline - SUN_HEIGHT - span) / 1000.
    }

    /// Computes a continuous terrain height at horizontal position x and depth z from seed.
    pub(super) fn ridge_noise(seed: u32, x: f32, z: f32) -> f32 {
        let hash = |a: i32, b: i32| {
            let mut n =
                (a as u32).wrapping_mul(0x9e3779b1) ^ (b as u32).wrapping_mul(0x85ebca77) ^ seed;
            n = (n ^ (n >> 16)).wrapping_mul(0x7feb352d);
            n = (n ^ (n >> 15)).wrapping_mul(0x846ca68b);
            (n ^ (n >> 16)) as f32 / u32::MAX as f32
        };
        let a = x.floor() as i32;
        let b = z.floor() as i32;
        let u = x - x.floor();
        let v = z - z.floor();
        let row = |j| hash(a, j) * (1. - u) + hash(a + 1, j) * u;
        row(b) * (1. - v) + row(b + 1) * v
    }

    /// Draws snowy mountains by ridge height and slope, lit from the horizontal sun position with bounce light snow.
    pub(super) fn alpine(&mut self, sun: f32, snow: Rgba) {
        let width = self.target.width() as usize;
        let size = width.min(self.target.height() as usize);
        let left = (width - size) / 2;
        let top = (self.target.height() as usize - size) / 2;
        let offset = 0.104 + self.random() * 0.061;
        let summit = (sun + if sun < 0.52 { offset } else { -offset }).clamp(0.28, 0.75);
        let seed = self.seed;
        let level = |x: f32, z: f32| {
            let spread = (x - summit) * 0.47;
            let x = x - z * (spread + 0.084 * (x * 21.).sin());
            let crest = x - summit + z * 0.094 + 0.013 * (x * 87. + z * 5.).sin();
            let flank = (crest.abs() * 0.71).min(0.19);
            let saddle = (crest + 0.22 - z * 0.081).abs() * 0.56 + 0.069;
            let spur = (crest - 0.289 + z * 0.06).abs() * 0.54 + 0.083;
            let mut h = 0.177
                + flank.min(saddle).min(spur) * 0.78
                + z * 0.163
                + (x * 37. + z * 2.1).cos() * 0.011;
            let mut frequency = 6.5;
            let mut amplitude = 0.041;
            for octave in 0..7 {
                let n = Self::ridge_noise(
                    seed ^ octave,
                    (x + z * 0.075) * frequency,
                    z * frequency * 0.22,
                );
                h += amplitude * ((2. * n - 1.).abs() - 0.38);
                frequency *= 2.05;
                amplitude *= 0.648;
            }
            h
        };
        let rock = mix(self.colors.dark, self.colors.sky, 0.108);
        let haze = mix(self.colors.glow, self.colors.sky, 0.40);
        let pixels = self.target.data_mut();
        let layers = (size / 3).clamp(28, 380);
        let mut previous = vec![size; size];
        for layer in (0..=layers).rev() {
            let z = layer as f32 / layers as f32;
            let mut last = level(-1. / size as f32, z);
            for (i, bottom) in previous.iter_mut().enumerate() {
                let u = i as f32 / size as f32;
                let h = level(u, z);
                let slope = (h - last) * size as f32 * 0.37
                    + (level(u + 0.005, z) - level(u - 0.005, z)) * 72.;
                last = h;
                let ridge = (h.clamp(0.01, 0.61) * size as f32) as usize;
                if ridge >= *bottom {
                    continue;
                }
                let slope_wide = (level(u + 0.018, z) - level(u - 0.018, z)) * 27.77;
                let sunward = (sun - summit).signum() * (slope * 0.35 + slope_wide * 0.65);
                let exposure = (0.36 + sunward * 0.41).clamp(0., 1.);
                let scree = Self::ridge_noise(seed, u * 83. + z * 18., z * 61.);
                let vein =
                    Self::ridge_noise(seed ^ 87, u * 27. + z * (u - summit).signum() * 5., z * 4.);
                let slope_run = u + (u - summit).signum() * z * 0.24;
                let cleft = Self::ridge_noise(seed ^ 351, slope_run * 67. + vein * 1.6, z * 3.7);
                let strata = 0.38 * vein + 0.27 * scree + 0.86 * cleft - 0.148;
                let shelf = h
                    - 0.265
                    - 0.13 * (Self::ridge_noise(seed ^ 563, u * 11., z * 1.8) - 0.5)
                    - 0.038 * (vein - 0.5);
                let glacier = (1. - (shelf.abs() * 43.).powi(2)).clamp(0., 1.)
                    * (0.86 + 0.29 * scree - 0.39 * slope.abs()).clamp(0., 1.);
                let coverage = Palette::snow_cover(h, slope, exposure, strata).max(glacier);
                let shadow = mix(
                    rock,
                    self.colors.glow,
                    0.025 + exposure * 0.26 + 0.17 * scree,
                );
                let reflected = mix(snow, [255, 236, 201, 255], (scree - 0.38).max(0.) * 0.72);
                let col = mix(
                    shadow,
                    reflected,
                    coverage * (0.43 + 0.57 * exposure).max(glacier),
                );
                for row in ridge..(*bottom).min(size * 64 / 100) {
                    let fog = ((row as f32 / size as f32 - 0.303) * 6.3).clamp(0., 0.91);
                    let base = if layer == layers {
                        mix(rock, haze, 0.28 + 0.27 * exposure)
                    } else {
                        col
                    };
                    let col = mix(base, haze, fog);
                    let index = ((row + top) * width + left + i) * 4;
                    pixels[index..index + 4].copy_from_slice(&col);
                }
                *bottom = ridge;
            }
        }
    }

    /// Draws the top and shadow of a rock at lakeside coordinates x, y with radius r and reflected color light.
    pub(super) fn outcrop(&mut self, x: f32, y: f32, r: f32, light: Rgba) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let unit = w.min(h) as f32 / 1000.;
        let cx = (x - 500.) * unit + w as f32 / 2.;
        let cy = (y - 500.) * unit + h as f32 / 2.;
        let radius = r * unit;
        let tilt = (self.random() - 0.5) * 0.81;
        let seed = self.seed;
        let pixels = self.target.data_mut();
        for j in (cy - radius) as usize..((cy + radius) as usize).min(h) {
            for i in (cx - radius * 1.2) as usize..((cx + radius * 1.2) as usize).min(w) {
                let u = (i as f32 - cx) / radius;
                let v = (j as f32 - cy) / radius - u * tilt;
                let grain = Self::ridge_noise(seed, u * 37., v * 44.);
                let strata = Self::ridge_noise(seed, u * 4., v * 9. + u * 2.);
                let edge = Self::ridge_noise(seed, u * 2., v * 2.) * 0.38 + 0.58;
                if u.abs().powf(2.4) + (v * 1.91).abs().powf(2.4) > edge + strata * 0.17 {
                    continue;
                }
                let fracture = Self::ridge_noise(seed ^ 31, u * 15. + v * 18., v * 2.5);
                let lightness =
                    (-v * 1.91 + u * 0.27 + strata * 0.62 + grain * 0.46 + fracture * 0.65 - 1.08)
                        .clamp(0., 1.);
                let cut = (v + 0.23 * u + 0.09 + 0.24 * (strata - 0.5)).abs();
                let edge_light = ((0.046 - cut) * 14.).max(0.) * (fracture + 0.26);
                let facet = (lightness * 3.6).floor() / 3.6;
                let rgb = mix(
                    self.colors.dark,
                    light,
                    (0.54 * facet + 0.39 * lightness + edge_light + grain * 0.09).min(1.),
                );
                let start = (j * w + i) * 4;
                pixels[start..start + 4].copy_from_slice(&rgb);
            }
        }
    }

    /// Draws the scenery layer for the sun position.
    pub fn landscape(&mut self, sun: f32) {
        let Palette {
            sky,
            glow,
            dark,
            cloth,
            ..
        } = self.colors;
        let neon = cloth[0] as i32 - cloth[1] as i32 > 130 && glow[1] as i32 - glow[0] as i32 > 100;
        let neutral = channel_range(cloth) < 25;
        let chroma = |c: Rgba| channel_range(c) as f32 / 255.;
        let glow_value = (glow[0] as f32 + glow[1] as f32 + glow[2] as f32) / 765.;
        let sky_value = (sky[0] as f32 + sky[1] as f32 + sky[2] as f32) / 765.;
        let backlight = ((glow_value - sky_value) * 1.76).clamp(0., 1.);
        let vermilion = if neon {
            0.
        } else {
            ((cloth[0] as f32 - cloth[1] as f32 - 66.) / 73.).clamp(0., 1.)
        };
        let dusk = if neon || neutral {
            0.
        } else {
            (chroma(sky) * 0.43 + backlight).clamp(0., 1.)
        };
        let sun_color = if neon {
            mix(cloth, [255, 153, 33, 255], 0.75)
        } else if neutral {
            [238, 154, 76, 255]
        } else {
            mix(glow, mix(cloth, [244, 58, 18, 255], 0.55), vermilion)
        };
        let sky_top = if neon {
            mix(dark, glow, 0.35)
        } else {
            mix(mix(sky, glow, 0.32 * (1. - dusk)), dark, dusk * 0.32)
        };
        let horizon = if neon {
            mix(cloth, dark, 0.21)
        } else {
            mix(glow, sky, 0.63 * dusk)
        };
        self.fill(
            Rect::from_xywh(0., 0., 1000., 1000.).map(PathBuilder::from_rect),
            sky_top,
            horizon,
        );
        let u = if neon {
            0.5 - (sun - 0.5) * 0.11
        } else if neutral {
            0.5 + (sun - 0.5) * 0.47
        } else {
            (0.74 + (sun - 0.5) * 0.2 - 0.106 * vermilion).clamp(0.46, 0.83)
        };
        let x = u * 1000.;
        self.glaze(
            [x, 184.],
            [530., 316.],
            horizon,
            if neon { 0.19 } else { 0.69 - dusk * 0.35 },
        );
        self.oval(
            x,
            172.,
            121. - dusk * 49. + vermilion * 63.,
            121. - dusk * 49. + vermilion * 63.,
            sun_color,
            if neon {
                cloth
            } else {
                mix(sun_color, horizon, 0.28 * (1. - vermilion))
            },
        );
        let width = self.target.width() as usize;
        let height = self.target.height() as usize;
        let size = width.min(height);
        let seed = self.seed;
        let pixels = self.target.data_mut();
        for row in 0..size * 37 / 100 {
            let v = row as f32 / size as f32;
            for col in 0..size {
                let u = col as f32 / size as f32;
                let warp = Self::ridge_noise(seed, u * 5., v * 11.) * 0.049;
                let mut cloud = 0.;
                for octave in 0..6 {
                    let k = (1 << octave) as f32;
                    cloud += (Self::ridge_noise(
                        seed ^ octave,
                        u * 6. * k,
                        (v + warp + u * 0.19) * 21. * k,
                    ) - 0.5)
                        / k.powf(0.73);
                }
                let veil = ((cloud - 0.12) * 2.6).clamp(0., 1.)
                    * if neutral {
                        0.036
                    } else if neon {
                        0.97
                    } else {
                        0.56
                    };
                let offset = ((row + (height - size) / 2) * width + col + (width - size) / 2) * 4;
                let rgb = mix(
                    pixel_at(pixels, offset),
                    if neon { cloth } else { sky },
                    veil,
                );
                pixels[offset..offset + 4].copy_from_slice(&rgb);
            }
        }
        self.alpine(u, if neon { mix(cloth, glow, 0.17) } else { glow });
        let waterline =
            584. + 64. * (1. - chroma(cloth)).powi(2) - 17. * (chroma(glow) * chroma(cloth));
        let shore = (size as f32 * waterline / 1000.) as usize;
        for i in 0..5 {
            let a = i as f32;
            let mut edge = Vec::with_capacity(501);
            let mut roughness = 0.;
            let forest = mix([35, 72, 38, 255], glow, 0.13);
            let hue = if neon {
                glow
            } else {
                mix(sky, forest, (a / 4.).powi(2) * dusk)
            };
            let ridge = mix(hue, dark, 0.65 + a * 0.067 - dusk * 0.21);
            let fog = mix(ridge, mix(glow, sky, dusk * 0.35), 0.83 - a * 0.119);
            for j in 0..=500 {
                roughness = roughness * 0.93 + (self.random() - 0.5) * (4. + a);
                let u = j as f32 * 2.;
                let side = if i % 2 == 0 { 1. } else { -1. };
                let delta = ((u - 500.) * side + 185. * (1. + (a * 3.7).sin())).abs();
                let level = 423. + a * 40. + (waterline - 602.) * (0.46 + a * 0.13)
                    - delta * (0.149 + 0.018 * a)
                    + roughness
                    + (u * 0.018 + a * 8.).sin() * 14.;
                edge.push(level);
            }
            let pixels = self.target.data_mut();
            for col in 0..size {
                let u = col as f32 * 500. / size as f32;
                let k = u as usize;
                let y = (edge[k] + (edge[k + 1] - edge[k]) * u.fract()) * size as f32 / 1000.;
                for row in y as usize..shore + 1 {
                    let altitude = (row as f32 - y) * 1000. / size as f32;
                    let mist = (altitude / 96.
                        + 0.1 * Self::ridge_noise(seed, u * 0.046, altitude * 0.023))
                    .clamp(0., 1.);
                    let grain = Self::ridge_noise(seed ^ i, u * 1.21, altitude * 0.041);
                    let line = (1. - altitude / 38.).clamp(0., 1.) * (grain - 0.48);
                    let tint = mix(ridge, fog, (mist + line * 0.24).clamp(0., 1.));
                    let offset =
                        ((row + (height - size) / 2) * width + col + (width - size) / 2) * 4;
                    pixels[offset..offset + 4].copy_from_slice(&tint);
                }
            }
            let state = self.seed;
            for _ in 0..(size / 2).min(520) {
                let j = (self.random() * 500.) as usize;
                let h = (2. + a * 3.4) * (0.27 + 0.84 * self.random());
                let color = mix(ridge, dark, self.random() * 0.19);
                let x = j as f32 * 2.;
                let y = edge[j] + h * 0.15;
                self.curve(
                    color,
                    color,
                    0.,
                    [x, y - h],
                    &[
                        [x - h * 0.07, y - h * 0.31, x - h * 0.24, y, x - h * 0.19, y],
                        [x, y + h * 0.06, x + h * 0.14, y, x + h * 0.19, y],
                        [
                            x + h * 0.15,
                            y - h * 0.18,
                            x + h * 0.055,
                            y - h * 0.67,
                            x,
                            y - h,
                        ],
                    ],
                );
            }
            self.seed = state;
        }
        let distant_count =
            (self.target.width().min(self.target.height()) as usize * 430 / 1000).clamp(12, 430);
        for _ in 0..distant_count {
            let u = self.random() * 1000.;
            let t = ((u - 354.).abs() / 655.).powf(1.29);
            let h = (21. + t * 129.) * (0.45 + self.random() * 0.98);
            self.pine(u, waterline + 3., h, mix(dark, glow, 0.31 * (1. - t)));
        }
        for _ in 0..90 {
            let t = self.random();
            let h = (1. - t).powi(2) * (96. + self.random() * 127.) + 9.;
            self.pine(
                1000. - 625. * t,
                waterline + 3. - t * 7.,
                h,
                mix(dark, sky, t * 0.34),
            );
        }
        for k in 0..25 {
            let t = (k as f32 + self.random()) / 25.;
            let x = 1000. - t * 619.;
            let h = 28. + (1. - t).powf(0.92) * (118. + self.random() * 103.);
            self.spruce(x, waterline - 8., h, mix(dark, glow, 0.046 + t * 0.11));
        }
        let bank_seed = self.seed;
        for _ in 0..172 {
            let t = self.random();
            let h =
                (22. + (241. - 67. * dusk) * (1. - t).powf(0.88)) * (0.46 + self.random() * 0.57);
            let light = self.random().powi(3);
            let c = mix(
                dark,
                glow,
                0.027 + light * 0.15 + dusk * (0.066 + 0.079 * t),
            );
            self.pine(1000. - 683. * t, waterline + 6., h, c);
        }
        self.seed = bank_seed;
        for _ in 0..127 {
            let t = self.random();
            let radius = (1. - t) * (3. + self.random() * 28.) + 2.;
            let x = 1000. - t * 617.;
            let y = waterline - 2. - radius * 0.32 + self.random() * 6.;
            self.outcrop(x, y, radius, if neon { cloth } else { glow });
        }
        self.fill(
            Rect::from_xywh(0., waterline, 1000., 1000. - waterline).map(PathBuilder::from_rect),
            glow,
            if neon {
                mix(glow, dark, 0.58)
            } else {
                mix(sky, dark, dusk * 0.46)
            },
        );
        let left = (width - size) / 2;
        let top = (height - size) / 2;

        for row in shore..size {
            let depth = (row - shore) as f32 / size as f32;
            let wave = (self.random() - 0.5) * depth * 0.057;
            let mirror_depth = Self::reflected_height(waterline, depth);

            let weight = 0.96 - depth * if neon { 0.87 } else { 0.59 + dusk * 0.13 };
            let pixels = self.target.data_mut();
            for col in left..left + size {
                let u = (col - left) as f32 / size as f32;
                let ripple = Self::ridge_noise(seed, u * 31., depth * 580.) - 0.5;
                let mirror = shore.saturating_sub(
                    1 + ((mirror_depth
                        + wave * 0.45
                        + ripple * (if neon { 0.118 } else { 0.039 }) * depth)
                        * size as f32) as usize,
                );
                let src = ((top + mirror) * width + col) * 4;
                let dst = ((top + row) * width + col) * 4;
                let glint = Self::ridge_noise(seed ^ 71, u * 12., depth * 1260.);
                let sky_bounce = ((glint - 0.61) * 0.77).max(0.) * (depth * 10.).min(1.);
                let shore_light =
                    ((0.009 - depth) * 97.).clamp(0., 1.) * (0.52 + ripple) + sky_bounce;
                let glitter = (1. - (u * 1000. - x).abs() / (95. + 360. * depth)).max(0.);
                let flare = ((depth * 1000. + waterline - 835.) / 104.).powi(2);
                let gleam = if neon {
                    glitter * (-flare).exp() * (0.51 + 0.25 * ripple)
                } else {
                    0.
                };
                let tint = mix(dark, glow, 0.27 + ripple * 0.24);
                for channel in 0..3 {
                    if neon {
                        pixels[dst + channel] = tint[channel];
                    }

                    let reflection = pixels[src + channel] as f32 * weight
                        + pixels[dst + channel] as f32 * (1. - weight);
                    pixels[dst + channel] = (reflection * (1. - gleam - shore_light)
                        + gleam * cloth[channel] as f32
                        + shore_light * glow[channel] as f32)
                        as u8;
                }
            }
        }
        for _ in 0..175 {
            let y = waterline + 4. + self.random().sqrt() * (921. - waterline);
            let u = x + (self.random() - 0.5) * (y - 540.) * 0.65;
            let w = self.random() * 63.;
            self.curve(
                with_alpha(
                    if neon { cloth } else { sun_color },
                    if neon { 0.47 } else { 0.065 },
                ),
                glow,
                2.,
                [u, y],
                &[[u, y, u + w, y, u + w, y]],
            )
        }
        self.curve(
            dark,
            dark,
            0.,
            [0., 669.],
            &[
                [200., 718., 278., 905., 441., 1000.],
                [302., 1000., 155., 1000., 0., 1000.],
            ],
        );
        for _ in 0..112 {
            let q = self.random();
            let x = 489. * q;
            let y = 697. + q * 215. + self.random() * 137.;
            let r = 6. + (1. - q * 0.63) * self.random() * 89.;
            self.outcrop(x, y, r, horizon);
        }
        for _ in 0..8 {
            let u = self.random() * 156.;
            let h = (210. - u) * (0.42 + self.random());
            self.pine(u, 984. - u * 0.33, h, dark);
        }
        for _ in 0..8 {
            let u = self.random() * 156.;
            let y = 878. + self.random() * 98.;
            let r = self.random() * 26. + 7.;
            self.outcrop(324. + u, y + u * 0.14, r, horizon);
        }
        for _ in 0..52 {
            let x = self.random() * 260.;
            let y = 964. + self.random() * 76.;
            let r = 31. + self.random() * 68.;
            self.outcrop(x, y, r, horizon);
        }
        for _ in 0..1030 {
            let t = self.random();
            let x = t * 478.;
            let y = 725. + t * 284. + self.random() * 100.;
            let r = 0.38 + 2.7 * self.random().powi(3);
            let c = mix(dark, if neon { cloth } else { sky }, self.random().powi(2));
            self.oval(x, y, r * 1.4, r, c, dark);
        }
        self.spruce(11., 866., 470., dark);
        self.spruce(83., 777., 791., dark);
        self.spruce(168., 810., 435., dark);
        for _ in 0..86 {
            let t = self.random();
            let center = 24. + t * 431.;
            let floor = 711. + 242. * t + self.random() * 95.;
            let light = if neon { cloth } else { horizon };
            let c = mix(dark, light, 0.08 + 0.31 * self.random());
            let radius = (0.54 + self.random()) * (18. - 9. * t);
            for _ in 0..32 {
                let u = (self.random() - 0.5) * 2.;
                let v = self.random() * (1. - u * u);
                let leaf = mix(c, light, self.random().powi(3) * v);
                self.oval(
                    center + u * radius,
                    floor - v * radius,
                    0.8 + 2.4 * v,
                    0.6 + 1.3 * v,
                    leaf,
                    dark,
                );
            }
        }
        if neutral {
            for p in self.target.data_mut().chunks_exact_mut(4) {
                let tone = p[1] as f32 / 255.;
                p[0] = (p[0] as f32 * 1.043 + 4.) as u8;
                p[1] = (p[1] as f32 * (1. - tone * 0.037) + 3.) as u8;
                p[2] = (p[2] as f32 * (1. - tone * 0.126) + 4.) as u8;
            }
        }
    }
}
