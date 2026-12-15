//! The Notifications settings page: which pushes the shown machine sends to phones.

use gpui::{AnyElement, Context, FontWeight, SharedString, div, prelude::*, px, rgb};
use krill_client::ClientError;
use krill_protocol::api::Empty;
use krill_protocol::push::{
    MINUTES_PER_DAY, PUSH_INFO, PUSH_SETTINGS, PUSH_SETTINGS_SET, PushInfoResult, PushKind,
    PushSettings, PushSettingsSetParams, QuietSpan,
};

use super::Workspace;
use crate::{fleet, text, theme};

/// How far one press of a quiet-hour button moves the time.
const STEP_MINUTES: u16 = 30;
/// Quiet hours offered when they are first turned on.
const DEFAULT_QUIET: QuietSpan = QuietSpan {
    start: 23 * 60,
    end: 7 * 60,
};
/// JSON-RPC code for a method the daemon does not have.
const METHOD_NOT_FOUND: i32 = -32_601;

/// What the page knows about the shown machine.
#[derive(Clone, Debug, Default, PartialEq)]
pub(super) enum Load {
    #[default]
    Loading,
    Ready(PushSettings),
    /// The daemon has no push, as on Windows.
    Unsupported,
    Failed(String),
}

/// State of the Notifications page.
#[derive(Clone, Debug, Default)]
pub(super) struct PushPage {
    pub(super) load: Load,
    gateway: Option<String>,
    saving: bool,
    error: Option<String>,
}

/// Returns `minute` after midnight as `HH:MM`.
#[must_use]
pub(super) fn clock(minute: u16) -> String {
    format!("{:02}:{:02}", minute / 60, minute % 60)
}

/// Moves `minute` by `forward` or back one step, wrapping around midnight.
#[must_use]
pub(super) fn step(minute: u16, forward: bool) -> u16 {
    let back = MINUTES_PER_DAY - STEP_MINUTES;
    (minute + if forward { STEP_MINUTES } else { back }) % MINUTES_PER_DAY
}

/// Steps `minute` once, or twice when one step would land on `other`; an empty span is invalid.
fn step_past(minute: u16, other: u16, forward: bool) -> u16 {
    let next = step(minute, forward);
    if next == other {
        step(next, forward)
    } else {
        next
    }
}

/// Turns `kind` on or off in `settings`.
pub(super) fn toggle(settings: &mut PushSettings, kind: PushKind) {
    if let Some(at) = settings.muted.iter().position(|muted| *muted == kind) {
        let _unmuted = settings.muted.remove(at);
    } else {
        settings.muted.push(kind);
    }
}

/// Names a kind of notification.
#[must_use]
pub(super) fn kind_label(kind: PushKind) -> &'static str {
    match kind {
        PushKind::Blocked => text::workspace::PUSH_BLOCKED.get(),
        PushKind::Decision => text::workspace::PUSH_DECISION.get(),
        PushKind::Done => text::workspace::PUSH_DONE.get(),
        PushKind::Inbox => text::workspace::PUSH_INBOX.get(),
    }
}

/// A change made on the page.
#[derive(Clone, Copy)]
enum Edit {
    Enabled,
    Kind(PushKind),
    Quiet,
    Start(bool),
    End(bool),
}

/// Applies `edit` to `settings`; an edit of quiet bounds without quiet hours does nothing.
fn apply(settings: &mut PushSettings, edit: Edit) {
    match edit {
        Edit::Enabled => settings.enabled = !settings.enabled,
        Edit::Kind(kind) => toggle(settings, kind),
        Edit::Quiet => {
            settings.quiet = match settings.quiet {
                Some(_) => None,
                None => Some(DEFAULT_QUIET),
            };
        }
        Edit::Start(forward) => {
            if let Some(quiet) = settings.quiet.as_mut() {
                quiet.start = step_past(quiet.start, quiet.end, forward);
            }
        }
        Edit::End(forward) => {
            if let Some(quiet) = settings.quiet.as_mut() {
                quiet.end = step_past(quiet.end, quiet.start, forward);
            }
        }
    }
}

impl Workspace {
    /// Reads the shown machine's notification settings and gateway.
    pub(super) fn load_push(&mut self, cx: &mut Context<'_, Self>) {
        let client = self.client();
        let Some(settings) = self.settings.as_mut() else {
            return;
        };
        settings.push = PushPage::default();
        let Some(client) = client else {
            settings.push.load = Load::Failed(text::workspace::PUSH_NOT_CONNECTED.get().to_owned());
            return;
        };
        let epoch = self.fleet.epoch;
        let task = cx.background_executor().spawn(async move {
            let settings = client.call::<_, PushSettings>(PUSH_SETTINGS, &Empty {});
            let info = client.call::<_, PushInfoResult>(PUSH_INFO, &Empty {});
            (settings, info.ok().and_then(|info| info.gateway))
        });
        cx.spawn(async move |this, cx| {
            let (settings, gateway) = task.await;
            drop(this.update(cx, |this, cx| {
                this.push_loaded(epoch, settings, gateway, cx);
            }));
        })
        .detach();
    }

