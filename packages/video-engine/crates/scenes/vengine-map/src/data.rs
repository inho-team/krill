use crate::imagery::{Source, Storage, TileId, tile_url};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::{COUNTRIES_FILE, SHADE_FILE};
use vengine_core::Error;

pub const COUNTRIES_URL: &str = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson";
/// Natural Earth 1:10m 음영기복(Shaded Relief, High Res). 퍼블릭 도메인(https://www.naturalearthdata.com/about/terms-of-use/).
/// 평면 지도 `shade`와 지구본 지형 음영 `relief`가 함께 쓴다.
pub const SHADE_ZIP_URL: &str = "https://naciscdn.org/naturalearth/10m/raster/SR_HR.zip";

#[derive(Debug, PartialEq)]
pub enum Step {
    /// 이미 있어서 건너뛰었다
    Exists(PathBuf),
    /// 받았다(압축 해제 포함)
    Downloaded(PathBuf),
}

fn run(cmd: &mut Command, what: &str) -> Result<(), Error> {
    let st = cmd
        .status()
        .map_err(|e| Error::Scene(format!("{what} 실행 실패: {e}")))?;
    if st.success() {
        Ok(())
    } else {
        Err(Error::Scene(format!("{what} 실패: {st}")))
    }
}

/// `url`을 `dest`로 받는다. `<dest>.part`에 받은 뒤 이름을 바꾼다.
fn curl(url: &str, dest: &Path) -> Result<(), Error> {
    let part = dest.with_extension(format!(
        "{}.part",
        dest.extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default()
    ));
    let r = run(
        Command::new("curl")
            .args(["-fL", "--retry", "2", "-o"])
            .arg(&part)
            .arg(url),
        "curl",
    );
    if let Err(e) = r {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    std::fs::rename(&part, dest)?;
    Ok(())
}

/// `dir`(보통 `~/.cache/video-engine`)에 나라 경계와 음영 래스터가 없으면 받는다.
pub fn fetch(dir: &Path) -> Result<Vec<Step>, Error> {
    let mut steps = Vec::new();
    std::fs::create_dir_all(dir)?;

    let countries = dir.join(COUNTRIES_FILE);
    if countries.exists() {
        steps.push(Step::Exists(countries));
    } else {
        curl(COUNTRIES_URL, &countries)?;
        steps.push(Step::Downloaded(countries));
    }

    let tif = dir.join(SHADE_FILE);
    if tif.exists() {
        steps.push(Step::Exists(tif));
    } else {
        let sr = tif.parent().unwrap_or(dir).to_path_buf();
        std::fs::create_dir_all(&sr)?;
        let zip = sr.join("SR_HR.zip");
        if !zip.exists() {
            curl(SHADE_ZIP_URL, &zip)?;
        }
        run(
            Command::new("unzip")
                .args(["-o", "-q"])
                .arg(&zip)
                .arg("-d")
                .arg(&sr),
            "unzip",
        )?;
        if !tif.exists() {
            return Err(Error::Scene(format!(
                "{}를 풀었지만 {}가 없다",
                zip.display(),
                tif.display()
            )));
        }
        steps.push(Step::Downloaded(tif));
    }
    Ok(steps)
}

/// 타일 요청에 쓰는 일반 클라이언트 이름(개인 정보를 넣지 않는다)
pub const TILE_USER_AGENT: &str = "vengine-map-imagery/0.1";

/// 위성 사진 타일 받기 결과
#[derive(Debug, Default, PartialEq)]
pub struct TileReport {
    pub needed: usize,
    pub existed: usize,
    pub downloaded: usize,
    /// 출처가 서비스 범위 밖이라고 답한 타일 수(빈 타일 표시를 남기고 렌더는 그 자리를 비운다)
    pub outside: usize,
    /// 받지 못한 타일 주소(서버 오류·인증 오류). 키는 `{key}`로 가린다
    pub failed: Vec<String>,
    /// 서버가 이미지 대신 보낸 오류 문구(처음 하나)
    pub server_message: Option<String>,
}

/// 이미지가 아닌 응답 분류
#[derive(Debug, PartialEq)]
pub enum NotImage {
    /// 서비스 범위 밖(OGC ExceptionReport `FileNotFound`, 브이월드 "서비스 제공영역이 아닙니다")
    Outside,
    /// 그 밖의 오류. 서버 문구가 있으면 담는다
    Other(Option<String>),
}

/// 이미지가 아닌 응답 본문을 분류한다
pub fn classify_not_image(b: &[u8]) -> NotImage {
    let t = String::from_utf8_lossy(b);
    if t.contains("exceptionCode=\"FileNotFound\"") || t.contains("서비스 제공영역이 아닙니다")
    {
        return NotImage::Outside;
    }
    let msg = t
        .split_once("<![CDATA[")
        .and_then(|(_, r)| r.split_once("]]>"))
        .map(|(m, _)| m.trim().to_string())
        .filter(|m| !m.is_empty());
    NotImage::Other(msg)
}

/// 한 번에 curl 하나에 넘기는 타일 수
const TILE_BATCH: usize = 200;
/// 동시 연결 수(서버에 부담을 주지 않을 만큼)
pub(crate) const TILE_PARALLEL: usize = 4;

/// curl 하나로 (주소, 저장 경로) 묶음을 받는다. 받은 것은 저장 경로로 옮기고, 못 받은 것을 돌려준다.
/// 범위 밖 응답은 빈 타일 표시(`<y>.none`)를 남기고 `rep.outside`에 센다.
fn curl_batch(
    list: &[(String, PathBuf)],
    parallel: &str,
    tag: &str,
    rep: &mut TileReport,
) -> Result<Vec<(String, PathBuf)>, Error> {
    let q = |s: &str| s.replace('\\', "\\\\").replace('"', "\\\"");
    let mut cfg = String::new();
    for (url, dest) in list {
        let part = dest.with_extension("jpg.part");
        cfg.push_str(&format!(
            "url = \"{}\"\noutput = \"{}\"\n",
            q(url),
            q(&part.to_string_lossy())
        ));
    }
    let cfg_path =
        std::env::temp_dir().join(format!("vengine-tiles-{}-{tag}.curl", std::process::id()));
    std::fs::write(&cfg_path, cfg)?;
    let _ = Command::new("curl")
        .args([
            "-fsS",
            "--retry",
            "2",
            "--max-time",
            "30",
            "-A",
            TILE_USER_AGENT,
            "--parallel",
            "--parallel-max",
            parallel,
            "-K",
        ])
        .arg(&cfg_path)
        .status()
        .map_err(|e| Error::Scene(format!("curl 실행 실패: {e}")))?;
    let _ = std::fs::remove_file(&cfg_path);
    let mut failed = Vec::new();
    for (url, dest) in list {
        let part = dest.with_extension("jpg.part");
        let body = std::fs::read(&part).unwrap_or_default();
        if is_image(&body) {
            std::fs::rename(&part, dest)?;
            continue;
        }
        let _ = std::fs::remove_file(&part);
        match classify_not_image(&body) {
            NotImage::Outside => {
                std::fs::write(crate::imagery::empty_marker(dest), b"")?;
                rep.outside += 1;
            }
            NotImage::Other(msg) => {
                if rep.server_message.is_none() {
                    rep.server_message = msg;
                }
                failed.push((url.clone(), dest.clone()));
            }
        }
    }
    Ok(failed)
}

/// 내용이 JPEG·PNG로 시작하는가(타일 응답 검사)
pub fn is_image(b: &[u8]) -> bool {
    b.starts_with(&[0xFF, 0xD8, 0xFF]) || b.starts_with(b"\x89PNG\r\n\x1a\n")
}

/// 출처의 API 키를 환경 변수 → macOS 키체인 순서로 찾는다. 키가 필요 없는 출처는 None.
/// 키를 파일·로그에 쓰지 않는다.
pub fn source_key(src: &crate::imagery::Source) -> Result<Option<String>, Error> {
    let Some(spec) = src.key else { return Ok(None) };
    if let Some(v) = std::env::var(spec.env)
        .ok()
        .filter(|v| !v.trim().is_empty())
    {
        return Ok(Some(v.trim().to_string()));
    }
    let v = Command::new("security")
        .args(["find-generic-password", "-s", spec.keychain, "-w"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();
    if v.is_empty() {
        return Err(Error::Scene(format!(
            "{} 타일에는 API 키가 필요하다. {}에 넣거나 키체인에 저장한다: {}. \
             `security add-generic-password -U -s {} -a api -w '<키>'`",
            src.id, spec.env, spec.how, spec.keychain
        )));
    }
    Ok(Some(v))
}

/// src의 인증키를 URL 경로 한 구간과 curl 설정에 안전한 문자로 제한한다.
pub(crate) fn memory_key(src: &Source) -> Result<String, Error> {
    source_key(src)?
        .filter(|key| {
            key.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        })
        .ok_or_else(|| Error::Scene(format!("{} 인증키 형식을 확인하세요", src.id)))
}

/// src의 타일 id를 key로 요청한다. 주소는 표준 입력으로 보내고 원본은 표준 출력에서만 읽는다.
pub(crate) fn memory_tile(src: &Source, id: TileId, key: &str) -> Result<Option<Vec<u8>>, Error> {
    let mut child = Command::new("curl")
        .args([
            "-q",
            "-fs",
            "--max-time",
            "30",
            "--max-filesize",
            "2097152",
            "-A",
            TILE_USER_AGENT,
            "-K",
            "-",
        ])
        .env_remove("SSLKEYLOGFILE")
        .env_remove("VWORLD_API_KEY")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| Error::Scene(format!("{} curl 실행 실패: {e}", src.id)))?;
    let url = tile_url(src, id, Some(key));
    let sent = match child.stdin.take() {
        Some(mut stdin) => writeln!(stdin, "url = \"{url}\""),
        None => Err(std::io::Error::other("curl의 표준 입력을 열지 못했다")),
    };
    let response = child.wait_with_output()?;
    sent?;
    if response.status.success() {
        if is_image(&response.stdout) {
            return Ok(Some(response.stdout));
        }
        if classify_not_image(&response.stdout) == NotImage::Outside {
            return Ok(None);
        }
    }
    Err(Error::Scene(format!(
        "{} 타일 {id:?} 요청 실패({}). 인증키와 네트워크를 확인하세요",
        src.id, response.status
    )))
}

/// 타일 목록 가운데 캐시에 없는 것을 받는다. curl 하나가 연결을 다시 쓰며 묶음(200개)을 동시 연결 4개로 받고,
/// 못 받은 타일은 끝에 한 번 더 하나씩 받는다(서버가 연결을 잠깐 끊는 일이 있다).
pub fn fetch_tiles(
    src: &crate::imagery::Source,
    ids: &[crate::imagery::TileId],
) -> Result<TileReport, Error> {
    let mut rep = TileReport {
        needed: ids.len(),
        ..Default::default()
    };
    if src.storage == Storage::Memory {
        if !ids.is_empty() {
            memory_key(src)?;
        }
        eprintln!(
            "{} 타일은 저장하지 않고 장면 준비 시 메모리로만 받습니다.",
            src.id
        );
        return Ok(rep);
    }
    if src.key.is_some() {
        return Err(Error::Scene(
            "인증키가 필요한 타일은 디스크에 저장할 수 없습니다".into(),
        ));
    }
    let mut todo = Vec::new();
    for &id in ids {
        let dest = crate::imagery::tile_path(src, id)?;
        if dest.exists() || crate::imagery::empty_marker(&dest).exists() {
            rep.existed += 1;
        } else {
            if let Some(dir) = dest.parent() {
                std::fs::create_dir_all(dir)?;
            }
            todo.push((crate::imagery::tile_url(src, id, None), dest));
        }
    }
    let total = todo.len();
    let mut failed = Vec::new();
    for (k, chunk) in todo.chunks(TILE_BATCH).enumerate() {
        failed.extend(curl_batch(
            chunk,
            &TILE_PARALLEL.to_string(),
            &k.to_string(),
            &mut rep,
        )?);
        eprintln!(
            "  {}/{} 타일 받음",
            (k * TILE_BATCH + chunk.len()).min(total),
            total
        );
    }
    if !failed.is_empty() {
        eprintln!("  못 받은 {}개를 다시 받는다", failed.len());
        std::thread::sleep(std::time::Duration::from_secs(2));
        failed = curl_batch(&failed, "1", "retry", &mut rep)?;
    }
    rep.downloaded = total - failed.len() - rep.outside;
    rep.failed = failed.into_iter().map(|(url, _)| url).collect();
    Ok(rep)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_check_rejects_xml_error_pages() {
        assert!(is_image(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0]));
        assert!(is_image(b"\x89PNG\r\n\x1a\n...."));
        assert!(!is_image(
            b"<?xml version=\"1.0\" encoding=\"UTF-8\"?><ExceptionReport/>"
        ));
        assert!(!is_image(b""));
    }

    #[test]
    fn vworld_errors_split_outside_from_other() {
        let outside = r#"<ExceptionReport><Exception exceptionCode="FileNotFound" locator=""><ExceptionText><![CDATA[서비스 제공영역이 아닙니다.]]></ExceptionText></Exception></ExceptionReport>"#;
        assert_eq!(classify_not_image(outside.as_bytes()), NotImage::Outside);
        let bad_key = r#"<ExceptionReport><Exception exceptionCode="InvalidParameterValue" locator="key"><ExceptionText><![CDATA[등록되지 않은 인증키입니다.]]></ExceptionText></Exception></ExceptionReport>"#;
        assert_eq!(
            classify_not_image(bad_key.as_bytes()),
            NotImage::Other(Some("등록되지 않은 인증키입니다.".into()))
        );
        assert_eq!(classify_not_image(b""), NotImage::Other(None));
    }

    #[test]
    fn keyless_source_needs_no_key() {
        let src = crate::imagery::source("s2cloudless-2016").unwrap();
        assert_eq!(source_key(src).unwrap(), None);
    }
}
