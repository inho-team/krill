use std::fmt::Write as _;
use std::fs;
use std::io::ErrorKind;
use std::net::TcpListener;
use std::path::Path;
use std::process::Command;
use std::time::Duration;

use krill_client::{Client as RpcClient, ConnectOptions};
use krill_protocol::bots::{INBOX_LIST, InboxList, InboxListResult};
use krill_protocol::remote::respond;
use krill_protocol::wiki::{
    EditResolveChoice, EditResolveParams, EditResolveResult, WIKI_EDIT_RESOLVE,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::{
    Client, Fixture, Intro, IntroReply, MAIN, Message, RefTip, SyncControl, SyncHello, Wire, git,
    until_for,
};

// Applying a patch and returning its result can require two full exchanges.
const WAIT: Duration = Duration::from_secs(45);
const PAGE: &str = "pages/base.md";
const REPLICA: &str = "Replica edit\n";
const OWNER: &str = "Owner edit\n";
const MEMORY: &str = "# 업무 선호도\n\n# 업무 프로세스\n\n# 작업 기록\n";
const BOT_COPY: &str = "bots/helper/MEMORY.md";

fn until(ready: impl FnMut() -> bool) {
    until_for(WAIT, ready);
}

#[test]
fn ref_arriving_after_hello_is_relayed_in_a_follow_up() {
    let (mut relay, peer) = Fixture::pair();
    let origin = Fixture::new("charlie");
    relay.metadata(&relay.id(), &[&relay, &peer, &origin]);
    let main = RefTip {
        name: MAIN.into(),
        commit: relay.publish("roster.md"),
    };
    relay.register(&origin, vec![]);
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    relay.register(&peer, vec![listener.local_addr().unwrap().to_string()]);
    let address = relay.start_listener();

    let (mut first, initial) = outgoing_hello(&listener, &peer, &relay);
    let relay_ref = format!("refs/krill/hosts/{}", relay.id());
    let first_tip = initial
        .refs
        .iter()
        .find(|tip| tip.name == relay_ref)
        .unwrap()
        .clone();
    let origin_tip = publish_origin_ref(&origin);
    assert!(!initial.refs.iter().any(|tip| tip.name == origin_tip.name));
    send_origin_ref(&origin, &relay, &address, &origin_tip);
    assert_eq!(relay.tip(&origin_tip.name), origin_tip.commit);

    accept_outgoing(&mut first, &peer, vec![main.clone()], first_tip.clone());
    let (mut second, follow_up) = outgoing_hello(&listener, &peer, &relay);
    assert!(follow_up.refs.contains(&origin_tip));
    accept_outgoing(&mut second, &peer, vec![main, first_tip], origin_tip);
}

fn outgoing_hello(listener: &TcpListener, peer: &Fixture, relay: &Fixture) -> (Wire, SyncHello) {
    let mut stream = None;
    until(|| match listener.accept() {
        Ok((accepted, _)) => {
            stream = Some(accepted);
            true
        }
        Err(error) if error.kind() == ErrorKind::WouldBlock => false,
        Err(error) => unreachable!("failed to accept relay connection: {error}"),
    });
    let stream = stream.unwrap();
    stream.set_nonblocking(false).unwrap();
    stream.set_read_timeout(Some(WAIT)).unwrap();
    stream.set_write_timeout(Some(WAIT)).unwrap();
    let mut socket = tungstenite::accept(stream).unwrap();
    let first = socket.read().unwrap().into_data();
    let (noise, key, intro) = respond(&peer.identity, &first).unwrap();
    assert_eq!(key, relay.identity.public);
    assert!(matches!(intro, Intro::ResumeHost));
    let (secure, reply) = noise
        .finish(&IntroReply::HostAccepted {
            host_id: peer.id(),
            host_name: peer.name.clone(),
        })
        .unwrap();
    socket.send(Message::Binary(reply.into())).unwrap();
    let mut wire = Wire { socket, secure };
    let SyncControl::Hello(hello) = wire.receive() else {
        unreachable!("expected relay Hello");
    };
    (wire, hello)
}

fn publish_origin_ref(origin: &Fixture) -> RefTip {
    let name = format!("refs/krill/hosts/{}", origin.id());
    let commit = origin.publish("origin.md");
    git(&origin.wiki(), &["update-ref", &name, &commit]);
    RefTip { name, commit }
}

fn send_origin_ref(origin: &Fixture, relay: &Fixture, address: &str, tip: &RefTip) {
    let bundle_path = origin.root.join("host.bundle");
    git(
        &origin.wiki(),
        &["bundle", "create", bundle_path.to_str().unwrap(), &tip.name],
    );
    let bundle = fs::read(bundle_path).unwrap();
    let mut digest = String::new();
    for byte in Sha256::digest(&bundle) {
        write!(digest, "{byte:02x}").unwrap();
    }
    let mut wire = origin.connect_wire(relay, address);
    wire.control(&SyncControl::Hello(SyncHello {
        host_id: origin.id(),
        refs: vec![tip.clone()],
        pending_batch: None,
    }));
    assert!(matches!(wire.receive(), SyncControl::Hello(_)));
    wire.bundle(&bundle, digest);
    assert!(matches!(wire.receive(), SyncControl::Done { accepted, .. } if accepted.contains(tip)));
    match wire.receive() {
        SyncControl::Nothing => {}
        SyncControl::BundleStart { bytes } => wire.drain_bundle(bytes),
        other => unreachable!("unexpected relay reply {other:?}"),
    }
    wire.control(&SyncControl::Done {
        accepted: vec![],
        rejected: vec![],
    });
}

fn accept_outgoing(wire: &mut Wire, peer: &Fixture, known: Vec<RefTip>, tip: RefTip) {
    wire.control(&SyncControl::Hello(SyncHello {
        host_id: peer.id(),
        refs: known,
        pending_batch: None,
    }));
    match wire.receive() {
        SyncControl::BundleStart { bytes } => wire.drain_bundle(bytes),
        other => unreachable!("expected relay to send a bundle, got {other:?}"),
    }
    wire.control(&SyncControl::Done {
        accepted: vec![tip],
        rejected: vec![],
    });
    wire.control(&SyncControl::Nothing);
    assert!(matches!(wire.receive(), SyncControl::Done { .. }));
}

#[test]
fn replica_edit_reaches_owner_without_approval() {
    let (mut a, mut b) = Fixture::pair();
    fs::write(b.wiki().join(PAGE), REPLICA).unwrap();
    start_replica(&mut a, &mut b);
    until(|| {
        contents(&a.wiki(), PAGE) == REPLICA
            && a.tip(MAIN) == b.tip(MAIN)
            && edit_commit(&a, MAIN, &b).contains("직접 편집(bravo)")
    });
    assert_eq!(contents(&b.wiki(), PAGE), REPLICA);
    let log = edit_commit(&a, MAIN, &b);
    assert!(log.contains("직접 편집(bravo)"));
    assert!(log.contains(&format!("Krill-Edit: {}/", b.id())));
}

#[test]
fn replica_receives_owner_edits_to_a_separate_hunk() {
    let (mut a, mut b) = Fixture::pair();
    let middle = "unchanged\n".repeat(10);
    fs::write(a.wiki().join(PAGE), format!("First\n{middle}Last\n")).unwrap();
    let _base = a.publish("seed.md");
    git(&b.wiki(), &["fetch", a.wiki().to_str().unwrap(), MAIN]);
    git(&b.wiki(), &["reset", "--hard", "FETCH_HEAD"]);
    fs::write(a.wiki().join(PAGE), format!("First\n{middle}Owner\n")).unwrap();
    let _owner = a.publish("owner.md");
    fs::write(b.wiki().join(PAGE), format!("Replica\n{middle}Last\n")).unwrap();
    start_replica(&mut a, &mut b);
    let merged = format!("Replica\n{middle}Owner\n");
    until(|| contents(&a.wiki(), PAGE) == merged && contents(&b.wiki(), PAGE) == merged);
}

#[test]
fn result_preserves_an_edit_saved_after_posting() {
    let (mut a, mut b) = Fixture::pair();
    let address = b.start_listener();
    fs::write(b.wiki().join(PAGE), REPLICA).unwrap();
    a.dial(&b, &address, &a.tip(MAIN), None).finish();
    let newer = "Newer draft\n";
    fs::write(b.wiki().join(PAGE), newer).unwrap();
    a.register(&b, vec![address]);
    drop(a.start());
    until(|| contents(&a.wiki(), PAGE) == REPLICA);
    let item = conflict_item(&mut b.desktop());
    assert!(item["wiki_edit_id"].is_string());
    assert_eq!(contents(&b.wiki(), PAGE), newer);
}

#[test]
fn replica_edit_conflict_goes_to_owner_inbox() {
    let (a, _b, _) = conflict();
    let item = conflict_item(&mut a.desktop());
    let body = item["body"].as_str().unwrap();
    assert!(body.contains(OWNER));
    assert!(body.contains(REPLICA));
    assert_eq!(contents(&a.wiki(), PAGE), OWNER);
    assert!(item.get("wiki_edit_id").is_none());
}

#[test]
fn refresh_defers_only_edited_files() {
    let (a, mut b) = Fixture::pair();
    fs::write(a.wiki().join(PAGE), OWNER).unwrap();
    let tip = a.publish("independent.md");
    let bundle = a.bundle();
    let address = b.start_listener();
    let mut wire = a.dial(&b, &address, &tip, None);
    fs::write(b.wiki().join(PAGE), REPLICA).unwrap();
    let mut checksum = String::new();
    for byte in Sha256::digest(&bundle) {
        write!(checksum, "{byte:02x}").unwrap();
    }
    wire.bundle(&bundle, checksum);
    assert!(matches!(wire.receive(), SyncControl::Done { accepted, .. } if accepted.len() == 1));
    assert_eq!(
        contents(&b.wiki(), "pages/independent.md"),
        "independent.md"
    );
    assert_eq!(b.tip(MAIN), tip);
    assert_eq!(contents(&b.wiki(), PAGE), REPLICA);
    let own_ref = format!("refs/krill/hosts/{}", b.id());
    let staged =
        krill_ide::git::sync::tree_paths(&b.wiki(), &b.tip(&own_ref), ".krill/outbox/edits")
            .unwrap();
    assert!(staged.iter().any(|path| {
        Path::new(path)
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("patch"))
    }));
}

