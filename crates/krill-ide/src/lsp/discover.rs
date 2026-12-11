//! Shell snapshots, toolchain paths, and server discovery.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::{env, fs, io};

use super::servers::ServerSpec;

/// Environment variables permitted in a shell snapshot.
pub use krill_protocol::lsp::ENV_KEYS;

/// Reads the shell snapshot and discards keys outside the allowlist.
///
/// # Errors
///
/// Returns an error if the snapshot exists but cannot be read or decoded.
pub fn load_shell_env(path: &Path) -> io::Result<Option<Vec<(String, String)>>> {
    match fs::read(path) {
        Ok(bytes) => {
            let mut env: Vec<(String, String)> = serde_json::from_slice(&bytes)?;
            env.retain(|(key, _)| ENV_KEYS.contains(&key.as_str()));
            Ok(Some(env))
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn env_value<'a>(env: &'a [(String, String)], key: &str) -> Option<&'a str> {
    env.iter()
        .find(|(name, _)| name == key)
        .map(|(_, value)| value.as_str())
}

/// Returns the configured PATH or the empty string.
pub fn path_var_of(env: &[(String, String)]) -> &str {
    env_value(env, "PATH").unwrap_or_default()
}

/// Lists existing executable directories used by common language toolchains.
pub fn toolchain_dirs(home: &Path, env: &[(String, String)]) -> Vec<PathBuf> {
    let cargo = env_value(env, "CARGO_HOME").map_or_else(|| home.join(".cargo"), PathBuf::from);
    let go = env_value(env, "GOPATH").map_or_else(
        || vec![home.join("go")],
        |paths| env::split_paths(paths).collect(),
    );
    let flutter = env_value(env, "FLUTTER_ROOT").map(|root| Path::new(root).join("bin"));
    std::iter::once(cargo.join("bin"))
        .chain(go.into_iter().map(|root| root.join("bin")))
        .chain([".dotnet/tools", ".local/bin", ".volta/bin", ".npm-global/bin"].map(|dir| home.join(dir)))
        .chain(flutter)
        .chain(["flutter/bin", "fvm/default/bin"].map(|dir| home.join(dir)))
        .chain([
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/Library/Developer/CommandLineTools/usr/bin",
            "/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/bin",
        ].map(PathBuf::from))
        .filter(|dir| dir.is_absolute() && dir.is_dir())
        .collect()
}

/// Merges the daemon environment with a shell snapshot and adds known toolchain directories to PATH.
pub fn child_env(
    snapshot: Option<&[(String, String)]>,
    daemon: &[(String, String)],
    home: &Path,
) -> Vec<(String, String)> {
    let mut merged: BTreeMap<_, _> = daemon.iter().cloned().collect();
    merged.extend(
        snapshot
            .into_iter()
            .flatten()
            .filter(|(key, _)| ENV_KEYS.contains(&key.as_str()))
            .cloned(),
    );
    let mut env: Vec<_> = merged.into_iter().collect();
    let original = path_var_of(&env);
    let mut dirs: Vec<_> = env::split_paths(original)
        .filter(|dir| !dir.as_os_str().is_empty())
        .collect();
    for dir in toolchain_dirs(home, &env) {
        if !dirs.contains(&dir) && env::join_paths([&dir]).is_ok() {
            dirs.push(dir);
        }
    }
    if let Ok(path) = env::join_paths(dirs) {
        env.retain(|(key, _)| key != "PATH");
        env.push(("PATH".into(), path.to_string_lossy().into_owned()));
    }
    env
}

/// Result of looking for a user-installed language server.
#[derive(Debug, Eq, PartialEq)]
pub enum Found {
    /// An executable and its arguments.
    Command {
        /// Command with an absolute executable path.
        argv: Vec<String>,
        /// Display name for the executable.
        name: String,
    },
    /// None of the configured candidates were executable.
    NotInstalled {
        /// Programs that were tried.
        tried: Vec<String>,
        /// Installation or configuration instructions.
        hint: String,
    },
}

/// Looks for the override or the first executable candidate on PATH.
pub fn find(spec: &ServerSpec, override_cmd: Option<&[String]>, path_var: &str) -> Found {
    if let Some(command) = override_cmd {
        return find_override(spec, command, path_var);
    }
    for candidate in spec.candidates {
        if let Some(path) = which(candidate.program, path_var) {
            return Found::Command {
                argv: std::iter::once(path.to_string_lossy().into_owned())
                    .chain(candidate.args.iter().map(|arg| (*arg).into()))
                    .collect(),
                name: candidate.name.into(),
            };
        }
    }
    Found::NotInstalled {
        tried: spec
            .candidates
            .iter()
            .map(|candidate| candidate.program.into())
            .collect(),
        hint: spec.install_hint.into(),
    }
}

fn find_override(spec: &ServerSpec, command: &[String], path_var: &str) -> Found {
    if let Some((program, args)) = command.split_first()
        && let Some(path) = which(program, path_var)
    {
        let name = path.file_name().map_or_else(
            || program.clone(),
            |name| name.to_string_lossy().into_owned(),
        );
        return Found::Command {
            argv: std::iter::once(path.to_string_lossy().into_owned())
                .chain(args.iter().cloned())
                .collect(),
            name,
        };
    }
    Found::NotInstalled {
        tried: command.first().cloned().into_iter().collect(),
        hint: format!(
            "config.toml [editor.lsp.{}] command를 확인하세요",
            spec.lang.id()
        ),
    }
}

/// Resolves an executable from an explicit path or PATH.
pub fn which(program: &str, path_var: &str) -> Option<PathBuf> {
    let path = Path::new(program);
    if path.components().count() > 1
        || program.contains('/')
        || (cfg!(windows) && program.contains('\\'))
    {
        return executable(path.to_path_buf());
    }
    env::split_paths(path_var)
        .filter(|dir| !dir.as_os_str().is_empty())
        .find_map(|dir| executable(dir.join(path)))
}

fn executable(path: PathBuf) -> Option<PathBuf> {
    let meta = fs::metadata(&path).ok()?;
    if !meta.is_file() {
        return None;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        if meta.permissions().mode() & 0o111 == 0 {
            return None;
        }
    }
    std::path::absolute(path).ok()
}

#[cfg(test)]
mod tests {
    use std::fs;

    use krill_protocol::lsp::Lang;

    use super::{Found, child_env, find, load_shell_env, path_var_of};
    use crate::lsp::{servers::spec, tests::TempDir};

    #[cfg(unix)]
    fn executable(path: &std::path::Path) {
        use std::os::unix::fs::PermissionsExt as _;
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "").unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn falls_back_to_second_candidate() {
        let bin = TempDir::new();
        let program = bin.0.join("typescript-language-server");
        executable(&program);
        let Found::Command { argv, name } =
            find(spec(Lang::Javascript), None, bin.0.to_str().unwrap())
        else {
            panic!()
        };
        assert_eq!(argv, [program.to_string_lossy(), "--stdio".into()]);
        assert_eq!(name, "typescript-language-server");
    }

    #[test]
    #[cfg(unix)]
    fn override_name_is_executable_file_name() {
        let bin = TempDir::new();
        let program = bin.0.join("my-ra");
        executable(&program);
        let cmd = [program.to_string_lossy().into_owned(), "--x".into()];
        assert_eq!(
            find(spec(Lang::Rust), Some(&cmd), ""),
            Found::Command {
                argv: cmd.to_vec(),
                name: "my-ra".into()
            }
        );
    }

    #[test]
    fn not_installed_reports_tried_and_hint() {
        let Found::NotInstalled { tried, hint } = find(spec(Lang::Python), None, "") else {
            panic!()
        };
        assert_eq!(tried, ["basedpyright-langserver", "pyright-langserver"]);
        assert_eq!(hint, "pipx install basedpyright");
    }

    #[test]
    #[cfg(unix)]
    fn finds_server_in_toolchain_dir_without_path() {
        let home = TempDir::new();
        let program = home.0.join(".cargo/bin/rust-analyzer");
        executable(&program);
        let env = child_env(None, &[("PATH".into(), "/usr/bin:/bin".into())], &home.0);
        let Found::Command { argv, .. } = find(spec(Lang::Rust), None, path_var_of(&env)) else {
            panic!()
        };
        assert_eq!(std::path::Path::new(&argv[0]), program);
    }

    #[test]
    fn snapshot_path_wins() {
        let home = TempDir::new();
        let env = child_env(
            Some(&[("PATH".into(), "/snap/bin".into())]),
            &[("PATH".into(), "/daemon/bin".into())],
            &home.0,
        );
        let mut paths = std::env::split_paths(path_var_of(&env));
        assert_eq!(paths.next(), Some("/snap/bin".into()));
        assert!(!paths.any(|path| path == std::path::Path::new("/daemon/bin")));
    }

    #[test]
    #[cfg(unix)]
    fn override_command_is_used_alone() {
        let bin = TempDir::new();
        executable(&bin.0.join("rust-analyzer"));
        let cmd = [bin.0.join("missing").to_string_lossy().into_owned()];
        assert!(matches!(
            find(spec(Lang::Rust), Some(&cmd), bin.0.to_str().unwrap()),
            Found::NotInstalled { .. }
        ));
    }

    #[test]
    #[cfg(unix)]
    fn non_executable_file_is_ignored() {
        let bin = TempDir::new();
        fs::write(bin.0.join("rust-analyzer"), "").unwrap();
        assert!(matches!(
            find(spec(Lang::Rust), None, bin.0.to_str().unwrap()),
            Found::NotInstalled { .. }
        ));
    }

    #[test]
    fn shell_env_drops_unlisted_keys() {
        let dir = TempDir::new();
        let file = dir.0.join("env.json");
        fs::write(&file, r#"[["PATH","/bin"],["GITHUB_TOKEN","sensitive"]]"#).unwrap();
        assert_eq!(
            load_shell_env(&file).unwrap(),
            Some(vec![("PATH".into(), "/bin".into())])
        );
    }
}
