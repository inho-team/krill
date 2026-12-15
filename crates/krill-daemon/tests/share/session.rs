use std::fmt::Write as _;
use std::fs;
use std::io::ErrorKind;
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::thread;
use std::time::{Duration, Instant};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use krill_ai::bots::Party;
use krill_ai::wiki::ledger::{self, MaterialStatus, NewBatch, NewChange};
use krill_ai::wiki::model::ChangeOp;
use krill_ai::wiki::share::format::{CuratorFile, HostEntry, HostsFile};
use krill_ai::wiki::share::plan::retry_after;
use krill_core::remote::{hosts::Host, load_or_create_identity};
use krill_core::store::Store;
use krill_protocol::api;
use krill_protocol::paths::SessionPaths;
use krill_protocol::remote::{Intro, IntroReply, KeyPair, SecureChannel, initiate};
use krill_protocol::sync::{
    FRAME_CHUNK, FRAME_CONTROL, MAX_SYNC_SESSION_BYTES, RefTip, SyncControl, SyncHello,
};
use serde_json::json;
use sha2::{Digest, Sha256};
use tungstenite::{Message, WebSocket};

use super::{Client, NEXT, PROTOCOL, TIMEOUT, stop_fixture};
use std::sync::atomic::Ordering;

const MAIN: &str = "refs/heads/main";
// One exchange runs dozens of git subprocesses on each side: about 4 s on an
// idle Mac, but past 15 s on a loaded macOS CI runner. This is a hang bound,
// so it matches the budget the replica edit tests already use.
const WAIT: Duration = Duration::from_secs(45);

#[path = "acceptance.rs"]
mod acceptance;
#[path = "curator.rs"]
mod curator;

#[test]
fn shared_commit_reaches_peer_without_app() {
    let (a, mut b) = Fixture::pair();
    let address = b.start_listener();
    a.register(&b, vec![address]);
    let new = a.publish("new.md");
    let mut a = a;
    let _client = a.start();
    until(|| b.tip(MAIN) == new && b.wiki().join("pages/new.md").is_file());
    assert_eq!(fs::read(b.wiki().join("pages/new.md")).unwrap(), b"new.md");
}

#[test]
fn startup_skips_paired_host_outside_the_shared_roster() {
    let (mut owner, mut replica) = Fixture::pair();
    let pending = Fixture::new("charlie");
    let pending_listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    pending_listener.set_nonblocking(true).unwrap();
    owner.register(
        &pending,
        vec![pending_listener.local_addr().unwrap().to_string()],
    );
    let replica_address = replica.start_listener();
    owner.register(&replica, vec![replica_address]);
    drop(owner.start());

    let assert_not_dialed = || {
        assert!(
            matches!(pending_listener.accept(), Err(error) if error.kind() == ErrorKind::WouldBlock),
            "startup dialed a paired host before it joined the shared roster"
        );
    };
    until_exchange(|| {
        assert_not_dialed();
        owner.last_sync(&replica).is_some()
    });
    owner.stop();
    assert_not_dialed();
}

