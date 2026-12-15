//! The settings panel (General, AI usage, Notifications, Language servers, and Daemons) and the
//! phone size requests.

use gpui::{
    AnyElement, Context, FontWeight, MouseButton, SharedString, Window, div, prelude::*, px, rgb,
};
use std::time::Duration;

use krill_client::Client;
use krill_client::machines::{MachineInfo, MachineKind};
use krill_protocol::api::{Empty, TermId};
use krill_protocol::size::{
    self, PolicyParams, PolicyResult, ReclaimParams, RestoreAllResult, SetPolicyParams, SizePolicy,
};

use krill_protocol::usage::ProviderLimits;

use super::Workspace;
use super::machines::modal;
use crate::fleet;
use crate::meter_model;
use crate::text;
use crate::theme;

/// Restore delays offered in General, in minutes; `None` keeps the phone size.
const POLICY_CHOICES: [Option<u32>; 4] = [None, Some(1), Some(5), Some(30)];

/// How often the AI usage page redraws its reset times.
const USAGE_TICK: Duration = Duration::from_secs(30);

/// Which settings page is showing.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Page {
    /// Phone size restore policy.
    #[default]
    General,
    /// Subscription limits of each AI engine.
    Usage,
    /// Which pushes the machine sends to phones.
    Notify,
    /// Language servers on the machine.
    Servers,
    /// Machines this window can connect to.
    Daemons,
}

/// The open settings panel.
#[derive(Default)]
pub(super) struct Settings {
    page: Page,
    /// Restore policy of the shown machine, once read.
    policy: Option<SizePolicy>,
    /// Why the policy could not be read or saved.
    error: Option<String>,
    /// Whether a policy request runs.
    busy: bool,
    /// The Notifications page.
    pub(super) push: super::notify::PushPage,
    /// The language section of the General page.
    pub(super) language: super::language::LanguageState,
    /// The Language servers page.
    pub(super) servers: super::servers::ServersPage,
    /// Whether the AI usage page's reset countdown timer runs.
    usage_ticking: bool,
}

impl Settings {
    /// Whether the policy is still unknown and no request for it runs.
    pub(super) fn wants_policy(&self) -> bool {
        self.policy.is_none() && !self.busy
    }
}

/// The settings nav rows: element id, label and the page each opens.
const NAV_PAGES: [(&str, text::T, Page); 5] = [
    ("settings-general", text::workspace::GENERAL, Page::General),
    ("settings-usage", text::workspace::AI_USAGE, Page::Usage),
    (
        "settings-notify",
        text::workspace::NOTIFICATIONS,
        Page::Notify,
    ),
    (
        "settings-servers",
        text::workspace::LANGUAGE_SERVERS,
        Page::Servers,
    ),
    ("settings-daemons", text::workspace::DAEMONS, Page::Daemons),
];

/// Names a restore policy the way the phone settings do.
pub(super) fn policy_label(policy: SizePolicy) -> String {
    match policy.restore_after_minutes {
        None => text::workspace::KEEP_PHONE_SIZE.get().to_owned(),
        Some(minutes) => text::workspace::restore_after(minutes),
    }
}

/// Explains what a restore policy does.
fn policy_detail(policy: SizePolicy) -> String {
    match policy.restore_after_minutes {
        None => text::workspace::KEEP_PHONE_SIZE_DETAIL.get().to_owned(),
        Some(minutes) => text::workspace::restore_after_detail(minutes),
    }
}

/// Lists the offered policies, adding the current one when it is not among them.
pub(super) fn policy_choices(current: Option<SizePolicy>) -> Vec<SizePolicy> {
    let mut choices: Vec<SizePolicy> = POLICY_CHOICES
        .iter()
        .map(|&restore_after_minutes| SizePolicy {
            restore_after_minutes,
        })
        .collect();
    if let Some(current) = current
        && !choices.contains(&current)
    {
        choices.push(current);
    }
    choices
}

/// Formats an RPC failure for the banner or the settings panel.
fn failure(what: &str, error: &krill_client::ClientError) -> String {
    format!("{what}: {error}")
}

