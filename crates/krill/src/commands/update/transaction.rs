//! Durable self-update cutover and rollback.

use std::collections::BTreeSet;
use std::env;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::process::Child;

use krill_client::ConnectOptions;
use serde::{Deserialize, Serialize};

use super::daemon::{self, Session};
use super::fetch::Fetcher;
use super::install::{self, Helper};
use super::release::{Release, Version};
use crate::commands::Error;

#[cfg(test)]
mod tests;

const SESSION_FILES: &[&str] = &[
    "state.json",
    "state.json.backup.0",
    "state.json.backup.1",
    "state.json.recovering",
    "krill.db",
    "krill.db-wal",
    "krill.db-shm",
    "krill.db.backup.0",
    "krill.db.backup.1",
];

pub(super) struct Install {
    dir: PathBuf,
    stage: PathBuf,
    record: PathBuf,
    _lock: File,
}

pub(super) struct Applied {
    pub(super) helper_replaced: bool,
    pub(super) daemon_restarted: bool,
}

#[derive(Deserialize, Serialize)]
struct Journal {
    phase: Phase,
    session: Option<Session>,
    previous: Option<Previous>,
    probe: Option<Session>,
    #[serde(default)]
    pending: Option<u32>,
    helper: Option<Helper>,
    saved_binaries: BTreeSet<String>,
    saved_state: BTreeSet<String>,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
enum Phase {
    Stopping,
    Applying,
    Restarting,
    Committed,
}

#[derive(Deserialize, Serialize)]
struct Previous {
    exe: PathBuf,
    build: String,
}

impl Install {
    pub(super) fn open(dir: &Path) -> Result<Self, Error> {
        let dir = dir.canonicalize()?;
        let install = Self {
            stage: dir.join(".update.work"),
            record: dir.join(".update.journal"),
            _lock: daemon::lock(&dir.join(".krill-update.lock"))?,
            dir,
        };
        if let Some(mut journal) = install.read()? {
            if matches!(journal.phase, Phase::Committed) {
                install.cleanup(&journal)?;
            } else {
                let _session = journal.session.as_ref().map(Session::lock).transpose()?;
                install.rollback(&mut journal)?;
            }
        }
        install::remove_leftovers(&install.dir);
        remove_dir(&install.stage)?;
        Ok(install)
    }

    pub(super) fn apply(
        &self,
        fetcher: &Fetcher,
        release: &Release,
        target: &str,
        options: Option<&ConnectOptions>,
    ) -> Result<Applied, Error> {
        daemon::create_private(&self.stage)?;
        let result = self.apply_staged(fetcher, release, target, options);
        if !self.record.try_exists()? {
            remove_dir(&self.stage)?;
        }
        result
    }

    fn apply_staged(
        &self,
        fetcher: &Fetcher,
        release: &Release,
        target: &str,
        options: Option<&ConnectOptions>,
    ) -> Result<Applied, Error> {
        let unpacked = install::prepare(fetcher, release, target, &self.stage)?;
        self.apply_unpacked(&unpacked, release.version, options)
    }

    fn apply_unpacked(
        &self,
        unpacked: &Path,
        version: Version,
        options: Option<&ConnectOptions>,
    ) -> Result<Applied, Error> {
        let session = options
            .map(|options| Session::from_paths(&options.paths))
            .transpose()?;
        let _session = session.as_ref().map(Session::lock).transpose()?;
        let previous = match session.as_ref().zip(options) {
            Some((session, options)) => previous(session, options)?,
            None => None,
        };
        let probe = (session.is_some() && previous.is_none()).then(Session::isolated);
        let helper = Helper::prepare(unpacked, &self.stage)?;
        let saved_binaries = self.keep_binaries()?;
        let mut journal = Journal {
            phase: Phase::Stopping,
            session,
            previous,
            probe,
            pending: None,
            helper,
            saved_binaries,
            saved_state: BTreeSet::new(),
        };
        self.write(&journal)?;
        let result = self.cutover(&mut journal, unpacked, version);
        if let Err(error) = result {
            if matches!(journal.phase, Phase::Committed) {
                return Err(error);
            }
            return match self.rollback(&mut journal) {
                Ok(()) => Err(error),
                Err(rollback) => Err(Error::failure(format!(
                    "{}. 복구 작업이 남아 있습니다({}). krill update를 다시 실행하세요",
                    error.message, rollback.message
                ))),
            };
        }
        Ok(Applied {
            helper_replaced: journal.helper.is_some(),
            daemon_restarted: journal.previous.is_some(),
        })
    }

