//! 엔진 공통 기준값.

/// 최종 음량 기준.
#[derive(Clone, Copy, Debug)]
pub struct Audio {
    /// 목표 통합 음량(LUFS)
    pub target_lufs: f64,
    /// 트루 피크 상한(dBTP)
    pub true_peak_db: f64,
}

/// 최종 음량 기준. 렌더의 음량 정규화가 이 값을 쓴다.
pub fn audio() -> Audio {
    Audio {
        target_lufs: -14.0,
        true_peak_db: -1.5,
    }
}
