//! 금액과 수량의 십진수. 부동소수점을 거치지 않고 글자에서 읽고 글자로 쓴다.

use std::cmp::Ordering;
use std::fmt;
use std::str::FromStr;

use pitter_trade_error::{Result, TradeError};

/// 소수점 아래 자릿수의 상한. 거래소가 주는 값은 8자리 안팎이다.
const MAX_SCALE: u32 = 18;

/// `mantissa / 10^scale`. 끝의 0을 지운 꼴로만 쥐므로 같은 값은 같은 표현이다.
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

    /// 두 값을 같은 자릿수로 맞춘 가수. 넘치면 없다.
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

    /// 넘치면 조용히 틀린 값을 내지 않고 오류로 올린다.
    pub fn checked_add(&self, other: &Self) -> Result<Self> {
        self.aligned(other)
            .and_then(|(a, b, scale)| Some(Self::normalized(a.checked_add(b)?, scale)))
            .ok_or_else(|| TradeError::invalid("십진수 덧셈(범위 넘침)", format!("{self} + {other}")))
    }

    pub fn checked_sub(&self, other: &Self) -> Result<Self> {
        self.aligned(other)
            .and_then(|(a, b, scale)| Some(Self::normalized(a.checked_sub(b)?, scale)))
            .ok_or_else(|| TradeError::invalid("십진수 뺄셈(범위 넘침)", format!("{self} - {other}")))
    }
}

impl Ord for Decimal {
    fn cmp(&self, other: &Self) -> Ordering {
        match self.aligned(other) {
            Some((a, b, _)) => a.cmp(&b),
            // 자릿수를 맞추다 넘치는 것은 한쪽이 훨씬 큰 경우뿐이다. 부호와 정수부의 크기로 가린다.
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

    /// `"47067.60000000"`, `"66306000.0"`, `"-0.5"`, `"1.23E-6"` 꼴을 읽는다.
    fn from_str(text: &str) -> Result<Self> {
        let bad = || TradeError::invalid("십진수", text);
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
        // 지수는 소수점 자리를 옮긴다.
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
        // 소수점 앞에 적어도 한 자리가 오게 0을 채운다.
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
    fn 읽고_쓴_값이_같다() {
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
    fn 지수_표기를_읽는다() {
        assert_eq!(d("1.23E-6").to_string(), "0.00000123");
        assert_eq!(d("1e3").to_string(), "1000");
        assert_eq!(d("2.5e1").to_string(), "25");
        assert_eq!(d("1.0E-8"), d("0.00000001"));
    }

    #[test]
    fn 읽을_수_없는_글자는_받은_값을_담아_거절한다() {
        for text in ["", "-", ".", "1,000", "12a", "1e", "1e1.5", "NaN", "0x10", " 1"] {
            let e = text.parse::<Decimal>().unwrap_err();
            assert_eq!(e, TradeError::invalid("십진수", text), "{text}");
        }
        // 자릿수 상한을 넘는 값과 i128을 넘는 값
        assert!("0.0000000000000000001".parse::<Decimal>().is_err());
        assert!("9".repeat(40).parse::<Decimal>().is_err());
    }

    #[test]
    fn 자릿수가_달라도_같은_값은_같다() {
        assert_eq!(d("1.50"), d("1.5"));
        assert_eq!(d("100"), d("1e2"));
        assert!(d("0.1") < d("0.11"));
        assert!(d("-1") < d("0.0001"));
        assert!(d("10") > d("9.99999999"));
    }

    #[test]
    fn 더하고_뺀다() {
        assert_eq!(d("0.1").checked_add(&d("0.2")).unwrap(), d("0.3"));
        assert_eq!(d("1").checked_sub(&d("0.00000001")).unwrap(), d("0.99999999"));
        assert_eq!(d("5000").checked_add(&d("-5000")).unwrap(), Decimal::ZERO);
        assert!(d("1.5").checked_sub(&d("2")).unwrap().is_negative());
    }

    #[test]
    fn 넘치면_오류로_올린다() {
        let big = d(&"9".repeat(38));
        assert!(big.checked_add(&big).is_err());
        // 비교는 넘쳐도 순서를 가린다.
        assert!(big > d("0.000000000000000001"));
    }
}
