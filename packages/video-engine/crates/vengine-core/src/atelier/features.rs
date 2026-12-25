use super::*;

impl Canvas<'_> {
    /// 얼굴 지도 features에 투영된 콧방울을 기준으로 콧구멍과 콧등의 선을 단순화한다.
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

    /// 얼굴 지도 features의 두 콧방울을 기준으로 명암이 갈린 코끝에 아치형 먹선을 입힌다.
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

    /// 지도 크기 w, h와 시작 열 left, 입술 상하 경계 extents에서 주변 피부색을 보간해 밑칠의 입선을 지운다.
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
            let color = |y: usize| {
                self.target.data()[4 * (y * tw + x)..4 * (y * tw + x) + 4]
                    .try_into()
                    .unwrap()
            };
            let (a, b) = (color(top), color(bottom));
            for y in top + 1..bottom {
                let t = (y - top) as f32 / (bottom - top) as f32;
                let idx = 4 * (y * tw + x);
                self.target.data_mut()[idx..idx + 4].copy_from_slice(&mix(a, b, t));
            }
        }
    }

    /// 얼굴 지도 features의 입술 영역에서 양 끝과 중심을 구해 화풍과 종이색 비율 neutral에 맞는 입술을 그린다.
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

    /// 열별 안구 좌표 columns에서 중심 center와 양 끝의 상대 높이 ends를 기준으로 lid가 가리키는 눈꺼풀을 근사한다.
    /// 눈 높이 height로 제어점의 이동 범위를 제한한다.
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

    /// 명도장 tones와 재질 지도 map에서 눈의 가로 범위 span과 위쪽 경계 top을 기준으로 눈썹의 어두운 결을 따라 그린다. direction은 바깥쪽 방향이다.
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

    /// 영역 지도 regions에서 안구가 보이는 범위를 찾고 밑그림 layer와 명도장 tones에 맞춰 홍채, 눈꺼풀과 눈썹을 그린다.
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
            && self.colors.cloth[..3].iter().max().unwrap()
                - self.colors.cloth[..3].iter().min().unwrap()
                < 21;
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

    /// 명도장 field에서 배경 background와 재질 지도 regions의 피부를 피하고 어두운 면의 밝은 능선을 따라 가는 선을 긋는다.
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

    /// 명도장 field를 따라 재질 지도 map의 모발과 옷에 양끝이 가늘어지는 붓질을 더한다. split은 두 측광의 색을 구분한다.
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
