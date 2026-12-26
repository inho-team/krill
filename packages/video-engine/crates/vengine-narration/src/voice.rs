use std::{path::Path, process::Command};

const SCRIPT: &str = include_str!("voice_check.py");
pub const NAME: &str = "narration speaker consistency";

pub const SEAM: &str = "voice of re-recorded sentences";

pub const LINES: &str = "voice per sentence";

/// Runs the speaker check script with args.
fn script(args: &[&std::ffi::OsStr]) -> std::io::Result<std::process::Output> {
    Command::new("uv")
        .args([
            "run",
            "--no-project",
            "--offline",
            "--python",
            "3.12",
            "--with",
            "sherpa-onnx==2.0.4",
            "--with",
            "praat-parselmouth==0.4.7",
            "--with",
            "numpy==2.5.5",
            "python",
            "-c",
            SCRIPT,
        ])
        .args(args)
        .output()
}

/// Checks speaker consistency by comparing the recording src with episode.
pub fn inspect(src: &Path, episode: &Path) -> Result<serde_json::Value, String> {
    let output = script(&[src.as_os_str(), episode.as_os_str()])
        .map_err(|e| format!("{NAME}: could not run the check: {e}"))?;
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|_| {
        format!(
            "{NAME}: could not run the check: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    })?;
    if !output.status.success() || !(report["verdict"] == "PASS" || report["verdict"] == "SKIP") {
        return Err(format!("{NAME} failed: {report}"));
    }
    Ok(report)
}

/// Compares the sentences of an episode synthesized in one go with each other in the recording folder audio_dir. Checks regardless of length and aspect ratio.
/// Returns a result with verdict SKIP when they cannot be compared, and an error when a sentence sounds like another person.
pub fn lines(audio_dir: &Path, episode: &Path) -> Result<serde_json::Value, String> {
    if !audio_dir.join("split.json").is_file() {
        return Ok(
            serde_json::json!({"verdict": "SKIP", "skipped": "no split.json", "lines": [], "warnings": [], "unchecked": []}),
        );
    }
    let output = script(&[
        "--lines".as_ref(),
        audio_dir.as_os_str(),
        episode.as_os_str(),
    ])
    .map_err(|e| format!("{LINES}: could not run the check: {e}"))?;
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|_| {
        format!(
            "{LINES}: could not run the check: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    })?;
    if !output.status.success() || report["verdict"] == "FAIL" {
        return Err(format!(
            "{LINES}: the sentences do not sound like one person: {}. Do not synthesize only those sentences. \
             Synthesize the whole script again in one go and start over from `vengine narration split`",
            texts(&report["issues"]).join(" · ")
        ));
    }
    Ok(report)
}

/// Collects only the strings from the JSON array value.
pub fn texts(value: &serde_json::Value) -> Vec<&str> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item.as_str())
        .collect()
}

/// Compares sentences synthesized separately from the main recording (patched in split.json, or a shorts hook missing from split.json) with the main recording's sentences before and after them.
/// Gemini TTS gives a different voice color on each run even with the same model, voice and style, so an inserted sentence can sound like another person.
pub fn seams(
    audio_dir: &Path,
    episode: &Path,
    only: &[String],
) -> Result<serde_json::Value, String> {
    if spliced(audio_dir, episode).is_empty() {
        return Ok(serde_json::json!({"verdict": "PASS", "runs": []}));
    }
    let mut args: Vec<&std::ffi::OsStr> = vec![
        "--seams".as_ref(),
        audio_dir.as_os_str(),
        episode.as_os_str(),
    ];
    args.extend(only.iter().map(|s| std::ffi::OsStr::new(s.as_str())));
    let output = script(&args).map_err(|e| format!("{SEAM}: could not run the check: {e}"))?;
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|_| {
        format!(
            "{SEAM}: could not run the check: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    })?;
    if !output.status.success() || report["verdict"] != "PASS" {
        let issues: Vec<String> = report["issues"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        return Err(format!(
            "{SEAM}: differs from the main recording: {}. The voice color changes on each run, so inserting separately synthesized sentences causes this. \
             Synthesize the whole script again in one go, split it with `vengine narration split` and check again",
            if issues.is_empty() {
                report.to_string()
            } else {
                issues.join(" · ")
            }
        ));
    }
    Ok(report)
}

/// Episode sentences missing from the main recording (entries in split.json that are not patched). Empty without split.json, because there is no main recording to compare.
fn spliced(audio_dir: &Path, episode: &Path) -> Vec<String> {
    let read = |p: &Path| {
        std::fs::read(p)
            .ok()
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
    };
    let (Some(split), Some(ep)) = (read(&audio_dir.join("split.json")), read(episode)) else {
        return Vec::new();
    };
    let take: std::collections::HashSet<&str> = split
        .as_array()
        .into_iter()
        .flatten()
        .filter(|e| !e["patched"].as_bool().unwrap_or(false))
        .filter_map(|e| e["id"].as_str())
        .collect();
    ep["lines"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|l| l["id"].as_str())
        .filter(|id| !take.contains(id))
        .map(String::from)
        .collect()
}

/// Ranks full synthesis takes by a long-term speaker check and by stability (the 30-second section least like the take's own average voice, and the largest change between neighboring sections).
/// Gemini TTS cannot fix its seed, and the voice color can change midway even within one run, so synthesizing several times and picking one is the only remedy.
pub fn pick(takes: &[std::path::PathBuf]) -> Result<serde_json::Value, String> {
    let mut args: Vec<&std::ffi::OsStr> = vec!["--pick".as_ref()];
    args.extend(takes.iter().map(|p| p.as_os_str()));
    let output = script(&args).map_err(|e| format!("could not run the take selection: {e}"))?;
    serde_json::from_slice(&output.stdout).map_err(|_| {
        format!(
            "could not run the take selection: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    })
}

/// Compares long-term pitch range changes of one speaker only. Conversation episodes need a review per speaker.
pub fn applies(ep: &vengine_core::Episode) -> bool {
    ep.format.aspect == vengine_core::Aspect::Wide && ep.speakers.len() <= 1
}
