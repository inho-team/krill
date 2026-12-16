//! Browser tab view: an address bar over a native child web view.
//!
//! The web view is an OS view (WKWebView on macOS, WebView2 on Windows) made a
//! child of the window with wry. It is drawn above everything gpui draws, so it
//! is placed and hidden by hand: the page area measures itself on every frame
//! and moves the web view only when that changed, and the workspace tells the
//! view whether its tab is on screen and whether something should be seen over
//! it. The web view exists only while the workspace keeps it alive; releasing
//! it ends its web content process and keeps the address to load again.

use std::cell::{Cell, RefCell};
use std::path::PathBuf;
use std::rc::Rc;

use futures::StreamExt;
use futures::channel::mpsc::{self, UnboundedReceiver, UnboundedSender};
use gpui::{
    AnyElement, Bounds, Context, Div, Entity, EventEmitter, FocusHandle, Focusable, IntoElement,
    Pixels, Render, SharedString, Stateful, Subscription, Window, canvas, div, prelude::*, px, rgb,
};
use wry::dpi::{LogicalPosition, LogicalSize};
use wry::{NewWindowResponse, PageLoadEvent, Rect, WebContext, WebView, WebViewBuilder};

use crate::browser::{self, Cover};
use crate::fleet;
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::theme;

/// What the view reports to the workspace.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BrowserViewEvent {
    /// The tab's title may have changed.
    Titled,
    /// The page asked for a new window; the workspace opens this URL in a new tab.
    OpenTab(String),
}

/// What the web view's handlers send to the view, from the main thread.
#[derive(Debug)]
enum WebEvent {
    Title(String),
    Load {
        finished: bool,
        url: String,
    },
    NewWindow(String),
    /// The user pressed inside the page, which took the keys.
    Pressed,
}

/// A live web view and where it was last placed.
///
/// The page area's paint callback and the workspace reach it through an `Rc`,
/// so its state sits in cells.
pub struct Web {
    webview: WebView,
    /// Kept with the web view; dropping it first can cut some web view features.
    _context: WebContext,
    placed: Cell<Option<Bounds<Pixels>>>,
    shown: Cell<bool>,
    cover: Cell<Cover>,
    viewport_width: Cell<f32>,
    visible: Cell<bool>,
    /// The last native call that failed, shown above the page.
    failure: RefCell<Option<String>>,
}

impl Web {
    /// Moves the web view to `bounds` when they changed and shows or hides it.
    fn place(&self, bounds: Bounds<Pixels>, viewport_width: f32) {
        self.viewport_width.set(viewport_width);
        if self.placed.get() != Some(bounds) {
            self.placed.set(Some(bounds));
            let rect = Rect {
                position: LogicalPosition::new(
                    f64::from(f32::from(bounds.origin.x)),
                    f64::from(f32::from(bounds.origin.y)),
                )
                .into(),
                size: LogicalSize::new(
                    f64::from(f32::from(bounds.size.width)),
                    f64::from(f32::from(bounds.size.height)),
                )
                .into(),
            };
            self.record(self.webview.set_bounds(rect));
        }
        self.apply();
    }

    /// Records whether the tab is on screen and what covers it, then shows or hides.
    fn set_state(&self, shown: bool, cover: Cover, viewport_width: f32) {
        self.shown.set(shown);
        self.cover.set(cover);
        self.viewport_width.set(viewport_width);
        self.apply();
    }

    /// Makes the native visibility match the recorded state; the web view stays hidden until placed.
    fn apply(&self) {
        let want = self.placed.get().is_some_and(|bounds| {
            browser::visible(
                self.shown.get(),
                self.cover.get(),
                f32::from(bounds.origin.x + bounds.size.width),
                self.viewport_width.get(),
            )
        });
        if want == self.visible.get() {
            return;
        }
        self.visible.set(want);
        self.record(self.webview.set_visible(want));
        if !want {
            // Keys must not keep going to a page the user cannot see.
            self.record(self.webview.focus_parent());
        }
    }

    fn record(&self, result: wry::Result<()>) {
        if let Err(error) = result {
            *self.failure.borrow_mut() = Some(text::browser::web_failed(error));
        }
    }
}

