//! Entries and rows of the command palette and the Go to picker.

use krill_client::layout::edit::{pane_path, panes};
use krill_client::watch::TrackedTerm;
use krill_protocol::api::{AgentState, TermId};
use krill_protocol::layout::{Space, Tab};

use crate::agents;
use crate::file_view::Jump;
use crate::fuzzy::{self, Match};
use crate::model;
use crate::text;

/// Most recently run palette commands kept.
pub const RECENT_LIMIT: usize = 10;

/// What picking a row does.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Command {
    /// Shows a tab of a space.
    ShowTab {
        /// Space identifier.
        space: String,
        /// Tab identifier.
        tab: String,
    },
    /// Shows a terminal, opening it in a new tab if no tab holds it.
    ShowTerminal(TermId),
    /// Selects a space.
    SelectSpace(String),
    /// Opens the Go to picker.
    GoTo,
    /// Opens a new tab in the selected space.
    NewTab,
    /// Opens the new-space form.
    NewSpace,
    /// Folds the sidebar to a rail or unfolds it.
    ToggleSidebar,
    /// Opens the settings panel.
    OpenSettings,
    /// Shows the quiet spaces Go to folded away.
    ShowQuiet,
    /// Opens the quick open picker.
    OpenFilePicker,
    /// Opens the project search of the right panel.
    FindInProject,
    /// Opens the Inbox tab.
    OpenInbox,
    /// Opens a browser tab in the selected space.
    OpenBrowser,
    /// Opens a file tab, at a place in the file when one is given.
    OpenFile {
        /// Absolute path on the daemon's machine.
        path: String,
        /// Where to scroll and what to select.
        jump: Option<Jump>,
    },
}

/// Palette section, in display order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Group {
    /// Recently run commands.
    Recent,
    /// Tabs.
    Tab,
    /// Panes of tabs.
    Pane,
    /// Spaces.
    Space,
    /// Live agents.
    Agent,
    /// App commands.
    App,
}

impl Group {
    const ALL: [Self; 6] = [
        Self::Recent,
        Self::Tab,
        Self::Pane,
        Self::Space,
        Self::Agent,
        Self::App,
    ];

    /// Returns the section heading.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::Recent => text::shell::GROUP_RECENT.get(),
            Self::Tab => text::shell::GROUP_TAB.get(),
            Self::Pane => text::shell::GROUP_PANE.get(),
            Self::Space => text::shell::GROUP_SPACE.get(),
            Self::Agent => text::shell::GROUP_AGENT.get(),
            Self::App => text::shell::GROUP_APP.get(),
        }
    }
}

/// One palette command.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    /// Stable key, remembered in the recent list.
    pub id: String,
    /// Section.
    pub group: Group,
    /// Text matched and shown.
    pub title: String,
    /// What it does.
    pub command: Command,
}

/// A pickable row.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Item {
    /// Text shown.
    pub title: String,
    /// Character indices of `title` to highlight.
    pub positions: Vec<usize>,
    /// Agent state shown as a badge, for Go to rows of agents.
    pub state: Option<AgentState>,
    /// Engine letter, for agent rows.
    pub engine: Option<&'static str>,
    /// What picking it does.
    pub command: Command,
    /// Remembered as a recent palette command under this key.
    pub recent_id: Option<String>,
}

/// A line of a picker list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Row {
    /// Section heading.
    Header(String),
    /// Pickable row.
    Item(Item),
}

impl Row {
    /// Returns the row's item, if it is one.
    #[must_use]
    pub const fn item(&self) -> Option<&Item> {
        match self {
            Self::Item(item) => Some(item),
            Self::Header(_) => None,
        }
    }
}

fn entry(id: String, group: Group, title: String, command: Command) -> Entry {
    Entry {
        id,
        group,
        title,
        command,
    }
}

fn tab_entries(space: &Space, tab: &Tab, terms: &[TrackedTerm], out: &mut Vec<Entry>) {
    out.push(entry(
        format!("tab:{}", tab.id),
        Group::Tab,
        model::tab_title(tab, terms),
        Command::ShowTab {
            space: space.id.clone(),
            tab: tab.id.clone(),
        },
    ));
    for id in panes(&tab.root).into_iter().filter_map(|(_, term)| term) {
        let title = terms
            .iter()
            .find(|tracked| tracked.info.id == id)
            .map_or_else(
                || text::shell::terminal_name(id),
                |t| model::terminal_title(&t.info),
            );
        out.push(entry(
            format!("pane:{}:{id}", tab.id),
            Group::Pane,
            title,
            Command::ShowTerminal(id),
        ));
    }
}

