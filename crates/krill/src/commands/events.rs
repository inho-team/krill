use std::io::ErrorKind;
use std::thread;
use std::time::Duration;

use krill_client::events::Events;
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::Event;

use super::Error;
use crate::output;

const INITIAL_BACKOFF: Duration = Duration::from_millis(100);
const MAX_BACKOFF: Duration = Duration::from_secs(2);

pub(super) fn execute(options: &ConnectOptions, json: bool) -> Result<(), Error> {
    let mut events = subscribe(options)?;
    loop {
        match events.next() {
            Ok(event) => output::event(&event, json)?,
            Err(error) if retryable(&error) => {
                drop(events);
                events = reconnect(options, json)?;
            }
            Err(error) => return Err(error.into()),
        }
    }
}

fn subscribe(options: &ConnectOptions) -> Result<Events, ClientError> {
    Events::subscribe(&Client::connect(options)?)
}

fn reconnect(options: &ConnectOptions, json: bool) -> Result<Events, Error> {
    let mut backoff = INITIAL_BACKOFF;
    loop {
        thread::sleep(backoff);
        backoff = (backoff * 2).min(MAX_BACKOFF);
        match subscribe(options).and_then(|mut events| Ok((events.next()?, events))) {
            Ok((snapshot @ Event::Snapshot { .. }, events)) => {
                output::reconnected(json)?;
                output::event(&snapshot, json)?;
                return Ok(events);
            }
            Ok(_) => {
                let error = ClientError::Protocol("expected a subscription snapshot".into());
                return Err(error.into());
            }
            Err(error) if retryable(&error) => {}
            Err(error) => return Err(error.into()),
        }
    }
}

fn retryable(error: &ClientError) -> bool {
    match error {
        ClientError::DaemonExited | ClientError::Timeout => true,
        ClientError::Io(error) => matches!(
            error.kind(),
            ErrorKind::NotFound
                | ErrorKind::ConnectionRefused
                | ErrorKind::ConnectionAborted
                | ErrorKind::ConnectionReset
                | ErrorKind::NotConnected
                | ErrorKind::BrokenPipe
                | ErrorKind::TimedOut
        ),
        _ => false,
    }
}