    fn push_loaded(
        &mut self,
        epoch: u64,
        result: Result<PushSettings, ClientError>,
        gateway: Option<String>,
        cx: &mut Context<'_, Self>,
    ) {
        if self.fleet.epoch != epoch {
            return;
        }
        let Some(settings) = self.settings.as_mut() else {
            return;
        };
        settings.push.gateway = gateway;
        settings.push.load = match result {
            Ok(read) => Load::Ready(read),
            Err(ClientError::Rpc(error)) if error.code == METHOD_NOT_FOUND => Load::Unsupported,
            Err(error) => Load::Failed(text::workspace::push_not_read(&error)),
        };
        cx.notify();
    }

    /// Applies `edit` and saves the result; a failed save reads the settings again.
    fn edit_push(&mut self, edit: Edit, cx: &mut Context<'_, Self>) {
        let client = self.client();
        let epoch = self.fleet.epoch;
        let Some(page) = self.settings.as_mut().map(|settings| &mut settings.push) else {
            return;
        };
        let (Load::Ready(current), false, Some(client)) = (&mut page.load, page.saving, client)
        else {
            return;
        };
        apply(current, edit);
        page.saving = true;
        page.error = None;
        let params = PushSettingsSetParams {
            settings: current.clone(),
        };
        let task = cx
            .background_executor()
            .spawn(async move { client.call::<_, PushSettings>(PUSH_SETTINGS_SET, &params) });
        cx.spawn(async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| this.push_saved(epoch, result, cx)));
        })
        .detach();
        cx.notify();
    }

    fn push_saved(
        &mut self,
        epoch: u64,
        result: Result<PushSettings, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        if self.fleet.epoch != epoch {
            return;
        }
        let Some(page) = self.settings.as_mut().map(|settings| &mut settings.push) else {
            return;
        };
        page.saving = false;
        match result {
            Ok(saved) => page.load = Load::Ready(saved),
            Err(error) => {
                let message = text::workspace::push_not_saved(&error);
                self.load_push(cx);
                if let Some(settings) = self.settings.as_mut() {
                    settings.push.error = Some(message);
                }
            }
        }
        cx.notify();
    }

    /// Draws the Notifications page.
    pub(super) fn render_notify(&self, page: &PushPage, cx: &mut Context<'_, Self>) -> AnyElement {
        let machine = self.fleet.active_info().map_or_else(
            || text::workspace::NO_MACHINE.get().to_owned(),
            fleet::sentence_name,
        );
        let body = match &page.load {
            Load::Loading => note(text::workspace::LOADING.get().to_owned()).into_any_element(),
            Load::Unsupported => {
                note(text::workspace::push_unsupported(&machine)).into_any_element()
            }
            Load::Failed(error) => error_line(error.clone()).into_any_element(),
            Load::Ready(settings) => Self::render_switches(settings, page.saving, cx),
        };
        let gateway = page.gateway.clone().map_or_else(
            || text::workspace::NO_PUSH_GATEWAY.get().to_owned(),
            |url| text::workspace::push_gateway(&url),
        );
        div()
            .flex()
            .flex_col()
            .gap_2()
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(text::workspace::NOTIFICATIONS.get()),
            )
            .child(note(text::workspace::push_scope(&machine)))
            .child(body)
            .children(page.error.clone().map(error_line))
            .children(matches!(page.load, Load::Ready(_)).then(|| note(gateway)))
            .into_any_element()
    }

    fn render_switches(
        settings: &PushSettings,
        saving: bool,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let row =
            |id: &'static str, text: String, on: bool, edit: Edit, cx: &mut Context<'_, Self>| {
                switch_row(id, text, on, saving)
                    .on_click(cx.listener(move |this, _, _, cx| this.edit_push(edit, cx)))
            };
        let mut kinds = div()
            .flex()
            .flex_col()
            .pl_4()
            .when(!settings.enabled, |list| list.opacity(0.5));
        for kind in PushKind::ALL {
            let id = match kind {
                PushKind::Blocked => "push-blocked",
                PushKind::Decision => "push-decision",
                PushKind::Done => "push-done",
                PushKind::Inbox => "push-inbox",
            };
            let on = !settings.muted.contains(&kind);
            kinds = kinds.child(row(
                id,
                kind_label(kind).to_owned(),
                on,
                Edit::Kind(kind),
                cx,
            ));
        }
        let quiet = settings.quiet.map(|quiet| {
            div()
                .flex()
                .flex_col()
                .gap_1()
                .pl_4()
                .child(Self::time_row(
                    text::workspace::QUIET_START.get(),
                    0,
                    quiet.start,
                    Edit::Start,
                    cx,
                ))
                .child(Self::time_row(
                    text::workspace::QUIET_END.get(),
                    1,
                    quiet.end,
                    Edit::End,
                    cx,
                ))
        });
        div()
            .flex()
            .flex_col()
            .gap_1()
            .child(row(
                "push-enabled",
                text::workspace::SEND_PHONE_NOTIFICATIONS.get().to_owned(),
                settings.enabled,
                Edit::Enabled,
                cx,
            ))
            .child(kinds)
            .child(div().h(px(6.0)))
            .child(row(
                "push-quiet",
                text::workspace::QUIET_HOURS.get().to_owned(),
                settings.quiet.is_some(),
                Edit::Quiet,
                cx,
            ))
            .children(quiet)
            .into_any_element()
    }

    fn time_row(
        label: &'static str,
        slot: usize,
        minute: u16,
        edit: fn(bool) -> Edit,
        cx: &mut Context<'_, Self>,
    ) -> gpui::Div {
        let button = |id: (&'static str, usize), text: &'static str, forward: bool| {
            div()
                .id(id)
                .px_2()
                .rounded_md()
                .cursor_pointer()
                .bg(rgb(theme::LINE2))
                .hover(|button| button.bg(rgb(theme::HOVER)))
                .child(text)
                .on_click(cx.listener(move |this, _, _, cx| this.edit_push(edit(forward), cx)))
        };
        div()
            .flex()
            .items_center()
            .gap_2()
            .child(div().w(px(32.0)).child(label))
            .child(button(("push-earlier", slot), "−", false))
            .child(
                div()
                    .w(px(48.0))
                    .flex()
                    .justify_center()
                    .child(SharedString::from(clock(minute))),
            )
            .child(button(("push-later", slot), "+", true))
    }
}