fn app_entries(has_space: bool) -> Vec<Entry> {
    let mut app = vec![entry(
        "goto".to_owned(),
        Group::App,
        text::shell::GO_TO.get().to_owned(),
        Command::GoTo,
    )];
    if has_space {
        app.push(entry(
            "open-file".to_owned(),
            Group::App,
            text::search::OPEN_FILE.get().to_owned(),
            Command::OpenFilePicker,
        ));
    }
    app.push(entry(
        "find-in-project".to_owned(),
        Group::App,
        text::search::FIND_IN_PROJECT.get().to_owned(),
        Command::FindInProject,
    ));
    app.push(entry(
        "inbox".to_owned(),
        Group::App,
        text::inbox::OPEN.get().to_owned(),
        Command::OpenInbox,
    ));
    if has_space {
        app.push(entry(
            "browser".to_owned(),
            Group::App,
            text::browser::OPEN.get().to_owned(),
            Command::OpenBrowser,
        ));
        app.push(entry(
            "new-tab".to_owned(),
            Group::App,
            text::shell::NEW_TAB.get().to_owned(),
            Command::NewTab,
        ));
    }
    app.push(entry(
        "new-space".to_owned(),
        Group::App,
        text::shell::NEW_SPACE.get().to_owned(),
        Command::NewSpace,
    ));
    app.push(entry(
        "sidebar".to_owned(),
        Group::App,
        text::shell::TOGGLE_SIDEBAR.get().to_owned(),
        Command::ToggleSidebar,
    ));
    app.push(entry(
        "settings".to_owned(),
        Group::App,
        text::shell::SETTINGS.get().to_owned(),
        Command::OpenSettings,
    ));
    app
}

/// Lists the palette commands: recent ones first, then tabs, panes, spaces, agents and app.
#[must_use]
pub fn palette_entries(
    spaces: &[Space],
    terms: &[TrackedTerm],
    recent: &[String],
    has_space: bool,
) -> Vec<Entry> {
    let mut rows = Vec::new();
    for space in spaces {
        for tab in &space.tabs {
            tab_entries(space, tab, terms, &mut rows);
        }
        rows.push(entry(
            format!("space:{}", space.id),
            Group::Space,
            space.name.clone(),
            Command::SelectSpace(space.id.clone()),
        ));
    }
    rows.extend(
        terms
            .iter()
            .filter(|term| agents::is_agent(term))
            .map(|term| {
                entry(
                    format!("agent:{}", term.info.id),
                    Group::Agent,
                    model::terminal_title(&term.info),
                    Command::ShowTerminal(term.info.id),
                )
            }),
    );
    rows.extend(app_entries(has_space));
    let recent_rows: Vec<Entry> = recent
        .iter()
        .filter_map(|id| rows.iter().find(|row| &row.id == id))
        .map(|row| Entry {
            group: Group::Recent,
            ..row.clone()
        })
        .collect();
    recent_rows.into_iter().chain(rows).collect()
}

/// Filters `entries` by `query` into sections; with a query, each section is best first.
#[must_use]
pub fn palette_rows(entries: &[Entry], query: &str) -> Vec<Row> {
    let mut rows = Vec::new();
    for group in Group::ALL {
        let mut matched: Vec<(&Entry, Match)> = entries
            .iter()
            .filter(|entry| entry.group == group)
            .filter_map(|entry| fuzzy::fuzzy_match(query, &entry.title).map(|found| (entry, found)))
            .collect();
        if matched.is_empty() {
            continue;
        }
        matched.sort_by_key(|(_, found)| std::cmp::Reverse(found.score));
        rows.push(Row::Header(group.label().to_owned()));
        rows.extend(matched.into_iter().map(|(entry, found)| {
            Row::Item(Item {
                title: entry.title.clone(),
                positions: found.positions,
                state: None,
                engine: None,
                command: entry.command.clone(),
                recent_id: Some(entry.id.clone()),
            })
        }));
    }
    rows
}