#[test]
fn rejected_edit_untouched_until_user_chooses() {
    let (a, mut b, mut client) = conflict();
    let item = conflict_item(&mut client);
    let id = item["wiki_edit_id"].as_str().unwrap();
    assert_eq!(contents(&b.wiki(), PAGE), REPLICA);
    assert_eq!(
        client.call("wiki.edit_resolve", json!({"id": id, "choice": "keep"})),
        json!({})
    );
    b.stop();
    drop(b.start());
    assert_eq!(contents(&b.wiki(), PAGE), REPLICA);
    assert_eq!(conflict_items(&mut b.desktop()), Vec::<Value>::new());
    assert_eq!(contents(&a.wiki(), PAGE), OWNER);
}

#[test]
fn edit_resolve_revert_restores_owner_content() {
    let (_a, b, mut client) = conflict();
    let item = conflict_item(&mut client);
    let id = item["wiki_edit_id"].as_str().unwrap();
    assert_eq!(contents(&b.wiki(), PAGE), REPLICA);
    let mut options =
        ConnectOptions::new(b.paths.clone(), env!("CARGO_BIN_EXE_krill-daemon").into());
    options.autostart = false;
    let desktop = RpcClient::connect_as(&options, Some("desktop")).unwrap();
    let inbox: InboxListResult = desktop
        .call(
            INBOX_LIST,
            &InboxList {
                include_done: false,
            },
        )
        .unwrap();
    let id = inbox
        .items
        .into_iter()
        .find_map(|item| item.wiki_edit_id)
        .filter(|value| value == id)
        .unwrap();
    let result: EditResolveResult = desktop
        .call(
            WIKI_EDIT_RESOLVE,
            &EditResolveParams {
                id,
                choice: EditResolveChoice::Revert,
                caller: None,
            },
        )
        .unwrap();
    assert_eq!(serde_json::to_value(result).unwrap(), json!({}));
    assert_eq!(contents(&b.wiki(), PAGE), OWNER);
    assert_eq!(conflict_items(&mut client), Vec::<Value>::new());
}

