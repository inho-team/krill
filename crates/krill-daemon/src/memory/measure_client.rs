use std::io::{self, Read, Write};
use std::path::Path;
use std::time::Duration;

use krill_protocol::api;
use krill_protocol::hello::{Hello, PROTOCOL};
use krill_protocol::rpc::{Request, Response};
use krill_protocol::wire::{Frame, FrameReader, Kind, encode};
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::platform::Stream;

pub(super) const TIMEOUT: Duration = Duration::from_secs(5);

pub(super) struct Client {
    stream: Stream,
    reader: FrameReader,
    id: u64,
}

impl Client {
    pub(super) fn connect(path: &Path) -> io::Result<Self> {
        let stream = Stream::connect(path)?;
        stream.set_read_timeout(Some(TIMEOUT))?;
        stream.set_write_timeout(Some(TIMEOUT))?;
        Ok(Self {
            stream,
            reader: FrameReader::new(),
            id: 0,
        })
    }

    pub(super) fn hello(&mut self) -> io::Result<()> {
        let hello: Hello = self.call(
            api::HELLO,
            Hello {
                protocol: PROTOCOL,
                build_id: "measure".into(),
                methods: Vec::new(),
            },
        )?;
        if hello.protocol != PROTOCOL
            || !hello
                .methods
                .iter()
                .any(|method| method == api::DAEMON_MEMORY)
        {
            return Err(io::Error::other("incompatible measurement daemon"));
        }
        Ok(())
    }

    pub(super) fn call<T: DeserializeOwned>(
        &mut self,
        method: &str,
        params: impl Serialize,
    ) -> io::Result<T> {
        self.id += 1;
        let request = Request {
            id: self.id,
            method: method.into(),
            params: serde_json::to_value(params)?,
        };
        self.stream.write_all(
            &encode(&Frame {
                kind: Kind::Data,
                channel: 0,
                payload: serde_json::to_vec(&request)?,
            })
            .map_err(io::Error::other)?,
        )?;
        let response = self.response()?;
        if response.id != self.id {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "unexpected measurement response ID",
            ));
        }
        let value = response
            .result
            .map_err(|error| io::Error::other(format!("{method}: {}", error.message)))?;
        Ok(serde_json::from_value(value)?)
    }

    fn response(&mut self) -> io::Result<Response> {
        let mut bytes = [0; 4096];
        let frame = loop {
            if let Some(frame) = self.reader.next().map_err(io::Error::other)? {
                break frame;
            }
            let count = self.stream.read(&mut bytes)?;
            if count == 0 {
                return Err(io::ErrorKind::UnexpectedEof.into());
            }
            self.reader
                .push(bytes.get(..count).ok_or(io::ErrorKind::InvalidData)?);
        };
        if frame.kind != Kind::Data || frame.channel != 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "unexpected measurement frame",
            ));
        }
        Ok(serde_json::from_slice(&frame.payload)?)
    }
}
