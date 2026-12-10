use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};

use krill_protocol::{
    api::{Empty, Event},
    errors,
    lsp::{
        LSP_CANCEL, LSP_NOTIFY, LSP_REPLY, LSP_REQUEST, LSP_STATUS, LSP_STOP, Lang,
        LspCancelParams, LspNotifyParams, LspReplyParams, LspRequestParams, LspStopParams,
        LspTarget,
    },
    rpc::{Request, RpcError},
};
use serde_json::Value;

use crate::{
    editor::{ConnId, Editor, Outbox, docs::DocStore},
    lsp::{
        manager::{LspPaths, Manager},
        routing::{DocSource, EventSink},
    },
    paths::SessionPaths,
};

use super::super::{CallContext, Reply, Server, editor::editor_params, params, rpc_error, value};

pub(in crate::server) fn create(paths: &SessionPaths, editor: &Editor) -> Arc<Manager> {
    let lsp = paths.root.join("lsp");
    let docs = Arc::new(StoreRef(Arc::downgrade(&editor.docs)));
    let manager = Manager::new(
        LspPaths {
            config: paths.user_config(),
            shell_env: paths.shell_env(),
            data: lsp.join("data"),
            logs: lsp.join("logs"),
            home: std::env::home_dir().unwrap_or_else(|| editor.home.clone()),
        },
        docs,
        editor.outbox.clone(),
    );
    editor.docs.add_observer(manager.clone());
    manager
}

pub(in crate::server) fn dispatch<'a>(
    server: &'a Server,
    context: &CallContext<'_>,
    request: Request,
) -> Reply<'a> {
    let (result, deferred) = if request.method == LSP_REQUEST {
        match request_lsp(server, context, request) {
            Ok(()) => (Ok(Value::Null), true),
            Err(error) => (Err(error), false),
        }
    } else {
        (
            call(server, context.peer.conn, &request.method, &request.params),
            false,
        )
    };
    Reply {
        result,
        channel: None,
        stop: false,
        deferred,
    }
}

fn request_lsp(
    server: &Server,
    context: &CallContext<'_>,
    request: Request,
) -> Result<(), RpcError> {
    let mut arguments: LspRequestParams = params(request.params)?;
    let method = arguments.method.as_str();
    if matches!(
        method,
        "initialize" | "initialized" | "shutdown" | "exit" | "$/cancelRequest"
    ) || method.starts_with("textDocument/did")
    {
        return Err(rpc_error(-32602, errors::INVALID_PARAMS));
    }
    validate_target(server, context.peer.conn, &mut arguments.target)?;
    let reply = context
        .sink
        .defer(request.id)
        .ok_or_else(|| rpc_error(-32005, "too_many"))?;
    server.lsp.request(context.peer.conn, arguments, reply);
    Ok(())
}

fn call(server: &Server, conn: ConnId, method: &str, args: &Value) -> Result<Value, RpcError> {
    match method {
        LSP_CANCEL => {
            let LspCancelParams { request_id } = editor_params(args)?;
            server.lsp.cancel(conn, &request_id);
            value(Empty {})
        }
        LSP_NOTIFY => {
            let LspNotifyParams {
                mut target,
                method,
                params,
            } = editor_params(args)?;
            validate_target(server, conn, &mut target)?;
            server.lsp.notify(&target, &method, params)?;
            value(Empty {})
        }
        LSP_REPLY => {
            let LspReplyParams {
                token,
                result,
                error,
            } = editor_params(args)?;
            server.lsp.reply(conn, &token, result, error)?;
            value(Empty {})
        }
        LSP_STATUS => {
            let _: Empty = editor_params(args)?;
            value(server.lsp.status())
        }
        LSP_STOP => {
            let LspStopParams { key, lang, root } = editor_params(args)?;
            server.editor.receipts.run(conn, method, &key, args, || {
                server.lsp.stop(language(&lang)?, Path::new(&root))?;
                value(Empty {})
            })
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn validate_target(server: &Server, conn: ConnId, target: &mut LspTarget) -> Result<(), RpcError> {
    let access = match target {
        LspTarget::Path { path } => {
            if !Path::new(path).is_absolute() {
                return Err(rpc_error(-32003, errors::DOC_NOT_OPEN));
            }
            let opened = |candidate: &Path| server.editor.docs.openers(candidate).contains(&conn);
            if opened(Path::new(path)) {
                true
            } else if let Ok(canonical) = Path::new(path).canonicalize()
                && opened(&canonical)
            {
                *path = canonical.to_string_lossy().into_owned();
                true
            } else {
                false
            }
        }
        LspTarget::Workspace { lang, root } => {
            server
                .lsp
                .conn_has_doc_in(conn, language(lang)?, Path::new(root))
        }
    };
    if access {
        Ok(())
    } else {
        Err(rpc_error(-32003, errors::DOC_NOT_OPEN))
    }
}

fn language(id: &str) -> Result<Lang, RpcError> {
    id.parse()
        .map_err(|()| rpc_error(-32602, errors::INVALID_PARAMS))
}

struct StoreRef(Weak<DocStore>);

impl DocSource for StoreRef {
    fn openers(&self, path: &Path) -> Vec<ConnId> {
        self.0
            .upgrade()
            .map_or_else(Vec::new, |docs| docs.openers(path))
    }

    fn open_paths(&self) -> Vec<PathBuf> {
        self.0
            .upgrade()
            .map_or_else(Vec::new, |docs| docs.open_paths())
    }

    fn text(&self, path: &Path) -> Option<(i64, String)> {
        self.0.upgrade()?.text(path)
    }
}

impl EventSink for Outbox {
    fn send_all(&self, connections: &[ConnId], event: &Event) {
        self.send_all(connections.iter().copied(), event);
    }
}
