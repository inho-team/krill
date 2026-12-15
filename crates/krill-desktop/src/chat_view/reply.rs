//! Reply field, unsent replies, the prompt card, and the stop button of a Chat pane.
//!
//! Unsent replies and the draft live only in memory: closing the app drops them.

use std::sync::Arc;

use gpui::{AnyElement, ClipboardItem, Context, IntoElement, SharedString, div, prelude::*, rgb};
use krill_client::ClientError;
use krill_protocol::agent::{
    CHAT_REPLY, ChatReplyParams, ChatReplyResult, PROMPT_ANSWER, Prompt, PromptAnswerParams,
};
use krill_protocol::api::{AgentState, PROMPT_CHANGED, SEND, SendParams, TermInfo};
use serde_json::Value;

use super::ChatView;
use crate::chat::{self, Delivery, MAX_REPLY};
use crate::text;
use crate::theme;

/// Escape, base64-encoded: interrupts the agent like pressing Esc in its terminal.
const ESCAPE_B64: &str = "Gw==";
/// Body lines of a prompt shown on the card.
const CARD_LINES: usize = 8;

/// One reply that has not been written yet.
#[derive(Clone, Debug)]
struct Send {
    id: u64,
    text: String,
    state: Delivery,
}

/// The agent state the pane follows, from the daemon's terminal list.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Agent {
    status: Option<AgentState>,
    status_seq: u64,
    prompt: Option<Prompt>,
}

/// Reply and prompt state of one Chat pane.
#[derive(Debug, Default)]
pub(super) struct Reply {
    sends: Vec<Send>,
    next: u64,
    agent: Agent,
    /// Prompt fingerprint and status sequence the user answered or put off.
    hidden: Option<(String, u64)>,
    answering: bool,
    /// Last problem with a reply, answer, or stop request.
    notice: Option<String>,
}

impl Reply {
    /// The prompt waiting for an answer, unless the user already dealt with it.
    fn prompt(&self) -> Option<&Prompt> {
        if self.agent.status != Some(AgentState::Blocked) {
            return None;
        }
        let prompt = self.agent.prompt.as_ref()?;
        let hidden = self.hidden.as_ref().is_some_and(|(fingerprint, seq)| {
            *fingerprint == prompt.fingerprint && *seq == self.agent.status_seq
        });
        (!hidden).then_some(prompt)
    }

    fn sending(&self) -> bool {
        self.sends
            .iter()
            .any(|send| send.state == Delivery::Sending)
    }
}

impl ChatView {
    /// Follows the terminal's agent status and prompt from a daemon snapshot.
    pub fn observe(&mut self, info: &TermInfo, cx: &mut Context<'_, Self>) {
        let changed = self.reply.agent.status != info.status
            || self.reply.agent.status_seq != info.status_seq
            || self.reply.agent.prompt != info.prompt;
        if changed {
            self.reply.agent = Agent {
                status: info.status,
                status_seq: info.status_seq,
                prompt: info.prompt.clone(),
            };
            cx.notify();
        }
    }

    /// Sends the field's text as a reply unless something stands in the way.
    pub(super) fn submit(&mut self, text: &str, cx: &mut Context<'_, Self>) {
        if text.trim().is_empty() {
            return;
        }
        let refused = if text.len() > MAX_REPLY {
            Some(text::chat::REPLY_TOO_LONG.get())
        } else if self.reply.prompt().is_some() {
            Some(text::chat::ANSWER_CARD_FIRST.get())
        } else if self.reply.sending() {
            Some(text::chat::STILL_SENDING.get())
        } else {
            None
        };
        if let Some(reason) = refused {
            self.reply.notice = Some(reason.to_owned());
            cx.notify();
            return;
        }
        self.reply.next += 1;
        let id = self.reply.next;
        self.reply.sends.push(Send {
            id,
            text: text.to_owned(),
            state: Delivery::Sending,
        });
        self.reply.notice = None;
        self.composer.update(cx, |field, cx| field.set_text("", cx));
        self.deliver(id, cx);
    }

