use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU32, Ordering};
use std::{env, fs, thread};

use super::{claude, codex};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TestHome(PathBuf);

impl Drop for TestHome {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

fn isolated(test: &str, body: impl FnOnce(&Path)) {
    if let Some(home) = env::var_os("KRILL_TRUST_TEST_HOME") {
        body(Path::new(&home));
        return;
    }
    let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
    let home =
        TestHome(env::temp_dir().join(format!("krill-trust-{}-{sequence}", std::process::id())));
    fs::create_dir(&home.0).expect("test home");
    let output = Command::new(env::current_exe().expect("test binary"))
        .args([
            "--exact",
            &format!("agents::trust::tests::{test}"),
            "--nocapture",
        ])
        .env("HOME", &home.0)
        .env("USERPROFILE", &home.0)
        .env("KRILL_TRUST_TEST_HOME", &home.0)
        .output()
        .expect("isolated trust test");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&[output.stdout, output.stderr].concat())
    );
}

#[test]
fn codex_hook_approval_preserves_other_tables_and_is_idempotent() {
    isolated(
        "codex_hook_approval_preserves_other_tables_and_is_idempotent",
        |home| {
            let config = home.join("config.toml");
            let unrelated = concat!(
                "# Keep CLI preferences and other approvals.\n",
                "[projects.\"/work\"]\ntrust_level = 'trusted'\n",
                "[hooks.state.\"/work/.codex/hooks.json:stop:0:0\"]\n",
                "trusted_hash = 'sha256:other'\nenabled = false\n",
            );
            let key = "/private/krill/hooks.json:stop:0:0";
            let old = format!(
                "{unrelated}[hooks.state.\"{key}\"]\ntrusted_hash = 'sha256:old'\nenabled = false\n"
            );
            fs::write(&config, old).expect("Codex configuration");
            let approvals = [
                (key.into(), "sha256:current".into()),
                (
                    "/private/krill/hooks.json:interrupt:0:0".into(),
                    "sha256:added".into(),
                ),
            ];
            assert!(super::codex_hooks(home, &approvals).expect("hook trust update"));
            let updated = fs::read_to_string(&config).expect("updated configuration");
            assert!(updated.starts_with(unrelated));
            let config_doc: toml::Value = toml::from_str(&updated).expect("valid TOML");
            let state = &config_doc["hooks"]["state"];
            assert_eq!(state[key]["trusted_hash"].as_str(), Some("sha256:current"));
            assert_eq!(state[key]["enabled"].as_bool(), Some(false));
            assert_eq!(
                state["/private/krill/hooks.json:interrupt:0:0"]["trusted_hash"].as_str(),
                Some("sha256:added")
            );
            assert!(!super::codex_hooks(home, &approvals).expect("unchanged hook approvals"));
            assert_eq!(
                fs::read_to_string(config).expect("unchanged configuration"),
                updated
            );
        },
    );
}

#[test]
fn claude_trust_preserves_other_keys() {
    isolated("claude_trust_preserves_other_keys", |home| {
        let project = home.join("one");
        let file = home.join(".claude.json");
        let key = serde_json::to_string(project.to_str().expect("test path")).expect("JSON key");
        let original = format!(
            "  {{\n  \"number\":1.2300e+094,\"large\":9007199254740993,\n  \"projects\":{{{key}:{{\"hasTrustDialogAccepted\" : false,\"note\":\"\\u0061\"}},\"other\":{{\"hasTrustDialogAccepted\" : false}}}},\n  \"custom\":{{\"order\":[2,1],\"precise\":-0.000}}\n}}\n"
        );
        fs::write(&file, &original).expect("Claude configuration");
        #[cfg(unix)]
        set_mode(&file);
        assert!(claude(&project).expect("Claude trust update"));
        let expected = original.replacen(
            "\"hasTrustDialogAccepted\" : false",
            "\"hasTrustDialogAccepted\" : true",
            1,
        );
        assert_eq!(
            fs::read_to_string(&file).expect("edited configuration"),
            expected
        );
        assert!(!claude(&project).expect("idempotent edit"));
        #[cfg(unix)]
        check_mode(&file);
    });
}

