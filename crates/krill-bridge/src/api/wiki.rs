//! Wiki (`wiki.*`) calls exported to Flutter.

pub mod views;

use anyhow::{Result, ensure};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use krill_protocol::orch::RequestKey;
use krill_protocol::wiki::{
    BatchApplyParams, BatchRejectParams, BatchShowParams, Branch, EditResolveChoice,
    EditResolveParams, ListParams, RawKind, SearchParams, ShowParams, WIKI_ADD, WIKI_BATCH_APPLY,
    WIKI_BATCH_REJECT, WIKI_BATCH_SHOW, WIKI_EDIT_RESOLVE, WIKI_LIST, WIKI_SEARCH, WIKI_SHOW,
};
use serde::{Deserialize, Serialize};

use crate::api::inbox::user_key;
use crate::api::rpc::{typed_call, typed_call_unit};
use crate::api::session::Session;
use crate::api::wiki::views::{
    WikiBatchResultView, WikiBatchView, WikiBranch, WikiHitView, WikiListView, WikiShowView,
};

/// A raw source to add to the wiki.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum WikiAddInput {
    /// A file's bytes.
    File {
        /// Display name of the source.
        name: String,
        /// File contents.
        content: Vec<u8>,
    },
    /// A web address the daemon fetches.
    Url {
        /// Display name of the source.
        name: String,
        /// Address to fetch.
        url: String,
    },
    /// Inline text.
    Text {
        /// Display name of the source.
        name: String,
        /// The text.
        text: String,
    },
}

/// `wiki.add` parameters with only the keys the screen sends.
#[derive(Serialize)]
struct AddParams {
    key: RequestKey,
    kind: RawKind,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    content_b64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
}

fn add_params(request_id: String, input: WikiAddInput) -> AddParams {
    let (kind, name, content_b64, url, text) = match input {
        WikiAddInput::File { name, content } => (
            RawKind::File,
            name,
            Some(STANDARD.encode(content)),
            None,
            None,
        ),
        WikiAddInput::Url { name, url } => (RawKind::Url, name, None, Some(url), None),
        WikiAddInput::Text { name, text } => (RawKind::Text, name, None, None, Some(text)),
    };
    AddParams {
        key: user_key(request_id),
        kind,
        name,
        content_b64,
        url,
        text,
    }
}

fn wire_branch(branch: Option<WikiBranch>) -> Result<Branch> {
    branch.map_or(Ok(Branch::Shared), Branch::try_from)
}

fn edit_resolve_params(id: String, revert: bool) -> Result<EditResolveParams> {
    ensure!(
        id.parse::<i64>().is_ok_and(|number| number > 0),
        "invalid edit ID"
    );
    let choice = if revert {
        EditResolveChoice::Revert
    } else {
        EditResolveChoice::Keep
    };
    Ok(EditResolveParams {
        id,
        choice,
        caller: None,
    })
}

#[derive(Deserialize)]
struct HitsEnvelope {
    hits: Vec<WikiHitView>,
}

impl Session {
    /// Reads a change batch with its diffs.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the batch does not exist.
    pub async fn wiki_batch_show(&self, id: i64) -> Result<WikiBatchView> {
        typed_call(self, WIKI_BATCH_SHOW, &BatchShowParams { id }).await
    }

    /// Applies a batch except for the excluded paths.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the batch is closed or the apply fails.
    pub async fn wiki_batch_apply(
        &self,
        request_id: String,
        id: i64,
        exclude: Vec<String>,
    ) -> Result<WikiBatchResultView> {
        let params = BatchApplyParams {
            key: user_key(request_id),
            id,
            exclude,
        };
        typed_call(self, WIKI_BATCH_APPLY, &params).await
    }

    /// Rejects a batch.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the batch is closed.
    pub async fn wiki_batch_reject(&self, request_id: String, id: i64) -> Result<()> {
        let params = BatchRejectParams {
            key: user_key(request_id),
            id,
        };
        typed_call_unit(self, WIKI_BATCH_REJECT, &params).await
    }