fn switch_row(id: &'static str, text: String, on: bool, saving: bool) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id)
        .flex()
        .items_center()
        .gap_2()
        .px_2()
        .h(px(26.0))
        .rounded_md()
        .when(!saving, |row| {
            row.cursor_pointer().hover(|row| row.bg(rgb(theme::HOVER)))
        })
        .child(
            div()
                .w(px(14.0))
                .text_color(rgb(if on { theme::GREEN } else { theme::MUTED }))
                .child(if on { "●" } else { "○" }),
        )
        .child(SharedString::from(text))
}

fn note(text: String) -> gpui::Div {
    div()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .child(SharedString::from(text))
}

fn error_line(text: String) -> gpui::Div {
    div()
        .text_xs()
        .text_color(rgb(theme::RED_TEXT))
        .child(SharedString::from(text))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_bounds_step_around_midnight() {
        assert_eq!(clock(23 * 60 + 30), "23:30");
        assert_eq!(clock(7 * 60), "07:00");
        assert_eq!(step(23 * 60 + 30, true), 0);
        assert_eq!(step(0, false), 23 * 60 + 30);
        assert_eq!(step(7 * 60, true), 7 * 60 + 30);
    }

    #[test]
    fn edits_flip_switches_and_quiet_hours() {
        let mut settings = PushSettings::default();
        apply(&mut settings, Edit::Kind(PushKind::Done));
        assert_eq!(settings.muted, vec![PushKind::Done]);
        apply(&mut settings, Edit::Kind(PushKind::Done));
        assert_eq!(settings.muted, Vec::new());
        apply(&mut settings, Edit::Start(true));
        assert_eq!(settings.quiet, None);
        apply(&mut settings, Edit::Quiet);
        assert_eq!(settings.quiet, Some(DEFAULT_QUIET));
        apply(&mut settings, Edit::End(false));
        assert_eq!(settings.quiet.map(|quiet| quiet.end), Some(6 * 60 + 30));
        apply(&mut settings, Edit::Enabled);
        assert!(!settings.enabled);
        settings.quiet = Some(QuietSpan { start: 60, end: 90 });
        apply(&mut settings, Edit::Start(true));
        assert_eq!(settings.quiet.map(|quiet| quiet.start), Some(120));
    }
}
