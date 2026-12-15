//! Wire methods for the daemon's push gateway.

use serde::{Deserialize, Serialize};

/// Returns the public signing key and configured gateway.
pub const PUSH_INFO: &str = "push.info";
/// Associates a gateway handle with the calling remote device.
pub const PUSH_REGISTER: &str = "push.register";
/// Clears the calling remote device's gateway handle.
pub const PUSH_UNREGISTER: &str = "push.unregister";
/// Reports the foreground screen for the calling remote connection.
pub const PUSH_VIEW: &str = "push.view";
/// Sends a test notification to the calling remote device.
pub const PUSH_TEST: &str = "push.test";
/// Updates the gateway URL from a local connection.
pub const PUSH_GATEWAY_SET: &str = "push.gateway.set";

/// Information the app needs to register a push handle.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushInfoResult {
    /// The unpadded base64url Ed25519 public key.
    pub signing_key: String,
    /// The configured push gateway URL, if set.
    pub gateway: Option<String>,
}

/// A handle returned by the push gateway.
#[derive(Deserialize, Serialize)]
pub struct PushRegisterParams {
    /// Opaque registration handle, up to 64 characters.
    pub handle: String,
}

/// The screen visible to a device while its app is in the foreground.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case", tag = "kind", content = "id")]
pub enum PushScreen {
    /// A terminal or its associated agent chat.
    Terminal(u32),
    /// A specific Inbox item.
    Inbox(i64),
    /// A specific orchestration decision.
    Decision(i64),
}

/// Replaces the foreground screen reported by this connection.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushViewParams {
    /// The screen, or null when backgrounded or viewing an unrelated screen.
    pub screen: Option<PushScreen>,
}

/// The gateway's response to the test request.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushTestResult {
    /// Gateway HTTP status for the test notification.
    pub status: u16,
}

/// Updates persistent gateway configuration.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushGatewaySetParams {
    /// HTTPS gateway URL, or null to clear it.
    pub url: Option<String>,
}

/// Returns which notifications the daemon sends.
pub const PUSH_SETTINGS: &str = "push.settings";
/// Replaces which notifications the daemon sends.
pub const PUSH_SETTINGS_SET: &str = "push.settings.set";

/// Minutes in a day; quiet-hour bounds are below it.
pub const MINUTES_PER_DAY: u16 = 24 * 60;

/// A kind of notification a user can turn off.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PushKind {
    /// An agent is waiting for an answer.
    Blocked,
    /// An orchestration decision is waiting.
    Decision,
    /// An agent finished.
    Done,
    /// A new Inbox item arrived.
    Inbox,
}

impl PushKind {
    /// Every kind, in display order.
    pub const ALL: [Self; 4] = [Self::Blocked, Self::Decision, Self::Done, Self::Inbox];
}

/// Which notifications the daemon sends to every registered device.
///
/// Missing fields read as their defaults, so older files and clients keep everything on.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(default)]
pub struct PushSettings {
    /// Whether any notification is sent; test notifications ignore it.
    pub enabled: bool,
    /// Kinds that are not sent.
    pub muted: Vec<PushKind>,
    /// A daily span in the daemon's local time when nothing is sent.
    pub quiet: Option<QuietSpan>,
}

impl Default for PushSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            muted: Vec::new(),
            quiet: None,
        }
    }
}

impl PushSettings {
    /// Whether notices of `kind` are sent outside quiet hours.
    #[must_use]
    pub fn sends(&self, kind: PushKind) -> bool {
        self.enabled && !self.muted.contains(&kind)
    }

    /// Whether every muted kind appears once and the quiet span, if any, is valid.
    #[must_use]
    pub fn is_valid(&self) -> bool {
        let unique = self
            .muted
            .iter()
            .enumerate()
            .all(|(at, kind)| !self.muted.iter().skip(at + 1).any(|other| other == kind));
        unique && self.quiet.is_none_or(QuietSpan::is_valid)
    }
}

/// A daily span from `start` up to just before `end`, in minutes after local midnight.
///
/// An end earlier than the start wraps past midnight.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct QuietSpan {
    /// First quiet minute.
    pub start: u16,
    /// First minute that is not quiet.
    pub end: u16,
}

impl QuietSpan {
    /// Whether both bounds are minutes of a day and the span is not empty.
    #[must_use]
    pub fn is_valid(self) -> bool {
        self.start < MINUTES_PER_DAY && self.end < MINUTES_PER_DAY && self.start != self.end
    }

    /// Whether `minute` after local midnight falls in the span.
    #[must_use]
    pub fn contains(self, minute: u16) -> bool {
        if self.start <= self.end {
            self.start <= minute && minute < self.end
        } else {
            minute >= self.start || minute < self.end
        }
    }
}

/// Replaces the notification settings.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushSettingsSetParams {
    /// The new settings.
    pub settings: PushSettings,
}

#[cfg(test)]
mod tests {
    use super::{PushKind, PushSettings, QuietSpan};

    #[test]
    fn quiet_span_wraps_past_midnight() {
        let night = QuietSpan {
            start: 23 * 60,
            end: 7 * 60,
        };
        assert!(night.contains(23 * 60));
        assert!(night.contains(3 * 60));
        assert!(!night.contains(7 * 60));
        assert!(!night.contains(12 * 60));
        let lunch = QuietSpan {
            start: 12 * 60,
            end: 13 * 60,
        };
        assert!(lunch.contains(12 * 60 + 30));
        assert!(!lunch.contains(13 * 60));
        assert!(!QuietSpan { start: 60, end: 60 }.is_valid());
        assert!(
            !QuietSpan {
                start: 24 * 60,
                end: 60
            }
            .is_valid()
        );
        assert!(night.is_valid());
    }

    #[test]
    fn missing_fields_keep_notifications_on() {
        let settings: PushSettings = serde_json::from_str(r#"{"muted":["done"]}"#).unwrap();
        assert!(settings.enabled && settings.quiet.is_none());
        assert!(!settings.sends(PushKind::Done));
        assert!(settings.sends(PushKind::Inbox));
        let twice = PushSettings {
            muted: vec![PushKind::Done, PushKind::Done],
            ..PushSettings::default()
        };
        assert!(!twice.is_valid());
    }
}
