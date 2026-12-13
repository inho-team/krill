//! Host worktrees and export of local host content.

use std::collections::BTreeSet;
use std::error::Error;
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, BufRead, BufReader, Cursor, Seek};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use base64::{Engine, engine::general_purpose::STANDARD};
use krill_ai::bots::registry::{Bot, validate_name};
use krill_ai::wiki::index::render_index;
use krill_ai::wiki::page::{parse, validate_path};
use krill_ai::wiki::share::format::{CuratorFile, HostFile, HostsFile};
use krill_ai::wiki::share::names;
use krill_core::remote::hosts::clean_name;
use krill_ide::editor::file::write_atomic;
use krill_ide::git::{self, sync};
use krill_protocol::errors::NOT_FOUND;
use rustix::fs::{Mode, OFlags, open};

use crate::paths::hosts_root;
use crate::runtime::diagnostic;
use crate::server::Server;
use crate::wiki::{Wiki, wiki_root};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

const MAIN: &str = "refs/heads/main";
const CURATOR_MANIFEST: &str = ".krill/curator.toml";
const HOSTS_MANIFEST: &str = ".krill/hosts.toml";
const HOST_FILE: &str = "host.toml";
const FACTS_FILE: &str = "facts.md";
const INDEX_FILE: &str = "index.md";
const MAX_INDEX_BYTES: usize = 1 << 20;
const MAX_EXPORT_PATH_BYTES: usize = 1 << 20;
static NEXT_COPY: AtomicU64 = AtomicU64::new(0);

/// Local membership verified against the roster committed on `main`.
pub(crate) struct LocalHost {
    id: String,
    name: String,
    folder: String,
}

impl LocalHost {
    /// Returns the full name of this host's writable ref.
    pub(crate) fn ref_name(&self) -> String {
        format!("refs/krill/hosts/{}", self.id)
    }
}

/// Returns the local roster entry under the wiki lock, or `None` when sharing is inactive.
///
/// # Errors
///
/// Returns an error for invalid committed manifests or an inaccessible repository or identity.
pub(crate) fn local_host(server: &Server, wiki: &Wiki<'_>) -> Result<Option<LocalHost>> {
    if !default_session() {
        return Ok(None);
    }
    let repo = wiki.root.canonicalize()?;
    let Some(main) = main_manifest_tip(&repo)? else {
        return Ok(None);
    };
    let Some(curator) = manifest(&repo.join(CURATOR_MANIFEST), &main)? else {
        return Ok(None);
    };
    let Some(roster) = manifest(&repo.join(HOSTS_MANIFEST), &main)? else {
        return Ok(None);
    };
    let curator = CuratorFile::parse(&curator)?;
    let roster = HostsFile::parse(&roster)?;
    validate_roster(&roster, &curator)?;
    let identity = server.host_identity()?;
    let id = names::host_id(&identity.public);
    let Some(entry) = roster.hosts.iter().find(|entry| entry.id == id) else {
        return Ok(None);
    };
    if entry.public_key != STANDARD.encode(identity.public) {
        return Err(io::Error::other("local host key does not match the roster").into());
    }
    let ordered: Vec<_> = roster
        .hosts
        .iter()
        .zip(0_i64..)
        .map(|(entry, rank)| (entry.id.clone(), entry.name.clone(), rank))
        .collect();
    let folder = names::assign_folders(&ordered)
        .remove(&id)
        .ok_or_else(|| io::Error::other("local host has no folder assignment"))?;
    Ok(Some(LocalHost {
        id,
        name: entry.name.clone(),
        folder,
    }))
}

fn default_session() -> bool {
    std::env::var_os("KRILL_SESSION").is_none_or(|session| session == "default")
}

fn open_shared_candidate(server: &Server) -> Result<Option<Wiki<'_>>> {
    if !default_session() {
        return Ok(None);
    }
    let root = wiki_root()?;
    if !root.join(".git").is_dir() || main_manifest_tip(&root)?.is_none() {
        return Ok(None);
    }
    server
        .wiki
        .open()
        .map(Some)
        .map_err(|error| io::Error::other(error.message).into())
}

