use super::*;

#[derive(Deserialize)]
pub(super) struct LineSpec {
    points: Vec<[f32; 2]>,
    #[serde(default)]
    smooth: bool,
    #[serde(default)]
    width: Option<f32>,
    #[serde(default = "default_accent")]
    ink: Ink,
    at: TimeRef,
    #[serde(default)]
    until: Option<TimeRef>,
    #[serde(default = "default_dur")]
    dur: f32,
}

impl LineSpec {
    pub(super) fn parse(v: &Value) -> std::result::Result<Self, String> {
        let spec: Self = serde_json::from_value(v.clone()).map_err(|e| e.to_string())?;
        if !(2..=4096).contains(&spec.points.len())
            || spec
                .points
                .iter()
                .flatten()
                .any(|x| !(0.0..=1.0).contains(x))
            || !spec.points.windows(2).any(|w| w[0] != w[1])
        {
            return Err(
                "give 2 to 4096 coordinates between 0 and 1, not all the same point".into(),
            );
        }
        if spec.dur <= 0.0 || spec.width.is_some_and(|w| !(1.0..=80.0).contains(&w)) {
            return Err("dur must be positive and width must be 1 to 80".into());
        }
        Ok(spec)
    }

    pub(super) fn prepare(self, c: &Ctx, idx: usize, w: f32, h: f32) -> Result<Prepared> {
        let (at, until) = c.times(idx, &self.at, &self.until)?;
        let mut path = vec![(self.points[0][0] * w, self.points[0][1] * h)];
        for pair in self.points.windows(2) {
            let [x, y] = pair[0];
            let [dx, dy] = [pair[1][0] - x, pair[1][1] - y];
            let n = if self.smooth { 32 } else { 1 };
            for j in 1..=n {
                let t = j as f32 / n as f32;
                path.push(((x + dx * t) * w, (y + dy * t * t * (3.0 - 2.0 * t)) * h));
            }
        }
        let mut ready = c.strokes(vec![path], self.ink, at, self.dur, until);
        if let (Some(width), Prepared::Stroke(s, _)) = (self.width, &mut ready) {
            s.width = width * c.s;
        }
        Ok(ready)
    }
}
