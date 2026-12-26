//! A single candle.

use pitter_trade_error::{Result, TradeError};

use crate::{Decimal, Instrument, Interval};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candle {
    pub instrument: Instrument,
    pub interval: Interval,
    /// Open time (UTC milliseconds). Falls on an interval boundary.
    pub open_time_ms: i64,
    pub open: Decimal,
    pub high: Decimal,
    pub low: Decimal,
    pub close: Decimal,
    /// Volume in the base asset.
    pub volume: Decimal,
    /// Once closed, the values never change. While open, it is the last candle and changes in real time.
    pub closed: bool,
}

impl Candle {
    /// Checks that the values are consistent. If not, rejects them with what is wrong and the value received.
    pub fn validate(&self) -> Result<()> {
        let bad = |what: &'static str| Err(TradeError::invalid(what, format!("{self:?}")));
        if self.open_time_ms != self.interval.floor(self.open_time_ms) {
            return bad("candle open time (interval boundary)");
        }
        let prices = [&self.open, &self.high, &self.low, &self.close];
        if prices.iter().any(|p| p.is_negative() || p.is_zero()) {
            return bad("candle price (must be greater than 0)");
        }
        if self.high < self.open || self.high < self.close || self.high < self.low {
            return bad("candle high (must be the highest)");
        }
        if self.low > self.open || self.low > self.close {
            return bad("candle low (must be the lowest)");
        }
        if self.volume.is_negative() {
            return bad("candle volume (must be 0 or more)");
        }
        Ok(())
    }

    /// Open time of the next candle.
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
    fn accepts_a_consistent_candle() {
        assert!(candle().validate().is_ok());
        assert_eq!(candle().close_time_ms(), 1_700_000_160_000);
        // A candle with no trades: all four prices are equal and the volume is 0.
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
    fn rejects_and_names_what_is_wrong() {
        let c = Candle {
            open_time_ms: 1_700_000_100_001,
            ..candle()
        };
        assert_eq!(what(&c), "candle open time (interval boundary)");
        let c = Candle {
            low: Decimal::ZERO,
            ..candle()
        };
        assert_eq!(what(&c), "candle price (must be greater than 0)");
        let c = Candle {
            high: "66300000".parse().unwrap(),
            ..candle()
        };
        assert_eq!(what(&c), "candle high (must be the highest)");
        let c = Candle {
            low: "66310000".parse().unwrap(),
            ..candle()
        };
        assert_eq!(what(&c), "candle low (must be the lowest)");
        let c = Candle {
            volume: "-1".parse().unwrap(),
            ..candle()
        };
        assert_eq!(what(&c), "candle volume (must be 0 or more)");
    }
}
