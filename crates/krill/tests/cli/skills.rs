use std::fs;

use serde_json::{Value, json};

use super::fixture::{Fixture, json_result};

#[test]
fn skills_lists_embedded_bundle_without_daemon() {
    let f = Fixture::new();
    let result: Value = json_result(&f.ok(&["--json", "skills", "list"]));
    assert_eq!(
        result,
        json!({"skills": ["krill-cli", "krill-orchestration", "krill-bots"]})
    );
    assert_eq!(
        f.ok(&["skills", "list"]).trim(),
        "krill-cli\nkrill-orchestration\nkrill-bots"
    );
    assert!(!f.paths.root.exists());
}

#[test]
fn skills_list_includes_krill_bots() {
    let f = Fixture::new();
    let result: Value = json_result(&f.ok(&["--json", "skills", "list"]));
    let skills = result["skills"].as_array().unwrap();
    assert!(skills.contains(&json!("krill-bots")), "{skills:?}");
}

#[test]
fn skills_installs_embedded_files_in_claude_and_private_codex_homes() {
    let f = Fixture::new();
    let source_codex = f.home.join("source-codex");
    let claude = f.home.join(".claude/skills");
    let codex = f.home.join("agents/codex-home/skills");
    let numbered_home = f.home.join("agents/codex-home-1");
    fs::create_dir_all(&numbered_home).unwrap();
    let numbered = numbered_home.join("skills");
    let output = f
        .cli()
        .env("CODEX_HOME", &source_codex)
        .args(["--json", "skills", "install"])
        .output()
        .unwrap();
    let result: Value = json_result(&super::fixture::text(output));
    assert_eq!(
        result["skills"],
        json!(["krill-cli", "krill-orchestration", "krill-bots"])
    );
    let roots = [claude, codex, numbered];
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../skills");
    let mut paths = Vec::new();
    let cli_files = [
        "SKILL.md",
        "references/browser.md",
        "references/computer.md",
        "references/json.md",
        "references/terminal.md",
        "references/worktree.md",
    ];
    let orchestration_files = [
        "SKILL.md",
        "references/task-dags.md",
        "references/recovery.md",
        "references/placement.md",
        "references/fences.md",
        "references/handover.md",
        "references/decisions.md",
    ];
    let bots_files = ["SKILL.md"];
    for (name, files) in [
        ("krill-cli", cli_files.as_slice()),
        ("krill-orchestration", orchestration_files.as_slice()),
        ("krill-bots", bots_files.as_slice()),
    ] {
        for dir in &roots {
            let destination = dir.join(name);
            for relative in files {
                assert_eq!(
                    fs::read(destination.join(relative)).unwrap(),
                    fs::read(root.join(name).join(relative)).unwrap()
                );
            }
            paths.push(destination);
        }
    }
    assert_eq!(result["paths"], json!(paths));
    assert!(!source_codex.exists());
    assert!(!f.paths.root.exists());
    let output = f.ok(&["skills", "install"]);
    assert!(output.contains("codex-home-1"));
}

#[test]
fn skills_conflicts_require_force_and_preserve_other_files() {
    let f = Fixture::new();
    let codex = f.home.join("agents/codex-home/skills/krill-cli");
    let claude = f.home.join(".claude/skills/krill-cli");
    fs::create_dir_all(&codex).unwrap();
    let bundled = codex.join("SKILL.md");
    let custom = codex.join("notes.md");
    fs::write(&bundled, "changed").unwrap();
    fs::write(&custom, "custom").unwrap();

    let rejected = f
        .cli()
        .args(["--json", "skills", "install"])
        .output()
        .unwrap();
    assert_eq!(rejected.status.code(), Some(1));
    let failure: Value = super::fixture::json(&String::from_utf8(rejected.stdout).unwrap());
    assert_eq!(failure["error"]["next"], "krill skills install --force");
    assert!(
        failure["error"]["message"]
            .as_str()
            .unwrap()
            .contains(&*bundled.to_string_lossy())
    );
    assert_eq!(fs::read_to_string(&bundled).unwrap(), "changed");
    assert!(!claude.exists());

    let _output = f.ok(&["skills", "install", "--force"]);
    assert_eq!(
        fs::read(&bundled).unwrap(),
        fs::read(claude.join("SKILL.md")).unwrap()
    );
    assert_eq!(fs::read_to_string(&custom).unwrap(), "custom");
}

#[test]
fn skills_force_preserves_target_of_existing_file_link() {
    let f = Fixture::new();
    let claude = f.home.join(".claude/skills/krill-cli");
    fs::create_dir_all(&claude).unwrap();
    let original = f.home.join("private.md");
    fs::write(&original, "private").unwrap();
    let bundled = claude.join("SKILL.md");
    std::os::unix::fs::symlink(&original, &bundled).unwrap();

    let _output = f.ok(&["skills", "install", "--force"]);
    assert!(!fs::symlink_metadata(bundled).unwrap().is_symlink());
    assert_eq!(fs::read_to_string(original).unwrap(), "private");
}
