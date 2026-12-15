//! Status bar meters: AI usage, sleep prevention, and remote connections.
//!
//! Like the right panel, the meter opens its own event subscription on the
//! workspace's connection and keeps only the `usage` and `power` events. Remote
//! connections have no event, so they are read again on a slow timer.

use std::sync::Arc;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures::StreamExt;
use futures::channel::mpsc::{UnboundedReceiver, UnboundedSender, unbounded};
use gpui::{
    AsyncApp, Context, IntoElement, Render, SharedString, WeakEntity, Window, div, prelude::*, px,
    rgb,
};
use krill_client::{Client, ClientError, events::EventLines};
use krill_protocol::api::{Empty, Event, REMOTE_STATUS, RemoteStatusResult};
use krill_protocol::power::{self, PowerStatus, SetModeParams};
use krill_protocol::usage::{LIMITS, LimitsResult, ProviderLimits};
use serde_json::Value;

use crate::{meter_model, theme};

/// How long opening the event subscription may take.
const OPEN_TIMEOUT: Duration = Duration::from_secs(10);
/// How long one request may take.
const CALL_TIMEOUT: Duration = Duration::from_secs(15);
/// How often remote connections are read again.
const POLL: Duration = Duration::from_secs(30);

/// A message from the subscription thread.
enum Feed {
    Opened(Arc<EventLines>),
    Usage,
    Power,
    Ended,
}

/// What the status bar shows besides the terminal count.
pub struct Meter {
    client: Arc<Client>,
    lines: Option<Arc<EventLines>>,
    limits: Vec<ProviderLimits>,
    power: Option<PowerStatus>,
    /// Remote connections, unless the daemon has no remote access.
    remote: Option<u32>,
    /// Whether a sleep prevention change runs.
    setting: bool,
}

impl Meter {
    /// Opens the meter's event subscription on `client` and reads every meter once.
    pub fn new(client: Arc<Client>, cx: &mut Context<'_, Self>) -> Self {
        let meter = Self {
            client,
            lines: None,
            limits: Vec::new(),
            power: None,
            remote: None,
            setting: false,
        };
        meter.subscribe(cx);
        meter.load_limits(cx);
        meter.load_power(cx);
        Self::poll(cx);
        meter
    }

    /// Latest limits of every provider, in display order.
    #[must_use]
    pub fn limits(&self) -> &[ProviderLimits] {
        &self.limits
    }

    fn subscribe(&self, cx: &mut Context<'_, Self>) {
        let (sender, receiver) = unbounded();
        let client = Arc::clone(&self.client);
        let spawned = thread::Builder::new()
            .name("krill-desktop-meter".into())
            .spawn(move || read(&client, &sender));
        // Without the thread the meters are still read once and on the timer.
        if spawned.is_ok() {
            cx.spawn(async move |this, cx| receive(this, receiver, cx).await)
                .detach();
        }
    }

    fn poll(cx: &mut Context<'_, Self>) {
        cx.spawn(async move |this, cx| {
            while this.update(cx, |this, cx| this.load_remote(cx)).is_ok() {
                cx.background_executor().timer(POLL).await;
            }
        })
        .detach();
    }

    fn load_limits(&self, cx: &mut Context<'_, Self>) {
        self.call(LIMITS, Value::Null, cx, |this, result, cx| {
            if let Ok(value) = result
                && let Ok(limits) = serde_json::from_value::<LimitsResult>(value)
            {
                this.limits = limits.providers;
                cx.notify();
            }
        });
    }

    fn load_power(&self, cx: &mut Context<'_, Self>) {
        self.call(power::STATUS, Value::Null, cx, |this, result, cx| {
            this.power = result
                .ok()
                .and_then(|value| serde_json::from_value(value).ok());
            cx.notify();
        });
    }

    fn load_remote(&self, cx: &mut Context<'_, Self>) {
        self.call(REMOTE_STATUS, Value::Null, cx, |this, result, cx| {
            let remote = result
                .ok()
                .and_then(|value| serde_json::from_value::<RemoteStatusResult>(value).ok())
                .filter(|status| status.enabled)
                .map(|status| status.connections);
            // Every frame drawn costs transient GPU memory, so an unchanged
            // count must not redraw the window.
            if remote != this.remote {
                this.remote = remote;
                cx.notify();
            }
        });
    }

    /// Moves sleep prevention to the next mode.
    fn cycle_power(&mut self, cx: &mut Context<'_, Self>) {
        let Some(status) = &self.power else {
            return;
        };
        if self.setting {
            return;
        }
        self.setting = true;
        let params = SetModeParams {
            mode: meter_model::next_mode(status.mode),
        };
        let params = serde_json::to_value(params).unwrap_or(Value::Null);
        self.call(power::SET_MODE, params, cx, |this, result, cx| {
            this.setting = false;
            match result.map(serde_json::from_value::<PowerStatus>) {
                Ok(Ok(status)) => this.power = Some(status),
                _ => this.load_power(cx),
            }
            cx.notify();
        });
    }

