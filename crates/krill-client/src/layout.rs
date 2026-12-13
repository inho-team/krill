//! Layout editing, identifiers, and saving for the shared space, tab, and split layout.

use std::fmt;
use std::time::{SystemTime, UNIX_EPOCH};

pub mod edit;
pub mod save;
pub mod terminal;

/// Position of a pane in a split tree: 0 selects `a`, 1 selects `b`.
pub type PanePath = Vec<u8>;

/// A layout edit could not be applied.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EditError {
    /// The layout changed elsewhere and the edit no longer applies.
    Conflict,
    /// The edit violates a layout limit or refers to something that does not exist.
    Invalid(&'static str),
}

impl fmt::Display for EditError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Conflict => f.write_str("레이아웃이 다른 곳에서 바뀌었습니다"),
            Self::Invalid(reason) => f.write_str(reason),
        }
    }
}

impl std::error::Error for EditError {}

/// Creates a layout identifier from the current time and a random salt.
///
/// The form is `<microseconds since the epoch in base 36>-<random u32 in base 36>`.
///
/// # Errors
///
/// Returns [`EditError::Invalid`] if the clock is before the epoch or no randomness is available.
pub fn new_layout_id() -> Result<String, EditError> {
    let micros = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| EditError::Invalid("시계를 읽을 수 없습니다"))?
        .as_micros();
    let salt = u32::from_le_bytes(random_bytes()?);
    Ok(format!("{}-{}", base36(micros), base36(u128::from(salt))))
}

/// Creates a random request identifier of 32 lowercase hex characters.
///
/// # Errors
///
/// Returns [`EditError::Invalid`] if no randomness is available.
pub fn new_request_id() -> Result<String, EditError> {
    let bytes = random_bytes::<16>()?;
    Ok(bytes
        .iter()
        .flat_map(|byte| [byte >> 4, byte & 0x0f])
        .filter_map(|nibble| char::from_digit(u32::from(nibble), 16))
        .collect())
}

fn random_bytes<const N: usize>() -> Result<[u8; N], EditError> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| EditError::Invalid("난수를 만들 수 없습니다"))?;
    Ok(bytes)
}

fn base36(mut value: u128) -> String {
    let mut digits = Vec::new();
    loop {
        let digit = u32::try_from(value % 36).unwrap_or(0);
        digits.extend(char::from_digit(digit, 36));
        value /= 36;
        if value == 0 {
            break;
        }
    }
    digits.iter().rev().collect()
}
