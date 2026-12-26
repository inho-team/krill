use super::*;

impl Canvas<'_> {
    /// Finds the bright hair ridges in the tone field and material map and draws highlight bands that match whether the complementary light split is on.
    pub(super) fn hair_glaze(&mut self, field: &ToneField, map: &Pixmap, split: bool) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let scale = w.min(h) as f32 / 1000.;
        let step = (scale * 11.).round().max(2.) as usize;
        let is_hair = |x: usize, y: usize| {
            x < w && y < h && Surface::sample(Some(map), x, y, w, h) == Surface::Hair
        };
        let mut ridges = Vec::new();
        for y in (step..h.saturating_sub(step)).step_by(step) {
            for x in (step..w.saturating_sub(step)).step_by(step) {
                if !is_hair(x, y) {
                    continue;
                }
                let mut cover = 0.;
                for j in [y - step, y, y + step] {
                    for i in [x - step, x, x + step] {
                        if is_hair(i, j) {
                            cover += 1.;
                        }
                    }
                }
                let value = field.mean(x, y, step / 2);
                let shade = field.mean(x, y, step * 2);
                let strength = Palette::hair_sheen(value, shade, cover / 9.);
                if strength > 0.045 {
                    ridges.push((strength, x, y));
                }
            }
        }
        ridges.sort_unstable_by(|a, b| b.0.total_cmp(&a.0));
        let mut picked: Vec<(usize, usize)> = Vec::new();
        let ink = matches!(self.finish, Finish::Ink);
        for (strength, x, y) in ridges {
            if picked.len() >= if ink { 4 } else { 14 } {
                break;
            }
            if picked
                .iter()
                .any(|&(u, v)| x.abs_diff(u).pow(2) + y.abs_diff(v).pow(2) < (step * 6).pow(2))
            {
                continue;
            }
            picked.push((x, y));
            let direction = field.tangent(x, y, step / 2, -0.67);
            let (dy, dx) = direction.sin_cos();
            let color = if split && x < w / 2 {
                self.colors.cloth
            } else {
                self.colors.glow
            };
            let intensity = if ink {
                0.47
            } else if split {
                0.38
            } else {
                0.16
            };
            for k in -6..=6 {
                let lateral = k as f32 * scale * 5.2;
                let jitter = (self.random() - 0.5) * scale * 14.;
                let u = x as f32 - dy * lateral + dx * jitter;
                let v = y as f32 + dx * lateral + dy * jitter;
                let fade = 1. - (k as f32 / 7.).powi(2);
                let span = scale * (18. + self.random() * 43.) * fade.sqrt();
                let width = scale * (3.5 + self.random() * 5.2);
                let line = field.lock_ribbon([u, v], direction, span, width * 0.52);
                if line.is_empty()
                    || line
                        .iter()
                        .any(|&[a, b]| a < 0. || b < 0. || !is_hair(a as usize, b as usize))
                {
                    continue;
                }
                let mut path = PathBuilder::new();
                path.move_to(line[0][0], line[0][1]);
                for &[a, b] in &line[1..] {
                    path.line_to(a, b);
                }
                path.close();
                if let Some(shape) = path.finish() {
                    let alpha = intensity * fade * (0.34 + strength * 0.66);
                    self.target.fill_path(
                        &shape,
                        &solid_paint(with_alpha(color, alpha)),
                        FillRule::Winding,
                        Transform::identity(),
                        None,
                    );
                }
            }
        }
    }

    /// Traces the top contour of the hair bounds in the material map regions and draws curls with narrow ends, matching ink.
    pub(super) fn crown(&mut self, regions: &Pixmap, bounds: [usize; 4], ink: bool) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let [left, top, right, bottom] = bounds;
        let width = (right - left) as f32;
        let dark = self.colors.dark;
        let count = if ink { 33 } else { 18 };
        for k in 0..count {
            let u = (k as f32 + self.random()) / count as f32;
            let x = left as f32 + width * (0.038 + 0.924 * u);
            let Some(row) = (top..bottom)
                .find(|&y| Surface::sample(Some(regions), x as usize, y, w, h) == Surface::Hair)
            else {
                continue;
            };
            let y = row as f32;
            let sign = if u < 0.57 { -1. } else { 1. };
            let sweep = 0.24 + 3.1 * u * (1. - u);
            let dx = sign * width * (0.11 + self.random() * 0.16) * sweep;
            let dy = width * (0.057 + self.random() * 0.105);
            let lift = (width * (0.026 + self.random() * 0.078)).min(y * 0.9);
            let root = y + dy;
            let end = y + (self.random() * 0.91 - 0.14) * dy;
            let light = if sign < 0. {
                self.colors.cloth
            } else {
                self.colors.glow
            };
            let curl = self.random() * 0.76;
            for (thickness, color) in [
                (0.092, dark),
                (if ink { 0.016 } else { 0.039 }, mix(dark, light, 0.82)),
            ] {
                let gap = width * thickness * sweep;
                let mut path = PathBuilder::new();
                path.move_to(x, root);
                let a = x + dx * (0.23 + curl * 0.22);
                let b = x + dx * (0.65 + curl * 0.17);
                let high = y - lift;
                let low = end + dy * (curl - 0.32);
                path.cubic_to(a, high, b, low, x + dx, end);
                path.cubic_to(b, low + gap * 0.21, a, high + gap, x, root);
                path.close();
                if let Some(p) = path.finish() {
                    self.target.fill_path(
                        &p,
                        &solid_paint(color),
                        FillRule::Winding,
                        Transform::identity(),
                        None,
                    );
                }
            }
        }
    }

    /// Finds where the forehead shows within the hair bounds of the material map and hangs a fringe there, matching ink.
    pub(super) fn fringe(&mut self, map: &Pixmap, bounds: [usize; 4], ink: bool) {
        let [left, top, right, bottom] = bounds;
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let span = (right - left) as f32;
        let scale = w.min(h) as f32 / 1000.;
        let width = span / scale;
        for (u, sweep, length) in [
            (0.37, -0.158, 0.159),
            (0.49, -0.14, 0.131),
            (0.57, 0.072, 0.107),
            (0.68, 0.108, 0.073),
        ] {
            let x = left + (span * u) as usize;
            let Some(y) =
                (top..bottom).find(|&y| Surface::sample(Some(map), x, y, w, h) == Surface::Skin)
            else {
                continue;
            };
            if y <= top + (span * 0.1) as usize || y >= top + (span * 0.39) as usize {
                continue;
            }
            let root = 500. + (x as f32 - w as f32 * 0.5) / scale;
            let base = 500. + (y as f32 - h as f32 * 0.5) / scale;
            let dx = sweep * width;
            let dy = length * width;
            let dark = self.colors.dark;
            let rim = if dx < 0. {
                self.colors.cloth
            } else {
                self.colors.glow
            };
            for (weight, color) in [
                (0.54, dark),
                (if ink { 0.076 } else { 0.17 }, mix(dark, rim, 0.54)),
            ] {
                self.curve(
                    color,
                    color,
                    0.,
                    [root, base - 0.54 * dy],
                    &[
                        [
                            root + dx * 0.09,
                            base + dy * 0.22,
                            root + dx * 0.85,
                            base + dy * 0.09,
                            root + dx,
                            base + dy * 0.77,
                        ],
                        [
                            root + dx * (0.86 - weight),
                            base + dy * 0.27,
                            root - dx * weight,
                            base + dy * 0.15,
                            root,
                            base - 0.54 * dy,
                        ],
                    ],
                );
            }
        }
    }

    /// Finds where loose hairs start and end on both head contours of the material map; with split, the highlight color changes with the side light.
    pub(super) fn loose_hair(&mut self, map: &Pixmap, split: bool) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let scale = w.min(h) as f32 / 1000.;
        let mut bounds = vec![[w, 0]; h];
        for (y, row) in bounds.iter_mut().enumerate() {
            for x in 0..w {
                if Surface::sample(Some(map), x, y, w, h) == Surface::Hair {
                    row[0] = row[0].min(x);
                    row[1] = row[1].max(x);
                }
            }
        }
        let Some(top) = bounds.iter().position(|r| r[0] < r[1]) else {
            return;
        };
        let end = bounds.iter().rposition(|r| r[0] < r[1]).unwrap_or(top);
        if end - top < 12 {
            return;
        }
        let height = (end - top) as f32;
        let widest = bounds
            .iter()
            .map(|r| r[1].saturating_sub(r[0]))
            .max()
            .unwrap_or(0);
        for side in 0..2 {
            let sign = if side == 0 { -1. } else { 1. };
            let source = if split && side == 0 {
                self.colors.cloth
            } else {
                self.colors.glow
            };
            for _ in 0..85 {
                let y0 = top + (self.random() * height * 0.84) as usize;
                let y1 = (y0 + (height * (0.083 + 0.29 * self.random())) as usize).min(end);
                let mid = (y0 + y1) / 2;
                if bounds[y0..=y1]
                    .iter()
                    .any(|r| r[1].saturating_sub(r[0]) < widest * 4 / 9)
                {
                    continue;
                }
                let x0 = bounds[y0][side] as f32;
                let x1 = bounds[y1][side] as f32;
                let xm = bounds[mid][side] as f32;
                if (x0 - x1).abs() > height * 0.23 || (xm - (x0 + x1) * 0.5).abs() > height * 0.093
                {
                    continue;
                }
                let length = (y1 - y0) as f32;
                let curl = matches!(self.finish, Finish::Soft) && height > widest as f32 * 0.58;
                let bow = height * (0.013 + 0.053 * self.random()) * if curl { 1.39 } else { 1. };
                for k in 0..4 {
                    let drift = (k as f32 - 1.5) * scale * 2.6;
                    let bend = xm + sign * bow + drift;
                    let mut path = PathBuilder::new();
                    path.move_to(x0 - sign * scale * 12., y0 as f32);
                    path.cubic_to(
                        bend + (x0 - xm) * 0.51,
                        y0 as f32 + 0.42 * length,
                        bend + (x1 - xm) * 0.46,
                        y1 as f32 - 0.39 * length,
                        x1 - sign * scale * 7. + drift,
                        y1 as f32,
                    );
                    let color = mix(
                        self.colors.dark,
                        source,
                        if split {
                            0.15 + 0.61 * self.random()
                        } else {
                            0.17 * self.random()
                        },
                    );
                    let weight = 0.065 + 0.21 * self.random();
                    let width = (scale * (0.55 + 2.36 * self.random())).max(0.42)
                        * if curl && k == 1 { 2.7 } else { 1. };
                    if let Some(path) = path.finish() {
                        self.target.stroke_path(
                            &path,
                            &solid_paint(with_alpha(color, weight)),
                            &Stroke {
                                width,
                                ..Default::default()
                            },
                            Transform::identity(),
                            None,
                        );
                    }
                }
            }
        }
    }

    /// Finds the center and width of the head in the region map regions and draws hair strands that bend along the edges of the tone field.
    pub(super) fn locks(&mut self, field: &ToneField, regions: &Pixmap) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let unit = w.min(h) as f32 / 1000.;
        let hair = |x: usize, y: usize| {
            x < w && y < h && Surface::sample(Some(regions), x, y, w, h) == Surface::Hair
        };
        let mut bounds = [w, h, 0, 0];
        for y in (0..h).step_by(3) {
            for x in (0..w).step_by(3) {
                if hair(x, y) {
                    bounds = [
                        bounds[0].min(x),
                        bounds[1].min(y),
                        bounds[2].max(x),
                        bounds[3].max(y),
                    ];
                }
            }
        }
        let [left, top, right, bottom] = bounds;
        if left >= right || top >= bottom {
            return;
        }
        let width = (right - left) as f32;
        let height = (bottom - top) as f32;
        let curl = (1.8 - height / width * 1.45).clamp(0.15, 1.);
        let print = matches!(self.finish, Finish::Print);
        let ink = matches!(self.finish, Finish::Ink);
        let split = self.colors.cloth[0] > self.colors.cloth[1].saturating_add(95)
            && self.colors.glow[0] < 95;
        if split && (ink || print) {
            self.crown(regions, bounds, ink);
            self.fringe(regions, bounds, ink);
        }
        let radius = (unit * 9.).max(1.) as usize;
        for _ in 0..if ink && split {
            330
        } else if ink {
            690
        } else if print && split {
            210
        } else if print {
            460
        } else {
            1150
        } {
            let x = left as f32 + width * self.random();
            let y = top as f32 + height * self.random();
            let (u, v) = (x as usize, y as usize);
            if !hair(u, v) {
                continue;
            }
            let a = (x - left as f32) / width - 0.54;
            let b = (y - top as f32) / height - 0.57;
            let theta = field.tangent(u, v, (radius / 3).max(1), a.atan2(-b));
            let theta = if split && (print || ink) {
                theta * 0.45 + 0.55 * ((a * 3.8).sin() - 0.4)
            } else {
                theta
            };
            let (dy, dx) = theta.sin_cos();
            let r = unit * (13. + self.random() * if print || ink { 81. } else { 39. });
            let bend = r * (0.14 + curl * (0.37 + 0.46 * (a * 31. + b * 14.).sin()));
            let light = if split && a < 0. {
                self.colors.cloth
            } else {
                self.colors.glow
            };
            let bright = self.random()
                < if split {
                    0.54
                } else if print {
                    0.24
                } else {
                    0.27
                };
            let pigment = if bright { light } else { self.colors.dark };
            let alpha = if print && split {
                0.64
            } else if ink && split {
                0.41
            } else if print {
                0.87
            } else if ink {
                0.59
            } else {
                0.23
            };
            let thickness = unit
                * (if split && print {
                    6.8
                } else if ink {
                    2.1
                } else {
                    0.9
                } + self.random().powi(3)
                    * if split && print {
                        22.
                    } else if split {
                        10.
                    } else {
                        4.
                    });
            if !hair(
                (x + dy * bend * 0.5) as usize,
                (y - dx * bend * 0.5) as usize,
            ) {
                continue;
            }
            if [-1., 1.]
                .iter()
                .any(|sign| !hair((x + sign * dx * r) as usize, (y + sign * dy * r) as usize))
            {
                continue;
            }
            let mut path = PathBuilder::new();
            path.move_to(x - dx * r, y - dy * r);
            for sign in [1., -1.] {
                let d = -bend + sign * thickness;
                let (cx, cy) = (x - dy * d, y + dx * d);

                path.quad_to(cx, cy, x + sign * dx * r, y + sign * dy * r);
            }
            path.close();
            if let Some(path) = path.finish() {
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
