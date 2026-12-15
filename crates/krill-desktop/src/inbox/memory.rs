//! Reviewing bot memory proposals (`bots.memory_show`, `bots.memory_decide`).
//!
//! One Inbox item stands for the proposals of every bot, so the review reads
//! each live bot's memory and groups the proposals by bot. A bot whose memory
//! file is broken cannot be approved until the file is fixed.

use std::collections::BTreeMap;

use krill_protocol::bots::{
    BotList, MemoryDecide, MemoryShow, WireDecision, WireOp, WireProposal, WireProposalStatus,
    WireSection,
};

use super::user_key;
use crate::text;

/// Most proposals shown per bot.
pub const MAX_PROPOSALS: usize = 200;

/// The proposals of one bot.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Group {
    /// Bot name.
    pub bot: String,
    /// Why the bot's memory file cannot be edited, when it is broken.
    pub broken: Option<String>,
    /// Proposals, outstanding ones and those decided here.
    pub proposals: Vec<WireProposal>,
}

/// Parameters of `bots.bot_list`: live bots only.
#[must_use]
pub fn bots_params() -> BotList {
    BotList {
        include_archived: false,
    }
}

/// Parameters of `bots.memory_show` for `bot`.
#[must_use]
pub fn show_params(bot: &str, request_id: String) -> MemoryShow {
    MemoryShow {
        key: user_key(request_id),
        bot: Some(bot.to_owned()),
    }
}

/// Identifiers of the proposals that can still be decided, in review order.
#[must_use]
pub fn eligible(groups: &[Group]) -> Vec<i64> {
    groups
        .iter()
        .filter(|group| group.broken.is_none())
        .flat_map(|group| &group.proposals)
        .filter(|proposal| proposal.status == WireProposalStatus::Pending)
        .map(|proposal| proposal.id)
        .collect()
}

/// Parameters of `bots.memory_decide` for the picks among `eligible`, or `None` when none.
#[must_use]
pub fn decide_params(
    eligible: &[i64],
    picks: &BTreeMap<i64, WireDecision>,
    request_id: String,
) -> Option<MemoryDecide> {
    let decisions: Vec<(i64, WireDecision)> = eligible
        .iter()
        .filter_map(|id| picks.get(id).map(|pick| (*id, *pick)))
        .collect();
    (!decisions.is_empty()).then(|| MemoryDecide {
        key: user_key(request_id),
        decisions,
    })
}

/// Puts the decided proposals into their groups and forgets their picks.
pub fn resolve(
    groups: &mut [Group],
    picks: &mut BTreeMap<i64, WireDecision>,
    decided: Vec<WireProposal>,
) {
    for proposal in decided {
        let _picked = picks.remove(&proposal.id);
        let slot = groups
            .iter_mut()
            .flat_map(|group| group.proposals.iter_mut())
            .find(|shown| shown.id == proposal.id);
        if let Some(slot) = slot {
            *slot = proposal;
        }
    }
}

/// Builds the groups of a fresh read, keeping proposals decided here in view.
///
/// The daemon lists only outstanding proposals; one decided in this review
/// stays shown with its outcome until the review is closed.
#[must_use]
pub fn merge(previous: &[Group], fresh: Vec<Group>) -> Vec<Group> {
    fresh
        .into_iter()
        .map(|mut group| {
            let kept = previous
                .iter()
                .filter(|old| old.bot == group.bot)
                .flat_map(|old| &old.proposals)
                .filter(|old| old.status != WireProposalStatus::Pending)
                .filter(|old| !group.proposals.iter().any(|new| new.id == old.id))
                .cloned()
                .collect::<Vec<_>>();
            let mut proposals = kept;
            proposals.append(&mut group.proposals);
            proposals.truncate(MAX_PROPOSALS);
            group.proposals = proposals;
            group
        })
        .collect()
}

/// Keeps the picks of proposals that can still be decided.
pub fn retain_picks(groups: &[Group], picks: &mut BTreeMap<i64, WireDecision>) {
    let open = eligible(groups);
    picks.retain(|id, _| open.contains(id));
}

/// Words for a proposal's section and edit, joined by a middle dot.
#[must_use]
pub fn label(proposal: &WireProposal) -> String {
    let section = match proposal.section {
        WireSection::Pref => text::inbox::MEMORY_PREF.get(),
        WireSection::Process => text::inbox::MEMORY_PROCESS.get(),
    };
    let op = match proposal.op {
        WireOp::Add => text::inbox::MEMORY_ADD.get(),
        WireOp::Replace => text::inbox::MEMORY_REPLACE.get(),
        WireOp::Remove => text::inbox::MEMORY_REMOVE.get(),
    };
    format!("{section} · {op}")
}

