//! Answering a decision bundle: pick an option or write an answer for each
//! open question, send some or all, or take every recommendation.

use std::collections::{BTreeMap, BTreeSet};

use gpui::{
    AnyElement, App, Context, Entity, FontWeight, IntoElement, Subscription, div, prelude::*, rgb,
};
use krill_client::ClientError;
use krill_protocol::errors;
use krill_protocol::orch::{
    DECISION_ANSWER, DECISION_SHOW, DecisionItem, DecisionShowResult, DecisionState, DecisionView,
};

use super::{InboxView, Look, Review, Sending, actions, banner, button, mark, note};
use crate::inbox::decision::{self, Answer, Choice};
use crate::inbox::{self};
use crate::text_field::TextField;
use crate::{text, theme};

/// State of a decision review.
pub(super) struct DecisionReview {
    id: i64,
    view: Option<DecisionView>,
    reading: bool,
    read_error: Option<String>,
    send_error: Option<String>,
    /// Said after the bundle changed under a send and was read again.
    notice: Option<&'static str>,
    send: Sending,
    choices: BTreeMap<u32, Choice>,
    /// Fields of own answers, made when a question needs one.
    fields: BTreeMap<u32, (Entity<TextField>, Subscription)>,
    /// Questions whose background is shown.
    contexts: BTreeSet<u32>,
}

impl DecisionReview {
    pub(super) fn new(id: i64) -> Self {
        Self {
            id,
            view: None,
            reading: false,
            read_error: None,
            send_error: None,
            notice: None,
            send: Sending::default(),
            choices: BTreeMap::new(),
            fields: BTreeMap::new(),
            contexts: BTreeSet::new(),
        }
    }

    fn open(&self) -> bool {
        self.view.as_ref().is_some_and(decision::is_open)
    }

    fn editable(&self) -> bool {
        self.open() && !self.reading && !self.send.running && self.read_error.is_none()
    }

    fn texts(&self, cx: &App) -> BTreeMap<u32, String> {
        self.fields
            .iter()
            .map(|(number, (field, _))| (*number, field.read(cx).text().to_owned()))
            .collect()
    }

    fn picks(&self, cx: &App) -> Vec<krill_protocol::orch::DecisionPick> {
        self.view.as_ref().map_or_else(Vec::new, |view| {
            decision::picks(view, &self.choices, &self.texts(cx))
        })
    }

    /// Open questions that take a typed answer but have no field yet.
    fn missing_fields(&self) -> Vec<u32> {
        let Some(view) = self.view.as_ref() else {
            return Vec::new();
        };
        decision::unanswered(view)
            .into_iter()
            .filter(|number| !self.fields.contains_key(number))
            .filter(|&number| {
                let only_text =
                    decision::item(view, number).is_some_and(|item| item.options.is_empty());
                only_text || self.choices.get(&number) == Some(&Choice::Custom)
            })
            .collect()
    }

    fn accept(&mut self, view: DecisionView) {
        decision::retain_open(&view, &mut self.choices);
        decision::retain_open(&view, &mut self.fields);
        if !decision::is_open(&view) {
            self.send_error = None;
        }
        self.view = Some(view);
    }
}

impl InboxView {
    fn decision_at(&mut self, run: u64) -> Option<&mut DecisionReview> {
        match &mut self.open_at(run)?.review {
            Review::Decision(review) => Some(review),
            _ => None,
        }
    }

    fn open_decision(&mut self) -> Option<(u64, &mut DecisionReview)> {
        let open = self.open.as_mut()?;
        match &mut open.review {
            Review::Decision(review) => Some((open.run, review)),
            _ => None,
        }
    }