/// Adds `id` to the front of the recent list, keeping at most [`RECENT_LIMIT`].
pub fn remember(recent: &mut Vec<String>, id: &str) {
    recent.retain(|known| known != id);
    recent.insert(0, id.to_owned());
    recent.truncate(RECENT_LIMIT);
}

/// A Go to target.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Destination {
    /// Identifier of the space it is listed under.
    pub space_id: String,
    /// Name of that space.
    pub space: String,
    /// Text matched and shown.
    pub title: String,
    /// Agent state; tabs take their most urgent agent's.
    pub state: Option<AgentState>,
    /// Engine letter of the agent, if any.
    pub engine: Option<&'static str>,
    /// What picking it does.
    pub command: Command,
}

fn find(terms: &[TrackedTerm], id: TermId) -> Option<&TrackedTerm> {
    terms.iter().find(|tracked| tracked.info.id == id)
}

fn tab_destinations(space: &Space, tab: &Tab, terms: &[TrackedTerm], out: &mut Vec<Destination>) {
    let owners: Vec<&TrackedTerm> = panes(&tab.root)
        .into_iter()
        .filter_map(|(_, term)| term.and_then(|id| find(terms, id)))
        .collect();
    let target = owners
        .iter()
        .filter(|term| agents::is_agent(term))
        .min_by_key(|term| agents::state_rank(term.info.status))
        .or_else(|| owners.first());
    let title = model::tab_title(tab, terms);
    let destination = |title: String, term: Option<&&TrackedTerm>| Destination {
        space_id: space.id.clone(),
        space: space.name.clone(),
        title,
        state: term.and_then(|term| term.info.status),
        engine: term
            .and_then(|term| term.info.agent)
            .map(agents::engine_letter),
        command: term.map_or_else(
            || Command::ShowTab {
                space: space.id.clone(),
                tab: tab.id.clone(),
            },
            |term| Command::ShowTerminal(term.info.id),
        ),
    };
    out.push(destination(title.clone(), target));
    for term in owners.iter().filter(|term| agents::is_agent(term)) {
        let name = model::terminal_title(&term.info);
        if name != title {
            out.push(destination(name, Some(term)));
        }
    }
}

/// Lists the Go to targets: every tab and its agents by space, and unplaced agents under
/// the selected space, where picking them opens them.
#[must_use]
pub fn destinations(
    spaces: &[Space],
    terms: &[TrackedTerm],
    selected: Option<&Space>,
) -> Vec<Destination> {
    let mut out = Vec::new();
    for space in spaces {
        if space.tabs.is_empty() {
            out.push(Destination {
                space_id: space.id.clone(),
                space: space.name.clone(),
                title: space.name.clone(),
                state: None,
                engine: None,
                command: Command::SelectSpace(space.id.clone()),
            });
        }
        for tab in &space.tabs {
            tab_destinations(space, tab, terms, &mut out);
        }
    }
    let Some(selected) = selected else {
        return out;
    };
    let placed = |id: TermId| {
        spaces
            .iter()
            .flat_map(|space| &space.tabs)
            .any(|tab| pane_path(&tab.root, id).is_some())
    };
    for term in terms
        .iter()
        .filter(|term| agents::is_agent(term) && !placed(term.info.id))
    {
        out.push(Destination {
            space_id: selected.id.clone(),
            space: selected.name.clone(),
            title: model::terminal_title(&term.info),
            state: term.info.status,
            engine: term.info.agent.map(agents::engine_letter),
            command: Command::ShowTerminal(term.info.id),
        });
    }
    out
}

type Scored<'a> = (&'a Destination, Match);

fn compare(a: &Scored<'_>, b: &Scored<'_>) -> std::cmp::Ordering {
    agents::state_rank(a.0.state)
        .cmp(&agents::state_rank(b.0.state))
        .then(b.1.score.cmp(&a.1.score))
        .then_with(|| a.0.title.cmp(&b.0.title))
}