    /// Lists the pages of `branch` (the shared wiki when none) and the batch
    /// waiting for review.
    ///
    /// # Errors
    /// Returns an error for [`WikiBranch::Unknown`], and `rpc:<code>:<message>`
    /// when the daemon rejects the request.
    pub async fn wiki_list(&self, branch: Option<WikiBranch>) -> Result<WikiListView> {
        let params = ListParams {
            branch: wire_branch(branch)?,
        };
        typed_call(self, WIKI_LIST, &params).await
    }

    /// Searches the wiki, best match first.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn wiki_search(&self, query: String, limit: u32) -> Result<Vec<WikiHitView>> {
        let reply: HitsEnvelope =
            typed_call(self, WIKI_SEARCH, &SearchParams { query, limit }).await?;
        Ok(reply.hits)
    }

    /// Reads one page of `branch` (the shared wiki when none).
    ///
    /// # Errors
    /// Returns an error for [`WikiBranch::Unknown`], and `rpc:<code>:<message>`
    /// when the page does not exist.
    pub async fn wiki_show(
        &self,
        path: String,
        hash_only: bool,
        branch: Option<WikiBranch>,
    ) -> Result<WikiShowView> {
        let params = ShowParams {
            path,
            hash_only,
            branch: wire_branch(branch)?,
        };
        typed_call(self, WIKI_SHOW, &params).await
    }

    /// Keeps or reverts a local edit that the page's owner rejected.
    ///
    /// # Errors
    /// Returns an error for an ID that is not a positive integer, and
    /// `rpc:<code>:<message>` when the daemon rejects the resolution.
    pub async fn wiki_edit_resolve(&self, id: String, revert: bool) -> Result<()> {
        typed_call_unit(self, WIKI_EDIT_RESOLVE, &edit_resolve_params(id, revert)?).await
    }

    /// Adds a raw source for the next wiki update.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the source is too large or the
    /// daemon rejects it.
    pub async fn wiki_add(&self, request_id: String, input: WikiAddInput) -> Result<()> {
        typed_call_unit(self, WIKI_ADD, &add_params(request_id, input)).await
    }
}

#[cfg(all(test, unix))]
mod tests {
    use krill_protocol::wiki as wire;
    use serde_json::{Value, json};

    use super::views::*;
    use super::*;
    use crate::api::rpc::tests::{run, run_script};

    fn key(id: &str) -> Value {
        json!({"caller": {"terminal": 0}, "request_id": id})
    }

    #[test]
    fn write_params_use_the_user_key() {
        let apply = BatchApplyParams {
            key: user_key("k1".into()),
            id: 3,
            exclude: vec!["pages/a.md".into()],
        };
        assert_eq!(
            serde_json::to_value(apply).unwrap(),
            json!({"key": key("k1"), "id": 3, "exclude": ["pages/a.md"]})
        );
        let reject = BatchRejectParams {
            key: user_key("k2".into()),
            id: 3,
        };
        assert_eq!(
            serde_json::to_value(reject).unwrap(),
            json!({"key": key("k2"), "id": 3})
        );
        assert_eq!(
            serde_json::to_value(ListParams::default()).unwrap(),
            json!({})
        );
    }

    #[test]
    fn wiki_list_and_show_send_shared_and_host_branch_params() {
        let list = json!({"pages": []});
        let show = json!({"content": "body"});
        let ((), sent) = run_script(
            vec![Ok(list.clone()), Ok(show.clone()), Ok(list), Ok(show)],
            async |session| {
                for branch in [
                    Some(WikiBranch::Shared),
                    Some(WikiBranch::Host {
                        name: "Laptop".into(),
                    }),
                ] {
                    let listed = session.wiki_list(branch.clone()).await.unwrap();
                    assert_eq!(listed.pages, []);
                    let shown = session
                        .wiki_show("pages/a.md".into(), false, branch)
                        .await
                        .unwrap();
                    assert_eq!(shown.content.as_deref(), Some("body"));
                }
            },
        )
        .unwrap();
        assert_eq!(
            sent,
            [
                ("wiki.list".into(), json!({})),
                (
                    "wiki.show".into(),
                    json!({"path": "pages/a.md", "hash_only": false})
                ),
                (
                    "wiki.list".into(),
                    json!({"branch": {"kind": "host", "name": "Laptop"}})
                ),
                (
                    "wiki.show".into(),
                    json!({"path": "pages/a.md", "hash_only": false,
                    "branch": {"kind": "host", "name": "Laptop"}})
                ),
            ]
        );
        assert!(wire_branch(Some(WikiBranch::Unknown)).is_err());
    }

