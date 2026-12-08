use std::fs::File;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::{env, fs, path};

use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::{command_hook, write_atomically};
use crate::commands::Error;
use crate::platform;

const HOME_NAME: &str = "codex-home";
const LOGIN_REQUIRED: &str = "Codex에 먼저 로그인하세요: `codex login`";

#[derive(Deserialize)]
struct AuthConfig {
    cli_auth_credentials_store: Option<toml::Spanned<String>>,
}

pub(super) fn prepare_home(agents: &Path) -> Result<PathBuf, Error> {
    let source = source_home(agents)?;
    match auth_store(&source)?.as_deref() {
        Some(mode @ ("keyring" | "auto")) => {
            return Err(Error::usage(format!(
                "Codex 인증 저장 방식 `{mode}`은(는) 원본 홈의 키링을 사용하므로 Krill 전용 홈에서 공유할 수 없습니다. 파일 저장 방식(`cli_auth_credentials_store = \"file\"`)으로 Codex에 로그인하세요"
            )));
        }
        Some("ephemeral") => return Err(Error::usage(LOGIN_REQUIRED)),
        _ => {}
    }
    let auth = source.join("auth.json");
    match fs::metadata(&auth) {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => return Err(Error::usage(LOGIN_REQUIRED)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Err(Error::usage(LOGIN_REQUIRED));
        }
        Err(error) => return Err(error.into()),
    }
    link_login(agents, &auth)
}

fn source_home(agents: &Path) -> Result<PathBuf, Error> {
    if let Some(home) = env::var_os("CODEX_HOME").filter(|home| !home.is_empty()) {
        let home = path::absolute(home)?;
        if !is_private_home(agents, &home) {
            let resolved = canonical_source(&home)?;
            if !is_private_home(agents, &resolved) {
                return Ok(resolved);
            }
        }
    }
    let home = env::home_dir().ok_or_else(|| Error::failure("사용자 홈을 확인할 수 없습니다"))?;
    let resolved = canonical_source(&home.join(".codex"))?;
    if is_private_home(agents, &resolved) {
        return Err(Error::usage(LOGIN_REQUIRED));
    }
    Ok(resolved)
}

fn canonical_source(home: &Path) -> Result<PathBuf, Error> {
    match home.canonicalize() {
        Ok(path) if path.is_dir() => Ok(path),
        Ok(_) => Err(Error::usage(LOGIN_REQUIRED)),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Err(Error::usage(LOGIN_REQUIRED)),
        Err(err) => Err(err.into()),
    }
}

fn is_private_home(agents: &Path, home: &Path) -> bool {
    let (Some(parent), Some(name)) = (home.parent(), home.file_name().and_then(|n| n.to_str()))
    else {
        return false;
    };
    let is_slot = name == HOME_NAME
        || name
            .strip_prefix("codex-home-")
            .is_some_and(|slot| slot.parse::<u64>().is_ok());
    is_slot && (parent == agents || agents.canonicalize().is_ok_and(|root| root == parent))
}

fn link_login(agents: &Path, auth: &Path) -> Result<PathBuf, Error> {
    fs::create_dir_all(agents)?;
    // Keep existing files and links in place. A running Codex can refresh using its
    // link later, so repointing that link could send a refresh to another account.
    for slot in 0_u64.. {
        let name = if slot == 0 {
            HOME_NAME.to_owned()
        } else {
            format!("{HOME_NAME}-{slot}")
        };
        let home = agents.join(name);
        match fs::create_dir(&home) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                if !fs::symlink_metadata(&home)?.is_dir() {
                    continue;
                }
            }
            Err(error) => return Err(error.into()),
        }
        let dest = home.join("auth.json");
        match platform::link_codex_auth(auth, &dest) {
            Ok(()) => return Ok(home),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
                if fs::read_link(dest).is_ok_and(|target| target == auth) {
                    return Ok(home);
                }
            }
            Err(error) => return Err(error.into()),
        }
    }
    Err(Error::failure("Krill 전용 Codex 홈을 만들 수 없습니다"))
}

fn auth_store(home: &Path) -> Result<Option<String>, Error> {
    let config = match fs::read_to_string(home.join("config.toml")) {
        Ok(config) => config,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    Ok(auth_config(&config)?.map(toml::Spanned::into_inner))
}

fn auth_config(config: &str) -> Result<Option<toml::Spanned<String>>, Error> {
    let parsed: AuthConfig = toml::from_str(config)
        .map_err(|_| Error::failure("Codex 홈의 config.toml을 읽을 수 없습니다"))?;
    Ok(parsed.cli_auth_credentials_store)
}

pub(super) fn ensure_file_auth(home: &Path) -> Result<(), Error> {
    let path = home.join("config.toml");
    let mut config = String::new();
    let permissions = match File::open(&path) {
        Ok(mut file) => {
            let _bytes = file.read_to_string(&mut config)?;
            Some(file.metadata()?.permissions())
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    match auth_config(&config)? {
        Some(value) if value.get_ref() == "file" => return Ok(()),
        Some(value) => config.replace_range(value.span(), "\"file\""),
        None => config.insert_str(0, "cli_auth_credentials_store = \"file\"\n"),
    }
    write_atomically(&path, |file| {
        if let Some(permissions) = permissions {
            file.set_permissions(permissions)?;
        }
        file.write_all(config.as_bytes())
    })?;
    Ok(())
}

pub(super) fn hooks_json(krill_exe: &Path) -> Value {
    let hooks: Map<_, _> = [
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "SubagentStart",
        "PermissionRequest",
        "Stop",
        "Interrupt",
        "SessionStart",
    ]
    .into_iter()
    .map(|event| {
        let command = command_hook(krill_exe, &format!("{event} --agent codex"));
        (event.into(), json!([{"hooks": [command]}]))
    })
    .collect();
    json!({"hooks": hooks})
}
