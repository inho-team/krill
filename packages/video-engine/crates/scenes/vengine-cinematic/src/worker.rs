use super::Config;
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, ChildStdout, Command, Stdio},
    sync::Mutex,
};
use tempfile::{NamedTempFile, TempDir};
use tiny_skia::Pixmap;

const SCRIPT: &str = include_str!("city.py");
pub(super) struct Session {
    dir: TempDir,
    child: Child,
    output: BufReader<ChildStdout>,
    job: Vec<u8>,
}

fn blender() -> PathBuf {
    let mac = PathBuf::from("/Applications/Blender.app/Contents/MacOS/Blender");
    env::var_os("BLENDER")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| if mac.is_file() { mac } else { "blender".into() })
}

impl Session {
    fn start(job: Vec<u8>) -> io::Result<Self> {
        let dir = tempfile::tempdir()?;
        let script = dir.path().join("city.py");
        fs::write(&script, SCRIPT)?;
        fs::write(dir.path().join("job.json"), &job)?;
        let mut child = Command::new(blender())
            .args([
                "-b",
                "--factory-startup",
                "--disable-autoexec",
                "--python-exit-code",
                "1",
                "--python",
            ])
            .arg(script)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| {
                io::Error::other(format!(
                    "check the path of the Blender 5.3 executable (BLENDER). {e}"
                ))
            })?;
        let output = BufReader::new(
            child
                .stdout
                .take()
                .ok_or_else(|| io::Error::other("failed to connect to Blender's output"))?,
        );
        Ok(Self {
            dir,
            child,
            output,
            job,
        })
    }

    fn render(&mut self, elapsed: f32, duration: f32) -> io::Result<Vec<u8>> {
        let input = self
            .child
            .stdin
            .as_mut()
            .ok_or_else(|| io::Error::other("failed to connect to Blender's input"))?;
        writeln!(input, "[{elapsed},{duration}]")?;
        let mut line = String::new();
        loop {
            line.clear();
            if self.output.read_line(&mut line)? == 0 {
                return Err(io::Error::other(format!(
                    "Blender could not finish the frame ({})",
                    self.child.wait()?
                )));
            }
            if line.trim() == "PITTER_FRAME_READY" {
                break;
            }
        }
        let file = self.dir.path().join("render.png");
        let bytes = fs::read(&file)?;
        fs::remove_file(file)?;
        Ok(bytes)
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        self.child.stdin.take();
        let _ = io::copy(&mut self.output, &mut io::sink());
        let _ = self.child.wait();
    }
}

fn cache(job: &[u8], elapsed: f32, duration: f32) -> Option<PathBuf> {
    let base = env::var_os("VENGINE_CACHE_DIR")
        .filter(|p| !p.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|p| PathBuf::from(p).join(".cache/video-engine")))?;
    let mut hash = Sha256::new();
    hash.update(SCRIPT);
    hash.update(job);
    hash.update(duration.to_le_bytes());
    let exe = blender();
    hash.update(exe.as_os_str().as_encoded_bytes());
    if let Ok(modified) = fs::metadata(exe).and_then(|m| m.modified()) {
        hash.update(format!("{modified:?}"))
    }
    Some(
        base.join("cinematic")
            .join(format!("{:x}", hash.finalize()))
            .join(format!("{:08x}.png", elapsed.to_bits())),
    )
}

fn decode(bytes: &[u8], pm: &mut Pixmap) -> io::Result<()> {
    let img = Pixmap::decode_png(bytes).map_err(io::Error::other)?;
    if img.width() != pm.width() || img.height() != pm.height() {
        return Err(io::Error::other(
            "Blender's output has a different resolution",
        ));
    }
    pm.data_mut().copy_from_slice(img.data());
    Ok(())
}

pub(super) fn frame(
    worker: &Mutex<Option<Session>>,
    config: &Config,
    pm: &mut Pixmap,
    elapsed: f32,
    duration: f32,
) -> io::Result<()> {
    let mut settings = serde_json::to_value(config)?;
    settings["size"] = serde_json::json!([pm.width(), pm.height()]);
    let job = serde_json::to_vec(&settings)?;
    let path = cache(&job, elapsed, duration);
    let mut guard = worker
        .lock()
        .map_err(|_| io::Error::other("Blender session error"))?;
    if let Some(ref file) = path
        && let Ok(data) = fs::read(file)
        && decode(&data, pm).is_ok()
    {
        return Ok(());
    }
    if guard.as_ref().is_none_or(|s| s.job != job) {
        *guard = Some(Session::start(job)?);
    }
    let session = guard
        .as_mut()
        .ok_or_else(|| io::Error::other("no Blender session"))?;
    let bytes = session.render(elapsed, duration)?;
    decode(&bytes, pm)?;
    if let Some(file) = path
        && let Some(dir) = file.parent()
        && fs::create_dir_all(dir).is_ok()
        && let Ok(mut tmp) = NamedTempFile::new_in(dir)
        && tmp.write_all(&bytes).is_ok()
    {
        let _ = tmp.persist(&file);
    }
    Ok(())
}
