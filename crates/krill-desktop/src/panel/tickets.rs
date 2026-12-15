//! Tickets tab: the daemon's ticket list and a form to add one.

use gpui::{AppContext, Context, Entity, Subscription, Window};
use krill_client::ClientError;
use krill_client::layout::new_request_id;
use krill_protocol::bots::{
    TICKET_CREATE, TICKET_LIST, TicketCreate, TicketList, TicketListResult, TicketResult,
    WireTicket,
};
use krill_protocol::orch::{Caller, RequestKey};

use super::{Panel, Reading};
use crate::git_panel;
use crate::text;
use crate::text_field::{FieldEvent, TextField};

/// Terminal number the daemon treats as the user rather than an agent.
const USER: u32 = 0;

/// The ticket list and the form to add one.
pub(super) struct Tickets {
    pub(super) list: List,
    reading: Reading,
    pub(super) form: Option<Form>,
}

impl Default for Tickets {
    fn default() -> Self {
        Self {
            list: List::Idle,
            reading: Reading::Idle,
            form: None,
        }
    }
}

/// What the tab knows about the tickets.
pub(super) enum List {
    Idle,
    Loading,
    Ready(Vec<WireTicket>),
    Failed(String),
}

/// The form that adds a ticket.
pub(super) struct Form {
    pub(super) title: Entity<TextField>,
    pub(super) body: Entity<TextField>,
    pub(super) sending: bool,
    _title: Subscription,
    _body: Subscription,
}

impl Panel {
    /// Reads the ticket list; a read already running is followed by one more.
    pub(super) fn load_tickets(&mut self, cx: &mut Context<'_, Self>) {
        if self.tickets.reading != Reading::Idle {
            self.tickets.reading = Reading::Again;
            return;
        }
        self.tickets.reading = Reading::Running;
        if !matches!(self.tickets.list, List::Ready(_)) {
            self.tickets.list = List::Loading;
        }
        let params = TicketList {
            status: None,
            assignee: None,
            watcher: None,
            include_closed: true,
        };
        self.call(
            TICKET_LIST,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            |this, result: Result<TicketListResult, ClientError>, cx| {
                let again = this.tickets.reading == Reading::Again;
                this.tickets.reading = Reading::Idle;
                this.tickets.list = match result {
                    Ok(page) => List::Ready(page.tickets),
                    // A failed refresh keeps the list already shown.
                    Err(error) if matches!(this.tickets.list, List::Ready(_)) => {
                        this.say(git_panel::error_text(&error), true);
                        std::mem::replace(&mut this.tickets.list, List::Idle)
                    }
                    Err(error) => List::Failed(git_panel::error_text(&error)),
                };
                if again {
                    this.load_tickets(cx);
                }
                cx.notify();
            },
        );
    }

    /// Opens the form that adds a ticket, with the title focused.
    pub(super) fn open_ticket_form(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.tickets.form.is_some() {
            return;
        }
        let title = cx
            .new(|cx| TextField::new("", cx).with_placeholder(text::panel::TITLE.get().to_owned()));
        let body = cx.new(|cx| {
            TextField::new("", cx)
                .with_placeholder(text::panel::TICKET_BODY_PLACEHOLDER.get().to_owned())
                .multiline()
        });
        let submit = |this: &mut Self,
                      _: Entity<TextField>,
                      event: &FieldEvent,
                      cx: &mut Context<'_, Self>| {
            if matches!(event, FieldEvent::Submit(_)) {
                this.create_ticket(cx);
            }
        };
        let title_events = cx.subscribe(&title, submit);
        let body_events = cx.subscribe(&body, submit);
        title.update(cx, |field, cx| field.focus(window, cx));
        self.tickets.form = Some(Form {
            title,
            body,
            sending: false,
            _title: title_events,
            _body: body_events,
        });
        cx.notify();
    }

    /// Closes the ticket form without adding anything.
    pub(super) fn close_ticket_form(&mut self, cx: &mut Context<'_, Self>) {
        self.tickets.form = None;
        cx.notify();
    }

    /// Adds the ticket written in the form.
    pub(super) fn create_ticket(&mut self, cx: &mut Context<'_, Self>) {
        let Some(form) = self.tickets.form.as_mut().filter(|form| !form.sending) else {
            return;
        };
        let title = form.title.read(cx).text().trim().to_owned();
        if title.is_empty() {
            self.say(text::panel::TICKET_TITLE_MISSING.get().to_owned(), true);
            cx.notify();
            return;
        }
        let body = form.body.read(cx).text().trim().to_owned();
        let request_id = match new_request_id() {
            Ok(id) => id,
            Err(error) => {
                self.say(text::panel::request_failed(error), true);
                cx.notify();
                return;
            }
        };
        form.sending = true;
        let params = TicketCreate {
            key: RequestKey {
                caller: Caller { terminal: USER },
                request_id,
                replay_only: false,
            },
            title,
            body: (!body.is_empty()).then_some(body),
            assignee: None,
            due_at: None,
            priority: None,
            watchers: Vec::new(),
        };
        self.call(
            TICKET_CREATE,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            |this, result: Result<TicketResult, ClientError>, cx| this.ticket_created(result, cx),
        );
        cx.notify();
    }

    fn ticket_created(
        &mut self,
        result: Result<TicketResult, ClientError>,
        cx: &mut Context<'_, Self>,
    ) {
        match result {
            Ok(created) => {
                self.tickets.form = None;
                self.say(text::panel::ticket_created(created.ticket.id), false);
                self.load_tickets(cx);
            }
            Err(error) => {
                if let Some(form) = self.tickets.form.as_mut() {
                    form.sending = false;
                }
                self.say(git_panel::error_text(&error), true);
            }
        }
        cx.notify();
    }
}
