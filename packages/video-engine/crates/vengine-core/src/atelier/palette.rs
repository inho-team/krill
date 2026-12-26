use super::*;

impl Palette {
    /// Computes the edge reflection from the horizontal position side in collar half-widths, the distance depth to the outline and how far the yarn stands out rib.
    pub(super) fn wool_rim(side: f32, depth: f32, rib: f32) -> f32 {
        let facing = ((side.abs() - 0.28) * 1.36).clamp(0., 1.);
        let grazing = (-depth.max(0.) * 7.2).exp();
        facing * grazing * (0.47 + 0.53 * rib.clamp(0., 1.))
    }

    /// Computes the shade under the eyes from the horizontal position u divided by the width between the eye corners and the height v relative to the eye-to-collar distance.
    pub(super) fn orbital_shadow(u: f32, v: f32) -> f32 {
        let side = (u.abs() - 0.32) / 0.238;
        let depth = (v - 0.094 + 0.05 * side * side + 0.018 * side) / 0.078;
        (1. - side * side - depth * depth).clamp(0., 1.)
    }

    /// Computes the share of paint to blend from the difference between local brightness value and surrounding brightness mean, reduced where the facial feature weight focus is high.
    pub(super) fn sfumato(value: f32, mean: f32, focus: f32) -> f32 {
        let contrast = ((value - mean).abs() * 4.2).min(1.);
        0.61 * (1. - contrast * contrast).powi(2) * (1. - 0.82 * focus.clamp(0., 1.))
    }

    /// Computes how much side light shows from the distance side from the collar center, the depth below the contour and the yarn curve rib.
    pub(super) fn yarn_edge(side: f32, depth: f32, rib: f32) -> f32 {
        let tilt = ((side.abs() - 0.27) / 0.72).clamp(0., 1.);
        let falloff = (-depth.max(0.) * 8.7).exp();
        tilt * tilt * (0.19 + 0.31 * rib.clamp(0., 1.)) * falloff
    }

    /// Computes the side light share and brightness of the nose tip and both wings at position u, relative to the nostril width, and height v.
    pub(super) fn nose_facet(u: f32, v: f32) -> (f32, f32) {
        let side = u.abs();
        let tip = side < 0.20 - 0.34 * v;
        let turn = u - 0.04 + 0.20 * v;
        let light = if turn > 0.21 {
            0.89
        } else if turn > 0. {
            0.42
        } else {
            0.04
        };
        let base = if tip {
            0.09 - 0.58 * side
        } else {
            -0.13 + 0.29 * (side - 0.33).abs()
        };
        let gain = if v > base {
            0.53
        } else if tip && v > -0.19 {
            0.99
        } else {
            0.90
        };
        (light, gain)
    }

    /// Computes the ink density of the nostril arch at position u, normalized by the full nostril width, and height v.
    pub(super) fn alar_ink(u: f32, v: f32) -> f32 {
        let x = (u.abs() - 0.29) / 0.158;
        let y = (v + 0.035 - 0.067 * x * x + 0.008 * x) / 0.061;
        ((1. - x * x - y * y) * 3.).clamp(0., 1.)
    }

    /// Layers the light color for the left-right position side, relative to the collar center, and reflectance gain over the knit base color.
    pub(super) fn yarn(&self, base: Rgba, side: f32, gain: f32) -> Rgba {
        let source = mix(self.cloth, self.glow, (0.5 + side * 0.67).clamp(0., 1.));
        mix(base, source, gain.clamp(0., 1.))
    }

    /// Computes the highlight strength from the local brightness value, the surrounding average shade and the hair coverage cover.
    pub(super) fn hair_sheen(value: f32, shade: f32, cover: f32) -> f32 {
        ((value - shade - 0.004) * 8.).clamp(0., 1.) * ((cover - 0.71) * 4.).clamp(0., 1.)
    }

