//! The Language servers page of the settings panel.
//!
//! It reads `lsp.status` when the page shows and after a stop, never on a timer:
//! the daemon measures each server's memory per call, and the page shows a
//! snapshot with a refresh button. Languages whose server is missing are known
//! only from the editor's own requests, so they are listed from what the open
//! file views reported on this machine.

use std::time::{SystemTime, UNIX_EPOCH};

use gpui::{AnyElement, Context, FontWeight, SharedString, div, prelude::*, px, rgb};
use krill_protocol::lsp::{LspServer, LspState};

use super::Workspace;
use crate::file_view::{server_status, stop_server};
use crate::text;
use crate::theme;

/// What the page shows.
#[derive(Debug, Default)]
pub(super) struct ServersPage {
    /// Servers from the last status call, once read.
    list: Option<Vec<LspServer>>,
    /// Why the last call failed.
    error: Option<String>,
    /// Whether a status or stop call runs.
    busy: bool,
}

impl Workspace {
    /// Reads the language servers of the shown machine.
    pub(super) fn load_servers(&mut self, cx: &mut Context<'_, Self>) {
        let Some(client) = self.client() else {
            return;
        };
        let Some(page) = self.settings.as_mut().map(|settings| &mut settings.servers) else {
            return;
        };
        page.busy = true;
        let epoch = self.fleet.epoch;
        let task = cx
            .background_executor()
            .spawn(async move { server_status(&client) });
        cx.spawn(async move |this, cx| {
            let result = task
                .await
                .map_err(|error| format!("{}: {error}", text::workspace::SERVERS_NOT_READ.get()));
            drop(this.update(cx, |this, cx| this.servers_read(epoch, result, cx)));
        })
        .detach();
        cx.notify();
    }

    fn servers_read(
        &mut self,
        epoch: u64,
        result: Result<Vec<LspServer>, String>,
        cx: &mut Context<'_, Self>,
    ) {
        if self.fleet.epoch != epoch {
            return;
        }
        let Some(page) = self.settings.as_mut().map(|settings| &mut settings.servers) else {
            return;
        };
        page.busy = false;
        match result {
            Ok(list) => {
                page.list = Some(list);
                page.error = None;
            }
            Err(error) => page.error = Some(error),
        }
        cx.notify();
    }

    /// Stops the server of `lang` for `root`, then reads the list again.
    fn stop_language_server(&mut self, lang: String, root: String, cx: &mut Context<'_, Self>) {
        let Some(client) = self.client() else {
            return;
        };
        let Some(page) = self.settings.as_mut().map(|settings| &mut settings.servers) else {
            return;
        };
        if page.busy {
            return;
        }
        page.busy = true;
        let epoch = self.fleet.epoch;
        let task = cx
            .background_executor()
            .spawn(async move { stop_server(&client, lang, root) });
        cx.spawn(async move |this, cx| {
            let stopped = task
                .await
                .map_err(|error| format!("{}: {error}", text::workspace::SERVER_NOT_STOPPED.get()));
            drop(this.update(cx, |this, cx| this.server_stopped(epoch, stopped, cx)));
        })
        .detach();
        cx.notify();
    }

    /// Shows why a stop failed, if it did, and reads the list again.
    fn server_stopped(
        &mut self,
        epoch: u64,
        stopped: Result<(), String>,
        cx: &mut Context<'_, Self>,
    ) {
        if self.fleet.epoch != epoch {
            return;
        }
        if let Some(page) = self.settings.as_mut().map(|settings| &mut settings.servers) {
            page.busy = false;
            page.error = stopped.err();
        }
        self.load_servers(cx);
    }