/// Words for a decided proposal, or `None` while it waits.
#[must_use]
pub fn status_label(status: WireProposalStatus) -> Option<&'static str> {
    match status {
        WireProposalStatus::Pending => None,
        WireProposalStatus::Approved => Some(text::inbox::MEMORY_APPROVED.get()),
        WireProposalStatus::Rejected => Some(text::inbox::MEMORY_REJECTED.get()),
        WireProposalStatus::Conflict => Some(text::inbox::MEMORY_CONFLICT.get()),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::bots::MemoryShowResult;
    use serde_json::json;

    use super::*;

    fn proposal(id: i64, status: WireProposalStatus) -> WireProposal {
        WireProposal {
            id,
            bot_id: 1,
            section: WireSection::Pref,
            op: WireOp::Add,
            index: None,
            target_text: None,
            text: Some(format!("규칙 {id}")),
            status,
            reason: None,
            created_at: 0,
            decided_at: None,
        }
    }

    fn group(bot: &str, broken: Option<&str>, proposals: Vec<WireProposal>) -> Group {
        Group {
            bot: bot.to_owned(),
            broken: broken.map(str::to_owned),
            proposals,
        }
    }

    #[test]
    fn 깨진_봇과_결정한_제안은_보낼_수_없다() {
        let groups = [
            group(
                "a",
                None,
                vec![
                    proposal(1, WireProposalStatus::Pending),
                    proposal(2, WireProposalStatus::Approved),
                ],
            ),
            group(
                "b",
                Some("bad"),
                vec![proposal(3, WireProposalStatus::Pending)],
            ),
            group("c", None, vec![proposal(4, WireProposalStatus::Pending)]),
        ];
        assert_eq!(eligible(&groups), [1, 4]);
    }

    #[test]
    fn 결정_인자는_고른_제안만_검토_순서로_보낸다() {
        let picks = BTreeMap::from([
            (4, WireDecision::Reject),
            (1, WireDecision::Approve),
            (9, WireDecision::Approve),
        ]);
        let params = decide_params(&[1, 4], &picks, "k1".into()).unwrap();
        assert_eq!(
            serde_json::to_value(params).unwrap(),
            json!({"key": {"caller": {"terminal": 0}, "request_id": "k1"},
                "decisions": [[1, "approve"], [4, "reject"]]})
        );
        assert!(decide_params(&[1], &BTreeMap::new(), "k2".into()).is_none());
        assert_eq!(
            serde_json::to_value(show_params("helper", "k3".into())).unwrap(),
            json!({"key": {"caller": {"terminal": 0}, "request_id": "k3"}, "bot": "helper"})
        );
        assert_eq!(
            serde_json::to_value(bots_params()).unwrap(),
            json!({"include_archived": false})
        );
    }

    #[test]
    fn 결과를_넣고_다시_읽어도_결정한_제안은_남는다() {
        let mut groups = vec![group(
            "a",
            None,
            vec![
                proposal(1, WireProposalStatus::Pending),
                proposal(2, WireProposalStatus::Pending),
            ],
        )];
        let mut picks = BTreeMap::from([(1, WireDecision::Approve), (2, WireDecision::Reject)]);
        let mut conflict = proposal(1, WireProposalStatus::Conflict);
        conflict.reason = Some("바뀜".into());
        resolve(&mut groups, &mut picks, vec![conflict]);
        assert_eq!(picks.keys().copied().collect::<Vec<_>>(), [2]);
        assert_eq!(groups[0].proposals[0].status, WireProposalStatus::Conflict);
        let fresh = vec![group(
            "a",
            None,
            vec![proposal(2, WireProposalStatus::Pending)],
        )];
        let merged = merge(&groups, fresh);
        let ids: Vec<i64> = merged[0].proposals.iter().map(|p| p.id).collect();
        assert_eq!(ids, [1, 2]);
        retain_picks(&merged, &mut picks);
        assert_eq!(picks.len(), 1);
        let gone = merge(&merged, vec![group("a", None, Vec::new())]);
        retain_picks(&gone, &mut picks);
        assert!(picks.is_empty());
    }

    #[test]
    fn 제안_문구는_절과_편집을_잇는다() {
        let mut shown = proposal(1, WireProposalStatus::Pending);
        assert_eq!(label(&shown), "업무 선호도 · 추가");
        shown.section = WireSection::Process;
        shown.op = WireOp::Replace;
        assert_eq!(label(&shown), "업무 프로세스 · 바꾸기");
        assert_eq!(status_label(WireProposalStatus::Pending), None);
        assert_eq!(status_label(WireProposalStatus::Rejected), Some("거절됨"));
    }

    #[test]
    fn 메모리_응답을_프로토콜_타입으로_읽는다() {
        let reply = json!({"bot": "helper", "text": "# x", "pending": [
            {"id": 1, "bot_id": 2, "section": "pref", "op": "add", "text": "t",
             "status": "pending", "created_at": 0}
        ], "broken": "missing section"});
        let shown: MemoryShowResult = serde_json::from_value(reply).unwrap();
        assert_eq!(shown.pending.len(), 1);
        assert_eq!(shown.broken.as_deref(), Some("missing section"));
    }
}
