//! The settings panel (General, AI usage, Notifications, and Daemons) and the phone size requests.

use gpui::{
    AnyElement, Context, FontWeight, MouseButton, SharedString, Window, div, prelude::*, px, rgb,
};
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
use crate::theme;

/// Restore delays offered in General, in minutes; `None` keeps the phone size.
const POLICY_CHOICES: [Option<u32>; 4] = [None, Some(1), Some(5), Some(30)];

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
}

impl Settings {
    /// Whether the policy is still unknown and no request for it runs.
    pub(super) fn wants_policy(&self) -> bool {
        self.policy.is_none() && !self.busy
    }
}

/// Names a restore policy the way the phone settings do.
pub(super) fn policy_label(policy: SizePolicy) -> String {
    match policy.restore_after_minutes {
        None => "폰 크기 유지".to_owned(),
        Some(minutes) => format!("{minutes}분 뒤 복원"),
    }
}

/// Explains what a restore policy does.
fn policy_detail(policy: SizePolicy) -> String {
    match policy.restore_after_minutes {
        None => {
            "직접 되돌릴 때까지 데스크톱 터미널은 좁은 채로 있고, 칸 위에 되돌리는 버튼이 보여요"
                .to_owned()
        }
        Some(minutes) => format!("폰이 떠나고 {minutes}분 뒤에 데스크톱이 원래 크기로 돌아와요"),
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
        cx.notify();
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
                    .map_err(|error| failure("복원 설정을 읽지 못했습니다", &error));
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
                    .map_err(|error| failure("복원 설정을 바꾸지 못했습니다", &error));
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
                .map_err(|error| failure("데스크톱 크기로 되돌리지 못했습니다", &error))
        });
    }

    /// Returns every terminal left at a phone size on the shown machine.
    pub(super) fn restore_all_sizes(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.run_size(window, cx, |client| {
            client
                .call::<_, RestoreAllResult>(size::RESTORE_ALL, &Empty {})
                .map(|_| ())
                .map_err(|error| failure("폰 크기를 모두 되돌리지 못했습니다", &error))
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
            self.report_now(Some("데몬에 연결되면 다시 시도하세요.".to_owned()), cx);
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
        let nav = div()
            .flex()
            .flex_col()
            .flex_none()
            .w(px(150.0))
            .gap_1()
            .pr_3()
            .border_r_1()
            .border_color(rgb(theme::LINE))
            .child(
                nav_row("settings-general", "일반", settings.page == Page::General)
                    .on_click(cx.listener(|this, _, _, cx| this.show_page(Page::General, cx))),
            )
            .child(
                nav_row("settings-usage", "AI 사용량", settings.page == Page::Usage)
                    .on_click(cx.listener(|this, _, _, cx| this.show_page(Page::Usage, cx))),
            )
            .child(
                nav_row("settings-notify", "알림", settings.page == Page::Notify)
                    .on_click(cx.listener(|this, _, _, cx| this.show_page(Page::Notify, cx))),
            )
            .child(
                nav_row("settings-daemons", "데몬", settings.page == Page::Daemons)
                    .on_click(cx.listener(|this, _, _, cx| this.show_page(Page::Daemons, cx))),
            );
        let content = match settings.page {
            Page::General => self.render_general(settings, cx),
            Page::Usage => self.render_usage(cx),
            Page::Notify => self.render_notify(&settings.push, cx),
            Page::Daemons => self.render_daemons(cx),
        };
        let close = div()
            .id("settings-close")
            .px_3()
            .py_1()
            .rounded_md()
            .cursor_pointer()
            .bg(rgb(theme::LINE2))
            .child("닫기")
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
            .child(div().font_weight(FontWeight::SEMIBOLD).child("설정"))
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
        let machine = self
            .fleet
            .active_info()
            .map_or_else(|| "기계 없음".to_owned(), fleet::display_name);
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
            .child("폰 크기로 남은 칸 모두 되돌리기")
            .on_click(cx.listener(|this, _, window, cx| this.restore_all_sizes(window, cx)));
        div()
            .flex()
            .flex_col()
            .gap_2()
            .child(self.render_language(&settings.language, cx))
            .child(div().font_weight(FontWeight::SEMIBOLD).child("폰 크기 복원"))
            .child(muted(format!(
                "폰 크기는 데스크톱 터미널을 폰 화면에 맞춰 줄인 크기예요. 폰이 떠난 뒤 어떻게 할지 정합니다. {machine}에 저장됩니다."
            )))
            .children(settings.policy.is_none().then(|| muted("읽는 중…".to_owned())))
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
            .child(div().font_weight(FontWeight::SEMIBOLD).child("AI 사용량"))
            .child(muted(
                "연결한 기계에서 본 구독 한도예요. Claude는 Claude Code 상태줄, Codex는 세션 기록에서 읽습니다."
                    .to_owned(),
            ))
            .children(limits.is_empty().then(|| muted("읽는 중…".to_owned())))
            .children(limits.iter().map(|limits| provider_card(limits, now)))
            .into_any_element()
    }

    fn render_daemons(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let active = self.fleet.active.as_deref();
        let mut list = div().flex().flex_col().gap_1();
        for (index, machine) in self.fleet.list.iter().enumerate() {
            let chosen = active == Some(machine.id.as_str());
            let state = chosen.then(|| self.status().unwrap_or_else(|| "연결됨".to_owned()));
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
            .child(div().font_weight(FontWeight::SEMIBOLD).child("데몬"))
            .child(muted("이 창이 연결할 기계를 고릅니다.".to_owned()))
            .child(list)
            .child(
                div()
                    .flex()
                    .gap_2()
                    .mt_2()
                    .child(
                        button("settings-add-machine", "기계 추가…").on_click(cx.listener(
                            |this, _, window, cx| {
                                this.settings = None;
                                this.open_pairing(window, cx);
                            },
                        )),
                    )
                    .child(button("settings-manage", "관리…").on_click(cx.listener(
                        |this, _, _, cx| {
                            this.settings = None;
                            this.open_manage(cx);
                        },
                    ))),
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
        MachineKind::Local => "이 컴퓨터의 데몬".to_owned(),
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
                    .child(SharedString::from(format!(
                        "{}% 사용",
                        meter_model::percent(window.used_percent)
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
                    format!("{} · 기본", policy_label(choice))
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
