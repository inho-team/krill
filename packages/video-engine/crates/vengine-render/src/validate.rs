use vengine_core::Episode;

use crate::{Failure, registry};

/// episode를 검증한다. 장면의 `screen` 값은 받되 검사하지 않는다.
pub fn validate_episode(ep: &Episode) -> std::result::Result<(), Failure> {
    registry::validate(ep)
        .map_err(|errs| Failure::Validation(errs.iter().map(|e| e.to_string()).collect()))
}