fn main_manifest_tip(repo: &Path) -> Result<Option<String>> {
    let Some(tip) = sync::rev_parse(repo, MAIN)? else {
        return Ok(None);
    };
    let paths = sync::changed_paths(repo, None, &tip)?;
    let usable = [CURATOR_MANIFEST, HOSTS_MANIFEST]
        .iter()
        .all(|manifest| paths.iter().any(|path| path == manifest));
    Ok(usable.then_some(tip))
}

fn manifest(path: &Path, commit: &str) -> Result<Option<String>> {
    match git::show(path, commit) {
        Ok(bytes) => Ok(Some(String::from_utf8(bytes)?)),
        Err(error) if error.code() == NOT_FOUND => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn validate_roster(roster: &HostsFile, curator: &CuratorFile) -> Result<()> {
    let mut ids = BTreeSet::new();
    for entry in &roster.hosts {
        let key = STANDARD.decode(&entry.public_key)?;
        let key = <[u8; 32]>::try_from(key.as_slice())?;
        if names::host_id(&key) != entry.id
            || clean_name(&entry.name).is_none()
            || !ids.insert(&entry.id)
        {
            return Err(io::Error::other("invalid or repeated host roster entry").into());
        }
    }
    if !ids.contains(&curator.host) {
        return Err(io::Error::other("curator is missing from the host roster").into());
    }
    Ok(())
}

/// Opens or creates the local host's detached checkout without staging other refs.
///
/// Keep the caller's wiki guard held while using the returned path.
///
/// # Errors
///
/// Returns an error if the folder belongs to another checkout or Git cannot open it.
pub(crate) fn ensure_worktree(wiki: &Wiki<'_>, host: &LocalHost) -> Result<PathBuf> {
    let repo = wiki.root.canonicalize()?;
    let root = std::path::absolute(hosts_root()?)?;
    // Resolve the parent before creating a configured directory to avoid placing it in the wiki.
    let parent = root
        .ancestors()
        .skip(1)
        .find(|parent| parent.is_dir())
        .ok_or_else(|| io::Error::other("hosts root has no existing ancestor"))?;
    if parent.canonicalize()?.starts_with(&repo)
        || root.starts_with(&repo)
        || root
            .canonicalize()
            .is_ok_and(|root| root.starts_with(&repo))
    {
        return Err(io::Error::other("hosts root must be outside the wiki worktree").into());
    }
    crate::platform::private_dir(&root)?;
    let worktree = root.canonicalize()?.join(&host.folder);
    let name = host.ref_name();
    let previous = sync::rev_parse(&repo, &name)?;
    if existing_worktree(&repo, &worktree, host, previous.as_deref())? {
        let tip = previous.ok_or_else(|| io::Error::other("existing host worktree has no ref"))?;
        let checked_out = git::head(&worktree)?;
        if checked_out != tip {
            if !sync::is_ancestor(&repo, &checked_out, &tip)? {
                return Err(io::Error::other("host worktree has unpublished commits").into());
            }
            sync::checkout_detached(&worktree, &tip)?;
        }
    } else if let Some(tip) = previous {
        sync::worktree_add_detached(&repo, &worktree, &tip)?;
    } else {
        let empty = sync::create_empty_host_commit(&repo)?;
        sync::update_ref(&repo, &name, &empty, None)?;
        sync::worktree_add_detached(&repo, &worktree, &empty)?;
    }
    Ok(worktree)
}

fn existing_worktree(
    repo: &Path,
    path: &Path,
    host: &LocalHost,
    tip: Option<&str>,
) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.into()),
        Ok(metadata) if metadata.is_dir() => {}
        Ok(_) => return Err(io::Error::other("host worktree path is not a directory").into()),
    }
    if !fs::symlink_metadata(path.join(".git")).is_ok_and(|meta| meta.is_file())
        || git::main_worktree(path)?.canonicalize()? != repo
        || git::toplevel(path)?.canonicalize()? != path
        || git::current_branch(path)?.is_some()
    {
        return Err(io::Error::other("occupied host worktree path").into());
    }
    let owned = if let Some(text) = manifest(&path.join(HOST_FILE), "HEAD")? {
        HostFile::parse(&text)?.id == host.id
    } else {
        Some(git::head(path)?.as_str()) == tip
    };
    if !owned {
        return Err(io::Error::other("worktree belongs to a different host").into());
    }
    Ok(true)
}

