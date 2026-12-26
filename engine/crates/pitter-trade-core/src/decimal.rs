//! Decimal numbers for amounts and quantities. Read from text and written as text, never through floating
//! point.

use std::cmp::Ordering;
use std::fmt;
use std::str::FromStr;

use pitter_trade_error::{Result, TradeError};

/// Upper limit on digits after the decimal point. Exchanges give values with around 8 digits.
const MAX_SCALE: u32 = 18;

/// `mantissa / 10^scale`. Always held with trailing zeros removed, so equal values have the same
/// representation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub struct Decimal {
    mantissa: i128,
    scale: u32,
}

impl Decimal {
    pub const ZERO: Self = Self {
        mantissa: 0,
        scale: 0,
    };

    fn normalized(mut mantissa: i128, mut scale: u32) -> Self {
        while scale > 0 && mantissa % 10 == 0 {
            mantissa /= 10;
            scale -= 1;
        }
        Self { mantissa, scale }
    }

    pub fn from_int(value: i64) -> Self {
        Self {
            mantissa: i128::from(value),
            scale: 0,
        }
    }

    pub fn is_zero(&self) -> bool {
        self.mantissa == 0
    }

    pub fn is_negative(&self) -> bool {
        self.mantissa < 0
    }

    /// Mantissas of both values at the same scale. None on overflow.
    fn aligned(&self, other: &Self) -> Option<(i128, i128, u32)> {
        let scale = self.scale.max(other.scale);
        let a = self
            .mantissa
            .checked_mul(10_i128.checked_pow(scale - self.scale)?)?;
        let b = other
            .mantissa
            .checked_mul(10_i128.checked_pow(scale - other.scale)?)?;
        Some((a, b, scale))
    }

    /// On overflow, raises an error instead of silently returning a wrong value.
    pub fn checked_add(&self, other: &Self) -> Result<Self> {
        self.aligned(other)
            .and_then(|(a, b, scale)| Some(Self::normalized(a.checked_add(b)?, scale)))
            .ok_or_else(|| {
                TradeError::invalid("decimal addition (out of range)", format!("{self} + {other}"))
            })
    }

    pub fn checked_sub(&self, other: &Self) -> Result<Self> {
        self.aligned(other)
            .and_then(|(a, b, scale)| Some(Self::normalized(a.checked_sub(b)?, scale)))
            .ok_or_else(|| {
                TradeError::invalid("decimal subtraction (out of range)", format!("{self} - {other}"))
            })
    }
}

impl Ord for Decimal {
    fn cmp(&self, other: &Self) -> Ordering {
        match self.aligned(other) {
            Some((a, b, _)) => a.cmp(&b),
            // Aligning the scales overflows only when one side is far larger. Decide by the sign and the size
            // of the integer part.
            None => {
                let sign = self.mantissa.signum().cmp(&other.mantissa.signum());
                if sign != Ordering::Equal {
                    return sign;
                }
                let whole = |d: &Self| d.mantissa / 10_i128.pow(d.scale);
                whole(self).cmp(&whole(other))
            }
        }
    }
}

impl PartialOrd for Decimal {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl FromStr for Decimal {
    type Err = TradeError;

