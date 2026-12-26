use super::*;

impl Canvas<'_> {
    /// Draws eyelashes curving outward from both eyelids along the eyeball contours in the material map.
    pub(super) fn lash_strokes(&mut self, map: &Pixmap) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let mut edges = vec![[h, 0]; w];
        for (i, p) in map.pixels().iter().enumerate() {
            if p.red() != Surface::Eye as u8 {
                continue;
            }
            let x = i % map.width() as usize * w / map.width() as usize;
            let y = i / map.width() as usize * h / map.height() as usize;
            edges[x][0] = edges[x][0].min(y);
            edges[x][1] = edges[x][1].max(y);
        }
        let Some(left) = edges.iter().position(|a| a[0] < a[1]) else {
            return;
        };
        let right = edges.iter().rposition(|a| a[0] < a[1]).unwrap_or(left);
        let mid = (left + right) / 2;
        let mut start = left;
        while start <= right {
            let end = (start..=right)
                .find(|&x| edges[x][0] >= edges[x][1])
                .unwrap_or(right + 1);
            let span = (end - start) as f32;
            if span >= 15. {
                let sign = if start < mid { -1. } else { 1. };
                for (index, &[top, bottom]) in edges[start..end].iter().enumerate() {
                    let x = start + index;
                    let u = (index as f32 + 0.5) / span;
                    let fade = (u * (1. - u) * 4.).sqrt();
                    let height = (span * 0.28).max((bottom - top) as f32);
                    let radius = (height * 0.9).ceil() as usize;
                    for y in top.saturating_sub(radius)..=(bottom + radius).min(h - 1) {
                        if Surface::sample(Some(map), x, y, w, h) != Surface::Skin {
                            continue;
                        }
                        let upper = (top as f32 - y as f32) / height;
                        let lower = (y as f32 - bottom as f32) / height;
                        let plane = Palette::lid_plane(upper, u);
                        let shadow = (-(upper / 0.31).powi(2)).exp();
                        let fold = (-((lower - 0.34) / 0.17).powi(2)).exp();
                        let rim = (-((lower - 0.085) / 0.061).powi(2)).exp();
                        let shade = 1. - fade * (0.12 * shadow + 0.15 * fold);
                        let offset = (y * w + x) * 4;
                        let pixel = &mut self.target.data_mut()[offset..offset + 3];
                        for (channel, light) in pixel.iter_mut().zip([26., 15., 9.]) {
                            *channel = (*channel as f32 * shade
                                + fade * rim * light
                                + plane * (154. + 3. * light))
                                as u8;
                        }
                    }
                }
                for lower in [false, true] {
                    let count = if lower { 15 } else { 26 };
                    for k in 0..count {
                        let u = 0.12 + 0.84 * (k as f32 + self.random() * 0.8) / count as f32;
                        let x = if sign < 0. {
                            end - 1 - (span * u) as usize
                        } else {
                            start + (span * u) as usize
                        };
                        let y = edges[x][lower as usize] as f32;
                        let reach = span * (0.063 + 0.092 * u) * (0.69 + 0.61 * self.random());
                        let dy = reach * if lower { 0.74 } else { -1. };
                        let dx = sign * reach * (0.14 + u * 0.92);
                        let width = span * if lower { 0.012 } else { 0.021 };
                        let color = with_alpha(self.colors.dark, if lower { 0.46 } else { 0.64 });
                        let x = x as f32;
                        self.curve(
                            color,
                            color,
                            0.,
                            [x, y],
                            &[
                                [
                                    x + dx * 0.37,
                                    y + dy * 0.47,
                                    x + dx * 0.93,
                                    y + dy * 0.61,
                                    x + dx,
                                    y + dy,
                                ],
                                [
                                    x + dx * 0.88 - width,
                                    y + dy * 0.72,
                                    x + dx * 0.34 - width,
                                    y + dy * 0.36,
                                    x - width,
                                    y,
                                ],
                            ],
                        );
                    }
                }
            }
            start = end + 1;
        }
    }

    /// Adds grain with a small brush to the face and hair of the material map, following the underpainting brightness tones.
    pub(super) fn pigment_edges(&mut self, map: &Pixmap, tones: &ToneField) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let radius = (w.min(h) / 340).max(1);
        for (i, pixel) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
            let (x, y) = (i % w, i / w);
            let weight = match Surface::sample(Some(map), x, y, w, h) {
                Surface::Skin => 0.52,
                Surface::Hair => 0.35,
                Surface::Detail => 0.41,
                _ => continue,
            };
            let relief = Palette::pigment_relief(
                tones.mean(x, y, radius / 3),
                tones.mean(x, y, radius),
                tones.mean(x, y, radius * 4),
            );
            for value in &mut pixel[..3] {
                *value = (*value as f32 + 255. * weight * relief) as u8;
            }
        }
    }

    /// Draws side light on the outer contours of the material map, following normals and the tone field tones. With split, each side uses its own light color.
    pub(super) fn oil_backlight(
        &mut self,
        map: &Pixmap,
        normals: Option<&Pixmap>,
        tones: &ToneField,
        split: bool,
    ) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let radius = (w.min(h) / 36).max(2);
        let sky = self.colors.sky;
        let cold = sky[2] > sky[0];
        let low = (1.
            - ((0.29 * sky[0] as f32 + 0.59 * sky[1] as f32 + 0.12 * sky[2] as f32) / 255.) * 1.6)
            .clamp(0., 1.);
        let gain = if split { 0.74 } else { 0.64 * low };
        if gain < 0.015 {
            return;
        }
        let lamp = self.colors.glow;
        for y in 0..h {
            let foreground = |x: usize| {
                matches!(
                    Surface::sample(Some(map), x, y, w, h),
                    Surface::Hair | Surface::Skin | Surface::Knit
                )
            };
            let Some(start) = (0..w).find(|&x| foreground(x)) else {
                continue;
            };
            let end = (start..w).rfind(|&x| foreground(x)).unwrap_or(start);
            let span = radius.min((end - start) / 2);
            for right in [false, true] {
                if !split && right == cold {
                    continue;
                }
                let light = if split && !right {
                    self.colors.cloth
                } else {
                    lamp
                };
                for step in 0..span {
                    let x = if right { end - step } else { start + step };
                    if !foreground(x) {
                        break;
                    }
                    let plane = Plane::read(normals, x, y, w, h);
                    let incidence = plane.map_or(0.56, |p| if right { p.x } else { -p.x });
                    let contrast = tones.mean(x, y, 1) - tones.mean(x, y, radius / 2);
                    let strength =
                        Palette::contour_light(step as f32 / radius as f32, incidence, contrast);
                    let amount = gain * strength;
                    let index = 4 * (y * w + x);
                    for (value, c) in self.target.data_mut()[index..index + 3]
                        .iter_mut()
                        .zip(light)
                    {
                        let reflected = c as f32 * (1. - *value as f32 / 255.);
                        *value = (*value as f32 + reflected * amount).round() as u8;
                    }
                }
            }
        }
    }

    /// Shades the nose area of the face map by the material map, normals, brightness tones and whether side light split is on.
    pub(super) fn paint_nose(
        &mut self,
        face: &Pixmap,
        map: &Pixmap,
        normals: Option<&Pixmap>,
        tones: &ToneField,
        split: bool,
    ) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let spans = nostril_spans(face);
        let (Some(first), Some(last)) = (spans.first(), spans.last()) else {
            return;
        };
        let width = (last[2] - first[0] + 1) as f32 * w as f32 / face.width() as f32;
        let center = (last[2] + first[0]) as f32 * 0.5 * w as f32 / face.width() as f32;
        let base = (first[1] + first[3] + last[1] + last[3]) as f32 * 0.25 * h as f32
            / face.height() as f32;
        let radius = (0.21 * width).max(1.) as usize;
        for y in (base - width) as usize..h.min((base + 0.46 * width) as usize) {
            for x in (center - width) as usize..w.min((center + width) as usize) {
                if Surface::sample(Some(map), x, y, w, h) != Surface::Skin {
                    continue;
                }
                let Some(plane) = Plane::read(normals, x, y, w, h) else {
                    continue;
                };
                let dx = (x as f32 - center) / width;
                let dy = (y as f32 - base) / width;
                let focus = (-6.2 * dx * dx - 9.5 * (dy + 0.17).powi(2)).exp();
                let light = plane.nose_light(tones.mean(x, y, 1), tones.mean(x, y, radius));
                let tint = if split && light > 0. {
                    [0.98, 0.83, 1.]
                } else {
                    [1., 0.94, 0.86]
                };
                let index = 4 * (y * w + x);
                for (channel, dye) in self.target.data_mut()[index..index + 3]
                    .iter_mut()
                    .zip(tint)
                {
                    *channel = (*channel as f32 + 255. * dye * focus * light).round() as u8;
                }
            }
        }
    }

    /// Mixes the pigment at the lip edges up and down with the material map and face weights features, and softly paints below the eyelids.
    pub(super) fn soften_features(&mut self, map: &Pixmap, features: &Pixmap) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let step = (w.min(h) / 320).max(1);
        let radius = step * 2;
        let under = self.target.clone();
        for y in radius..h.saturating_sub(radius) {
            for x in step..w.saturating_sub(step) {
                let surface = Surface::sample(Some(map), x, y, w, h);
                if !matches!(surface, Surface::Skin | Surface::Detail) {
                    continue;
                }
                let [lip, lid, _] = facial_masks(Some(features), x, y, w, h);
                if surface == Surface::Skin && lip.max(lid) < 0.08 {
                    continue;
                }
                let mut pigment = [0.; 3];
                let mut weight = 0.;
                let mut contact = lip;
                for row in [y - radius, y - step, y + step, y + radius] {
                    for col in [x - step, x, x + step] {
                        if Surface::sample(Some(map), col, row, w, h) != Surface::Skin {
                            continue;
                        }
                        let [mouth, eye, _] = facial_masks(Some(features), col, row, w, h);
                        contact = contact.max(mouth);
                        let amount = mouth.max(eye) * if col == x { 1. } else { 0.58 };
                        weight += amount;
                        let i = 4 * (row * w + col);
                        for (a, v) in pigment.iter_mut().zip(&under.data()[i..i + 3]) {
                            *a += *v as f32 * amount;
                        }
                    }
                }
                if weight < 0.5 || (surface == Surface::Detail && contact < 0.32) {
                    continue;
                }
                let i = 4 * (y * w + x);
                for (v, avg) in self.target.data_mut()[i..i + 3].iter_mut().zip(pigment) {
                    let delta = avg / weight - *v as f32;
                    let mix = if surface == Surface::Detail {
                        0.39 * contact
                    } else {
                        0.27 * lip + 0.38 * lid
                    };
                    *v = (*v as f32 + mix * delta).round() as u8;
                }
            }
        }
    }

    /// Gathers skin colors from the material map regions within radius of the eyeball at x, y in the underpainting base and paints them over the eye.
    pub(super) fn painted_eye(
        base: &Pixmap,
        regions: Option<&Pixmap>,
        x: usize,
        y: usize,
        radius: usize,
    ) -> Rgba {
        let (w, h) = (base.width() as usize, base.height() as usize);
        let i = y * w + x;
        let eye = pixel_at(base.data(), 4 * i);
        let mut sum = [0usize; 3];
        let mut count = 0;
        for row in [y.saturating_sub(radius * 2), (y + radius * 2).min(h - 1)] {
            for col in [x.saturating_sub(radius), x, (x + radius).min(w - 1)] {
                if Surface::sample(regions, col, row, w, h) == Surface::Skin {
                    let offset = 4 * (row * w + col);
                    for (v, channel) in sum.iter_mut().zip(&base.data()[offset..offset + 3]) {
                        *v += *channel as usize;
                    }
                    count += 1;
                }
            }
        }
        if count > 0 {
            let [r, g, b] = sum.map(|v| (v / count) as u8);
            return Palette::orbit_pigment(eye, [r, g, b, 255]);
        }

        eye
    }

    /// Estimates the yarn direction from the collar and shoulder lines in the material map and draws reflections on folds and grooves for split lighting.
    pub(super) fn painted_knit(&mut self, map: &Pixmap, split: bool) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let mut hem = vec![h; w];
        for (x, col) in hem.iter_mut().enumerate() {
            if let Some(y) =
                (0..h).find(|&y| Surface::sample(Some(map), x, y, w, h) == Surface::Knit)
            {
                *col = y;
            }
        }
        let top = *hem.iter().min().unwrap_or(&h);
        let row = top + w.min(h) / 11;
        if row >= h {
            return;
        }
        let Some(left) = hem.iter().position(|&y| y <= row) else {
            return;
        };
        let right = hem.iter().rposition(|&y| y <= row).unwrap_or(left);
        if right <= left + w / 10 {
            return;
        }
        let radius = (right - left) as f32 * 0.5;
        let center = (left + right) as f32 * 0.5;
        let tilt = (hem[right - (right - left) / 6] as f32 - hem[left + (right - left) / 6] as f32)
            / radius;
        let tilt = tilt.clamp(-0.38, 0.38);
        for (x, &start) in hem.iter().enumerate() {
            let u = (x as f32 - center) / radius;
            for y in start..h {
                if Surface::sample(Some(map), x, y, w, h) != Surface::Knit {
                    continue;
                }
                let v = (y - top) as f32 / radius;
                let d = (y - start) as f32 / radius;
                let arc = v - tilt * u * 0.7 - 0.16 * (1. - u * u);
                let fold = arc + 0.051 * (4. * u + 1.7 * v).sin();
                let collar = (1. - (fold - 0.75) * 6.).clamp(0., 1.)
                    * ((1.07 - u.abs()) * 15.).clamp(0., 1.);
                let thread =
                    (u.clamp(-1., 1.).asin() * 106. + 2. * (8. * arc).cos() + 2. * v).sin();
                let rib = (0.5 + 0.5 * thread).powi(3);
                let welt = (fold * 16. + 1.2).cos();
                let drape =
                    (u.abs() - 0.78 - 0.56 * (v - 0.82) + 0.095 * (4.4 * v + u).sin()).abs();
                let shoulder = (-d * 6.).exp() * u.abs().min(1.)
                    + 0.36 * (-drape * 9.).exp() * (1.7 - v).clamp(0., 1.);
                let fiber = (u.abs() * 0.69 + 0.2) * (0.46 + 0.54 * rib) * (0.65 + 0.35 * welt);
                let gain = collar * fiber + (1. - collar) * shoulder;
                let nap = (51. * u + 9. * fold + 1.7 * (14. * u + 8. * d).sin()).sin();
                let rim = Palette::wool_rim(u, d, rib) * (0.92 + 0.18 * nap);
                let offset = (y * w + x) * 4;
                let pixel = &mut self.target.data_mut()[offset..offset + 4];
                let mut base = [pixel[0], pixel[1], pixel[2], 255];
                let bounce =
                    (1. - (base[0] as f32 + base[1] as f32 + base[2] as f32) / 690.).clamp(0., 1.);
                let basin = (1. - collar) * (1. - u.abs() * 0.72).max(0.);
                let shade = 1.
                    - basin * if split { 0.34 } else { 0.14 }
                    - collar * if split { 0.31 } else { 0.105 }
                    + collar * (0.067 * bounce + 0.087 * welt + 0.16 * (rib - 0.36) + 0.046 * nap)
                    - (1. - collar) * 0.25 * (-((drape - 0.103) * 14.).powi(2)).exp();
                for c in &mut base[..3] {
                    *c = (*c as f32 * shade) as u8;
                }
                let color = if split {
                    self.colors.yarn(
                        base,
                        u,
                        gain * 0.21
                            + collar * (0.011 + 0.135 * rib)
                            + rim * 0.31
                            + Palette::yarn_edge(u, d, rib) * (0.53 + 0.18 * nap),
                    )
                } else {
                    mix(
                        base,
                        self.colors.glow,
                        0.019 * gain + 0.008 * collar + 0.032 * rim,
                    )
                };
                pixel.copy_from_slice(&color);
            }
        }
    }

    /// Draws beard and fine wrinkles on the skin of the material map along the grain of the tone field tones, choosing pigment for the two side lights split.
    pub(super) fn facial_grain(&mut self, map: &Pixmap, tones: &ToneField, split: bool) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let scale = w.min(h) as f32 / 1000.;
        let radius = (scale * 5.).round().max(1.) as usize;
        let seed = self.seed;
        for y in 0..h {
            for x in 0..w {
                let surface = Surface::sample(Some(map), x, y, w, h);
                if surface != Surface::Skin {
                    continue;
                }
                let value = tones.mean(x, y, radius);
                let diff = tones.mean(x, y, 0) - value;
                let weight = Palette::grain(surface, diff, value);
                self.seed = Self::stroke_seed(seed, y * w + x);
                if weight.abs() < 0.034 || self.random() > 0.51 {
                    continue;
                }
                let angle = tones.tangent(x, y, 1, 0.94) + 0.66 * (self.random() - 0.5);
                let (dy, dx) = angle.sin_cos();
                let length = (1.1 + 2.7 * self.random()) * scale;
                let (u, v) = (x as f32, y as f32);
                let mut path = PathBuilder::new();
                path.move_to(u - dx * length, v - dy * length);
                path.quad_to(
                    u + dy * scale,
                    v - dx * scale,
                    u + dx * length,
                    v + dy * length,
                );
                let pigment = if weight < 0. {
                    self.colors.dark
                } else if split {
                    mix(self.colors.skin, self.colors.glow, 0.44)
                } else {
                    self.colors.glow
                };
                if let Some(path) = path.finish() {
                    self.target.stroke_path(
                        &path,
                        &solid_paint(with_alpha(pigment, (weight.abs() * 1.27).min(0.85))),
                        &Stroke {
                            width: (scale * 0.93).max(0.6),
                            ..Default::default()
                        },
                        Transform::identity(),
                        None,
                    );
                }
            }
        }
    }

    /// Layers wide strokes at screen scale over the background, leaving out the foreground. With split, the pigments of the two lights alternate.
    pub(super) fn wash_ground(&mut self, background: &[bool], scale: f32, split: bool) {
        let w = self.target.width() as usize;
        let h = self.target.height() as usize;
        let under = self.target.clone();
        for _ in 0..820 {
            let x = (self.random() * w as f32) as usize % w;
            let y = (self.random() * h as f32) as usize % h;
            if !background[y * w + x] {
                continue;
            }
            let u = x as f32 / w as f32;
            let v = y as f32 / h as f32;
            let tilt = -0.89 + 0.35 * (u * 15. + v * 9.).sin() + self.random() * 0.44;
            let (dy, dx) = tilt.sin_cos();
            let length = 31. + 94. * self.random();
            let width = 8. + 37. * self.random();
            let sx = 500. + (x as f32 - w as f32 * 0.5) / scale;
            let sy = 500. + (y as f32 - h as f32 * 0.5) / scale;
            let pixel = under.pixels()[y * w + x];
            let base = [pixel.red(), pixel.green(), pixel.blue(), 255];
            let pigment = if self.random() < 0.39 {
                self.colors.dark
            } else if split && self.random() > u {
                self.colors.cloth
            } else {
                self.colors.glow
            };
            let color = mix(base, pigment, if split { 0.51 } else { 0.16 });
            let bend = (self.random() - 0.5) * width * 1.7;
            for k in 0..6 {
                let shift = (k as f32 - 2.5) * width * 0.18;
                let span = length * (0.73 + 0.41 * self.random());
                let a = sx - dy * shift;
                let b = sy + dx * shift;
                self.curve(
                    with_alpha(color, 0.04),
                    with_alpha(color, 0.32),
                    width * 0.24,
                    [a - dx * span, b - dy * span],
                    &[[
                        a - dy * bend,
                        b + dx * bend,
                        a + dx * span * 0.67,
                        b + dy * span * 0.67,
                        a + dx * span,
                        b + dy * span,
                    ]],
                );
            }
        }
        for (i, pixel) in self.target.data_mut().chunks_exact_mut(4).enumerate() {
            if !background[i] {
                pixel.copy_from_slice(&under.data()[4 * i..4 * i + 4]);
            }
        }
    }

    /// Blends pigment by the material map and facial areas features, and shapes the face with the tone field tones and side light split.
    pub(super) fn blend_skin(
        &mut self,
        map: &Pixmap,
        features: Option<&Pixmap>,
        tones: &ToneField,
        split: bool,
    ) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        let under = self.target.clone();
        let step = (w.min(h) / 330).max(1);
        let radius = step * 2;
        for y in radius..h.saturating_sub(radius) {
            for x in radius..w.saturating_sub(radius) {
                if Surface::sample(Some(map), x, y, w, h) != Surface::Skin {
                    continue;
                }
                let mut sum = [0.; 3];
                let mut weight = 0.;
                for v in (y - radius..=y + radius).step_by(step) {
                    for u in (x - radius..=x + radius).step_by(step) {
                        if Surface::sample(Some(map), u, v, w, h) != Surface::Skin {
                            continue;
                        }
                        let k = 1.
                            / (1.
                                + ((x.abs_diff(u).pow(2) + y.abs_diff(v).pow(2)) as f32)
                                    / (radius * radius) as f32);
                        let offset = 4 * (v * w + u);
                        for (a, b) in sum.iter_mut().zip(&under.data()[offset..offset + 3]) {
                            *a += *b as f32 * k;
                        }
                        weight += k;
                    }
                }
                let index = 4 * (y * w + x);
                let pixel = &mut self.target.data_mut()[index..index + 3];
                let [lip, lid, nose] = facial_masks(features, x, y, w, h);
                let mean = sum.iter().sum::<f32>() / (765. * weight);
                let value = pixel.iter().map(|c| *c as f32).sum::<f32>() / 765.;
                let mix = Palette::sfumato(value, mean, lip.max(lid).max(nose));
                let levels = [step / 2, radius, 4 * radius].map(|r| tones.mean(x, y, r.max(1)));
                let glaze = Palette::plane_glaze([lip, lid, nose], levels, split);
                for ((c, avg), light) in pixel.iter_mut().zip(sum).zip(glaze) {
                    let pigment = *c as f32 + light;
                    let reflected = (avg / weight - pigment) * mix;
                    *c = (pigment + reflected * if split { 0.68 } else { 1. }).round() as u8;
                }
            }
        }
    }

    /// Builds up paint along the material map and surface normals, protecting the eyes and mouth in the face map features. With split, it mixes in side light.
    pub(super) fn oil_relief(
        &mut self,
        map: &Pixmap,
        normals: Option<&Pixmap>,
        features: Option<&Pixmap>,
        split: bool,
    ) {
        let (w, h) = (self.target.width() as usize, self.target.height() as usize);
        if w < 3 || h < 3 {
            return;
        }
        let scale = w.min(h) as f32 / 1000.;
        let mut height = vec![0f32; w * h];
        let pigment = self.target.clone();
        let seed = self.seed;
        for index in 0..9500 {
            self.seed = Self::stroke_seed(seed, index);
            let x = (self.random() * w as f32) as usize % w;
            let y = (self.random() * h as f32) as usize % h;
            let surface = Surface::sample(Some(map), x, y, w, h);
            if matches!(surface, Surface::Eye | Surface::Detail) {
                continue;
            }
            let angle = -0.8 + 1.24 * (x as f32 * 0.021 / scale + y as f32 * 0.015 / scale).sin();
            let direction = Plane::read(normals, x, y, w, h).map_or(angle, |p| p.flow(angle));
            let (dy, dx) = (direction + 1.45 * (self.random() - 0.5)).sin_cos();
            let size = match surface {
                Surface::Skin => {
                    if split {
                        0.53
                    } else {
                        0.44
                    }
                }
                Surface::Knit => 0.68,
                _ => 1.,
            };
            let length = (14. + self.random() * 52.) * scale * size;
            let width = (4. + self.random() * 15.) * scale * size;
            let reach = (length + width).ceil() as usize;
            let bend = self.random() - 0.5;
            let load = 0.2 + self.random() * 0.8;
            let sample = pigment.pixels()[y * w + x];
            let mut ink = [sample.red(), sample.green(), sample.blue()];
            if split && surface == Surface::Skin {
                if let Some(plane) = Plane::read(normals, x, y, w, h) {
                    ink = Palette::oil_scumble(ink, plane.side());
                }
            }
            let shade = 0.76 + 0.41 * load + 0.14 * bend;
            let frequency = (1.2 + self.random() * 1.21) * width / scale;
            for j in y.saturating_sub(reach)..=(y + reach).min(h - 1) {
                for i in x.saturating_sub(reach)..=(x + reach).min(w - 1) {
                    let (u, v) = (i as f32 - x as f32, j as f32 - y as f32);
                    let t = (u * dx + v * dy) / length;
                    if t.abs() >= 1. {
                        continue;
                    }
                    let r = (v * dx - u * dy) / width - bend * t * t;
                    if r.abs() + 0.18 * t * t >= 1. {
                        continue;
                    }
                    let edge = ((1. - r.abs() - 0.18 * t * t) * 8.).min(1.)
                        * ((1. - t.abs()) * 9.).min(1.);
                    let bristle = (r * frequency + (r * frequency * 0.57).sin()).sin()
                        + 0.56 * (r * frequency * 2.47).sin();
                    if matches!(surface, Surface::Skin | Surface::Knit)
                        && Surface::sample(Some(map), i, j, w, h) == surface
                    {
                        let [lip, eye, nose] = facial_masks(features, i, j, w, h);
                        let contact = Palette::dry_brush(load, bristle, lip.max(eye).max(nose));
                        let strength = edge
                            * contact
                            * (0.42 - t * 0.15)
                            * if surface == Surface::Knit {
                                0.51
                            } else if split {
                                1.28
                            } else {
                                0.64
                            };
                        let offset = (j * w + i) * 4;
                        let pixel = &mut self.target.data_mut()[offset..offset + 3];
                        for (channel, color) in pixel.iter_mut().zip(ink) {
                            let diff = (color as f32 * shade - *channel as f32).clamp(-62., 62.);
                            *channel = (*channel as f32 + strength * diff).round() as u8;
                        }
                    }
                    let layer = &mut height[j * w + i];
                    *layer += edge * (load * (1. + 0.116 * bristle + 0.54 * t) - *layer * 0.74);
                }
            }
        }
        for y in 1..h - 1 {
            for x in 1..w - 1 {
                let i = y * w + x;
                let slope = height[i + 1] + height[i + w] - height[i - 1] - height[i - w];
                let surface = Surface::sample(Some(map), x, y, w, h);
                if surface == Surface::Skin && split {
                    if let Some(plane) = Plane::read(normals, x, y, w, h) {
                        let pigment = mix(self.colors.cloth, self.colors.glow, plane.side());
                        let pixel = &mut self.target.data_mut()[4 * i..4 * i + 3];
                        let value = (pixel[0] as f32 + pixel[1] as f32 + pixel[2] as f32) / 765.;
                        let weight =
                            plane.scumble(height[i], value) * (1. - 0.42 * plane.z.max(0.));
                        for (channel, color) in pixel.iter_mut().zip(pigment) {
                            let base = *channel as f32;
                            *channel = (base + weight * (color as f32 - base)) as u8;
                        }
                    }
                }
                let gain = match surface {
                    Surface::Eye | Surface::Detail => 0.,
                    Surface::Skin => {
                        if split {
                            0.49
                        } else {
                            0.33
                        }
                    }
                    Surface::Hair => 0.33,
                    Surface::Knit => 0.68,
                    Surface::Unknown => 1.,
                };
                let light = (slope * 16. + (slope - 0.36).max(0.) * 21. + (height[i] - 0.8) * 11.)
                    .clamp(-28., 47.)
                    * gain;
                for c in &mut self.target.data_mut()[4 * i..4 * i + 3] {
                    *c = (*c as f32 + light).round() as u8;
                }
            }
        }
    }
}
