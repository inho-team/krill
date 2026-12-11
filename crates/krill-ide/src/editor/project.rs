//! Editor project folder discovery.

use std::fs;
use std::path::{Path, PathBuf};

/// Exact file names that mark a project directory.
pub const PROJECT_MARKERS: [&str; 5] = [
    "Cargo.toml",
    "go.mod",
    "package.json",
    "pubspec.yaml",
    "pyproject.toml",
];

/// Find the closest marked ancestor inside the registered root.
///
/// Start at the path itself for a directory, or its parent for a file or
/// nonexistent path. Return the root if the path is outside it or no marker exists.
pub fn project_dir(path: &Path, root: &Path) -> PathBuf {
    let start = if path.is_dir() {
        Some(path)
    } else {
        path.parent()
    };
    start
        .into_iter()
        .flat_map(Path::ancestors)
        .take_while(|dir| dir.starts_with(root))
        .find(|dir| has_marker(dir))
        .unwrap_or(root)
        .to_path_buf()
}

fn has_marker(dir: &Path) -> bool {
    PROJECT_MARKERS.iter().any(|name| dir.join(name).is_file())
        || fs::read_dir(dir).is_ok_and(|entries| {
            entries.filter_map(Result::ok).any(|entry| {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                (name.starts_with("build.gradle") || name.ends_with(".csproj"))
                    && entry.path().is_file()
            })
        })
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::project_dir;
    use crate::editor::TempDir;

    #[test]
    fn project_dir_is_nearest_marker_below_root() {
        let dir = TempDir::new("markers");
        fs::write(dir.0.join("Cargo.toml"), "").unwrap();
        for (folder, marker, file) in [
            ("svc", "App.csproj", "src/A.cs"),
            ("jvm", "build.gradle.kts", "src/A.kt"),
            ("py", "pyproject.toml", "src/main.py"),
            ("crates/k", "Cargo.toml", "src/lib.rs"),
        ] {
            let project = dir.0.join(folder);
            fs::create_dir_all(&project).unwrap();
            fs::write(project.join(marker), "").unwrap();
            assert_eq!(project_dir(&project.join(file), &dir.0), project);
        }
        assert_eq!(project_dir(&dir.0.join("none/x.c"), &dir.0), dir.0);
    }

    #[test]
    fn project_dir_never_climbs_above_root() {
        let dir = TempDir::new("root");
        let root = dir.0.join("repo");
        fs::create_dir(&root).unwrap();
        fs::write(dir.0.join("Cargo.toml"), "").unwrap();
        assert_eq!(project_dir(&root.join("x.go"), &root), root);
        assert_eq!(project_dir(&dir.0.join("x.go"), &root), root);
    }

    #[test]
    fn directory_path_starts_from_itself() {
        let dir = TempDir::new("directory");
        let project = dir.0.join("go");
        fs::create_dir(&project).unwrap();
        fs::write(project.join("go.mod"), "").unwrap();
        assert_eq!(project_dir(&project, &dir.0), project);
    }
}
