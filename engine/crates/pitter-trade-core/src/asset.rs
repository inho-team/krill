//! Assets (currencies and coins) and amounts with a currency.

use std::fmt;
use std::str::FromStr;

use pitter_trade_error::{Result, TradeError};

use crate::Decimal;

/// Symbol of an asset, written in uppercase letters and digits such as `KRW`, `USDT` or `BTC`.
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Asset(String);

impl Asset {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl FromStr for Asset {
    type Err = TradeError;

    fn from_str(text: &str) -> Result<Self> {
        let ok = (1..=20).contains(&text.len())
            && text.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit());
        if ok {
            Ok(Self(text.to_string()))
        } else {
            Err(TradeError::invalid("asset symbol", text))
        }
    }
}

impl fmt::Display for Asset {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// An amount with a currency. Amounts in different currencies are never added (design section 8.2).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Money {
    pub amount: Decimal,
    pub asset: Asset,
}

impl Money {
    pub fn new(amount: Decimal, asset: Asset) -> Self {
        Self { amount, asset }
    }

    pub fn checked_add(&self, other: &Self) -> Result<Self> {
        if self.asset != other.asset {
            return Err(TradeError::invalid(
                "amounts in the same currency",
                format!("{self} + {other}"),
            ));
        }
        Ok(Self::new(
            self.amount.checked_add(&other.amount)?,
            self.asset.clone(),
        ))
    }
}

impl fmt::Display for Money {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} {}", self.amount, self.asset)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn money(amount: &str, asset: &str) -> Money {
        Money::new(amount.parse().unwrap(), asset.parse().unwrap())
    }

    #[test]
    fn asset_symbol_accepts_only_uppercase_letters_and_digits() {
        for ok in ["KRW", "USDT", "BTC", "1INCH"] {
            assert_eq!(ok.parse::<Asset>().unwrap().as_str(), ok);
        }
        for bad in ["", "btc", "KRW-BTC", "US DT", "원"] {
            assert_eq!(
                bad.parse::<Asset>().unwrap_err(),
                TradeError::invalid("asset symbol", bad)
            );
        }
    }

    #[test]
    fn adds_only_the_same_currency() {
        assert_eq!(
            money("5000", "KRW").checked_add(&money("2500.5", "KRW")).unwrap(),
            money("7500.5", "KRW")
        );
        let e = money("5000", "KRW").checked_add(&money("5", "USDT")).unwrap_err();
        assert_eq!(
            e,
            TradeError::invalid("amounts in the same currency", "5000 KRW + 5 USDT")
        );
    }
}
