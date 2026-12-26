//! Checks, previews and renders the example episodes with placeholder audio. ffmpeg must be on PATH.
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn vengine(args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_vengine"))
        .args(args)
        .output()
        .unwrap()
}

/// Copies the example episode name to a temporary folder and makes placeholder audio. (folder, episode.json, audio folder)
fn example(name: &str) -> (tempfile::TempDir, PathBuf, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let episode = dir.path().join("episode.json");
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../examples")
        .join(name);
    for file in std::fs::read_dir(source).unwrap() {
        let file = file.unwrap();
        std::fs::copy(file.path(), dir.path().join(file.file_name())).unwrap();
    }
    let out = vengine(&["narration", "draft", episode.to_str().unwrap()]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let audio = dir.path().join("draft/audio");
    (dir, episode, audio)
}

#[test]
fn example_checks_previews_and_renders_with_builtin_theme() {
    let (dir, episode, audio) = example("hello");
    let (episode, audio) = (episode.to_str().unwrap(), audio.to_str().unwrap());

    let out = vengine(&["check", episode, "--audio", audio, "--deep", "--json"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let report: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(report["ok"], true);
    assert_eq!(report["scenes"], 5);

    let png = dir.path().join("frame.png");
    let out = vengine(&[
        "frame",
        episode,
        "--audio",
        audio,
        "--at",
        "n04.end-0.3",
        "--out",
        png.to_str().unwrap(),
        "--json",
    ]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(png.is_file());

    let mp4 = dir.path().join("out.mp4");
    let out = vengine(&["render", episode, "--audio", audio, "--progress"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let stderr = String::from_utf8_lossy(&out.stderr);
    let progress: Vec<serde_json::Value> = stderr
        .lines()
        .filter(|line| line.starts_with("{\"type\":\"progress\""))
        .map(|line| serde_json::from_str(line).unwrap())
        .collect();
    let last = progress.last().expect("no progress line");
    assert_eq!(last["frame"], last["total"]);
    for name in [
        "out.mp4",
        "out.srt",
        "out.narration.wav",
        "out.mix.wav",
        "out.render-log.json",
    ] {
        assert!(dir.path().join(name).is_file(), "{name}");
    }
    assert!(std::fs::metadata(&mp4).unwrap().len() > 10_000);
    // The hello example has no background music or sound effects, so a video with only placeholder audio must be quiet.
    let volume = max_volume(&mp4);
    assert!(
        volume <= -90.0,
        "maximum volume of the placeholder audio video {volume}dB"
    );
}

/// Maximum volume of the file's sound (dB). ffmpeg reports complete silence as -91dB.
fn max_volume(file: &Path) -> f32 {
    let out = Command::new("ffmpeg")
        .args(["-hide_banner", "-nostats", "-i"])
        .arg(file)
        .args(["-vn", "-af", "volumedetect", "-f", "null", "-"])
        .output()
        .unwrap();
    let log = String::from_utf8_lossy(&out.stderr).into_owned();
    let value = log
        .split_once("max_volume: ")
        .unwrap_or_else(|| panic!("could not read the volume: {log}"))
        .1;
    value.split_whitespace().next().unwrap().parse().unwrap()
}

#[test]
fn schema_prints_overlay_items() {
    let out = vengine(&["schema", "overlay", "--json"]);
    assert!(out.status.success());
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(v["types"][0]["name"], "text");
}

#[test]
fn progress_is_silent_without_the_flag() {
    let (_dir, episode, audio) = example("hello");
    let out = vengine(&[
        "render",
        episode.to_str().unwrap(),
        "--audio",
        audio.to_str().unwrap(),
    ]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(!String::from_utf8_lossy(&out.stderr).contains("\"type\":\"progress\""));
}

/// Runs the thorough check on the example with a GLB model and renders it to the end. Needs a GPU.
#[test]
fn model3d_example_checks_and_renders() {
    let (dir, episode, audio) = example("model3d");
    let args = [
        episode.to_str().unwrap(),
        "--audio",
        audio.to_str().unwrap(),
    ];
    for command in [&["check", "--deep"][..], &["render"]] {
        let out = vengine(&[command, &args].concat());
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
    }
    assert!(std::fs::metadata(dir.path().join("out.mp4")).unwrap().len() > 10_000);

    // The thorough check catches a missing node and names it.
    let text = std::fs::read_to_string(&episode).unwrap();
    std::fs::write(&episode, text.replacen("\"bolt\"", "\"nut\"", 1)).unwrap();
    let out = vengine(&[&["check", "--deep", "--json"][..], &args].concat());
    assert_eq!(out.status.code(), Some(2));
    let report = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(
        report.contains("nut") && report.contains("bracket"),
        "{report}"
    );
}

/// Machining example: the picture changes at every stage.
#[test]
fn milling_example_shows_each_stage() {
    let (dir, episode, audio) = example("milling");
    let args = [
        episode.to_str().unwrap(),
        "--audio",
        audio.to_str().unwrap(),
    ];
    let run = |head: &[&str], tail: &[&str]| {
        let out = vengine(&[head, &args, tail].concat());
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
    };
    run(&["check", "--deep"], &[]);
    let mut frames = std::collections::HashSet::new();
    let times = ["n01.start", "n01.start+1.2", "n02.start+0.65", "n03.end"];
    for (i, at) in times.iter().enumerate() {
        let png = dir.path().join(format!("{i}.png"));
        run(&["frame"], &["--at", at, "--out", png.to_str().unwrap()]);
        frames.insert(std::fs::read(png).unwrap());
    }
    assert_eq!(frames.len(), times.len());
    run(&["render"], &[]);
    assert!(std::fs::metadata(dir.path().join("out.mp4")).unwrap().len() > 10_000);
}

/// CAD parts of the original engine are rejected with a hint on what to do instead.
#[test]
fn model3d_cad_parts_are_rejected_with_guidance() {
    let dir = tempfile::tempdir().unwrap();
    let episode = dir.path().join("episode.json");
    std::fs::write(
        &episode,
        r#"{"channel":"example","format":{"aspect":"16:9","fps":30},
            "lines":[{"id":"n01","narration":"하나"}],
            "scenes":[{"kind":"model3d","lines":["n01"],"parts":[{"solid":{"type":"sphere","radius":1}}]}]}"#,
    )
    .unwrap();
    let out = vengine(&["check", episode.to_str().unwrap(), "--json"]);
    assert_eq!(out.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&out.stdout).contains("Sculta"));
}

#[test]
fn removed_commands_are_gone() {
    for name in ["qa", "shorts", "catalog", "measure", "compose"] {
        assert_eq!(vengine(&[name]).status.code(), Some(2), "{name}");
    }
}

#[cfg(unix)]
#[test]
fn cinematic_preview_cache_and_child_failure() {
    use std::{fs, os::unix::fs::PermissionsExt};
    let (dir, episode, audio) = example("cinematic");
    let root = dir.path();
    let output = root.join("frame.png");
    let mock = root.join("blender");
    let fixture = root.join("fixture.png");
    let (_other, hello, voice) = example("hello");
    assert!(
        vengine(&[
            "frame",
            hello.to_str().unwrap(),
            "--audio",
            voice.to_str().unwrap(),
            "--at",
            "0",
            "--out",
            fixture.to_str().unwrap()
        ])
        .status
        .success()
    );
    fs::write(
        &mock,
        r#"#!/bin/sh
set -eu
for arg in "$@"; do script="$arg"; done
while read -r times; do
    echo "$times" >> "$VENGINE_CACHE_DIR/requests"
    cp "$VENGINE_CACHE_DIR/fixture.png" "$(dirname "$script")/render.png"
    echo PITTER_FRAME_READY
done
"#,
    )
    .unwrap();
    fs::set_permissions(&mock, fs::Permissions::from_mode(0o700)).unwrap();
    let preview = |at: &str| {
        Command::new(env!("CARGO_BIN_EXE_vengine"))
            .env("BLENDER", &mock)
            .env("VENGINE_CACHE_DIR", root)
            .arg("frame")
            .arg(&episode)
            .arg("--audio")
            .arg(&audio)
            .args(["--at", at, "--out"])
            .arg(&output)
            .output()
            .unwrap()
    };
    for at in ["0", "0", "1"] {
        let result = preview(at);
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    }
    assert_eq!(
        fs::read_to_string(root.join("requests"))
            .unwrap()
            .lines()
            .count(),
        2
    );
    fs::write(&mock, "#!/bin/sh\nexit 3\n").unwrap();
    let error = preview("2");
    assert!(!error.status.success());
    assert!(String::from_utf8_lossy(&error.stderr).contains("Blender"));
}
