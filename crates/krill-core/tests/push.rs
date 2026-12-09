//! Persistent push signing keys and device handles.
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{Signature, VerifyingKey};
use krill_core::push::load_or_create_push_key;
use krill_core::remote::{Device, Redeem};
use krill_core::store::Store;
use krill_protocol::paths::SessionPaths;

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let next = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("krill-push-core-{}-{next}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

#[test]
fn push_key_persists_with_private_mode() {
    let scratch = Scratch::new();
    let paths = SessionPaths::at(scratch.0.clone(), "push");
    let path = paths.remote_push_key();
    assert_eq!(path, paths.root.join("remote/push_key"));
    let first = load_or_create_push_key(&path).unwrap();
    let second = load_or_create_push_key(&path).unwrap();
    assert_eq!(first.public_b64(), second.public_b64());
    let metadata = fs::metadata(path).unwrap();
    assert_eq!(metadata.len(), 32);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(metadata.permissions().mode() & 0o777, 0o600);
    }
}

#[test]
fn signature_verifies_with_public_key() {
    let scratch = Scratch::new();
    let key = load_or_create_push_key(&scratch.0.join("push_key")).unwrap();
    let signed = key.sign_request(42, &[0; 16], b"abc");
    let public = URL_SAFE_NO_PAD.decode(key.public_b64()).unwrap();
    let public = VerifyingKey::from_bytes(&public.try_into().unwrap()).unwrap();
    let signature = Signature::from_slice(&URL_SAFE_NO_PAD.decode(signed).unwrap()).unwrap();
    let message = concat!(
        "krill-push-v1\n42\nAAAAAAAAAAAAAAAAAAAAAA\n",
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
    public
        .verify_strict(message.as_bytes(), &signature)
        .unwrap();
}

#[test]
fn signature_matches_gateway_vector() {
    let scratch = Scratch::new();
    let path = scratch.0.join("push_key");
    fs::write(&path, [7; 32]).unwrap();
    let key = load_or_create_push_key(&path).unwrap();
    let body = br#"{"handle":"AAAAAAAAAAAAAAAAAAAAAA","kind":"blocked","term":"term_1"}"#;
    assert_eq!(
        key.sign_request(1_700_000_000, &[9; 16], body),
        "pDewFM9zWJ-AuZQcp9wljnX1Lt0vzZ_ajli87skh4uGOpsdX1KxjMBUhS2DSvCsXRVNprbvJW3DTsl5PHUNwDA",
    );
}

fn pair(store: &Store, secret: &[u8; 32]) -> Device {
    let _expires = store.create_offer(secret, 100).unwrap();
    let Redeem::Paired(device) = store.redeem_offer(secret, &[13; 32], "phone", 100).unwrap()
    else {
        unreachable!("offer should pair");
    };
    device
}

#[test]
fn handle_set_and_cleared() {
    let scratch = Scratch::new();
    let db = scratch.0.join("krill.db");
    let store = Store::open(&db).unwrap();
    let device = pair(&store, &[1; 32]);
    assert!(device.push_handle.is_none());
    assert!(
        !store
            .set_push_handle("missing", Some("push-handle"))
            .unwrap()
    );
    assert!(
        store
            .set_push_handle(&device.id, Some("push-handle"))
            .unwrap()
    );
    drop(store);

    let store = Store::open(&db).unwrap();
    assert_eq!(
        store.push_handles().unwrap(),
        [(device.id.clone(), "push-handle".to_owned())]
    );
    assert_eq!(
        store
            .device_by_key(&device.public_key)
            .unwrap()
            .unwrap()
            .push_handle
            .as_deref(),
        Some("push-handle")
    );
    assert!(store.set_push_handle(&device.id, None).unwrap());
    assert!(store.push_handles().unwrap().is_empty());
}

#[test]
fn revoked_device_handle_not_listed() {
    let scratch = Scratch::new();
    let store = Store::open(&scratch.0.join("krill.db")).unwrap();
    let device = pair(&store, &[1; 32]);
    assert!(
        store
            .set_push_handle(&device.id, Some("push-handle"))
            .unwrap()
    );
    assert!(store.revoke_device(&device.id, 101).unwrap());
    assert!(store.push_handles().unwrap().is_empty());
    assert!(!store.set_push_handle(&device.id, Some("stale")).unwrap());
    let paired = pair(&store, &[2; 32]);
    assert_eq!(paired.id, device.id);
    assert!(paired.push_handle.is_none());
}