    /// Computes the yarn highlight from the horizontal collar coordinate u and fold depth fold, and separates the grooves depending on ink.
    pub(super) fn ribbed_collar(u: f32, fold: f32, ink: bool) -> f32 {
        let side = (u.abs() / 1.12).min(1.);
        let roll = (u / 1.12).clamp(-1., 1.).asin();
        let angle = roll * if ink { 65. } else { 89. } + 0.73 * (fold * 6. + 0.94 * u).sin();
        let groove = angle.cos() > if ink { 0.49 } else { 0.23 };
        let hem = (fold - 0.87 + 0.103 * u).abs();
        let tuck = (fold - 0.53 - 0.083 * u).abs();
        let lower = fold > 0.87 - 0.103 * u;
        let light = if ink {
            0.23 + 0.17 * side.powi(2) + 0.48 * side.powi(7)
        } else {
            0.16 + 0.17 * side.powi(3) + 0.57 * side.powi(8)
        };
        let pressure = if hem < 0.032 || !ink && tuck < 0.032 {
            0.06
        } else if groove {
            0.21
        } else if lower {
            0.74
        } else if fold < 0.03 {
            1.4
        } else {
            1.
        };
        (light * pressure).min(1.)
    }

    /// Sets the reflectance of the folded plane from the left-right position u relative to the collar half-width and the distance depth down from the shoulder line.
    pub(super) fn pleat(u: f32, depth: f32) -> f32 {
        let arm = (u.abs() - 1.).max(0.);
        let seam = (arm - 0.57).abs();
        let fan = (arm - 0.60 - depth * 1.64).abs();
        if depth < 0.026 {
            0.95
        } else if depth < 0.165 * seam.min(0.8) + 0.027 {
            0.64
        } else if (depth - (0.15 - arm * 0.096)).abs() < 0.039 * (1. - arm).max(0.) {
            0.79
        } else if fan < depth * 0.42 && depth < 0.37 {
            0.45
        } else if depth < 0.22 && arm > 0.52 {
            0.17
        } else {
            0.
        }
    }

    /// Decides the sign and density of thin strokes from the local contrast relief and surrounding brightness value for the material surface.
    pub(super) fn grain(surface: Surface, relief: f32, value: f32) -> f32 {
        if surface != Surface::Skin {
            return 0.;
        }
        let strength = (relief.abs() - 0.018).max(0.);
        if relief < 0. {
            -(strength * (3.75 - value * 2.4)).min(0.73)
        } else {
            (strength * (0.41 + value * 1.13)).min(0.41)
        }
    }

    /// Computes how much underpainting shows through from the lip, eye-area and nose zones and the local brightness difference relief.
    pub(super) fn detail_weight(zones: [f32; 3], relief: f32) -> f32 {
        let [mouth, lid, nose] = zones;
        let anatomy = mouth.sqrt().max(lid * 0.8).max(nose);
        (anatomy * (0.43 + relief.abs() * 2.4)).clamp(0., 0.9)
    }

    /// Computes the snow coverage from the screen height row, rock slope, light exposure and weathering pattern strata.
    pub(super) fn snow_cover(row: f32, slope: f32, exposure: f32, strata: f32) -> f32 {
        let altitude = (0.32 - row) * 4.85;
        let deposit = altitude + 0.49 * exposure - 0.30 * slope.abs() + 0.86 * (strata - 0.5);
        ((deposit - 0.29) * 7.2 + 0.28).clamp(0., 1.)
    }

    /// Keeps the fine grain of eyebrows and lashes from the eyelid area lid and the vertical brightness contrast of the underdrawing.
    pub(super) fn brow_stroke(lid: f32, contrast: f32) -> f32 {
        let edge = (contrast.abs() - 0.012).max(0.);
        let weight = (lid * 2.4).clamp(0., 1.);
        let gain = if contrast < 0. { 1.18 } else { 0.68 };
        contrast.signum() * weight * (gain * edge).min(0.19)
    }