impl Workspace {
    /// Opens the settings panel on `page` and reads the restore policy.
    pub(super) fn open_settings(
        &mut self,
        page: Page,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.fleet.menu = false;
        self.picker = None;
        self.settings = Some(Settings {
            page,
            ..Settings::default()
        });
        self.load_policy(window, cx);
        self.tick_usage(cx);
        cx.notify();
    }

    pub(super) fn close_settings(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.settings = None;
        self.focus_terminal(window, cx);
        cx.notify();
    }

    fn show_page(&mut self, page: Page, cx: &mut Context<'_, Self>) {
        if let Some(settings) = self.settings.as_mut() {
            settings.page = page;
        }
        if page == Page::Notify {
            self.load_push(cx);
        }
        if page == Page::Servers {
            self.load_servers(cx);
        }
        self.tick_usage(cx);
        cx.notify();
    }

    /// Redraws the AI usage page every [`USAGE_TICK`] while it shows, so reset times count down.
    ///
    /// Only this page shows times that age; redrawing the whole window on a timer
    /// otherwise costs about 100 MB of transient GPU memory per frame on macOS.
    fn tick_usage(&mut self, cx: &mut Context<'_, Self>) {
        let Some(settings) = self.settings.as_mut() else {
            return;
        };
        if settings.page != Page::Usage || settings.usage_ticking {
            return;
        }
        settings.usage_ticking = true;
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(USAGE_TICK).await;
            while this.update(cx, Self::usage_tick).unwrap_or(false) {
                cx.background_executor().timer(USAGE_TICK).await;
            }
        })
        .detach();
    }

    /// Redraws the AI usage page if it still shows; returns whether to keep ticking.
    fn usage_tick(&mut self, cx: &mut Context<'_, Self>) -> bool {
        let Some(settings) = self.settings.as_mut() else {
            return false;
        };
        let shown = settings.page == Page::Usage;
        settings.usage_ticking = shown;
        if shown {
            cx.notify();
        }
        shown
    }

    /// Reads the computer default policy of the shown machine.
    pub(super) fn load_policy(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let client = self.client();
        let Some(settings) = self.settings.as_mut() else {
            return;
        };
        settings.policy = None;
        let Some(client) = client else {
            // The next live snapshot reads it.
            return;
        };
        settings.busy = true;
        settings.error = None;
        let epoch = self.fleet.epoch;
        let task = cx.background_executor().spawn(async move {
            client.call::<_, PolicyResult>(size::POLICY, &PolicyParams::default())
        });
        cx.spawn_in(window, async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| {
                let read = result
                    .map(|policy| policy.default)
                    .map_err(|error| failure(text::workspace::POLICY_NOT_READ.get(), &error));
                this.policy_done(epoch, read, cx);
            }));
        })
        .detach();
    }

    fn set_policy(&mut self, policy: SizePolicy, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(client) = self.client() else {
            return;
        };
        let Some(settings) = self.settings.as_mut() else {
            return;
        };
        if settings.busy || settings.policy == Some(policy) {
            return;
        }
        settings.busy = true;
        let epoch = self.fleet.epoch;
        let params = SetPolicyParams {
            id: None,
            policy: Some(policy),
        };
        let task = cx
            .background_executor()
            .spawn(async move { client.call::<_, Empty>(size::SET_POLICY, &params) });
        cx.spawn_in(window, async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| {
                let saved = result
                    .map(|_| policy)
                    .map_err(|error| failure(text::workspace::POLICY_NOT_SAVED.get(), &error));
                this.policy_done(epoch, saved, cx);
            }));
        })
        .detach();
        cx.notify();
    }

    /// Shows a read or saved policy, or why it failed, unless the machine changed since.
    fn policy_done(
        &mut self,
        epoch: u64,
        result: Result<SizePolicy, String>,
        cx: &mut Context<'_, Self>,
    ) {
        if self.fleet.epoch != epoch {
            return;
        }
        let Some(settings) = self.settings.as_mut() else {
            return;
        };
        settings.busy = false;
        match result {
            Ok(policy) => {
                settings.policy = Some(policy);
                settings.error = None;
            }
            Err(error) => settings.error = Some(error),
        }
        cx.notify();
    }

    /// Returns terminal `id` from a phone to its desktop size.
    pub(super) fn reclaim_size(
        &mut self,
        id: TermId,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        self.run_size(window, cx, move |client| {
            client
                .call::<_, Empty>(size::RECLAIM, &ReclaimParams { id })
                .map(|_| ())
                .map_err(|error| failure(text::workspace::RECLAIM_FAILED.get(), &error))
        });
    }

    /// Returns every terminal left at a phone size on the shown machine.
    pub(super) fn restore_all_sizes(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.run_size(window, cx, |client| {
            client
                .call::<_, RestoreAllResult>(size::RESTORE_ALL, &Empty {})
                .map(|_| ())
                .map_err(|error| failure(text::workspace::RESTORE_ALL_FAILED.get(), &error))
        });
    }

    /// Runs one size request in the background; the snapshot shows its effect.
    fn run_size(
        &mut self,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
        request: impl FnOnce(&Client) -> Result<(), String> + Send + 'static,
    ) {
        if self.size_busy {
            return;
        }
        let Some(client) = self.client() else {
            self.report_now(
                Some(text::workspace::RETRY_WHEN_CONNECTED.get().to_owned()),
                cx,
            );
            return;
        };
        self.size_busy = true;
        let epoch = self.fleet.epoch;
        let task = cx
            .background_executor()
            .spawn(async move { request(&client) });
        cx.spawn_in(window, async move |this, cx| {
            let result = task.await;
            drop(this.update(cx, |this, cx| this.size_done(epoch, result, cx)));
        })
        .detach();
        cx.notify();
    }

    fn size_done(&mut self, epoch: u64, result: Result<(), String>, cx: &mut Context<'_, Self>) {
        if self.fleet.epoch != epoch {
            return;
        }
        self.size_busy = false;
        if let Err(message) = result {
            self.report_now(Some(message), cx);
        }
        cx.notify();
    }

    /// Draws the settings panel over the workspace.
    pub(super) fn render_settings(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        let settings = self.settings.as_ref()?;
        let mut nav = div()
            .flex()
            .flex_col()
            .flex_none()
            .w(px(150.0))
            .gap_1()
            .pr_3()
            .border_r_1()
            .border_color(rgb(theme::LINE));
        for (id, label, page) in NAV_PAGES {
            nav = nav.child(
                nav_row(id, label.get(), settings.page == page)
                    .on_click(cx.listener(move |this, _, _, cx| this.show_page(page, cx))),
            );
        }
        let content = match settings.page {
            Page::General => self.render_general(settings, cx),
            Page::Usage => self.render_usage(cx),
            Page::Notify => self.render_notify(&settings.push, cx),
            Page::Servers => self.render_servers(&settings.servers, cx),
            Page::Daemons => self.render_daemons(cx),
        };
        let close = div()
            .id("settings-close")
            .px_3()
            .py_1()
            .rounded_md()
            .cursor_pointer()
            .bg(rgb(theme::LINE2))
            .child(text::workspace::CLOSE.get())
            .on_click(cx.listener(|this, _, window, cx| this.close_settings(window, cx)));
        let panel = div()
            .flex()
            .flex_col()
            .gap_3()
            .w(px(640.0))
            .p_4()
            .bg(rgb(theme::MENU))
            .border_1()
            .border_color(rgb(theme::LINE2))
            .rounded_lg()
            .text_sm()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(text::workspace::SETTINGS.get()),
            )
            .child(
                div()
                    .flex()
                    .min_h(px(300.0))
                    .child(nav)
                    .child(div().flex_1().min_w_0().pl_4().child(content)),
            )
            .child(div().flex().justify_end().child(close));
        Some(modal(panel, cx))
    }

    fn render_general(&self, settings: &Settings, cx: &mut Context<'_, Self>) -> AnyElement {
        let machine = self.fleet.active_info().map_or_else(
            || text::workspace::NO_MACHINE.get().to_owned(),
            fleet::sentence_name,
        );
        let mut list = div().flex().flex_col().gap_1();
        for (index, choice) in policy_choices(settings.policy).into_iter().enumerate() {
            let chosen = settings.policy == Some(choice);
            let pick = cx.listener(move |this, _, window, cx| this.set_policy(choice, window, cx));
            list = list.child(
                choice_row(index, choice, chosen, settings.busy)
                    .when(!settings.busy, |row| row.on_click(pick)),
            );
        }
        let restore_all = div()
            .id("settings-restore-all")
            .px_3()
            .py_1()
            .rounded_md()
            .cursor_pointer()
            .bg(rgb(theme::LINE2))
            .hover(|button| button.bg(rgb(theme::HOVER)))
            .child(text::workspace::RESTORE_ALL_SIZES.get())
            .on_click(cx.listener(|this, _, window, cx| this.restore_all_sizes(window, cx)));
        div()
            .flex()
            .flex_col()
            .gap_2()
            .child(self.render_language(&settings.language, cx))
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(text::workspace::PHONE_SIZE_RESTORE.get()),
            )
            .child(muted(text::workspace::phone_size_note(&machine)))
            .children(
                settings
                    .policy
                    .is_none()
                    .then(|| muted(text::workspace::LOADING.get().to_owned())),
            )
            .child(list)
            .children(settings.error.clone().map(|error| {
                div()
                    .text_xs()
                    .text_color(rgb(theme::RED_TEXT))
                    .child(SharedString::from(error))
            }))
            .child(div().flex().mt_2().child(restore_all))
            .into_any_element()
    }

    fn render_usage(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let limits = self
            .meter
            .as_ref()
            .map_or_default(|(_, meter)| meter.read(cx).limits().to_vec());
        let now = crate::meter::now_secs();
        div()
            .flex()
            .flex_col()
            .gap_3()
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(text::workspace::AI_USAGE.get()),
            )
            .child(muted(text::workspace::USAGE_NOTE.get().to_owned()))
            .children(
                limits
                    .is_empty()
                    .then(|| muted(text::workspace::LOADING.get().to_owned())),
            )
            .children(limits.iter().map(|limits| provider_card(limits, now)))
            .into_any_element()
    }

    fn render_daemons(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let active = self.fleet.active.as_deref();
        let mut list = div().flex().flex_col().gap_1();
        for (index, machine) in self.fleet.list.iter().enumerate() {
            let chosen = active == Some(machine.id.as_str());
            let state = chosen.then(|| {
                self.status()
                    .unwrap_or_else(|| text::workspace::CONNECTED.get().to_owned())
            });
            list = list.child(daemon_row(index, machine, state, cx));
        }
        let button = |id: &'static str, text: &'static str| {
            div()
                .id(id)
                .px_3()
                .py_1()
                .rounded_md()
                .cursor_pointer()
                .bg(rgb(theme::LINE2))
                .hover(|button| button.bg(rgb(theme::HOVER)))
                .child(text)
        };
        div()
            .flex()
            .flex_col()
            .gap_2()
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(text::workspace::DAEMONS.get()),
            )
            .child(muted(text::workspace::DAEMONS_NOTE.get().to_owned()))
            .child(list)
            .child(
                div()
                    .flex()
                    .gap_2()
                    .mt_2()
                    .child(
                        button(
                            "settings-add-machine",
                            text::workspace::ADD_MACHINE_MENU.get(),
                        )
                        .on_click(cx.listener(|this, _, window, cx| {
                            this.settings = None;
                            this.open_pairing(window, cx);
                        })),
                    )
                    .child(
                        button("settings-manage", text::workspace::MANAGE_MENU.get()).on_click(
                            cx.listener(|this, _, _, cx| {
                                this.settings = None;
                                this.open_manage(cx);
                            }),
                        ),
                    ),
            )
            .into_any_element()
    }
}