    /// Draws the page: running servers with their state and memory, then missing ones.
    pub(super) fn render_servers(
        &self,
        page: &ServersPage,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let now = now_millis();
        let mut list = div().flex().flex_col().gap_1();
        match &page.list {
            None => list = list.child(muted(text::workspace::LOADING.get().to_owned())),
            Some(servers) if servers.is_empty() => {
                list = list.child(muted(text::workspace::NO_SERVERS.get().to_owned()));
            }
            Some(servers) => {
                for (index, server) in servers.iter().enumerate() {
                    list = list.child(server_row(index, server, now, page.busy, cx));
                }
            }
        }
        let missing = self.files.missing_servers.iter().map(|(lang, install)| {
            div()
                .flex()
                .flex_col()
                .px_2()
                .py_1()
                .child(SharedString::from(format!(
                    "{lang} · {}",
                    text::workspace::NOT_INSTALLED.get()
                )))
                .children(
                    (!install.is_empty()).then(|| muted(text::workspace::install_with(install))),
                )
        });
        let refresh = div()
            .id("settings-servers-refresh")
            .px_3()
            .py_1()
            .rounded_md()
            .cursor_pointer()
            .bg(rgb(theme::LINE2))
            .hover(|button| button.bg(rgb(theme::HOVER)))
            .child(text::workspace::REFRESH.get())
            .on_click(cx.listener(|this, _, _, cx| this.load_servers(cx)));
        div()
            .flex()
            .flex_col()
            .gap_2()
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(text::workspace::LANGUAGE_SERVERS.get()),
            )
            .child(muted(
                text::workspace::LANGUAGE_SERVERS_NOTE.get().to_owned(),
            ))
            .child(list)
            .children(missing)
            .children(page.error.clone().map(|error| {
                div()
                    .text_xs()
                    .text_color(rgb(theme::RED_TEXT))
                    .child(SharedString::from(error))
            }))
            .child(div().flex().mt_2().child(refresh))
            .into_any_element()
    }
}

/// Draws one server: language, folder, state, memory, last use, and a stop button.
fn server_row(
    index: usize,
    server: &LspServer,
    now: i64,
    busy: bool,
    cx: &mut Context<'_, Workspace>,
) -> impl IntoElement {
    let mut facts = vec![state_text(server.state).to_owned()];
    if server.footprint_bytes > 0 {
        facts.push(text::workspace::server_memory(server.footprint_bytes));
    }
    let minutes = now.saturating_sub(server.last_used) / 60_000;
    facts.push(text::workspace::used_ago(minutes.max(0)));
    let (lang, root) = (server.lang.clone(), server.root.clone());
    let stop = (server.state != LspState::Stopping).then(|| {
        div()
            .id(("settings-server-stop", index))
            .flex_none()
            .px_2()
            .rounded_sm()
            .bg(rgb(theme::LINE2))
            .when(!busy, |button| {
                button
                    .cursor_pointer()
                    .hover(|button| button.bg(rgb(theme::HOVER)))
            })
            .child(text::workspace::STOP_SERVER.get())
            .on_click(cx.listener(move |this, _, _, cx| {
                this.stop_language_server(lang.clone(), root.clone(), cx);
            }))
    });
    div()
        .flex()
        .items_center()
        .gap_2()
        .px_2()
        .py_1()
        .rounded_md()
        .child(
            div()
                .w(px(8.0))
                .h(px(8.0))
                .rounded_full()
                .bg(rgb(state_color(server.state))),
        )
        .child(
            div()
                .flex()
                .flex_col()
                .flex_1()
                .min_w_0()
                .child(SharedString::from(format!(
                    "{} · {}",
                    server.lang, server.server
                )))
                .child(muted(server.root.clone()))
                .child(muted(facts.join(" · "))),
        )
        .children(stop)
}

fn state_text(state: LspState) -> &'static str {
    match state {
        LspState::Starting => text::workspace::SERVER_STARTING.get(),
        LspState::Running => text::workspace::SERVER_RUNNING.get(),
        LspState::Restarting => text::workspace::SERVER_RESTARTING.get(),
        LspState::Failed => text::workspace::SERVER_FAILED.get(),
        LspState::Stopping => text::workspace::SERVER_STOPPING.get(),
    }
}

fn state_color(state: LspState) -> u32 {
    match state {
        LspState::Running => theme::GREEN,
        LspState::Starting | LspState::Restarting | LspState::Stopping => theme::AMBER,
        LspState::Failed => theme::RED_TEXT,
    }
}

fn muted(words: String) -> gpui::Div {
    div()
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .child(SharedString::from(words))
}

/// Unix time in milliseconds, as the daemon reports `last_used`.
fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|since| i64::try_from(since.as_millis()).ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 서버_상태는_말과_색으로_보인다() {
        assert_eq!(state_text(LspState::Running), "실행 중");
        assert_eq!(state_color(LspState::Failed), theme::RED_TEXT);
        assert_eq!(text::workspace::used_ago(0), "방금 사용");
        assert_eq!(text::workspace::used_ago(12), "12분 전 사용");
        assert_eq!(
            text::workspace::server_memory(150 * 1024 * 1024),
            "메모리 150 MB"
        );
    }
}
