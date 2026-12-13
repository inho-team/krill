//! Authenticated host synchronization sessions.

use krill_core::remote::hosts::Host;

use crate::server::Server;

use super::dial::HostChannel;

pub(crate) fn accept(_server: &Server, _peer: Host, channel: HostChannel) {
    channel.close();
}