    #[test]
    fn edit_resolution_uses_the_daemon_choice_and_validates_the_id() {
        let payload = edit_resolve_params("12".into(), true).unwrap();
        assert_eq!(
            serde_json::to_value(payload).unwrap(),
            json!({"id": "12", "choice": "revert"}),
        );
        assert!(edit_resolve_params("0".into(), false).is_err());
        let keep = edit_resolve_params("7".into(), false).unwrap();
        assert_eq!(
            serde_json::to_value(keep).unwrap(),
            json!({"id": "7", "choice": "keep"}),
        );
    }

    #[test]
    fn hits_read_their_branch_leniently() {
        let hits = run(
            Ok(json!({"hits": [
                {"path": "p", "title": "t", "snippet": "s"},
                {"path": "q", "title": "t", "snippet": "s", "branch": {"kind": "host", "name": "Pi"}},
                {"path": "r", "title": "t", "snippet": "s", "branch": {"kind": "team"}},
            ]})),
            async |session| session.wiki_search("q".into(), 30).await,
        )
        .unwrap()
        .unwrap();
        assert_eq!(
            hits.into_iter().map(|hit| hit.branch).collect::<Vec<_>>(),
            [
                WikiBranch::Shared,
                WikiBranch::Host { name: "Pi".into() },
                WikiBranch::Unknown
            ]
        );
    }

    #[test]
    fn edit_resolve_accepts_an_empty_result() {
        let resolved = run(Ok(json!({})), async |session| {
            session.wiki_edit_resolve("3".into(), false).await
        })
        .unwrap();
        assert!(resolved.is_ok());
    }

    #[test]
    fn add_params_have_the_three_shapes_the_screen_sends() {
        let file = add_params(
            "k1".into(),
            WikiAddInput::File {
                name: "a.bin".into(),
                content: vec![0, 1, 254, 255],
            },
        );
        let file = serde_json::to_value(file).unwrap();
        assert_eq!(
            file,
            json!({"key": key("k1"), "kind": "file", "name": "a.bin", "content_b64": "AAH+/w=="})
        );
        let url = add_params(
            "k2".into(),
            WikiAddInput::Url {
                name: String::new(),
                url: "https://example.com/x".into(),
            },
        );
        let url = serde_json::to_value(url).unwrap();
        assert_eq!(
            url,
            json!({"key": key("k2"), "kind": "url", "name": "", "url": "https://example.com/x"})
        );
        let text = add_params(
            "k3".into(),
            WikiAddInput::Text {
                name: "memo".into(),
                text: "hello".into(),
            },
        );
        let text = serde_json::to_value(text).unwrap();
        assert_eq!(
            text,
            json!({"key": key("k3"), "kind": "text", "name": "memo", "text": "hello"})
        );
        let file: wire::AddParams = serde_json::from_value(file).unwrap();
        assert_eq!(file.kind, RawKind::File);
        assert_eq!(file.content_b64.as_deref(), Some("AAH+/w=="));
        let url: wire::AddParams = serde_json::from_value(url).unwrap();
        assert_eq!(url.kind, RawKind::Url);
        assert_eq!(url.url.as_deref(), Some("https://example.com/x"));
        let text: wire::AddParams = serde_json::from_value(text).unwrap();
        assert_eq!(text.kind, RawKind::Text);
        assert_eq!(text.text.as_deref(), Some("hello"));
    }

