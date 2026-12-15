//! The form that adds a space for a folder.

use gpui::{
    AnyElement, Context, Div, Entity, IntoElement, PathPromptOptions, Stateful, Subscription,
    Window, div, prelude::*, rgb,
};
use krill_client::layout::new_layout_id;

use super::Workspace;
use crate::actions;
use crate::text;
use crate::text_field::{FieldEvent, TextField};
use crate::theme;

/// The open new-space form.
pub(super) struct NewSpace {
    field: Entity<TextField>,
    /// Why the typed path was refused.
    invalid: Option<&'static str>,
    /// Field events; dropping them with the form ends it quietly.
    _events: Subscription,
}

impl Workspace {
    /// Opens the new-space form, or focuses it if it is already open.
    pub(super) fn open_new_space(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if let Some(form) = &self.new_space {
            form.field.update(cx, |field, cx| field.focus(window, cx));
            return;
        }
        let field = cx.new(|cx| TextField::new("", cx));
        let events =
            cx.subscribe_in(
                &field,
                window,
                |this, _, event: &FieldEvent, window, cx| match event {
                    FieldEvent::Submit(text) => this.submit_new_space(&text.clone(), window, cx),
                    FieldEvent::Cancel => this.close_new_space(window, cx),
                },
            );
        field.update(cx, |field, cx| field.focus(window, cx));
        self.new_space = Some(NewSpace {
            field,
            invalid: None,
            _events: events,
        });
        cx.notify();
    }

    fn close_new_space(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        if self.new_space.take().is_some() {
            self.focus_terminal(window, cx);
            cx.notify();
        }
    }

    /// Adds a space for `typed` if it is an absolute path; otherwise says why not.
    fn submit_new_space(&mut self, typed: &str, window: &mut Window, cx: &mut Context<'_, Self>) {
        let path = match actions::space_path(typed) {
            Ok(path) => path.to_owned(),
            Err(reason) => {
                if let Some(form) = &mut self.new_space {
                    form.invalid = Some(reason);
                }
                cx.notify();
                return;
            }
        };
        let id = match new_layout_id() {
            Ok(id) => id,
            Err(error) => {
                self.report_now(Some(actions::error_message(&error.into())), cx);
                return;
            }
        };
        self.new_space = None;
        let edit = actions::new_space(&path, id.clone());
        self.save_edit(edit, Some(id), window, cx);
        cx.notify();
    }

    /// Lets the user pick the folder in the system dialog and adds it.
    fn pick_folder(window: &mut Window, cx: &mut Context<'_, Self>) {
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some(text::workspace::PICK.get().into()),
        });
        cx.spawn_in(window, async move |this, cx| {
            let Ok(Ok(Some(paths))) = picked.await else {
                return;
            };
            let Some(path) = paths.into_iter().next() else {
                return;
            };
            let Some(path) = path.to_str().map(str::to_owned) else {
                return;
            };
            drop(this.update_in(cx, |this, window, cx| {
                this.submit_new_space(&path, window, cx);
            }));
        })
        .detach();
    }

    /// Draws the open new-space form.
    pub(super) fn render_new_space(&self, cx: &mut Context<'_, Self>) -> Option<AnyElement> {
        let form = self.new_space.as_ref()?;
        let create = button("new-space-create", text::workspace::CREATE.get()).on_click(
            cx.listener(|this, _, window, cx| {
                let typed = this
                    .new_space
                    .as_ref()
                    .map(|form| form.field.read(cx).text().to_owned());
                if let Some(typed) = typed {
                    this.submit_new_space(&typed, window, cx);
                }
            }),
        );
        let pick = cfg!(target_os = "macos").then(|| {
            button("new-space-pick", text::workspace::PICK_FOLDER.get())
                .on_click(cx.listener(|_, _, window, cx| Self::pick_folder(window, cx)))
        });
        let cancel = button("new-space-cancel", text::workspace::CANCEL.get())
            .on_click(cx.listener(|this, _, window, cx| this.close_new_space(window, cx)));
        let row = div()
            .flex()
            .items_center()
            .gap_2()
            .child(div().flex_1().min_w_0().child(form.field.clone()))
            .children(pick)
            .child(create)
            .child(cancel);
        Some(
            div()
                .flex()
                .flex_col()
                .gap_1()
                .px_3()
                .py_2()
                .bg(rgb(theme::PANEL))
                .text_sm()
                .child(
                    div()
                        .text_color(rgb(theme::MUTED))
                        .child(text::workspace::NEW_SPACE_FOLDER.get()),
                )
                .child(row)
                .children(
                    form.invalid
                        .map(|reason| div().text_color(rgb(theme::RED_TEXT)).child(reason)),
                )
                .into_any_element(),
        )
    }
}

/// Draws a small text button.
pub(super) fn button(id: &'static str, label: &'static str) -> Stateful<Div> {
    div()
        .id(id)
        .px_2()
        .py_1()
        .rounded_md()
        .bg(rgb(theme::LINE2))
        .hover(|style| style.bg(rgb(theme::LINE3)))
        .cursor_pointer()
        .child(label)
}
