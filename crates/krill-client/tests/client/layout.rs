use std::cell::Cell;

use krill_client::ClientError;
use krill_client::connect::Client;
use krill_client::layout::edit::{add_space, add_tab, close_tab, set_ratio, split_pane};
use krill_client::layout::save::{SaveError, apply};
use krill_client::layout::terminal::{ShellSpec, TerminalAction, close_with_layout, open_terminal};
use krill_client::layout::{EditError, new_layout_id};
use krill_protocol::api::{
    self, Empty, KillParams, LsResult, TermId, TermReadParams, TermReadResult, TermState,
    TermWaitParams, TermWaitResult, WaitFor,
};
use krill_protocol::errors::REQUEST_CONFLICT;
use krill_protocol::layout::{LAYOUT_GET, Layout, Node, SplitDir};

use super::fixture::{Daemon, wait_for};

fn get(client: &Client) -> Layout {
    client.call(LAYOUT_GET, &Empty {}).unwrap()
}

fn add(client: &Client, base: &Layout, name: &str) -> Layout {
    let edit = add_space("/tmp", name, new_layout_id().unwrap(), None);
    apply(client, base, &edit).unwrap()
}

#[test]
fn apply_saves_and_bumps_rev() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let base = get(&client);
    assert_eq!(base.rev, 0);
    let saved = add(&client, &base, "one");
    assert_eq!(saved.rev, 1);
    assert_eq!(saved.spaces.len(), 1);
    assert_eq!(saved, get(&client));
}

#[test]
fn apply_skips_rpc_when_unchanged() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let space_id = new_layout_id().unwrap();
    let base = apply(
        &client,
        &get(&client),
        &add_space("/tmp", "one", space_id.clone(), None),
    )
    .unwrap();
    let tab_id = new_layout_id().unwrap();
    let base = apply(&client, &base, &add_tab(&space_id, None, tab_id.clone())).unwrap();
    assert_eq!(base.rev, 2);
    // A single pane has no ratio, so the edit leaves the layout equal.
    let result = apply(&client, &base, &set_ratio(&tab_id, Vec::new(), 0.5)).unwrap();
    assert_eq!(result, base);
    assert_eq!(get(&client).rev, 2);
}

#[test]
fn apply_retries_once_on_stale_rev() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let other = daemon.connect();
    let base = get(&client);
    drop(add(&other, &base, "other"));
    let saved = add(&client, &base, "mine");
    assert_eq!(saved.rev, 2);
    let names: Vec<_> = saved
        .spaces
        .iter()
        .map(|space| space.name.as_str())
        .collect();
    assert_eq!(names, ["other", "mine"]);
    assert_eq!(saved, get(&client));
}

#[test]
fn apply_reports_conflict_after_second_stale_rev() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let other = daemon.connect();
    let base = get(&client);
    let calls = Cell::new(0);
    let edit = |layout: &Layout| {
        calls.set(calls.get() + 1);
        // Another client saves before every attempt lands, so each attempt is stale.
        let current = get(&other);
        drop(add(&other, &current, &format!("rival-{}", calls.get())));
        add_space("/tmp", "mine", new_layout_id()?, None)(layout)
    };
    let result = apply(&client, &base, &edit);
    assert!(matches!(result, Err(SaveError::Edit(EditError::Conflict))));
    assert_eq!(calls.get(), 2);
    assert_eq!(get(&client).spaces.len(), 2);
}

fn ls(client: &Client) -> LsResult {
    client.call(api::LS, &Empty {}).unwrap()
}

fn state(client: &Client, id: TermId) -> Option<TermState> {
    ls(client)
        .terms
        .iter()
        .find(|term| term.id == id)
        .map(|term| term.state)
}

/// Ends a shell a test started; an interactive shell ignores SIGTERM, so this sends SIGKILL.
fn end(client: &Client, id: TermId) {
    let _: Empty = client
        .call(
            api::KILL,
            &KillParams {
                id,
                signal: Some(9),
            },
        )
        .unwrap();
    let waited: TermWaitResult = client
        .call(
            api::TERM_WAIT,
            &TermWaitParams {
                id,
                r#for: WaitFor::Exit,
                timeout_ms: Some(5000),
            },
        )
        .unwrap();
    assert!(waited.satisfied);
}

fn space(client: &Client) -> (Layout, String) {
    let id = new_layout_id().unwrap();
    let layout = apply(
        client,
        &get(client),
        &add_space("/tmp", "one", id.clone(), None),
    )
    .unwrap();
    (layout, id)
}

