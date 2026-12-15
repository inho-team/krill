//! The Wiki tab of the panel: the page list, wiki search, and the add form.
//!
//! The list is read when the tab is shown, on refresh, and when the panel's
//! event subscription reports a wiki change; there is no polling. A search runs
//! after a pause in typing and a late answer to an older query is dropped. The
//! tab's state lives in the panel and goes away with it.

use gpui::{AppContext, Context, Entity, Subscription, UniformListScrollHandle, Window};
use krill_client::ClientError;
use krill_client::layout::new_request_id;
use krill_protocol::wiki::{
    AddResult, ListParams, ListResult, SearchParams, SearchResult, WIKI_ADD, WIKI_LIST, WIKI_SEARCH,
};

use super::{Panel, PanelEvent, Reading, Tab};
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::wiki::{self, AddKind, Rows};

/// What the tab knows about the page list or a search.
pub(super) enum Listing {
    /// Nothing asked yet, or a search is waiting for a pause in typing.
    Idle,
    Loading,
    Ready(Rows),
    Failed(String),
}

/// The Wiki tab's state.
pub(super) struct WikiTab {
    pub(super) field: Entity<TextField>,
    /// The query the search is for; empty shows the page list.
    pub(super) query: String,
    pub(super) list: Listing,
    reading: Reading,
    /// The change batch waiting for review, as the last list said.
    pub(super) pending: Option<i64>,
    pub(super) hits: Listing,
    /// Bumped for every query, so a late answer of an older one is dropped.
    generation: u64,
    pub(super) form: Option<AddForm>,
    pub(super) scroll: UniformListScrollHandle,
    /// Field events and edits; dropping them with the tab ends them.
    _subscriptions: [Subscription; 2],
}

impl WikiTab {
    /// The lines on screen: the hits while a query is typed, else the pages.
    pub(super) fn shown(&self) -> &Listing {
        if self.query.is_empty() {
            &self.list
        } else {
            &self.hits
        }
    }
}

/// The form that adds a memo or a link.
pub(super) struct AddForm {
    pub(super) kind: AddKind,
    pub(super) name: Entity<TextField>,
    pub(super) memo: Entity<TextField>,
    pub(super) url: Entity<TextField>,
    pub(super) sending: bool,
    pub(super) error: Option<String>,
    _subscriptions: [Subscription; 3],
}

impl Panel {
    /// Shows the Wiki tab with its search field focused.
    pub(super) fn show_wiki(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.show_tab(Tab::Wiki, cx);
        if let Some(tab) = &self.wiki {
            tab.field.update(cx, |field, cx| field.focus(window, cx));
        }
    }

    /// Makes the Wiki tab's state the first time it is shown.
    pub(super) fn ensure_wiki(&mut self, cx: &mut Context<'_, Self>) {
        if self.wiki.is_some() {
            return;
        }
        let field = cx.new(|cx| {
            TextField::new("", cx).with_placeholder(text::wiki::SEARCH_PLACEHOLDER.get().to_owned())
        });
        let events = cx.subscribe(&field, |this, field, event: &FieldEvent, cx| match event {
            FieldEvent::Submit(_) => this.wiki_query_changed(true, cx),
            FieldEvent::Cancel => field.update(cx, |field, cx| field.set_text("", cx)),
        });
        let edits = cx.observe(&field, |this, _, cx| this.wiki_query_changed(false, cx));
        self.wiki = Some(WikiTab {
            field,
            query: String::new(),
            list: Listing::Idle,
            reading: Reading::Idle,
            pending: None,
            hits: Listing::Idle,
            generation: 0,
            form: None,
            scroll: UniformListScrollHandle::new(),
            _subscriptions: [events, edits],
        });
    }

    /// Reads the page list; a read already running is followed by one more.
    pub(super) fn load_wiki(&mut self, cx: &mut Context<'_, Self>) {
        let Some(tab) = self.wiki.as_mut() else {
            return;
        };
        if tab.reading != Reading::Idle {
            tab.reading = Reading::Again;
            return;
        }
        tab.reading = Reading::Running;
        if !matches!(tab.list, Listing::Ready(_)) {
            tab.list = Listing::Loading;
        }
        self.call(
            WIKI_LIST,
            serde_json::to_value(ListParams::default()),
            serde_json::from_value,
            cx,
            |this, result: Result<ListResult, ClientError>, cx| this.wiki_listed(result, cx),
        );
    }

