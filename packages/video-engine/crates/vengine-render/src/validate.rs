use vengine_core::Episode;

use crate::{Failure, registry};

/// Validates the episode. A scene's `screen` value is accepted but not checked.
pub fn validate_episode(ep: &Episode) -> std::result::Result<(), Failure> {
    registry::validate(ep)
        .map_err(|errs| Failure::Validation(errs.iter().map(|e| e.to_string()).collect()))
}