    /// Reads forms such as `"47067.60000000"`, `"66306000.0"`, `"-0.5"` and `"1.23E-6"`.
    fn from_str(text: &str) -> Result<Self> {
        let bad = || TradeError::invalid("decimal", text);
        let (number, exponent) = match text.find(['e', 'E']) {
            Some(at) => (&text[..at], text[at + 1..].parse::<i32>().map_err(|_| bad())?),
            None => (text, 0),
        };
        let (negative, digits) = match number.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, number.strip_prefix('+').unwrap_or(number)),
        };
        let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
        if whole.is_empty() && fraction.is_empty() {
            return Err(bad());
        }
        let mut mantissa: i128 = 0;
        for c in whole.chars().chain(fraction.chars()) {
            let digit = c.to_digit(10).ok_or_else(bad)?;
            mantissa = mantissa
                .checked_mul(10)
                .and_then(|m| m.checked_add(i128::from(digit)))
                .ok_or_else(bad)?;
        }
        // The exponent moves the decimal point.
        let mut scale = i64::try_from(fraction.len()).map_err(|_| bad())? - i64::from(exponent);
        if scale < 0 {
            let shift = u32::try_from(-scale).map_err(|_| bad())?;
            mantissa = 10_i128
                .checked_pow(shift)
                .and_then(|p| mantissa.checked_mul(p))
                .ok_or_else(bad)?;
            scale = 0;
        }
        let normalized = Self::normalized(
            if negative { -mantissa } else { mantissa },
            u32::try_from(scale).map_err(|_| bad())?,
        );
        if normalized.scale > MAX_SCALE {
            return Err(bad());
        }
        Ok(normalized)
    }
}

impl fmt::Display for Decimal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let sign = if self.mantissa < 0 { "-" } else { "" };
        let digits = self.mantissa.unsigned_abs().to_string();
        let scale = self.scale as usize;
        if scale == 0 {
            return write!(f, "{sign}{digits}");
        }
        // Pad with zeros so at least one digit comes before the decimal point.
        let padded = format!("{digits:0>width$}", width = scale + 1);
        let (whole, fraction) = padded.split_at(padded.len() - scale);
        write!(f, "{sign}{whole}.{fraction}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(text: &str) -> Decimal {
        text.parse().unwrap()
    }

    #[test]
    fn reads_and_writes_the_same_value() {
        for (text, written) in [
            ("47067.60000000", "47067.6"),
            ("66306000.0", "66306000"),
            ("0.00001000", "0.00001"),
            ("-0.5", "-0.5"),
            ("0", "0"),
            ("-0.0", "0"),
            (".5", "0.5"),
            ("5.", "5"),
            ("+12", "12"),
        ] {
            assert_eq!(d(text).to_string(), written, "{text}");
            assert_eq!(d(written), d(text), "{text}");
        }
    }

    #[test]
    fn reads_exponent_notation() {
        assert_eq!(d("1.23E-6").to_string(), "0.00000123");
        assert_eq!(d("1e3").to_string(), "1000");
        assert_eq!(d("2.5e1").to_string(), "25");
        assert_eq!(d("1.0E-8"), d("0.00000001"));
    }

    #[test]
    fn rejects_unreadable_text_with_the_value_it_got() {
        for text in ["", "-", ".", "1,000", "12a", "1e", "1e1.5", "NaN", "0x10", " 1"] {
            let e = text.parse::<Decimal>().unwrap_err();
            assert_eq!(e, TradeError::invalid("decimal", text), "{text}");
        }
        // A value over the scale limit and a value over i128
        assert!("0.0000000000000000001".parse::<Decimal>().is_err());
        assert!("9".repeat(40).parse::<Decimal>().is_err());
    }

    #[test]
    fn equal_values_are_equal_at_different_scales() {
        assert_eq!(d("1.50"), d("1.5"));
        assert_eq!(d("100"), d("1e2"));
        assert!(d("0.1") < d("0.11"));
        assert!(d("-1") < d("0.0001"));
        assert!(d("10") > d("9.99999999"));
    }

    #[test]
    fn adds_and_subtracts() {
        assert_eq!(d("0.1").checked_add(&d("0.2")).unwrap(), d("0.3"));
        assert_eq!(d("1").checked_sub(&d("0.00000001")).unwrap(), d("0.99999999"));
        assert_eq!(d("5000").checked_add(&d("-5000")).unwrap(), Decimal::ZERO);
        assert!(d("1.5").checked_sub(&d("2")).unwrap().is_negative());
    }

    #[test]
    fn raises_an_error_on_overflow() {
        let big = d(&"9".repeat(38));
        assert!(big.checked_add(&big).is_err());
        // Comparison still finds the order on overflow.
        assert!(big > d("0.000000000000000001"));
    }
}