fn goto_groups<'a>(destinations: &'a [Destination], query: &str) -> Vec<Vec<Scored<'a>>> {
    let mut groups: Vec<Vec<Scored<'a>>> = Vec::new();
    for destination in destinations {
        let title = fuzzy::fuzzy_match(query, &destination.title);
        let related = || {
            let context = format!("{} {}", destination.space, destination.engine.unwrap_or(""));
            fuzzy::fuzzy_match(query, &context).map(|found| Match {
                score: found.score,
                positions: Vec::new(),
            })
        };
        let Some(found) = title.or_else(related) else {
            continue;
        };
        match groups.iter_mut().find(|group| {
            group
                .first()
                .is_some_and(|(d, _)| d.space_id == destination.space_id)
        }) {
            Some(group) => group.push((destination, found)),
            None => groups.push(vec![(destination, found)]),
        }
    }
    for group in &mut groups {
        group.sort_by(compare);
    }
    groups.sort_by(|a, b| match (a.first(), b.first()) {
        (Some(a), Some(b)) => compare(a, b),
        _ => std::cmp::Ordering::Equal,
    });
    groups
}

fn is_quiet(group: &[Scored<'_>]) -> bool {
    group
        .first()
        .is_none_or(|(destination, _)| agents::state_rank(destination.state) >= 3)
}

fn action(title: &str, command: Command) -> Row {
    Row::Item(Item {
        title: title.to_owned(),
        positions: Vec::new(),
        state: None,
        engine: None,
        command,
        recent_id: None,
    })
}

/// Builds the Go to list: spaces most urgent first, each best first.
///
/// Without a query, only the first quiet space is shown unless `show_quiet`; the rest
/// fold into a "more" row. New tab (when a space is selected) and New space come last.
#[must_use]
pub fn goto_rows(
    destinations: &[Destination],
    query: &str,
    show_quiet: bool,
    has_space: bool,
) -> Vec<Row> {
    let mut rows = Vec::new();
    let mut quiet_shown = false;
    let mut hidden = 0_usize;
    let folding = !show_quiet && query.trim().is_empty();
    for group in goto_groups(destinations, query) {
        if folding && is_quiet(&group) {
            if quiet_shown {
                hidden += 1;
                continue;
            }
            quiet_shown = true;
        }
        if let Some((first, _)) = group.first() {
            rows.push(Row::Header(first.space.clone()));
        }
        rows.extend(group.into_iter().map(|(destination, found)| {
            Row::Item(Item {
                title: destination.title.clone(),
                positions: found.positions,
                state: destination.state,
                engine: destination.engine,
                command: destination.command.clone(),
                recent_id: None,
            })
        }));
    }
    if hidden > 0 {
        rows.push(action(
            &text::shell::more_quiet_spaces(hidden),
            Command::ShowQuiet,
        ));
    }
    if has_space {
        rows.push(action(text::shell::NEW_TAB.get(), Command::NewTab));
    }
    rows.push(action(text::shell::NEW_SPACE.get(), Command::NewSpace));
    rows
}

#[cfg(test)]
mod tests {
    use krill_protocol::api::AgentKind;
    use krill_protocol::layout::Node;

    use super::*;
    use crate::test_support::tracked;

    fn space(id: &str, tabs: &[(&str, TermId)]) -> Space {
        Space {
            id: id.to_owned(),
            name: id.to_uppercase(),
            path: format!("/w/{id}"),
            worktree: None,
            tabs: tabs
                .iter()
                .map(|(tab, term)| Tab {
                    id: (*tab).to_owned(),
                    title: None,
                    root: Node::Pane { term: Some(*term) },
                })
                .collect(),
        }
    }

    fn agent(id: TermId, label: &str, state: Option<AgentState>) -> TrackedTerm {
        let mut term = tracked(id);
        term.info.label = Some(label.to_owned());
        term.info.agent = Some(AgentKind::Claude);
        term.info.status = state;
        term
    }

    fn titles(rows: &[Row]) -> Vec<String> {
        rows.iter()
            .map(|row| match row {
                Row::Header(text) => format!("# {text}"),
                Row::Item(item) => item.title.clone(),
            })
            .collect()
    }

    #[test]
    fn palette_lists_recent_first_and_groups_in_order() {
        let spaces = [space("a", &[("t1", 1)])];
        let terms = [agent(1, "서하", Some(AgentState::Working))];
        let entries = palette_entries(&spaces, &terms, &["space:a".to_owned()], true);
        assert_eq!(
            titles(&palette_rows(&entries, "")),
            [
                "# 최근",
                "A",
                "# 탭",
                "서하",
                "# 칸",
                "서하",
                "# 공간",
                "A",
                "# 에이전트",
                "서하",
                "# 앱",
                "이동…",
                "파일 열기…",
                "프로젝트에서 찾기…",
                "Inbox 열기",
                "브라우저 열기",
                "새 탭",
                "새 공간",
                "사이드바 접기·펴기",
                "설정…",
            ]
        );
    }

    #[test]
    fn palette_query_sorts_each_section_by_score() {
        let entries = palette_entries(&[], &[], &[], false);
        let rows = palette_rows(&entries, "공간");
        assert_eq!(titles(&rows), ["# 앱", "새 공간"]);
        assert_eq!(
            rows.get(1).and_then(Row::item).map(|i| i.positions.clone()),
            Some(vec![2, 3])
        );
        // A match at the start outranks one further in.
        let rows = palette_rows(&entries, "이");
        assert_eq!(titles(&rows), ["# 앱", "이동…", "사이드바 접기·펴기"]);
    }

    #[test]
    fn 공간이_없어도_팔레트에서_inbox를_연다() {
        let entries = palette_entries(&[], &[], &[], false);
        let rows = palette_rows(&entries, "inbox");
        assert_eq!(titles(&rows), ["# 앱", "Inbox 열기"]);
    }

    #[test]
    fn 브라우저_열기는_공간이_있을_때만_보인다() {
        let without = palette_entries(&[], &[], &[], false);
        assert_eq!(palette_rows(&without, "브라우저"), []);
        let with = palette_entries(&[], &[], &[], true);
        let rows = palette_rows(&with, "브라우저");
        assert_eq!(titles(&rows), ["# 앱", "브라우저 열기"]);
        assert_eq!(
            rows.get(1)
                .and_then(Row::item)
                .map(|item| item.command.clone()),
            Some(Command::OpenBrowser)
        );
    }

    #[test]
    fn recent_list_moves_to_front_and_is_capped() {
        let mut recent = Vec::new();
        for n in 0..12 {
            remember(&mut recent, &format!("c{n}"));
        }
        remember(&mut recent, "c5");
        assert_eq!(recent.len(), RECENT_LIMIT);
        assert_eq!(recent.first().map(String::as_str), Some("c5"));
        assert_eq!(recent.iter().filter(|id| *id == "c5").count(), 1);
    }

    #[test]
    fn goto_puts_blocked_spaces_first_and_folds_quiet_ones() {
        let spaces = [
            space("q1", &[("a", 1)]),
            space("q2", &[("b", 2)]),
            space("hot", &[("c", 3)]),
        ];
        let terms = [
            agent(1, "one", Some(AgentState::Idle)),
            agent(2, "two", None),
            agent(3, "three", Some(AgentState::Blocked)),
        ];
        let found = destinations(&spaces, &terms, spaces.first());
        assert_eq!(
            titles(&goto_rows(&found, "", false, true)),
            [
                "# HOT",
                "three",
                "# Q1",
                "one",
                "조용한 공간 1개 더 보기",
                "새 탭",
                "새 공간"
            ]
        );
        assert_eq!(
            titles(&goto_rows(&found, "", true, false)),
            ["# HOT", "three", "# Q1", "one", "# Q2", "two", "새 공간"]
        );
        assert_eq!(
            titles(&goto_rows(&found, "tw", false, false)),
            ["# Q2", "two", "새 공간"]
        );
    }

    #[test]
    fn goto_lists_unplaced_agents_under_the_selected_space() {
        let spaces = [space("a", &[("t", 1)]), space("empty", &[])];
        let terms = [tracked(1), agent(9, "lost", Some(AgentState::Done))];
        let found = destinations(&spaces, &terms, spaces.first());
        let lost = found.iter().find(|d| d.title == "lost").unwrap();
        assert_eq!(lost.space_id, "a");
        assert_eq!(lost.command, Command::ShowTerminal(9));
        let empty = found.iter().find(|d| d.space_id == "empty").unwrap();
        assert_eq!(empty.command, Command::SelectSpace("empty".to_owned()));
    }

    #[test]
    fn goto_matches_the_space_name_too() {
        let spaces = [space("alpha", &[("t", 1)])];
        let terms = [agent(1, "서하", None)];
        let found = destinations(&spaces, &terms, None);
        let rows = goto_rows(&found, "alpha", false, false);
        assert_eq!(titles(&rows), ["# ALPHA", "서하", "새 공간"]);
        assert_eq!(
            rows.get(1).and_then(Row::item).map(|i| i.positions.len()),
            Some(0)
        );
    }
}