    /// Restores the contours of clumped paint from the facial zones and the differences between three brightness levels, and adjusts the color for the side light split.
    pub(super) fn plane_glaze(zones: [f32; 3], levels: [f32; 3], split: bool) -> [f32; 3] {
        let [lip, lid, nose] = zones;
        let [fine, local, broad] = levels;
        let feature = lip.max(lid).max(nose);
        let relief = (local - broad).clamp(-0.15, 0.15);
        let edge = (fine - local).clamp(-0.16, 0.16);
        let ridge = edge.max(0.) * (0.45 * nose + 0.21 * lip);
        let crease = edge.min(0.) * (0.42 * lid + 0.25 * lip + 0.12 * nose);
        let contrast =
            (0.21 - 0.12 * feature) * relief + (0.10 + 0.16 * lip) * edge + ridge + crease;
        let rose = lip * (0.9 - fine).max(0.);
        let shift = if split {
            [0.062, -0.008, 0.021]
        } else {
            [0.022, 0.017, -0.003]
        };
        shift.map(|dye| 255. * (contrast + dye * rose))
    }

    /// Computes the edge reflection from the relative distance depth to the outline, the light's angle of incidence and the brightness contrast of the underdrawing.
    pub(super) fn contour_light(depth: f32, incidence: f32, contrast: f32) -> f32 {
        let light = incidence.clamp(0., 1.);
        let edge = (1. - depth.clamp(0., 1.)).powi(3);
        let tooth = (0.56 + contrast * 4.6).clamp(0.08, 1.);
        edge * tooth * light.sqrt()
    }

    /// Computes the density of the fine grain from the differences between the underpainting brightness fine and the medium (local) and wide (broad) brush widths.
    pub(super) fn pigment_relief(fine: f32, local: f32, broad: f32) -> f32 {
        let grain = fine - local;
        let ridge = local - broad;
        let strength = (grain.abs() * 16. + ridge.abs() * 5.).min(1.);
        let pressure = (local * 3.1 - 0.06).clamp(0.18, 1.);
        (strength * pressure * (0.58 * grain + 0.19 * ridge)).clamp(-0.11, 0.12)
    }

    /// Computes the pigment brightness change from the distance upper below the upper eyelid edge, divided by the eye height, and the position u between the eye corners.
    pub(super) fn lid_plane(upper: f32, u: f32) -> f32 {
        if !(0.0..1.0).contains(&upper) {
            return 0.;
        }
        let fade = (4. * u * (1. - u)).clamp(0., 1.);
        let height = upper / (0.59 + 0.41 * fade);
        let arch = (-((height - 0.28) / 0.166).powi(2)).exp();
        let crease = (-((height - 0.565) / 0.092).powi(2)).exp();
        let root = (-(height / 0.084).powi(2)).exp();
        fade * (0.112 * arch - 0.084 * crease - 0.041 * root)
    }

    /// Restores the reflection and pupil density of the rendered eyeball source onto the semi-realistic eye color paint, and adds shade by the relative height depth between the eyelids.
    pub(super) fn cornea_glaze(paint: Rgba, source: Rgba, depth: f32) -> Rgba {
        let value = (source[0] as f32 + source[1] as f32 + source[2] as f32) / 765.;
        let pupil = ((0.31 - value) * 4.9).clamp(0., 1.);
        let glint = ((value - 0.6) * 4.2).clamp(0., 1.);
        let shadow = (1. - depth).powi(4);
        let strength = 0.21 + 0.54 * pupil + 0.43 * glint;
        let mut pigment = mix(paint, source, strength);
        for channel in &mut pigment[..3] {
            *channel = (*channel as f32 * (1. - (0.053 + 0.23 * shadow) * (1. - glint))) as u8;
        }
        pigment
    }

    /// Mixes in the surrounding skin color surround by the brightness of the eyeball base color eye, keeping the pupil and catchlight.
    pub(super) fn orbit_pigment(eye: Rgba, surround: Rgba) -> Rgba {
        let value = (eye[0] as f32 + eye[1] as f32 + eye[2] as f32) / 765.;
        let mid = ((value - 0.09) * 4.).clamp(0., 1.) * ((0.91 - value) * 6.).clamp(0., 1.);
        let glaze = mix(eye, surround, mid * 0.38);
        let bounce = ((value - 0.09) * 11.).clamp(0., 1.) * ((0.46 - value) * 5.).clamp(0., 1.);
        mix(glaze, [184, 139, 86, 255], bounce * 0.245)
    }