    fn cutover(
        &self,
        journal: &mut Journal,
        unpacked: &Path,
        version: Version,
    ) -> Result<(), Error> {
        if journal.previous.is_some()
            && let Some(session) = &journal.session
        {
            session.stop(None)?;
            journal.saved_state = self.keep_state(session)?;
        }
        self.advance(journal, Phase::Applying)?;
        for binary in install::binary_names() {
            let source = unpacked.join(&binary);
            sync_file(&source)?;
            install::replace(&source, &self.dir.join(&binary))?;
        }
        sync_dir(&self.dir)?;
        if let Some(helper) = &journal.helper {
            helper.activate(unpacked)?;
        }
        let mut child = self.start_candidate(journal, version)?;
        if let Err(error) = self.advance(journal, Phase::Committed) {
            if !matches!(journal.phase, Phase::Committed)
                && let Some(child) = &mut child
            {
                daemon::stop_child(child)?;
            }
            return Err(error);
        }
        self.cleanup(journal)
    }

    fn start_candidate(
        &self,
        journal: &mut Journal,
        version: Version,
    ) -> Result<Option<Child>, Error> {
        let Some(session) = journal.probe.as_ref().or(journal.session.as_ref()).cloned() else {
            return Ok(None);
        };
        let executable = self
            .dir
            .join(format!("krill-daemon{}", env::consts::EXE_SUFFIX));
        let expected = daemon::build_id(&executable, version)?;
        let isolated = journal.probe.is_some();
        let mut child = session.start(&executable, &expected, isolated, |pid| {
            self.record_launch(journal, pid)
        })?;
        if isolated {
            daemon::stop_child(&mut child)?;
            Ok(None)
        } else {
            Ok(Some(child))
        }
    }

    fn rollback(&self, journal: &mut Journal) -> Result<(), Error> {
        if matches!(journal.phase, Phase::Applying) {
            if let Some(probe) = &journal.probe {
                probe.stop(journal.pending)?;
            } else if let Some(session) = &journal.session {
                session.stop(journal.pending)?;
                self.restore_state(session, journal)?;
            }
            self.restore_binaries(journal)?;
            if let Some(helper) = &journal.helper {
                helper.rollback(&self.stage)?;
            }
        } else if matches!(journal.phase, Phase::Stopping)
            && journal.previous.is_some()
            && let Some(session) = &journal.session
        {
            session.stop(None)?;
        }
        if !matches!(journal.phase, Phase::Restarting) {
            journal.pending = None;
            self.advance(journal, Phase::Restarting)?;
        }
        if let (Some(session), Some(previous)) = (&journal.session, &journal.previous) {
            match session.wait_for_launch(journal.pending)? {
                Some((_, info)) if info.build_id == previous.build => {}
                Some(_) => return Err(Error::failure("복구한 빌드와 다른 데몬이 실행 중입니다")),
                None => {
                    let session = session.clone();
                    let exe = previous.exe.clone();
                    let build = previous.build.clone();
                    drop(
                        session
                            .start(&exe, &build, false, |pid| self.record_launch(journal, pid))?,
                    );
                }
            }
        }
        self.cleanup(journal)
    }

    fn record_launch(&self, journal: &mut Journal, pid: u32) -> Result<(), Error> {
        journal.pending = Some(pid);
        self.write(journal)
    }

    fn keep_binaries(&self) -> io::Result<BTreeSet<String>> {
        let backup = self.stage.join("binaries");
        daemon::create_private(&backup)?;
        let mut exists = BTreeSet::new();
        for name in install::binary_names() {
            let original = self.dir.join(&name);
            if original.try_exists()? {
                preserve_binary(&original, &backup.join(&name))?;
                let _inserted = exists.insert(name);
            }
        }
        sync_dir(&backup)?;
        Ok(exists)
    }

    fn restore_binaries(&self, journal: &Journal) -> io::Result<()> {
        let backup = self.stage.join("binaries");
        for name in install::binary_names() {
            let dest = self.dir.join(&name);
            if journal.saved_binaries.contains(&name) {
                let tmp = backup.join(format!("{name}.restore"));
                remove_file(&tmp)?;
                preserve_binary(&backup.join(&name), &tmp)?;
                install::replace(&tmp, &dest)?;
            } else {
                remove_file(&dest)?;
            }
        }
        sync_dir(&self.dir)
    }