/// Draws one machine in the Daemons page; `state` is set for the shown machine.
fn daemon_row(
    index: usize,
    machine: &MachineInfo,
    state: Option<String>,
    cx: &mut Context<'_, Workspace>,
) -> gpui::Stateful<gpui::Div> {
    let chosen = state.is_some();
    let id = machine.id.clone();
    let kind = match machine.kind {
        MachineKind::Local => text::workspace::LOCAL_DAEMON.get().to_owned(),
        MachineKind::Remote => machine.addresses.join(", "),
    };
    div()
        .id(("settings-machine", index))
        .flex()
        .items_center()
        .gap_2()
        .px_2()
        .h(px(40.0))
        .rounded_md()
        .cursor_pointer()
        .when(chosen, |row| row.bg(rgb(theme::HOVER)))
        .hover(|row| row.bg(rgb(theme::HOVER)))
        .child(
            div()
                .w(px(12.0))
                .text_color(rgb(theme::AMBER))
                .child(if chosen { "✓" } else { "" }),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(SharedString::from(fleet::display_name(machine)))
                .child(muted(kind)),
        )
        .children(state.map(muted))
        .on_click(cx.listener(move |this, _, window, cx| {
            this.switch_machine(&id, window, cx);
            this.load_policy(window, cx);
        }))
}

