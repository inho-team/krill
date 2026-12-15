//! Answering a decision bundle (`orch.decision_show`, `orch.decision_answer`).
//!
//! The user picks an offered option or writes an answer for each question not
//! answered yet, and may send only some of them. Answers are composed against
//! the bundle's version, so a bundle that changed meanwhile is read again
//! instead of answered blindly.

use std::collections::BTreeMap;

use krill_protocol::orch::{
    DecisionAnswer, DecisionAnswerValue, DecisionItem, DecisionPick, DecisionShow, DecisionState,
    DecisionView,
};

/// What the user chose for one question.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Choice {
    /// The offered option with this key.
    Option(String),
    /// An answer in the user's own words.
    Custom,
}

/// How the answer is sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Answer {
    /// Apply the recommendation of these one-based questions.
    Recommended(Vec<u32>),
    /// The user's own picks.
    Picks(Vec<DecisionPick>),
}

/// Parameters of `orch.decision_show`; the desktop has no calling terminal.
#[must_use]
pub fn show_params(id: i64) -> DecisionShow {
    DecisionShow { caller: None, id }
}

/// Whether the bundle can still be answered.
#[must_use]
pub fn is_open(view: &DecisionView) -> bool {
    view.status == DecisionState::Open
}

/// One-based numbers of the questions without a saved answer, in order.
#[must_use]
pub fn unanswered(view: &DecisionView) -> Vec<u32> {
    (1..)
        .zip(&view.items)
        .map(|(number, _)| number)
        .filter(|number| !view.answers.contains_key(number))
        .collect()
}

/// Question `number` (one-based).
#[must_use]
pub fn item(view: &DecisionView, number: u32) -> Option<&DecisionItem> {
    view.items
        .get(usize::try_from(number).ok()?.checked_sub(1)?)
}

/// The questions among `numbers` that have no recommended option.
#[must_use]
pub fn missing_recommended(view: &DecisionView, numbers: &[u32]) -> Vec<u32> {
    numbers
        .iter()
        .copied()
        .filter(|&number| item(view, number).is_none_or(|item| item.recommended.is_none()))
        .collect()
}

/// The picks to send for the unanswered questions.
///
/// A chosen option sends its key; an own answer sends its trimmed text when it
/// is not empty. Questions without options take only own answers.
#[must_use]
pub fn picks(
    view: &DecisionView,
    choices: &BTreeMap<u32, Choice>,
    texts: &BTreeMap<u32, String>,
) -> Vec<DecisionPick> {
    unanswered(view)
        .into_iter()
        .filter_map(|number| {
            let options = item(view, number).is_some_and(|item| !item.options.is_empty());
            match choices.get(&number) {
                Some(Choice::Option(key)) => Some(DecisionPick::Choice {
                    item: number,
                    key: key.clone(),
                }),
                Some(Choice::Custom) | None if !options || choices.contains_key(&number) => {
                    let text = texts.get(&number)?.trim();
                    (!text.is_empty()).then(|| DecisionPick::Text {
                        item: number,
                        text: text.to_owned(),
                    })
                }
                _ => None,
            }
        })
        .collect()
}

/// Parameters of `orch.decision_answer` for bundle `id` read at `version`.
#[must_use]
pub fn answer_params(id: i64, request_id: String, version: i64, answer: Answer) -> DecisionAnswer {
    let mut params = DecisionAnswer {
        key: None,
        request_id,
        id,
        expected_version: Some(version),
        recommended_items: Vec::new(),
        recommended: false,
        picks: Vec::new(),
    };
    match answer {
        Answer::Recommended(items) => {
            params.recommended = true;
            params.recommended_items = items;
        }
        Answer::Picks(picks) => params.picks = picks,
    }
    params
}

/// Words for a saved answer: the user's text, or the label of the chosen option.
#[must_use]
pub fn saved_label(item: &DecisionItem, value: &DecisionAnswerValue) -> String {
    match value {
        DecisionAnswerValue::Text(text) => text.clone(),
        DecisionAnswerValue::Choice(key) => item
            .options
            .iter()
            .find(|option| option.key == *key)
            .map_or_else(|| key.clone(), |option| option.label.clone()),
    }
}

/// Forgets choices of questions that were answered or closed meanwhile.
pub fn retain_open<V>(view: &DecisionView, draft: &mut BTreeMap<u32, V>) {
    let open = if is_open(view) {
        unanswered(view)
    } else {
        Vec::new()
    };
    draft.retain(|number, _| open.contains(number));
}

#[cfg(test)]
mod tests {
    use krill_protocol::orch::DecisionOption;
    use serde_json::json;

    use super::*;

    fn question(options: &[&str], recommended: Option<&str>) -> DecisionItem {
        DecisionItem {
            question: "q".into(),
            context: None,
            options: options
                .iter()
                .map(|key| DecisionOption {
                    key: (*key).to_owned(),
                    label: format!("{key} 안"),
                    tradeoff: None,
                })
                .collect(),
            recommended: recommended.map(str::to_owned),
            tasks: Vec::new(),
            question_seq: None,
        }
    }

