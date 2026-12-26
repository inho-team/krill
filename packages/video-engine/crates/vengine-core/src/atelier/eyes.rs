use super::*;

impl Canvas<'_> {
    /// Approximates the eyelid that lid refers to from the per-column eyeball coordinates columns, relative to center and the relative heights ends of both corners.
    /// Limits how far the control points move by the eye height.
    pub(super) fn lid_controls(
        columns: &[Vec<usize>],
        center: f32,
        ends: [f32; 2],
        height: f32,
        lid: Lid,
    ) -> [f32; 2] {
        let sign = match lid {
            Lid::Upper => -1.,
            Lid::Lower => 1.,
        };
        let mut gram = [0.; 3];
        let mut rhs = [0.; 2];
        for (i, column) in columns.iter().enumerate() {
            let Some(&y) = (match lid {
                Lid::Upper => column.first(),
                Lid::Lower => column.last(),
            }) else {
                continue;
            };
            let t = i as f32 / columns.len().saturating_sub(1).max(1) as f32;
            let u = 1. - t;
            let a = 3. * t * u * u;
            let b = 3. * u * t * t;
            let v = y as f32 - center - u * u * u * ends[0] - t * t * t * ends[1];
            gram[0] += a * a;
            gram[1] += a * b;
            gram[2] += b * b;
            rhs[0] += a * v;
            rhs[1] += b * v;
        }
        let [aa, ab, bb] = gram;
        let det = aa * bb - ab * ab;
        if det < 1e-5 {
            return [sign * 0.8 * height; 2];
        }
        [
            (bb * rhs[0] - ab * rhs[1]) / det,
            (aa * rhs[1] - ab * rhs[0]) / det,
        ]
        .map(|v| sign * (sign * v).clamp(0.26 * height, 1.35 * height))
    }

    /// Draws along the dark grain of the eyebrow, based on the horizontal eye span and top edge in the tone field tones and material map. direction points outward.
    pub(super) fn brow_marks(
        &mut self,
        tones: &ToneField,
        map: &Pixmap,
        span: std::ops::Range<usize>,
        top: usize,
        direction: f32,
    ) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let scale = w.min(h) as f32 / 1000.;
        let size = span.len();
        let pitch = (size / 49).max(1);
        let left = span.start.saturating_sub(size / 5);
        let right = (span.end + size / 5).min(w);
        for x in (left..right).step_by(pitch) {
            let rows = top.saturating_sub(size * 3 / 4)..top.saturating_sub(size / 6);
            let mut best = (0., 0);
            for y in rows {
                if Surface::sample(Some(map), x, y, w, h) != Surface::Skin {
                    continue;
                }
                let shade = tones.mean(x, y, pitch);
                let contrast = tones.mean(x, y, pitch * 8) - shade;
                if contrast > best.0 {
                    best = (contrast, y);
                }
            }
            let (contrast, y) = best;
            if contrast < 0.043 {
                continue;
            }
            let u = (x - left) as f32 / (right - left) as f32;
            let inner = if direction < 0. { u } else { 1. - u };
            let slope = -direction * inner.powi(3);
            let angle = tones.tangent(x, y, pitch, slope) * 0.62 + slope * 0.38;
            let length = (size as f32 / scale) * (0.061 + 0.084 * inner);
            let dx = direction * length * angle.cos();
            let dy = direction * length * angle.sin();
            let a = (x as f32 - w as f32 * 0.5) / scale + 500.;
            let b = (y as f32 - h as f32 * 0.5) / scale + 500.;
            let ink = self.colors.dark;
            self.curve(
                with_alpha(ink, (contrast * 3.).min(0.68)),
                with_alpha(ink, 0.06),
                0.72 + 0.6 * inner,
                [a - dx * 0.42, b - dy * 0.42],
                &[[
                    a,
                    b - 1.2,
                    a + dx * 0.3,
                    b + dy * 0.3 - 1.5,
                    a + dx * 0.58,
                    b + dy * 0.58,
                ]],
            );
        }
    }

    /// Finds where the eyeballs are visible in the region map regions and draws the irises, eyelids and eyebrows to match the underdrawing layer and tone field tones.
    pub(super) fn ink_eyes(&mut self, layer: &Pixmap, regions: Option<&Pixmap>, tones: &ToneField) {
        let Some(map) = regions else { return };
        let w = layer.width() as usize;
        let h = layer.height() as usize;
        let scale = w.min(h) as f32 / 1000.;
        let mut columns = vec![Vec::new(); w];
        for (i, pixel) in map.pixels().iter().enumerate() {
            if pixel.red() != Surface::Eye as u8 {
                continue;
            }
            let x = (i % map.width() as usize) * w / map.width() as usize;
            let y = (i / map.width() as usize) * h / map.height() as usize;
            columns[x].push(y);
        }
        let Some(first) = columns.iter().position(|c| !c.is_empty()) else {
            return;
        };
        let last = columns.iter().rposition(|c| !c.is_empty()).unwrap_or(first);
        let axis = (first + last) / 2;
        let paper_cut = matches!(self.finish, Finish::Print | Finish::Ink)
            && channel_range(self.colors.cloth) < 21;
        let mut x = 0;
        while x < w {
            if columns[x].len() < 2 {
                x += 1;
                continue;
            }
            let start = x;
            let (mut top, mut bottom) = (h, 0usize);
            let (mut moment, mut weight) = (0., 0.);
            let mut reflected = false;
            while x < w && !columns[x].is_empty() {
                for &y in &columns[x] {
                    let p = layer.pixels()[y * w + x];
                    let dark = (1. - (p.red() as f32 + p.green() as f32 + p.blue() as f32) / 388.)
                        .max(0.)
                        .powi(3);
                    reflected |= p.red().min(p.green()).min(p.blue()) > 174;
                    moment += dark * x as f32;
                    weight += dark;
                    top = top.min(y);
                    bottom = bottom.max(y);
                }
                x += 1;
            }
            if ((x - start) as f32) < 14. * scale || bottom <= top {
                continue;
            }
            let left = (start as f32 - w as f32 / 2.) / scale + 500.;
            let width = (x - start) as f32 / scale;
            let left = left - 0.048 * width;
            let width = width * 1.096;
            let height = ((bottom - top) as f32 / scale).clamp(width * 0.246, width * 0.32);
            let center = ((top + bottom) as f32 / 2. - h as f32 / 2.) / scale + 500.;
            let right = left + width;
            let direction = if (start + x) / 2 < axis { -1. } else { 1. };
            let a = center + direction * height * 0.11;
            let b = center - direction * height * 0.11;
            let mut upper = [
                left + width * 0.24,
                center - height * 0.91,
                left + width * 0.73,
                center - height * 0.76,
                right,
                b,
            ];
            if matches!(self.finish, Finish::Soft) {
                let offsets = Self::lid_controls(
                    &columns[start..x],
                    (top + bottom) as f32 * 0.5,
                    [(a - center) * scale, (b - center) * scale],
                    height * scale,
                    Lid::Upper,
                );
                upper[0] = left + width / 3.;
                upper[2] = right - width / 3.;
                upper[1] = center + offsets[0] / scale;
                upper[3] = center + offsets[1] / scale;
            }
            let mut lower = [
                right - width * 0.21,
                center + height * 0.60,
                left + width * 0.19,
                center + height * 0.56,
                left,
                a,
            ];
            if matches!(self.finish, Finish::Soft) {
                let offsets = Self::lid_controls(
                    &columns[start..x],
                    (top + bottom) as f32 * 0.5,
                    [(a - center) * scale, (b - center) * scale],
                    height * scale,
                    Lid::Lower,
                );
                lower[0] = right - width / 3.;
                lower[2] = left + width / 3.;
                lower[1] = center + offsets[1] / scale;
                lower[3] = center + offsets[0] / scale;
            }
            let chroma = self.colors.glow[1].abs_diff(self.colors.glow[0]) as f32 / 255.;
            let paper = mix(self.colors.glow, self.colors.skin, chroma * 0.75);
            let dual =
                matches!(self.finish, Finish::Print | Finish::Ink) && chroma > 0.6 && !paper_cut;
            let paper = if dual {
                upper[1] += height * 0.18;
                upper[3] += height * 0.18;
                mix(paper, self.colors.dark, 0.11)
            } else if chroma > 0.6 {
                mix(paper, [255; 4], 0.24)
            } else {
                paper
            };
            let dark = self.colors.dark;
            if matches!(self.finish, Finish::Soft | Finish::Wash) {
                let strength = if matches!(self.finish, Finish::Soft) {
                    0.26
                } else {
                    0.47
                };
                let shade = with_alpha(dark, strength);
                self.curve(
                    with_alpha(dark, 0.06),
                    shade,
                    height * 0.14,
                    [left, a],
                    &[upper],
                );
                self.curve(
                    with_alpha(paper, 0.02),
                    with_alpha(
                        paper,
                        if matches!(self.finish, Finish::Soft) {
                            0.14
                        } else {
                            0.34
                        },
                    ),
                    height * 0.07,
                    [right, b],
                    &[lower],
                );
                let iris = if weight > 0. {
                    ((moment / weight - start as f32) / (x - start) as f32).clamp(0.31, 0.69)
                } else {
                    0.5
                };
                if matches!(self.finish, Finish::Soft) {
                    self.brow_marks(tones, map, start..x, top, direction);
                    let mut fold = upper;
                    fold[1] -= height * 0.53;
                    fold[3] -= height * 0.44;
                    fold[5] -= height * 0.07;
                    self.curve(
                        with_alpha(dark, 0.21),
                        with_alpha(dark, 0.25),
                        height * 0.064,
                        [left, a - height * 0.11],
                        &[fold],
                    );
                    for k in 0..28 {
                        let t = 0.09 + (k as f32 + self.random()) * 0.029;
                        let u = 1. - t;
                        let at = |start: f32, i: usize| {
                            u * u * u * start
                                + 3. * u * t * (u * upper[i] + t * upper[i + 2])
                                + t * t * t * upper[i + 4]
                        };
                        let (x, y) = (at(left, 0), at(a, 1));
                        let length = height
                            * (0.20 + 0.54 * self.random())
                            * if direction < 0. { u } else { t };
                        let dx = direction * length * (0.42 + self.random());
                        self.curve(
                            with_alpha(dark, 0.67),
                            with_alpha(dark, 0.04),
                            height * 0.038,
                            [x, y],
                            &[[
                                x + dx * 0.36,
                                y,
                                x + dx,
                                y - length * 0.58,
                                x + dx,
                                y - length,
                            ]],
                        );
                    }
                }
                if reflected && matches!(self.finish, Finish::Soft) {
                    continue;
                }
                let spot = with_alpha(paper, 0.86);
                self.oval(
                    left + iris * width - height * 0.13,
                    center - height * 0.19,
                    height * 0.082,
                    height * 0.058,
                    spot,
                    spot,
                );
                continue;
            }
            if paper_cut {
                self.oval(
                    left + width * 0.5,
                    center - height * 0.26,
                    width * 0.7,
                    height * 1.16,
                    self.colors.glow,
                    self.colors.glow,
                );
            }
            let span = (bottom - top).max(2);
            let brow =
                (top.saturating_sub(span * 2)..top.saturating_sub(span / 2)).min_by_key(|&row| {
                    let margin = (x - start) / 5;
                    (start + margin..x - margin)
                        .map(|u| {
                            let p = layer.pixels()[row * w + u];
                            p.red() as u64 + p.green() as u64 + p.blue() as u64
                        })
                        .sum::<u64>()
                });
            if let Some(row) = brow {
                let y = ((row as f32 - h as f32 / 2.) / scale + 500.)
                    .clamp(center - height * 2.19, center - height * 1.36);
                if paper_cut && matches!(self.finish, Finish::Print) {
                    let margin = (x - start) / 6;
                    for v in top.saturating_sub(span * 2)..top {
                        for u in start.saturating_sub(margin)..(x + margin).min(w) {
                            if Surface::sample(Some(map), u, v, w, h) == Surface::Skin {
                                let index = (v * w + u) * 4;
                                self.target.data_mut()[index..index + 4].copy_from_slice(&paper);
                            }
                        }
                    }
                }
                let root = if direction < 0. { right } else { left };
                let span = width * direction;
                let thickness = height
                    * if paper_cut {
                        0.45
                    } else if dual {
                        0.89
                    } else {
                        0.68
                    };
                let slant = if !paper_cut && chroma > 0.35 {
                    height * 0.26
                } else {
                    0.
                };
                self.curve(
                    dark,
                    dark,
                    0.,
                    [root - span * 0.06, y + thickness * 0.65 + slant],
                    &[
                        [
                            root + span * 0.02,
                            y - thickness + slant * 1.18,
                            root + span * 0.86,
                            y - thickness + slant * 0.44,
                            root + span * 1.29,
                            y + thickness * 0.65 - slant,
                        ],
                        [
                            root + span * 0.71,
                            y - thickness * 0.18,
                            root + span * 0.37,
                            y + thickness * 0.55 + slant,
                            root - span * 0.06,
                            y + thickness * 0.65 + slant,
                        ],
                    ],
                );
            }
            if !paper_cut && chroma > 0.60 {
                let crease = with_alpha(
                    dark,
                    if matches!(self.finish, Finish::Ink) {
                        0.94
                    } else {
                        0.73
                    },
                );
                let origin = if direction < 0. { right } else { left };
                let reach = width * direction;
                self.curve(
                    crease,
                    crease,
                    0.,
                    [origin + reach * 0.035, center + height * 0.44],
                    &[
                        [
                            origin + reach * 0.15,
                            center + height * 0.72,
                            origin + reach * 0.61,
                            center + height * 0.96,
                            origin + reach * 0.83,
                            center + height * 0.43,
                        ],
                        [
                            origin + reach * 0.61,
                            center + height * 0.73,
                            origin + reach * 0.29,
                            center + height * 0.68,
                            origin + reach * 0.035,
                            center + height * 0.44,
                        ],
                    ],
                );
                let crease = with_alpha(
                    crease,
                    if matches!(self.finish, Finish::Print) {
                        0.09
                    } else {
                        0.58
                    },
                );
                let root = origin - reach * 0.105;
                self.curve(
                    crease,
                    crease,
                    0.,
                    [root, center - height * 0.62],
                    &[
                        [
                            root - reach * 0.12,
                            center - height * 1.39,
                            root - reach * 0.14,
                            center - height * 1.53,
                            root - reach * 0.23,
                            center - height * 1.71,
                        ],
                        [
                            root - reach * 0.19,
                            center - height * 1.34,
                            root - reach * 0.13,
                            center - height * 0.70,
                            root,
                            center - height * 0.62,
                        ],
                    ],
                );
            }
            self.curve(paper, paper, 0., [left, a], &[upper, lower]);
            let iris = left
                + width
                    * if weight > 0. {
                        ((moment / weight - start as f32) / (x - start) as f32).clamp(0.29, 0.71)
                    } else {
                        0.5
                    };
            self.oval(
                iris,
                center - height * 0.13,
                height
                    * if paper_cut {
                        0.583
                    } else if dual {
                        0.68
                    } else {
                        0.739
                    },
                height
                    * if paper_cut {
                        0.545
                    } else if dual {
                        0.66
                    } else {
                        0.592
                    },
                dark,
                dark,
            );
            if chroma > 0.35 || matches!(self.finish, Finish::Ink) {
                let shade = mix(dark, self.colors.glow, if paper_cut { 0.24 } else { 0.35 });
                self.oval(
                    iris,
                    center - height * 0.11,
                    height
                        * if paper_cut {
                            0.46
                        } else if dual {
                            0.51
                        } else {
                            0.61
                        },
                    height
                        * if paper_cut {
                            0.43
                        } else if dual {
                            0.51
                        } else {
                            0.47
                        },
                    dark,
                    shade,
                );
                self.oval(
                    iris,
                    center - height * 0.16,
                    height * 0.235,
                    height * 0.235,
                    dark,
                    dark,
                );
                let mut shade_line = lower;
                shade_line[1] += height * 0.38;
                shade_line[3] += height * 0.14;
                self.curve(
                    with_alpha(dark, 0.56),
                    with_alpha(dark, 0.09),
                    height * 0.16,
                    [right, b],
                    &[shade_line],
                );
            }
            self.oval(
                iris - height * 0.18,
                center - height * 0.26,
                height * 0.075,
                height * 0.075,
                paper,
                paper,
            );
            if dual {
                let mut shade = upper;
                shade[1] += height * 0.38;
                shade[3] += height * 0.38;
                self.curve(
                    with_alpha(dark, 0.59),
                    with_alpha(dark, 0.32),
                    0.,
                    [left, a],
                    &[upper, [shade[2], shade[3], shade[0], shade[1], left, a]],
                );
                self.oval(
                    iris - height * 0.17,
                    center - height * 0.14,
                    height * 0.081,
                    height * 0.069,
                    [255; 4],
                    [255; 4],
                );
            }
            self.curve(dark, dark, height * 0.166, [left, a], &[upper]);
            let (outer, lid) = if direction < 0. {
                (left, a)
            } else {
                (right, b)
            };
            self.curve(
                dark,
                dark,
                0.,
                [outer - direction * width * 0.22, lid - height * 0.41],
                &[
                    [
                        outer,
                        lid - height * 0.16,
                        outer + direction * width * 0.07,
                        lid - height * 0.13,
                        outer + direction * width * 0.21,
                        lid - height * 0.48,
                    ],
                    [
                        outer + direction * width * 0.1,
                        lid,
                        outer,
                        lid + height * 0.07,
                        outer - direction * width * 0.04,
                        lid,
                    ],
                ],
            );

            if matches!(self.finish, Finish::Ink) {
                for k in 0..6 {
                    let t = k as f32 / 6.;
                    let root = outer - direction * width * (0.035 + t * 0.29);
                    let y = lid - height * (0.105 + t * 0.48);
                    let reach = direction * height * (0.52 - t * 0.25);
                    self.curve(
                        dark,
                        dark,
                        0.,
                        [root, y],
                        &[
                            [
                                root + reach * 0.61,
                                y - height * 0.06,
                                root + reach * 0.81,
                                y - height * 0.21,
                                root + reach,
                                y - height * 0.39,
                            ],
                            [
                                root + reach * 0.64,
                                y - height * 0.21,
                                root + reach * 0.32,
                                y + height * 0.09,
                                root,
                                y + height * 0.12,
                            ],
                        ],
                    );
                }
            }
            self.curve(dark, dark, height * 0.048, [right, b], &[lower]);
            let mut crease = upper;
            crease[1] -= height * 0.29;
            crease[3] -= height * 0.39;
            crease[5] -= height * 0.15;
            self.curve(
                dark,
                dark,
                height * 0.067,
                [left, a - height * 0.16],
                &[crease],
            );
        }
    }
}