/// One browser tab: its address, title, and web view while alive.
pub struct BrowserView {
    url: String,
    title: Option<String>,
    web: Option<Rc<Web>>,
    field: Entity<TextField>,
    /// Focus of the page area, which takes the app's focus from the address
    /// field once the keys go to the page.
    page: FocusHandle,
    can_back: bool,
    can_forward: bool,
    loading: bool,
    /// A rejected address or a web view failure, shown under the address bar.
    error: Option<String>,
    _field_events: Subscription,
}

impl EventEmitter<BrowserViewEvent> for BrowserView {}

impl BrowserView {
    /// Makes a tab that loads `url` once its web view is attached.
    pub fn new(url: String, window: &mut Window, cx: &mut Context<'_, Self>) -> Self {
        let field = cx.new(|cx| {
            TextField::new(browser::shown_address(&url), cx)
                .with_placeholder(text::browser::ADDRESS_PLACEHOLDER.get().to_owned())
        });
        let field_events = cx.subscribe_in(
            &field,
            window,
            |this, _, event: &FieldEvent, window, cx| match event {
                FieldEvent::Submit(typed) => this.navigate(typed, window, cx),
                FieldEvent::Cancel => this.reset_field(cx),
            },
        );
        Self {
            url,
            title: None,
            web: None,
            field,
            page: cx.focus_handle(),
            can_back: false,
            can_forward: false,
            loading: false,
            error: None,
            _field_events: field_events,
        }
    }

    /// The title drawn on the tab.
    #[must_use]
    pub fn title(&self) -> String {
        browser::tab_title(self.title.as_deref(), &self.url)
    }

    /// The address the tab shows or will load.
    #[must_use]
    pub fn url(&self) -> &str {
        &self.url
    }

    /// Whether the web view is alive.
    #[must_use]
    pub const fn is_attached(&self) -> bool {
        self.web.is_some()
    }

    /// Makes the web view, hidden until the page area places it, unless it is alive.
    pub fn attach(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.web.is_some() {
            return;
        }
        let (sender, receiver) = mpsc::unbounded();
        let mut context = WebContext::new(data_dir());
        match build(&self.url, sender, &mut context, window) {
            Ok(webview) => {
                self.web = Some(Rc::new(Web {
                    webview,
                    _context: context,
                    placed: Cell::new(None),
                    shown: Cell::new(false),
                    cover: Cell::new(Cover::default()),
                    viewport_width: Cell::new(0.0),
                    visible: Cell::new(false),
                    failure: RefCell::new(None),
                }));
                listen(receiver, window, cx);
            }
            Err(error) => self.error = Some(text::browser::build_failed(error)),
        }
        cx.notify();
    }

    /// Drops the web view, which ends its web content process; the address is kept.
    pub fn release(&mut self) {
        self.web = None;
        self.loading = false;
        self.can_back = false;
        self.can_forward = false;
    }

    /// Tells the web view whether its tab is on screen and what is drawn over it.
    pub fn set_state(&self, shown: bool, cover: Cover, viewport_width: f32) {
        if let Some(web) = &self.web {
            web.set_state(shown, cover, viewport_width);
        }
    }

    /// Hands keyboard focus from the page back to the window, after a click outside it.
    pub fn release_focus(&self) {
        if let Some(web) = self.web.as_ref().filter(|web| web.visible.get()) {
            web.record(web.webview.focus_parent());
        }
    }

    /// Puts the caret in the address field with its text selected.
    pub fn focus_address(&self, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.field.update(cx, |field, cx| {
            field.select_all(cx);
            field.focus(window, cx);
        });
    }

    /// Loads what the user typed, or explains why it is not an address.
    fn navigate(&mut self, typed: &str, window: &mut Window, cx: &mut Context<'_, Self>) {
        match browser::normalize(typed) {
            Ok(url) => self.load(url, window, cx),
            Err(error) => self.error = Some(error.message().to_owned()),
        }
        cx.notify();
    }