#[cfg(unix)]
fn set_mode(path: &Path) {
    use std::os::unix::fs::PermissionsExt;

    fs::set_permissions(path, fs::Permissions::from_mode(0o640)).expect("custom settings mode");
}

#[cfg(unix)]
fn check_mode(path: &Path) {
    use std::os::unix::fs::PermissionsExt;

    assert_eq!(
        fs::metadata(path).expect("file mode").permissions().mode() & 0o777,
        0o640
    );
}

#[test]
fn claude_trust_skips_a_missing_file_and_merges_concurrent_projects() {
    isolated(
        "claude_trust_skips_a_missing_file_and_merges_concurrent_projects",
        |home| {
            let file = home.join(".claude.json");
            assert!(!claude(&home.join("one")).expect("skip"));
            assert!(!file.exists());
            fs::write(&file, "{\"launches\":3}").expect("existing Claude JSON");
            thread::scope(|scope| {
                let one = scope.spawn(|| claude(&home.join("one")));
                let two = scope.spawn(|| claude(&home.join("two")));
                assert!(one.join().expect("first edit").expect("first project"));
                assert!(two.join().expect("second edit").expect("second project"));
            });
            let after: serde_json::Value =
                serde_json::from_slice(&fs::read(file).expect("settings")).expect("settings JSON");
            let projects = after
                .get("projects")
                .and_then(serde_json::Value::as_object)
                .expect("projects");
            assert_eq!(projects.len(), 2);
            assert_eq!(
                after.get("launches").and_then(serde_json::Value::as_u64),
                Some(3)
            );
        },
    );
}

#[test]
fn codex_trust_is_idempotent_and_preserves_existing_project_tables() {
    isolated(
        "codex_trust_is_idempotent_and_preserves_existing_project_tables",
        |home| {
            let private = home.join("codex-home");
            fs::create_dir(&private).expect("private Codex home");
            let config = private.join("config.toml");
            let project = home.join("project name");
            let other = home.join("other");
            let key = serde_json::to_string(other.to_str().expect("test path")).expect("key");
            let original = format!(
                "# Comment\r\nmodel = \"foo\"\r\n[projects.{key}]\r\ntrust_level = \"untrusted\""
            );
            fs::write(&config, &original).expect("Codex configuration");
            assert!(!codex(&private, &other).expect("existing project"));
            assert!(codex(&private, &project).expect("new trust"));
            let updated = fs::read_to_string(&config).expect("updated Codex config");
            assert!(updated.starts_with(&original));
            assert!(updated.ends_with("trust_level = \"trusted\"\r\n"));
            assert!(!codex(&private, &project).expect("repeated update"));
            assert_eq!(
                fs::read_to_string(config).expect("identical config"),
                updated
            );
        },
    );
}

#[test]
fn edit_retries_after_a_concurrent_writer() {
    let dir = env::temp_dir().join(format!("krill-trust-retry-{}", std::process::id()));
    fs::create_dir_all(&dir).expect("test dir");
    let home = TestHome(dir);
    let file = home.0.join("settings.json");
    fs::write(&file, "a").expect("seed");
    let calls = std::cell::Cell::new(0);
    let changed = super::atomic::edit(&file, false, |text| {
        calls.set(calls.get() + 1);
        if calls.get() == 1 {
            // Simulates another program saving between Krill's read and rename.
            fs::write(&file, "b").expect("concurrent write");
        }
        Ok(Some(format!("{text}+krill")))
    })
    .expect("edit succeeds on retry");
    assert!(changed);
    assert_eq!(calls.get(), 2);
    assert_eq!(fs::read_to_string(&file).expect("read"), "b+krill");
}