/// Updates local host metadata and facts from daemon state, returning whether its ref advanced.
///
/// Takes the wiki lock internally. Call after releasing store and agent update locks.
///
/// # Errors
///
/// Returns an error if daemon state, the checkout, or a Git write is unavailable.
pub(crate) fn write_facts(server: &Server) -> Result<bool> {
    let Some(wiki) = open_shared_candidate(server)? else {
        return Ok(false);
    };
    let Some(host) = local_host(server, &wiki)? else {
        return Ok(false);
    };
    let path = ensure_worktree(&wiki, &host)?;
    write_host_files(server, &wiki, &host, &path)
}

fn write_host_files(
    server: &Server,
    wiki: &Wiki<'_>,
    host: &LocalHost,
    path: &Path,
) -> Result<bool> {
    let metadata = HostFile {
        id: host.id.clone(),
        name: host.name.clone(),
        addresses: server.host_addresses()?,
        krill_version: env!("CARGO_PKG_VERSION").into(),
    };
    let facts_text = facts(server)?;
    write_generated(&path.join(HOST_FILE), metadata.render()?.as_bytes())?;
    write_generated(&path.join(FACTS_FILE), facts_text.as_bytes())?;
    let index =
        manifest(&path.join(INDEX_FILE), "HEAD")?.is_none() && write_index(wiki, host, path)?;
    let facts = commit(
        wiki,
        host,
        path,
        "호스트 정보 갱신",
        &[HOST_FILE, FACTS_FILE],
    )?;
    Ok(index || facts)
}

fn facts(server: &Server) -> Result<String> {
    let layout = server.store.with(|store| store.layout())?;
    let machine = rustix::system::uname();
    let mut out = String::from("# 머신 정보\n\n");
    writeln!(out, "- OS: {}", std::env::consts::OS)?;
    writeln!(out, "- 머신 이름: {}", machine.nodename().to_string_lossy())?;
    out.push_str("\n## 에이전트 CLI\n\n");
    for (agent, observed) in server.agent_updates.known_installed() {
        writeln!(
            out,
            "- {} {}",
            agent.command(),
            observed.version().unwrap_or("버전 미확인")
        )?;
    }
    out.push_str("\n## 작업 공간\n\n");
    for space in layout.spaces {
        writeln!(
            out,
            "- {} ({})",
            space.name.escape_debug(),
            space.path.escape_debug()
        )?;
    }
    Ok(out)
}

/// Rebuilds the index from the current committed local host pages and advances only its ref.
///
/// The caller holds the wiki lock and has opened the local checkout with `ensure_worktree`.
///
/// # Errors
///
/// Returns an error if reading a committed page or publishing the index fails.
pub(crate) fn write_index(wiki: &Wiki<'_>, host: &LocalHost, path: &Path) -> Result<bool> {
    let mut pages = Vec::new();
    let mut budget = MAX_INDEX_BYTES;
    let tip = git::head(path)?;
    for relative in sync::changed_paths(path, None, &tip)? {
        if validate_path(&relative).is_err() {
            continue;
        }
        let text = String::from_utf8(git::show(&path.join(&relative), &tip)?)?;
        let mut page = parse(&relative, &text);
        page.body = String::new();
        if let Some(front) = &mut page.front {
            front.sources = Vec::new();
        }
        let labels = page
            .front
            .as_ref()
            .map_or(0, |front| front.title.len() + front.summary.len());
        budget = budget
            .checked_sub(relative.len() + labels)
            .ok_or_else(|| io::Error::other("host index metadata exceeds 1 MiB"))?;
        pages.push(page);
    }
    let mut index = render_index(&pages);
    index.push_str("\n- [머신 정보](facts.md)\n");
    write_generated(&path.join(INDEX_FILE), index.as_bytes())?;
    commit(wiki, host, path, "호스트 위키 목차 갱신", &[INDEX_FILE])
}

