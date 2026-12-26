//! Venues and instruments. Connectors convert the venue's own notation (`KRW-BTC`, `BTCUSDT`).

use std::fmt;
use std::str::FromStr;

use pitter_trade_error::{Result, TradeError};

use crate::Asset;

/// A connected venue. Add an entry here when adding a connector.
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
            .ok_or_else(|| TradeError::invalid("venue", text))
    }
}

impl fmt::Display for Venue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/// One instrument on one venue. `base` is priced in `quote`.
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

/// Notation inside the engine: `upbit:BTC/KRW`.
impl fmt::Display for Instrument {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}:{}/{}", self.venue, self.base, self.quote)
    }
}

impl FromStr for Instrument {
    type Err = TradeError;

    fn from_str(text: &str) -> Result<Self> {
        let bad = || TradeError::invalid("instrument", text);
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
    fn reads_and_writes_an_instrument() {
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
    fn does_not_accept_venue_notation() {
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
                TradeError::invalid("instrument", bad)
            );
        }
    }
}
