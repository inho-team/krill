use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::holder::{CoreHello, Msg, Reader, SpawnReq, VERSION, encode};

use super::{
    Holder, HolderConfig, HolderError, Lifecycle, Listener, PlatformError, State, Stream,
    run_with_accept,
};

const TIMEOUT: Duration = Duration::from_secs(5);

pub(super) struct TestDir(pub(super) PathBuf);

impl TestDir {
    pub(super) fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("kh-{name}-{}", std::process::id()));
        assert!(fs::create_dir(&dir).is_ok());
        Self(dir)
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

fn send(stream: &mut Stream, msg: &Msg) -> io::Result<()> {
    let bytes = encode(msg).map_err(io::Error::other)?;
    stream.write_all(&bytes)
}

fn expect_spawn(core: &mut Stream) {
    let mut reader = Reader::new();
    let mut buf = [0; 1024];
    let deadline = Instant::now() + TIMEOUT;
    loop {
        let Some(msg) = reader.next().unwrap() else {
            assert!(Instant::now() < deadline, "holder never acknowledged spawn");
            let count = core.read(&mut buf).unwrap();
            assert!(count != 0, "core closed before confirming spawn");
            reader.push(buf.get(..count).unwrap());
            continue;
        };
        if matches!(msg, Msg::Spawned { term: 1, .. }) {
            return;
        }
        assert!(!matches!(msg, Msg::SpawnFailed { .. }), "{msg:?}");
    }
}

fn wait_until(condition: impl Fn() -> bool) {
    let deadline = Instant::now() + TIMEOUT;
    while !condition() {
        assert!(Instant::now() < deadline, "holder condition timed out");
        thread::sleep(Duration::from_millis(10));
    }
}

fn inject_on_next_connection(mode: &AtomicU8, value: u8, path: &Path) -> Result<(), PlatformError> {
    mode.store(value, Ordering::SeqCst);
    Stream::connect(path)?.shutdown();
    Ok(())
}

pub(super) fn test_holder(dir: &TestDir) -> Option<(Arc<Holder>, Listener)> {
    let socket_path = dir.0.join("hold.sock");
    let listener = match Listener::bind(&socket_path) {
        Ok(listener) => listener,
        Err(PlatformError::Unsupported) => return None,
        Err(error) => panic!("cannot bind holder listener: {error}"),
    };
    let cfg = HolderConfig {
        build_id: "test".into(),
        grace: TIMEOUT,
        restart_core: None,
        socket_path,
    };
    Some((
        Arc::new(Holder {
            cfg,
            state: Mutex::new(State::new(TIMEOUT)),
            changed: Condvar::new(),
        }),
        listener,
    ))
}

#[test]
fn hello_preserves_startup_grace_and_stopping_refuses_connections() {
    let dir = TestDir::new("grace");
    let Some((holder, listener)) = test_holder(&dir) else {
        return;
    };
    let startup = holder.lock().startup;
    let mut core = Stream::connect(&holder.cfg.socket_path).unwrap();
    core.set_read_timeout(TIMEOUT).unwrap();
    assert!(holder.accept_peer(listener.accept().unwrap()));
    let hello = Msg::Hello(CoreHello {
        version: VERSION,
        build_id: "test".into(),
        generation: 1,
    });
    send(&mut core, &hello).unwrap();
    let mut kind = [0; 1];
    core.read_exact(&mut kind).unwrap();
    assert_eq!(kind, [101]);
    assert_eq!(holder.lock().startup, startup);

    holder.lock().lifecycle = Lifecycle::Stopping;
    let mut late = Stream::connect(&holder.cfg.socket_path).unwrap();
    late.set_read_timeout(TIMEOUT).unwrap();
    assert!(!holder.accept_peer(listener.accept().unwrap()));
    let mut goodbye = Vec::new();
    let _count = late.read_to_end(&mut goodbye).unwrap();
    assert_eq!(goodbye, encode(&Msg::Goodbye).unwrap());
}

#[test]
fn accept_error_keeps_terminals_alive() {
    let dir = TestDir::new("accept");
    let socket = dir.0.join("hold.sock");
    let listener = match Listener::bind(&socket) {
        Ok(listener) => listener,
        Err(PlatformError::Unsupported) => return,
        Err(error) => panic!("cannot bind holder listener: {error}"),
    };
    let (done, result) = mpsc::channel();
    let mode = Arc::new(AtomicU8::new(0));
    let inject = Arc::clone(&mode);
    let cfg = HolderConfig {
        build_id: "test".into(),
        grace: TIMEOUT,
        restart_core: None,
        socket_path: socket.clone(),
    };
    let _holder = thread::spawn(move || {
        let accept = move |listener: &Listener| {
            let stream = listener.accept()?;
            match inject.swap(0, Ordering::SeqCst) {
                1 => {
                    stream.shutdown();
                    Err(io::Error::from(io::ErrorKind::ConnectionAborted).into())
                }
                2 => {
                    stream.shutdown();
                    Err(PlatformError::Sys("injected fatal accept error".into()))
                }
                _ => Ok(stream),
            }
        };
        drop(done.send(run_with_accept(listener, cfg, accept)));
    });
    let mut core = Stream::connect(&socket).unwrap();
    core.set_read_timeout(TIMEOUT).unwrap();
    let hello = Msg::Hello(CoreHello {
        version: VERSION,
        build_id: "test".into(),
        generation: 1,
    });
    send(&mut core, &hello).unwrap();
    let script = "for n in {1..150}; do if [ -f finish ]; then : > survived; exit 0; fi; sleep 0.05; done; exit 1";
    send(
        &mut core,
        &Msg::Spawn(SpawnReq {
            term: 1,
            argv: ["/bin/bash", "-c", script].map(str::to_owned).to_vec(),
            cwd: dir.0.clone(),
            env: vec![("PATH".into(), "/bin:/usr/bin".into())],
            cols: 80,
            rows: 24,
        }),
    )
    .unwrap();
    expect_spawn(&mut core);
    inject_on_next_connection(&mode, 1, &socket).unwrap();
    wait_until(|| mode.load(Ordering::SeqCst) == 0);
    let mut resumed = Stream::connect(&socket).unwrap();
    resumed.set_read_timeout(TIMEOUT).unwrap();
    send(&mut resumed, &hello).unwrap();
    let mut greeting = [0; 1];
    resumed.read_exact(&mut greeting).unwrap();
    assert_eq!(greeting, [101]);

    inject_on_next_connection(&mode, 2, &socket).unwrap();
    wait_until(|| !socket.exists());
    fs::write(dir.0.join("finish"), []).unwrap();
    assert!(matches!(
        result.recv_timeout(TIMEOUT).unwrap(),
        Err(HolderError::Accept(_))
    ));
    assert!(dir.0.join("survived").exists());
}
