//! Asking about unsaved files before a file tab or the window closes.
//!
//! The question is a line above the editor with Save, Don't save, and Cancel, not a
//! native dialog. Saving or discarding runs in each file view; the tab or window
//! closes once every view reports it is done, and stays when a save fails.

use gpui::{AnyElement, App, Context, ElementId, IntoElement, Window, div, prelude::*, rgb};

use super::super::Workspace;
use crate::file_tabs::{self, CloseConfirm, CloseTarget};
use crate::file_view::Closing;
use crate::text;
use crate::theme;

impl Workspace {
    /// Decides whether the window may close; asks first when files have unsaved changes.
    pub(in crate::workspace) fn window_should_close(&mut self, cx: &mut Context<'_, Self>) -> bool {
        if self
            .files
            .confirm
            .as_ref()
            .is_some_and(CloseConfirm::started)
        {
            return false;
        }
        let unsaved = self.unsaved_files(cx);
        match CloseConfirm::new(CloseTarget::Window, unsaved) {
            Some(confirm) => {
                self.files.confirm = Some(confirm);
                cx.notify();
                false
            }
            None => true,
        }
    }

    /// Paths of the open views with unsaved changes made here, in a stable order.
    fn unsaved_files(&self, cx: &App) -> Vec<String> {
        let mut paths: Vec<String> = self
            .files
            .views
            .iter()
            .filter(|(_, (_, view, _))| view.read(cx).needs_close_confirm())
            .map(|(path, _)| path.clone())
            .collect();
        paths.sort();
        paths
    }

    /// Starts saving or discarding every file the close waits for.
    fn resolve_close(&mut self, closing: Closing, cx: &mut Context<'_, Self>) {
        let Some(confirm) = self.files.confirm.as_mut() else {
            return;
        };
        let paths = confirm.start();
        for path in paths {
            if let Some((_, view, _)) = self.files.views.get(&path) {
                view.update(cx, |view, cx| view.close_with(closing, cx));
            } else if let Some(confirm) = self.files.confirm.as_mut() {
                // A file whose view is gone has nothing left to save here.
                let _done = confirm.done(&path);
            }
        }
        cx.notify();
    }

    /// Drops the question and any saving or discarding it started.
    pub(super) fn stop_closing(&mut self, cx: &mut Context<'_, Self>) {
        if self.files.confirm.take().is_none() {
            return;
        }
        for (_, view, _) in self.files.views.values() {
            view.update(cx, |view, _| view.cancel_close());
        }
        cx.notify();
    }

    /// Notes that `path` was saved or discarded; closes the tab or window after the last one.
    pub(super) fn file_closed(
        &mut self,
        path: &str,
        window: &mut Window,
        cx: &mut Context<'_, Self>,
    ) {
        let Some(confirm) = self.files.confirm.as_mut() else {
            return;
        };
        if !confirm.concerns(path) {
            return;
        }
        if !confirm.done(path) {
            cx.notify();
            return;
        }
        let target = confirm.target().clone();
        self.files.confirm = None;
        match target {
            CloseTarget::Tab { space, path } => self.close_file_now(&space, &path, window, cx),
            CloseTarget::Window => window.remove_window(),
        }
    }

    /// The question line, while a close waits on the user.
    pub(in crate::workspace) fn render_close_confirm(
        &self,
        cx: &mut Context<'_, Self>,
    ) -> Option<AnyElement> {
        let confirm = self.files.confirm.as_ref()?;
        let names: Vec<&str> = confirm
            .waiting()
            .iter()
            .map(|path| file_tabs::title(path))
            .collect();
        let buttons = if confirm.started() {
            Vec::new()
        } else {
            vec![
                button("close-save", text::editor::SAVE.get(), cx, |this, cx| {
                    this.resolve_close(Closing::Save, cx);
                }),
                button(
                    "close-discard",
                    text::editor::DONT_SAVE.get(),
                    cx,
                    |this, cx| {
                        this.resolve_close(Closing::Discard, cx);
                    },
                ),
                button(
                    "close-cancel",
                    text::editor::CANCEL.get(),
                    cx,
                    Self::stop_closing,
                ),
            ]
        };
        let words = if confirm.started() {
            text::editor::CLOSING.get().to_owned()
        } else {
            text::editor::unsaved_close(&names)
        };
        Some(
            div()
                .flex()
                .flex_none()
                .items_center()
                .gap_2()
                .px_3()
                .py_1()
                .text_xs()
                .bg(rgb(theme::TAG_AMBER))
                .text_color(rgb(theme::AMBER))
                .child(div().flex_1().min_w_0().truncate().child(words))
                .children(buttons)
                .into_any_element(),
        )
    }
}

fn button(
    id: &'static str,
    label: &'static str,
    cx: &mut Context<'_, Workspace>,
    on_click: fn(&mut Workspace, &mut Context<'_, Workspace>),
) -> AnyElement {
    div()
        .id(ElementId::Name(id.into()))
        .flex_none()
        .px_2()
        .rounded_sm()
        .bg(rgb(theme::LINE2))
        .text_color(rgb(theme::TEXT))
        .cursor_pointer()
        .child(label)
        .on_click(cx.listener(move |this, _, _, cx| on_click(this, cx)))
        .into_any_element()
}
