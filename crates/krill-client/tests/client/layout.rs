use std::cell::Cell;

use krill_client::connect::Client;
use krill_client::layout::edit::{add_space, add_tab, set_ratio};
use krill_client::layout::save::{SaveError, apply};
use krill_client::layout::{EditError, new_layout_id};
use krill_protocol::api::Empty;
use krill_protocol::layout::{LAYOUT_GET, Layout};

use super::fixture::Daemon;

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
