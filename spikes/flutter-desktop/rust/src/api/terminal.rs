use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context, Result, ensure};
use flutter_rust_bridge::frb;
use krill_client::attach::{Stream, StreamEvent};
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{self, Empty, LsResult, RunParams, RunResult, TermState};
use krill_protocol::paths::SessionPaths;

use crate::frb_generated::StreamSink;

const RPC_TIMEOUT: Duration = Duration::from_secs(5);

#[frb(opaque)]
pub struct Attachment {
    stream: Arc<Stream>,
    id: u32,
}

pub fn open_terminal(
    home: String,
    daemon: String,
    slot: u16,
    cols: u16,
    rows: u16,
) -> Result<Attachment> {
    let home = Path::new(&home);
    ensure!(
        home.is_absolute() && home.join(".krill-flutter-spike").is_file(),
        "use tool/spike.sh run or a marked temporary spike home"
    );
    let daemon = PathBuf::from(daemon);
    ensure!(
        daemon.is_absolute() && daemon.is_file(),
        "spike daemon binary is missing"
    );
    let paths = SessionPaths::at(home.into(), "flutter");
    let client = Client::connect(&ConnectOptions::new(paths, daemon))?;
    let label = format!("flutter-spike-{slot}");
    let terms: LsResult = client.call_with_timeout(api::LS, &Empty {}, RPC_TIMEOUT)?;
    let id = if let Some(term) = terms.terms.iter().find(|term| {
        term.label.as_deref() == Some(&label)
            && matches!(term.state, TermState::Running | TermState::Starting)
    }) {
        term.id
    } else {
        let request = RunParams {
            argv: vec!["/bin/zsh".into(), "-f".into(), "-i".into()],
            cwd: home.into(),
            env: vec![
                ("HOME".into(), home.to_string_lossy().into_owned()),
                ("ZDOTDIR".into(), home.to_string_lossy().into_owned()),
                ("TERM".into(), "xterm-256color".into()),
                ("LC_ALL".into(), "en_US.UTF-8".into()),
                ("PS1".into(), "spike%# ".into()),
            ],
            label: Some(label),
            cols,
            rows,
        };
        let created: RunResult = client.call_with_timeout(api::RUN, &request, RPC_TIMEOUT)?;
        created.id
    };
    let deadline = Instant::now() + RPC_TIMEOUT;
    loop {
        match Stream::open_with_timeout(&client, id, cols, rows, RPC_TIMEOUT) {
            Ok(stream) => {
                return Ok(Attachment {
                    stream: Arc::new(stream),
                    id,
                });
            }
            Err(ClientError::Unavailable) if Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(15));
            }
            Err(error) => return Err(error.into()),
        }
    }
}

impl Attachment {
    pub fn id(&self) -> u32 {
        self.id
    }

    pub fn tail_lost(&self) -> bool {
        self.stream.attachment().lost
    }

    pub fn output(&self, sink: StreamSink<Vec<u8>>) -> Result<()> {
        let stream = Arc::clone(&self.stream);
        thread::Builder::new()
            .name("spike-terminal-output".into())
            .spawn(move || {
                loop {
                    match stream.read() {
                        Ok(StreamEvent::Output(bytes)) => {
                            if sink.add(bytes).is_err() {
                                let _ = stream.detach();
                                break;
                            }
                        }
                        Ok(StreamEvent::Closed { reason }) => {
                            if let Some(reason) = reason {
                                let _ = sink.add_error(reason);
                            }
                            break;
                        }
                        Err(error) => {
                            let _ = sink.add_error(error.to_string());
                            break;
                        }
                    }
                }
            })
            .context("cannot spawn output reader")?;
        Ok(())
    }

    #[frb(sync)]
    pub fn write(&self, bytes: Vec<u8>) -> Result<()> {
        self.stream.write_input(&bytes)?;
        Ok(())
    }

    #[frb(sync)]
    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> {
        self.stream.resize(cols, rows)?;
        Ok(())
    }

    pub fn detach(&self) -> Result<()> {
        self.stream.detach()?;
        Ok(())
    }
}