    fn call(
        &self,
        method: &'static str,
        params: Value,
        cx: &mut Context<'_, Self>,
        done: impl FnOnce(&mut Self, Result<Value, ClientError>, &mut Context<'_, Self>) + 'static,
    ) {
        let client = Arc::clone(&self.client);
        let params = if params.is_null() {
            serde_json::to_value(Empty {}).unwrap_or(Value::Null)
        } else {
            params
        };
        let task = cx
            .background_executor()
            .spawn(async move { client.call_json(method.to_owned(), params, CALL_TIMEOUT) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| done(this, result, cx)));
        })
        .detach();
    }

    /// Applies a burst of subscription messages; returns `false` once it ended.
    fn feed(&mut self, burst: Vec<Feed>, cx: &mut Context<'_, Self>) -> bool {
        let (mut usage, mut power) = (false, false);
        for message in burst {
            match message {
                Feed::Opened(lines) => self.lines = Some(lines),
                Feed::Usage => usage = true,
                Feed::Power => power = true,
                Feed::Ended => {
                    self.lines = None;
                    return false;
                }
            }
        }
        if usage {
            self.load_limits(cx);
        }
        if power {
            self.load_power(cx);
        }
        true
    }
}

impl Render for Meter {
    fn render(&mut self, _: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        let chips = self
            .limits
            .iter()
            .filter_map(meter_model::usage_chip)
            .map(|(label, color)| {
                div()
                    .text_color(rgb(color))
                    .child(SharedString::from(label))
            });
        let power = self
            .power
            .as_ref()
            .and_then(meter_model::power_label)
            .map(|(label, color)| {
                div()
                    .id("meter-power")
                    .flex()
                    .items_center()
                    .gap(px(5.0))
                    .cursor_pointer()
                    .text_color(rgb(color))
                    .hover(|chip| chip.text_color(rgb(theme::TEXT)))
                    .child("☕")
                    .child(SharedString::from(label))
                    .on_click(cx.listener(|this, _, _, cx| this.cycle_power(cx)))
            });
        div()
            .flex()
            .items_center()
            .gap_4()
            .children(chips)
            .children(power)
            .children(
                self.remote
                    .map(|count| SharedString::from(meter_model::remote_label(count))),
            )
    }
}

impl Drop for Meter {
    fn drop(&mut self) {
        // Closing wakes the reader thread so it can end.
        if let Some(lines) = self.lines.take() {
            lines.close();
        }
    }
}

/// Returns the current Unix time in seconds.
#[must_use]
pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs())
}

/// Reads the event subscription and forwards the usage and power events.
fn read(client: &Client, sender: &UnboundedSender<Feed>) {
    let Ok(lines) = EventLines::events(client, Some(OPEN_TIMEOUT)) else {
        drop(sender.unbounded_send(Feed::Ended));
        return;
    };
    let lines = Arc::new(lines);
    if sender
        .unbounded_send(Feed::Opened(Arc::clone(&lines)))
        .is_err()
    {
        lines.close();
        return;
    }
    loop {
        let message = match lines.next_line() {
            Ok(line) => match meter_feed(&line) {
                Some(message) => message,
                None => continue,
            },
            // The workspace reconnects on its own and then makes a new meter.
            Err(_) => Feed::Ended,
        };
        let ended = matches!(message, Feed::Ended);
        if sender.unbounded_send(message).is_err() {
            lines.close();
            return;
        }
        if ended {
            return;
        }
    }
}

/// Picks the usage and power events out of the subscription's lines.
fn meter_feed(line: &str) -> Option<Feed> {
    // Most lines are terminal events; they are skipped without parsing.
    if !line.contains("\"type\":\"usage\"") && !line.contains("\"type\":\"power\"") {
        return None;
    }
    match serde_json::from_str(line).ok()? {
        Event::Usage { .. } => Some(Feed::Usage),
        Event::Power { .. } => Some(Feed::Power),
        _ => None,
    }
}

/// Feeds subscription messages to the meter until it ends or the meter is gone.
async fn receive(
    meter: WeakEntity<Meter>,
    mut receiver: UnboundedReceiver<Feed>,
    cx: &mut AsyncApp,
) {
    while let Some(first) = receiver.next().await {
        let mut burst = vec![first];
        while let Ok(more) = receiver.try_recv() {
            burst.push(more);
        }
        let going = meter.update(cx, |meter, cx| meter.feed(burst, cx));
        if !matches!(going, Ok(true)) {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_usage_and_power_events_are_kept() {
        assert!(matches!(
            meter_feed(r#"{"type":"usage","provider":"codex"}"#),
            Some(Feed::Usage)
        ));
        assert!(matches!(
            meter_feed(r#"{"type":"power","mode":"agent","active":true}"#),
            Some(Feed::Power)
        ));
        assert!(meter_feed(r#"{"type":"usage_indexed"}"#).is_none());
        assert!(meter_feed(r#"{"type":"git_changed","root":"/r"}"#).is_none());
    }
}
