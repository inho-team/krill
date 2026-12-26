//! Absolute-time chart transitions. A track starts at zero and holds each
//! target until the next cue, even when a render starts between shots.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cue {
    pub at: f64,
    pub duration: f64,
    pub value: f64,
}
pub struct Track(Vec<Cue>);
impl Track {
    /// Checks the order and spans of the cue list cues and makes a time track.
    pub fn new(cues: Vec<Cue>) -> Result<Self, &'static str> {
        let mut end = 0.;
        for cue in &cues {
            if cue.at < end
                || cue.duration <= 0.
                || !(cue.at + cue.duration).is_finite()
                || !cue.value.is_finite()
            {
                return Err("expected finite, non-overlapping cues with positive durations");
            }
            end = cue.at + cue.duration;
        }
        Ok(Self(cues))
    }
    /// Computes the state of the cue at time.
    pub fn sample(&self, time: f64) -> f64 {
        let i = self.0.partition_point(|c| c.at <= time);
        if i == 0 {
            return 0.;
        }
        let cue = self.0[i - 1];
        let prev = if i == 1 { 0. } else { self.0[i - 2].value };
        let k = ((time - cue.at) / cue.duration).clamp(0., 1.);
        let w = k * k * (3. - 2. * k);
        prev * (1. - w) + cue.value * w
    }
}
