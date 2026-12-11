//! User configuration scoped to language servers.

use std::{collections::BTreeMap, fmt, fs, io, path::Path, time::Duration};

use krill_protocol::lsp::Lang;
use serde::Deserialize;
use serde_json::Value;

/// Language server limits and overrides.
pub struct EditorConfig {
    /// Configured limit on running servers.
    pub max_servers: usize,
    /// Configured idle duration.
    pub idle: Duration,
    /// Overrides by language ID.
    pub langs: BTreeMap<Lang, LangConfig>,
}

/// Overrides for a single language server.
#[derive(Deserialize)]
pub struct LangConfig {
    /// Complete command line.
    pub command: Option<Vec<String>>,
    /// Settings provided to the server.
    pub settings: Option<Value>,
    /// Initialization options provided to the server.
    pub init_options: Option<Value>,
}

/// A failure to read or interpret editor configuration.
#[derive(Debug)]
pub enum ConfigError {
    /// The configuration file could not be read.
    Io(io::Error),
    /// The configuration had invalid syntax or values.
    Invalid(String),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => error.fmt(formatter),
            Self::Invalid(message) => formatter.write_str(message),
        }
    }
}

impl std::error::Error for ConfigError {}

#[derive(Default, Deserialize)]
#[serde(default)]
struct UserConfig {
    editor: EditorSection,
}

#[derive(Deserialize)]
#[serde(default)]
struct EditorSection {
    lsp_max_servers: usize,
    lsp_idle_minutes: u64,
    lsp: BTreeMap<String, LangConfig>,
}

impl Default for EditorSection {
    fn default() -> Self {
        Self {
            lsp_max_servers: 3,
            lsp_idle_minutes: 10,
            lsp: BTreeMap::new(),
        }
    }
}

/// Loads the editor's language server configuration, using defaults if the file is absent.
///
/// # Errors
///
/// Returns an error for an unreadable file or invalid settings.
pub fn load(path: Option<&Path>) -> Result<EditorConfig, ConfigError> {
    let text = match path.map(fs::read_to_string).transpose() {
        Ok(text) => text.unwrap_or_default(),
        Err(error) if error.kind() == io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(ConfigError::Io(error)),
    };
    parse(&text)
}

fn parse(text: &str) -> Result<EditorConfig, ConfigError> {
    let UserConfig { editor } =
        toml::from_str(text).map_err(|error| ConfigError::Invalid(error.to_string()))?;
    if !(1..=8).contains(&editor.lsp_max_servers) {
        return Err(ConfigError::Invalid(
            "lsp_max_servers must be in 1..=8".into(),
        ));
    }
    if !(1..=1440).contains(&editor.lsp_idle_minutes) {
        return Err(ConfigError::Invalid(
            "lsp_idle_minutes must be in 1..=1440".into(),
        ));
    }
    let langs = editor
        .lsp
        .into_iter()
        .map(parse_language)
        .collect::<Result<_, _>>()?;
    Ok(EditorConfig {
        max_servers: editor.lsp_max_servers,
        idle: Duration::from_mins(editor.lsp_idle_minutes),
        langs,
    })
}

fn parse_language((id, config): (String, LangConfig)) -> Result<(Lang, LangConfig), ConfigError> {
    let lang = id
        .parse()
        .map_err(|()| ConfigError::Invalid(format!("unknown editor language {id}")))?;
    if let Some(command) = &config.command
        && command.first().is_none_or(String::is_empty)
    {
        return Err(ConfigError::Invalid(format!(
            "editor.lsp.{id}.command must name a program"
        )));
    }
    if config
        .settings
        .as_ref()
        .is_some_and(|value| !value.is_object())
        || config
            .init_options
            .as_ref()
            .is_some_and(|value| !value.is_object())
    {
        return Err(ConfigError::Invalid(format!(
            "editor.lsp.{id} settings and init_options must be tables"
        )));
    }
    Ok((lang, config))
}

/// Returns the full settings or the value at a dot-separated configuration section.
pub fn configuration_item(settings: Option<&Value>, section: Option<&str>) -> Value {
    let selected = match section {
        Some(section) => {
            settings.and_then(|settings| section.split('.').try_fold(settings, Value::get))
        }
        None => settings,
    };
    selected.cloned().unwrap_or(Value::Null)
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use krill_protocol::lsp::Lang;
    use serde_json::json;

    use super::{ConfigError, configuration_item, load, parse};

    #[test]
    fn config_defaults_without_file() {
        let config = load(None).unwrap();
        assert_eq!(config.max_servers, 3);
        assert_eq!(config.idle, Duration::from_mins(10));
    }

    #[test]
    fn config_rejects_out_of_range() {
        for text in [
            "lsp_max_servers = 0",
            "lsp_max_servers = 9",
            "lsp_idle_minutes = 0",
            "lsp_idle_minutes = 1441",
            "lsp_max_servers = -1",
        ] {
            assert!(matches!(
                parse(&format!("[editor]\n{text}")),
                Err(ConfigError::Invalid(_))
            ));
        }
        assert!(parse("[editor.lsp.invalid]\ncommand = ['server']").is_err());
        assert!(parse("[editor.lsp.rust]\ncommand = []").is_err());
    }

    #[test]
    fn config_reads_lang_command_and_settings() {
        let config = parse(
            r#"
[user]
unrelated = true

[editor]
lsp_max_servers = 2

[editor.lsp.rust]
command = ["some-ra", "--flag"]
settings = { check = { command = "clippy" } }
init_options = { feature = true }
"#,
        )
        .unwrap();
        assert_eq!(config.max_servers, 2);
        let rust = &config.langs[&Lang::Rust];
        assert_eq!(rust.command.as_ref().unwrap(), &["some-ra", "--flag"]);
        assert_eq!(
            rust.settings.as_ref().unwrap(),
            &json!({"check": {"command": "clippy"}})
        );
        assert_eq!(
            rust.init_options.as_ref().unwrap(),
            &json!({"feature": true})
        );
    }

    #[test]
    fn configuration_item_follows_dotted_section() {
        let settings = json!({"rust-analyzer": {"check": {"command": "clippy"}}});
        assert_eq!(
            configuration_item(Some(&settings), Some("rust-analyzer.check")),
            json!({"command": "clippy"})
        );
        assert_eq!(
            configuration_item(Some(&settings), Some("invalid")),
            json!(null)
        );
        assert_eq!(configuration_item(Some(&settings), None), settings);
    }
}
