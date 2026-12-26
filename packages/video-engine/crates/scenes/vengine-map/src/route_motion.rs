//! Distance-based progress on projected routes. The caller supplies the time
//! curve, including pauses. Screen coordinates are in one common space.
#[derive(serde::Serialize)]
pub struct Sample {
    pub point: [f64; 2],
    pub heading: f64,
    pub trail: Vec<[f64; 2]>,
}
pub struct Route {
    points: Vec<[f64; 2]>,
    distance: Vec<f64>,
    length: f64,
}
impl Route {
    /// Prepares the interpolation data for computing positions along the path path.
    pub fn new(path: &[[f64; 2]]) -> Result<Self, &'static str> {
        let mut points = path.to_vec();
        points.dedup();
        if points.len() < 2 {
            return Err("need two distinct vertices");
        }
        let mut distance = vec![0.];
        let mut total = 0.;
        for pair in points.windows(2) {
            let [x, y] = pair[0];
            let [a, b] = pair[1];
            let next = total + (a - x).hypot(b - y);
            if !next.is_finite() || next <= total {
                return Err("invalid segment");
            }
            distance.push(next);
            total = next;
        }
        Ok(Self {
            points,
            distance,
            length: total,
        })
    }
    /// Finds the position on the path at the progress progress.
    pub fn sample(&self, progress: f64) -> Sample {
        let d = if progress.is_nan() {
            0.
        } else {
            progress.clamp(0., 1.)
        } * self.length;
        let j = self.distance.partition_point(|&x| x < d).max(1);
        let i = j - 1;
        let [x, y] = self.points[i];
        let [a, b] = self.points[j];
        let k = (d - self.distance[i]) / (self.distance[j] - self.distance[i]);
        let point = if k == 1. {
            [a, b]
        } else {
            [x + (a - x) * k, y + (b - y) * k]
        };
        let mut trail = self.points[..j].to_vec();
        if point != [x, y] {
            trail.push(point)
        }
        Sample {
            point,
            heading: (b - y).atan2(a - x),
            trail,
        }
    }
}
