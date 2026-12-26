//! Reference values shared across the engine.

/// Final loudness target.
#[derive(Clone, Copy, Debug)]
pub struct Audio {
    /// Target integrated loudness (LUFS)
    pub target_lufs: f64,
    /// True peak ceiling (dBTP)
    pub true_peak_db: f64,
}

/// Final loudness target. Loudness normalization in the render uses these values.
pub fn audio() -> Audio {
    Audio {
        target_lufs: -14.0,
        true_peak_db: -1.5,
    }
}