#[test]
fn shared_note_and_approved_host_page_cross_two_daemons() {
    let (mut a, mut b) = Fixture::pair();
    b.restore_loopback_listener();
    let mut owner = b.start();
    let address = owner.call("remote.status", json!({}))["listen"]
        .as_str()
        .unwrap()
        .to_owned();
    let _created = owner.call(
        "bots.bot_create",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id": "create-helper"},
            "name": "helper", "role": "member", "agent": "claude", "env": []
        }),
    );
    fs::write(b.root.join("bots/helper/MEMORY.md"), "Unsynced hand edit\n").unwrap();
    let note = owner.call(
        "wiki.note",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id": "send-note"},
            "body": "Document the host build workflow.", "host": ""
        }),
    );
    a.register(&b, vec![address]);
    let _published = a.publish("Sharedwavepage.md");
    a.restore_loopback_listener();
    drop(a.start());
    let mut curator = a.desktop();
    until_exchange(|| a.last_sync(&b).is_some());
    let mut store = Store::open(&a.paths.db()).unwrap();
    let pending = store.tx(ledger::pending_material).unwrap().notes;
    assert_eq!(pending.len(), 1);
    let origin = note["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(pending[0].origin, Some((b.id(), origin)));
    let own_ref = format!("refs/krill/hosts/{}", b.id());
    let exported =
        krill_ide::git::sync::read_blob(&a.wiki(), &a.tip(&own_ref), "bots/helper/MEMORY.md", 1024)
            .unwrap()
            .unwrap();
    assert_eq!(exported, b"Unsynced hand edit\n");
    b.assert_incrementally_indexed("Sharedwavepage");

    let note_id = pending[0].id;
    let batch = host_page_batch(&mut store, &b.id(), note_id);
    let result = curator.call(
        "wiki.batch_apply",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id": "approve-page"},
            "id": batch, "exclude": []
        }),
    );
    assert_eq!(result["status"], "applied");
    let forwarded = b
        .wiki()
        .join(format!(".krill/to-host/{}/{batch}.toml", b.id()));
    let applied = format!(".krill/outbox/applied/{batch}.toml");
    let local_receipt = b.root.join("hosts").join(&b.name).join(&applied);
    // The curator may already have removed the forwarded file after receiving the receipt.
    until_exchange(|| forwarded.is_file() || local_receipt.is_file());
    until_for(TIMEOUT, || local_receipt.is_file());
    until_exchange(|| {
        store.tx(|tx| ledger::note_status(tx, note_id)).unwrap() == MaterialStatus::Used
    });
    assert!(b.has_blob(&own_ref, &applied));
    a.assert_incrementally_indexed("Quartzworkflow");
    let page = krill_ide::git::sync::read_blob(&b.wiki(), &b.tip(&own_ref), "pages/build.md", 1024)
        .unwrap()
        .unwrap();
    assert!(String::from_utf8(page).unwrap().contains("Quartzworkflow"));
    let hits = owner.call(
        "wiki.search",
        json!({"query": "Quartzworkflow", "limit": 5}),
    );
    assert_eq!(hits.pointer("/hits/0/path"), Some(&json!("pages/build.md")));
    assert_eq!(
        hits.pointer("/hits/0/branch"),
        Some(&json!({"kind":"host", "name":"bravo"}))
    );
    let outbox_note = format!(".krill/outbox/notes/{origin}.toml");
    until_exchange(|| !b.has_blob(&own_ref, &outbox_note));
}

fn host_page_batch(store: &mut Store, owner: &str, note: i64) -> i64 {
    store
        .write(|tx| {
            ledger::create_daily_batch(
                tx,
                &Party::Me,
                &NewBatch {
                    changes: &[NewChange {
                        path: "hosts/bravo/pages/build.md",
                        op: ChangeOp::Create,
                        base_hash: None,
                        content: Some(
                            "+++\ntitle = \"Quartzworkflow\"\n+++\nApproved host workflow.\n",
                        ),
                        reason: "document the host",
                        notes: &[note],
                        raw: &[],
                    }],
                    dismiss: &[],
                    dismiss_raw: &[],
                },
                100,
                0,
                |_| Some(owner),
            )
        })
        .unwrap()
}

#[test]
fn relay_forwards_to_hosts_missing_the_commit() {
    let (a, mut b) = Fixture::pair();
    let mut c = Fixture::new("charlie");
    a.metadata(&a.id(), &[&a, &b, &c]);
    let _new = a.publish("members.md");
    for receiver in [&b, &c] {
        git(
            &receiver.wiki(),
            &["fetch", a.wiki().to_str().unwrap(), MAIN],
        );
        git(&receiver.wiki(), &["reset", "--hard", "FETCH_HEAD"]);
    }
    let c_address = c.start_listener();
    c.register(&b, vec![]);
    let b_address = b.start_listener();
    // Give B the address only after startup, so only a relay can deliver the new page to C.
    b.register(&c, vec![c_address]);
    a.register(&b, vec![b_address]);
    b.register(&a, vec![]);
    let new = a.publish("relay.md");
    let mut a = a;
    let _client = a.start();
    until_exchange(|| b.wiki().join("pages/relay.md").is_file() && b.tip(MAIN) == new);
    until_exchange(|| c.wiki().join("pages/relay.md").is_file() && c.tip(MAIN) == new);
}

