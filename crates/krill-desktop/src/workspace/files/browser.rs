//! Browser tabs among the file tabs of a space.
//!
//! A browser tab's id is [`browser::tab_id`], kept in the same per-space tab
//! list as files so it opens, shows, and closes like one. It needs no daemon:
//! the page is loaded by an OS web view in this window.
//!
//! Web views are native child views drawn over the app, so every frame the
//! workspace tells each one whether its tab is on screen and whether a picker,
//! settings, a machine window, or corner notices should be seen over it. Only
//! the tabs [`Live`] keeps hold a web view; the others keep their address and
//! load it again when shown.

use std::collections::HashMap;

use gpui::{App, AppContext, Context, Entity, KeyDownEvent, Subscription, Window};

use super::super::Workspace;
use crate::browser::{self, BLANK, Cover, Live};
use crate::browser_view::{BrowserView, BrowserViewEvent};
use crate::tab_row::{TabItem, TabKind};
use crate::text;

/// Browser tabs of every space and their views.
#[derive(Default)]
pub(in crate::workspace) struct BrowserTabs {
    /// Number of the last tab opened in this window.
    opened: u64,
    views: HashMap<String, (Entity<BrowserView>, Subscription)>,
    live: Live,
}

impl BrowserTabs {
    /// Drops tab `id` and its web view.
    pub(super) fn remove(&mut self, id: &str) {
        self.live.forget(id);
        let _closed = self.views.remove(id);
    }
}

/// Returns whether `event` opens a browser tab: Cmd+Shift+O, or Ctrl+Shift+O on Windows.
#[must_use]
pub(in crate::workspace) fn is_open_key(event: &KeyDownEvent) -> bool {
    let modifiers = &event.keystroke.modifiers;
    let primary = if cfg!(windows) {
        modifiers.control && !modifiers.platform
    } else {
        modifiers.platform && !modifiers.control
    };
    primary && modifiers.shift && !modifiers.alt && event.keystroke.key.eq_ignore_ascii_case("o")
}

impl Workspace {
    /// Opens a browser tab in the selected space on `url`, or on a blank page with the
    /// address field focused.
    pub(in crate::workspace) fn open_browser(
        &mut self,
        url: Option<String>,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(space) = self.view.space.clone() else {
            self.show_error(text::browser::NO_SPACE.get().to_owned(), cx);
            return;
        };
        let tabs = &mut self.files.browser;
        tabs.opened += 1;
        let id = browser::tab_id(tabs.opened);
        let blank = url.is_none();
        let url = url.unwrap_or_else(|| BLANK.to_owned());
        let view = cx.new(|cx| BrowserView::new(url, window, cx));
        let events = cx.subscribe_in(&view, window, Self::browser_event);
        let _previous = self
            .files
            .browser
            .views
            .insert(id.clone(), (view.clone(), events));
        let _added = self.files.tabs.open(&space, &id);
        self.show_selection(window, cx);
        if blank {
            view.update(cx, |view, cx| view.focus_address(window, cx));
        }
    }

    /// Gives the shown browser tab a web view and releases those [`Live`] no longer keeps.
    pub(super) fn sync_browser(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(id) = self
            .shown_file()
            .filter(|id| browser::is_tab(id))
            .map(str::to_owned)
        else {
            return;
        };
        let tabs = &mut self.files.browser;
        for gone in tabs.live.show(&id) {
            if let Some((view, _)) = tabs.views.get(&gone) {
                view.update(cx, |view, _| view.release());
            }
        }
        if let Some((view, _)) = tabs.views.get(&id) {
            view.update(cx, |view, cx| view.attach(window, cx));
        }
    }

    fn browser_event(
        &mut self,
        _view: &Entity<BrowserView>,
        event: &BrowserViewEvent,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        match event {
            BrowserViewEvent::Titled => cx.notify(),
            BrowserViewEvent::OpenTab(url) => self.open_browser(Some(url.clone()), window, cx),
        }
    }

    /// The view of browser tab `id`.
    pub(super) fn browser_view(&self, id: &str) -> Option<Entity<BrowserView>> {
        self.files
            .browser
            .views
            .get(id)
            .map(|(view, _)| view.clone())
    }

    /// The tab row item of browser tab `id`.
    pub(super) fn browser_tab_item(&self, id: &str, selected: bool, cx: &App) -> TabItem {
        let title = self.files.browser.views.get(id).map_or_else(
            || text::browser::NEW_TAB.get().to_owned(),
            |(view, _)| view.read(cx).title(),
        );
        TabItem {
            id: id.to_owned(),
            title,
            dot: None,
            kind: TabKind::Browser,
            selected,
        }
    }

    /// Shows the web view of the browser tab on screen and hides every other one.
    ///
    /// Runs on every render of the workspace, which follows every change of the
    /// shown tab and of what is drawn over the middle area.
    pub(in crate::workspace) fn cover_browsers(&self, window: &Window, cx: &App) {
        let tabs = &self.files.browser;
        if tabs.views.is_empty() {
            return;
        }
        let shown = self.shown_file().filter(|id| browser::is_tab(id));
        let cover = Cover {
            modal: self.picker.is_some() || self.settings.is_some() || self.fleet_open(),
            toasts: self.toasts.iter().next().is_some(),
        };
        let width = f32::from(window.viewport_size().width);
        for (id, (view, _)) in &tabs.views {
            view.read(cx)
                .set_state(shown == Some(id.as_str()), cover, width);
        }
    }

    /// Hands keyboard focus back from the page on screen, after a press on the app.
    pub(in crate::workspace) fn release_browser_focus(&self, cx: &App) {
        if let Some(view) = self
            .shown_file()
            .filter(|id| browser::is_tab(id))
            .and_then(|id| self.browser_view(id))
        {
            view.read(cx).release_focus();
        }
    }
}
