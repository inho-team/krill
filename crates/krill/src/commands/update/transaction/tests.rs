use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

use super::{Install, Journal, Phase, Version, install};

struct Temp(PathBuf);

impl Temp {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("krill-up-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        Self(root)
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

#[test]
fn file_only_update_installs_without_a_candidate_daemon() {
    let temp = Temp::new();
    let install = Install::open(&temp.0).unwrap();
    let unpacked = install.stage.join("unpacked");
    fs::create_dir_all(&unpacked).unwrap();
    for binary in install::binary_names() {
        fs::write(install.dir.join(&binary), b"old").unwrap();
        fs::write(unpacked.join(binary), b"new").unwrap();
    }
    let version = Version::parse("99.0.0").unwrap();

    let applied = install.apply_unpacked(&unpacked, version, None).unwrap();

    assert!(!applied.daemon_restarted);
    for binary in install::binary_names() {
        assert_eq!(fs::read(install.dir.join(binary)).unwrap(), b"new");
    }
    assert!(!install.record.exists());
    assert!(!install.stage.exists());
}

#[test]
fn file_only_update_recovers_an_interrupted_replacement() {
    let temp = Temp::new();
    let install = Install::open(&temp.0).unwrap();
    for binary in install::binary_names() {
        fs::write(install.dir.join(binary), b"old").unwrap();
    }
    fs::create_dir(&install.stage).unwrap();
    let journal = Journal {
        phase: Phase::Applying,
        session: None,
        previous: None,
        probe: None,
        pending: None,
        helper: None,
        saved_binaries: install.keep_binaries().unwrap(),
        saved_state: BTreeSet::new(),
    };
    install.write(&journal).unwrap();
    let [first, _] = install::binary_names();
    let incoming = install.stage.join("incoming");
    fs::write(&incoming, b"new").unwrap();
    install::replace(&incoming, &install.dir.join(first)).unwrap();
    drop(install);

    let recovered = Install::open(&temp.0).unwrap();

    for binary in install::binary_names() {
        assert_eq!(fs::read(recovered.dir.join(binary)).unwrap(), b"old");
    }
    assert!(!recovered.record.exists());
    assert!(!recovered.stage.exists());
}

#[cfg(windows)]
#[test]
fn windows_update_skips_local_daemon_configuration() {
    assert!(super::super::local_daemon_options().unwrap().is_none());
}