fn open_tab(
    client: &Client,
    action: &mut TerminalAction,
    base: &Layout,
    space_id: &str,
) -> (TermId, Layout, String) {
    let tab_id = new_layout_id().unwrap();
    let shell = ShellSpec::login("/tmp".into(), true);
    let edit = |layout: &Layout, term| add_tab(space_id, Some(term), tab_id.clone())(layout);
    let (term, layout) = open_terminal(client, action, base, &shell, &edit).unwrap();
    (term, layout, tab_id)
}

fn grid(depth: u8) -> Node {
    if depth == 0 {
        return Node::Pane { term: None };
    }
    Node::Split {
        dir: SplitDir::Row,
        ratio: 0.5,
        a: Box::new(grid(depth - 1)),
        b: Box::new(grid(depth - 1)),
    }
}

#[test]
fn open_terminal_places_shell_in_new_tab() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let (base, space_id) = space(&client);
    let mut action = TerminalAction::new().unwrap();
    assert_eq!(action.request_id().len(), 32);
    let (term, layout, tab_id) = open_tab(&client, &mut action, &base, &space_id);
    let tab = layout.spaces.first().unwrap().tabs.first().unwrap();
    assert_eq!(tab.id, tab_id);
    assert_eq!(tab.root, Node::Pane { term: Some(term) });
    assert_eq!(layout, get(&client));
    wait_for(|| (state(&client, term) == Some(TermState::Running)).then_some(()));
    end(&client, term);
}

#[test]
fn open_terminal_retry_reuses_request_and_terminal() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let (base, space_id) = space(&client);
    let mut action = TerminalAction::new().unwrap();
    let (first, placed, _) = open_tab(&client, &mut action, &base, &space_id);
    // The retry starts from the stale base, as after a lost reply, and must replay the receipt.
    let (second, replayed, _) = open_tab(&client, &mut action, &base, &space_id);
    assert_eq!(first, second);
    assert_eq!(placed, replayed);
    assert_eq!(get(&client).rev, placed.rev);
    assert_eq!(ls(&client).terms.len(), 1);
    end(&client, first);
}

#[test]
fn open_terminal_discards_when_split_limit_reached() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let (base, space_id) = space(&client);
    let tab_id = new_layout_id().unwrap();
    let base = apply(&client, &base, &add_tab(&space_id, None, tab_id.clone())).unwrap();
    let full = |layout: &Layout| {
        let mut next = layout.clone();
        next.spaces
            .first_mut()
            .unwrap()
            .tabs
            .first_mut()
            .unwrap()
            .root = grid(4);
        Ok(next)
    };
    let base = apply(&client, &base, &full).unwrap();
    let mut action = TerminalAction::new().unwrap();
    let shell = ShellSpec::login("/tmp".into(), true);
    let edit = |layout: &Layout, term| {
        split_pane(
            &tab_id,
            vec![0, 0, 0, 0],
            SplitDir::Row,
            None,
            Some(grid(4)),
            Some(term),
        )(layout)
    };
    let result = open_terminal(&client, &mut action, &base, &shell, &edit);
    assert!(
        matches!(result, Err(SaveError::Edit(EditError::Invalid(_)))),
        "{result:?}"
    );
    assert_eq!(ls(&client).terms, []);
    assert_eq!(get(&client), base);
}

#[test]
fn close_tab_reports_no_leftover_terminals() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let (base, space_id) = space(&client);
    let mut open = TerminalAction::new().unwrap();
    let (term, layout, tab_id) = open_tab(&client, &mut open, &base, &space_id);
    wait_for(|| (state(&client, term) == Some(TermState::Running)).then_some(()));
    let mut close = TerminalAction::new().unwrap();
    let (closed, pending) =
        close_with_layout(&client, &mut close, &layout, &close_tab(&tab_id)).unwrap();
    assert_eq!(closed.spaces.first().unwrap().tabs, []);
    assert!(pending.iter().all(|id| *id == term), "{pending:?}");
    wait_for(|| matches!(state(&client, term), None | Some(TermState::Exited)).then_some(()));
}

#[test]
fn open_terminal_resumed_action_reuses_terminal() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let (base, space_id) = space(&client);
    let tab_id = new_layout_id().unwrap();
    let shell = ShellSpec::login("/tmp".into(), true);
    let edit = |layout: &Layout, term| add_tab(&space_id, Some(term), tab_id.clone())(layout);
    let mut first = TerminalAction::new().unwrap();
    let (term, placed) = open_terminal(&client, &mut first, &base, &shell, &edit).unwrap();
    // Both replies were lost: the resumed action knows only the request ID, so it launches and
    // places again from the old base, and the daemon must replay both receipts.
    let mut resumed = TerminalAction::resume(first.request_id().to_owned()).unwrap();
    let (again, replayed) = open_terminal(&client, &mut resumed, &base, &shell, &edit).unwrap();
    assert_eq!(again, term);
    assert_eq!(replayed, placed);
    assert_eq!(get(&client).rev, placed.rev);
    assert_eq!(ls(&client).terms.len(), 1);
    assert!(TerminalAction::resume(String::new()).is_err());
    assert!(TerminalAction::resume("x".repeat(65)).is_err());
    end(&client, term);
}