    fn view(items: Vec<DecisionItem>, answered: &[(u32, DecisionAnswerValue)]) -> DecisionView {
        DecisionView {
            id: 5,
            run_id: 1,
            status: DecisionState::Open,
            title: "t".into(),
            items,
            answers: answered.iter().cloned().collect(),
            inbox_id: Some(9),
            message_seq: None,
            created_at: 0,
            updated_at: 0,
            version: 3,
        }
    }

    #[test]
    fn 남은_질문과_추천_없는_질문을_고른다() {
        let shown = view(
            vec![
                question(&["a", "b"], Some("a")),
                question(&["c"], None),
                question(&[], None),
            ],
            &[(1, DecisionAnswerValue::Choice("a".into()))],
        );
        assert_eq!(unanswered(&shown), [2, 3]);
        assert_eq!(missing_recommended(&shown, &[1, 2, 3]), [2, 3]);
        assert_eq!(missing_recommended(&shown, &[9]), [9]);
        assert!(item(&shown, 0).is_none());
        assert!(item(&shown, 4).is_none());
    }

    #[test]
    fn 고른_답과_직접_입력을_보낼_답으로_바꾼다() {
        let shown = view(
            vec![
                question(&["a", "b"], Some("a")),
                question(&["c"], None),
                question(&[], None),
                question(&["d"], None),
            ],
            &[],
        );
        let choices = BTreeMap::from([(1, Choice::Option("b".into())), (2, Choice::Custom)]);
        let texts = BTreeMap::from([
            (2, "  직접 쓴 답 ".to_owned()),
            (3, "옵션 없는 질문".to_owned()),
            (4, "고르지 않으면 버린다".to_owned()),
        ]);
        assert_eq!(
            picks(&shown, &choices, &texts),
            [
                DecisionPick::Choice {
                    item: 1,
                    key: "b".into()
                },
                DecisionPick::Text {
                    item: 2,
                    text: "직접 쓴 답".into()
                },
                DecisionPick::Text {
                    item: 3,
                    text: "옵션 없는 질문".into()
                },
            ]
        );
        let blank = BTreeMap::from([(2, "   ".to_owned())]);
        let custom = BTreeMap::from([(2, Choice::Custom)]);
        assert_eq!(picks(&shown, &custom, &blank), []);
    }

    #[test]
    fn 답_인자는_버전과_두_가지_모양을_보낸다() {
        let recommended = answer_params(5, "k1".into(), 3, Answer::Recommended(vec![1, 3]));
        assert_eq!(
            serde_json::to_value(&recommended).unwrap(),
            json!({"key": null, "request_id": "k1", "id": 5, "expected_version": 3,
                "recommended_items": [1, 3], "recommended": true, "picks": []})
        );
        let picks = answer_params(
            5,
            "k2".into(),
            3,
            Answer::Picks(vec![DecisionPick::Text {
                item: 2,
                text: "x".into(),
            }]),
        );
        let value = serde_json::to_value(&picks).unwrap();
        assert_eq!(value["recommended"], json!(false));
        assert_eq!(
            value["picks"],
            json!([{"type": "text", "item": 2, "text": "x"}])
        );
        assert!(value.get("recommended_items").is_none());
        assert_eq!(
            serde_json::to_value(show_params(5)).unwrap(),
            json!({"caller": null, "id": 5})
        );
    }

    #[test]
    fn 저장한_답은_선택지_이름이나_글로_보인다() {
        let asked = question(&["a"], None);
        assert_eq!(
            saved_label(&asked, &DecisionAnswerValue::Choice("a".into())),
            "a 안"
        );
        assert_eq!(
            saved_label(&asked, &DecisionAnswerValue::Choice("gone".into())),
            "gone"
        );
        assert_eq!(
            saved_label(&asked, &DecisionAnswerValue::Text("글".into())),
            "글"
        );
    }

    #[test]
    fn 답한_질문과_닫힌_결정의_선택은_버린다() {
        let mut shown = view(
            vec![question(&["a"], None), question(&["b"], None)],
            &[(1, DecisionAnswerValue::Choice("a".into()))],
        );
        let mut draft = BTreeMap::from([(1, Choice::Custom), (2, Choice::Custom)]);
        retain_open(&shown, &mut draft);
        assert_eq!(draft.keys().copied().collect::<Vec<_>>(), [2]);
        shown.status = DecisionState::Cancelled;
        assert!(!is_open(&shown));
        retain_open(&shown, &mut draft);
        assert!(draft.is_empty());
    }

    #[test]
    fn 결정_응답을_프로토콜_타입으로_읽는다() {
        let reply = json!({"decision": {
            "id": 5, "run_id": 1, "status": "open", "title": "t",
            "items": [{"question": "q", "context": null, "options": [], "recommended": null}],
            "answers": {"1": {"text": "x"}}, "inbox_id": 9, "message_seq": null,
            "created_at": 0, "updated_at": 0, "version": 2,
        }, "next": "done"});
        let shown: krill_protocol::orch::DecisionShowResult =
            serde_json::from_value(reply).unwrap();
        assert_eq!(shown.decision.version, 2);
        assert_eq!(unanswered(&shown.decision), Vec::<u32>::new());
    }
}
