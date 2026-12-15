//! Reviewing a wiki change batch (`wiki.batch_show`, `wiki.batch_apply`, `wiki.batch_reject`).
//!
//! Every change starts checked; the user leaves some out and applies the rest,
//! or rejects the whole batch. Diffs are cut so one large batch cannot hold
//! much memory.

use std::collections::BTreeSet;

use krill_protocol::wiki::{
    BatchApplyParams, BatchApplyResult, BatchChange, BatchRejectParams, BatchShowParams,
    BatchStatus, ChangeOp, Decision,
};

use super::{cut, user_key};
use crate::git_panel::DiffLine;
use crate::text;

/// Most diff lines kept per change.
pub const MAX_DIFF_LINES: usize = 400;
/// Longest diff line kept, in characters.
const MAX_LINE_CHARS: usize = 400;
/// Most diff lines kept over the whole batch.
const MAX_TOTAL_LINES: usize = 4_000;
/// Most dropped notes listed.
pub const MAX_DISMISSED: usize = 50;

/// One change of a batch with its diff ready to draw.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Change {
    /// Page path under `pages/` or `hosts/<host-name>/pages/`.
    pub path: String,
    /// Operation the change performs.
    pub op: ChangeOp,
    /// Why the change was proposed.
    pub reason: String,
    /// Current outcome of the change.
    pub decision: Decision,
    /// The diff, cut to [`MAX_DIFF_LINES`] and a budget over the whole batch.
    pub diff: DiffText,
}

/// Turns the changes of a `wiki.batch_show` reply into drawable ones.
///
/// Every change is kept, since unchecked paths are what apply leaves out; only
/// their diffs share a line budget, so one large batch holds little memory.
#[must_use]
pub fn changes(shown: Vec<BatchChange>) -> Vec<Change> {
    let mut budget = MAX_TOTAL_LINES;
    shown
        .into_iter()
        .map(|change| {
            let diff = diff_text(&change.diff, budget.min(MAX_DIFF_LINES));
            budget = budget.saturating_sub(diff.lines.len());
            Change {
                path: change.path,
                op: change.op,
                reason: change.reason,
                decision: change.decision,
                diff,
            }
        })
        .collect()
}

/// Parameters of `wiki.batch_show`.
#[must_use]
pub fn show_params(id: i64) -> BatchShowParams {
    BatchShowParams { id }
}

/// How many changes stay checked.
#[must_use]
pub fn included(changes: &[Change], excluded: &BTreeSet<String>) -> usize {
    changes
        .iter()
        .filter(|change| !excluded.contains(&change.path))
        .count()
}

/// Parameters of `wiki.batch_apply`: the unchecked paths, in the batch's order.
#[must_use]
pub fn apply_params(
    id: i64,
    request_id: String,
    changes: &[Change],
    excluded: &BTreeSet<String>,
) -> BatchApplyParams {
    BatchApplyParams {
        key: user_key(request_id),
        id,
        exclude: changes
            .iter()
            .filter(|change| excluded.contains(&change.path))
            .map(|change| change.path.clone())
            .collect(),
    }
}

/// Parameters of `wiki.batch_reject`.
#[must_use]
pub fn reject_params(id: i64, request_id: String) -> BatchRejectParams {
    BatchRejectParams {
        key: user_key(request_id),
        id,
    }
}

/// Forgets unchecked paths that are no longer in the batch.
pub fn retain_excluded(changes: &[Change], excluded: &mut BTreeSet<String>) {
    excluded.retain(|path| changes.iter().any(|change| change.path == *path));
}

/// Words for a change's operation.
#[must_use]
pub fn op_label(op: ChangeOp) -> &'static str {
    match op {
        ChangeOp::Create => text::inbox::OP_CREATE.get(),
        ChangeOp::Update => text::inbox::OP_UPDATE.get(),
        ChangeOp::Delete => text::inbox::OP_DELETE.get(),
    }
}

/// Words for a change's outcome, or `None` while it waits.
#[must_use]
pub fn decision_label(decision: Decision) -> Option<&'static str> {
    match decision {
        Decision::Pending => None,
        Decision::Applied => Some(text::inbox::CHANGE_APPLIED.get()),
        Decision::Excluded => Some(text::inbox::CHANGE_EXCLUDED.get()),
        Decision::Conflict => Some(text::inbox::CHANGE_CONFLICT.get()),
        Decision::Forwarded => Some(text::inbox::CHANGE_FORWARDED.get()),
    }
}

