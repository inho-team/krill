//! Runtime state shared by the editor RPC methods.

use std::sync::Arc;

use krill_protocol::editor::Holder;

use crate::paths::SessionPaths;
use crate::server::ConnectionOrigin;

mod outbox;

pub(crate) use outbox::{Outbox, OutboxSub};

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(crate) struct ConnId(pub(crate) u64);

pub(crate) struct Peer {
    pub(crate) conn: ConnId,
    pub(crate) origin: ConnectionOrigin,
}

impl Peer {
    #[expect(
        dead_code,
        reason = "Document RPCs use the peer holder in a later task"
    )]
    pub(crate) fn holder(&self) -> Holder {
        let device = match &self.origin {
            ConnectionOrigin::Local => "local".into(),
            #[cfg(unix)]
            ConnectionOrigin::Remote(device) => device.clone(),
        };
        Holder {
            conn: self.conn.0.to_string(),
            device,
        }
    }
}

pub(crate) struct Editor {
    pub(crate) outbox: Arc<Outbox>,
}

impl Editor {
    pub(crate) fn new(_paths: &SessionPaths) -> Self {
        Self {
            outbox: Arc::new(Outbox::default()),
        }
    }

    #[expect(
        clippy::unused_self,
        reason = "Disconnect cleanup is added with editor receipts"
    )]
    pub(crate) fn disconnected(&self, _conn: ConnId) {}
}
