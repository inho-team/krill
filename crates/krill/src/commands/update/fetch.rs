//! HTTP downloads through the system `curl`.

use std::path::Path;
use std::process::{Command, Stdio};

use super::install::tool_error;
use crate::commands::Error;

/// Largest file `curl` may download, which bounds a malicious or broken release.
const MAX_BYTES: &str = "209715200";

/// Runs `curl` with the protocols the update source allows.
pub(super) struct Fetcher {
    protocols: &'static str,
}

impl Fetcher {
    /// Allows `file://` only when tests point the update source at local files.
    pub(super) const fn new(allow_file: bool) -> Self {
        Self {
            protocols: if allow_file { "=https,file" } else { "=https" },
        }
    }

    /// Returns the response body of `url`.
    pub(super) fn get(&self, url: &str) -> Result<Vec<u8>, Error> {
        self.get_optional(url)?
            .ok_or_else(|| failure(url, b"The requested URL returned error: 404"))
    }

    /// Returns the response body of `url`, or `None` when the server answers 404.
    pub(super) fn get_optional(&self, url: &str) -> Result<Option<Vec<u8>>, Error> {
        let output = self
            .command()
            .args(["-w", "%{stderr}%{http_code}"])
            .arg("--")
            .arg(url)
            .output()
            .map_err(|e| tool_error("curl", &e))?;
        if output.status.success() {
            return Ok(Some(output.stdout));
        }
        // `-w` appends the three-digit HTTP status after curl's own message.
        let split = output.stderr.len().saturating_sub(3);
        let (message, status) = output.stderr.split_at_checked(split).unwrap_or_default();
        if status == b"404" {
            return Ok(None);
        }
        Err(failure(url, message))
    }

    /// Saves `url` to `dest`.
    pub(super) fn download(&self, url: &str, dest: &Path) -> Result<(), Error> {
        let output = self
            .command()
            .arg("-o")
            .arg(dest)
            .arg("--")
            .arg(url)
            .output()
            .map_err(|e| tool_error("curl", &e))?;
        if !output.status.success() {
            return Err(failure(url, &output.stderr));
        }
        Ok(())
    }

    fn command(&self) -> Command {
        let mut command = Command::new("curl");
        let _ = command
            .args([
                "-fsSL",
                "--proto",
                self.protocols,
                "--proto-redir",
                self.protocols,
            ])
            .args(["--max-filesize", MAX_BYTES, "--retry", "2"])
            .args(["-H", "Accept: application/vnd.github+json"])
            .args(["-H", "User-Agent: krill-update"])
            .stdin(Stdio::null());
        command
    }
}

fn failure(url: &str, stderr: &[u8]) -> Error {
    // Retries repeat the same message, so the last line is enough.
    let stderr = String::from_utf8_lossy(stderr);
    let reason = stderr.lines().rev().find(|line| !line.trim().is_empty());
    Error::failure(format!(
        "{url}을(를) 받지 못했습니다 ({}). 네트워크를 확인하세요",
        reason.unwrap_or("원인 불명").trim()
    ))
}