/// Draws one engine's windows, plan, and any reason its limits are missing.
fn provider_card(limits: &ProviderLimits, now: u64) -> gpui::Div {
    let title = match &limits.plan {
        Some(plan) => format!("{} · {plan}", meter_model::provider_name(limits.provider)),
        None => meter_model::provider_name(limits.provider).to_owned(),
    };
    let windows = limits.windows.iter().map(move |window| {
        let reset = window
            .resets_at
            .map_or_default(|at| format!(" · {}", meter_model::resets_in(at, now)));
        div()
            .flex()
            .gap_2()
            .child(
                div()
                    .w(px(56.0))
                    .child(SharedString::from(meter_model::window_name(
                        window.window_minutes,
                    ))),
            )
            .child(
                div()
                    .text_color(rgb(meter_model::percent_color(window.used_percent)))
                    .child(SharedString::from(text::workspace::percent_used(
                        meter_model::percent(window.used_percent),
                    ))),
            )
            .child(muted(reset))
    });
    div()
        .flex()
        .flex_col()
        .gap_1()
        .p_3()
        .rounded_md()
        .border_1()
        .border_color(rgb(theme::LINE2))
        .child(
            div()
                .font_weight(FontWeight::SEMIBOLD)
                .child(SharedString::from(title)),
        )
        .children(windows)
        .children(
            limits
                .failure
                .map(|failure| muted(meter_model::failure_text(failure).to_owned())),
        )
}

