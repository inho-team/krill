//! Wiki page tabs among the file tabs of a space.
//!
//! A page's tab id is [`PageRef::key`], kept in the same per-space tab list as
//! files so it opens, shows, and closes like one. Its view reads the page with
//! `wiki.show` and needs no document subscription. Like file views, a view is
//! made only for the tab on screen and again after a reconnect.

use std::sync::Arc;

use gpui::{App, AppContext, Context, Entity, Subscription, Window};

use super::super::Workspace;
use crate::tab_row::{TabItem, TabKind};
use crate::text;
use crate::wiki::PageRef;
use crate::wiki_view::{WikiView, WikiViewEvent};

/// A wiki page tab: the title to show until its view exists, and the view.
pub(super) struct WikiTab {
    title: String,
    /// The view, with the connection generation it read the page on.
    view: Option<(u64, Entity<WikiView>, Subscription)>,
}

impl Workspace {
    /// Opens `page` in a tab of the selected space, or shows its tab if it is open.
    pub(in crate::workspace) fn open_wiki(
        &mut self,
        page: &PageRef,
        title: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(space) = self.view.space.clone() else {
            self.show_error(text::wiki::NO_SPACE.get().to_owned(), cx);
            return;
        };
        let key = page.key();
        let _added = self.files.tabs.open(&space, &key);
        let _tab = self.files.wiki.entry(key).or_insert_with(|| WikiTab {
            title: title.to_owned(),
            view: None,
        });
        self.show_selection(window, cx);
    }

    /// Makes the view of the shown wiki tab `key` on the live connection.
    pub(super) fn sync_wiki(&mut self, key: &str, window: &mut Window, cx: &mut Context<'_, Self>) {
        let generation = self.generation;
        let current = self
            .files
            .wiki
            .get(key)
            .and_then(|tab| tab.view.as_ref())
            .is_some_and(|(opened, _, _)| *opened == generation);
        if current {
            return;
        }
        let (Some(page), Some(client)) = (PageRef::from_key(key), self.client()) else {
            return;
        };
        let title = self
            .files
            .wiki
            .get(key)
            .map_or_else(|| page.file_title().to_owned(), |tab| tab.title.clone());
        let view = cx.new(|cx| WikiView::new(Arc::clone(&client), page, title.clone(), cx));
        let events = cx.subscribe_in(&view, window, Self::wiki_view_event);
        let tab = self
            .files
            .wiki
            .entry(key.to_owned())
            .or_insert(WikiTab { title, view: None });
        tab.view = Some((generation, view, events));
    }

    fn wiki_view_event(
        &mut self,
        view: &Entity<WikiView>,
        event: &WikiViewEvent,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match event {
            WikiViewEvent::Open(page) => {
                let title = page.file_title().to_owned();
                self.open_wiki(page, &title, window, cx);
            }
            WikiViewEvent::Titled => {
                let view = view.read(cx);
                let key = view.page().key();
                if let Some(tab) = self.files.wiki.get_mut(&key) {
                    view.title().clone_into(&mut tab.title);
                }
                cx.notify();
            }
        }
    }

    /// Reads every open wiki page again, after the panel saw the wiki change.
    pub(in crate::workspace) fn reload_wiki_pages(&self, cx: &mut App) {
        for (_, view, _) in self.files.wiki.values().filter_map(|tab| tab.view.as_ref()) {
            view.update(cx, WikiView::reload);
        }
    }

    /// Drops wiki views made on an earlier connection; a page is read again when shown.
    pub(super) fn drop_stale_wiki(&mut self) {
        let generation = self.generation;
        for tab in self.files.wiki.values_mut() {
            if tab
                .view
                .as_ref()
                .is_some_and(|(opened, _, _)| *opened != generation)
            {
                tab.view = None;
            }
        }
    }

    /// The view of wiki tab `key` on the live connection, if made.
    pub(super) fn wiki_view(&self, key: &str) -> Option<Entity<WikiView>> {
        self.files
            .wiki
            .get(key)?
            .view
            .as_ref()
            .filter(|(generation, _, _)| *generation == self.generation)
            .map(|(_, view, _)| view.clone())
    }

    /// The tab row item of wiki tab `key`.
    pub(super) fn wiki_tab_item(&self, key: &str, selected: bool) -> TabItem {
        let title = self.files.wiki.get(key).map_or_else(
            || PageRef::from_key(key).map_or_else(String::new, |page| page.file_title().to_owned()),
            |tab| tab.title.clone(),
        );
        TabItem {
            id: key.to_owned(),
            title,
            dot: None,
            kind: TabKind::Wiki,
            selected,
        }
    }
}