    #[test]
    fn batch_views_read_what_the_protocol_types_write() {
        let shown = wire::BatchShowResult {
            id: 5,
            status: wire::BatchStatus::Pending,
            changes: vec![wire::BatchChange {
                path: "pages/a.md".into(),
                op: wire::ChangeOp::Create,
                reason: "new".into(),
                decision: wire::Decision::Pending,
                diff: "+x".into(),
                scope: wire::ChangeScope::Shared,
                host: None,
            }],
            dismiss: vec![wire::Dismissed {
                kind: wire::MaterialKind::Note,
                id: 1,
                first_line: "note".into(),
            }],
            next: None,
        };
        let view: WikiBatchView =
            serde_json::from_value(serde_json::to_value(shown).unwrap()).unwrap();
        assert_eq!(view.status, "pending");
        assert_eq!(view.changes[0].op, "create");
        assert_eq!(view.changes[0].decision.as_deref(), Some("pending"));
        assert_eq!(view.dismiss[0].first_line, "note");
        let applied = wire::BatchApplyResult {
            status: wire::BatchStatus::Partial,
            applied: 2,
            excluded: 1,
            conflict: 1,
            dismissed: 0,
            commit: None,
            next: None,
        };
        let result: WikiBatchResultView =
            serde_json::from_value(serde_json::to_value(applied).unwrap()).unwrap();
        assert_eq!(
            (
                result.status.as_str(),
                result.applied,
                result.excluded,
                result.conflict
            ),
            ("partial", 2, 1, 1)
        );
    }

    #[test]
    fn batch_defaults_follow_dart() {
        let view: WikiBatchView = serde_json::from_value(json!({
            "status": "reopened", "dismiss": null,
            "changes": [{"path": "p", "reason": "", "diff": "", "op": "move", "decision": "later"}],
        }))
        .unwrap();
        assert_eq!(view.dismiss.len(), 0);
        assert_eq!(view.changes[0].op, "move");
        let bare: WikiBatchView = serde_json::from_value(json!({"status": "pending", "changes": [
                {"path": "p", "reason": "r", "diff": "d"}]}))
        .unwrap();
        assert_eq!(
            (
                bare.changes[0].op.as_str(),
                bare.changes[0].decision.clone()
            ),
            ("", None)
        );
        for missing in ["path", "reason", "diff"] {
            let mut change = json!({"path": "p", "reason": "r", "diff": "d"});
            let _removed = change.as_object_mut().unwrap().remove(missing);
            let value = json!({"status": "pending", "changes": [change]});
            assert!(
                serde_json::from_value::<WikiBatchView>(value).is_err(),
                "{missing}"
            );
        }
        assert!(serde_json::from_value::<WikiBatchView>(json!({"changes": []})).is_err());
        assert!(serde_json::from_value::<WikiBatchView>(json!({"status": "pending"})).is_err());
        assert!(
            serde_json::from_value::<WikiBatchResultView>(json!({"status": "applied"})).is_err()
        );
    }

    #[test]
    fn show_content_may_be_absent() {
        let shown = run(Ok(json!({"path": "p", "hash": "h"})), async |session| {
            session.wiki_show("p".into(), false, None).await
        })
        .unwrap()
        .unwrap();
        assert_eq!(shown.content, None);
    }

    #[test]
    fn list_and_search_follow_the_dart_casts() {
        let listed = run(
            Ok(
                json!({"pages": [{"path": "p", "title": "t", "summary": "s"}],
                "pending_batch": null, "next": null}),
            ),
            async |session| session.wiki_list(None).await,
        )
        .unwrap()
        .unwrap();
        assert_eq!((listed.pages.len(), listed.pending_batch), (1, None));
        let error = run(
            Ok(json!({"pages": [{"path": "p", "title": "t"}]})),
            async |session| session.wiki_list(None).await,
        )
        .unwrap()
        .unwrap_err();
        assert!(
            error.to_string().starts_with("decode:wiki.list:"),
            "{error}"
        );
        let hits = run(
            Ok(json!({"hits": [{"path": "p", "title": "t", "snippet": "s"}], "next": null})),
            async |session| session.wiki_search("q".into(), 30).await,
        )
        .unwrap()
        .unwrap();
        assert_eq!(hits[0].snippet, "s");
    }

    #[test]
    fn add_and_reject_accept_any_success_result() {
        let added = run(
            Ok(json!({"id": "1", "path": "raw/1", "next": null})),
            async |session| {
                session
                    .wiki_add(
                        "k".into(),
                        WikiAddInput::Text {
                            name: "n".into(),
                            text: "t".into(),
                        },
                    )
                    .await
            },
        )
        .unwrap();
        assert!(added.is_ok());
        let rejected = run(Ok(Value::Null), async |session| {
            session.wiki_batch_reject("k".into(), 1).await
        })
        .unwrap();
        assert!(rejected.is_ok());
    }
}