fn muted(text: String) -> gpui::Div {
    div()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .child(SharedString::from(text))
}

fn nav_row(id: &'static str, text: &'static str, chosen: bool) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id)
        .px_2()
        .h(px(28.0))
        .flex()
        .items_center()
        .rounded_md()
        .cursor_pointer()
        .when(chosen, |row| {
            row.bg(rgb(theme::HOVER)).text_color(rgb(theme::AMBER))
        })
        .hover(|row| row.bg(rgb(theme::HOVER)))
        .child(text)
}

fn choice_row(
    index: usize,
    choice: SizePolicy,
    chosen: bool,
    busy: bool,
) -> gpui::Stateful<gpui::Div> {
    let default = choice == SizePolicy::DEFAULT;
    div()
        .id(("size-policy", index))
        .flex()
        .items_start()
        .gap_2()
        .px_2()
        .py_1()
        .rounded_md()
        .when(!busy, |row| {
            row.cursor_pointer().hover(|row| row.bg(rgb(theme::HOVER)))
        })
        .child(
            div()
                .w(px(12.0))
                .text_color(rgb(theme::AMBER))
                .child(if chosen { "●" } else { "○" }),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(SharedString::from(if default {
                    text::workspace::default_policy(&policy_label(choice))
                } else {
                    policy_label(choice)
                }))
                .child(muted(policy_detail(choice))),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn choices_add_an_unlisted_current_policy() {
        let listed = policy_choices(Some(SizePolicy::DEFAULT));
        assert_eq!(listed.len(), 4);
        let custom = SizePolicy {
            restore_after_minutes: Some(15),
        };
        let with_custom = policy_choices(Some(custom));
        assert_eq!(with_custom.len(), 5);
        assert_eq!(with_custom.last(), Some(&custom));
        assert_eq!(policy_choices(None).len(), 4);
    }

    #[test]
    fn labels_match_the_phone_settings() {
        assert_eq!(
            policy_label(SizePolicy {
                restore_after_minutes: None
            }),
            "폰 크기 유지"
        );
        assert_eq!(policy_label(SizePolicy::DEFAULT), "5분 뒤 복원");
    }
}