    /// Loads `url` and hands the keys to the page.
    fn load(&mut self, url: String, window: &mut Window, cx: &mut Context<'_, Self>) {
        self.error = None;
        let loaded = self.web.as_ref().map(|web| {
            web.webview
                .load_url(&url)
                .and_then(|()| web.webview.focus())
        });
        if let Some(Err(error)) = loaded {
            self.error = Some(text::browser::web_failed(error));
        }
        self.field.update(cx, |field, cx| {
            field.set_text(browser::shown_address(&url), cx);
        });
        self.url = url;
        self.leave_field(window, cx);
        cx.emit(BrowserViewEvent::Titled);
    }

    /// Takes the app's focus off the address field once the keys went to the page,
    /// so its caret goes and the page's next address shows in it.
    fn leave_field(&self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.field.focus_handle(cx).is_focused(window) {
            window.focus(&self.page, cx);
        }
    }

    /// Puts the current address back in the field after Escape.
    fn reset_field(&mut self, cx: &mut Context<'_, Self>) {
        let shown = browser::shown_address(&self.url).to_owned();
        self.field
            .update(cx, |field, cx| field.set_text(&shown, cx));
        self.error = None;
        cx.notify();
    }

    fn step(&mut self, forward: bool, cx: &mut Context<'_, Self>) {
        let Some(web) = &self.web else {
            return;
        };
        let result = if forward {
            web.webview.go_forward()
        } else {
            web.webview.go_back()
        };
        if let Err(error) = result {
            self.error = Some(text::browser::web_failed(error));
            cx.notify();
        }
    }

    fn reload(&mut self, cx: &mut Context<'_, Self>) {
        let Some(web) = &self.web else {
            return;
        };
        if let Err(error) = web.webview.reload() {
            self.error = Some(text::browser::web_failed(error));
            cx.notify();
        }
    }

    fn web_event(&mut self, event: WebEvent, window: &mut Window, cx: &mut Context<'_, Self>) {
        let Some(web) = self.web.clone() else {
            return;
        };
        match event {
            WebEvent::Title(title) => self.title = Some(title),
            WebEvent::Load { finished, url } => {
                self.loading = !finished;
                // While the user edits the address, the page's address does not replace it.
                let focused = self.field.focus_handle(cx).is_focused(window);
                if !browser::keeps_typed(focused, self.field.read(cx).text(), &self.url) {
                    let shown = browser::shown_address(&url).to_owned();
                    self.field
                        .update(cx, |field, cx| field.set_text(&shown, cx));
                }
                self.url = url;
                self.can_back = web.webview.can_go_back().unwrap_or(false);
                self.can_forward = web.webview.can_go_forward().unwrap_or(false);
            }
            WebEvent::NewWindow(url) => {
                if browser::normalize(&url).is_ok() {
                    cx.emit(BrowserViewEvent::OpenTab(url));
                }
                return;
            }
            WebEvent::Pressed => {
                self.leave_field(window, cx);
                return;
            }
        }
        cx.emit(BrowserViewEvent::Titled);
        cx.notify();
    }

