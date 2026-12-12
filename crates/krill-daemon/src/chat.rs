//! Connection-scoped subscriptions to normalized agent transcripts.

use std::collections::VecDeque;
use std::io;
use std::path::Path;
use std::sync::Weak;
use std::time::{Duration, Instant};

use krill_ai::transcript::{ReadOutcome, Reader, read_history};
use krill_protocol::agent::{
    AgentSession, CHAT_HISTORY_MAX_BYTES, CHAT_HISTORY_MIN_BYTES, ChatEntry, ChatEvent,
    ChatHistoryParams, ChatHistoryResult, ChatSubscribeParams,
};
use krill_protocol::api::{AgentKind, NO_TRANSCRIPT};
use krill_protocol::rpc::RpcError;

use crate::platform::Wake;
use crate::runtime::{EventSub, Runtime, RuntimeEvent, TermId, valid_agent_transcript};
use crate::server::{Buffered, Next};

const TAIL: usize = 200;
const TAIL_WINDOW: u64 = 4 << 20;
const BATCH: usize = 32;
const POLL: Duration = Duration::from_secs(2);

pub(crate) struct Chat<'a> {
    runtime: &'a Runtime,
    id: TermId,
    wake: Weak<Wake>,
    events: EventSub,
    transcript: Option<Transcript>,
    reader: Option<Reader>,
    pending: VecDeque<ChatEntry>,
    buffered: Buffered,
    poll_at: Instant,
    read_again: bool,
    announce_caught_up: bool,
}

#[derive(Eq, PartialEq)]
struct Transcript {
    agent: AgentKind,
    session: String,
    path: String,
}

impl Transcript {
    fn from_session(session: Option<AgentSession>) -> Option<Self> {
        let session = session?;
        if !valid_agent_transcript(&session) {
            return None;
        }
        Some(Self {
            agent: session.agent,
            session: session.session_id,
            path: session.transcript?,
        })
    }

    fn reader(&self, from: u64) -> io::Result<Reader> {
        Reader::open(Path::new(&self.path), self.agent, from)
    }

    fn tail(&self) -> io::Result<(Reader, VecDeque<ChatEntry>)> {
        let mut window = TAIL_WINDOW;
        loop {
            let (mut reader, from_start) =
                Reader::open_tail_window(Path::new(&self.path), self.agent, window)?;
            let entries = tail(&mut reader)?;
            if from_start || entries.len() == TAIL {
                return Ok((reader, entries));
            }
            window = window.saturating_mul(2);
        }
    }
}

pub(crate) fn history(
    runtime: &Runtime,
    params: ChatHistoryParams,
) -> Result<ChatHistoryResult, RpcError> {
    let max_bytes = params.max_bytes.unwrap_or(CHAT_HISTORY_MAX_BYTES);
    if !(CHAT_HISTORY_MIN_BYTES..=CHAT_HISTORY_MAX_BYTES).contains(&max_bytes) {
        return Err(history_error("invalid_history_budget"));
    }
    let term = runtime.terminal(TermId(params.id))?;
    let transcript = Transcript::from_session(term.session).ok_or_else(no_transcript)?;
    if params
        .session
        .is_some_and(|session| session != transcript.session)
    {
        return Err(history_error("stale_chat_history"));
    }
    let page = read_history(
        Path::new(&transcript.path),
        transcript.agent,
        params.before,
        max_bytes as usize,
    )
    .map_err(|error| match error.kind() {
        io::ErrorKind::InvalidInput => history_error("stale_chat_history"),
        _ => no_transcript(),
    })?;
    Ok(ChatHistoryResult {
        session: transcript.session,
        page,
    })
}

fn history_error(message: &str) -> RpcError {
    RpcError {
        code: -32602,
        message: message.into(),
        data: None,
    }
}

impl<'a> Chat<'a> {
    pub(crate) fn subscribe(
        runtime: &'a Runtime,
        params: ChatSubscribeParams,
        wake: Weak<Wake>,
    ) -> Result<(Self, String), RpcError> {
        let id = TermId(params.id);
        let (session, events) = runtime.agent_and_subscribe(id, wake.clone())?;
        let transcript = Transcript::from_session(session).ok_or_else(no_transcript)?;
        let path = transcript.path.clone();
        let (reader, pending) = match params.cursor {
            Some(cursor) => (
                transcript.reader(cursor).map_err(|_| no_transcript())?,
                VecDeque::new(),
            ),
            None => transcript.tail().map_err(|_| no_transcript())?,
        };
        Ok((
            Self {
                runtime,
                id,
                wake,
                events,
                transcript: Some(transcript),
                reader: Some(reader),
                pending,
                buffered: Buffered::default(),
                poll_at: Instant::now() + POLL,
                read_again: true,
                announce_caught_up: true,
            },
            path,
        ))
    }

