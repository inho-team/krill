//! Editor run templates from local configuration.

use std::{fs, io, path::Path};

use krill_protocol::{editor::RunTemplate, lsp::Lang};
use serde::Deserialize;

/// Load the optional command templates for a single language.
///
/// # Errors
/// Returns an I/O error for unreadable configuration, or invalid data for
/// malformed TOML or an incorrectly typed language table.
pub fn run_templates(home: &Path, lang: Lang) -> io::Result<Vec<RunTemplate>> {
    let contents = match fs::read_to_string(home.join("config.toml")) {
        Ok(contents) => contents,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let config: toml::Table = toml::from_str(&contents)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    let Some(language) = config
        .get("editor")
        .and_then(|editor| editor.get("run"))
        .and_then(|run| run.get(lang.id()))
    else {
        return Ok(Vec::new());
    };
    let Commands { test, main } = language
        .clone()
        .try_into()
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    Ok(vec![RunTemplate {
        lang: lang.id().into(),
        test,
        main,
    }])
}

#[derive(Deserialize)]
struct Commands {
    test: Option<String>,
    main: Option<String>,
}

#[cfg(test)]
mod tests {
    use std::{fs, io};

    use krill_protocol::{editor::RunTemplate, lsp::Lang};

    use super::run_templates;
    use crate::editor::TempDir;

    #[test]
    fn run_templates_read_one_language_table() {
        let dir = TempDir::new("settings");
        let config = dir.0.join("config.toml");
        assert!(run_templates(&dir.0, Lang::Go).unwrap().is_empty());
        fs::write(
            &config,
            "[editor.run.go]\ntest = \"gotestsum {dir}\"\n[editor.run.c]\nmain = \"make run\"\n",
        )
        .unwrap();
        assert_eq!(
            run_templates(&dir.0, Lang::Go).unwrap(),
            vec![RunTemplate {
                lang: "go".into(),
                test: Some("gotestsum {dir}".into()),
                main: None
            }],
        );
        assert!(run_templates(&dir.0, Lang::Rust).unwrap().is_empty());
        for invalid in [
            "[editor.run.go]\ntest = 3",
            "[editor.run.go",
            "[editor.run]\ngo = 3",
        ] {
            fs::write(&config, invalid).unwrap();
            assert_eq!(
                run_templates(&dir.0, Lang::Go).unwrap_err().kind(),
                io::ErrorKind::InvalidData
            );
        }
    }
}