#[test]
fn relay_waits_for_the_active_peer_exchange() {
    let (a, mut b) = Fixture::pair();
    let mut c = Fixture::new("charlie");
    a.metadata(&a.id(), &[&a, &b, &c]);
    let base = a.publish("members.md");
    for receiver in [&b, &c] {
        git(
            &receiver.wiki(),
            &["fetch", a.wiki().to_str().unwrap(), MAIN],
        );
        git(&receiver.wiki(), &["reset", "--hard", "FETCH_HEAD"]);
    }
    let c_address = c.start_listener();
    b.register(&c, vec![c_address]);
    c.register(&b, vec![]);
    let b_address = b.start_listener();
    until_exchange(|| b.last_sync(&c).is_some());
    let busy = c.dial(&b, &b_address, &base, None);
    a.register(&b, vec![b_address]);
    let new = a.publish("while-busy.md");
    let mut a = a;
    let _client = a.start();
    until_exchange(|| b.last_sync(&a).is_some());
    assert_eq!(b.tip(MAIN), new);
    busy.finish();
    until_exchange(|| c.wiki().join("pages/while-busy.md").is_file() && c.tip(MAIN) == new);
}

#[test]
fn both_main_tips_are_sent_when_epoch_takeover_diverged() {
    let (mut former, mut current) = Fixture::pair();
    let superseded = former.publish("old-curator.md");
    current.set_curator(&current.id(), 2);
    let winner = current.publish("new-curator.md");
    let address = former.start_listener();
    current.register(&former, vec![address]);
    assert!(!krill_ide::git::sync::has_commit(&current.wiki(), &superseded).unwrap());
    let _client = current.start();
    until(|| current.last_sync(&former).is_some());
    let orphan = format!("refs/krill/orphans/{}/1", former.id());
    assert_eq!(former.tip(MAIN), winner);
    assert_eq!(former.tip(&orphan), superseded);
    assert!(krill_ide::git::sync::has_commit(&current.wiki(), &superseded).unwrap());
}

#[test]
fn legacy_name_reaches_peer_when_its_commit_is_already_present() {
    let (a, mut b) = Fixture::pair();
    let legacy = format!("refs/krill/legacy/{}", a.id());
    let initial = a.tip(MAIN);
    git(&a.wiki(), &["update-ref", &legacy, &initial]);
    let address = b.start_listener();
    a.register(&b, vec![address]);
    let mut a = a;
    let _client = a.start();
    until(|| b.try_tip(&legacy).as_deref() == Some(initial.as_str()));
}

#[test]
fn interrupted_transfer_leaves_no_partial_ref_or_temp_file() {
    let (sender, mut receiver) = Fixture::pair();
    let base = receiver.tip(MAIN);
    let new = sender.publish("received.md");
    let bundle = sender.bundle();
    let address = receiver.start_listener();
    let mut wire = sender.dial(&receiver, &address, &new, None);
    wire.control(&SyncControl::BundleStart {
        bytes: bundle.len() as u64,
    });
    wire.chunk(&bundle[..bundle.len() / 2]);
    let staging = receiver.wiki().join(".git/krill-incoming");
    until(|| fs::read_dir(&staging).is_ok_and(|mut entries| entries.next().is_some()));
    drop(wire);
    assert_pristine(&receiver, &base);
    let mut wire = sender.dial(&receiver, &address, &new, None);
    let mut checksum = String::new();
    for byte in Sha256::digest(&bundle) {
        write!(checksum, "{byte:02x}").unwrap();
    }
    wire.bundle(&bundle, checksum);
    assert!(matches!(wire.receive(), SyncControl::Done { accepted, .. } if accepted.len() == 1));
    until(|| receiver.tip(MAIN) == new);
}

#[test]
fn oversize_session_aborts_at_limit() {
    let (sender, mut receiver) = Fixture::pair();
    let base = receiver.tip(MAIN);
    let address = receiver.start_listener();
    let mut wire = sender.dial(&receiver, &address, &base, None);
    wire.control(&SyncControl::BundleStart {
        bytes: MAX_SYNC_SESSION_BYTES + 1,
    });
    assert!(matches!(wire.receive(), SyncControl::Error { .. }));
    assert_pristine(&receiver, &base);
}

