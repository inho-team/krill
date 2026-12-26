use super::*;

impl Canvas<'_> {
    /// Makes a random starting point from seed and the stroke index that does not depend on whether earlier strokes were skipped.
    pub(super) fn stroke_seed(seed: u32, index: usize) -> u32 {
        let n = seed.wrapping_add((index as u32).wrapping_mul(0x9e3779b1));
        let n = (n ^ (n >> 16)).wrapping_mul(0x7feb352d);
        let n = (n ^ (n >> 15)).wrapping_mul(0x846ca68b);
        n ^ (n >> 16)
    }

    /// Updates the current seed and returns a random number from 0 up to but not including 1.
    pub(super) fn random(&mut self) -> f32 {
        self.seed = self.seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (self.seed >> 8) as f32 / 16777216.
    }
    /// Fills path p, if there is one, with a gradient from a to b. A path that could not be built because it has no area has nothing to draw.
    pub(super) fn fill(&mut self, p: Option<Path>, a: Rgba, b: Rgba) {
        if let Some(p) = p {
            self.paint(p, a, b, 0.);
        }
    }
    /// Paints path p from color a to b. Draws only the outline when width w is positive, and fills it otherwise.
    pub(super) fn paint(&mut self, p: Path, a: Rgba, b: Rgba, w: f32) {
        let r = p.bounds();
        let mut brush = solid_paint(a);
        if a != b && r.width() > 0. && r.height() > 0. {
            let c = |v: Rgba| Color::from_rgba8(v[0], v[1], v[2], v[3]);
            if let Some(shader) = LinearGradient::new(
                Point::from_xy(r.left(), r.top()),
                Point::from_xy(r.right(), r.bottom()),
                vec![GradientStop::new(0., c(a)), GradientStop::new(1., c(b))],
                SpreadMode::Pad,
                Transform::identity(),
            ) {
                brush.shader = shader;
            }
        }
        let s = self.target.width().min(self.target.height()) as f32 / 1000.;
        let t = Transform::from_row(
            s,
            0.,
            0.,
            s,
            (self.target.width() as f32 - 1000. * s) / 2.,
            (self.target.height() as f32 - 1000. * s) / 2.,
        );
        if w > 0. {
            self.target.stroke_path(
                &p,
                &brush,
                &Stroke {
                    width: w,
                    line_cap: LineCap::Round,
                    ..Default::default()
                },
                t,
                None,
            );
            return;
        }
        self.target
            .fill_path(&p, &brush, FillRule::Winding, t, None);
        if matches!(self.finish, Finish::Wash) && a[3] > 64 {
            for _ in 0..6 {
                let dx = self.random() * 20. - 10.;
                let dy = self.random() * 18. - 9.;
                self.target.fill_path(
                    &p,
                    &solid_paint(with_alpha(a, 0.085)),
                    FillRule::Winding,
                    t.pre_translate(dx, dy),
                    None,
                );
            }
        }
    }
    /// Fills the ellipse with center (x, y) and radii (w, h) from color a to b.
    pub(super) fn oval(&mut self, x: f32, y: f32, w: f32, h: f32, a: Rgba, b: Rgba) {
        if let Some(p) =
            Rect::from_xywh(x - w, y - h, w * 2., h * 2.).and_then(PathBuilder::from_oval)
        {
            self.paint(p, a, b, 0.)
        }
    }
    /// Draws a curve of width w from start through the control and end points in segments, going from color a to b.
    pub(super) fn curve(
        &mut self,
        a: Rgba,
        b: Rgba,
        w: f32,
        start: [f32; 2],
        segments: &[[f32; 6]],
    ) {
        let mut p = PathBuilder::new();
        p.move_to(start[0], start[1]);
        for &[x, y, u, v, m, n] in segments {
            p.cubic_to(x, y, u, v, m, n)
        }
        if let Some(p) = p.finish() {
            self.paint(p, a, b, w)
        }
    }
    /// Softly layers color at strength around center within radii.
    pub(super) fn glaze(&mut self, center: [f32; 2], radii: [f32; 2], color: Rgba, strength: f32) {
        let c = with_alpha(color, strength / 24.);
        for i in 1..=24 {
            let r = i as f32 / 24.;
            self.oval(center[0], center[1], radii[0] * r, radii[1] * r, c, c);
        }
    }
}
