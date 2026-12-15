//! Bar across the bottom of the window: version, meters, terminal count, and connection state.

use gpui::{Entity, IntoElement, SharedString, div, prelude::*, px, rgb};
use krill_client::watch::{Phase, TrackedTerm};

use crate::meter::Meter;
use crate::model;
use crate::text;
use crate::theme;

/// Height of the bar.
pub const HEIGHT: f32 = 28.0;

/// Returns the version label on the left of the bar.
#[must_use]
pub fn version_label() -> String {
    format!("krill v{}", env!("CARGO_PKG_VERSION"))
}

/// Returns the connection label and its color for `phase`.
#[must_use]
pub fn connection(phase: Phase) -> (&'static str, u32) {
    match phase {
        Phase::Live => (text::shell::CONNECTED.get(), theme::GREEN),
        Phase::Connecting => (text::shell::CONNECTING.get(), theme::MUTED),
        Phase::Reconnecting => (text::shell::RECONNECTING.get(), theme::AMBER),
    }
}

/// Returns the label counting the running terminals.
#[must_use]
pub fn terminal_label(terms: &[TrackedTerm]) -> String {
    let running = terms
        .iter()
        .filter(|term| model::is_running(term.info.state))
        .count();
    text::shell::running_terminals(running)
}

/// Draws the bar; `meter` adds AI usage, sleep prevention, and remote connections.
pub fn render(
    terms: &[TrackedTerm],
    phase: Phase,
    meter: Option<Entity<Meter>>,
) -> impl IntoElement + use<> {
    let (state, color) = connection(phase);
    div()
        .flex()
        .flex_none()
        .items_center()
        .gap_4()
        .h(px(HEIGHT))
        .w_full()
        .px_3()
        .bg(rgb(theme::BG))
        .border_t_1()
        .border_color(rgb(theme::LINE))
        .text_xs()
        .text_color(rgb(theme::MUTED))
        .child(div().flex_1().child(SharedString::from(version_label())))
        .children(meter)
        .child(SharedString::from(terminal_label(terms)))
        .child(
            div()
                .flex()
                .items_center()
                .gap(px(6.0))
                .child(div().size(px(6.0)).rounded_full().bg(rgb(color)))
                .child(state),
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_label_names_the_crate_version() {
        assert_eq!(
            version_label(),
            format!("krill v{}", env!("CARGO_PKG_VERSION"))
        );
    }

    #[test]
    fn connection_labels_follow_the_phase() {
        assert_eq!(connection(Phase::Live).0, "연결됨");
        assert_eq!(connection(Phase::Reconnecting).1, theme::AMBER);
    }

    #[test]
    fn terminal_label_counts_empty_registry() {
        assert_eq!(terminal_label(&[]), "터미널 0");
    }
}