#[test]
fn bundle_sha_mismatch_rejected() {
    let (sender, mut receiver) = Fixture::pair();
    let base = receiver.tip(MAIN);
    let new = sender.publish("rejected.md");
    let bundle = sender.bundle();
    let address = receiver.start_listener();
    let mut wire = sender.dial(&receiver, &address, &new, None);
    wire.bundle(&bundle, "00".repeat(32));
    assert!(matches!(wire.receive(), SyncControl::Error { .. }));
    assert_pristine(&receiver, &base);
}

#[test]
fn retry_only_while_something_to_send() {
    let (mut sender, mut receiver) = Fixture::pair();
    let address = receiver.start_listener();
    receiver.stop();
    sender.register(&receiver, vec![address]);
    let new = sender.publish("queued.md");
    let _client = sender.start();
    until(|| {
        sender
            .retry(&receiver)
            .is_some_and(|(retry, tried)| retry - tried == 30_000)
    });
    sender.stop();
    sender.make_retry_due(&receiver, 0);
    let _client = sender.start();
    until(|| {
        sender
            .retry(&receiver)
            .is_some_and(|(retry, tried)| retry - tried == 60_000)
    });
    let _client = receiver.start();
    sender.stop();
    sender.make_retry_due(&receiver, 0);
    let _client = sender.start();
    until(|| receiver.tip(MAIN) == new && sender.retry(&receiver).is_none());
}

#[test]
fn peer_back_after_long_sleep_syncs_on_next_retry() {
    let (mut sender, mut receiver) = Fixture::pair();
    let address = receiver.start_listener();
    receiver.stop();
    sender.register(&receiver, vec![address]);
    let new = sender.publish("sleep.md");
    let mut client = sender.start();
    until(|| sender.retry(&receiver).is_some());
    let _receiver = receiver.start();
    sender.make_retry_due(&receiver, 31 * 60_000);
    // Agenda writes rearm the same clock that dispatches due share retries.
    let _agenda = client.call(
        "bots.agenda_add",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id": "rearm-retry"},
            "title": "Wake retry clock", "starts_at": 0, "all_day": false, "reminders": []
        }),
    );
    until(|| receiver.tip(MAIN) == new && sender.retry(&receiver).is_none());
}

#[test]
fn pending_batch_hint_only_from_direct_curator_session() {
    let (curator, mut receiver) = Fixture::pair();
    let relay = Fixture::new("relay");
    receiver.register(&relay, vec![]);
    let address = receiver.start_listener();
    let base = receiver.tip(MAIN);
    curator.dial(&receiver, &address, &base, Some(37)).finish();
    until(|| receiver.hint(&curator) == Some(37));
    relay.dial(&receiver, &address, &base, Some(900)).finish();
    until(|| receiver.last_sync(&relay).is_some());
    assert_eq!(receiver.hint(&curator), Some(37));
    assert_eq!(receiver.hint(&relay), None);
}

fn assert_pristine(fixture: &Fixture, base: &str) {
    let staging = fixture.wiki().join(".git/krill-incoming");
    until(|| fs::read_dir(&staging).map_or(true, |mut entries| entries.next().is_none()));
    assert_eq!(fixture.tip(MAIN), base);
}

struct Fixture {
    root: PathBuf,
    paths: SessionPaths,
    name: String,
    identity: KeyPair,
    child: Option<Child>,
    process_timeout: Duration,
}

impl Fixture {
    fn restore_loopback_listener(&self) {
        fs::write(self.paths.remote_config(), "listen = \"127.0.0.1:0\"\n").unwrap();
    }

    fn new(name: &str) -> Self {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let root = PathBuf::from(format!("/tmp/k4e-{}-{n}", std::process::id()));
        let paths = SessionPaths::at(root.clone(), "default");
        fs::create_dir_all(&paths.root).unwrap();
        let identity = load_or_create_identity(&paths.remote_identity()).unwrap();
        let fixture = Self {
            root,
            paths,
            name: name.into(),
            identity,
            child: None,
            process_timeout: WAIT,
        };
        fs::create_dir_all(fixture.wiki()).unwrap();
        git(&fixture.wiki(), &["init", "-b", "main"]);
        fixture
    }

