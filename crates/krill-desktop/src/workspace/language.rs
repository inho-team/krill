//! The language choice on the General settings page.

use gpui::{AnyElement, Context, FontWeight, SharedString, div, prelude::*, px, rgb};

use super::Workspace;
use crate::fleet;
use crate::text::{self, Choice};
use crate::theme;

/// Reads the saved choice and switches to the language it names.
pub(super) fn apply_saved() -> Choice {
    let choice = fleet::env_app_dir().map_or(Choice::System, |dir| {
        text::load_choice(&text::settings_path(&dir))
    });
    text::set_lang(choice.resolve(text::system_tag().as_deref()));
    choice
}

/// The language section of the General page.
#[derive(Default)]
pub(super) struct LanguageState {
    /// Why the last choice could not be saved.
    pub(super) error: Option<String>,
}

impl Workspace {
    /// Shows `choice` right away and saves it; a failed save keeps it for this run.
    fn set_language(&mut self, choice: Choice, cx: &mut Context<'_, Self>) {
        self.language = choice;
        text::set_lang(choice.resolve(text::system_tag().as_deref()));
        let saved = fleet::env_app_dir()
            .ok_or_else(|| std::io::Error::other(text::NO_APP_DIR.get()))
            .and_then(|dir| text::save_choice(&text::settings_path(&dir), choice));
        if let Some(settings) = self.settings.as_mut() {
            settings.language.error = saved.err().map(|error| text::language_not_saved(&error));
        }
        cx.refresh_windows();
    }

    /// Draws the language choices and any save error.
    pub(super) fn render_language(
        &self,
        state: &LanguageState,
        cx: &mut Context<'_, Self>,
    ) -> AnyElement {
        let mut row = div().flex().gap_1();
        for choice in Choice::ALL {
            let chosen = self.language == choice;
            row = row.child(
                div()
                    .id(("language", choice as usize))
                    .px_3()
                    .py_1()
                    .rounded_md()
                    .cursor_pointer()
                    .when(chosen, |chip| chip.bg(rgb(theme::LINE2)))
                    .hover(|chip| chip.bg(rgb(theme::HOVER)))
                    .child(text::choice_label(choice))
                    .on_click(cx.listener(move |this, _, _, cx| this.set_language(choice, cx))),
            );
        }
        div()
            .flex()
            .flex_col()
            .gap_2()
            .pb_3()
            .mb_1()
            .border_b_1()
            .border_color(rgb(theme::LINE))
            .child(
                div()
                    .font_weight(FontWeight::SEMIBOLD)
                    .child(text::LANGUAGE.get()),
            )
            .child(row)
            .child(
                div()
                    .text_xs()
                    .text_color(rgb(theme::MUTED))
                    .child(text::LANGUAGE_NOTE.get()),
            )
            .children(state.error.clone().map(|error| {
                div()
                    .text_xs()
                    .max_w(px(480.0))
                    .text_color(rgb(theme::RED_TEXT))
                    .child(SharedString::from(error))
            }))
            .into_any_element()
    }
}