#[test]
fn bots_copy_edit_applies_to_bot_home() {
    let (mut a, b, copy) = memory_pair();
    let edited = format!("{MEMORY}1. 2026-12-13 12:00 Saved from a replica.\n");
    fs::write(copy, &edited).unwrap();
    drop(a.start());
    until(|| contents(&b.root, BOT_COPY) == edited);
    let owner_ref = format!("refs/krill/hosts/{}", b.id());
    until(|| edit_commit(&b, &owner_ref, &a).contains(&format!("Krill-Edit: {}/", a.id())));
}

#[test]
fn malformed_bot_memory_edit_rejected_with_inbox() {
    let (mut a, b, copy) = memory_pair();
    fs::write(&copy, "Missing required headings\n").unwrap();
    drop(a.start());
    let item = conflict_item(&mut b.desktop());
    assert!(
        item["body"]
            .as_str()
            .unwrap()
            .contains("Missing required headings")
    );
    assert_eq!(contents(&b.root, BOT_COPY), MEMORY);
    assert_eq!(
        fs::read_to_string(copy).unwrap(),
        "Missing required headings\n"
    );
}

#[test]
fn owner_side_direct_edit_unchanged() {
    let (mut a, mut b) = Fixture::pair();
    fs::write(a.wiki().join(PAGE), OWNER).unwrap();
    start_replica(&mut a, &mut b);
    until(|| contents(&b.wiki(), PAGE) == OWNER);
    let log = log(&a, MAIN);
    assert!(log.starts_with("직접 편집\n"));
    assert!(!log.contains("Krill-Edit:"));
}