    /// Reads the decision on the right, or once the running send is answered.
    pub(super) fn load_decision(&mut self, cx: &mut Context<'_, Self>) {
        let Some((run, review)) = self.open_decision() else {
            return;
        };
        if review.send.running {
            review.send.refresh = true;
            return;
        }
        review.reading = true;
        review.read_error = None;
        let id = review.id;
        self.call(
            DECISION_SHOW,
            serde_json::to_value(decision::show_params(id)),
            serde_json::from_value,
            cx,
            move |this, result: Result<DecisionShowResult, ClientError>, cx| {
                this.decision_read(run, result, cx);
            },
        );
        cx.notify();
    }

    fn decision_read(
        &mut self,
        run: u64,
        result: Result<DecisionShowResult, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(review) = self.decision_at(run) else {
            return;
        };
        review.reading = false;
        match result {
            Ok(shown) => review.accept(shown.decision),
            Err(error) => review.read_error = Some(inbox::error_text(&error)),
        }
        self.ensure_fields(cx);
        cx.notify();
    }

    /// Makes answer fields for open questions that take only own answers.
    fn ensure_fields(&mut self, cx: &mut Context<'_, Self>) {
        let wanted = match self.open_decision() {
            Some((_, review)) if review.open() => review.missing_fields(),
            _ => return,
        };
        for number in wanted {
            let field = cx.new(|cx| {
                TextField::new("", cx)
                    .with_placeholder(text::inbox::DECISION_CUSTOM_PLACEHOLDER.get().to_owned())
                    .multiline()
            });
            // Typing changes which answers can be sent, so the buttons redraw.
            let observed = cx.observe(&field, |_, _, cx| cx.notify());
            if let Some((_, review)) = self.open_decision() {
                let _previous = review.fields.insert(number, (field, observed));
            }
        }
    }

    fn choose(&mut self, number: u32, choice: Choice, cx: &mut Context<'_, Self>) {
        if let Some((_, review)) = self.open_decision().filter(|(_, review)| review.editable()) {
            let _previous = review.choices.insert(number, choice);
        }
        self.ensure_fields(cx);
        cx.notify();
    }

    fn toggle_context(&mut self, number: u32, cx: &mut Context<'_, Self>) {
        if let Some((_, review)) = self.open_decision()
            && !review.contexts.remove(&number)
        {
            let _added = review.contexts.insert(number);
        }
        cx.notify();
    }

    /// Sends the drafted answers, or every recommendation when `recommended`.
    fn send_answers(&mut self, recommended: bool, cx: &mut Context<'_, Self>) {
        let picks = match self.open_decision() {
            Some((_, review)) if review.editable() => review.picks(cx),
            _ => return,
        };
        let Some((run, review)) = self.open_decision() else {
            return;
        };
        let Some(view) = &review.view else {
            return;
        };
        let unanswered = decision::unanswered(view);
        let answer = if recommended {
            if unanswered.is_empty() || !decision::missing_recommended(view, &unanswered).is_empty()
            {
                return;
            }
            Answer::Recommended(unanswered)
        } else if picks.is_empty() {
            return;
        } else {
            Answer::Picks(picks)
        };
        let params = decision::answer_params(review.id, inbox::request_id(), view.version, answer);
        review.send.running = true;
        review.send_error = None;
        review.notice = None;
        self.call(
            DECISION_ANSWER,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<DecisionShowResult, ClientError>, cx| {
                this.decision_sent(run, result, cx);
            },
        );
        cx.notify();
    }

    fn decision_sent(
        &mut self,
        run: u64,
        result: Result<DecisionShowResult, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(review) = self.decision_at(run) else {
            return;
        };
        review.send.running = false;
        match result {
            Ok(shown) => review.accept(shown.decision),
            Err(error) => {
                let code = inbox::error_code(&error);
                if code == Some(errors::DECISION_CLOSED) || code == Some(errors::DECISION_CONFLICT)
                {
                    review.notice = Some(text::inbox::DECISION_CHANGED.get());
                    review.send.refresh = true;
                } else {
                    review.send_error = Some(inbox::error_text(&error));
                }
            }
        }
        if std::mem::take(&mut review.send.refresh) {
            self.load_decision(cx);
        }
        self.ensure_fields(cx);
        cx.notify();
    }

