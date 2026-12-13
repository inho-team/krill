//! Typed call helpers shared by the bridge's per-method functions.

pub(crate) mod convert;

use anyhow::{Result, anyhow};
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::api::session::Session;

/// Calls `method` with serialized `params` and decodes the result as `R`.
///
/// Uses the same timeouts and `rpc:<code>:<message>` errors as [`Session::call`].
///
/// # Errors
/// Returns the daemon's `rpc:` error, or `decode:<method>:<error>` when the
/// result does not match `R`.
pub(crate) async fn typed_call<P: Serialize, R: DeserializeOwned>(
    session: &Session,
    method: &'static str,
    params: &P,
) -> Result<R> {
    let params = serde_json::to_value(params)?;
    let result = session.call_value(method.to_owned(), params).await?;
    serde_json::from_value(result).map_err(|error| anyhow!("decode:{method}:{error}"))
}

/// Calls `method` and treats any successful result (`null`, `{}`, ...) as done.
///
/// # Errors
/// Returns the daemon's `rpc:` error or a serialization failure.
pub(crate) async fn typed_call_unit<P: Serialize>(
    session: &Session,
    method: &'static str,
    params: &P,
) -> Result<()> {
    let params = serde_json::to_value(params)?;
    drop(session.call_value(method.to_owned(), params).await?);
    Ok(())
}

#[cfg(all(test, unix))]
pub(crate) mod tests {
    use std::fs;
    use std::io::{Read, Write};
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::thread::{self, JoinHandle};
    use std::time::Duration;

    use anyhow::{Context as _, Result, anyhow, ensure};
    use flutter_rust_bridge::for_generated::SimpleAsyncRuntime;
    use krill_client::{Client, ConnectOptions};
    use krill_protocol::paths::SessionPaths;
    use krill_protocol::rpc::{Request, Response, RpcError};
    use krill_protocol::wire::{self, Frame, FrameReader, Kind};
    use serde::Deserialize;
    use serde_json::{Value, json};

    use super::{typed_call, typed_call_unit};
    use crate::api::session::Session;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    #[derive(Debug, Deserialize, PartialEq)]
    struct Needs {
        count: u32,
    }

    /// Serves one canned result, then returns the client session.
    fn serve(
        result: Result<Value, RpcError>,
    ) -> Result<(Session, JoinHandle<Result<()>>, PathBuf)> {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = PathBuf::from(format!("/tmp/kbr-rpc-{}-{n}", std::process::id()));
        let paths = SessionPaths::at(home.clone(), "t");
        fs::create_dir_all(&paths.root)?;
        let listener = UnixListener::bind(&paths.core_sock)?;
        let server = thread::spawn(move || reply_once(&listener, result));
        let client = Client::connect_unversioned(&ConnectOptions::new(paths, PathBuf::new()))?;
        Ok((Session::new(Arc::new(client), true), server, home))
    }

    fn reply_once(listener: &UnixListener, result: Result<Value, RpcError>) -> Result<()> {
        let (mut socket, _) = listener.accept()?;
        socket.set_read_timeout(Some(Duration::from_secs(5)))?;
        let request = read_request(&mut socket)?;
        let payload = serde_json::to_vec(&Response {
            id: request.id,
            result,
        })?;
        let frame = Frame {
            channel: 0,
            kind: Kind::Data,
            payload,
        };
        socket.write_all(&wire::encode(&frame)?)?;
        Ok(())
    }

    fn read_request(socket: &mut UnixStream) -> Result<Request> {
        next_request(socket, &mut FrameReader::new())
    }