/// The lines above the changes: the outcome, conflicts, and a hint to reject.
#[must_use]
pub fn messages(
    status: BatchStatus,
    result: Option<&BatchApplyResult>,
    changes: &[Change],
    excluded: &BTreeSet<String>,
) -> Vec<String> {
    let mut lines = Vec::new();
    match result {
        Some(result) => lines.push(text::inbox::batch_result(
            result.applied,
            result.excluded,
            result.conflict,
        )),
        None => lines.extend(status_label(status).map(str::to_owned)),
    }
    let conflicted = result.map_or_else(
        || {
            changes
                .iter()
                .any(|change| change.decision == Decision::Conflict)
        },
        |result| result.conflict > 0,
    );
    if conflicted {
        lines.push(text::inbox::BATCH_CONFLICT_NOTE.get().to_owned());
    }
    if status == BatchStatus::Pending && !changes.is_empty() && included(changes, excluded) == 0 {
        lines.push(text::inbox::BATCH_ALL_EXCLUDED.get().to_owned());
    }
    lines
}

/// Words for a decided batch, or `None` while it waits.
#[must_use]
pub fn status_label(status: BatchStatus) -> Option<&'static str> {
    match status {
        BatchStatus::Pending => None,
        BatchStatus::Applied => Some(text::inbox::BATCH_APPLIED.get()),
        BatchStatus::Partial => Some(text::inbox::BATCH_PARTIAL.get()),
        BatchStatus::Rejected => Some(text::inbox::BATCH_REJECTED.get()),
    }
}

/// A diff ready to draw: classified lines and whether it was cut.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DiffText {
    /// Lines in order with their kind.
    pub lines: Vec<(String, DiffLine)>,
    /// Whether lines were left out.
    pub cut: bool,
}