    fn deliver(&mut self, send: u64, cx: &mut Context<'_, Self>) {
        let Some(text) = self
            .reply
            .sends
            .iter()
            .find(|item| item.id == send)
            .map(|item| item.text.clone())
        else {
            return;
        };
        let client = Arc::clone(&self.client);
        let params = ChatReplyParams {
            id: self.id,
            text,
            confirm: true,
        };
        let call = cx
            .background_executor()
            .spawn(async move { client.call::<_, ChatReplyResult>(CHAT_REPLY, &params) });
        cx.spawn(async move |this, cx| {
            let result = call.await;
            drop(this.update(cx, |this, cx| this.settle(send, &result, cx)));
        })
        .detach();
        cx.notify();
    }

    fn settle(
        &mut self,
        send: u64,
        result: &Result<ChatReplyResult, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(index) = self.reply.sends.iter().position(|item| item.id == send) else {
            return;
        };
        match chat::delivery(result) {
            None => drop(self.reply.sends.remove(index)),
            // Nothing was written, so an empty field gets the text back to edit.
            Some(Delivery::Rejected) if self.composer.read(cx).text().is_empty() => {
                let item = self.reply.sends.remove(index);
                self.composer
                    .update(cx, |field, cx| field.set_text(&item.text, cx));
                self.reply.notice = Some(Delivery::Rejected.text().to_owned());
            }
            Some(state) => {
                if let Some(item) = self.reply.sends.get_mut(index) {
                    item.state = state;
                }
            }
        }
        cx.notify();
    }

    fn retry(&mut self, send: u64, cx: &mut Context<'_, Self>) {
        if self.reply.sending() {
            return;
        }
        if let Some(item) = self.reply.sends.iter_mut().find(|item| item.id == send) {
            item.state = Delivery::Sending;
            self.deliver(send, cx);
        }
    }

    fn copy(&self, send: u64, cx: &mut Context<'_, Self>) {
        if let Some(item) = self.reply.sends.iter().find(|item| item.id == send) {
            cx.write_to_clipboard(ClipboardItem::new_string(item.text.clone()));
        }
    }

    fn forget(&mut self, send: u64, cx: &mut Context<'_, Self>) {
        self.reply.sends.retain(|item| item.id != send);
        cx.notify();
    }

    /// Hides the prompt card until the agent shows another prompt.
    fn put_off(&mut self, cx: &mut Context<'_, Self>) {
        if let Some(prompt) = self.reply.prompt() {
            self.reply.hidden = Some((prompt.fingerprint.clone(), self.reply.agent.status_seq));
            cx.notify();
        }
    }

    fn answer(&mut self, index: u8, cx: &mut Context<'_, Self>) {
        if self.reply.answering {
            return;
        }
        let Some(prompt) = self.reply.prompt() else {
            return;
        };
        let params = PromptAnswerParams {
            id: self.id,
            index,
            expect: prompt.fingerprint.clone(),
        };
        self.reply.answering = true;
        self.reply.notice = None;
        let client = Arc::clone(&self.client);
        let call = cx
            .background_executor()
            .spawn(async move { client.call::<_, Value>(PROMPT_ANSWER, &params) });
        cx.spawn(async move |this, cx| {
            let result = call.await;
            drop(this.update(cx, |this, cx| this.answered(&result, cx)));
        })
        .detach();
        cx.notify();
    }

    fn answered(&mut self, result: &Result<Value, ClientError>, cx: &mut Context<'_, Self>) {
        self.reply.answering = false;
        match result {
            Ok(_) => self.put_off(cx),
            Err(ClientError::Rpc(error)) if error.code == PROMPT_CHANGED => {
                self.put_off(cx);
                self.reply.notice = Some(text::chat::OPTIONS_CHANGED.get().to_owned());
            }
            Err(error) => self.reply.notice = Some(text::chat::send_failed(error)),
        }
        cx.notify();
    }

