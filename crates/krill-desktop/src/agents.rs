//! Agent list of the sidebar: which terminals are agents, how they group, and how rows read.

use std::path::Path;

use krill_client::layout::edit::pane_path;
use krill_client::watch::TrackedTerm;
use krill_protocol::api::{AgentKind, AgentState, TermId};
use krill_protocol::layout::Space;

use crate::model;
use crate::text;
use crate::theme;

/// Name of the group for agents that belong to no space, as tests see it.
#[cfg(test)]
pub const UNPLACED: &str = text::chat::UNPLACED.ko;

/// One agent row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AgentRow {
    /// Terminal identifier.
    pub id: TermId,
    /// Name shown on the row.
    pub name: String,
    /// Reported state; `None` before the first hook report.
    pub state: Option<AgentState>,
    /// Engine letter, such as `C` for Claude.
    pub engine: Option<&'static str>,
    /// Second line: time since the state changed and the folder.
    pub detail: String,
}

/// Agents of one space, or of no space.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AgentGroup {
    /// Space identifier; `None` for [`text::chat::UNPLACED`].
    pub space: Option<String>,
    /// Group name.
    pub name: String,
    /// Rows in display order.
    pub rows: Vec<AgentRow>,
}

/// Returns whether `term` is a live agent: launched as one or reporting agent state.
#[must_use]
pub fn is_agent(term: &TrackedTerm) -> bool {
    model::is_running(term.info.state) && (term.info.agent.is_some() || term.info.status.is_some())
}

/// Returns the letter that marks the agent's engine.
#[must_use]
pub const fn engine_letter(kind: AgentKind) -> &'static str {
    match kind {
        AgentKind::Claude => "C",
        AgentKind::Codex => "X",
    }
}

/// Returns the label of a state badge.
#[must_use]
pub fn state_label(state: Option<AgentState>) -> &'static str {
    match state {
        Some(AgentState::Working) => text::chat::STATE_WORKING,
        Some(AgentState::Blocked) => text::chat::STATE_BLOCKED,
        Some(AgentState::Done) => text::chat::STATE_DONE,
        Some(AgentState::Idle) | None => text::chat::STATE_IDLE,
    }
    .get()
}

/// Orders states the way the list shows them: waiting for the user first.
#[must_use]
pub const fn state_rank(state: Option<AgentState>) -> u8 {
    match state {
        Some(AgentState::Blocked) => 0,
        Some(AgentState::Done) => 1,
        Some(AgentState::Working) => 2,
        Some(AgentState::Idle) | None => 3,
    }
}

/// Formats the time between `changed_ms` and `now_ms` as `<1m`, `Nm`, `Nh` or `Nd`.
#[must_use]
pub fn elapsed(now_ms: i64, changed_ms: i64) -> String {
    let minutes = now_ms.saturating_sub(changed_ms).max(0) / 60_000;
    match minutes {
        0 => "<1m".to_owned(),
        1..=59 => format!("{minutes}m"),
        60..=1439 => format!("{}h", minutes / 60),
        _ => format!("{}d", minutes / 1440),
    }
}

/// Returns the upper-cased first character of `name`, drawn in the avatar.
#[must_use]
pub fn initial(name: &str) -> String {
    name.chars()
        .next()
        .map_or_else(|| "?".to_owned(), |first| first.to_uppercase().collect())
}

/// Picks the avatar color of terminal `id`.
#[must_use]
pub fn avatar_color(id: TermId) -> u32 {
    let palette = theme::AVATARS;
    let index = usize::try_from(id).unwrap_or(0) % palette.len();
    palette.get(index).copied().unwrap_or(theme::MUTED)
}

/// Finds the space an agent belongs to: the one whose tab holds it, else the one whose
/// folder holds its working directory most closely.
fn space_of<'a>(spaces: &'a [Space], term: &TrackedTerm) -> Option<&'a Space> {
    let placed = spaces.iter().find(|space| {
        space
            .tabs
            .iter()
            .any(|tab| pane_path(&tab.root, term.info.id).is_some())
    });
    placed.or_else(|| {
        let cwd = term.info.cwd.as_deref()?;
        spaces
            .iter()
            .filter(|space| cwd.starts_with(Path::new(&space.path)))
            .max_by_key(|space| Path::new(&space.path).components().count())
    })
}

fn row(term: &TrackedTerm, now_ms: i64, home: Option<&Path>) -> AgentRow {
    let since = term
        .status_changed_at_ms
        .map(|changed| elapsed(now_ms, changed));
    let folder = term.info.cwd.as_deref().map(|cwd| match home {
        Some(home) => model::short_path(cwd, home),
        None => cwd.display().to_string(),
    });
    AgentRow {
        id: term.info.id,
        name: model::terminal_title(&term.info),
        state: term.info.status,
        engine: term.info.agent.map(engine_letter),
        detail: since
            .into_iter()
            .chain(folder)
            .collect::<Vec<_>>()
            .join(" · "),
    }
}

