use super::*;

impl Canvas<'_> {
    /// Draws the figure layer with the rotation turn, short hair or not, and the amount of smile.
    pub fn portrait(&mut self, turn: f32, short: bool, smile: f32) {
        let Palette {
            sky,
            glow,
            dark,
            cloth,
            skin,
        } = self.colors;
        let cloth = if short { mix(cloth, dark, 0.68) } else { cloth };
        let soft = matches!(self.finish, Finish::Soft | Finish::Wash);
        let t = turn.clamp(-1., 1.) * 66.;
        let x = 500. + t;
        let shadow = mix(skin, dark, 0.39);
        let shine = mix(skin, glow, 0.5);
        let lock = mix(dark, cloth, 0.29);
        let lip = mix([166, 42, 34, 255], shadow, if short { 0.79 } else { 0.39 });
        let ink = matches!(self.finish, Finish::Ink);
        self.target
            .fill(Color::from_rgba8(sky[0], sky[1], sky[2], 255));
        if soft {
            self.glaze([278., 320.], [790., 860.], glow, 0.63);
        } else {
            self.oval(445., 434., 475., 471., glow, sky);
        }
        if short {
            self.oval(501., 239., 230., 216., lock, dark);
        } else {
            self.curve(
                dark,
                lock,
                0.,
                [189., 425.],
                &[
                    [255., 195., 236., 30., 497., 31.],
                    [746., 15., 765., 239., 806., 421.],
                    [881., 668., 678., 666., 505., 618.],
                    [338., 666., 103., 658., 189., 425.],
                ],
            );
            for side in [-1., 1.] {
                for j in 0..8 {
                    let d = side * (j as f32 * 6.);
                    self.curve(
                        with_alpha(glow, 0.072),
                        dark,
                        3.,
                        [500. + side * 172. + d, 161.],
                        &[[
                            500. + side * 213. + d,
                            384.,
                            500. + side * 414. + d,
                            612.,
                            500. + side * 122.,
                            606.,
                        ]],
                    );
                }
            }
        }
        self.curve(
            shadow,
            skin,
            0.,
            [387., 486.],
            &[
                [410., 810., 367., 729., 234., 842.],
                [433., 1021., 670., 917., 733., 801.],
                [576., 758., 598., 677., 616., 480.],
            ],
        );
        self.curve(
            cloth,
            mix(cloth, dark, 0.52),
            0.,
            [0., 1000.],
            &[
                [12., 817., 321., 897., 354., 679.],
                [427., 707., 571., 712., 644., 679.],
                [671., 885., 956., 785., 1000., 1000.],
            ],
        );
        for i in -10..=10 {
            let u = i as f32 / 10.;
            let y = 703. - 22. * u * u;
            self.curve(
                with_alpha(dark, 0.22),
                dark,
                2.4,
                [500. + 141. * u, y],
                &[[
                    500. + 143. * u,
                    864.,
                    500. + 310. * u,
                    856.,
                    500. + 339. * u,
                    1010.,
                ]],
            )
        }
        for s in [-1., 1.] {
            self.oval(500. + s * 191., 394., 38., 63., skin, shadow);
        }
        let neck = with_alpha(dark, 0.56);
        self.curve(
            neck,
            with_alpha(dark, 0.12),
            0.,
            [397., 538.],
            &[
                [468., 536., 574., 547., 605., 561.],
                [606., 639., 572., 652., 459., 690.],
                [402., 674., 396., 617., 397., 538.],
            ],
        );
        let chin = 500. + t * 0.64;
        let jaw = if short { 64. } else { 0. };
        let face = [
            [303., 146., 386., 92., 504., 99.],
            [691., 100., 720., 236., 681., 423.],
            [659. + jaw * 0.38, 574., chin + 65. + jaw, 646., chin, 646.],
            [chin - 67. - jaw, 646., 332. - jaw * 0.36, 555., 314., 419.],
        ];
        let base = if matches!(self.finish, Finish::Print | Finish::Ink) {
            skin
        } else {
            shine
        };
        self.curve(
            base,
            if ink {
                skin
            } else {
                mix(skin, shadow, if soft { 0.97 } else { 0.41 })
            },
            0.,
            [314., 419.],
            &face,
        );
        if soft {
            self.glaze([x - 41., 301.], [133., 166.], glow, 0.68);
            self.glaze([x + 76. - t * 0.7, 424.], [108., 177.], dark, 0.64);
            self.glaze([chin, 599.], [74., 46.], shine, 0.88);
            self.glaze([chin, 565.], [59., 19.], dark, 0.62);
            self.glaze([x + 16., 405.], [39., 89.], dark, 0.69);
            self.glaze([x - 9., 397.], [19., 67.], glow, 0.84);
            self.glaze([x + t * 0.32, 468.], [42., 21.], dark, 0.68);
        } else {
            let shade = with_alpha(dark, if ink { 0.43 } else { 0.23 });
            self.curve(
                shade,
                shade,
                0.,
                [625., 185.],
                &[
                    [712., 230., 694., 407., 659., 487.],
                    [633., 558., chin + 72., 618., chin, 646.],
                    [chin + 62., 564., x + 36., 527., x + 84., 450.],
                    [x + 142., 418., x + 60., 369., x + 91., 333.],
                    [635., 298., 637., 259., 625., 185.],
                ],
            );
        }
        if ink {
            self.curve(dark, dark, 5., [314., 419.], &face)
        }
        for s in [-1., 1.] {
            let e = x + s * 91. - t * 0.2;
            let k = s * (1. - s * t / 285.);
            let a = if short {
                0.86
            } else if ink {
                1.23
            } else {
                1.
            };
            if soft {
                self.glaze([e, 354.], [89., 55.], dark, 0.87);
                self.glaze([e, 397.], [61., 17.], dark, 0.51);
                self.glaze([e, 419.], [67., 33.], glow, 0.68);
            }
            let brow = if short { 16. } else { 0. };
            self.oval(
                e + s * 21.,
                435.,
                48.,
                19.,
                with_alpha(lip, 0.15),
                with_alpha(lip, 0.01),
            );
            self.curve(
                dark,
                dark,
                0.,
                [e - 57. * k, 323. + brow],
                &[
                    [
                        e - 38. * k,
                        285. + brow,
                        e + 32. * k,
                        268. + brow,
                        e + 65. * k,
                        311.,
                    ],
                    [
                        e + 14. * k,
                        293. + brow,
                        e - 17. * k,
                        317. + brow,
                        e - 57. * k,
                        323. + brow,
                    ],
                ],
            );
            self.curve(
                mix(skin, dark, 0.36),
                mix(skin, [255, 242, 221, 255], 0.74),
                0.,
                [e - 51. * k, 382.],
                &[
                    [
                        e - 22. * k,
                        382. - 38. * a,
                        e + 25. * k,
                        382. - 36. * a,
                        e + 51. * k,
                        368.,
                    ],
                    [
                        e + 25. * k,
                        382. + 18. * a,
                        e - 19. * k,
                        395.,
                        e - 51. * k,
                        382.,
                    ],
                ],
            );
            self.oval(e, 372., 17. * a, 16. * a, lock, dark);
            self.oval(e, 372., 9., 11., dark, dark);
            self.oval(e - 5., 366., 4., 4., glow, glow);
            self.curve(
                dark,
                dark,
                0.,
                [e - 54. * k, 384.],
                &[
                    [
                        e - 15. * k,
                        382. - 54. * a,
                        e + 31. * k,
                        365.,
                        e + 71. * k,
                        348.,
                    ],
                    [e + 37. * k, 398., e + 15. * k, 337., e - 54. * k, 384.],
                ],
            );
            let crease = with_alpha(dark, if ink { 0.86 } else { 0.50 });
            self.curve(
                crease,
                crease,
                2.,
                [e - 44. * k, 360.],
                &[[e - 15. * k, 332., e + 19. * k, 338., e + 54. * k, 349.]],
            );
            self.curve(
                crease,
                crease,
                2.,
                [e + 50. * k, 370.],
                &[[e + 35. * k, 390., e + 24. * k, 392., e + 7. * k, 393.]],
            );
            if !short {
                self.oval(500. + s * 198., 455., 21., 26., glow, cloth)
            }
        }
        if matches!(self.finish, Finish::Soft | Finish::Wash) {
            for sign in [-1., 1.] {
                for i in 1..24 {
                    let r = i as f32;
                    let blush = with_alpha(lip, 0.018);
                    self.oval(
                        x + sign * 109. - t * 0.35,
                        435.,
                        r * 2.45,
                        r * 1.65,
                        blush,
                        blush,
                    );
                    let shade = with_alpha(dark, 0.027);
                    self.oval(
                        x + sign * 92. - t * 0.24,
                        339.,
                        r * 2.52,
                        r * 0.78,
                        shade,
                        shade,
                    );
                }
            }
        }
        let n = x + t * 0.36;
        self.curve(
            with_alpha(shadow, 0.12),
            shadow,
            0.,
            [x - 27., 326.],
            &[
                [x + 3., 385., n - 46., 438., n - 29., 458.],
                [n - 11., 471., n + 11., 474., n + 21., 455.],
                [n - 27., 467., x + 22., 376., x - 27., 326.],
            ],
        );
        for s in [-1., 1.] {
            self.oval(n + s * 17., 461., 7., 3., shadow, dark)
        }
        let m = chin + t * 0.27;
        let y = 529. - smile.clamp(-1., 1.) * 16.;
        let w = if short { 52. } else { 65. };
        self.curve(
            lip,
            if short { shadow } else { lip },
            0.,
            [m - w, y],
            &[
                [m - 13., 524., m - 28., 506., m, 519.],
                [m + 22., 506., m + 22., 524., m + w, y],
                [m + 19., 560., m - 18., 556., m - w, y],
            ],
        );
        self.curve(
            dark,
            dark,
            2.5,
            [m - w, y],
            &[[m - 22., 535., m + 23., 535., m + w, y]],
        );
        if soft {
            self.glaze([n - 6., 447.], [22., 13.], glow, 1.16);
            self.glaze([m - 7., 542.], [31., 7.], shine, 0.91);
        }
        if short {
            self.curve(
                dark,
                lock,
                0.,
                [279., 352.],
                &[
                    [234., 170., 330., 41., 501., 43.],
                    [682., 28., 775., 197., 705., 354.],
                    [669., 270., 688., 190., 599., 175.],
                    [487., 190., 396., 123., 330., 232.],
                ],
            );
            for _ in 0..46 {
                let u = self.random() * 2. - 1.;
                let root = 508. + u * 162.;
                let bottom = 120. + u * u * 101. + self.random() * 78.;
                let dx = (root + 127. * self.random() - 78. + u * 14.).clamp(287., 709.) - root;
                let top = 92. + u * u * 91.;
                let c = mix(dark, glow, self.random() * 0.23);
                self.curve(
                    c,
                    dark,
                    0.,
                    [root - 32., top + 47.],
                    &[
                        [
                            root - 4.,
                            top - 114.,
                            root + dx + 36.,
                            top - 65.,
                            root + dx,
                            bottom,
                        ],
                        [
                            root + dx + 8.,
                            top + 4.,
                            root - 49.,
                            top + 72.,
                            root - 32.,
                            top + 47.,
                        ],
                    ],
                );
            }
            if soft {
                for _ in 0..1250 {
                    let u = self.random() * 2. - 1.;
                    let dx = u * 109.;
                    let depth = self.random();
                    let y = 565. + depth * 71. - u * u * 54.;
                    let density = (1. - u * u) * (depth * 3.).min(1.);
                    let c = with_alpha(dark, 0.21 * density);
                    self.oval(chin + dx, y, 0.85, 1.7, c, c);
                }
            }
            return;
        }
        self.curve(
            lock,
            dark,
            0.,
            [265., 350.],
            &[
                [222., 99., 397., 21., 502., 42.],
                [665., 31., 746., 175., 704., 357.],
                [676., 291., 632., 241., 601., 157.],
                [550., 223., 450., 284., 317., 251.],
            ],
        );
        for i in 0..64 {
            let u = i as f32 / 64.;
            let z = 121. * u;
            let c = with_alpha(glow, 0.03 + self.random() * 0.17);
            self.curve(
                c,
                with_alpha(dark, 0.35),
                1.8,
                [272. + z * 0.63, 320. - z * 0.49],
                &[[
                    331. + z,
                    103. + z * 1.7,
                    477. + z,
                    63. + z,
                    589. + z * 0.22,
                    95. + z * 0.44,
                ]],
            );
            let side = if i % 2 == 0 { 1. } else { -1. };
            let jitter = self.random() * 36.;
            self.curve(
                lock,
                dark,
                3. + u * 9.,
                [500. + side * 140., 133.],
                &[[
                    500. + side * (250. + jitter),
                    282.,
                    500. + side * (358. - z),
                    548. + jitter,
                    500. + side * (126. + jitter),
                    603.,
                ]],
            );
        }
    }
    /// Lay down seeded strokes sampled from the painted layer, never from an external image.
    pub fn bristles(&mut self, count: usize) {
        let source = self.target.clone();
        let w = source.width() as f32;
        let h = source.height() as f32;
        let s = w.min(h) / 1000.;
        for _ in 0..count {
            let x = self.random() * 1000.;
            let y = self.random() * 1000.;
            let px = ((w - s * 1000.) / 2. + x * s) as u32;
            let py = ((h - s * 1000.) / 2. + y * s) as u32;
            let Some(c) = source.pixel(px, py) else {
                continue;
            };
            let v = self.random() * 0.26 + 0.86;
            let col = [
                (c.red() as f32 * v) as u8,
                (c.green() as f32 * v) as u8,
                (c.blue() as f32 * v) as u8,
                72,
            ];
            let protection = if (300.0..700.0).contains(&x) && (280.0..560.0).contains(&y) {
                0.33
            } else {
                1.
            };
            let angle = (x * 0.021).sin() + (y * 0.015).cos() + self.random() * 0.42;
            let (dy, dx) = angle.sin_cos();
            let l = protection * (6. + self.random() * 22.);
            let width = 1. + self.random() * 5.;
            self.curve(
                col,
                col,
                width,
                [x - dx * l, y - dy * l],
                &[[x, y, x, y, x + dx * l, y + dy * l]],
            );
        }
    }
    /// Resamples the input underdrawing source to the output resolution and draws outlines and brush grain for the style.
    pub fn illustrate(&mut self, source: &Pixmap) {
        self.illustrate_masked(source, None);
    }
}