    /// Adds side light color to the midtones of the brush color ink by the share of light from the right, side.
    pub(super) fn oil_scumble(mut ink: [u8; 3], side: f32) -> [u8; 3] {
        let value = ink.iter().map(|v| *v as f32).sum::<f32>() / 765.;
        let mid = 4. * value * (1. - value);
        let cool = side * side * (3. - 2. * side);
        for (v, delta) in ink
            .iter_mut()
            .zip([14. - 19. * cool, -11. + 23. * cool, -4. + 6. * cool])
        {
            *v = (*v as f32 + mid * delta).round() as u8;
        }
        ink
    }

    /// Tints the paint color pixel with dye at density amount and keeps the light and shade of existing strokes.
    pub(super) fn stain(pixel: &mut [u8], dye: Rgba, amount: f32) {
        let light = |rgb: &[u8]| rgb[0] as f32 * 0.29 + rgb[1] as f32 * 0.59 + rgb[2] as f32 * 0.12;
        let value = light(pixel);
        let depth = (value / (light(&dye) + 1.)).min(1.);
        for (channel, color) in pixel.iter_mut().take(3).zip(dye) {
            let base = *channel as f32;
            let pigment = color as f32 * (0.37 + 0.63 * depth);
            *channel = (base + (pigment - base) * amount * (value / 32.).min(1.)).round() as u8;
        }
    }

    /// Separates the lit planes and shade of a monochrome oil painting from the skin brightness value and the left light share light by surface direction.
    pub(super) fn grisaille(value: f32, light: f32) -> f32 {
        let mid = (value * (255. - value) / 16256.25).clamp(0., 1.);
        let relief = (light - 0.5) * 21.;
        (value + mid * (relief + 1.) - 0.24 * (value - 159.).max(0.) * mid).clamp(0., 255.)
    }

    /// Glazes the skin midtones from the base color pigment and the wide-area brightness value, and controls the saturation of cool colors under split lighting.
    pub(super) fn oil_glaze(mut pigment: Rgba, value: f32, split: bool) -> Rgba {
        let mid = (4. * value * (1. - value)).clamp(0., 1.);
        let cool = ((pigment[1] as f32 - pigment[0] as f32) / 84.).clamp(0., 1.);
        let absorption = if split {
            [0.068 - 0.12 * cool, 0.21 + 0.12 * cool, 0.24 + 0.13 * cool]
        } else {
            [0.015, 0.021, 0.024]
        };
        for (channel, k) in pigment.iter_mut().zip(absorption) {
            *channel = (*channel as f32 * (1. - k * mid)).round() as u8;
        }
        pigment
    }

    /// Adds glaze to the semi-realistic base color pigment from the color difference between skin and background, with density set by the ground brightness ground, surrounding brightness broad and whether side light split is on.
    pub(super) fn skin_pigment(
        &self,
        mut pigment: Rgba,
        broad: f32,
        ground: f32,
        split: bool,
    ) -> Rgba {
        let warm = ((self.skin[0] as f32 - self.skin[2] as f32) / 125.).clamp(0., 1.);
        let cool = ((self.skin[2] as f32 - self.skin[0] as f32) / 95.).clamp(0., 1.);
        let shadow = (0.52 - broad).max(0.);
        let mid = (4. * broad * (1. - broad)).clamp(0., 1.);
        let low = (0.75 - ground).max(0.);
        let scarlet = (self.sky[0] as f32 - self.sky[1] as f32).max(0.) / 255.;
        let tint = if split {
            [0.093, 0.049, 0.011]
        } else {
            [0.092 * warm, -0.078 * scarlet, -0.075 * warm]
        };
        let density = if split {
            0.
        } else {
            let exposure = (broad - ground).clamp(0., 0.48);
            let high = ((broad - 0.32) * 3.6).clamp(0., 1.);
            warm * low * 0.022 - cool * 0.065 + (0.17 * exposure + 0.08 * low) * warm * high
        };
        let shift = if split {
            (broad - 0.38) * 0.21
        } else {
            -shadow * (0.09 - cool * 0.09)
        };
        for (channel, gain) in pigment.iter_mut().zip(tint) {
            *channel = (*channel as f32 + 255. * (mid * (gain - density) + shift)).round() as u8;
        }
        pigment
    }

