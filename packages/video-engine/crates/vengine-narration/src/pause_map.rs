use serde::{Deserialize, Serialize};
#[derive(Debug, Copy, Clone, Eq, PartialEq, Serialize, Deserialize)]
pub struct Gap {
    pub first: u32,
    pub end: u32,
}
pub struct Plan {
    cuts: Vec<Gap>,
}
impl Plan {
    /// Leave at least keep frames of silence. Never trim the leading/trailing
    /// room tone, gaps longer than keep+2*limit, or a protected beat.
    pub fn new(
        gaps: &[Gap],
        protected: &[Gap],
        frames: u32,
        keep: u32,
        limit: u32,
    ) -> Result<Self, &'static str> {
        if keep < 2 || limit == 0 || frames == 0 {
            return Err("invalid duration or handles");
        }
        if gaps.windows(2).any(|p| p[0].end > p[1].first)
            || gaps
                .iter()
                .chain(protected)
                .any(|g| g.end > frames || g.first >= g.end)
        {
            return Err("invalid interval");
        }
        let mut cuts = Vec::new();
        for g in gaps {
            let len = g.end - g.first;
            if g.first == 0
                || g.end == frames
                || len <= keep
                || len > keep.saturating_add(limit.saturating_mul(2))
                || protected.iter().any(|b| b.first < g.end && b.end > g.first)
            {
                continue;
            }
            let n = limit.min(len - keep);
            let first = g.first + (len - n) / 2;
            cuts.push(Gap {
                first,
                end: first + n,
            });
        }
        Ok(Self { cuts })
    }
    /// Returns the ranges to cut from the audio.
    pub fn cuts(&self) -> &[Gap] {
        &self.cuts
    }
    /// Converts the original frame number to its position after editing.
    pub fn map(&self, frame: u32) -> u32 {
        frame
            - self
                .cuts
                .iter()
                .take_while(|c| c.first < frame)
                .map(|c| frame.min(c.end) - c.first)
                .sum::<u32>()
    }
}
