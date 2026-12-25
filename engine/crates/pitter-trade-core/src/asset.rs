//! 자산(통화와 코인)과 통화가 붙은 금액.

use std::fmt;
use std::str::FromStr;

use pitter_trade_error::{Result, TradeError};

use crate::Decimal;

/// 자산의 기호. `KRW`, `USDT`, `BTC`처럼 대문자와 숫자로 적는다.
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
            Err(TradeError::invalid("자산 기호", text))
        }
    }
}

impl fmt::Display for Asset {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

/// 통화가 붙은 금액. 통화가 다른 금액끼리는 더하지 않는다(설계 8.2절).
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
                "같은 통화의 금액",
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
    fn 자산_기호는_대문자와_숫자만_받는다() {
        for ok in ["KRW", "USDT", "BTC", "1INCH"] {
            assert_eq!(ok.parse::<Asset>().unwrap().as_str(), ok);
        }
        for bad in ["", "btc", "KRW-BTC", "US DT", "원"] {
            assert_eq!(
                bad.parse::<Asset>().unwrap_err(),
                TradeError::invalid("자산 기호", bad)
            );
        }
    }

    #[test]
    fn 같은_통화만_더한다() {
        assert_eq!(
            money("5000", "KRW").checked_add(&money("2500.5", "KRW")).unwrap(),
            money("7500.5", "KRW")
        );
        let e = money("5000", "KRW").checked_add(&money("5", "USDT")).unwrap_err();
        assert_eq!(e, TradeError::invalid("같은 통화의 금액", "5000 KRW + 5 USDT"));
    }
}
