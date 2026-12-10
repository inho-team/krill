//! Language-specific workspace boundaries and project markers.

use std::fs;
use std::path::{Path, PathBuf};

use krill_protocol::lsp::Lang;

/// Finds a language server workspace within its nearest Git root and below home or its ancestors.
pub fn workspace_root(file: &Path, lang: Lang, home: &Path) -> PathBuf {
    let dir = file.parent().unwrap_or(file);
    let mut scope = Vec::new();
    let mut git = None;
    for ancestor in dir
        .ancestors()
        .take_while(|ancestor| !home.starts_with(ancestor) && ancestor.parent().is_some())
    {
        scope.push(ancestor);
        if ancestor.join(".git").exists() {
            git = Some(ancestor);
            break;
        }
    }
    marker_root(lang, &scope)
        .or(git)
        .unwrap_or(dir)
        .to_path_buf()
}

fn marker_root<'a>(lang: Lang, scope: &[&'a Path]) -> Option<&'a Path> {
    match lang {
        Lang::Rust => scope
            .iter()
            .rev()
            .copied()
            .find(|dir| cargo_workspace(dir))
            .or_else(|| nearest(scope, &["Cargo.toml"])),
        Lang::Typescript | Lang::Javascript => {
            outermost(scope, &["package.json", "tsconfig.json", "jsconfig.json"])
        }
        Lang::Dart => nearest(scope, &["pubspec.yaml"]),
        Lang::Java | Lang::Kotlin => outermost(scope, &["settings.gradle", "settings.gradle.kts"])
            .or_else(|| outermost(scope, &["pom.xml"]))
            .or_else(|| nearest(scope, &["build.gradle", "build.gradle.kts"])),
        Lang::Csharp => with_extension(scope, "sln").or_else(|| with_extension(scope, "csproj")),
        Lang::C => nearest(
            scope,
            &[".clangd", "compile_commands.json", "compile_flags.txt"],
        )
        .or_else(|| outermost(scope, &["CMakeLists.txt"])),
        Lang::Python => nearest(
            scope,
            &[
                "pyproject.toml",
                "setup.py",
                "setup.cfg",
                "pyrightconfig.json",
            ],
        ),
        Lang::Go => outermost(scope, &["go.work"]).or_else(|| nearest(scope, &["go.mod"])),
    }
}

fn nearest<'a>(scope: &[&'a Path], markers: &[&str]) -> Option<&'a Path> {
    scope
        .iter()
        .copied()
        .find(|dir| markers.iter().any(|name| dir.join(name).is_file()))
}

fn outermost<'a>(scope: &[&'a Path], markers: &[&str]) -> Option<&'a Path> {
    scope
        .iter()
        .rev()
        .copied()
        .find(|dir| markers.iter().any(|name| dir.join(name).is_file()))
}

fn cargo_workspace(dir: &Path) -> bool {
    fs::read_to_string(dir.join("Cargo.toml"))
        .ok()
        .and_then(|text| toml::from_str::<toml::Table>(&text).ok())
        .is_some_and(|manifest| manifest.get("workspace").is_some_and(toml::Value::is_table))
}

fn with_extension<'a>(scope: &[&'a Path], extension: &str) -> Option<&'a Path> {
    scope.iter().copied().find(|dir| {
        fs::read_dir(dir)
            .into_iter()
            .flatten()
            .filter_map(Result::ok)
            .any(|item| {
                item.path()
                    .extension()
                    .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
                    && item.path().is_file()
            })
    })
}

#[cfg(test)]
mod tests {
    use std::{fs, path::Path};

    use krill_protocol::lsp::Lang;

    use super::workspace_root;
    use crate::lsp::tests::TempDir;

    fn fixture(markers: &[(&str, &str)]) -> TempDir {
        let dir = TempDir::new();
        fs::create_dir_all(dir.0.join("nested/src")).unwrap();
        for (marker, text) in markers {
            fs::write(dir.0.join(marker), text).unwrap();
        }
        dir
    }

    #[test]
    fn cargo_workspace_is_outermost() {
        let dir = fixture(&[
            ("Cargo.toml", "[workspace]"),
            ("nested/Cargo.toml", "[workspace]"),
        ]);
        assert_eq!(
            workspace_root(
                &dir.0.join("nested/src/x.rs"),
                Lang::Rust,
                Path::new("/home")
            ),
            dir.0
        );
    }

    #[test]
    fn cargo_without_workspace_is_nearest() {
        let dir = fixture(&[
            ("Cargo.toml", "[package]"),
            ("nested/Cargo.toml", "[package]"),
        ]);
        assert_eq!(
            workspace_root(
                &dir.0.join("nested/src/x.rs"),
                Lang::Rust,
                Path::new("/home")
            ),
            dir.0.join("nested")
        );
    }

    #[test]
    fn ts_monorepo_uses_outermost_package_json() {
        let dir = fixture(&[("package.json", "{}"), ("nested/tsconfig.json", "{}")]);
        assert_eq!(
            workspace_root(
                &dir.0.join("nested/src/x.ts"),
                Lang::Typescript,
                Path::new("/home")
            ),
            dir.0
        );
    }

    #[test]
    fn go_work_beats_go_mod() {
        let dir = fixture(&[("go.work", ""), ("nested/go.mod", "")]);
        assert_eq!(
            workspace_root(&dir.0.join("nested/src/x.go"), Lang::Go, Path::new("/home")),
            dir.0
        );
    }

    #[test]
    fn csharp_prefers_sln() {
        let dir = fixture(&[("app.sln", ""), ("nested/app.csproj", "")]);
        assert_eq!(
            workspace_root(
                &dir.0.join("nested/src/x.cs"),
                Lang::Csharp,
                Path::new("/home")
            ),
            dir.0
        );
    }

    #[test]
    fn marker_above_git_top_is_ignored() {
        let dir = fixture(&[
            ("Cargo.toml", "[workspace]"),
            ("nested/.git", "gitdir: unused"),
        ]);
        assert_eq!(
            workspace_root(
                &dir.0.join("nested/src/x.rs"),
                Lang::Rust,
                Path::new("/home")
            ),
            dir.0.join("nested")
        );
    }

    #[test]
    fn no_git_no_marker_uses_file_dir() {
        let dir = fixture(&[]);
        assert_eq!(
            workspace_root(
                &dir.0.join("nested/src/x.dart"),
                Lang::Dart,
                Path::new("/home")
            ),
            dir.0.join("nested/src")
        );
    }

    #[test]
    fn never_picks_home() {
        let home = fixture(&[("pyproject.toml", "")]);
        assert_eq!(
            workspace_root(&home.0.join("nested/x.py"), Lang::Python, &home.0),
            home.0.join("nested")
        );
    }

    #[test]
    fn ignores_git_at_home_and_markers_above_it() {
        let dir = fixture(&[(".git", "gitdir: unused"), ("pyproject.toml", "")]);
        let file = dir.0.join("nested/src/x.py");
        for home in [&dir.0, &dir.0.join("nested")] {
            assert_eq!(
                workspace_root(&file, Lang::Python, home),
                file.parent().unwrap()
            );
        }
        assert_eq!(
            workspace_root(
                &dir.0.join("nested/x.py"),
                Lang::Python,
                &dir.0.join("nested/src")
            ),
            dir.0.join("nested")
        );
    }
}