    fn pair() -> (Self, Self) {
        let a = Self::new("alpha");
        let b = Self::new("bravo");
        a.metadata(&a.id(), &[&a, &b]);
        let _commit = a.publish("base.md");
        git(&b.wiki(), &["fetch", a.wiki().to_str().unwrap(), MAIN]);
        git(&b.wiki(), &["reset", "--hard", "FETCH_HEAD"]);
        a.register(&b, vec![]);
        b.register(&a, vec![]);
        (a, b)
    }

    fn metadata(&self, curator: &str, participants: &[&Self]) {
        let internal = self.wiki().join(".krill");
        fs::create_dir_all(&internal).unwrap();
        let roster = HostsFile {
            hosts: participants
                .iter()
                .map(|host| HostEntry {
                    id: host.id(),
                    name: host.name.clone(),
                    public_key: URL_SAFE_NO_PAD.encode(host.identity.public),
                })
                .collect(),
        };
        fs::write(internal.join("hosts.toml"), roster.render().unwrap()).unwrap();
        self.set_curator(curator, 1);
    }

    fn set_curator(&self, curator: &str, epoch: u64) {
        let curator = CuratorFile {
            host: curator.into(),
            epoch,
        };
        fs::write(
            self.wiki().join(".krill/curator.toml"),
            curator.render().unwrap(),
        )
        .unwrap();
    }

    fn id(&self) -> String {
        Host::id_for(&self.identity.public)
    }

    fn wiki(&self) -> PathBuf {
        self.root.join("wiki")
    }