pub(super) fn start_replica(a: &mut Fixture, b: &mut Fixture) {
    let address = a.start_listener();
    b.restore_loopback_listener();
    b.register(a, vec![address]);
    drop(b.start());
}

fn conflict() -> (Fixture, Fixture, Client) {
    let (mut a, mut b) = Fixture::pair();
    fs::write(a.wiki().join(PAGE), OWNER).unwrap();
    let _tip = a.publish("independent.md");
    fs::write(b.wiki().join(PAGE), REPLICA).unwrap();
    start_replica(&mut a, &mut b);
    let client = b.desktop();
    (a, b, client)
}

fn memory_pair() -> (Fixture, Fixture, std::path::PathBuf) {
    let (mut a, mut b) = Fixture::pair();
    let address = b.start_listener();
    let _created = b.desktop().call(
        "bots.bot_create",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id": "replica-memory-helper"},
            "name": "helper", "role": "member", "agent": "claude", "env": []
        }),
    );
    fs::write(b.root.join(BOT_COPY), MEMORY).unwrap();
    a.register(&b, vec![address]);
    drop(a.start());
    let copy = a.root.join("hosts/bravo").join(BOT_COPY);
    until(|| fs::read_to_string(&copy).is_ok_and(|text| text == MEMORY));
    a.stop();
    (a, b, copy)
}

fn conflict_items(client: &mut Client) -> Vec<Value> {
    client
        .call("bots.inbox_list", json!({"include_done": false}))
        .get("items")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .filter(|item| item["kind"] == "wiki_conflict")
        .cloned()
        .collect()
}

pub(super) fn conflict_item(client: &mut Client) -> Value {
    let mut item = None;
    until(|| {
        item = conflict_items(client).into_iter().next();
        item.is_some()
    });
    item.unwrap()
}

fn contents(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap_or_default()
}

fn log(host: &Fixture, reference: &str) -> String {
    let output = Command::new("git")
        .current_dir(host.wiki())
        .args(["log", "-1", "--format=%B", reference])
        .output()
        .unwrap();
    String::from_utf8(output.stdout).unwrap()
}

fn edit_commit(host: &Fixture, reference: &str, origin: &Fixture) -> String {
    let output = Command::new("git")
        .current_dir(host.wiki())
        .args([
            "log",
            "-1",
            "--format=%B",
            &format!("--grep=Krill-Edit: {}/", origin.id()),
            reference,
        ])
        .output()
        .unwrap();
    String::from_utf8(output.stdout).unwrap()
}