    fn wiki_listed(&mut self, result: Result<ListResult, ClientError>, cx: &mut Context<'_, Self>) {
        let Some(tab) = self.wiki.as_mut() else {
            return;
        };
        let again = tab.reading == Reading::Again;
        tab.reading = Reading::Idle;
        match result {
            Ok(listed) => {
                tab.pending = listed.pending_batch;
                tab.list = Listing::Ready(wiki::page_rows(listed.pages));
            }
            // A failed refresh keeps the list already shown.
            Err(error) if matches!(tab.list, Listing::Ready(_)) => {
                self.say(wiki::error_text(&error), true);
            }
            Err(error) => tab.list = Listing::Failed(wiki::error_text(&error)),
        }
        if again {
            self.load_wiki(cx);
        }
        cx.notify();
    }

    /// Reads the list again and repeats the search, as the refresh button does.
    pub(super) fn refresh_wiki(&mut self, cx: &mut Context<'_, Self>) {
        self.load_wiki(cx);
        self.wiki_query_changed(true, cx);
    }

    /// Reacts to a wiki event from the subscription.
    ///
    /// Pages may have changed, so open page tabs are told to read again; the list
    /// is read again only while the tab is shown, and once more when it is next shown.
    pub(super) fn wiki_changed(&mut self, pages: bool, cx: &mut Context<'_, Self>) {
        if pages {
            cx.emit(PanelEvent::WikiChanged);
        }
        if self.tab == Tab::Wiki {
            self.refresh_wiki(cx);
        }
    }

    /// Starts a search when the query changed, or at once when `now` is set.
    fn wiki_query_changed(&mut self, now: bool, cx: &mut Context<'_, Self>) {
        let Some(tab) = self.wiki.as_mut() else {
            return;
        };
        let query = tab.field.read(cx).text().trim().to_owned();
        if !now && query == tab.query {
            return;
        }
        tab.generation += 1;
        let generation = tab.generation;
        tab.query = query;
        tab.hits = Listing::Idle;
        tab.scroll.scroll_to_item(0, gpui::ScrollStrategy::Top);
        if !tab.query.is_empty() {
            let pause = if now {
                std::time::Duration::ZERO
            } else {
                wiki::DEBOUNCE
            };
            cx.spawn(async move |this, cx| {
                cx.background_executor().timer(pause).await;
                drop(this.update(cx, |this, cx| this.search_wiki(generation, cx)));
            })
            .detach();
        }
        cx.notify();
    }

    /// Sends `wiki.search` for `generation` unless a newer query replaced it.
    fn search_wiki(&mut self, generation: u64, cx: &mut Context<'_, Self>) {
        let Some(tab) = self
            .wiki
            .as_mut()
            .filter(|tab| tab.generation == generation)
        else {
            return;
        };
        tab.hits = Listing::Loading;
        let params = SearchParams {
            query: tab.query.clone(),
            limit: wiki::SEARCH_LIMIT,
        };
        self.call(
            WIKI_SEARCH,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            move |this, result: Result<SearchResult, ClientError>, cx| {
                let Some(tab) = this
                    .wiki
                    .as_mut()
                    .filter(|tab| tab.generation == generation)
                else {
                    return;
                };
                tab.hits = match result {
                    Ok(found) => Listing::Ready(wiki::hit_rows(found.hits)),
                    Err(error) => {
                        Listing::Failed(text::wiki::search_failed(wiki::error_text(&error)))
                    }
                };
                cx.notify();
            },
        );
        cx.notify();
    }

    /// Asks the window to open line `index` of the shown list in a page tab.
    pub(super) fn open_wiki_row(&mut self, index: usize, cx: &mut Context<'_, Self>) {
        let row = self
            .wiki
            .as_ref()
            .and_then(|tab| match tab.shown() {
                Listing::Ready(rows) => rows.rows.get(index),
                _ => None,
            })
            .cloned();
        if let Some(row) = row {
            cx.emit(PanelEvent::OpenWiki {
                page: row.page,
                title: row.title,
            });
        }
    }

