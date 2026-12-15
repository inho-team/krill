//! Number conversions between daemon types and Dart-friendly types.

use anyhow::{Result, anyhow};

/// Converts a daemon `u64` to the `i64` that Dart reads as `int`.
///
/// # Errors
/// Returns `range:<field>:<value>` when the value exceeds `i64::MAX`.
pub(crate) fn int(value: u64, field: &'static str) -> Result<i64> {
    i64::try_from(value).map_err(|_| anyhow!("range:{field}:{value}"))
}

/// Converts a Dart `int` back to the `u64` the daemon expects.
///
/// # Errors
/// Returns `range:<field>:<value>` when the value is negative.
pub(crate) fn unsigned(value: i64, field: &'static str) -> Result<u64> {
    u64::try_from(value).map_err(|_| anyhow!("range:{field}:{value}"))
}

/// Narrows a `u32` from Dart to the daemon's `u8`.
///
/// # Errors
/// Returns `range:<field>:<value>` when the value exceeds `u8::MAX`.
pub(crate) fn byte(value: u32, field: &'static str) -> Result<u8> {
    u8::try_from(value).map_err(|_| anyhow!("range:{field}:{value}"))
}

#[cfg(test)]
mod tests {
    use super::{byte, int, unsigned};

    #[test]
    fn int_rejects_values_above_i64() {
        let error = int(u64::MAX, "cursor").unwrap_err().to_string();
        assert!(error.starts_with("range:cursor:"), "{error}");
        assert_eq!(int(42, "x").unwrap(), 42);
        assert_eq!(int(i64::MAX.unsigned_abs(), "x").unwrap(), i64::MAX);
    }

    #[test]
    fn unsigned_and_byte_reject_out_of_range() {
        assert_eq!(unsigned(7, "before").unwrap(), 7);
        assert!(
            unsigned(-1, "before")
                .unwrap_err()
                .to_string()
                .starts_with("range:before:")
        );
        assert_eq!(byte(9, "index").unwrap(), 9);
        assert!(
            byte(256, "index")
                .unwrap_err()
                .to_string()
                .starts_with("range:index:")
        );
    }
}
