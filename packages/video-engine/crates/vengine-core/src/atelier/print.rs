use super::*;

impl Canvas<'_> {
    /// Fills one- or two-pixel specks in the poster with the neighboring color closest to mid brightness.
    pub(super) fn clean_bands(&mut self) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        if w < 400 || h < 400 {
            return;
        }
        let source = self.target.clone();
        let pixels = source.pixels();
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let i = x + y * w;
                let mut samples = [
                    i - w - 1,
                    i - w,
                    i - w + 1,
                    i - 1,
                    i,
                    i + 1,
                    i + w - 1,
                    i + w,
                    i + w + 1,
                ];
                let value = |index: usize| {
                    let p = pixels[index];
                    p.red() as u16 + 2 * p.green() as u16 + p.blue() as u16
                };
                let center = value(i);
                if samples
                    .iter()
                    .filter(|&&j| value(j).abs_diff(center) < 46)
                    .take(5)
                    .count()
                    == 5
                {
                    continue;
                }
                samples.sort_unstable_by_key(|&j| value(j));
                let j = samples[4] * 4;
                self.target.data_mut()[i * 4..i * 4 + 4].copy_from_slice(&source.data()[j..j + 4]);
            }
        }
    }

    /// Cleans edges with paper and ink colors and removes small blots according to scale and the material map regions.
    pub(super) fn stencil(&mut self, scale: f32, regions: Option<&Pixmap>) {
        let field = ToneField::new(self.target);
        let w = self.target.width() as usize;
        let dark = self.colors.dark;
        let paper = self.colors.glow;
        let h = self.target.height() as usize;
        let radius = (scale * 5.8).round().max(1.) as usize;
        for (i, pixel) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
            let (x, y) = (i % w, i / w);
            let surface = Surface::sample(regions, x, y, w, h);
            let outline = matches!(surface, Surface::Unknown | Surface::Hair | Surface::Knit);
            let v = if outline {
                (field.mean(x, y, 2 * radius)
                    + field.mean(x, y, 3 * radius)
                    + field.mean(x, y, 4 * radius))
                    / 3.
            } else {
                field.mean(x, y, radius)
            };
            let coverage = if matches!(self.finish, Finish::Ink) {
                if outline {
                    ((v - 0.56) * 9. + 0.5).clamp(0., 1.)
                } else if v < 0.29 {
                    0.04
                } else if v < 0.38 {
                    0.84
                } else if v < 0.48 {
                    0.98
                } else {
                    1.
                }
            } else {
                ((v - 0.54) * if outline { 18. } else { 8. } + 0.5).clamp(0., 1.)
            };
            pixel.copy_from_slice(&mix(dark, paper, coverage));
        }
        let smooth = ToneField::new(self.target);
        let fine = (scale * 2.1).round().max(1.) as usize;
        for (i, pixel) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
            let (x, y) = (i % w, i / w);
            if Surface::sample(regions, x, y, w, h) == Surface::Knit {
                continue;
            }
            if Surface::sample(regions, x, y, w, h) == Surface::Detail
                && smooth.mean(x, y, fine) < 0.40
            {
                pixel.copy_from_slice(&dark);
                continue;
            }
            let local = smooth.mean(x, y, fine);
            let wide = smooth.mean(x, y, fine * 3);
            let coverage = if wide > 0.78 && local > 0.58 {
                1.
            } else if wide < 0.3 && local < 0.47 {
                0.
            } else {
                ((local - 0.50) * 5. + 0.5).clamp(0., 1.)
            };
            pixel.copy_from_slice(&mix(dark, paper, coverage));
        }
    }

    /// Measures the share of hair area in the material map and cleans up the outlines used for flat color printing.
    pub(super) fn print_hair(&mut self, map: &Pixmap) {
        let mut mask = self.target.clone();
        let w = mask.width() as usize;
        let h = mask.height() as usize;
        for (i, pixel) in mask.data_mut().chunks_exact_mut(4).enumerate() {
            let fiber = Surface::sample(Some(map), i % w, i / w, w, h) == Surface::Hair;
            pixel[..3].fill(if fiber { 255 } else { 0 });
        }
        let field = ToneField::new(&mask);
        let r = (w.min(h) / 88).max(1);
        for (i, pixel) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
            let (x, y) = (i % w, i / w);
            let coverage = 0.6 * field.mean(x, y, r) + 0.4 * field.mean(x, y, 2 * r);
            let surface = Surface::sample(Some(map), x, y, w, h);
            if coverage == 0. && surface != Surface::Hair {
                continue;
            }
            let amount = ((coverage - 0.265) * 12.).clamp(0., 1.);
            if matches!(surface, Surface::Hair | Surface::Unknown) || amount > 0. {
                let base = if matches!(self.finish, Finish::Print)
                    && matches!(surface, Surface::Hair | Surface::Unknown)
                {
                    self.colors
                        .ribbon(x as f32 / w as f32, y as f32 / h as f32, false)
                } else {
                    [pixel[0], pixel[1], pixel[2], 255]
                };
                pixel.copy_from_slice(&mix(base, self.colors.dark, amount));
            }
        }
    }

    /// Picks the light-dark edges of the ears and nose bridge from the underdrawing tones, fitted to the face proportions frame and the material map.
    pub(super) fn cel_accents(&mut self, frame: &CelFrame, map: &Pixmap, tones: &ToneField) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let radius = (frame.span * 0.052).max(2.) as usize;
        let ink = matches!(self.finish, Finish::Ink);
        for (i, pixel) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
            let (x, y) = (i % w, i / w);
            let u = (x as f32 - frame.center) / frame.span;
            let v = (y as f32 - frame.eye) / frame.height;
            let temple = u.abs() > 0.623 && (-0.08..0.52).contains(&v);
            let bridge = u.abs() < 0.184 && (0.02..0.436).contains(&v);
            if !(temple || bridge) || Surface::sample(Some(map), x, y, w, h) != Surface::Skin {
                continue;
            }
            let local = tones.mean(x, y, (radius / 6).max(1));
            let light = local - tones.mean(x, y, radius);
            let value = if temple {
                light + 0.32 * (local - 0.37)
            } else {
                light
            };
            let base = [pixel[0], pixel[1], pixel[2], 255];
            let target = if value < -0.115 {
                self.colors.dark
            } else if value > 0.088 {
                mix(self.colors.glow, self.colors.skin, 0.54)
            } else {
                continue;
            };
            let amount = if value < 0. {
                if ink { 0.86 } else { 0.62 }
            } else if ink {
                0.29
            } else {
                0.43
            };
            let falloff = if temple {
                ((u.abs() - 0.623) * 13.).clamp(0., 1.)
            } else {
                ((0.184 - u.abs()) * 15.).clamp(0., 1.)
            };
            pixel.copy_from_slice(&mix(base, target, amount * falloff));
        }
    }

    /// Finds the neck and shoulder boundary in the material map and colors the knit by the gray share neutral and whether both side lights (split) are on.
    pub(super) fn ink_knit(&mut self, map: &Pixmap, neutral: f32, split: bool) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let mut rows = vec![(w, 0usize); h];
        let mut hem = vec![h; w];
        for (y, row) in rows.iter_mut().enumerate() {
            for (x, edge) in hem.iter_mut().enumerate() {
                if Surface::sample(Some(map), x, y, w, h) == Surface::Knit {
                    *edge = (*edge).min(y);
                    row.0 = row.0.min(x);
                    row.1 = row.1.max(x);
                }
            }
        }
        let Some(top) = rows.iter().position(|&(l, r)| r > l) else {
            return;
        };
        let middle = (top + w.min(h) / 10).min(h - 1);
        let (l, r) = rows[middle];
        if r <= l + w / 10 {
            return;
        }
        let width = (r - l) as f32;
        let mid = (r + l) as f32 / 2.;
        let Some(bottom) =
            (middle..h).find(|&y| rows[y].1.saturating_sub(rows[y].0) as f32 > 1.28 * width)
        else {
            return;
        };
        let sample = |x: usize| {
            let radius = (width * 0.06) as usize;
            let heights = &hem[x.saturating_sub(radius)..=(x + radius).min(w - 1)];
            *heights.iter().min().unwrap_or(&top) as f32
        };
        let tilt = ((sample(l) - sample(r)) / width).clamp(-0.3, 0.3);
        let height = (bottom - top) as f32;
        let dark = self.colors.dark;
        let print = matches!(self.finish, Finish::Print);
        let monochrome = print && neutral > 0.65;
        let reverse = Palette::opposition(self.colors.sky, self.colors.cloth);
        let dye = mix(self.colors.cloth, self.colors.sky, reverse);
        for (y, &(first, last)) in rows.iter().enumerate().skip(top) {
            if first > last {
                continue;
            }
            for (x, &hem_y) in hem.iter().enumerate().take(last + 1).skip(first) {
                if Surface::sample(Some(map), x, y, w, h) != Surface::Knit {
                    continue;
                }
                let u = (x as f32 - mid) * 2. / width;
                let v = (y - top) as f32 / height;
                let sag = if split { 0.39 } else { 0.28 };
                let fold = v - sag * (1. - u * u) + 0.85 * tilt * u;
                let collar = if split {
                    fold < 1.01 && v < 1.23 && u.abs() < 1.16 - 0.08 * (fold * 7.).sin()
                } else {
                    u.abs() < 1.12 && fold < 1.01 && v < 1.27
                };
                let side = (0.5 + u * 0.5).clamp(0., 1.);
                let source = self.target.pixels()[y * w + x];
                let base = [source.red(), source.green(), source.blue(), 255];
                let seam = (fold - 0.54).abs() < 0.045 || (fold - 0.91).abs() < 0.035;
                let cloth = if monochrome {
                    let shade = if seam && collar { 0.007 } else { 0.037 };
                    mix(dark, self.colors.glow, shade)
                } else if !print && neutral > 0.65 {
                    let arm = u.abs();
                    let depth = y.saturating_sub(bottom) as f32 / width;
                    let crease = (arm - 1.21 - 1.52 * depth + 1.38 * depth * depth).abs();
                    let band = (u - depth * 2.48 + 0.87 - 1.27 * depth * depth).abs();
                    let light = if collar {
                        if fold < 0.7 && u < 0.5 { 0.195 } else { 0.086 }
                    } else if crease < 0.038 + depth * 0.27
                        || band < depth * 0.32
                        || (arm - 2.06 + depth * 0.62).abs() < depth * 0.25
                    {
                        0.012
                    } else if depth > 0.38 - arm * 0.20 + 0.05 * (u * 4.).sin() {
                        0.156
                    } else {
                        0.062
                    };
                    mix(dark, self.colors.glow, light)
                } else if split {
                    let accent = mix(
                        self.colors.cloth,
                        self.colors.glow,
                        side.powf(if print { 2.3 } else { 0.82 }),
                    );
                    let ground = if print {
                        dark
                    } else {
                        mix(dark, [0, 0, 0, 255], 0.86)
                    };
                    if collar {
                        let light = Palette::ribbed_collar(u, fold, !print);
                        mix(ground, accent, light)
                    } else {
                        let arm = u.abs();
                        let depth = (y as f32 - bottom as f32) / width;
                        let edge = y.saturating_sub(hem_y) as f32 / width;
                        let arc = v - 1.12 - 0.53 * (1. - (u * 0.95).powi(2)).max(0.) + 0.11 * u;
                        let fall = (arm - 0.93).clamp(0., 1.);
                        let scallop = 0.26 * fall * (1. - fall) + 0.023;
                        let tip = (edge - 0.18 * (arm - 1.12)).abs();
                        let crease =
                            (arm - 1.38 + 1.9 * depth - 1.4 * depth.powi(2) + 0.13 * u).abs();
                        let ridge = (arc - 0.47 + 0.32 * u).abs();
                        let taper = ((arm - 0.75) * 2.5).clamp(0., 1.);
                        let light = if arm > 1.03 && edge < 0.034 {
                            0.93 * taper
                        } else if arm > 1.04 && edge < scallop {
                            0.21 * taper
                        } else if tip < 0.072 * (2.42 - arm) && arm > 1.28 {
                            0.52 * taper
                        } else if crease < (0.12 - 0.39 * (depth - 0.31).abs()).max(0.) {
                            0.013
                        } else if ridge < 0.26 * (1.17 - arm) && arc > 0.29 {
                            0.16
                        } else if arc.abs() < 0.15 * (1.37 - arm) {
                            0.22
                        } else if arc < 0.36 && arm < 1.34 {
                            0.014
                        } else if depth < 0.53 - 0.114 * arm && arm > 1.18 {
                            0.13 + 0.29 * Palette::pleat(u, edge)
                        } else {
                            0.073
                        };
                        mix(ground, accent, light)
                    }
                } else {
                    mix(base, dye, if print { 0.05 } else { 0.16 + 0.31 * neutral })
                };
                let mut color = if monochrome {
                    cloth
                } else {
                    mix(base, cloth, if split { 0.94 } else { 0.76 })
                };
                if collar && !monochrome && !split {
                    let phase = (u.clamp(-1., 1.).asin() * 67. + 0.9 * (fold * 5.).sin()).cos();
                    let shade = if seam {
                        0.87
                    } else if phase > 0.52 {
                        0.55
                    } else {
                        0.04
                    };
                    color = mix(color, dark, shade * if print { 0.38 } else { 1. });
                }
                self.target.data_mut()[4 * (y * w + x)..4 * (y * w + x + 1)]
                    .copy_from_slice(&color);
            }
        }
    }

    /// Blends the beard below the nostril wings of the face map features in the material map into the nearby skin color.
    pub(super) fn print_skin(&mut self, map: &Pixmap, features: &Pixmap) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let Some(top) = nostril_spans(features).iter().map(|span| span[1]).min() else {
            return;
        };
        let start = top * h / features.height() as usize;
        let step = (w.min(h) / 520).max(1);
        const RADIUS: usize = 3;
        const SAMPLES: usize = (2 * RADIUS + 1).pow(2);
        let radius = step * RADIUS;
        let source = self.target.clone();
        for y in start..(start + h / 4).min(h) {
            for x in 0..w {
                let surface = Surface::sample(Some(map), x, y, w, h);
                if !matches!(surface, Surface::Detail | Surface::Skin) {
                    continue;
                }
                let [lip, _, nose] = facial_masks(Some(features), x, y, w, h);
                if surface == Surface::Skin && lip.max(nose) > 0.24 {
                    continue;
                }
                let mut colors = [[0u8; SAMPLES]; 3];
                let mut count = 0;
                for j in (y.saturating_sub(radius)..=(y + radius).min(h - 1)).step_by(step) {
                    for i in (x.saturating_sub(radius)..=(x + radius).min(w - 1)).step_by(step) {
                        if Surface::sample(Some(map), i, j, w, h) != Surface::Skin {
                            continue;
                        }
                        let p = source.pixels()[j * w + i];
                        colors[0][count] = p.red();
                        colors[1][count] = p.green();
                        colors[2][count] = p.blue();
                        count += 1;
                    }
                }
                if count < 4 {
                    continue;
                }
                let offset = (y * w + x) * 4;
                for (c, samples) in colors.iter_mut().enumerate() {
                    let (_, median, _) = samples[..count].select_nth_unstable(count / 2);
                    self.target.data_mut()[offset + c] = *median;
                }
            }
        }
    }

    /// Measures the head and neck width in the material map and draws the chin shadow and hair grain by the paper color share neutral.
    pub(super) fn silhouette(&mut self, map: &Pixmap, neutral: f32) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let scale = w.min(h) as f32 / 1000.;
        let sx = |x: usize| 500. + (x as f32 - w as f32 / 2.) / scale;
        let sy = |y: usize| 500. + (y as f32 - h as f32 / 2.) / scale;
        let mut hair = [w, h, 0, 0];
        let mut collar = h;
        let mut chin = 0;
        let mut eyes = [h, 0];
        let mut gaze = [w, 0];
        let mut rows = vec![[w, 0]; h];
        let stride = (scale * 3.).max(1.) as usize;
        for y in (0..h).step_by(stride) {
            for x in (0..w).step_by(stride) {
                match Surface::sample(Some(map), x, y, w, h) {
                    Surface::Hair => {
                        rows[y][0] = rows[y][0].min(x);
                        rows[y][1] = rows[y][1].max(x);
                        hair = [
                            hair[0].min(x),
                            hair[1].min(y),
                            hair[2].max(x),
                            hair[3].max(y),
                        ]
                    }
                    Surface::Eye => {
                        eyes = [eyes[0].min(y), eyes[1].max(y)];
                        gaze = [gaze[0].min(x), gaze[1].max(x)];
                    }
                    Surface::Knit => collar = collar.min(y),
                    Surface::Skin => chin = chin.max(y),
                    _ => {}
                }
            }
        }
        if hair[0] >= hair[2]
            || eyes[0] >= eyes[1]
            || collar <= eyes[1]
            || collar >= h
            || chin < collar
        {
            return;
        }
        let left = sx(hair[0]);
        let top = sy(hair[1]);
        let width = sx(hair[2]) - left;
        let height = sy(hair[3]) - top;
        let eye = sy((eyes[0] + eyes[1]) / 2);
        let dark = self.colors.dark;
        let print = matches!(self.finish, Finish::Print);
        let neck = (0..w).filter(|&x| {
            Surface::sample(Some(map), x, collar.saturating_sub(stride), w, h) == Surface::Skin
        });
        let mut neck = neck.map(sx);
        if let Some(l) = neck.next() {
            if let Some(r) = neck.next_back() {
                let turn = sx((gaze[0] + gaze[1]) / 2) - (l + r) * 0.5;
                if turn.abs() > (r - l) * 0.17 && sy(hair[3]) > eye + height * 0.19 {
                    let (l, r) = if turn > 0. { (l, r) } else { (r, l) };
                    let y = sy(collar);
                    let d = (y - eye) * 0.38;
                    let mid = (eyes[0] + eyes[1]) / 2;
                    let ear_row = mid + (collar - mid) / 3;
                    let edge = (0..w)
                        .filter(|&x| Surface::sample(Some(map), x, ear_row, w, h) == Surface::Skin);
                    let near = if turn > 0. { edge.min() } else { edge.max() };
                    if let Some(x) = near {
                        let x = sx(x);
                        let u = (r - l) * 0.32;
                        let v = d * 0.72;
                        let center = sy(ear_row);
                        let paper = if neutral > 0.65 {
                            self.colors.glow
                        } else {
                            mix(self.colors.skin, self.colors.glow, 0.44)
                        };
                        self.curve(
                            paper,
                            paper,
                            0.,
                            [x + u, center + v * 0.6],
                            &[
                                [
                                    x - u * 0.31,
                                    center + v * 0.74,
                                    x - u * 0.46,
                                    center - v * 0.87,
                                    x + u * 0.74,
                                    center - v * 0.57,
                                ],
                                [
                                    x + u * 0.91,
                                    center - v * 0.42,
                                    x + u * 0.78,
                                    center + v * 0.21,
                                    x + u,
                                    center + v * 0.6,
                                ],
                            ],
                        );
                        self.curve(
                            dark,
                            dark,
                            0.,
                            [x + u * 0.08, center + v * 0.24],
                            &[
                                [
                                    x + u * 0.03,
                                    center - v * 0.48,
                                    x + u * 0.57,
                                    center - v * 0.4,
                                    x + u * 0.8,
                                    center - v * 0.35,
                                ],
                                [
                                    x + u * 0.43,
                                    center - v * 0.18,
                                    x + u * 0.21,
                                    center - v * 0.15,
                                    x + u * 0.08,
                                    center + v * 0.24,
                                ],
                            ],
                        );
                        self.curve(
                            dark,
                            dark,
                            v * 0.055,
                            [x + u * 0.16, center - v * 0.16],
                            &[[
                                x + u * 0.19,
                                center + v * 0.08,
                                x + u * 0.65,
                                center + v * 0.32,
                                x + u * 0.59,
                                center + v * 0.08,
                            ]],
                        );
                        self.curve(
                            dark,
                            dark,
                            0.,
                            [x + u * 1.33, eye - v * 0.39],
                            &[
                                [
                                    x + u * 0.72,
                                    eye + v * 0.31,
                                    x + u * 0.58,
                                    center + v * 0.14,
                                    x + u * 1.27,
                                    center + v * 0.68,
                                ],
                                [
                                    x + u * 0.94,
                                    center + v * 0.28,
                                    x + u,
                                    eye + v * 0.38,
                                    x + u * 1.33,
                                    eye - v * 0.39,
                                ],
                            ],
                        );
                        if !print {
                            for k in 0..3 {
                                let spread = k as f32 * 0.17;
                                let start = [x + u * (1.04 + spread), center - v * 1.28];
                                let end = [x + u * (1.57 - spread), center + v * (1.04 + spread)];
                                self.curve(
                                    dark,
                                    dark,
                                    0.,
                                    start,
                                    &[
                                        [
                                            x - u * 0.13,
                                            center - v * 0.04,
                                            x + u * 0.06,
                                            center + v * 1.62,
                                            end[0],
                                            end[1],
                                        ],
                                        [
                                            x + u * 0.19,
                                            center + v * (1.45 - spread),
                                            x + u * 0.11,
                                            center + v * 0.02,
                                            start[0],
                                            start[1],
                                        ],
                                    ],
                                );
                            }
                        }
                    }
                    let line = mid + (collar - mid) * 3 / 5;
                    let jaw = (0..w)
                        .filter(|&x| Surface::sample(Some(map), x, line, w, h) == Surface::Skin);
                    let outer = if turn > 0. { jaw.max() } else { jaw.min() };
                    if let Some(edge) = outer {
                        let edge = sx(edge);
                        let z = sy(line);
                        let bottom = y - d * 0.31;
                        let tip = r - (r - l) * 0.055;
                        let span = edge - tip;
                        if span.abs() > d * 0.21 && span * turn > 0. {
                            let ink = with_alpha(dark, if print { 0.96 } else { 0.84 });
                            self.curve(
                                ink,
                                ink,
                                0.,
                                [edge, z],
                                &[
                                    [
                                        edge - span * 0.08,
                                        bottom,
                                        edge - span * 0.25,
                                        bottom + d * 0.045,
                                        tip,
                                        bottom - d * 0.06,
                                    ],
                                    [
                                        tip,
                                        bottom + d * 0.13,
                                        edge + span * 0.06,
                                        bottom + d * 0.27,
                                        edge + span * 0.41,
                                        z + d * 0.26,
                                    ],
                                    [
                                        edge + span * 0.42,
                                        z + d * 0.1,
                                        edge + span * 0.28,
                                        z,
                                        edge,
                                        z,
                                    ],
                                ],
                            );
                        }
                    }
                    let alpha = if print { 0.37 + neutral * 0.63 } else { 0.68 };
                    let shadow = with_alpha(dark, alpha);
                    self.curve(
                        shadow,
                        shadow,
                        0.,
                        [l, y - d],
                        &[
                            [
                                l + (r - l) * 0.24,
                                y - d * 0.29,
                                r - (r - l) * 0.18,
                                y - d * 0.22,
                                r,
                                y - d * 0.31,
                            ],
                            [
                                r - (r - l) * 0.09,
                                y - d * 0.13,
                                r - (r - l) * 0.12,
                                y,
                                r,
                                sy(chin),
                            ],
                            [
                                r - (r - l) * 0.18,
                                y + 0.13 * d,
                                l + 0.28 * (r - l),
                                y - d * 0.26,
                                l,
                                y - d,
                            ],
                        ],
                    );
                }
            }
        }
        if sy(hair[3]) < eye + height * 0.19 {
            if self.colors.cloth[0].saturating_sub(self.colors.cloth[1]) < 95
                || self.colors.glow[0] >= 95
            {
                return;
            }
            let mid = (gaze[0] + gaze[1]) / 2;
            let line = (hair[1]..eyes[0])
                .step_by(stride)
                .rev()
                .find(|&y| Surface::sample(Some(map), mid, y, w, h) == Surface::Hair);
            if let Some(row) = line {
                let y = sy(row);
                let gap = eye - y;
                let center = sx(mid);
                for (phase, reach, thickness) in [
                    (-0.21, 0.26, 0.026),
                    (-0.06, 0.49, 0.049),
                    (0.11, 0.22, 0.042),
                ] {
                    let x = center + phase * width;
                    let start = [x + 0.09 * width, y - 0.41 * gap];
                    let end = [x - 0.038 * width, y + reach * gap];
                    let bend = thickness * width;
                    self.curve(
                        dark,
                        dark,
                        0.,
                        start,
                        &[
                            [
                                x + 0.026 * width,
                                y + 0.19 * gap,
                                x - 0.096 * width,
                                y + 0.08 * gap,
                                end[0],
                                end[1],
                            ],
                            [
                                x - 0.096 * width - bend,
                                y + 0.08 * gap,
                                x + 0.026 * width - bend,
                                y - 0.16 * gap,
                                start[0],
                                start[1],
                            ],
                        ],
                    );
                }
            }
            return;
        }
        let on_hair = |x: f32, y: f32| {
            let px = ((x - 500.) * scale + w as f32 * 0.5) as usize;
            let py = ((y - 500.) * scale + h as f32 * 0.5) as usize;
            px < w && py < h && Surface::sample(Some(map), px, py, w, h) == Surface::Hair
        };
        let light = with_alpha(self.colors.glow, if print { 0.84 } else { 0.62 });
        let mid = sx((gaze[0] + gaze[1]) / 2);
        let direction = if mid > left + width / 2. { 1. } else { -1. };
        let hairline = (hair[1]..eyes[0]).step_by(stride).find(|&y| {
            Surface::sample(Some(map), (gaze[0] + gaze[1]) / 2, y, w, h) == Surface::Skin
        });
        if let Some(row) = hairline {
            let y = sy(row);
            let gap = eye - y;
            if gap > height * 0.14 {
                let d = width * direction;
                let root = [mid - 0.03 * d, y - 0.11 * gap];
                let tip = [mid - 0.31 * d, eye + gap * 0.16];
                if !print {
                    for (width, drop) in [(0.02, 0.06), (0.045, 0.19)] {
                        let x = mid + d * width;
                        let end = [mid - 0.146 * d, eye - drop * gap];
                        self.curve(
                            dark,
                            dark,
                            0.,
                            root,
                            &[
                                [
                                    x,
                                    y + gap * 0.34,
                                    x - 0.064 * d,
                                    eye - 0.24 * gap,
                                    end[0],
                                    end[1],
                                ],
                                [
                                    x - 0.084 * d,
                                    eye - 0.22 * gap,
                                    x - 0.015 * d,
                                    y + gap * 0.32,
                                    root[0],
                                    root[1],
                                ],
                            ],
                        );
                    }
                }
                self.curve(
                    dark,
                    dark,
                    0.,
                    root,
                    &[
                        [
                            mid - 0.07 * d,
                            y + gap * 0.62,
                            mid - 0.31 * d,
                            eye - gap * 0.61,
                            tip[0],
                            tip[1],
                        ],
                        [
                            mid - 0.39 * d,
                            eye - gap * 0.45,
                            mid - 0.10 * d,
                            y + gap * 0.17,
                            root[0],
                            root[1],
                        ],
                    ],
                );
                self.curve(
                    light,
                    light,
                    0.,
                    [mid - 0.05 * d, y - 0.08 * gap],
                    &[
                        [
                            mid - 0.16 * d,
                            y + gap * 0.51,
                            mid - 0.30 * d,
                            eye - gap * 0.47,
                            mid - 0.36 * d,
                            eye,
                        ],
                        [
                            mid - 0.31 * d,
                            eye - gap * 0.52,
                            mid - 0.16 * d,
                            y + gap * 0.41,
                            mid - 0.05 * d,
                            y - 0.08 * gap,
                        ],
                    ],
                );
            }
        }
        for side in 0..2 {
            let sign = if side == 0 { -1. } else { 1. };
            let mut points = Vec::new();
            for k in 1..=13 {
                let y = top + height * k as f32 / 14.;
                let mut band = (hair[1]..=hair[3])
                    .step_by(stride)
                    .filter(|&v| (sy(v) - y).abs() < height / 32. && rows[v][0] < rows[v][1])
                    .map(|v| sx(rows[v][side]))
                    .filter(|&x| sign * (x - left - width / 2.) > width * 0.13)
                    .collect::<Vec<_>>();
                if !band.is_empty() {
                    band.sort_by(f32::total_cmp);
                    points.push([band[band.len() / 2], y]);
                }
            }
            for (i, p) in points.windows(5).enumerate().step_by(2) {
                let shift = if i % 4 == 0 { 0.009 } else { -0.013 };
                let start = [p[0][0] - sign * width * 0.037, p[0][1]];
                let end = [p[4][0] - sign * width * 0.037, p[4][1]];
                if !on_hair(start[0], start[1]) || !on_hair(end[0], end[1]) {
                    continue;
                }
                let u = p[1][0] + sign * width * shift;
                let v = p[3][0] + sign * width * shift;
                self.curve(
                    dark,
                    dark,
                    width * 0.009,
                    start,
                    &[[u, p[1][1], v, p[3][1], end[0], end[1]]],
                );
                if !print {
                    let flick = sign * width * (0.048 + 0.036 * (i as f32 * 2. + sign).cos());
                    let reach = sign * width * 0.014;
                    self.curve(
                        dark,
                        dark,
                        0.,
                        start,
                        &[
                            [
                                u + flick,
                                p[1][1],
                                v + flick * 1.42,
                                p[3][1] + height * 0.048,
                                end[0],
                                end[1],
                            ],
                            [
                                v + flick * 1.42 - reach,
                                p[3][1] + height * 0.074,
                                u + flick - reach,
                                p[1][1],
                                start[0],
                                start[1],
                            ],
                        ],
                    );
                }
                let offset = sign * width * 0.057;
                let root = [start[0] - offset, start[1]];
                if !on_hair(root[0], root[1]) || !on_hair(end[0] - offset, end[1]) {
                    continue;
                }
                self.curve(
                    light,
                    light,
                    0.,
                    root,
                    &[
                        [
                            u - offset,
                            p[1][1],
                            v - offset,
                            p[3][1],
                            end[0] - offset,
                            end[1],
                        ],
                        [
                            v - offset * 1.24,
                            p[3][1],
                            u - offset * 1.17,
                            p[1][1],
                            root[0],
                            root[1],
                        ],
                    ],
                );
            }
        }
    }
}