    fn publish(&self, page: &str) -> String {
        let pages = self.wiki().join("pages");
        fs::create_dir_all(&pages).unwrap();
        fs::write(pages.join(page), page).unwrap();
        git(&self.wiki(), &["add", "."]);
        git(
            &self.wiki(),
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "-m",
                page,
            ],
        );
        self.tip(MAIN)
    }

    fn start(&mut self) -> Client {
        self.start_configured(self.process_timeout, |_| {})
    }

    fn start_configured(
        &mut self,
        timeout: Duration,
        configure: impl FnOnce(&mut Command),
    ) -> Client {
        assert!(self.child.is_none());
        let mut command = Command::new(env!("CARGO_BIN_EXE_krill-daemon"));
        let _configured = command
            .args(["serve", "--build-id", "sync-fixture"])
            .env("KRILL_HOME", &self.root)
            .env("KRILL_SESSION", "default")
            .env("KRILL_WIKI_DIR", self.wiki())
            .env("KRILL_HOSTS_DIR", self.root.join("hosts"))
            .env("KRILL_BOTS_DIR", self.root.join("bots"));
        configure(&mut command);
        self.child = Some(command.spawn().unwrap());
        self.process_timeout = timeout;
        let mut socket = None;
        until_for(timeout, || {
            assert!(
                self.child.as_mut().unwrap().try_wait().unwrap().is_none(),
                "daemon stopped before listening"
            );
            socket = UnixStream::connect(&self.paths.core_sock).ok();
            socket.is_some()
        });
        let rpc_timeout = timeout.max(TIMEOUT);
        let mut client = fixture_client(socket.unwrap(), rpc_timeout);
        // The socket is bound before the server restores the shared wiki and accepts RPCs.
        client
            .stream
            .set_read_timeout(Some(rpc_timeout.max(Duration::from_mins(2))))
            .unwrap();
        let _hello = client.hello(PROTOCOL).unwrap();
        client.stream.set_read_timeout(Some(rpc_timeout)).unwrap();
        client
    }

    fn desktop(&self) -> Client {
        self.desktop_with_timeout(TIMEOUT)
    }

    fn desktop_with_timeout(&self, timeout: Duration) -> Client {
        let mut client =
            fixture_client(UnixStream::connect(&self.paths.core_sock).unwrap(), timeout);
        let _hello = client.call("hello", json!({
            "protocol": PROTOCOL, "build_id": "test-app", "methods": [], "client_kind": "desktop"
        }));
        client
    }

    fn assert_incrementally_indexed(&self, query: &str) {
        let index =
            krill_ai::wiki::search::SearchIndex::open(&self.paths.root.join("wiki-index.db"))
                .unwrap();
        assert_eq!(index.search(query, 5).unwrap().len(), 1);
    }

    fn start_listener(&mut self) -> String {
        self.restore_loopback_listener();
        let mut client = self.start();
        self.persist_listener(&mut client)
    }

    fn persist_listener(&self, client: &mut Client) -> String {
        let status = client.call(api::REMOTE_STATUS, json!({}));
        let address = status
            .get("listen")
            .and_then(serde_json::Value::as_str)
            .unwrap();
        fs::write(
            self.paths.remote_config(),
            format!(r#"listen = "{address}""#),
        )
        .unwrap();
        address.into()
    }

    fn stop(&mut self) {
        stop_fixture(self.child.take(), self.process_timeout);
    }

    fn register(&self, peer: &Self, addresses: Vec<String>) {
        Store::open(&self.paths.db())
            .unwrap()
            .upsert_host(&Host {
                id: peer.id(),
                name: peer.name.clone(),
                public_key: peer.identity.public,
                addresses,
                paired_at: 1,
                removed_at: None,
            })
            .unwrap();
    }

    fn retry(&self, peer: &Self) -> Option<(i64, i64)> {
        Store::open(&self.paths.db()).unwrap().tx(|tx| {
            Ok(tx.query_row("SELECT retry_at, last_try_at FROM host_sync WHERE host_id = ?1 AND retry_at IS NOT NULL",
                [&peer.id()], |row| Ok((row.get(0)?, row.get(1)?))).ok())
        }).unwrap()
    }

    fn make_retry_due(&self, peer: &Self, slept_ms: i64) {
        Store::open(&self.paths.db()).unwrap().write(|tx| {
            let _changed = tx.execute("UPDATE host_sync SET retry_at = 1, unreachable_since = unreachable_since - ?2 WHERE host_id = ?1",
                (peer.id(), slept_ms))?;
            Ok(())
        }).unwrap();
    }

    fn hint(&self, peer: &Self) -> Option<i64> {
        Store::open(&self.paths.db())
            .unwrap()
            .tx(|tx| {
                Ok(tx
                    .query_row(
                        "SELECT curator_pending_batch FROM host_sync WHERE host_id = ?1",
                        [&peer.id()],
                        |row| row.get(0),
                    )
                    .ok()
                    .flatten())
            })
            .unwrap()
    }

    fn last_sync(&self, peer: &Self) -> Option<i64> {
        Store::open(&self.paths.db())
            .unwrap()
            .tx(|tx| {
                Ok(tx
                    .query_row(
                        "SELECT last_ok_at FROM host_sync WHERE host_id = ?1",
                        [&peer.id()],
                        |row| row.get(0),
                    )
                    .ok()
                    .flatten())
            })
            .unwrap()
    }

    fn tip(&self, reference: &str) -> String {
        self.try_tip(reference).unwrap()
    }

    fn try_tip(&self, reference: &str) -> Option<String> {
        krill_ide::git::sync::rev_parse(&self.wiki(), reference).unwrap()
    }

    fn has_blob(&self, reference: &str, path: &str) -> bool {
        krill_ide::git::sync::read_blob(&self.wiki(), &self.tip(reference), path, 1024)
            .unwrap()
            .is_some()
    }

    fn bundle(&self) -> Vec<u8> {
        let file = self.root.join("offer.bundle");
        git(
            &self.wiki(),
            &["bundle", "create", file.to_str().unwrap(), MAIN],
        );
        fs::read(file).unwrap()
    }

    fn dial(
        &self,
        receiver: &Self,
        address: &str,
        commit: &str,
        pending_batch: Option<i64>,
    ) -> Wire {
        let started = Instant::now();
        loop {
            let mut wire = self.connect_wire(receiver, address);
            wire.control(&SyncControl::Hello(SyncHello {
                host_id: self.id(),
                refs: vec![RefTip {
                    name: MAIN.into(),
                    commit: commit.into(),
                }],
                pending_batch,
            }));
            match wire.receive() {
                SyncControl::Hello(_) => return wire,
                SyncControl::Error { code }
                    if code == "wiki_sync_busy" && started.elapsed() < WAIT =>
                {
                    thread::sleep(Duration::from_millis(25));
                }
                other => unreachable!("expected peer Hello, got {other:?}"),
            }
        }
    }

    fn connect_wire(&self, receiver: &Self, address: &str) -> Wire {
        let tcp = TcpStream::connect(address).unwrap();
        tcp.set_read_timeout(Some(WAIT)).unwrap();
        tcp.set_write_timeout(Some(WAIT)).unwrap();
        let (mut socket, _) = tungstenite::client(format!("ws://{address}/krill"), tcp).unwrap();
        let (noise, packet) = initiate(
            &receiver.identity.public,
            &self.identity,
            &Intro::ResumeHost,
        )
        .unwrap();
        socket.send(Message::Binary(packet.into())).unwrap();
        let response = socket.read().unwrap().into_data();
        let (secure, reply) = noise.finish(&response).unwrap();
        assert!(matches!(reply, IntroReply::HostAccepted { .. }));
        Wire { socket, secure }
    }
}

