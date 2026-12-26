use super::*;

impl Canvas<'_> {
    /// Simplifies the nostril and nose bridge lines based on the nostril wings projected in the face map features.
    pub(super) fn ink_nose(&mut self, features: &Pixmap) {
        let spans = nostril_spans(features);
        let [left, right] = spans.as_slice() else {
            return;
        };
        let scale = self.target.width().min(self.target.height()) as f32 / 1000.;
        let sx = self.target.width() as f32 / features.width() as f32 / scale;
        let sy = self.target.height() as f32 / features.height() as f32 / scale;
        let x0 = 500. - self.target.width() as f32 / (2. * scale);
        let y0 = 500. - self.target.height() as f32 / (2. * scale);
        let dark = self.colors.dark;
        let paper = self.colors.glow;
        let span = (right[2] - left[0]) as f32 * sx;
        if !(8.0..=200.0).contains(&span) {
            return;
        }
        let turn = ((x0 + (left[0] + right[2]) as f32 * sx * 0.5 - 500.) / span).clamp(-1., 1.);
        let center = x0 + (left[0] + right[2]) as f32 * sx * 0.5;
        let base = y0 + (left[1] + right[1] + left[3] + right[3]) as f32 * sy * 0.25;
        self.oval(center, base, span * 0.73, span * 0.39, paper, paper);
        for ([l, t, r, b], side) in [(*left, -1.), (*right, 1.)] {
            let x = x0 + (l + r) as f32 * sx * 0.5;
            let y = y0 + (t + b) as f32 * sy * 0.5;
            let u = side * (r - l) as f32 * sx * 0.33;
            let v = (b - t) as f32 * sy * 0.31;
            self.curve(
                dark,
                dark,
                0.,
                [x - u, y + v * 0.34],
                &[
                    [
                        x - u * 0.52,
                        y - v,
                        x + u * 1.23,
                        y - v,
                        x + u,
                        y + v * 0.62,
                    ],
                    [
                        x + u * 0.41,
                        y - v * 0.24,
                        x,
                        y + v * 0.6,
                        x - u,
                        y + v * 0.34,
                    ],
                ],
            );
        }
        if turn.abs() > 0.35 {
            let u = span * turn;
            let x = center + u * 0.49;
            if matches!(self.finish, Finish::Ink) {
                let shade = mix(dark, paper, 0.53);
                self.curve(
                    shade,
                    shade,
                    0.,
                    [x, base + span * 0.05],
                    &[
                        [
                            x - u * 0.09,
                            base - span * 0.035,
                            x - u * 0.24,
                            base + span * 0.15,
                            x - u * 0.36,
                            base - span * 0.05,
                        ],
                        [
                            x - u * 0.16,
                            base - span * 0.18,
                            x - u * 0.09,
                            base - span * 0.20,
                            x - u * 0.14,
                            base - span * 0.36,
                        ],
                        [
                            x,
                            base - span * 0.25,
                            x + u * 0.13,
                            base - span * 0.14,
                            x,
                            base + span * 0.05,
                        ],
                    ],
                );
            }
            self.curve(
                dark,
                dark,
                span * 0.031,
                [x, base + span * 0.075],
                &[[
                    x + u * 0.19,
                    base - span * 0.15,
                    x - u * 0.06,
                    base - span * 0.28,
                    x - u * 0.28,
                    base - span * 0.59,
                ]],
            );
        }
    }

    /// Adds an arched ink line to a nose tip split by light and shade, based on the two nostril wings in the face map features.
    pub(super) fn split_nose(&mut self, features: &Pixmap) {
        let spans = nostril_spans(features);
        let [left, right] = spans.as_slice() else {
            return;
        };
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let sx = w as f32 / features.width() as f32;
        let sy = h as f32 / features.height() as f32;
        let span = (right[2] - left[0]) as f32 * sx;
        if span < 8. || span > w as f32 * 0.21 {
            return;
        }
        let cx = (right[2] + left[0]) as f32 * 0.5 * sx;
        let cy = (left[1] + left[3] + right[1] + right[3]) as f32 * 0.25 * sy;
        let slope = ((right[1] + right[3]) as f32 - (left[1] + left[3]) as f32) * sy * 0.8 / span;
        for y in (cy - 0.38 * span) as usize..((cy + 0.46 * span) as usize).min(h) {
            for x in (cx - 0.69 * span) as usize..((cx + 0.69 * span) as usize).min(w) {
                let u = (x as f32 - cx) / span;
                let v = (y as f32 - cy) / span - u * slope;
                let cover = ((1. - (u / 0.62).powi(2) - (v / 0.32).powi(2)) * 2.).clamp(0., 1.);
                let offset = (y * w + x) * 4;
                let pixel = &mut self.target.data_mut()[offset..offset + 4];
                let base = [pixel[0], pixel[1], pixel[2], 255];
                let (side, gain) = Palette::nose_facet(u, v);
                let source = if matches!(self.finish, Finish::Ink) {
                    mix(self.colors.cloth, self.colors.skin, 0.79)
                } else {
                    self.colors.cloth
                };
                let light = mix(source, self.colors.glow, side);
                let shade = mix(self.colors.dark, light, gain);
                let wash = mix(base, shade, (cover * 2.).min(1.));
                let ink = Palette::alar_ink(u, v);
                pixel.copy_from_slice(&mix(wash, self.colors.dark, ink));
            }
        }
    }

    /// Erases the lip line from the underpainting by interpolating nearby skin color, given the map size w, h, the first column left and the upper and lower lip edges extents.
    pub(super) fn lip_ground(
        &mut self,
        extents: &[(usize, usize)],
        left: usize,
        w: usize,
        h: usize,
    ) {
        let (tw, th) = (self.target.width() as usize, self.target.height() as usize);
        let pad = (extents.len() / 21).max(1);
        for x in left * tw / w..((left + extents.len()) * tw / w).min(tw) {
            let column = (x * w / tw).saturating_sub(left);
            let (start, end) = extents[column];
            if start >= end {
                continue;
            }
            let top = start.saturating_sub(pad) * th / h;
            let bottom = ((end + pad) * th / h).min(th - 1);
            if top >= bottom {
                continue;
            }
            let color = |y: usize| pixel_at(self.target.data(), 4 * (y * tw + x));
            let (a, b) = (color(top), color(bottom));
            for y in top + 1..bottom {
                let t = (y - top) as f32 / (bottom - top) as f32;
                let idx = 4 * (y * tw + x);
                self.target.data_mut()[idx..idx + 4].copy_from_slice(&mix(a, b, t));
            }
        }
    }

    /// Finds the ends and center of the lip area in the face map features and draws lips that match the style and the paper color share neutral.
    pub(super) fn ink_lips(&mut self, features: Option<&Pixmap>, neutral: f32) {
        let Some(map) = features else { return };
        let w = map.width() as usize;
        let h = map.height() as usize;
        let mut extents = vec![(h, 0usize); w];
        let (mut left, mut right, mut top, mut bottom) = (w, 0, h, 0);
        for (i, p) in map.pixels().iter().enumerate() {
            if p.red() < 113 {
                continue;
            }
            let (x, y) = (i % w, i / w);
            let span = &mut extents[x];
            span.0 = span.0.min(y);
            span.1 = span.1.max(y);
            left = left.min(x);
            right = right.max(x);
            top = top.min(y);
            bottom = bottom.max(y);
        }
        if left >= right || top >= bottom || right - left < w / 40 {
            return;
        }
        let scale = self.target.width().min(self.target.height()) as f32 / 1000.;
        let screen = |x: f32, y: f32| {
            [
                500. + (x / w as f32 - 0.5) * self.target.width() as f32 / scale,
                500. + (y / h as f32 - 0.5) * self.target.height() as f32 / scale,
            ]
        };
        let [x, y] = screen(left as f32, top as f32);
        let [r, b] = screen(right as f32, bottom as f32);
        let width = r - x;
        let height = (b - y).clamp(width * 0.41, width * 0.58);
        let anchor = |u: f32| {
            let col = left + ((right - left) as f32 * u) as usize;
            let (first, last) = extents[col];
            if first > last {
                y + height * 0.52
            } else {
                screen(0., (first + last) as f32 * 0.5)[1]
            }
        };
        let l = anchor(0.04);
        let end = anchor(0.96);
        let center = anchor(0.5);
        let dark = self.colors.dark;
        let ink = matches!(self.finish, Finish::Ink);
        let split = self.colors.glow[1] > self.colors.glow[0].saturating_add(90)
            && self.colors.cloth[0] > self.colors.cloth[1].saturating_add(90);
        if split {
            self.lip_ground(&extents[left..=right], left, w, h);
        }
        let (y, b, height) = if split {
            let height = width * if ink { 0.255 } else { 318.0 / 1000.0 };
            (center - height * 0.49, center + height * 0.51, height)
        } else {
            (y, b, height)
        };
        let upper = if split {
            mix(dark, self.colors.cloth, if ink { 0.29 } else { 0.39 })
        } else if !ink && neutral > 0.65 {
            dark
        } else {
            mix(dark, self.colors.skin, 0.34)
        };
        if neutral > 0.65 {
            self.oval(
                x + width * 0.5,
                y + height * 0.56,
                width * 0.56,
                height * 1.05,
                self.colors.glow,
                self.colors.glow,
            );
        }
        let lower = if split {
            mix(
                dark,
                if ink {
                    self.colors.skin
                } else {
                    self.colors.cloth
                },
                if ink { 0.64 } else { 0.89 },
            )
        } else {
            mix(upper, self.colors.glow, if ink { 0.36 } else { 0.17 })
        };
        let mid = x + width * (0.5 + ((x + r) * 0.5 - 500.) * 0.0011).clamp(0.34, 0.66);
        if split {
            let h = height;
            let a = l + h * 0.055;
            let e = end + h * 0.055;
            let c = center - h * 0.036;
            let dx = width;
            let seam = [
                [
                    x + dx * 0.17,
                    a - h * 0.09,
                    mid - dx * 0.16,
                    c - h * 0.074,
                    mid,
                    c,
                ],
                [
                    mid + dx * 0.14,
                    c - h * 0.063,
                    r - dx * 0.13,
                    e - h * 0.095,
                    r,
                    e,
                ],
            ];
            let tint = mix(upper, self.colors.cloth, 0.32);
            self.curve(
                tint,
                upper,
                0.,
                [x, a],
                &[
                    [
                        x + dx * 0.23,
                        a - h * 0.14,
                        mid - dx * 0.19,
                        c - h * 0.63,
                        mid,
                        c - h * 0.35,
                    ],
                    [
                        mid + dx * 0.13,
                        c - h * 0.62,
                        r - dx * 0.21,
                        e - h * 0.21,
                        r,
                        e,
                    ],
                    [seam[1][2], seam[1][3], seam[1][0], seam[1][1], mid, c],
                    [seam[0][2], seam[0][3], seam[0][0], seam[0][1], x, a],
                ],
            );
            self.curve(
                lower,
                mix(lower, dark, 0.41),
                0.,
                [x, a],
                &[
                    seam[0],
                    seam[1],
                    [
                        r - dx * 0.22,
                        e + h * 0.12,
                        mid + dx * 0.19,
                        c + h * 0.51,
                        mid,
                        c + h * 0.46,
                    ],
                    [
                        mid - dx * 0.28,
                        c + h * 0.51,
                        x + dx * 0.21,
                        a + h * 0.14,
                        x,
                        a,
                    ],
                ],
            );
            self.curve(dark, dark, h * 0.069, [x, a], &seam);
            for (u, v) in [(x, a), (r, e)] {
                self.oval(u, v, dx * 0.026, h * 0.085, dark, dark);
            }
            let gleam = mix(lower, self.colors.glow, 0.26);
            self.curve(
                gleam,
                lower,
                h * 0.054,
                [mid - dx * 0.13, c + h * 0.29],
                &[[
                    mid - dx * 0.05,
                    c + h * 0.31,
                    mid + dx * 0.05,
                    c + h * 0.32,
                    mid + dx * 0.09,
                    c + h * 0.27,
                ]],
            );
            return;
        }
        let lipline = [
            x + width * 0.28,
            center - height * 0.072,
            x + width * 0.69,
            center + height * 0.08,
            r,
            end,
        ];
        self.curve(
            upper,
            upper,
            0.,
            [x, l],
            &[
                [
                    x + width * 0.25,
                    l - height * 0.12,
                    mid - width * 0.17,
                    y - height * 0.09,
                    mid,
                    y + height * 0.11,
                ],
                [
                    mid + width * 0.12,
                    y - height * 0.08,
                    r - width * 0.07,
                    y + height * 0.09,
                    r,
                    end,
                ],
                [lipline[2], lipline[3], lipline[0], lipline[1], x, l],
            ],
        );
        self.curve(
            lower,
            lower,
            0.,
            [x, l],
            &[
                lipline,
                [
                    r - width * 0.16,
                    b + height * 0.14,
                    x + width * 0.41,
                    b + height * 0.23,
                    x,
                    l,
                ],
            ],
        );
        self.curve(dark, dark, height * 0.059, [x, l], &[lipline]);
    }

    /// Draws thin lines along the bright ridges of dark planes in the tone field, avoiding the background and the skin in the material map regions.
    pub(super) fn accents(
        &mut self,
        field: &ToneField,
        background: &[bool],
        regions: Option<&Pixmap>,
    ) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let scale = w.min(h) as f32 / 1000.;
        let print = matches!(self.finish, Finish::Print);

        let r = (scale * 6.).round().max(1.) as usize;
        let step = (scale * 4.).max(1.);
        let mut occupied = vec![false; w * h];
        for _ in 0..if print { 620 } else { 2400 } {
            let x = (self.random() * w as f32) as usize;
            let y = (self.random() * h as f32) as usize;
            if x >= w || y >= h || background[y * w + x] || occupied[y * w + x] {
                continue;
            }
            let base = field.mean(x, y, r);
            if base > 0.265 || field.mean(x, y, r / 3) - base < if print { 0.012 } else { 0.006 } {
                continue;
            }
            let mut path = PathBuilder::new();
            let mut pos = [x as f32, y as f32];
            let mut dir = [0., 0.];
            let count = if print { 29 } else { 17 };
            let mut trace = Vec::new();
            for _ in 0..count {
                let [u, v] = pos.map(|n| n as usize);
                if u < r
                    || v < r
                    || u + r >= w
                    || v + r >= h
                    || background[v * w + u]
                    || matches!(
                        Surface::sample(regions, u, v, w, h),
                        Surface::Skin | Surface::Eye
                    )
                    || field.mean(u, v, r) > 0.31
                {
                    break;
                }
                let a = field.mean(u + r, v, r) - field.mean(u - r, v, r);
                let b = field.mean(u, v + r, r) - field.mean(u, v - r, r);
                let len = a.hypot(b);
                if len < 0.002 {
                    break;
                }
                let sign = if a * dir[1] - b * dir[0] < 0. {
                    -1.
                } else {
                    1.
                };
                let t = if trace.is_empty() { 1. } else { 0.105 };
                dir = [
                    dir[0] * (1. - t) - t * sign * b / len,
                    dir[1] * (1. - t) + t * sign * a / len,
                ];
                let k = step / dir[0].hypot(dir[1]).max(0.1);
                trace.push([u, v]);
                pos[0] += dir[0] * k;
                pos[1] += dir[1] * k;
            }
            if trace.len() < if print { 9 } else { 4 } {
                continue;
            }
            let [cx, cy] = trace[trace.len() / 2].map(|n| n as f32);
            let [ex, ey] = trace[trace.len() - 1].map(|n| n as f32);
            let (sx, sy) = (x as f32, y as f32);
            let (dx, dy) = (ex - sx, ey - sy);
            let span = dx.hypot(dy);
            if span < step * trace.len() as f32 * 0.71 {
                continue;
            }
            let width = scale * (if print { 3.8 } else { 2.45 }) / span;
            let (cx, cy) = (2. * cx - (sx + ex) * 0.5, 2. * cy - (sy + ey) * 0.5);
            path.move_to(sx, sy);
            path.quad_to(cx - dy * width, cy + dx * width, ex, ey);
            path.quad_to(cx + dy * width, cy - dx * width, sx, sy);
            path.close();
            for [u, v] in trace {
                for row in v - r..=v + r {
                    occupied[row * w + u - r..=row * w + u + r].fill(true)
                }
            }
            let pixel = self.target.pixels()[y * w + x];
            let shade = if pixel.red() > pixel.green().saturating_add(22) {
                self.colors.cloth
            } else {
                self.colors.glow
            };
            let alpha = if print { 0.86 } else { 0.38 };
            if let Some(path) = path.finish() {
                self.target.fill_path(
                    &path,
                    &solid_paint(with_alpha(shade, alpha)),
                    FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        }
    }

    /// Adds strokes with tapered ends to the hair and clothes in the material map, following the tone field. split separates the colors of the two side lights.
    pub(super) fn contour_paint(&mut self, field: &ToneField, map: &Pixmap, split: bool) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let scale = w.min(h) as f32 / 1000.;
        let wash = matches!(self.finish, Finish::Wash);
        let surface = |x, y| Surface::sample(Some(map), x, y, w, h);
        for _ in 0..4600 {
            let x = (self.random() * w as f32) as usize;
            let y = (self.random() * h as f32) as usize;
            if x >= w || y >= h {
                continue;
            }
            let region = surface(x, y);
            if !matches!(region, Surface::Hair | Surface::Knit) {
                continue;
            }
            let fiber = region == Surface::Hair;
            let step = (scale * if fiber { 5. } else { 7. }).max(1.);
            let tone = field.mean(x, y, step as usize);
            let ridge = tone - field.mean(x, y, (step * 4.) as usize);
            let angle = field.tangent(
                x,
                y,
                step as usize,
                if fiber {
                    std::f32::consts::FRAC_PI_2
                } else {
                    0.
                },
            );
            let angle = if self.random() > 0.5 {
                angle
            } else {
                angle + std::f32::consts::PI
            };
            let count = 10 + (self.random() * 18.) as usize;
            let path = field.trace([x as f32, y as f32], angle, step, count);
            let length = path
                .iter()
                .take_while(|[u, v]| surface(*u as usize, *v as usize) == region)
                .count();
            if length < 6 {
                continue;
            }
            let light = if split && x < w / 2 {
                self.colors.cloth
            } else {
                self.colors.glow
            };
            let bright = ridge > 0.017 || (ridge > -0.008 && self.random() < 0.18);
            let pigment = if bright { light } else { self.colors.dark };
            let alpha = if bright {
                (0.057 + ridge * 0.7).clamp(0.05, 0.25)
            } else {
                0.23
            };
            let alpha = alpha
                * if fiber {
                    1.03
                } else if wash {
                    0.41
                } else {
                    0.52
                };
            let breadth = scale
                * (1.6 + self.random().powi(2) * if fiber { 10. } else { 9. })
                * if wash { 1.6 } else { 1. };
            let mut stroke = PathBuilder::new();
            stroke.move_to(path[0][0], path[0][1]);
            for side in [1., -1.] {
                for j in 1..length {
                    let i = if side > 0. { j } else { length - 1 - j };
                    let [u, v] = path[i];
                    let [a, b] = path[i.saturating_sub(1)];
                    let t = i as f32 / (length - 1) as f32;
                    let width = side * breadth * (t * std::f32::consts::PI).sin() / step;
                    stroke.line_to(u - (v - b) * width, v + (u - a) * width);
                }
            }
            stroke.close();
            if let Some(path) = stroke.finish() {
                self.target.fill_path(
                    &path,
                    &solid_paint(with_alpha(pigment, alpha)),
                    FillRule::Winding,
                    Transform::identity(),
                    None,
                );
            }
        }
    }
}
