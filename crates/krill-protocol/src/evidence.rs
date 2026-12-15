//! How a completed task or ticket was confirmed.

use std::str::FromStr;

use serde::{Deserialize, Serialize};

/// How a completion was confirmed.
///
/// Tasks use `Verified`, `Reported` and `Coordinator`; tickets use
/// `Verified`, `Reported` and `User`. A completion recorded before this
/// value existed carries no evidence at all.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Evidence {
    /// The daemon ran the fence checks itself and they passed.
    Verified,
    /// A worker or bot said it was done and nobody checked.
    Reported,
    /// The coordinator marked the task completed by hand.
    Coordinator,
    /// The user marked the ticket done or confirmed it.
    User,
}

impl Evidence {
    /// Returns the stored and wire name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Verified => "verified",
            Self::Reported => "reported",
            Self::Coordinator => "coordinator",
            Self::User => "user",
        }
    }
}

impl FromStr for Evidence {
    type Err = ();

    /// Parses a stored name.
    ///
    /// # Errors
    ///
    /// Returns `Err(())` for any name other than the four values.
    fn from_str(name: &str) -> Result<Self, Self::Err> {
        match name {
            "verified" => Ok(Self::Verified),
            "reported" => Ok(Self::Reported),
            "coordinator" => Ok(Self::Coordinator),
            "user" => Ok(Self::User),
            _ => Err(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Evidence;

    #[test]
    fn evidence_names_round_trip() {
        let all = [
            (Evidence::Verified, "verified"),
            (Evidence::Reported, "reported"),
            (Evidence::Coordinator, "coordinator"),
            (Evidence::User, "user"),
        ];
        for (value, name) in all {
            assert_eq!(value.as_str(), name);
            assert_eq!(name.parse::<Evidence>(), Ok(value));
            assert_eq!(serde_json::to_value(value).unwrap(), name);
        }
        assert!("done".parse::<Evidence>().is_err());
    }
}