    /// Answers each request on one connection with the next scripted
    /// result, then returns what the call produced and the `(method, params)`
    /// the bridge sent.
    pub(crate) fn run_script<T>(
        script: Vec<Result<Value, RpcError>>,
        call: impl AsyncFnOnce(&Session) -> T,
    ) -> Result<(T, Vec<(String, Value)>)> {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = PathBuf::from(format!("/tmp/kbr-rpc-{}-{n}", std::process::id()));
        let paths = SessionPaths::at(home.clone(), "t");
        fs::create_dir_all(&paths.root)?;
        let listener = UnixListener::bind(&paths.core_sock)?;
        let server = thread::spawn(move || reply_script(&listener, script));
        let client = Client::connect_unversioned(&ConnectOptions::new(paths, PathBuf::new()))?;
        let session = Session::new(Arc::new(client), true);
        let output = SimpleAsyncRuntime::default().0.block_on(call(&session));
        drop(session);
        let sent = server
            .join()
            .map_err(|_| anyhow!("server thread panicked"))??;
        fs::remove_dir_all(home)?;
        Ok((output, sent))
    }

    fn reply_script(
        listener: &UnixListener,
        script: Vec<Result<Value, RpcError>>,
    ) -> Result<Vec<(String, Value)>> {
        let (mut socket, _) = listener.accept()?;
        socket.set_read_timeout(Some(Duration::from_secs(5)))?;
        let mut frames = FrameReader::new();
        let mut sent = Vec::new();
        for result in script {
            let request = next_request(&mut socket, &mut frames)?;
            sent.push((request.method, request.params));
            let payload = serde_json::to_vec(&Response {
                id: request.id,
                result,
            })?;
            let frame = Frame {
                channel: 0,
                kind: Kind::Data,
                payload,
            };
            socket.write_all(&wire::encode(&frame)?)?;
        }
        Ok(sent)
    }

    fn next_request(socket: &mut UnixStream, frames: &mut FrameReader) -> Result<Request> {
        let mut bytes = [0; 4096];
        loop {
            if let Some(frame) = frames.next()? {
                return Ok(serde_json::from_slice(&frame.payload)?);
            }
            let count = socket.read(&mut bytes)?;
            ensure!(count != 0, "bridge closed before sending its request");
            frames.push(bytes.get(..count).context("read exceeds the buffer")?);
        }
    }

    pub(crate) fn run<T>(
        result: Result<Value, RpcError>,
        call: impl AsyncFnOnce(&Session) -> T,
    ) -> Result<T> {
        let (session, server, home) = serve(result)?;
        let output = SimpleAsyncRuntime::default().0.block_on(call(&session));
        server
            .join()
            .map_err(|_| anyhow!("server thread panicked"))??;
        fs::remove_dir_all(home)?;
        Ok(output)
    }

    #[test]
    fn typed_call_unit_accepts_null_and_object() {
        for result in [Value::Null, json!({})] {
            run(Ok(result), async |session| {
                typed_call_unit(session, "git.stage", &json!({}))
                    .await
                    .unwrap();
            })
            .unwrap();
        }
    }

    #[test]
    fn typed_call_keeps_rpc_error_format() {
        let error = RpcError {
            code: -32004,
            message: "unavailable".into(),
            data: None,
        };
        let failure = run(Err(error), async |session| {
            typed_call::<_, Value>(session, "ls", &json!({}))
                .await
                .unwrap_err()
        })
        .unwrap();
        assert_eq!(failure.to_string(), "rpc:-32004:unavailable");
    }

    #[test]
    fn typed_call_reports_decode_failure() {
        let failure = run(Ok(json!({})), async |session| {
            typed_call::<_, Needs>(session, "ls", &json!({}))
                .await
                .unwrap_err()
        })
        .unwrap();
        assert!(failure.to_string().starts_with("decode:ls:"), "{failure}");
    }

    #[test]
    fn fs_read_without_hash_is_a_decode_error() {
        let failure = run(Ok(json!({"text": "x"})), async |session| {
            session.fs_read("/f".into()).await.unwrap_err()
        })
        .unwrap();
        assert!(
            failure.to_string().starts_with("decode:fs.read:"),
            "{failure}"
        );
    }

    #[test]
    fn typed_call_decodes_a_matching_result() {
        let value = run(Ok(json!({"count": 3})), async |session| {
            typed_call::<_, Needs>(session, "ls", &json!({}))
                .await
                .unwrap()
        })
        .unwrap();
        assert_eq!(value, Needs { count: 3 });
    }
}