    /// Draws the decision review and its actions.
    pub(super) fn render_decision(
        review: &DecisionReview,
        cx: &mut Context<'_, Self>,
    ) -> (Vec<AnyElement>, Option<AnyElement>) {
        let mut body = Vec::new();
        let mut lines: Vec<(String, u32)> = [&review.read_error, &review.send_error]
            .into_iter()
            .flatten()
            .map(|reason| (text::inbox::failed(reason), theme::RED_TEXT))
            .collect();
        lines.extend(review.notice.map(|words| (words.to_owned(), theme::AMBER)));
        body.extend(banner(lines));
        if review.read_error.is_some() {
            body.push(
                button(
                    "inbox-decision-retry",
                    text::inbox::RETRY.get(),
                    Look::Secondary,
                    true,
                )
                .on_click(cx.listener(|this, _, _, cx| this.load_decision(cx)))
                .into_any_element(),
            );
        }
        let Some(view) = &review.view else {
            if review.reading {
                body.push(note(text::inbox::DECISION_LOADING.get(), theme::MUTED));
            }
            return (body, None);
        };
        let status = match view.status {
            DecisionState::Answered => Some(text::inbox::DECISION_ANSWERED.get()),
            DecisionState::Cancelled => Some(text::inbox::DECISION_CANCELLED.get()),
            DecisionState::Open => None,
        };
        body.extend(status.map(|words| note(words, theme::GREEN)));
        for (number, item) in (1..).zip(&view.items) {
            body.push(render_question(number, item, view, review, cx));
        }
        let bar = review.open().then(|| decision_actions(view, review, cx));
        (body, bar)
    }
}

fn decision_actions(
    view: &DecisionView,
    review: &DecisionReview,
    cx: &mut Context<'_, InboxView>,
) -> AnyElement {
    let unanswered = decision::unanswered(view);
    let missing = decision::missing_recommended(view, &unanswered);
    let picks = review.picks(cx);
    let remaining = unanswered.len();
    let mut notes = Vec::new();
    if remaining < view.items.len() {
        notes.push(text::inbox::decision_remaining(remaining));
    } else if !picks.is_empty() && picks.len() < remaining {
        notes.push(text::inbox::decision_pending(remaining - picks.len()));
    }
    if !missing.is_empty() {
        let numbers: Vec<String> = missing.iter().map(u32::to_string).collect();
        notes.push(text::inbox::decision_missing(&numbers.join(", ")));
    }
    let editable = review.editable();
    let recommended = editable && missing.is_empty() && remaining > 0;
    let send = editable && !picks.is_empty();
    actions(
        notes,
        vec![
            button(
                "inbox-decision-recommended",
                text::inbox::DECISION_USE_RECOMMENDED.get(),
                Look::Secondary,
                recommended,
            )
            .when(recommended, |button| {
                button.on_click(cx.listener(|this, _, _, cx| this.send_answers(true, cx)))
            })
            .into_any_element(),
            button(
                "inbox-decision-send",
                text::inbox::DECISION_SEND.get(),
                Look::Primary,
                send,
            )
            .when(send, |button| {
                button.on_click(cx.listener(|this, _, _, cx| this.send_answers(false, cx)))
            })
            .into_any_element(),
        ],
    )
}