/// Groups the live agents by space, in layout order, with unplaced agents last.
#[must_use]
pub fn groups(
    spaces: &[Space],
    terms: &[TrackedTerm],
    now_ms: i64,
    home: Option<&Path>,
) -> Vec<AgentGroup> {
    let mut groups: Vec<AgentGroup> = spaces
        .iter()
        .map(|space| AgentGroup {
            space: Some(space.id.clone()),
            name: space.name.clone(),
            rows: Vec::new(),
        })
        .collect();
    let mut unplaced = Vec::new();
    for term in terms.iter().filter(|term| is_agent(term)) {
        let row = row(term, now_ms, home);
        let slot = space_of(spaces, term).and_then(|space| {
            groups
                .iter_mut()
                .find(|group| group.space.as_deref() == Some(&space.id))
        });
        match slot {
            Some(group) => group.rows.push(row),
            None => unplaced.push(row),
        }
    }
    groups.push(AgentGroup {
        space: None,
        name: text::chat::UNPLACED.get().to_owned(),
        rows: unplaced,
    });
    groups.retain(|group| !group.rows.is_empty());
    for group in &mut groups {
        group
            .rows
            .sort_by_key(|row| (state_rank(row.state), row.id));
    }
    groups
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use krill_protocol::layout::{Node, Tab};

    use super::*;
    use crate::test_support::tracked;

    fn space(id: &str, path: &str, terms: &[TermId]) -> Space {
        Space {
            id: id.to_owned(),
            name: id.to_uppercase(),
            path: path.to_owned(),
            worktree: None,
            tabs: terms
                .iter()
                .map(|term| Tab {
                    id: format!("t{term}"),
                    title: None,
                    root: Node::Pane { term: Some(*term) },
                })
                .collect(),
        }
    }

    fn agent(id: TermId, state: Option<AgentState>, cwd: &str) -> TrackedTerm {
        let mut term = tracked(id);
        term.info.agent = Some(AgentKind::Claude);
        term.info.status = state;
        term.info.cwd = Some(PathBuf::from(cwd));
        term
    }

    #[test]
    fn shells_are_not_agents() {
        let shell = tracked(1);
        let mut reporting = tracked(2);
        reporting.info.status = Some(AgentState::Working);
        assert!(!is_agent(&shell));
        assert!(is_agent(&reporting));
    }

    #[test]
    fn agents_group_by_tab_then_folder_then_unplaced() {
        let spaces = [
            space("a", "/w/a", &[1]),
            space("b", "/w/b", &[]),
            space("deep", "/w/b/sub", &[]),
        ];
        let terms = [
            agent(1, Some(AgentState::Working), "/elsewhere"),
            agent(2, None, "/w/b/x"),
            agent(3, None, "/w/b/sub/y"),
            agent(4, None, "/tmp"),
        ];
        let groups = groups(&spaces, &terms, 0, None);
        let ids: Vec<(String, Vec<TermId>)> = groups
            .iter()
            .map(|group| {
                (
                    group.name.clone(),
                    group.rows.iter().map(|row| row.id).collect(),
                )
            })
            .collect();
        assert_eq!(
            ids,
            [
                ("A".to_owned(), vec![1]),
                ("B".to_owned(), vec![2]),
                ("DEEP".to_owned(), vec![3]),
                (UNPLACED.to_owned(), vec![4]),
            ]
        );
    }

    #[test]
    fn rows_put_blocked_first() {
        let spaces = [space("a", "/w", &[])];
        let terms = [
            agent(1, Some(AgentState::Idle), "/w"),
            agent(2, Some(AgentState::Working), "/w"),
            agent(3, Some(AgentState::Blocked), "/w"),
            agent(4, Some(AgentState::Done), "/w"),
        ];
        let rows: Vec<TermId> = groups(&spaces, &terms, 0, None)
            .remove(0)
            .rows
            .iter()
            .map(|row| row.id)
            .collect();
        assert_eq!(rows, [3, 4, 2, 1]);
    }

    #[test]
    fn elapsed_uses_the_largest_unit() {
        assert_eq!(elapsed(59_000, 0), "<1m");
        assert_eq!(elapsed(5 * 60_000, 0), "5m");
        assert_eq!(elapsed(3 * 3_600_000, 0), "3h");
        assert_eq!(elapsed(2 * 86_400_000, 0), "2d");
        assert_eq!(elapsed(0, 10_000), "<1m");
    }

    #[test]
    fn row_detail_joins_time_and_folder() {
        let mut term = agent(7, Some(AgentState::Working), "/home/me/work");
        term.status_changed_at_ms = Some(0);
        let groups = groups(&[], &[term], 120_000, Some(Path::new("/home/me")));
        let row = groups.first().and_then(|group| group.rows.first()).cloned();
        let row = row.expect("one row");
        assert_eq!(row.detail, "2m · ~/work");
        assert_eq!(row.engine, Some("C"));
        assert_eq!(state_label(row.state), "작업 중");
    }

    #[test]
    fn avatars_cycle_through_the_palette() {
        assert_eq!(initial("서하"), "서");
        assert_eq!(initial(""), "?");
        assert_eq!(
            avatar_color(0),
            avatar_color(TermId::try_from(theme::AVATARS.len()).unwrap())
        );
    }
}