    /// Computes the shadow density from the color pigment under the glaze and the brightness value, and keeps saturation for the side light share rim and split lighting.
    pub(super) fn oil_shadow(mut pigment: Rgba, value: f32, rim: f32, split: bool) -> Rgba {
        if split {
            let density =
                (4.0 * value * (1. - value)).clamp(0., 1.) * (1. - rim.clamp(0., 1.) * 0.83);
            for (channel, absorption) in pigment.iter_mut().zip([0.18, 0.25, 0.275]) {
                *channel = (*channel as f32 * (1. - density * absorption)).round() as u8;
            }
        }
        pigment
    }

    /// Transfers paint by the paint thickness load and the bristle marks, less where the facial feature weight focus is high.
    pub(super) fn dry_brush(load: f32, bristle: f32, focus: f32) -> f32 {
        let contact = ((load - 0.26) * 1.31 + bristle.abs() * 0.23).clamp(0., 1.);
        contact * (1. - focus.clamp(0., 1.) * 0.93)
    }

    /// Lowers the brush coverage on the lips, eye area and nostril wings of the face map zones according to the light-dark edge.
    pub(super) fn glaze_weight(zones: [f32; 3], edge: f32) -> f32 {
        let [lips, lid, nose] = zones;
        let focus = lips.max(0.84 * lid).max(0.91 * nose);
        1. - focus * (0.68 + (edge * 1.7).min(0.24))
    }

    /// Finds the boundary between the two complementary colors from normalized coordinates u, t and whether ink is used.
    pub(super) fn ribbon(&self, u: f32, t: f32, ink: bool) -> Rgba {
        let curl = (u * 5. + 7. * t).sin() * 0.12 + (t * 14. - u * 2.).cos() * 0.06;
        let sweep = (t * 7.4 + u * 3.5).sin() * 0.27 + (t * 13. - u).cos() * 0.07;
        let phase = t * 10.2 + u * 5.4 + curl * 5.3 + sweep * 3.4;
        let ribbon = if ink {
            let a = (u * 4.1 + t * 6.6).sin();
            let b = (t * 9.7 - u * 3.5).cos();
            let bend = (t * 10.1 + 3.7 * u - 0.77 * b + 0.94 * a).sin();
            let path = t * 1.02 + 0.25 * u + 0.19 * a - 0.13 * b + 0.09 * bend;
            let grain = (152. * path + bend).sin() * 0.028 + (483. * path).cos() * 0.011;
            u - 0.50 + 0.44 * bend + 0.16 * (phase + 0.9 * a).sin() + grain
        } else {
            let flow = t * 9.
                + u * 4.9
                + 0.64 * (u * 6.9 + t * 4.).sin()
                + 0.44 * (u * 5. - t * 3.2).sin();
            let band = (flow - 2.94).sin();
            if band > 0.76 {
                return mix(self.glow, self.dark, 0.45);
            }
            band - 0.04
        };
        if ink && ribbon.abs() < 0.062 {
            return if ribbon < 0. {
                mix(self.cloth, self.dark, 0.22)
            } else {
                mix(self.glow, self.dark, 0.43)
            };
        }
        if ribbon < 0. {
            self.cloth
        } else {
            mix(self.glow, self.dark, 0.18)
        }
    }

    /// Places the poster's backlight and color planes at normalized coordinates u and v from the ground brightness and the color temperature of the lights.
    pub(super) fn poster_ground(&self, u: f32, v: f32, ground: f32) -> Rgba {
        let warm = (self.glow[0] as f32 - self.glow[2] as f32) / 255.;
        let night = (1. - ground * 3.2).clamp(0., 1.);
        let contrast = (warm * 1.6 * night * 2.).clamp(0., 1.);
        let radius = (u - 0.5).hypot(v - 0.39);
        let edge = (0.5 + (0.374 - radius) * 500.).clamp(0., 1.);
        let halo = mix(self.dark, self.glow, 0.86 * edge);
        let wash = self.ink_ground(u, v, ground);
        let phase = v + 0.08 * (u * 5.2 + 3. * v).cos() + 0.025 * (u * 13.).sin();
        let band = if phase < 0.35 {
            0.26
        } else if phase < 0.52 {
            0.07
        } else {
            0.
        };
        let sky = mix(wash, self.glow, band * (ground * 1.34).min(1.));
        mix(sky, halo, contrast)
    }