fn fixture_client(socket: UnixStream, timeout: Duration) -> Client {
    let client = Client::new(socket);
    client.stream.set_read_timeout(Some(timeout)).unwrap();
    client.stream.set_write_timeout(Some(timeout)).unwrap();
    client
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.stop();
        drop(fs::remove_dir_all(&self.root));
    }
}

struct Wire {
    socket: WebSocket<TcpStream>,
    secure: SecureChannel,
}

impl Wire {
    fn control(&mut self, value: &SyncControl) {
        self.send(FRAME_CONTROL, &serde_json::to_vec(value).unwrap());
    }

    fn chunk(&mut self, bytes: &[u8]) {
        self.send(FRAME_CHUNK, bytes);
    }

    fn send(&mut self, tag: u8, bytes: &[u8]) {
        let frame = [vec![tag], bytes.to_vec()].concat();
        for packet in self.secure.seal(&frame).unwrap() {
            self.socket.send(Message::Binary(packet.into())).unwrap();
        }
    }

    fn receive_frame(&mut self) -> Vec<u8> {
        let message = self.socket.read().unwrap();
        let Message::Binary(data) = message else {
            unreachable!("expected encrypted sync control, got {message:?}");
        };
        self.secure.open(&data).unwrap()
    }

    fn receive(&mut self) -> SyncControl {
        let frame = self.receive_frame();
        let Some((&FRAME_CONTROL, payload)) = frame.split_first() else {
            unreachable!("expected sync control frame tag");
        };
        serde_json::from_slice(payload).unwrap()
    }

    fn bundle(&mut self, bytes: &[u8], sha256: String) {
        self.control(&SyncControl::BundleStart {
            bytes: bytes.len() as u64,
        });
        self.chunk(bytes);
        self.control(&SyncControl::BundleEnd { sha256 });
    }

    fn finish(mut self) {
        self.control(&SyncControl::Nothing);
        assert!(matches!(self.receive(), SyncControl::Done { .. }));
        match self.receive() {
            SyncControl::Nothing => {}
            SyncControl::BundleStart { bytes } => self.drain_bundle(bytes),
            other => unreachable!("unexpected sync reply {other:?}"),
        }
        self.control(&SyncControl::Done {
            accepted: vec![],
            rejected: vec![],
        });
    }

    fn drain_bundle(&mut self, mut bytes: u64) {
        assert!(bytes <= MAX_SYNC_SESSION_BYTES);
        while bytes > 0 {
            let frame = self.receive_frame();
            let Some((&FRAME_CHUNK, payload)) = frame.split_first() else {
                unreachable!("expected a sync bundle chunk");
            };
            assert_ne!(payload.len(), 0);
            bytes = bytes.checked_sub(payload.len() as u64).unwrap();
        }
        assert!(matches!(self.receive(), SyncControl::BundleEnd { .. }));
    }
}

fn git(root: &Path, args: &[&str]) {
    let output = Command::new("git")
        .current_dir(root)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

#[track_caller]
fn until(ready: impl FnMut() -> bool) {
    until_for(WAIT, ready);
}

#[track_caller]
fn until_exchange(ready: impl FnMut() -> bool) {
    // Allow the first scheduled retry and the usual time to finish the exchange.
    until_for(Duration::from_secs(retry_after(None)) + WAIT, ready);
}

#[track_caller]
fn until_for(timeout: Duration, mut ready: impl FnMut() -> bool) {
    let start = Instant::now();
    while !ready() {
        assert!(
            start.elapsed() < timeout,
            "timed out waiting for synchronization after {timeout:?}"
        );
        thread::sleep(Duration::from_millis(25));
    }
}

#[path = "edits.rs"]
mod replica_edits;
