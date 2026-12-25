use std::{path::Path, process::Command};

const SCRIPT: &str = include_str!("voice_check.py");
pub const NAME: &str = "내레이션 화자 일관성";

pub const SEAM: &str = "다시 녹음한 문장의 목소리";

pub const LINES: &str = "문장별 목소리";

/// 화자 검사 스크립트를 인자 args로 실행한다.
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

/// 녹음 원본 src와 회차 episode를 대조해 화자 일관성을 검사한다.
pub fn inspect(src: &Path, episode: &Path) -> Result<serde_json::Value, String> {
    let output = script(&[src.as_os_str(), episode.as_os_str()])
        .map_err(|e| format!("{NAME} 실행 오류: {e}"))?;
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|_| {
        format!(
            "{NAME} 실행 오류: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    })?;
    if !output.status.success() || !(report["verdict"] == "PASS" || report["verdict"] == "SKIP") {
        return Err(format!("{NAME} 실패: {report}"));
    }
    Ok(report)
}

/// 한 번에 합성한 회차 episode의 문장을 녹음 폴더 audio_dir에서 서로 비교한다. 길이와 화면 비율에 상관없이 검사한다.
/// 비교할 수 없으면 verdict가 SKIP인 결과를, 다른 사람처럼 들리는 문장이 있으면 오류를 돌려준다.
pub fn lines(audio_dir: &Path, episode: &Path) -> Result<serde_json::Value, String> {
    if !audio_dir.join("split.json").is_file() {
        return Ok(
            serde_json::json!({"verdict": "SKIP", "skipped": "split.json 없음", "lines": [], "warnings": [], "unchecked": []}),
        );
    }
    let output = script(&[
        "--lines".as_ref(),
        audio_dir.as_os_str(),
        episode.as_os_str(),
    ])
    .map_err(|e| format!("{LINES} 검사 실행 오류: {e}"))?;
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|_| {
        format!(
            "{LINES} 검사 실행 오류: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    })?;
    if !output.status.success() || report["verdict"] == "FAIL" {
        return Err(format!(
            "{LINES}가 한 사람으로 이어지지 않는다: {}. 그 문장만 따로 합성하지 말고 \
             대본 전체를 한 번에 다시 합성해 `vengine narration split`부터 다시 한다",
            texts(&report["issues"]).join(" · ")
        ));
    }
    Ok(report)
}

/// JSON 배열 value에서 문자열만 모은다.
pub fn texts(value: &serde_json::Value) -> Vec<&str> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| item.as_str())
        .collect()
}

/// 본 녹음 밖에서 따로 합성한 문장(split.json의 patched, 또는 split.json에 없는 쇼츠 훅)을 앞뒤 본 녹음 문장과 비교한다.
/// Gemini TTS는 같은 모델·보이스·Style이어도 실행마다 음색이 달라, 끼워 넣은 문장이 다른 사람 목소리처럼 들릴 수 있다.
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
    let output = script(&args).map_err(|e| format!("{SEAM} 검사 실행 오류: {e}"))?;
    let report: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|_| {
        format!(
            "{SEAM} 검사 실행 오류: {}",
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
            "{SEAM}가 본 녹음과 다르다: {}. 문장을 따로 합성해 끼워 넣으면 실행마다 음색이 달라진다. \
             대본 전체를 한 번에 다시 합성하고 `vengine narration split`으로 나눈 뒤 다시 검사한다",
            if issues.is_empty() {
                report.to_string()
            } else {
                issues.join(" · ")
            }
        ));
    }
    Ok(report)
}

/// 본 녹음(split.json의 patched가 아닌 항목)에 없는 회차 문장. split.json이 없으면 비교할 본 녹음이 없어 비운다.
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

/// 전체 합성 테이크마다 장기 화자 검사와 안정도(자기 평균 목소리 대비 가장 낮은 30초 구간, 이웃 구간 사이 가장 큰 변화)를 재서 순위를 매긴다.
/// Gemini TTS는 seed를 고정할 수 없고 한 번에 합성해도 중간에 음색이 바뀔 수 있어, 여러 번 합성해 고르는 것이 유일한 대응이다.
pub fn pick(takes: &[std::path::PathBuf]) -> Result<serde_json::Value, String> {
    let mut args: Vec<&std::ffi::OsStr> = vec!["--pick".as_ref()];
    args.extend(takes.iter().map(|p| p.as_os_str()));
    let output = script(&args).map_err(|e| format!("테이크 고르기 실행 오류: {e}"))?;
    serde_json::from_slice(&output.stdout).map_err(|_| {
        format!(
            "테이크 고르기 실행 오류: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    })
}

/// 같은 화자의 장기 음역 변화만 비교한다. 대화형 회차는 화자별 검수가 필요하다.
pub fn applies(ep: &vengine_core::Episode) -> bool {
    ep.format.aspect == vengine_core::Aspect::Wide && ep.speakers.len() <= 1
}
