use std::collections::BTreeSet;
use std::sync::PoisonError;

use krill_core::store::{Store, StoreError, TerminalWrite};
use krill_protocol::api::{Empty, STALE_REV};
use krill_protocol::errors;
use krill_protocol::layout::{
    LAYOUT_GET, LAYOUT_SET, LAYOUT_TERMINAL_SET, Layout, LayoutSetParams, TerminalLayoutResult,
    TerminalLayoutSetParams,
};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{Server, params, rpc_error, terminal, value};

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        LAYOUT_GET => params::<Empty>(args).and_then(|_| get(server)),
        LAYOUT_SET => set(server, params(args)?),
        LAYOUT_TERMINAL_SET => set_terminals(server, params(args)?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn get(server: &Server) -> Result<Value, RpcError> {
    let lock = server.layout_writes.try_lock();
    let layout = server
        .store
        .with(|store| store.layout())
        .map_err(|error| rpc_error(-32003, error.to_string()))?;
    if let Ok(_write) = lock
        && let Err(error) = finish_closes(server, &layout)
    {
        crate::runtime::diagnostic(format_args!(
            "cannot reconcile terminal closes: {}",
            error.message
        ));
    }
    value(layout)
}

fn set(server: &Server, params: LayoutSetParams) -> Result<Value, RpcError> {
    let layout = Layout {
        rev: params.expect_rev.saturating_add(1),
        spaces: params.spaces,
    };
    layout
        .validate()
        .map_err(|error| rpc_error(-32602, error.to_string()))?;
    let write = server
        .layout_writes
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let (result, previous) = server
        .store
        .with(|store| {
            let previous = facts_layout(server, store);
            let result = store.set_layout(params.expect_rev, &layout.spaces)?;
            if let Ok(saved) = &result {
                server.runtime.layout_changed(saved.rev);
            }
            Ok((result, previous))
        })
        .map_err(|error| rpc_error(-32003, error.to_string()))?;
    drop(write);
    match result {
        Ok(saved) => {
            update_facts(server, previous.as_ref(), &saved);
            value(saved)
        }
        Err(rev) => Err(stale(rev)),
    }
}

fn set_terminals(server: &Server, params: TerminalLayoutSetParams) -> Result<Value, RpcError> {
    let TerminalLayoutSetParams {
        layout: LayoutSetParams { expect_rev, spaces },
        request_id,
        terminal,
    } = params;
    if request_id.is_empty() || request_id.len() > 64 {
        return Err(rpc_error(-32602, errors::INVALID_PARAMS));
    }
    let proposed = Layout {
        rev: expect_rev.saturating_add(1),
        spaces,
    };
    proposed
        .validate()
        .map_err(|error| rpc_error(-32602, error.to_string()))?;
    let write = server
        .layout_writes
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let (saved, previous) = server
        .store
        .with(|store| {
            let previous = facts_layout(server, store);
            let saved =
                store.set_terminal_layout(expect_rev, &proposed.spaces, &request_id, terminal)?;
            Ok((saved, previous))
        })
        .map_err(|error| store_error(&error))?;
    match saved {
        TerminalWrite::Saved {
            layout,
            targets,
            changed,
        } => {
            if changed {
                server.runtime.layout_changed(layout.rev);
            }
            let pending = finish_closes(server, &layout);
            drop(write);
            if changed {
                update_facts(server, previous.as_ref(), &layout);
            }
            value(TerminalLayoutResult {
                layout,
                pending_closes: targets.intersection(&pending?).copied().collect(),
            })
        }
        TerminalWrite::Stale(rev) => Err(stale(rev)),
        TerminalWrite::Conflict => Err(rpc_error(-32003, errors::REQUEST_CONFLICT)),
        TerminalWrite::Invalid => Err(rpc_error(-32602, "invalid terminal layout change")),
        TerminalWrite::CloseLimit => Err(rpc_error(-32003, "too many unconfirmed terminal closes")),
    }
}

fn facts_layout(server: &Server, store: &Store) -> Option<Layout> {
    #[cfg(unix)]
    if server.share_service().is_some() {
        return store.layout().ok();
    }
    let _ = (server, store);
    None
}

fn update_facts(server: &Server, before: Option<&Layout>, after: &Layout) {
    #[cfg(unix)]
    if let Some(before) = before
        && !before
            .spaces
            .iter()
            .map(|space| (&space.name, &space.path))
            .eq(after.spaces.iter().map(|space| (&space.name, &space.path)))
    {
        crate::share::host_ref::refresh_facts(server);
    }
    let _ = (server, before, after);
}

fn finish_closes(server: &Server, layout: &Layout) -> Result<BTreeSet<u32>, RpcError> {
    let pending = server
        .store
        .with(Store::pending_terminal_closes)
        .map_err(|error| store_error(&error))?;
    if pending.is_empty() {
        return Ok(pending);
    }
    let referenced = layout.terminals();
    let targets = pending
        .iter()
        .filter(|id| !referenced.contains(id))
        .copied()
        .collect();
    #[cfg(unix)]
    let signal = libc::SIGHUP;
    #[cfg(not(unix))]
    let signal = crate::platform::TERMINATE_SIGNAL;
    let mut done = terminal::retire(server, &targets, signal);
    // A subsequent layout can reattach the terminal before a retry. That cancels its close.
    done.extend(pending.iter().filter(|id| referenced.contains(id)));
    if !done.is_empty() {
        server
            .store
            .with(|store| store.finish_terminal_closes(&done))
            .map_err(|error| store_error(&error))?;
    }
    Ok(pending.difference(&done).copied().collect())
}

fn stale(rev: u64) -> RpcError {
    RpcError {
        code: STALE_REV,
        message: "stale_rev".into(),
        data: Some(serde_json::json!({"rev": rev})),
    }
}

fn store_error(error: &StoreError) -> RpcError {
    rpc_error(-32003, error.to_string())
}
