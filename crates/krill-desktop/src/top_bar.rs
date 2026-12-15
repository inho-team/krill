//! Bar across the top of the window: the krill mark and the "needs you" badge.

use gpui::{
    Context, IntoElement, MouseButton, MouseDownEvent, SharedString, div, prelude::*, px, rgb,
};
use krill_client::watch::TrackedTerm;
use krill_protocol::api::{AgentState, TermId};

use crate::model;
use crate::text;
use crate::theme;
use crate::workspace::Workspace;

/// Height of the bar.
pub const HEIGHT: f32 = 40.0;
/// Room left for the macOS window buttons drawn over the bar.
const TRAFFIC_LIGHTS: f32 = 84.0;

/// Returns whether `term` is a live agent waiting for the user.
fn needs_user(term: &TrackedTerm) -> bool {
    model::is_running(term.info.state) && term.info.status == Some(AgentState::Blocked)
}

/// Counts the agents waiting for the user.
#[must_use]
pub fn blocked_count(terms: &[TrackedTerm]) -> usize {
    terms.iter().filter(|term| needs_user(term)).count()
}

/// Returns the agent that most recently started waiting for the user.
///
/// The client clock of the status change decides; the daemon's report sequence breaks
/// ties and orders terminals whose change was not observed.
#[must_use]
pub fn latest_blocked(terms: &[TrackedTerm]) -> Option<TermId> {
    terms
        .iter()
        .filter(|term| needs_user(term))
        .max_by_key(|term| (term.status_changed_at_ms, term.info.status_seq))
        .map(|term| term.info.id)
}

/// Returns the badge text for `count` waiting agents, or `None` when none wait.
#[must_use]
pub fn badge_label(count: usize) -> Option<String> {
    (count > 0).then(|| text::shell::needs_you(count))
}

/// Draws the bar; pressing the badge shows the agent that most recently needed the user.
pub fn render(terms: &[TrackedTerm], cx: &mut Context<'_, Workspace>) -> impl IntoElement + use<> {
    let target = latest_blocked(terms);
    let badge = badge_label(blocked_count(terms))
        .zip(target)
        .map(|(label, id)| {
            div()
            .id("needs-you")
            .flex()
            .items_center()
            .gap(px(6.0))
            .h(px(24.0))
            .px(px(10.0))
            .rounded_full()
            .bg(rgb(theme::RED_BG))
            .text_color(rgb(theme::RED_TEXT))
            .text_xs()
            .cursor_pointer()
            .child(div().size(px(6.0)).rounded_full().bg(rgb(theme::RED_TEXT)))
            .child(SharedString::from(label))
            // The bar moves the window on press, so the badge keeps the press to itself.
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .on_click(cx.listener(move |this, _, window, cx| this.show_terminal(id, window, cx)))
        });
    let lead = if cfg!(target_os = "macos") {
        TRAFFIC_LIGHTS
    } else {
        16.0
    };
    div()
        .id("top-bar")
        .flex()
        .flex_none()
        .items_center()
        .h(px(HEIGHT))
        .w_full()
        .pl(px(lead))
        .pr(px(12.0))
        .bg(rgb(theme::BG))
        .border_b_1()
        .border_color(rgb(theme::LINE))
        .child(
            div()
                .flex_1()
                .text_sm()
                .font_weight(gpui::FontWeight::SEMIBOLD)
                .text_color(rgb(theme::TEXT))
                .child("krill"),
        )
        .children(badge)
        .on_mouse_down(MouseButton::Left, |event: &MouseDownEvent, window, _| {
            // Only macOS hides the system titlebar under this bar.
            if !cfg!(target_os = "macos") {
                return;
            }
            if event.click_count == 2 {
                window.titlebar_double_click();
            } else {
                window.start_window_move();
            }
        })
}

#[cfg(test)]
mod tests {
    use krill_protocol::api::{TermInfo, TermSize, TermState};

    use super::*;

    fn term(id: TermId, status: Option<AgentState>, changed: Option<i64>, seq: u64) -> TrackedTerm {
        TrackedTerm {
            info: TermInfo {
                id,
                pid: 1,
                label: None,
                agent: None,
                session: None,
                prompt: None,
                cwd: None,
                worktree: None,
                cols: 80,
                rows: 24,
                size: TermSize::default(),
                state: TermState::Running,
                exit_code: None,
                exit_signal: None,
                status,
                status_seq: seq,
                holder_pid: 0,
                holder_build: String::new(),
            },
            status_changed_at_ms: changed,
        }
    }

    #[test]
    fn counts_only_live_blocked_agents() {
        let mut exited = term(4, Some(AgentState::Blocked), Some(9), 9);
        exited.info.state = TermState::Exited;
        let terms = [
            term(1, Some(AgentState::Blocked), Some(5), 1),
            term(2, Some(AgentState::Working), Some(6), 2),
            term(3, None, None, 0),
            exited,
        ];
        assert_eq!(blocked_count(&terms), 1);
        assert_eq!(latest_blocked(&terms), Some(1));
    }

    #[test]
    fn latest_blocked_prefers_the_newest_change() {
        let terms = [
            term(1, Some(AgentState::Blocked), Some(200), 1),
            term(2, Some(AgentState::Blocked), Some(100), 7),
            term(3, Some(AgentState::Blocked), None, 9),
        ];
        assert_eq!(latest_blocked(&terms), Some(1));
    }

    #[test]
    fn report_sequence_breaks_ties() {
        let terms = [
            term(1, Some(AgentState::Blocked), None, 3),
            term(2, Some(AgentState::Blocked), None, 8),
        ];
        assert_eq!(latest_blocked(&terms), Some(2));
    }

    #[test]
    fn badge_hides_at_zero() {
        assert_eq!(badge_label(0), None);
        assert_eq!(badge_label(2).as_deref(), Some("확인 필요 2"));
    }
}
