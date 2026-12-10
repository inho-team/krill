//! Shell environment snapshots for local language servers.

use std::fs::DirBuilder;
use std::io;
#[cfg(unix)]
use std::os::unix::fs::DirBuilderExt as _;
use std::path::Path;

use krill_protocol::lsp::ENV_KEYS;

use crate::agents::trust::edit_private;

pub(crate) fn save_if_changed(path: &Path, env: &[(String, String)]) -> io::Result<bool> {
    let selected = select(env);
    let snapshot = serde_json::to_string(&selected)?;
    let directory = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut builder = DirBuilder::new();
    let _options = builder.recursive(true);
    #[cfg(unix)]
    let _private = builder.mode(0o700);
    builder.create(directory)?;
    edit_private(path, |previous| {
        Ok((previous != snapshot).then(|| snapshot.clone()))
    })
}

pub(crate) fn select(env: &[(String, String)]) -> Vec<(&str, &str)> {
    let mut selected: Vec<_> = env
        .iter()
        .filter(|(key, _)| ENV_KEYS.contains(&key.as_str()))
        .map(|(key, value)| (key.as_str(), value.as_str()))
        .collect();
    selected.sort_unstable_by_key(|&(key, _)| key);
    selected
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::{env, fs};

    use krill_core::lsp::discover::load_shell_env;

    use super::save_if_changed;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let dir = env::temp_dir().join(format!("krill-shell-env-{}", uuid::Uuid::new_v4()));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }

        fn path(&self) -> PathBuf {
            self.0.join("shell-env.json")
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            drop(fs::remove_dir_all(&self.0));
        }
    }

    #[test]
    fn keeps_only_listed_keys() {
        let fixture = Fixture::new();
        let env = [
            ("PATH".into(), "/bin".into()),
            ("OPENAI_API_KEY".into(), "fixture-secret".into()),
        ];
        assert!(save_if_changed(&fixture.path(), &env).unwrap());
        assert_eq!(
            fs::read_to_string(fixture.path()).unwrap(),
            r#"[["PATH","/bin"]]"#
        );
    }

    #[test]
    fn unchanged_env_is_not_rewritten() {
        let fixture = Fixture::new();
        let env = [("PATH".into(), "/bin".into()), ("LANG".into(), "C".into())];
        assert!(save_if_changed(&fixture.path(), &env).unwrap());
        let modified = fs::metadata(fixture.path()).unwrap().modified().unwrap();
        let reverse = [env[1].clone(), env[0].clone()];
        assert!(!save_if_changed(&fixture.path(), &reverse).unwrap());
        assert_eq!(
            fs::metadata(fixture.path()).unwrap().modified().unwrap(),
            modified
        );
    }

    #[cfg(unix)]
    #[test]
    fn file_is_private() {
        use std::os::unix::fs::PermissionsExt as _;

        let fixture = Fixture::new();
        assert!(save_if_changed(&fixture.path(), &[]).unwrap());
        assert_eq!(
            fs::metadata(fixture.path()).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[cfg(unix)]
    #[test]
    fn new_snapshot_directory_is_private() {
        use std::os::unix::fs::PermissionsExt as _;

        let fixture = Fixture::new();
        let session = fixture.0.join("sessions/default");
        assert!(save_if_changed(&session.join("shell-env.json"), &[]).unwrap());
        assert_eq!(
            fs::metadata(&session).unwrap().permissions().mode() & 0o777,
            0o700
        );
    }

    #[test]
    fn daemon_reads_what_cli_wrote() {
        let fixture = Fixture::new();
        let env = [
            ("HOME".into(), "/personal/home".into()),
            ("PATH".into(), "/bin".into()),
        ];
        assert!(save_if_changed(&fixture.path(), &env).unwrap());
        assert_eq!(load_shell_env(&fixture.path()).unwrap(), Some(env.to_vec()));
    }
}