    fn render_bar(&self, cx: &mut Context<'_, Self>) -> impl IntoElement + use<> {
        div()
            .flex()
            .flex_none()
            .items_center()
            .gap_1()
            .px_2()
            .py_1()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .text_sm()
            .child(
                bar_button("browser-back", "←", self.can_back)
                    .on_click(cx.listener(|this, _, _, cx| this.step(false, cx))),
            )
            .child(
                bar_button("browser-forward", "→", self.can_forward)
                    .on_click(cx.listener(|this, _, _, cx| this.step(true, cx))),
            )
            .child(
                bar_button("browser-reload", "↻", self.web.is_some())
                    .on_click(cx.listener(|this, _, _, cx| this.reload(cx))),
            )
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .px_2()
                    .py_1()
                    .rounded_md()
                    .bg(rgb(theme::PANEL))
                    .border_1()
                    .border_color(rgb(theme::LINE2))
                    .child(self.field.clone()),
            )
            .children(self.loading.then(|| {
                div()
                    .flex_none()
                    .w(px(16.0))
                    .text_color(rgb(theme::MUTED))
                    .child("…")
            }))
    }

    /// The error line under the address bar, if any.
    fn render_error(&self) -> Option<AnyElement> {
        let failure = self
            .web
            .as_ref()
            .and_then(|web| web.failure.borrow().clone());
        let message = self.error.clone().or(failure)?;
        Some(
            div()
                .flex_none()
                .px_3()
                .py_1()
                .text_xs()
                .bg(rgb(theme::RED_BG))
                .text_color(rgb(theme::RED_TEXT))
                .child(SharedString::from(message))
                .into_any_element(),
        )
    }

    /// The area the web view covers; measuring it places the web view.
    fn render_page(&self) -> impl IntoElement + use<> {
        let web = self.web.clone();
        div()
            .track_focus(&self.page)
            .flex_1()
            .min_h_0()
            .w_full()
            .child(
                canvas(
                    move |bounds, window, _| {
                        if let Some(web) = &web {
                            web.place(bounds, f32::from(window.viewport_size().width));
                        }
                    },
                    |_, (), _, _| {},
                )
                .size_full(),
            )
    }
}

impl Render for BrowserView {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<'_, Self>) -> impl IntoElement {
        div()
            .flex()
            .flex_col()
            .size_full()
            .min_h_0()
            .bg(rgb(theme::BG))
            .child(self.render_bar(cx))
            .children(self.render_error())
            .child(self.render_page())
    }
}

/// A button of the address bar; a disabled one is dim and does nothing.
fn bar_button(id: &'static str, glyph: &'static str, enabled: bool) -> Stateful<Div> {
    div()
        .id(id)
        .flex_none()
        .px_2()
        .rounded_md()
        .text_color(rgb(if enabled { theme::TEXT } else { theme::MUTED2 }))
        .when(enabled, |button| {
            button
                .cursor_pointer()
                .hover(|style| style.bg(rgb(theme::HOVER)))
        })
        .child(glyph)
}

/// Where WebView2 keeps its profile; it cannot write next to an installed program.
///
/// macOS ignores it and keeps WKWebView data in the app's default store.
fn data_dir() -> Option<PathBuf> {
    fleet::env_app_dir().map(|dir| dir.join("webview"))
}

/// Makes the hidden child web view of `window` loading `url`.
fn build(
    url: &str,
    events: UnboundedSender<WebEvent>,
    context: &mut WebContext,
    window: &Window,
) -> wry::Result<WebView> {
    let (title, load, popup, press) = (events.clone(), events.clone(), events.clone(), events);
    WebViewBuilder::new_with_web_context(context)
        .with_url(url)
        .with_visible(false)
        .with_focused(false)
        .with_initialization_script_for_main_only(browser::PAGE_PRESS_SCRIPT, false)
        .with_ipc_handler(move |request| {
            // Any page can post messages; only the press report means anything.
            if request.body() == browser::PAGE_PRESSED {
                drop(press.unbounded_send(WebEvent::Pressed));
            }
        })
        .with_document_title_changed_handler(move |text| {
            // A closed receiver means the view is gone; the event has nowhere to go.
            drop(title.unbounded_send(WebEvent::Title(text)));
        })
        .with_on_page_load_handler(move |event, url| {
            let finished = matches!(event, PageLoadEvent::Finished);
            drop(load.unbounded_send(WebEvent::Load { finished, url }));
        })
        .with_new_window_req_handler(move |url, _| {
            drop(popup.unbounded_send(WebEvent::NewWindow(url)));
            NewWindowResponse::Deny
        })
        .build_as_child(window)
}

/// Hands web view events to the view until the web view and its handlers are dropped.
fn listen(
    mut receiver: UnboundedReceiver<WebEvent>,
    window: &Window,
    cx: &mut Context<'_, BrowserView>,
) {
    cx.spawn_in(window, async move |this, cx| {
        while let Some(event) = receiver.next().await {
            let delivered =
                this.update_in(cx, |view, window, cx| view.web_event(event, window, cx));
            if delivered.is_err() {
                break;
            }
        }
    })
    .detach();
}