#[test]
fn open_terminal_reports_terminal_left_after_cleanup_timeout() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let (base, space_id) = space(&client);
    let tab_id = new_layout_id().unwrap();
    let base = apply(&client, &base, &add_tab(&space_id, None, tab_id.clone())).unwrap();
    let full = |layout: &Layout| {
        let mut next = layout.clone();
        next.spaces
            .first_mut()
            .unwrap()
            .tabs
            .first_mut()
            .unwrap()
            .root = grid(4);
        Ok(next)
    };
    let base = apply(&client, &base, &full).unwrap();
    // The ignored hangup is inherited by sleep, so the whole program outlives the cleanup.
    let shell = ShellSpec {
        argv: vec![
            "/bin/sh".into(),
            "-c".into(),
            "trap '' HUP; printf 'ready\\n'; sleep 30".into(),
        ],
        cwd: "/tmp".into(),
        cols: 80,
        rows: 24,
    };
    let edit = |layout: &Layout, term| {
        // The hangup must not arrive before the trap is set.
        wait_for(|| ready(&client, term).then_some(()));
        split_pane(
            &tab_id,
            vec![0, 0, 0, 0],
            SplitDir::Row,
            None,
            Some(grid(4)),
            Some(term),
        )(layout)
    };
    let mut action = TerminalAction::new().unwrap();
    let result = open_terminal(&client, &mut action, &base, &shell, &edit);
    let Err(SaveError::Unplaced {
        error,
        cleanup,
        terminal,
    }) = result
    else {
        unreachable!("expected an unplaced terminal: {result:?}");
    };
    assert!(
        matches!(*error, SaveError::Edit(EditError::Invalid(_))),
        "{error:?}"
    );
    assert!(
        matches!(*cleanup, SaveError::NotExited(id) if id == terminal),
        "{cleanup:?}"
    );
    let message = SaveError::Unplaced {
        error,
        cleanup,
        terminal,
    }
    .to_string();
    assert!(
        message.contains(&format!("터미널 {terminal}번")),
        "{message}"
    );
    assert_eq!(state(&client, terminal), Some(TermState::Running));
    assert_eq!(get(&client), base);
    end(&client, terminal);
}

#[test]
fn open_terminal_discards_shell_after_request_conflict() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let (base, space_id) = space(&client);
    let tab_id = new_layout_id().unwrap();
    let base = apply(&client, &base, &add_tab(&space_id, None, tab_id.clone())).unwrap();
    // A close spends the request ID on another payload, so placing a shell under it conflicts.
    let mut close = TerminalAction::new().unwrap();
    let request = close.request_id().to_owned();
    let (base, _) = close_with_layout(&client, &mut close, &base, &close_tab(&tab_id)).unwrap();
    let mut action = TerminalAction::resume(request).unwrap();
    let shell = ShellSpec::login("/tmp".into(), true);
    let edit = |layout: &Layout, term| add_tab(&space_id, Some(term), new_layout_id()?)(layout);
    let result = open_terminal(&client, &mut action, &base, &shell, &edit);
    let left: Vec<TermId> = ls(&client)
        .terms
        .iter()
        .filter(|term| term.state != TermState::Exited)
        .map(|term| term.id)
        .collect();
    for id in &left {
        end(&client, *id);
    }
    let Err(SaveError::Rpc(ClientError::Rpc(error))) = &result else {
        unreachable!("expected a request conflict: {result:?}");
    };
    assert_eq!(error.message, REQUEST_CONFLICT);
    assert!(!result.as_ref().is_err_and(SaveError::is_retryable));
    assert_eq!(left, Vec::<TermId>::new());
    assert_eq!(ls(&client).terms, []);
    assert_eq!(get(&client), base);
}

fn ready(client: &Client, id: TermId) -> bool {
    let read: TermReadResult = client
        .call(
            api::TERM_READ,
            &TermReadParams {
                id,
                cursor: Some(0),
                limit: None,
            },
        )
        .unwrap();
    read.lines.iter().any(|line| line.contains("ready"))
}
