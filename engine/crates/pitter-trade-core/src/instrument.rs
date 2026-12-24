//! 거래소와 종목. 거래소의 표기(`KRW-BTC`, `BTCUSDT`)는 연결기가 바꾼다.

use std::fmt;
use std::str::FromStr;

use pitter_trade_error::{Result, TradeError};

use crate::Asset;

/// 연결한 곳. 연결기를 더할 때 여기에 더한다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Venue {
    Upbit,
    Binance,
}

impl Venue {
    pub const ALL: [Self; 2] = [Self::Upbit, Self::Binance];

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Upbit => "upbit",
            Self::Binance => "binance",
        }
    }
}

impl FromStr for Venue {
    type Err = TradeError;

    fn from_str(text: &str) -> Result<Self> {
        Self::ALL
            .into_iter()
            .find(|v| v.as_str() == text)
            .ok_or_else(|| TradeError::invalid("거래소", text))
    }
}

impl fmt::Display for Venue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// 한 거래소의 한 종목. `base`를 `quote`로 값을 매긴다.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Instrument {
    pub venue: Venue,
    pub base: Asset,
    pub quote: Asset,
}

impl Instrument {
    pub fn new(venue: Venue, base: Asset, quote: Asset) -> Self {
        Self { venue, base, quote }
    }
}

/// 엔진 안의 표기: `upbit:BTC/KRW`.
impl fmt::Display for Instrument {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}/{}", self.venue, self.base, self.quote)
    }
}

impl FromStr for Instrument {
    type Err = TradeError;

    fn from_str(text: &str) -> Result<Self> {
        let bad = || TradeError::invalid("종목", text);
        let (venue, pair) = text.split_once(':').ok_or_else(bad)?;
        let (base, quote) = pair.split_once('/').ok_or_else(bad)?;
        Ok(Self::new(
            venue.parse().map_err(|_| bad())?,
            base.parse().map_err(|_| bad())?,
            quote.parse().map_err(|_| bad())?,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 종목을_읽고_쓴다() {
        for text in ["upbit:BTC/KRW", "binance:BTC/USDT"] {
            let instrument: Instrument = text.parse().unwrap();
            assert_eq!(instrument.to_string(), text);
        }
        let i: Instrument = "upbit:BTC/KRW".parse().unwrap();
        assert_eq!(
            (i.venue, i.base.as_str(), i.quote.as_str()),
            (Venue::Upbit, "BTC", "KRW")
        );
    }

    #[test]
    fn 거래소의_표기는_받지_않는다() {
        for bad in [
            "KRW-BTC",
            "BTCUSDT",
            "upbit:KRW-BTC",
            "okx:BTC/USDT",
            "upbit:btc/KRW",
            "upbit:BTC/",
        ] {
            assert_eq!(
                bad.parse::<Instrument>().unwrap_err(),
                TradeError::invalid("종목", bad)
            );
        }
    }
}