/// Exports one local bot's original memory and reports whether the local host ref advanced.
///
/// Call after the memory write commits, with the bot memory lock held and without a wiki guard.
/// This takes the wiki lock internally. A failure leaves the bot's original write intact.
///
/// # Errors
///
/// Returns an error if the source, generated checkout, or Git commit cannot be updated.
pub(crate) fn export_bot(server: &Server, bot: &Bot) -> Result<bool> {
    let Some(wiki) = open_shared_candidate(server)? else {
        return Ok(false);
    };
    let Some(host) = local_host(server, &wiki)? else {
        return Ok(false);
    };
    validate_name(&bot.name)?;
    let path = ensure_worktree(&wiki, &host)?;
    if manifest(&path.join(HOST_FILE), "HEAD")?.is_none()
        || manifest(&path.join(INDEX_FILE), "HEAD")?.is_none()
    {
        let _changed = write_host_files(server, &wiki, &host, &path)?;
    }
    let bots = path.join("bots");
    ensure_dir(&bots)?;
    let dest = bots.join(&bot.name);
    ensure_dir(&dest)?;
    let files = export_memory(bot, &dest)?;
    let paths: Vec<_> = files.iter().map(String::as_str).collect();
    commit(&wiki, &host, &path, "봇 메모리 내보내기", &paths)
}

fn commit(
    wiki: &Wiki<'_>,
    host: &LocalHost,
    path: &Path,
    message: &str,
    files: &[&str],
) -> Result<bool> {
    let previous = git::head(path)?;
    let Some(commit) = sync::commit_host_paths(path, message, files)? else {
        return Ok(false);
    };
    if let Err(error) = sync::update_ref(&wiki.root, &host.ref_name(), &commit, Some(&previous)) {
        // Only roll back the checkout if it still points at the commit we just created.
        if git::head(path).is_ok_and(|head| head == commit)
            && let Err(rollback) = sync::checkout_detached(path, &previous)
        {
            diagnostic(format_args!(
                "cannot restore host checkout after an unpublished commit: {rollback}"
            ));
        }
        return Err(error.into());
    }
    Ok(true)
}

/// Runs the post-write export and reports failures without rolling back the memory write.
pub(crate) fn report_bot_export(server: &Server, bot: &Bot) {
    if let Err(error) = export_bot(server, bot) {
        diagnostic(format_args!(
            "cannot export memory for {}: {error}",
            bot.name
        ));
    }
}

fn ensure_dir(path: &Path) -> io::Result<()> {
    match crate::platform::private_dir_new(path) {
        Ok(()) => Ok(()),
        Err(error)
            if error.kind() == io::ErrorKind::AlreadyExists
                && fs::symlink_metadata(path)?.is_dir() =>
        {
            Ok(())
        }
        Err(error) => Err(error),
    }
}

