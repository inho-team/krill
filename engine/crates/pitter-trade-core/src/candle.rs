//! 캔들 하나.

use pitter_trade_error::{Result, TradeError};

use crate::{Decimal, Instrument, Interval};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candle {
    pub instrument: Instrument,
    pub interval: Interval,
    /// 시작 시각(UTC 밀리초). 간격의 경계에 맞는다.
    pub open_time_ms: i64,
    pub open: Decimal,
    pub high: Decimal,
    pub low: Decimal,
    pub close: Decimal,
    /// 기준 자산의 거래량.
    pub volume: Decimal,
    /// 닫혔으면 값이 더 바뀌지 않는다. 열려 있으면 마지막 캔들이고 실시간으로 바뀐다.
    pub closed: bool,
}

impl Candle {
    /// 값의 앞뒤가 맞는지 확인한다. 맞지 않으면 무엇이 틀렸는지와 받은 값을 담아 거절한다.
    pub fn validate(&self) -> Result<()> {
        let bad = |what: &'static str| Err(TradeError::invalid(what, format!("{self:?}")));
        if self.open_time_ms != self.interval.floor(self.open_time_ms) {
            return bad("캔들의 시작 시각(간격의 경계)");
        }
        let prices = [&self.open, &self.high, &self.low, &self.close];
        if prices.iter().any(|p| p.is_negative() || p.is_zero()) {
            return bad("캔들의 가격(0보다 커야 한다)");
        }
        if self.high < self.open || self.high < self.close || self.high < self.low {
            return bad("캔들의 고가(가장 높아야 한다)");
        }
        if self.low > self.open || self.low > self.close {
            return bad("캔들의 저가(가장 낮아야 한다)");
        }
        if self.volume.is_negative() {
            return bad("캔들의 거래량(0 이상이어야 한다)");
        }
        Ok(())
    }

    /// 다음 캔들의 시작 시각.
    pub fn close_time_ms(&self) -> i64 {
        self.open_time_ms + self.interval.millis()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn candle() -> Candle {
        Candle {
            instrument: "upbit:BTC/KRW".parse().unwrap(),
            interval: Interval::Min1,
            open_time_ms: 1_700_000_100_000,
            open: "66306000".parse().unwrap(),
            high: "66362000".parse().unwrap(),
            low: "66261000".parse().unwrap(),
            close: "66313000".parse().unwrap(),
            volume: "1.23456789".parse().unwrap(),
            closed: true,
        }
    }

    fn what(c: &Candle) -> &'static str {
        match c.validate().unwrap_err() {
            TradeError::Invalid { what, .. } => what,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn 앞뒤가_맞는_캔들을_받는다() {
        assert!(candle().validate().is_ok());
        assert_eq!(candle().close_time_ms(), 1_700_000_160_000);
        // 거래가 없던 캔들: 네 가격이 같고 거래량이 0이다.
        let flat = Candle {
            high: candle().open,
            low: candle().open,
            close: candle().open,
            volume: Decimal::ZERO,
            ..candle()
        };
        assert!(flat.validate().is_ok());
    }

    #[test]
    fn 틀린_곳을_가려_거절한다() {
        let c = Candle {
            open_time_ms: 1_700_000_100_001,
            ..candle()
        };
        assert_eq!(what(&c), "캔들의 시작 시각(간격의 경계)");
        let c = Candle {
            low: Decimal::ZERO,
            ..candle()
        };
        assert_eq!(what(&c), "캔들의 가격(0보다 커야 한다)");
        let c = Candle {
            high: "66300000".parse().unwrap(),
            ..candle()
        };
        assert_eq!(what(&c), "캔들의 고가(가장 높아야 한다)");
        let c = Candle {
            low: "66310000".parse().unwrap(),
            ..candle()
        };
        assert_eq!(what(&c), "캔들의 저가(가장 낮아야 한다)");
        let c = Candle {
            volume: "-1".parse().unwrap(),
            ..candle()
        };
        assert_eq!(what(&c), "캔들의 거래량(0 이상이어야 한다)");
    }
}