    fn keep_state(&self, session: &Session) -> io::Result<BTreeSet<String>> {
        let backup = self.stage.join("state");
        daemon::create_private(&backup)?;
        let mut exists = BTreeSet::new();
        let paths = session.paths();
        for name in SESSION_FILES {
            let source = paths.root.join(name);
            if source.try_exists()? {
                copy_synced(&source, &backup.join(name))?;
                let _inserted = exists.insert((*name).to_owned());
            }
        }
        sync_dir(&backup)?;
        Ok(exists)
    }

    fn restore_state(&self, session: &Session, journal: &Journal) -> io::Result<()> {
        let paths = session.paths();
        let backup = self.stage.join("state");
        let tmp = paths.root.join(".update.restore.tmp");
        for name in SESSION_FILES {
            let dest = paths.root.join(name);
            if journal.saved_state.contains(*name) {
                remove_file(&tmp)?;
                copy_synced(&backup.join(name), &tmp)?;
                fs::rename(&tmp, dest)?;
            } else {
                remove_file(&dest)?;
            }
        }
        sync_dir(&paths.root)
    }

    fn advance(&self, journal: &mut Journal, phase: Phase) -> Result<(), Error> {
        let old = journal.phase;
        journal.phase = phase;
        if let Err(error) = self.write(journal) {
            // If rename succeeded, the on-disk phase must guide a retry.
            journal.phase = self.read()?.map_or(old, |record| record.phase);
            return Err(error);
        }
        Ok(())
    }

    fn read(&self) -> Result<Option<Journal>, Error> {
        let file = match File::open(&self.record) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.into()),
        };
        serde_json::from_reader(io::BufReader::new(file))
            .map(Some)
            .map_err(|error| Error::failure(format!("업데이트 기록을 읽지 못했습니다 ({error})")))
    }

    fn write(&self, journal: &Journal) -> Result<(), Error> {
        sync_dir(&self.stage)?;
        let tmp = self.stage.join("journal.tmp");
        let file = File::create(&tmp)?;
        serde_json::to_writer(&file, journal).map_err(io::Error::other)?;
        file.sync_all()?;
        drop(file);
        fs::rename(tmp, &self.record)?;
        sync_dir(&self.dir)?;
        Ok(())
    }

    fn cleanup(&self, journal: &Journal) -> Result<(), Error> {
        if let Some(helper) = &journal.helper {
            helper.cleanup()?;
        }
        if let Some(probe) = &journal.probe {
            remove_dir(&probe.home)?;
        }
        remove_file(&self.record)?;
        sync_dir(&self.dir)?;
        remove_dir(&self.stage)?;
        Ok(())
    }
}

fn previous(session: &Session, options: &ConnectOptions) -> Result<Option<Previous>, Error> {
    if let Some((_, info)) = session.running()? {
        let exe = std::path::absolute(&options.daemon_exe)?;
        return Ok(Some(Previous {
            exe,
            build: info.build_id,
        }));
    }
    if crate::platform::core_locked(&session.paths().core_lock)? {
        return Err(Error::failure(
            "데몬이 상태를 정리하는 중입니다. 종료 후 다시 실행하세요",
        ));
    }
    Ok(None)
}

pub(super) fn copy_synced(source: &Path, target: &Path) -> io::Result<()> {
    let _bytes = fs::copy(source, target)?;
    sync_file(target)
}

fn preserve_binary(source: &Path, target: &Path) -> io::Result<()> {
    // Windows installs can sit on a volume without hard-link support.
    if cfg!(windows) {
        copy_synced(source, target)
    } else {
        fs::hard_link(source, target)
    }
}

fn sync_file(path: &Path) -> io::Result<()> {
    File::options()
        .read(true)
        .write(cfg!(windows))
        .open(path)?
        .sync_all()
}

#[cfg(unix)]
pub(super) fn sync_dir(path: &Path) -> io::Result<()> {
    File::open(path)?.sync_all()
}

// Directory entries cannot be synced through a file handle on this platform.
#[cfg(not(unix))]
#[expect(
    clippy::unnecessary_wraps,
    reason = "callers share one signature across platforms"
)]
pub(super) fn sync_dir(path: &Path) -> io::Result<()> {
    let _ = path;
    Ok(())
}

pub(super) fn remove_file(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

fn remove_dir(path: &Path) -> io::Result<()> {
    match fs::remove_dir_all(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}