    pub(crate) fn credit_returned(&mut self) {
        self.read_again = true;
    }

    pub(crate) fn wait(&self) -> Duration {
        self.poll_at.saturating_duration_since(Instant::now())
    }

    pub(crate) fn next(&mut self, credit: usize) -> io::Result<Next> {
        if credit == 0 {
            return Ok(Next::Idle);
        }
        if self.buffered.is_empty() {
            let Some(event) = self.next_event()? else {
                return Ok(Next::Idle);
            };
            let mut bytes = serde_json::to_vec(&event)?;
            bytes.push(b'\n');
            self.buffered = Buffered::new(bytes);
        }
        Ok(self.buffered.take(credit))
    }

    fn next_event(&mut self) -> io::Result<Option<ChatEvent>> {
        let now = Instant::now();
        if self.received_change() || self.poll_at <= now {
            self.poll_at = now + POLL;
            self.read_again = true;
            if let Some(event) = self.refresh_session() {
                return Ok(Some(event));
            }
        }
        if let Some(entry) = self.pending.pop_front() {
            return Ok(Some(ChatEvent::Entry { entry }));
        }
        if !std::mem::take(&mut self.read_again) {
            return Ok(None);
        }
        match self.read_entries() {
            Ok(event) => Ok(event),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn received_change(&mut self) -> bool {
        if self.events.missed() {
            if let Ok((_, events)) = self.runtime.agent_and_subscribe(self.id, self.wake.clone()) {
                self.events = events;
            }
            return true;
        }
        let mut changed = false;
        for event in self.events.try_iter().take(1000) {
            changed |= match event {
                RuntimeEvent::Agent { id } | RuntimeEvent::Exited(id, _) => id == self.id,
                RuntimeEvent::Status(status) => status.term == self.id.0,
                _ => false,
            };
        }
        changed
    }

    fn refresh_session(&mut self) -> Option<ChatEvent> {
        let current = Transcript::from_session(
            self.runtime
                .terminal(self.id)
                .ok()
                .and_then(|term| term.session),
        );
        if self.transcript == current {
            return None;
        }
        self.transcript = current;
        self.reader = None;
        self.pending.clear();
        self.announce_caught_up = true;
        Some(ChatEvent::Reset)
    }

    fn read_entries(&mut self) -> io::Result<Option<ChatEvent>> {
        let Some(target) = &self.transcript else {
            return Ok(None);
        };
        if self.reader.is_none() {
            self.reader = Some(target.reader(0)?);
        }
        let Some(reader) = self.reader.as_mut() else {
            return Ok(None);
        };
        match reader.read_available(BATCH)? {
            ReadOutcome::Reset => {
                self.read_again = true;
                self.announce_caught_up = true;
                Ok(Some(ChatEvent::Reset))
            }
            ReadOutcome::Entries(entries) if entries.is_empty() => {
                Ok(std::mem::take(&mut self.announce_caught_up).then_some(ChatEvent::CaughtUp))
            }
            ReadOutcome::Entries(entries) => {
                self.read_again = true;
                self.pending = entries.into();
                Ok(self
                    .pending
                    .pop_front()
                    .map(|entry| ChatEvent::Entry { entry }))
            }
        }
    }
}

fn tail(reader: &mut Reader) -> io::Result<VecDeque<ChatEntry>> {
    let mut tail = VecDeque::new();
    loop {
        match reader.read_available(BATCH)? {
            ReadOutcome::Reset => tail.clear(),
            ReadOutcome::Entries(entries) if entries.is_empty() => return Ok(tail),
            ReadOutcome::Entries(entries) => {
                tail.extend(entries);
                let _removed = tail.drain(..tail.len().saturating_sub(TAIL));
            }
        }
    }
}

fn no_transcript() -> RpcError {
    RpcError {
        code: NO_TRANSCRIPT,
        message: "no_transcript".into(),
        data: None,
    }
}
