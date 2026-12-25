use super::*;

impl Canvas<'_> {
    /// 밑그림 source에 전경이 흰색인 matte를 적용한다. 마스크가 없으면 왼쪽 위에서 배경을 찾는다.
    pub fn illustrate_masked(&mut self, source: &Pixmap, matte: Option<&Pixmap>) {
        self.illustrate_surfaces(source, matte, None);
    }

    /// 밑그림 source를 전경 마스크 matte로 분리하고 영역 지도 regions에 따라 재질별 색과 선을 선택한다.
    pub fn illustrate_surfaces(
        &mut self,
        source: &Pixmap,
        matte: Option<&Pixmap>,
        regions: Option<&Pixmap>,
    ) {
        self.illustrate_lit(source, matte, regions, None);
    }

    /// 밑그림 source에 전경 마스크 matte와 재질 지도 regions, 화면 공간 법선 normals를 적용해 화풍별 조명을 그린다.
    pub fn illustrate_lit(
        &mut self,
        source: &Pixmap,
        matte: Option<&Pixmap>,
        regions: Option<&Pixmap>,
        normals: Option<&Pixmap>,
    ) {
        self.illustrate_face(source, matte, regions, normals, None);
    }

    /// 밑그림 source와 전경 matte, 재질 regions, 법선 normals에 얼굴 지도 features를 더해 화풍별로 이목구비를 채색한다.
    pub fn illustrate_face(
        &mut self,
        source: &Pixmap,
        matte: Option<&Pixmap>,
        regions: Option<&Pixmap>,
        normals: Option<&Pixmap>,
        features: Option<&Pixmap>,
    ) {
        let brush_seed = self.seed;
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let mut layer = Pixmap::new(w as u32, h as u32).unwrap();
        layer.draw_pixmap(
            0,
            0,
            source.as_ref(),
            &PixmapPaint {
                quality: FilterQuality::Bilinear,
                ..Default::default()
            },
            Transform::from_scale(
                w as f32 / source.width() as f32,
                h as f32 / source.height() as f32,
            ),
            None,
        );
        let pixels = layer.pixels();
        let sample = |x: usize, y: usize| pixels[y.min(h - 1) * w + x.min(w - 1)];
        let luma = |x, y| {
            let p = sample(x, y);
            (p.red() as f32 * 0.29 + p.green() as f32 * 0.59 + p.blue() as f32 * 0.12) / 255.
        };
        let ink = matches!(self.finish, Finish::Ink);
        let poster = matches!(self.finish, Finish::Print);
        let wash = matches!(self.finish, Finish::Wash);
        let edge = |x: usize, y: usize, d: usize| {
            (
                luma(x + d, y) - luma(x.saturating_sub(d), y),
                luma(x, y + d) - luma(x, y.saturating_sub(d)),
            )
        };
        let scale = w.min(h) as f32 / 1000.;
        let mut background = vec![false; w * h];
        if let Some(mask) = matte {
            let mw = mask.width() as usize;
            let mh = mask.height() as usize;
            for (i, bg) in background.iter_mut().enumerate() {
                let mx = (2 * (i % w) + 1) * mw / (2 * w);
                let my = (2 * (i / w) + 1) * mh / (2 * h);
                *bg = mask.pixels()[my * mw + mx].red() < 128;
            }
        } else if regions.is_some() {
            for (i, bg) in background.iter_mut().enumerate() {
                *bg = Surface::sample(regions, i % w, i / w, w, h) == Surface::Unknown;
            }
        } else if ink || poster {
            let mut fringe = vec![(0usize, 0usize)];
            background[0] = true;
            while let Some((x, y)) = fringe.pop() {
                let a = sample(x, y);
                for (u, v) in [
                    (x.saturating_sub(1), y),
                    (x + 1, y),
                    (x, y.saturating_sub(1)),
                    (x, y + 1),
                ] {
                    if u >= w || v >= h || background[v * w + u] {
                        continue;
                    }
                    let b = sample(u, v);
                    if a.red()
                        .abs_diff(b.red())
                        .max(a.green().abs_diff(b.green()))
                        .max(a.blue().abs_diff(b.blue()))
                        <= 3
                    {
                        background[v * w + u] = true;
                        fringe.push((u, v));
                    }
                }
            }
        }
        let intensity =
            |c: Rgba| (0.29 * c[0] as f32 + 0.59 * c[1] as f32 + 0.12 * c[2] as f32) / 255.;
        let cloth = &self.colors.cloth[..3];
        let chroma = cloth.iter().max().unwrap() - cloth.iter().min().unwrap();
        let neutral = 1. - (chroma as f32 / 58.).min(1.);
        let contrast: [f32; 3] = std::array::from_fn(|i| {
            (self.colors.glow[i] as f32 - self.colors.cloth[i] as f32) / 255.
        });
        let opposition = Palette::opposition(self.colors.sky, self.colors.cloth);
        let split = contrast[0] * contrast[1] < -0.22;
        let cel = if split && (ink || poster) {
            regions.and_then(|map| CelFrame::read(map, w, h))
        } else {
            None
        };
        let tones = ToneField::new(&layer);
        let small = (scale * 1.5).round() as usize;
        let medium = (scale * 6.).round() as usize;
        let large = (scale * 24.).round() as usize;
        let oil = matches!(self.finish, Finish::Soft);
        let ground = intensity(self.colors.sky);
        let pastel = (1. - neutral) * ((ground - 0.59) * 4.5).clamp(0., 1.);
        let white = intensity(self.colors.skin).max(0.33);
        let black = intensity(self.colors.dark);
        for y in 0..h {
            for x in 0..w {
                let p = sample(x, y);
                let fine = tones.mean(x, y, small);
                let local = tones.mean(x, y, medium);
                let broad = tones.mean(x, y, large);
                let pigment = tones.brush(x, y, if wash { medium * 2 } else { medium });
                let detail = fine - local;
                let relief = local - broad;
                let v = if poster {
                    0.65 * pigment + 0.35 * local
                } else if ink {
                    pigment * 0.72 + fine * 0.28
                } else {
                    luma(x, y)
                };
                let (dx, dy) = edge(x, y, (scale * 2.5).max(1.) as usize);
                let mut c = [p.red(), p.green(), p.blue(), 255];
                if ink || poster {
                    let tone =
                        ((v + 0.45 * relief - black) / (white - black).max(0.15)).clamp(0., 1.);
                    let band = (tone * if ink { 5.8 } else { 3.8 }) as usize;
                    let light = mix(self.colors.skin, self.colors.glow, 0.38);
                    let tones = if ink {
                        [
                            self.colors.dark,
                            mix(self.colors.dark, self.colors.cloth, 0.27),
                            mix(self.colors.dark, self.colors.skin, 0.42),
                            self.colors.skin,
                            light,
                            self.colors.glow,
                            self.colors.glow,
                        ]
                    } else {
                        [
                            self.colors.dark,
                            mix(self.colors.dark, self.colors.skin, 0.44),
                            self.colors.skin,
                            self.colors.glow,
                            self.colors.glow,
                            self.colors.glow,
                            self.colors.glow,
                        ]
                    };
                    c = mix(tones[band.min(6)], c, if ink { 0.28 } else { 0.04 });
                    if split {
                        let reflected = (p.green() as f32 - p.red() as f32) * contrast[1];
                        let pigment = if reflected > 8. {
                            self.colors.glow
                        } else {
                            self.colors.cloth
                        };
                        let mid = if reflected.abs() < 20. {
                            mix(self.colors.skin, pigment, 0.26)
                        } else {
                            pigment
                        };
                        let coverage = if v < 0.135 {
                            0.04
                        } else if v < 0.225 {
                            0.31
                        } else if v < 0.34 {
                            0.67
                        } else {
                            1.
                        };
                        c = mix(
                            mix(self.colors.dark, mid, coverage),
                            [p.red(), p.green(), p.blue(), 255],
                            if ink { 0.22 } else { 0.06 },
                        );
                    } else if neutral > 0.65 {
                        let paper = self.colors.glow;
                        let coverage = if poster && tone > 0.43 {
                            1.
                        } else if tone < 0.31 {
                            0.
                        } else if tone < 0.40 {
                            0.32
                        } else if tone < 0.53 {
                            0.74
                        } else {
                            1.
                        };
                        c = mix(
                            mix(self.colors.dark, paper, coverage),
                            c,
                            if ink { 0.19 } else { 0.025 },
                        );
                    }
                    if background[y * w + x] {
                        let u = x as f32 / w as f32;
                        let t = y as f32 / h as f32;

                        c = if neutral > 0.65 {
                            self.colors.glow
                        } else if split {
                            self.colors.ribbon(u, t, ink)
                        } else if ink {
                            self.colors.ink_ground(u, t, ground)
                        } else {
                            self.colors.poster_ground(u, t, ground)
                        };
                    } else if poster {
                        c = mix(
                            c,
                            self.colors.dark,
                            ((dx.hypot(dy) - 0.073) * 3.2).clamp(0., 1.),
                        );
                    }
                    if !background[y * w + x] && v < 0.35 {
                        let highlight = ((detail * 1.9 + relief * 0.56 - 0.036) * 7.).clamp(0., 1.);
                        let pigment = if split && p.red() > p.green() {
                            self.colors.cloth
                        } else {
                            self.colors.glow
                        };
                        c = mix(
                            c,
                            pigment,
                            if ink {
                                highlight * 0.64
                            } else if highlight > 0.48 {
                                0.69
                            } else {
                                0.
                            },
                        );
                    }
                    if ink {
                        let outline = ((-detail * 1.5 - relief * 0.19 - 0.014) * 12.).clamp(0., 1.);
                        c = mix(c, self.colors.dark, outline);
                        let stripe = (x as f32
                            + y as f32 * 0.64
                            + 4. * (y as f32 * 0.028).sin()
                            + local * 15.)
                            / scale;
                        if !background[y * w + x]
                            && tone > 0.12
                            && tone < 0.60
                            && stripe.rem_euclid(7.) < 1.45
                        {
                            c = mix(c, self.colors.dark, 0.57);
                        }
                        c = mix(
                            c,
                            self.colors.dark,
                            ((dx.hypot(dy) - 0.052) * 6.).clamp(0., 1.),
                        );
                    }
                } else {
                    if split {
                        let u = x as f32 / w as f32;
                        let balance =
                            (0.5 + (u - 0.5) * 1.6 + (p.green() as f32 - p.red() as f32) / 320.)
                                .clamp(0., 1.);
                        let pigment = mix(self.colors.cloth, self.colors.glow, balance);
                        let binder = if background[y * w + x] {
                            if wash { 0.42 } else { 0.15 }
                        } else {
                            0.065 * v.sqrt()
                        };
                        c = mix(c, pigment, if wash { binder } else { binder * 0.60 });
                    }
                    let contrast = if background[y * w + x] {
                        0.
                    } else {
                        (relief * 0.16
                            + detail * 0.13
                            + (pigment - v) * if wash { 0.54 } else { 0.39 })
                        .clamp(-0.15, 0.15)
                    };
                    let sat = if split { 1.19 } else { 1.02 };
                    let gray = intensity(c) * 255.;
                    for channel in &mut c[..3] {
                        let color = gray + (*channel as f32 - gray) * sat;
                        *channel = ((color - 115.) * if wash { 1.03 } else { 1.08 }
                            + 255. * contrast
                            + if wash { 134. } else { 119. })
                            as u8;
                    }
                }
                let surface = Surface::sample(regions, x, y, w, h);
                if !background[y * w + x] {
                    let pigment = if split && p.red() > p.green() {
                        self.colors.cloth
                    } else {
                        self.colors.glow
                    };
                    if poster || ink {
                        let ridge = (detail * 1.45 + relief * 0.45).clamp(-0.25, 0.25);
                        let interior = match surface {
                            Surface::Skin if neutral > 0.65 => {
                                let light = if poster { 1. } else { 0.94 };
                                let opacity = if v < 0.24
                                    || ridge < -0.155
                                    || (p.red() as i16 - p.green() as i16 > 49
                                        && p.green() < 93
                                        && relief < -0.028)
                                {
                                    0.04
                                } else if v < 0.32 && ridge < -0.019 {
                                    0.31
                                } else if !poster && v < 0.46 {
                                    0.60
                                } else {
                                    light
                                };
                                mix(self.colors.dark, self.colors.glow, opacity)
                            }
                            Surface::Skin if split => {
                                let light = if p.green() as i16 - p.red() as i16 > 24 {
                                    self.colors.glow
                                } else {
                                    self.colors.cloth
                                };
                                let value = v + ridge * 0.52;
                                let amount = if value < 0.145 {
                                    0.08
                                } else if value < 0.285 {
                                    0.38
                                } else if value < 0.41 {
                                    0.69
                                } else {
                                    0.96
                                };
                                mix(self.colors.dark, light, amount)
                            }
                            Surface::Knit => {
                                let fabric = if split { pigment } else { self.colors.cloth };
                                let amount = if v > 0.31 {
                                    0.82
                                } else if v > 0.175 {
                                    0.46
                                } else if ridge > 0.008 {
                                    0.24
                                } else {
                                    0.04
                                };
                                mix(self.colors.dark, fabric, amount)
                            }
                            Surface::Hair => {
                                let shine = if ridge > 0.045 {
                                    0.68
                                } else if ridge > 0.02 && ink {
                                    0.35
                                } else if v > 0.22 {
                                    0.22
                                } else {
                                    0.
                                };
                                mix(self.colors.dark, pigment, shine)
                            }
                            Surface::Eye => mix(
                                self.colors.dark,
                                self.colors.glow,
                                if v > 0.32 { 0.91 } else { 0.06 },
                            ),
                            _ => c,
                        };
                        c = mix(c, interior, if ink { 0.64 } else { 0.88 });
                    } else if surface == Surface::Eye {
                        c = mix(c, [p.red(), p.green(), p.blue(), 255], 0.55);
                    } else if surface == Surface::Skin && split {
                        let blend =
                            (0.5 + (p.green() as f32 - p.red() as f32) / 155.).clamp(0., 1.);
                        let light = mix(self.colors.cloth, self.colors.glow, blend);
                        c = mix(c, light, (0.07 + 0.13 * relief).clamp(0., 0.14));
                    }
                }
                if opposition > 0.
                    && !wash
                    && regions.is_some()
                    && (background[y * w + x]
                        || matches!(surface, Surface::Knit)
                        || ((poster || ink) && surface != Surface::Eye))
                {
                    let area = if background[y * w + x] {
                        Surface::Unknown
                    } else {
                        surface
                    };
                    let reversed = self
                        .colors
                        .reverse_key(area, v + relief * 0.25, self.finish);
                    c = mix(c, reversed, opposition);
                }
                if poster && split && !background[y * w + x] {
                    let radius = (2.4 * scale).max(1.) as usize;
                    if background[y * w + x.saturating_sub(radius)]
                        || background[y * w + (x + radius).min(w - 1)]
                        || background[y.saturating_sub(radius) * w + x]
                        || background[(y + radius).min(h - 1) * w + x]
                    {
                        c = self.colors.dark;
                    }
                }
                if oil {
                    let density = Palette::oil_density(broad, if split { 0.42 } else { ground });
                    let tooth = if surface == Surface::Skin {
                        let key = if split { 0.38 } else { ground };
                        let bounce = Palette::oil_skin(v, broad, key) - v;
                        (detail * 0.26 + relief * 0.13 + bounce).clamp(-0.115, 0.135)
                    } else {
                        (detail * 0.47 + relief * 0.26).clamp(-0.085, 0.085)
                    };
                    let gain = if split && surface == Surface::Skin {
                        0.65 + 0.67 * broad
                    } else if split && background[y * w + x] {
                        0.75
                    } else if split && surface == Surface::Knit {
                        0.79
                    } else {
                        density
                    };
                    if split && surface == Surface::Skin {
                        let left = (p.red() as f32 - p.green() as f32).max(0.) / 255.;
                        let right = (p.green() as f32 - p.red() as f32).max(0.) / 255.;
                        c[1] = (c[1] as f32 * (1. - left * 0.83)) as u8;
                        c[2] = (c[2] as f32 * (1. - left * 0.48)) as u8;
                        c[0] = (c[0] as f32 * (1. - right * 0.64)) as u8;
                    }
                    if surface == Surface::Skin {
                        c = Palette::oil_glaze(c, broad, split);
                        c = self.colors.skin_pigment(c, broad, ground, split);
                    }
                    if split && (background[y * w + x] || surface == Surface::Hair) {
                        c[1] = (c[1] as f32 * 0.84) as u8;
                        c[2] = (c[2] as f32 * 0.83) as u8;
                    }
                    let depth = if surface == Surface::Eye { 0.32 } else { 1. };
                    for channel in &mut c[..3] {
                        *channel = (*channel as f32 * gain + 255. * tooth * depth) as u8;
                    }
                }
                if let Some(plane) = Plane::read(normals, x, y, w, h) {
                    let side = plane.side();
                    let value = plane.value();
                    let rim = (1. - plane.z).clamp(0., 1.);
                    let tint = mix(self.colors.cloth, self.colors.glow, side);
                    if surface == Surface::Skin && (ink || poster) {
                        let shade = if split {
                            0.26 * local + 0.29 * value + 0.45 * broad
                        } else {
                            0.42 * local + 0.32 * value + 0.26 * broad
                        };
                        if split {
                            if let Some(frame) = &cel {
                                let paint = frame.light(x, y, side, shade, &self.colors, ink);
                                c = mix(c, paint, if ink { 0.94 } else { 0.99 });
                            } else {
                                let tone = if shade < 0.16 {
                                    0.14
                                } else if shade < 0.33 {
                                    0.45
                                } else if shade < 0.48 {
                                    0.76
                                } else {
                                    1.
                                };
                                let incident = 0.50 * side
                                    + 0.50
                                        * (0.5 + (p.green() as f32 - p.red() as f32) / 230.)
                                            .clamp(0., 1.);
                                let highlight = if incident > 0.84 {
                                    self.colors.glow
                                } else if incident > 0.61 {
                                    mix(self.colors.cloth, self.colors.glow, 0.38)
                                } else {
                                    self.colors.cloth
                                };
                                let paint = mix(self.colors.dark, highlight, tone);
                                c = mix(c, paint, if ink { 0.89 } else { 0.98 });
                            }
                        } else if neutral > 0.65 && poster {
                            let pigment = p.red() as i16 - p.green() as i16;
                            let shadow = local < 0.225
                                || (pigment > 46
                                    && p.green() < 119
                                    && pigment * 3 > 10 * (p.green() as i16 - p.blue() as i16))
                                || (shade < 0.24 && relief < 0.012)
                                || (value < 0.18 && relief < -0.043 && local < 0.33);
                            c = if shadow {
                                self.colors.dark
                            } else {
                                self.colors.glow
                            };
                        }
                    } else if surface == Surface::Knit && split {
                        let ridge = (0.45 - plane.y * 0.65).clamp(0., 1.);
                        let light = if poster || ink {
                            if rim > 0.52 && ridge > 0.27 {
                                0.88
                            } else if rim > 0.17 && ridge > 0.55 {
                                0.42
                            } else {
                                0.
                            }
                        } else {
                            (rim * 0.49 + 0.084) * ridge
                        };
                        c = mix(c, tint, if poster || ink { light * 0.52 } else { light });
                    } else if surface == Surface::Skin && (oil || wash) {
                        if split {
                            c = mix(c, tint, (rim * 0.34 + 0.027) * value.sqrt());
                        }
                        if split {
                            let center = plane.z.max(0.).powi(2);
                            let l = 255. * intensity(c);
                            let flesh = [(l * 1.29) as u8, (l * 0.91) as u8, (l * 0.79) as u8, 255];
                            c = mix(c, flesh, center * if oil { 0.47 } else { 0.32 });
                        }
                        let factor = 0.79 + value * 0.39;
                        if oil {
                            if split {
                                let [left, right] = plane.crosslight(local);
                                let lamp = mix(
                                    self.colors.cloth,
                                    self.colors.glow,
                                    right / (left + right).max(0.001),
                                );
                                c = mix(c, lamp, 0.21 * (left + right));
                            }
                            c = Palette::oil_shadow(c, local, rim, split);
                            let shadow = (0.33 - fine).clamp(0., 0.19);
                            let shade = plane.oil_facet(local, broad)
                                - (if split { 0.60 } else { 0.37 }) * shadow;
                            for channel in &mut c[..3] {
                                *channel = (*channel as f32 + 255. * shade) as u8;
                            }
                        }
                        for channel in &mut c[..3] {
                            *channel = (*channel as f32 * factor) as u8;
                        }
                    }
                }
                if surface == Surface::Skin && features.is_some() {
                    let [lips, orbit, nose] = facial_masks(features, x, y, w, h);
                    if poster && neutral > 0.65 {
                        if lips > 0.61 || (nose > 0.4 && local < 0.33) {
                            c = self.colors.dark;
                        } else if lips > 0.09 {
                            c = self.colors.glow;
                        }
                    } else if ink || poster {
                        if !split && lips > 0.42 {
                            let pigment = self.colors.skin;
                            c = mix(
                                self.colors.dark,
                                pigment,
                                if local > 0.27 { 0.54 } else { 0.09 },
                            );
                        }
                        if nose > 0.51 && local < 0.25 {
                            c = self.colors.dark;
                        }
                    } else {
                        let chroma = if split {
                            [181, 58, 94, 255]
                        } else {
                            mix(self.colors.skin, self.colors.dark, 0.31)
                        };
                        let pigment = mix(self.colors.dark, chroma, (local * 1.87).clamp(0., 1.));
                        c = mix(c, pigment, lips * if oil { 0.31 } else { 0.38 });
                        let bounce = mix(self.colors.skin, self.colors.glow, 0.16);
                        c = mix(c, bounce, orbit * (0.47 - local).clamp(0., 0.35) * 0.21);
                        c = mix(
                            c,
                            self.colors.dark,
                            nose * (0.43 - local).clamp(0., if oil { 0.09 } else { 0.32 }),
                        );
                    }
                }
                if neutral > 0. {
                    let mut l = 255. * intensity(c);
                    let mut warm = 0.06;
                    if wash || oil {
                        if background[y * w + x] {
                            l *= if wash { 0.93 } else { 1.026 };
                        } else if oil && surface == Surface::Knit {
                            l *= 0.89;
                        } else if surface == Surface::Skin {
                            l = 0.96 * l + 0.04 * 145.;
                            if oil {
                                let light = Plane::read(normals, x, y, w, h)
                                    .map_or(0.5, |plane| 1. - plane.side());
                                l = Palette::grisaille(l, light);
                            }
                        }
                        warm = if wash { 0.095 } else { 0.078 };
                    }
                    c = mix(
                        c,
                        [
                            (l * (1. + warm)) as u8,
                            l as u8,
                            (l * (1. - warm * 1.5)) as u8,
                            255,
                        ],
                        neutral,
                    );
                }
                self.target.data_mut()[(y * w + x) * 4..(y * w + x + 1) * 4].copy_from_slice(&c);
            }
        }
        if poster {
            self.clean_bands();
            if neutral > 0.65 && normals.is_some() {
                self.stencil(scale, regions);
                for (i, p) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
                    if Surface::sample(regions, i % w, i / w, w, h) == Surface::Knit && p[0] < 100 {
                        let tone = tones.mean(i % w, i / w, medium);
                        let valley = tone - tones.mean(i % w, i / w, large);
                        let gain = 1.18 - ((-valley - 0.018) * 57.).clamp(0., 1.) * 0.31;
                        for channel in &mut p[..3] {
                            *channel = (*channel as f32 * gain) as u8;
                        }
                    }
                }
                if let Some(map) = features {
                    self.ink_nose(map);
                }
            } else {
                self.accents(&tones, &background, if split { regions } else { None });
                if split {
                    self.clean_bands();
                }
            }
            if let Some(map) = regions {
                if split {
                    self.print_hair(map);
                }
                if neutral <= 0.65 || ink {
                    if let Some(face) = features {
                        self.print_skin(map, face);
                    }
                }
                if let Some(frame) = &cel {
                    self.cel_accents(frame, map, &tones);
                }
                self.ink_knit(map, neutral, split);
                self.silhouette(map, neutral);
            }
            self.ink_eyes(&layer, regions, &tones);
            if split {
                if let Some(face) = features {
                    self.split_nose(face);
                }
            }
            self.ink_lips(features, neutral);
            if neutral <= 0.65 {
                if let Some(map) = regions {
                    self.locks(&tones, map);
                }
            }
            return;
        }
        let base = self.target.clone();
        let count = if ink {
            13000
        } else if wash {
            54000
        } else {
            40000
        };
        let count = (count as f32 * scale.min(1.).powi(2)).ceil() as usize;
        for step in 0..count {
            if oil {
                self.seed = Self::stroke_seed(brush_seed, step);
            }
            let x = (self.random() * w as f32) as usize;
            let y = (self.random() * h as f32) as usize;
            let surface = Surface::sample(regions, x, y, w, h);
            if surface == Surface::Eye {
                continue;
            }
            let broad_stroke = !ink && step < count * 2 / 5;
            let (gx, gy) = edge(
                x,
                y,
                if broad_stroke {
                    large.max(1)
                } else {
                    medium.max(1)
                },
            );
            if broad_stroke
                && (gx.hypot(gy) > 0.17 || (luma(x, y) - tones.mean(x, y, large)).abs() > 0.071)
            {
                continue;
            }
            let g = gx.hypot(gy);
            if ink && g < 0.1 {
                continue;
            }
            let angle = if (oil || wash) && background[y * w + x] {
                let u = x as f32 / w as f32;
                let v = y as f32 / h as f32;
                -0.93 + 0.27 * (u * 18. + v * 12.).sin() + 0.24 * (u * 37. - v * 23.).cos()
            } else if g > 0.027 {
                gy.atan2(gx) + std::f32::consts::FRAC_PI_2
            } else {
                (x as f32 * 0.023).sin() + (y as f32 * 0.012).cos()
            };
            let angle = if oil && g < 0.085 && matches!(surface, Surface::Skin | Surface::Knit) {
                Plane::read(normals, x, y, w, h).map_or(angle, |plane| plane.flow(angle))
            } else {
                angle
            };
            let (dy, dx) = (angle + (self.random() - 0.5) * 0.45).sin_cos();
            let p = base.pixels()[y.min(h - 1) * w + x.min(w - 1)];
            let gain = 1.
                + (self.random() - 0.5)
                    * if oil && background[y * w + x] {
                        if split { 0.39 } else { 0.16 }
                    } else if oil && surface == Surface::Skin {
                        if split { 0.31 } else { 0.105 }
                    } else if wash || oil {
                        0.26
                    } else {
                        0.14
                    };
            let color = if ink {
                with_alpha(self.colors.dark, 0.61)
            } else {
                [
                    (p.red() as f32 * gain) as u8,
                    (p.green() as f32 * gain) as u8,
                    (p.blue() as f32 * gain) as u8,
                    if wash {
                        112
                    } else if g > 0.07 {
                        32
                    } else {
                        76
                    },
                ]
            };
            let stroke = if broad_stroke {
                62.
            } else if wash {
                27.
            } else if ink {
                10.
            } else {
                18.
            };
            let length = (4. + self.random() * stroke) / (1. + g * if wash { 9. } else { 4. });
            let color = if wash {
                let accent = if self.random() < 0.50 {
                    self.colors.glow
                } else {
                    self.colors.cloth
                };
                let mut tint = mix(color, accent, self.random() * 0.19);
                tint[3] = if g > 0.09 { 48 } else { 126 };
                tint
            } else {
                color
            };
            let color = if oil && split && surface == Surface::Skin {
                let side = Plane::read(normals, x, y, w, h).map_or(0.5, |plane| plane.side());
                let pigment = mix(self.colors.cloth, self.colors.glow, side);
                let weight = (gain - 1.).max(0.) * (0.62 + (side - 0.5).abs());
                let mut stroke = mix(color, pigment, weight);
                stroke[3] = color[3];
                stroke
            } else {
                color
            };
            let width = if broad_stroke {
                (6. + self.random() * 16.) / (1. + g * 7.)
            } else if ink {
                1.1
            } else {
                (1. + self.random() * if wash { 12. } else { 6. }) / (1. + g * 4.)
            };
            let impasto = (oil || wash)
                && !broad_stroke
                && step % 3 == 0
                && g < 0.16
                && matches!(surface, Surface::Skin | Surface::Knit | Surface::Unknown)
                && [-1., -0.5, 0.5, 1.].into_iter().all(|t| {
                    let distance = t * scale * length * 2.7;
                    let u = (x as f32 + dx * distance).clamp(0., (w - 1) as f32) as usize;
                    let v = (y as f32 + dy * distance).clamp(0., (h - 1) as f32) as usize;
                    Surface::sample(regions, u, v, w, h) == surface
                });
            let (width, length, color) = if impasto {
                let cheek = surface == Surface::Skin;
                let warm = (dx * dy + 0.5).clamp(0., 1.);
                let accent = if split {
                    mix(
                        self.colors.cloth,
                        self.colors.glow,
                        (x as f32 / w as f32 * 2. - 0.5).clamp(0., 1.),
                    )
                } else {
                    mix(self.colors.dark, self.colors.glow, warm)
                };
                let mut paint = mix(
                    color,
                    accent,
                    if cheek {
                        0.08
                    } else {
                        0.135
                            + (if cheek || surface == Surface::Knit {
                                0.04
                            } else {
                                0.145
                            }) * (1. - neutral)
                    },
                );
                paint[3] = if cheek { 103 } else { 142 };
                let span = if cheek {
                    1.32
                } else if wash {
                    1.95
                } else {
                    2.65
                };
                (width * span, length * span, paint)
            } else {
                (width, length, color)
            };
            let mut color = color;
            if (oil || wash) && surface == Surface::Skin {
                let zones = facial_masks(features, x, y, w, h);
                let weight = Palette::glaze_weight(zones, g);
                color[3] = (color[3] as f32 * weight) as u8;
                if broad_stroke && weight < 0.73 {
                    continue;
                }
            }
            let x = (x as f32 - w as f32 / 2.) / scale + 500.;
            let y = (y as f32 - h as f32 / 2.) / scale + 500.;
            if !ink && g < 0.085 && self.random() < 0.36 {
                let bend = (self.random() - 0.5) * width * 2.;
                for k in 0..4 {
                    let offset = (k as f32 - 1.5) * width * 0.42;
                    let u = x - dy * offset;
                    let v = y + dx * offset;
                    let half = length * (0.88 + self.random() * 0.6);
                    let pigment = if k == 0 {
                        self.colors.glow
                    } else {
                        self.colors.dark
                    };
                    let mut strand = mix(
                        color,
                        pigment,
                        if wash {
                            0.23
                        } else if oil {
                            0.145
                        } else {
                            0.08
                        },
                    );
                    strand[3] = 104;
                    self.curve(
                        strand,
                        with_alpha(strand, 0.04),
                        0.83,
                        [u - dx * half, v - dy * half],
                        &[[
                            u - dy * bend,
                            v + dx * bend,
                            u + dx * half * 0.65,
                            v + dy * half * 0.65,
                            u + dx * half,
                            v + dy * half,
                        ]],
                    );
                }
            }
            if oil && width > 2.5 && g < 0.12 {
                let tilt = if dx - dy > 0. { 1. } else { -1. };
                for side in [-tilt, tilt] {
                    let u = x - dy * width * side * 0.5;
                    let v = y + dx * width * side * 0.5;
                    let rim = mix(
                        color,
                        if side == tilt {
                            self.colors.glow
                        } else {
                            self.colors.dark
                        },
                        0.29,
                    );
                    self.curve(
                        with_alpha(rim, 0.34),
                        with_alpha(rim, 0.04),
                        0.88,
                        [u - dx * length, v - dy * length],
                        &[[u, v, u, v, u + dx * length, v + dy * length]],
                    );
                }
            }
            self.curve(
                color,
                with_alpha(color, 0.06),
                width,
                [x - dx * length, y - dy * length],
                &[[x, y, x, y, x + dx * length, y + dy * length]],
            );
        }
        if wash {
            self.wash_ground(&background, scale, split);
        }
        if oil || wash {
            if let Some(map) = regions {
                self.contour_paint(&tones, map, split);
            }
            if let Some(map) = features {
                for (i, pixel) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
                    let (x, y) = (i % w, i / w);
                    let surface = Surface::sample(regions, x, y, w, h);
                    if surface == Surface::Knit && oil {
                        let rib = tones.mean(x, y, small) - tones.mean(x, y, medium);
                        let fold = tones.mean(x, y, medium) - tones.mean(x, y, large);
                        let sample = layer.pixels()[i];
                        let wool = [sample.red(), sample.green(), sample.blue()];
                        let stain = if split { 0.39 } else { 0.15 };
                        for c in 0..3 {
                            let yarn = wool[c] as f32 + 119. * rib + 77. * fold;
                            pixel[c] = (pixel[c] as f32 * (1. - stain) + stain * yarn) as u8;
                        }
                        continue;
                    }
                    if surface == Surface::Eye {
                        if oil {
                            let paint = Self::painted_eye(&base, regions, x, y, medium);
                            let source = layer.data()[4 * i..4 * i + 4].try_into().unwrap();
                            let top = (0..y)
                                .rev()
                                .take_while(|&v| {
                                    Surface::sample(regions, x, v, w, h) == Surface::Eye
                                })
                                .count();
                            let bottom = (y + 1..h)
                                .take_while(|&v| {
                                    Surface::sample(regions, x, v, w, h) == Surface::Eye
                                })
                                .count();
                            let depth = (top as f32 + 0.5) / (top + bottom + 1) as f32;
                            pixel.copy_from_slice(&Palette::cornea_glaze(paint, source, depth));
                        } else {
                            pixel.copy_from_slice(&base.data()[4 * i..4 * i + 4]);
                        }
                        continue;
                    }
                    if surface != Surface::Skin {
                        continue;
                    }
                    let zones = facial_masks(Some(map), x, y, w, h);
                    let relief = tones.mean(x, y, small) - tones.mean(x, y, medium * 2);
                    if oil {
                        let [lips, lid, nose] = zones;
                        let warmth = if split {
                            [1., 0.55, 0.51]
                        } else {
                            [1., 0.91, 0.78]
                        };
                        let offset = (scale * 3.).ceil() as usize;
                        let across = 0.5
                            * (tones.mean(x, y.saturating_sub(offset), 1)
                                + tones.mean(x, (y + offset).min(h - 1), 1));
                        let stroke = Palette::brow_stroke(lid, tones.mean(x, y, 1) - across);
                        let light = (lid * 0.37 + nose * 0.49 + lips * 0.15)
                            * (0.58 - tones.mean(x, y, medium)).clamp(0., 0.38);
                        for c in 0..3 {
                            pixel[c] =
                                (pixel[c] as f32 + light * warmth[c] * 137. + 254. * stroke) as u8;
                        }
                    }
                    let amount = Palette::detail_weight(zones, relief);
                    if amount == 0. {
                        continue;
                    }
                    let p = base.pixels()[i];
                    let pigment = [p.red(), p.green(), p.blue()];
                    for c in 0..3 {
                        let original = pixel[c] as f32;
                        let value = pigment[c] as f32 + 80. * relief;
                        pixel[c] = (original + (value - original) * amount) as u8;
                    }
                }
            }
            self.ink_eyes(&layer, regions, &tones);
        }
        if ink {
            self.accents(&tones, &background, if split { regions } else { None });
            if split {
                self.clean_bands();
                if let Some(map) = regions {
                    self.print_hair(map);
                }
            }
            if neutral > 0.65 && normals.is_some() {
                self.stencil(scale, regions);
                if let Some(face) = features {
                    self.ink_nose(face);
                }
            }
            if let Some(map) = regions {
                if neutral <= 0.65 {
                    if let Some(face) = features {
                        self.print_skin(map, face);
                    }
                }
                if let Some(frame) = &cel {
                    self.cel_accents(frame, map, &tones);
                }
                self.ink_knit(map, neutral, split);
                self.silhouette(map, neutral);
            }
            self.ink_eyes(&layer, regions, &tones);
            if split {
                if let Some(face) = features {
                    self.split_nose(face);
                }
            }
            self.ink_lips(features, neutral);
        }
        if let Some(map) = regions {
            self.locks(&tones, map);
            if (ink && !split) || oil {
                self.hair_glaze(&tones, map, split);
            }
            if oil {
                self.painted_knit(map, split);
                self.seed = Self::stroke_seed(brush_seed, count);
                self.oil_relief(map, normals, features, split);
                self.blend_skin(map, features, &tones, split);
                if let Some(face) = features {
                    self.soften_features(map, face);
                    self.paint_nose(face, map, normals, &tones, split);
                    self.lash_strokes(map);
                }
                self.seed = Self::stroke_seed(brush_seed, count + 1);
                self.facial_grain(map, &tones, split);
                self.oil_backlight(map, normals, &tones, split);
                self.pigment_edges(map, &tones);
            }
            if oil && (opposition > 0. || pastel > 0.) {
                for (i, pixel) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
                    let surface = Surface::sample(regions, i % w, i / w, w, h);
                    let (dye, amount) = if background[i] {
                        (self.colors.cloth, opposition * 0.94)
                    } else if surface == Surface::Knit {
                        (self.colors.sky, opposition * 0.83)
                    } else {
                        continue;
                    };
                    Palette::stain(pixel, dye, amount);
                    Palette::stain(pixel, self.colors.sky, pastel * 0.54);
                }
            }
            if oil || wash {
                self.loose_hair(map, split);
            }
        }
    }
}