    /// Sends Esc to the terminal, which interrupts a working agent.
    fn stop(&mut self, cx: &mut Context<'_, Self>) {
        let client = Arc::clone(&self.client);
        let params = SendParams {
            id: self.id,
            bytes_b64: ESCAPE_B64.to_owned(),
        };
        let call = cx
            .background_executor()
            .spawn(async move { client.call::<_, Value>(SEND, &params) });
        cx.spawn(async move |this, cx| {
            let result = call.await;
            drop(this.update(cx, |this, cx| this.stopped(&result, cx)));
        })
        .detach();
    }

    fn stopped(&mut self, result: &Result<Value, ClientError>, cx: &mut Context<'_, Self>) {
        if let Err(error) = result {
            self.reply.notice = Some(text::chat::stop_failed(error));
            cx.notify();
        }
    }

    /// Draws everything under the conversation: card, unsent replies, notice, and field.
    pub(super) fn render_reply(&self, cx: &mut Context<'_, Self>) -> AnyElement {
        let notice = self
            .reply
            .notice
            .clone()
            .map(|text| div().text_xs().text_color(rgb(theme::RED_TEXT)).child(text));
        div()
            .flex()
            .flex_col()
            .flex_none()
            .gap_1()
            .px_3()
            .py_2()
            .border_t_1()
            .border_color(rgb(theme::LINE))
            .bg(rgb(theme::PANEL))
            .children(
                self.reply
                    .prompt()
                    .map(|prompt| self.render_card(prompt, cx)),
            )
            .children(self.reply.sends.iter().map(|send| render_send(send, cx)))
            .children(notice)
            .child(self.render_field(cx))
            .into_any_element()
    }

    fn render_field(&self, cx: &mut Context<'_, Self>) -> impl IntoElement + use<> {
        let working = self.reply.agent.status == Some(AgentState::Working);
        let stop = working.then(|| {
            button("chat-stop", text::chat::STOP.get(), theme::AMBER)
                .on_click(cx.listener(|this, _, _, cx| this.stop(cx)))
        });
        let send = button("chat-send", text::chat::SEND.get(), theme::TEXT).on_click(cx.listener(
            |this, _, _, cx| {
                let text = this.composer.read(cx).text().to_owned();
                this.submit(&text, cx);
            },
        ));
        div()
            .flex()
            .items_end()
            .gap_2()
            .child(div().flex_1().min_w_0().child(self.composer.clone()))
            .children(stop)
            .child(send)
    }

    fn render_card(&self, prompt: &Prompt, cx: &mut Context<'_, Self>) -> AnyElement {
        let body = prompt
            .body
            .iter()
            .take(CARD_LINES)
            .map(|line| SharedString::from(line.clone()));
        let options = prompt.options.iter().map(|option| {
            let index = option.index;
            button(
                SharedString::from(format!("chat-option-{index}")),
                SharedString::from(format!("{index}. {}", option.label)),
                if self.reply.answering {
                    theme::MUTED
                } else {
                    theme::TEXT
                },
            )
            .on_click(cx.listener(move |this, _, _, cx| this.answer(index, cx)))
        });
        let unreadable = prompt.options.is_empty().then(|| {
            div()
                .text_xs()
                .text_color(rgb(theme::MUTED))
                .child(text::chat::OPTIONS_UNREADABLE.get())
        });
        div()
            .flex()
            .flex_col()
            .gap_1()
            .p_2()
            .rounded_md()
            .border_1()
            .border_color(rgb(theme::AMBER_LINE))
            .bg(rgb(theme::TAG_AMBER))
            .child(
                div()
                    .text_color(rgb(theme::AMBER))
                    .child(SharedString::from(prompt.title.clone())),
            )
            .children(body.map(|line| div().text_xs().text_color(rgb(theme::TEXT3)).child(line)))
            .child(div().flex().flex_wrap().gap_1().children(options))
            .children(unreadable)
            .child(
                div()
                    .flex()
                    .gap_1()
                    .child(
                        button("chat-later", text::chat::LATER.get(), theme::MUTED)
                            .on_click(cx.listener(|this, _, _, cx| this.put_off(cx))),
                    )
                    .child(
                        button("chat-card-stop", text::chat::STOP.get(), theme::AMBER)
                            .on_click(cx.listener(|this, _, _, cx| this.stop(cx))),
                    ),
            )
            .into_any_element()
    }
}

