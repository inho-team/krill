use std::fs::{self, DirBuilder, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::Value;

use super::Error;

const MAX_AGE: Duration = Duration::from_hours(24);

pub(super) fn save(session: &Path, result: &mut Value) -> Result<(), Error> {
    let Some(screenshot) = result.get_mut("screenshot").and_then(Value::as_object_mut) else {
        return Ok(());
    };
    let Some(data) = screenshot.remove("data") else {
        return Ok(());
    };
    let suffix = match screenshot.get("format").and_then(Value::as_str) {
        Some("png") => "png",
        Some("jpeg") => "jpg",
        _ => return Err(Error::failure("스크린샷 파일 형식을 확인할 수 없습니다.")),
    };
    let bytes = data
        .as_str()
        .and_then(|encoded| STANDARD.decode(encoded).ok())
        .ok_or_else(|| Error::failure("스크린샷 데이터를 읽을 수 없습니다."))?;
    let home = session
        .ancestors()
        .nth(2)
        .ok_or_else(|| Error::failure("Krill 데이터 경로를 확인할 수 없습니다."))?;
    let directory = home.join("tmp/screenshots");
    create_directory(&directory)?;
    let now = SystemTime::now();
    prune(&directory, now)?;
    let path = write_image(&directory, suffix, &bytes, now)?;
    drop(screenshot.insert(
        "path".into(),
        Value::String(path.to_string_lossy().into_owned()),
    ));
    Ok(())
}

fn create_directory(directory: &Path) -> io::Result<()> {
    let mut builder = DirBuilder::new();
    let _builder = builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let _builder = builder.mode(0o700);
    }
    builder.create(directory)?;
    if fs::symlink_metadata(directory)?.is_dir() {
        Ok(())
    } else {
        Err(io::ErrorKind::NotADirectory.into())
    }
}

fn prune(directory: &Path, now: SystemTime) -> io::Result<()> {
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let metadata = match fs::symlink_metadata(entry.path()) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        if metadata.is_file()
            && now
                .duration_since(metadata.modified()?)
                .is_ok_and(|age| age > MAX_AGE)
        {
            match fs::remove_file(entry.path()) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
        }
    }
    Ok(())
}

fn write_image(
    directory: &Path,
    suffix: &str,
    bytes: &[u8],
    now: SystemTime,
) -> io::Result<PathBuf> {
    let stamp = now
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_nanos();
    let path = directory.join(format!("{stamp}-{}.{suffix}", std::process::id()));
    let mut options = OpenOptions::new();
    let _options = options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _options = options.mode(0o600);
    }
    let mut file = options.open(&path)?;
    if let Err(error) = file.write_all(bytes) {
        drop(file);
        drop(fs::remove_file(&path));
        return Err(error);
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use std::{env, process};

    use serde_json::json;

    use super::{Duration, MAX_AGE, SystemTime, UNIX_EPOCH, Value, fs, save};

    #[test]
    fn saves_screenshot_and_prunes_files_older_than_a_day() {
        let now = SystemTime::now();
        let stamp = now
            .duration_since(UNIX_EPOCH)
            .expect("current time")
            .as_nanos();
        let directory = env::temp_dir().join(format!("krill-screenshot-{}-{stamp}", process::id()));
        let screenshots = directory.join("tmp/screenshots");
        fs::create_dir_all(&screenshots).expect("screenshot directory");
        let old = screenshots.join("old.png");
        let recent = screenshots.join("recent.png");
        fs::File::create(&old)
            .expect("old screenshot")
            .set_modified(now - MAX_AGE - Duration::from_secs(1))
            .expect("last modified");
        fs::write(&recent, b"recent").expect("recent screenshot");
        let mut result = json!({"screenshot": {"data": "AQID", "format": "png", "width": 3}});
        let saved = save(&directory.join("sessions/default"), &mut result);
        let path = result.pointer("/screenshot/path").and_then(Value::as_str);
        let bytes = path.map(fs::read);
        let pruned = !old.exists() && recent.exists();
        fs::remove_dir_all(directory).expect("remove test screenshots");
        assert!(saved.is_ok());
        assert!(pruned);
        assert!(result.pointer("/screenshot/data").is_none());
        assert_eq!(bytes.expect("path").expect("saved image"), [1, 2, 3]);
    }
}
