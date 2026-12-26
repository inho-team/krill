use super::*;

/// Groups the underdrawing, maps and measuring radius fitted to the screen size that strokes and surface finishing use.
pub(super) struct Underpaint<'a> {
    /// Color planes painted before the strokes
    pub(super) base: &'a Pixmap,
    /// Original underdrawing fitted to the output size
    pub(super) layer: &'a Pixmap,
    pub(super) regions: Option<&'a Pixmap>,
    pub(super) normals: Option<&'a Pixmap>,
    pub(super) features: Option<&'a Pixmap>,
    pub(super) tones: &'a ToneField,
    pub(super) background: &'a [bool],
    pub(super) brush_seed: u32,
    pub(super) count: usize,
    pub(super) scale: f32,
    pub(super) small: usize,
    pub(super) medium: usize,
    pub(super) large: usize,
    pub(super) neutral: f32,
    pub(super) split: bool,
}

impl Canvas<'_> {
    /// Lays down under.count brush marks that suit the style, following the brightness change edge and brightness luma of the underdrawing.
    pub(super) fn strokes(
        &mut self,
        under: &Underpaint,
        edge: impl Fn(usize, usize, usize) -> (f32, f32),
        luma: impl Fn(usize, usize) -> f32,
    ) {
        let &Underpaint {
            base,
            regions,
            normals,
            features,
            tones,
            background,
            brush_seed,
            count,
            scale,
            medium,
            large,
            neutral,
            split,
            ..
        } = under;
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let ink = matches!(self.finish, Finish::Ink);
        let wash = matches!(self.finish, Finish::Wash);
        let oil = matches!(self.finish, Finish::Soft);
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
    }

    /// With a face map, restores the knit yarn and the eye and skin details from the underdrawing after the strokes.
    pub(super) fn facial_surface(&mut self, under: &Underpaint) {
        let &Underpaint {
            base,
            layer,
            regions,
            tones,
            scale,
            small,
            medium,
            large,
            split,
            ..
        } = under;
        let Some(map) = under.features else {
            return;
        };
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let oil = matches!(self.finish, Finish::Soft);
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
                    let paint = Self::painted_eye(base, regions, x, y, medium);
                    let source = pixel_at(layer.data(), 4 * i);
                    let top = (0..y)
                        .rev()
                        .take_while(|&v| Surface::sample(regions, x, v, w, h) == Surface::Eye)
                        .count();
                    let bottom = (y + 1..h)
                        .take_while(|&v| Surface::sample(regions, x, v, w, h) == Surface::Eye)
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
                    pixel[c] = (pixel[c] as f32 + light * warmth[c] * 137. + 254. * stroke) as u8;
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
}