    /// Opens the add form with its content field focused.
    pub(super) fn open_wiki_form(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(tab) = self.wiki.as_mut() else {
            return;
        };
        if tab.form.is_some() {
            return;
        }
        let name = form_field(text::wiki::NAME_PLACEHOLDER, false, cx);
        let memo = form_field(text::wiki::MEMO_PLACEHOLDER, true, cx);
        let url = form_field(text::wiki::URL_PLACEHOLDER, false, cx);
        let submit = |this: &mut Self,
                      _: Entity<TextField>,
                      event: &FieldEvent,
                      cx: &mut Context<'_, Self>| {
            match event {
                FieldEvent::Submit(_) => this.send_wiki_form(cx),
                FieldEvent::Cancel => this.close_wiki_form(cx),
            }
        };
        let subscriptions = [
            cx.subscribe(&name, submit),
            cx.subscribe(&memo, submit),
            cx.subscribe(&url, submit),
        ];
        memo.update(cx, |field, cx| field.focus(window, cx));
        if let Some(tab) = self.wiki.as_mut() {
            tab.form = Some(AddForm {
                kind: AddKind::Memo,
                name,
                memo,
                url,
                sending: false,
                error: None,
                _subscriptions: subscriptions,
            });
        }
        cx.notify();
    }

    /// Closes the add form without adding anything.
    pub(super) fn close_wiki_form(&mut self, cx: &mut Context<'_, Self>) {
        if let Some(tab) = self.wiki.as_mut() {
            tab.form = None;
        }
        cx.notify();
    }

    /// Switches the add form between memo and link, focusing the matching field.
    pub(super) fn set_wiki_kind(
        &mut self,
        kind: AddKind,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(form) = self.wiki.as_mut().and_then(|tab| tab.form.as_mut()) else {
            return;
        };
        form.kind = kind;
        form.error = None;
        let field = match kind {
            AddKind::Memo => form.memo.clone(),
            AddKind::Link => form.url.clone(),
        };
        field.update(cx, |field, cx| field.focus(window, cx));
        cx.notify();
    }

    /// Sends the add form as `wiki.add`.
    pub(super) fn send_wiki_form(&mut self, cx: &mut Context<'_, Self>) {
        let Some(form) = self
            .wiki
            .as_mut()
            .and_then(|tab| tab.form.as_mut())
            .filter(|form| !form.sending)
        else {
            return;
        };
        let content = match form.kind {
            AddKind::Memo => &form.memo,
            AddKind::Link => &form.url,
        };
        let content = content.read(cx).text().to_owned();
        let name = form.name.read(cx).text().to_owned();
        let request_id = match new_request_id() {
            Ok(id) => id,
            Err(error) => {
                form.error = Some(text::panel::request_failed(error));
                cx.notify();
                return;
            }
        };
        let params = match wiki::add_params(form.kind, &name, &content, request_id) {
            Ok(params) => params,
            Err(error) => {
                form.error = Some(error.text().to_owned());
                cx.notify();
                return;
            }
        };
        form.sending = true;
        form.error = None;
        self.call(
            WIKI_ADD,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            |this, result: Result<AddResult, ClientError>, cx| this.wiki_added(result, cx),
        );
        cx.notify();
    }

    fn wiki_added(&mut self, result: Result<AddResult, ClientError>, cx: &mut Context<'_, Self>) {
        match result {
            Ok(_) => {
                if let Some(tab) = self.wiki.as_mut() {
                    tab.form = None;
                }
                self.say(text::wiki::ADDED.get().to_owned(), false);
            }
            Err(error) => {
                if let Some(form) = self.wiki.as_mut().and_then(|tab| tab.form.as_mut()) {
                    form.sending = false;
                    form.error = Some(text::wiki::add_failed(wiki::error_text(&error)));
                }
            }
        }
        cx.notify();
    }
}

/// A field of the add form showing `placeholder` while empty.
fn form_field(
    placeholder: text::T,
    multiline: bool,
    cx: &mut Context<'_, Panel>,
) -> Entity<TextField> {
    let placeholder = placeholder.get().to_owned();
    cx.new(|cx| {
        let field = TextField::new("", cx).with_placeholder(placeholder);
        if multiline { field.multiline() } else { field }
    })
}
