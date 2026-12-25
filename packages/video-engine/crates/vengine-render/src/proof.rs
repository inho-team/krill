//! 렌더 기록에 남기는 입력·산출물 해시.
use sha2::{Digest, Sha256};
use std::{fs::File, path::Path};

/// 경로 p의 파일을 읽어 내용 해시를 반환한다.
pub fn digest(p: &Path) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    std::io::copy(&mut File::open(p)?, &mut hash)?;
    Ok(format!("{:x}", hash.finalize()))
}

/// 회차 ep와 영상 mp4에 대해 장면 번호 여부 numbers를 포함한 기록을 만든다.
pub fn proof(ep: &Path, mp4: &Path, numbers: bool) -> std::io::Result<serde_json::Value> {
    Ok(
        serde_json::json!({"episode_sha256":digest(ep)?,"mp4_sha256":digest(mp4)?,"page_numbers":numbers}),
    )
}

// 문장 순서대로 WAV와 선택적인 단어 시각 파일의 해시를 연결한다.
// 파일 경로를 포함하지 않아 회차 폴더를 옮겨도 대조할 수 있다.
pub fn inputs(ep: &vengine_core::Episode, dir: &Path) -> std::io::Result<String> {
    let mut hash = Sha256::new();
    for line in &ep.lines {
        hash.update(digest(&dir.join(format!("{}.wav", line.id)))?);
        let words = dir.join(format!("{}.words.json", line.id));
        if words.try_exists()? {
            hash.update(digest(&words)?);
        } else {
            hash.update(b"-");
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

/// 기록 record에 입력 음원 inputs와 영상 mp4 옆 음성 파일의 해시를 추가한다.
pub fn add_audio(record: &mut serde_json::Value, inputs: &str, mp4: &Path) -> std::io::Result<()> {
    record["audio_inputs_sha256"] = inputs.into();
    record["narration_sha256"] = digest(&mp4.with_extension("narration.wav"))?.into();
    record["mix_sha256"] = digest(&mp4.with_extension("mix.wav"))?.into();
    Ok(())
}