    /// Sets the ink density and how much light color to mix at screen-ratio coordinates u and v for the background brightness ground.
    pub(super) fn ink_ground(&self, u: f32, v: f32, ground: f32) -> Rgba {
        let vivid = channel_range(self.sky) as f32 / 255.;
        let glow = (self.glow[2] as f32 - self.glow[0] as f32) / 255.;
        let key = (ground * 2.4 - 0.33).clamp(0., 1.);
        let warp = 0.042 * (u * 13. + v * 6.).sin()
            + 0.016 * (u * 32. - v * 21.).cos()
            + 0.007 * (v * 61. + u * 57.).sin();
        let wash = (1. - (v + warp - 0.43).abs() * 1.8).clamp(0., 1.);
        let cloud = (wash * 5.).floor() / 5.;
        let light = 0.05 + 0.18 * glow.max(0.) + 0.10 * key;
        let base = mix(
            self.dark,
            self.sky,
            (0.34 + key * 0.58 + vivid * 0.31).min(1.),
        );
        let shade = mix(self.dark, base, 0.67 + 0.33 * key);
        mix(mix(shade, base, wash), self.glow, cloud * light)
    }

    /// Compresses the skin brightness value toward the midtones by the surrounding brightness broad and the ground brightness.
    pub(super) fn oil_skin(value: f32, broad: f32, ground: f32) -> f32 {
        let key = ground.clamp(0., 1.);
        let pivot = 0.3 + key * 0.4;
        let range = (broad * 4.).clamp(0., 1.);
        let shift = (pivot - value) * (0.08 + key * 0.21) + (broad - value) * 0.14;
        (value + shift * range).clamp(0., 1.)
    }

    /// Sets the transmittance of a semi-realistic paint layer from the local brightness value and the ground color brightness.
    pub(super) fn oil_density(value: f32, ground: f32) -> f32 {
        let shadow = (1. - value).clamp(0., 1.);
        let low_key = (1. - ground * 2.4).clamp(0., 1.);
        1. - shadow * (0.075 + low_key * 0.52)
    }

    /// Computes complementary contrast as the negative dot product of colors a and b with their gray components removed.
    pub(super) fn opposition(a: Rgba, b: Rgba) -> f32 {
        let mean = |v: Rgba| (v[0] as f32 + v[1] as f32 + v[2] as f32) / 3.;
        let dot = (0..3)
            .map(|i| (a[i] as f32 - mean(a)) * (b[i] as f32 - mean(b)))
            .sum::<f32>();
        (-dot / (128. * 128.)).clamp(0., 1.)
    }

    /// Swaps the key colors of foreground and background for the style finish while keeping the local brightness value of the material surface.
    pub(super) fn reverse_key(&self, surface: Surface, value: f32, finish: Finish) -> Rgba {
        let print = matches!(finish, Finish::Print);
        let ink = matches!(finish, Finish::Ink);
        let ground = self.cloth;
        let figure = self.sky;
        match surface {
            Surface::Unknown => {
                if ink || print {
                    ground
                } else {
                    mix(self.dark, ground, (value * 2.55).clamp(0.55, 1.))
                }
            }
            Surface::Knit => mix(
                self.dark,
                figure,
                if print {
                    if value < 0.15 { 0.42 } else { 1. }
                } else {
                    (value * 2.9).clamp(0.05, 1.)
                },
            ),
            Surface::Skin if print => {
                if value < 0.28 {
                    figure
                } else {
                    ground
                }
            }
            Surface::Skin if ink => mix(
                self.dark,
                self.skin,
                if value < 0.25 {
                    0.36
                } else if value < 0.43 {
                    0.84
                } else {
                    1.
                },
            ),
            Surface::Hair | Surface::Detail => {
                mix(self.dark, figure, if value > 0.13 { 0.78 } else { 0.2 })
            }
            _ => self.skin,
        }
    }
}