/// Draws an unsent reply with what happened to it and what can be done.
fn render_send(send: &Send, cx: &mut Context<'_, ChatView>) -> AnyElement {
    let first = send.text.lines().next().unwrap_or_default();
    let id = send.id;
    let actions = (send.state != Delivery::Sending).then(|| {
        div()
            .flex()
            .gap_1()
            .child(
                button(("chat-retry", id), text::chat::RESEND.get(), theme::AMBER)
                    .on_click(cx.listener(move |this, _, _, cx| this.retry(id, cx))),
            )
            .child(
                button(("chat-copy", id), text::chat::COPY.get(), theme::MUTED)
                    .on_click(cx.listener(move |this, _, _, cx| this.copy(id, cx))),
            )
            .child(
                button(("chat-forget", id), text::chat::FORGET.get(), theme::MUTED)
                    .on_click(cx.listener(move |this, _, _, cx| this.forget(id, cx))),
            )
    });
    let check = (send.state == Delivery::Unconfirmed).then(|| {
        div()
            .text_xs()
            .text_color(rgb(theme::MUTED))
            .child(text::chat::CHECK_BEFORE_RESEND.get())
    });
    div()
        .flex()
        .flex_col()
        .gap_0p5()
        .child(
            div()
                .text_xs()
                .overflow_hidden()
                .whitespace_nowrap()
                .text_ellipsis()
                .child(SharedString::from(first.to_owned())),
        )
        .child(
            div()
                .text_xs()
                .text_color(rgb(if send.state == Delivery::Sending {
                    theme::MUTED
                } else {
                    theme::RED_TEXT
                }))
                .child(send.state.text()),
        )
        .children(check)
        .children(actions)
        .into_any_element()
}

fn button(
    id: impl Into<gpui::ElementId>,
    label: impl Into<SharedString>,
    color: u32,
) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id)
        .flex_none()
        .px_2()
        .py_0p5()
        .rounded_md()
        .text_xs()
        .text_color(rgb(color))
        .cursor_pointer()
        .hover(|button| button.bg(rgb(theme::HOVER)))
        .child(label.into())
}

#[cfg(test)]
mod tests {
    use krill_protocol::agent::{PromptKind, PromptOption};

    use super::*;

    fn prompt(fingerprint: &str) -> Prompt {
        Prompt {
            kind: PromptKind::Permission,
            title: "Allow?".to_owned(),
            body: Vec::new(),
            options: vec![PromptOption {
                index: 1,
                label: "Yes".to_owned(),
            }],
            fingerprint: fingerprint.to_owned(),
        }
    }

    #[test]
    fn card_shows_only_while_blocked_and_not_put_off() {
        let mut reply = Reply {
            agent: Agent {
                status: Some(AgentState::Working),
                status_seq: 3,
                prompt: Some(prompt("a")),
            },
            ..Reply::default()
        };
        assert!(reply.prompt().is_none());
        reply.agent.status = Some(AgentState::Blocked);
        assert!(reply.prompt().is_some());
        reply.hidden = Some(("a".to_owned(), 3));
        assert!(reply.prompt().is_none());
        // The same dialog shown again later is a new prompt.
        reply.agent.status_seq = 4;
        assert!(reply.prompt().is_some());
        reply.agent.prompt = Some(prompt("b"));
        reply.agent.status_seq = 3;
        assert!(reply.prompt().is_some());
    }
}
