// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/events.rs, Apache-2.0.
//! Ordered lifecycle and status events with snapshot-based recovery.

use std::sync::Weak;
use std::sync::mpsc::TryRecvError;

use krill_protocol::api::Event;
use krill_protocol::wire::{MAX_PENDING, WINDOW};

use crate::editor::OutboxSub;
use crate::platform::Wake;
use crate::runtime::{DomainEvent, EventSub, Runtime, RuntimeEvent, TermInfo};
use crate::server::{Buffered, Next, agent_state, term_info};

pub(crate) struct Events<'a> {
    runtime: &'a Runtime,
    sub: EventSub,
    outbox: OutboxSub,
    buffered: Buffered,
    snapshot: Option<Vec<u8>>,
    wake: Weak<Wake>,
}

impl<'a> Events<'a> {
    pub(crate) fn subscribe(
        runtime: &'a Runtime,
        outbox: OutboxSub,
        wake: Weak<Wake>,
    ) -> serde_json::Result<Self> {
        let (terms, sub) = runtime.snapshot_and_subscribe(wake.clone());
        Ok(Self {
            runtime,
            sub,
            outbox,
            buffered: Buffered::new(snapshot(terms)?),
            snapshot: None,
            wake,
        })
    }

    pub(crate) fn next(&mut self, credit: usize) -> serde_json::Result<Next> {
        if credit == 0 {
            return Ok(Next::Idle);
        }
        if self.buffered.is_empty() {
            self.fill()?;
        }
        if self.buffered.is_empty() {
            return Ok(Next::Idle);
        }
        if self.buffered.len() > MAX_PENDING {
            return Ok(Next::Close("lagged"));
        }
        // A client may parse small event lines independently, even at a credit boundary.
        if self.buffered.len() <= WINDOW
            && self.buffered.len() > credit
            && !self.buffered.in_progress()
        {
            return Ok(Next::Idle);
        }
        Ok(self.buffered.take(credit))
    }

    fn fill(&mut self) -> serde_json::Result<()> {
        if let Some(snapshot) = self.snapshot.take() {
            self.buffered = Buffered::new(snapshot);
            return Ok(());
        }
        if self.outbox.missed() || self.sub.missed() {
            return self.recover();
        }
        let event = match self.sub.try_recv() {
            Ok(event) => Some(convert(event)),
            Err(TryRecvError::Empty) => self.outbox.try_recv(),
            Err(TryRecvError::Disconnected) => return self.recover(),
        };
        if let Some(event) = event {
            self.buffered = Buffered::new(line(&event)?);
        }
        Ok(())
    }

    fn recover(&mut self) -> serde_json::Result<()> {
        let (terms, sub) = self.runtime.snapshot_and_subscribe(self.wake.clone());
        self.sub = sub;
        self.snapshot = Some(snapshot(terms)?);
        self.buffered = Buffered::new(line(&Event::Missed)?);
        Ok(())
    }
}

fn snapshot(terms: Vec<TermInfo>) -> serde_json::Result<Vec<u8>> {
    line(&Event::Snapshot {
        terms: terms.into_iter().map(term_info).collect(),
    })
}

fn line(event: &Event) -> serde_json::Result<Vec<u8>> {
    let mut bytes = serde_json::to_vec(event)?;
    bytes.push(b'\n');
    Ok(bytes)
}

fn convert(event: RuntimeEvent) -> Event {
    match event {
        RuntimeEvent::Domain(event) => match event {
            DomainEvent::Bot { name } => Event::Bot { name },
            DomainEvent::Ticket { id } => Event::Ticket { id },
            DomainEvent::Inbox { id } => Event::Inbox { id },
            DomainEvent::Job { id, run, status } => Event::Job { id, run, status },
            DomainEvent::Git { root } => Event::GitChanged { root },
            DomainEvent::GitJob { job, root } => Event::GitJob { job, root },
            DomainEvent::Wiki { kind, batch } => Event::Wiki {
                kind: kind.into(),
                batch: Some(batch),
            },
            #[cfg(unix)]
            DomainEvent::HostsChanged => Event::HostsChanged,
            #[cfg(unix)]
            DomainEvent::WikiSynced { refs } => Event::WikiSynced { refs },
        },
        RuntimeEvent::Agent { id } => Event::Agent { id: id.0 },
        RuntimeEvent::Layout { rev } => Event::Layout { rev },
        RuntimeEvent::Created(id) => Event::Created { id: id.0 },
        RuntimeEvent::Power { mode, active } => Event::Power { mode, active },
        RuntimeEvent::AgentUpdate { agent, running } => Event::AgentUpdate { agent, running },
        RuntimeEvent::Usage { provider } => Event::Usage { provider },
        RuntimeEvent::UsageIndexed => Event::UsageIndexed,
        RuntimeEvent::Status(status) => Event::Status {
            id: status.term,
            status: agent_state(status.display),
            seq: status.seq,
        },
        RuntimeEvent::Size {
            id,
            size,
            cols,
            rows,
        } => Event::Size {
            id: id.0,
            size,
            cols,
            rows,
        },
        RuntimeEvent::Exited(id, exit) => Event::Exited {
            id: id.0,
            exit_code: exit.code,
            exit_signal: exit.signal,
        },
    }
}
