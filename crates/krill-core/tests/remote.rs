//! Persistence tests for device registration and pairing offers.
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use krill_core::remote::{Device, Redeem, load_or_create_identity};
use krill_core::store::Store;
use krill_protocol::remote::OFFER_TTL_SECS;

const NOW: u64 = 1000;
const SECRET: [u8; 32] = [37; 32];
const KEY: [u8; 32] = [13; 32];

#[test]
fn identity_is_created_once_with_private_mode() {
    let scratch = Scratch::new();
    let path = scratch.0.join("remote/identity");
    let first = load_or_create_identity(&path).unwrap();
    let second = load_or_create_identity(&path).unwrap();
    assert!(first.public == second.public && first.private == second.private);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = |path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(path.as_path()), 0o600);
        assert_eq!(mode(path.parent().unwrap()), 0o700);
    }
}

#[test]
fn offer_redeems_once() {
    let dir = Scratch::new();
    let store = dir.store();
    assert_eq!(
        store.create_offer(&SECRET, NOW).unwrap(),
        NOW + OFFER_TTL_SECS
    );
    let device = pair(&store, &SECRET);
    assert_eq!(store.device_by_key(&KEY).unwrap().unwrap().id, device.id);
    assert!(matches!(
        store.redeem_offer(&SECRET, &[3; 32], "other phone", NOW),
        Ok(Redeem::Rejected("used"))
    ));
}

#[test]
fn retrying_used_offer_keeps_the_original_device_without_reactivating_it() {
    let dir = Scratch::new();
    let store = dir.store();
    let expires = store.create_offer(&SECRET, NOW).unwrap();
    let original = pair(&store, &SECRET);
    drop(store);
    let store = dir.store();
    let Redeem::Paired(retry) = store
        .redeem_offer(&SECRET, &KEY, "new name", expires + 1)
        .unwrap()
    else {
        unreachable!("the original device can retry registration");
    };
    assert_eq!(retry.id, original.id);
    assert_eq!(retry.name, original.name);
    assert_eq!(store.devices().unwrap().len(), 1);
    assert!(store.revoke_device(&retry.id, expires + 2).unwrap());
    assert!(matches!(
        store.redeem_offer(&SECRET, &KEY, "phone", expires + 3),
        Ok(Redeem::Rejected("used"))
    ));
    assert!(store.device_by_key(&KEY).unwrap().is_none());
}

#[test]
fn offer_expires() {
    let dir = Scratch::new();
    let store = dir.store();
    let expires = store.create_offer(&SECRET, NOW).unwrap();
    assert!(matches!(
        store.redeem_offer(&SECRET, &KEY, "phone", expires + 1),
        Ok(Redeem::Rejected("expired"))
    ));
}

#[test]
fn same_key_repairs_to_same_device() {
    let dir = Scratch::new();
    let store = dir.store();
    let _expires = store.create_offer(&SECRET, NOW).unwrap();
    let first = pair(&store, &SECRET);
    assert!(store.revoke_device(&first.id, NOW + 1).unwrap());
    let secret = [6; 32];
    let _expires = store.create_offer(&secret, NOW).unwrap();
    let second = pair(&store, &secret);
    assert_eq!(first.id, second.id);
    assert_eq!(store.devices().unwrap().len(), 1);
    assert_eq!(store.device_by_key(&KEY).unwrap().unwrap().id, first.id);
}

#[test]
fn revoked_device_is_not_found() {
    let dir = Scratch::new();
    let store = dir.store();
    let _expires = store.create_offer(&SECRET, NOW).unwrap();
    let device = pair(&store, &SECRET);
    assert!(store.revoke_device(&device.id, NOW + 1).unwrap());
    assert!(store.device_by_key(&KEY).unwrap().is_none());
}

#[test]
fn host_offer_role_is_checked_before_device_registration() {
    let dir = Scratch::new();
    let mut store = dir.store();
    let _expiry = store.create_offer(&SECRET, NOW).unwrap();
    store
        .write(|tx| {
            let _rows = tx.execute("UPDATE pair_offers SET role = 'host'", [])?;
            Ok(())
        })
        .unwrap();
    assert!(matches!(
        store.redeem_offer(&SECRET, &KEY, "phone", NOW),
        Ok(Redeem::Rejected("host_offer_role"))
    ));
    assert!(store.devices().unwrap().is_empty());
}

fn pair(store: &Store, secret: &[u8; 32]) -> Device {
    let Redeem::Paired(device) = store.redeem_offer(secret, &KEY, "phone", NOW).unwrap() else {
        unreachable!("offer should pair")
    };
    device
}

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("krill-remote-store-{}-{id}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }

    fn store(&self) -> Store {
        Store::open(&self.0.join("krill.db")).unwrap()
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}