fn render_question(
    number: u32,
    item: &DecisionItem,
    view: &DecisionView,
    review: &DecisionReview,
    cx: &mut Context<'_, InboxView>,
) -> AnyElement {
    let context = item.context.clone().filter(|context| !context.is_empty());
    let shown = review.contexts.contains(&number);
    let saved = view
        .answers
        .get(&number)
        .map(|value| decision::saved_label(item, value));
    let mut column = div()
        .flex()
        .flex_col()
        .gap_1()
        .pt_2()
        .border_t_1()
        .border_color(rgb(theme::LINE))
        .child(
            div()
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(rgb(theme::TEXT))
                .child(format!("{number}. {}", item.question)),
        );
    if let Some(context) = context {
        column = column.child(
            div()
                .id(("inbox-context", number as usize))
                .text_xs()
                .text_color(rgb(theme::BLUE))
                .cursor_pointer()
                .child(format!(
                    "{} {}",
                    if shown { "▾" } else { "▸" },
                    text::inbox::DECISION_CONTEXT.get()
                ))
                .on_click(cx.listener(move |this, _, _, cx| this.toggle_context(number, cx))),
        );
        if shown {
            column = column.child(div().text_color(rgb(theme::TEXT3)).child(context));
        }
    }
    if let Some(saved) = saved {
        return column
            .child(note(text::inbox::decision_saved(&saved), theme::GREEN))
            .into_any_element();
    }
    if !decision::is_open(view) {
        return column.into_any_element();
    }
    column
        .children(render_choices(number, item, review, cx))
        .children(review.fields.get(&number).map(|(field, _)| {
            div()
                .px_2()
                .py_1()
                .rounded_md()
                .border_1()
                .border_color(rgb(theme::LINE3))
                .bg(rgb(theme::SURFACE))
                .child(field.clone())
        }))
        .into_any_element()
}

fn render_choices(
    number: u32,
    item: &DecisionItem,
    review: &DecisionReview,
    cx: &mut Context<'_, InboxView>,
) -> Vec<AnyElement> {
    if item.options.is_empty() {
        return Vec::new();
    }
    let enabled = review.editable();
    let chosen = review.choices.get(&number);
    let mut rows: Vec<AnyElement> = item
        .options
        .iter()
        .enumerate()
        .map(|(index, option)| {
            let on = chosen == Some(&Choice::Option(option.key.clone()));
            let mut detail = Vec::new();
            if item.recommended.as_deref() == Some(option.key.as_str()) {
                detail.push(text::inbox::DECISION_RECOMMENDED.get().to_owned());
            }
            detail.extend(option.tradeoff.clone());
            let key = option.key.clone();
            option_row(
                gpui::ElementId::Name(format!("inbox-option-{number}-{index}").into()),
                format!("{} {}", mark(on, true), option.label),
                detail.join(" · "),
                enabled,
            )
            .when(enabled, |row| {
                row.on_click(cx.listener(move |this, _, _, cx| {
                    this.choose(number, Choice::Option(key.clone()), cx);
                }))
            })
            .into_any_element()
        })
        .collect();
    let custom = chosen == Some(&Choice::Custom);
    rows.push(
        option_row(
            gpui::ElementId::Name(format!("inbox-option-{number}-custom").into()),
            format!(
                "{} {}",
                mark(custom, true),
                text::inbox::DECISION_CUSTOM.get()
            ),
            String::new(),
            enabled,
        )
        .when(enabled, |row| {
            row.on_click(cx.listener(move |this, _, _, cx| this.choose(number, Choice::Custom, cx)))
        })
        .into_any_element(),
    );
    rows
}

fn option_row(
    id: gpui::ElementId,
    label: String,
    detail: String,
    enabled: bool,
) -> gpui::Stateful<gpui::Div> {
    div()
        .id(id)
        .flex()
        .flex_col()
        .px_2()
        .py_1()
        .rounded_md()
        .text_color(rgb(if enabled { theme::TEXT2 } else { theme::MUTED }))
        .when(enabled, |row| {
            row.cursor_pointer().hover(|row| row.bg(rgb(theme::HOVER)))
        })
        .child(label)
        .when(!detail.is_empty(), |row| {
            row.child(
                div()
                    .pl_4()
                    .text_xs()
                    .text_color(rgb(theme::MUTED))
                    .child(detail),
            )
        })
}
