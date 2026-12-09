//! Terminal size ownership shared between desktop and phone viewers.

use serde::{Deserialize, Serialize};

use crate::api::TermId;

/// Returns one terminal to the size its desktop viewers last requested.
pub const RECLAIM: &str = "term.size.reclaim";
/// Returns every terminal left at a phone size to its desktop size.
pub const RESTORE_ALL: &str = "term.size.restore_all";
/// Reads the policy applied when a phone viewer leaves.
pub const POLICY: &str = "term.size.policy";
/// Changes the policy applied when a phone viewer leaves.
pub const SET_POLICY: &str = "term.size.set_policy";

/// Longest delay accepted for an automatic restore, in minutes.
pub const MAX_RESTORE_MINUTES: u32 = 24 * 60;

/// Kind of client that opened a terminal stream.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ViewerRole {
    /// A desktop app or command-line attachment.
    #[default]
    Desktop,
    /// A phone that takes over the terminal size while it is attached.
    Phone,
}

/// Which client currently decides the terminal size.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SizeMode {
    /// Desktop viewers decide the size.
    #[default]
    Desktop,
    /// An attached phone decides the size; desktop requests are remembered only.
    PhoneDriving,
    /// The phone left and its size remains until it is restored.
    PhoneSized,
}

/// Size ownership of one terminal.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct TermSize {
    /// Current owner of the size.
    pub mode: SizeMode,
    /// Unix time in milliseconds at which a phone size returns to the desktop size.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restore_at_ms: Option<u64>,
}

/// What happens to a phone size after the phone leaves.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SizePolicy {
    /// Minutes until the desktop size returns, or `None` to keep the phone size.
    pub restore_after_minutes: Option<u32>,
}

impl SizePolicy {
    /// Policy used until the user picks another: restore after five minutes.
    pub const DEFAULT: Self = Self {
        restore_after_minutes: Some(5),
    };

    /// Whether the delay is absent or between one minute and [`MAX_RESTORE_MINUTES`].
    #[must_use]
    pub const fn is_valid(self) -> bool {
        match self.restore_after_minutes {
            None => true,
            Some(minutes) => minutes >= 1 && minutes <= MAX_RESTORE_MINUTES,
        }
    }
}

impl Default for SizePolicy {
    fn default() -> Self {
        Self::DEFAULT
    }
}

/// Names one terminal.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ReclaimParams {
    /// Terminal to return to its desktop size.
    pub id: TermId,
}

/// Terminals that returned to their desktop size.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RestoreAllResult {
    /// Restored terminals in identifier order.
    pub ids: Vec<TermId>,
}

/// Selects a terminal's policy, or the computer default when absent.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct PolicyParams {
    /// Terminal whose policy to read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<TermId>,
}

/// Policies in effect for a terminal or for the computer.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PolicyResult {
    /// Computer default for terminals without their own policy.
    pub default: SizePolicy,
    /// The terminal's own policy, when one is set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terminal: Option<SizePolicy>,
    /// Policy that applies when the phone leaves.
    pub effective: SizePolicy,
}

/// Changes a terminal's policy, or the computer default when `id` is absent.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SetPolicyParams {
    /// Terminal whose policy changes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<TermId>,
    /// New policy; `None` clears a terminal's own policy and is invalid for the default.
    pub policy: Option<SizePolicy>,
}