fn export_memory(bot: &Bot, dest: &Path) -> io::Result<Vec<String>> {
    let home = &bot.home;
    if !fs::symlink_metadata(home)?.is_dir() {
        return Err(io::Error::other("bot home is not a directory"));
    }
    let source = std::env::home_dir()
        .and_then(|user| home.strip_prefix(user).ok())
        .map_or_else(
            || home.display().to_string(),
            |path| format!("~/{}", path.display()),
        );
    let readme = format!(
        "원본: {}\n\n이 폴더에는 데몬이 봇 메모리 사본을 씁니다.\n",
        source.escape_debug()
    );
    write_generated(&dest.join("README.md"), readme.as_bytes())?;
    let prefix = format!("bots/{}/", bot.name);
    let mut files = vec![format!("{prefix}README.md")];
    if copy_regular(&home.join("MEMORY.md"), &dest.join("MEMORY.md"))? {
        files.push(format!("{prefix}MEMORY.md"));
    }
    let archives = home.join("memory");
    match fs::symlink_metadata(&archives) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(files),
        Err(error) => return Err(error),
        Ok(meta) if !meta.is_dir() => {
            return Err(io::Error::other("bot archives are not a directory"));
        }
        Ok(_) => {}
    }
    let mut path_bytes: usize = files.iter().map(|file| file.len() + 1).sum();
    for entry in fs::read_dir(archives)? {
        let entry = entry?;
        if let Ok(name) = entry.file_name().into_string()
            && archive_name(&name)
            && entry.file_type()?.is_file()
            && copy_regular(&entry.path(), &dest.join(&name))?
        {
            path_bytes += prefix.len() + name.len() + 1;
            if path_bytes > MAX_EXPORT_PATH_BYTES {
                return Err(io::Error::other("bot archive paths exceed 1 MiB"));
            }
            files.push(format!("{prefix}{name}"));
        }
    }
    Ok(files)
}

fn write_generated(path: &Path, content: &[u8]) -> io::Result<()> {
    if let Some(file) = regular_file(path)?
        && same_contents(&mut BufReader::new(file), &mut Cursor::new(content))?
    {
        return Ok(());
    }
    write_atomic(path, content)
}

fn archive_name(name: &str) -> bool {
    matches!(
        name.as_bytes(),
        [
            b'l',
            b'o',
            b'g',
            b'-',
            b'0'..=b'9',
            b'0'..=b'9',
            b'0'..=b'9',
            b'0'..=b'9',
            b'-',
            b'0'..=b'9',
            b'0'..=b'9',
            b'.',
            b'm',
            b'd'
        ]
    ) && name
        .get(9..11)
        .is_some_and(|month| ("01"..="12").contains(&month))
}

fn regular_file(path: &Path) -> io::Result<Option<File>> {
    match open(
        path,
        OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
        Mode::empty(),
    ) {
        Ok(fd) => {
            let file = File::from(fd);
            if !file.metadata()?.is_file() {
                return Err(io::Error::other("expected a regular memory file"));
            }
            Ok(Some(file))
        }
        Err(rustix::io::Errno::NOENT) => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn copy_regular(source: &Path, dest: &Path) -> io::Result<bool> {
    let Some(mut source) = regular_file(source)? else {
        return Ok(false);
    };
    if let Some(existing) = regular_file(dest)? {
        if same_file(&source, &existing)? {
            return Ok(true);
        }
        source.rewind()?;
    }
    let sequence = NEXT_COPY.fetch_add(1, Ordering::Relaxed);
    let temp = dest.with_file_name(format!(".krill-copy-{}-{sequence}", std::process::id()));
    let mut output = crate::platform::private_file(&temp)?;
    let copy = (|| {
        let _copied = io::copy(&mut source, &mut output)?;
        output.sync_all()?;
        fs::rename(&temp, dest)
    })();
    if copy.is_err() {
        let _removed = fs::remove_file(temp);
    }
    copy.map(|()| true)
}

fn same_file(source: &File, dest: &File) -> io::Result<bool> {
    if source.metadata()?.len() != dest.metadata()?.len() {
        return Ok(false);
    }
    same_contents(&mut BufReader::new(source), &mut BufReader::new(dest))
}

fn same_contents(source: &mut impl BufRead, dest: &mut impl BufRead) -> io::Result<bool> {
    loop {
        let a = source.fill_buf()?;
        let b = dest.fill_buf()?;
        let len = a.len().min(b.len());
        if a.get(..len) != b.get(..len) || len == 0 {
            return Ok(a == b);
        }
        source.consume(len);
        dest.consume(len);
    }
}
