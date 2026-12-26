use crate::imagery::{Source, Storage, TileId, tile_url};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use crate::{COUNTRIES_FILE, SHADE_FILE};
use vengine_core::Error;

pub const COUNTRIES_URL: &str = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson";
/// Natural Earth 1:10m shaded relief (Shaded Relief, High Res). Public domain (https://www.naturalearthdata.com/about/terms-of-use/).
/// Used by both `shade` on flat maps and the terrain shading `relief` on the globe.
pub const SHADE_ZIP_URL: &str = "https://naciscdn.org/naturalearth/10m/raster/SR_HR.zip";

#[derive(Debug, PartialEq)]
pub enum Step {
    /// Skipped because it already exists
    Exists(PathBuf),
    /// Downloaded (including unpacking)
    Downloaded(PathBuf),
}

fn run(cmd: &mut Command, what: &str) -> Result<(), Error> {
    let st = cmd
        .status()
        .map_err(|e| Error::Scene(format!("{what} could not be started: {e}")))?;
    if st.success() {
        Ok(())
    } else {
        Err(Error::Scene(format!("{what} failed: {st}")))
    }
}

/// Downloads `url` to `dest`. Downloads to `<dest>.part` and then renames it.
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

/// Downloads the country borders and the shading raster to `dir` (usually `~/.cache/video-engine`) when they are missing.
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
                "unpacked {} but {} is missing",
                zip.display(),
                tif.display()
            )));
        }
        steps.push(Step::Downloaded(tif));
    }
    Ok(steps)
}

/// Generic client name used for tile requests (contains no personal data)
pub const TILE_USER_AGENT: &str = "vengine-map-imagery/0.1";

/// Result of downloading satellite imagery tiles
#[derive(Debug, Default, PartialEq)]
pub struct TileReport {
    pub needed: usize,
    pub existed: usize,
    pub downloaded: usize,
    /// Number of tiles the source reported as outside its service area (an empty tile marker is left, and the renderer leaves that place empty)
    pub outside: usize,
    /// Addresses of tiles that could not be downloaded (server or authentication errors). The key is hidden as `{key}`
    pub failed: Vec<String>,
    /// Error message the server sent instead of an image (the first one)
    pub server_message: Option<String>,
}

/// Classification of responses that are not images
#[derive(Debug, PartialEq)]
pub enum NotImage {
    /// Outside the service area (OGC ExceptionReport `FileNotFound`, VWorld's "서비스 제공영역이 아닙니다")
    Outside,
    /// Any other error. Holds the server's message when there is one
    Other(Option<String>),
}

/// Classifies a response body that is not an image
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

/// Number of tiles handed to one curl at a time
const TILE_BATCH: usize = 200;
/// Number of parallel connections (low enough not to burden the server)
pub(crate) const TILE_PARALLEL: usize = 4;

/// Downloads a batch of (address, save path) with one curl. Moves what was received to the save path and returns what was not.
/// For responses outside the service area, leaves an empty tile marker (`<y>.none`) and counts it in `rep.outside`.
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
        .map_err(|e| Error::Scene(format!("curl could not be started: {e}")))?;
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

/// Whether the content starts as JPEG or PNG (checks a tile response)
pub fn is_image(b: &[u8]) -> bool {
    b.starts_with(&[0xFF, 0xD8, 0xFF]) || b.starts_with(b"\x89PNG\r\n\x1a\n")
}

/// Finds the source's API key in the environment variable, then the macOS keychain. None for sources that need no key.
/// Does not write the key to files or logs.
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
            "{} tiles need an API key. Put it in {} or save it in the keychain: {}. \
             `security add-generic-password -U -s {} -a api -w '<key>'`",
            src.id, spec.env, spec.how, spec.keychain
        )));
    }
    Ok(Some(v))
}

/// Limits the API key of src to characters that are safe in one URL path segment and in the curl configuration.
pub(crate) fn memory_key(src: &Source) -> Result<String, Error> {
    source_key(src)?
        .filter(|key| {
            key.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        })
        .ok_or_else(|| Error::Scene(format!("check the format of the API key for {}", src.id)))
}

/// Requests the tile id of src with key. The address is sent through standard input and the image is read only from standard output.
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
        .map_err(|e| Error::Scene(format!("{}: curl could not be started: {e}", src.id)))?;
    let url = tile_url(src, id, Some(key));
    let sent = match child.stdin.take() {
        Some(mut stdin) => writeln!(stdin, "url = \"{url}\""),
        None => Err(std::io::Error::other(
            "could not open curl's standard input",
        )),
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
        "request for {} tile {id:?} failed ({}). Check the API key and the network",
        src.id, response.status
    )))
}

/// Downloads the tiles in the list that are not in the cache. One curl reuses its connections and downloads each batch (200 tiles) over 4 parallel connections,
/// and tiles that failed are tried once more one by one at the end (the server sometimes drops connections for a moment).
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
            "{} tiles are not saved; they are downloaded into memory only while the scene is prepared.",
            src.id
        );
        return Ok(rep);
    }
    if src.key.is_some() {
        return Err(Error::Scene(
            "tiles that need an API key cannot be saved to disk".into(),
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
            "  {}/{} tiles downloaded",
            (k * TILE_BATCH + chunk.len()).min(total),
            total
        );
    }
    if !failed.is_empty() {
        eprintln!("  trying again for the {} that failed", failed.len());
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