/// Classifies the first `max` lines of `diff`, each cut to a readable length.
#[must_use]
pub fn diff_text(diff: &str, max: usize) -> DiffText {
    let mut lines = Vec::new();
    let mut all = diff.lines();
    for line in all.by_ref().take(max) {
        lines.push((cut(line, MAX_LINE_CHARS), DiffLine::of(line)));
    }
    DiffText {
        lines,
        cut: all.next().is_some(),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::wiki::{BatchShowResult, ChangeScope};
    use serde_json::json;

    use super::*;

    fn wire(path: &str, diff: &str) -> BatchChange {
        BatchChange {
            path: path.to_owned(),
            op: ChangeOp::Update,
            reason: "r".into(),
            decision: Decision::Pending,
            diff: diff.to_owned(),
            scope: ChangeScope::Shared,
            host: None,
        }
    }

    fn change(path: &str, decision: Decision) -> Change {
        Change {
            decision,
            ..changes(vec![wire(path, "")]).remove(0)
        }
    }

    #[test]
    fn 뺀_변경은_묶음_순서로_적용_인자에_들어간다() {
        let changes = [
            change("pages/a.md", Decision::Pending),
            change("pages/b.md", Decision::Pending),
            change("pages/c.md", Decision::Pending),
        ];
        let excluded = BTreeSet::from(["pages/c.md".to_owned(), "pages/a.md".to_owned()]);
        assert_eq!(included(&changes, &excluded), 1);
        let params =
            serde_json::to_value(apply_params(7, "k1".into(), &changes, &excluded)).unwrap();
        assert_eq!(
            params,
            json!({"key": {"caller": {"terminal": 0}, "request_id": "k1"}, "id": 7,
                "exclude": ["pages/a.md", "pages/c.md"]})
        );
        assert_eq!(
            serde_json::to_value(reject_params(7, "k2".into())).unwrap(),
            json!({"key": {"caller": {"terminal": 0}, "request_id": "k2"}, "id": 7})
        );
        assert_eq!(
            serde_json::to_value(show_params(7)).unwrap(),
            json!({"id": 7})
        );
    }

    #[test]
    fn 사라진_경로의_빼기는_잊는다() {
        let changes = [change("pages/a.md", Decision::Pending)];
        let mut excluded = BTreeSet::from(["pages/a.md".to_owned(), "pages/gone.md".to_owned()]);
        retain_excluded(&changes, &mut excluded);
        assert_eq!(excluded.into_iter().collect::<Vec<_>>(), ["pages/a.md"]);
    }

    #[test]
    fn 상태와_결과_문구를_만든다() {
        let pending = [change("pages/a.md", Decision::Pending)];
        let none = BTreeSet::new();
        assert_eq!(
            messages(BatchStatus::Pending, None, &pending, &none),
            Vec::<String>::new()
        );
        let all = BTreeSet::from(["pages/a.md".to_owned()]);
        assert_eq!(
            messages(BatchStatus::Pending, None, &pending, &all),
            [text::inbox::BATCH_ALL_EXCLUDED.ko]
        );
        let result = BatchApplyResult {
            status: BatchStatus::Partial,
            applied: 2,
            excluded: 1,
            conflict: 1,
            dismissed: 0,
            commit: None,
            next: None,
        };
        assert_eq!(
            messages(BatchStatus::Partial, Some(&result), &pending, &none),
            [
                "적용 2건 · 제외 1건 · 충돌 1건".to_owned(),
                text::inbox::BATCH_CONFLICT_NOTE.ko.to_owned()
            ]
        );
        let decided = [change("pages/a.md", Decision::Conflict)];
        assert_eq!(
            messages(BatchStatus::Partial, None, &decided, &none),
            [
                text::inbox::BATCH_PARTIAL.ko.to_owned(),
                text::inbox::BATCH_CONFLICT_NOTE.ko.to_owned()
            ]
        );
        assert_eq!(
            messages(BatchStatus::Rejected, None, &pending, &none),
            [text::inbox::BATCH_REJECTED.ko]
        );
        assert_eq!(decision_label(Decision::Pending), None);
        assert_eq!(decision_label(Decision::Forwarded), Some("넘김"));
        assert_eq!(op_label(ChangeOp::Delete), "지우기");
    }

    #[test]
    fn diff는_줄_종류를_가르고_상한에서_자른다() {
        let short = diff_text("@@ -1 +1 @@\n-old\n+new\n same", MAX_DIFF_LINES);
        let kinds: Vec<DiffLine> = short.lines.iter().map(|(_, kind)| *kind).collect();
        assert_eq!(
            kinds,
            [
                DiffLine::Hunk,
                DiffLine::Removed,
                DiffLine::Added,
                DiffLine::Context
            ]
        );
        assert!(!short.cut);
        let long = "+x\n".repeat(MAX_DIFF_LINES + 5);
        let cut = diff_text(&long, MAX_DIFF_LINES);
        assert_eq!(cut.lines.len(), MAX_DIFF_LINES);
        assert!(cut.cut);
        let wide = diff_text(&format!("+{}", "가".repeat(1_000)), MAX_DIFF_LINES);
        assert_eq!(wide.lines[0].0.chars().count(), MAX_LINE_CHARS);
    }

    #[test]
    fn 변경은_모두_남기고_diff만_묶음_전체_상한을_나눈다() {
        let big = "+x\n".repeat(MAX_DIFF_LINES);
        let shown: Vec<BatchChange> = (0..12)
            .map(|index| wire(&format!("pages/{index}.md"), &big))
            .collect();
        let kept = changes(shown);
        assert_eq!(kept.len(), 12);
        let lines: usize = kept.iter().map(|change| change.diff.lines.len()).sum();
        assert_eq!(lines, MAX_TOTAL_LINES);
        assert!(kept[11].diff.lines.is_empty() && kept[11].diff.cut);
        assert!(!kept[0].diff.cut);
    }

    #[test]
    fn 묶음_응답을_프로토콜_타입으로_읽는다() {
        let reply = json!({"id": 7, "status": "pending", "changes": [
            {"path": "pages/a.md", "op": "create", "reason": "r", "decision": "pending", "diff": "+a"}
        ], "next": null});
        let shown: BatchShowResult = serde_json::from_value(reply).unwrap();
        assert_eq!(shown.changes.len(), 1);
        assert_eq!(shown.dismiss, []);
    }
}
