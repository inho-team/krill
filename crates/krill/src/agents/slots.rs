use std::collections::{BTreeMap, BTreeSet};

use krill_protocol::{errors, orch::TaskKind};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::Agent;
use crate::commands::Error;

const KINDS: [TaskKind; 5] = [
    TaskKind::Boilerplate,
    TaskKind::Test,
    TaskKind::Ui,
    TaskKind::Logic,
    TaskKind::Bugfix,
];

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Slot {
    pub(crate) name: String,
    pub(crate) agent: Agent,
    pub(crate) model: Option<String>,
    #[serde(default)]
    pub(crate) args: Vec<String>,
    #[serde(default)]
    pub(crate) on_repeat: OnRepeat,
}

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum OnRepeat {
    #[default]
    Handover,
    Promote,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct OrchConfig {
    pub(crate) slots: Vec<Slot>,
    pub(crate) kinds: BTreeMap<TaskKind, String>,
    #[serde(rename = "handover_after")]
    _handover_after: Option<u32>,
    #[serde(rename = "max_parallel_checks")]
    _max_parallel_checks: Option<usize>,
}

impl OrchConfig {
    pub(crate) fn validate(&self) -> Result<(), String> {
        let mut names = BTreeSet::new();
        for (index, slot) in self.slots.iter().enumerate() {
            if !names.insert(slot.name.as_str()) {
                return Err(format!(
                    "orch.slots[{index}].name에 중복된 슬롯 이름이 있습니다: {}",
                    slot.name
                ));
            }
        }
        for (kind, name) in &self.kinds {
            if !names.contains(name.as_str()) {
                return Err(format!(
                    "orch.kinds.{}에 지정된 슬롯이 없습니다: {name}",
                    kind.as_str()
                ));
            }
        }
        Ok(())
    }

    pub(crate) fn table(&self) -> Result<Value, Error> {
        let mut kinds = BTreeMap::new();
        for kind in KINDS {
            let slot = pick(self, Some(kind), None, None)?;
            let _previous = kinds.insert(kind, slot.map(|(_, slot)| &slot.name));
        }
        Ok(json!({
            "slots": self.slots,
            "kinds": kinds,
            "next": "krill orchestration worker-start --kind 또는 --slot으로 실행할 슬롯을 지정하세요."
        }))
    }
}

pub(crate) fn fold(grade: u8, slots: usize) -> usize {
    (usize::from(grade - 1) * (slots - 1)).div_ceil(2)
}

pub(crate) fn pick<'a>(
    config: &'a OrchConfig,
    kind: Option<TaskKind>,
    slot: Option<&str>,
    promote_from: Option<u32>,
) -> Result<Option<(usize, &'a Slot)>, Error> {
    if config.slots.is_empty() && promote_from.is_none() && slot.is_none() {
        return Ok(None);
    }
    if let Some(name) = slot {
        return named(config, name).map(Some);
    }
    if let Some(from) = promote_from {
        return from
            .checked_add(1)
            .and_then(|next| usize::try_from(next).ok())
            .and_then(|next| config.slots.get(next).map(|slot| (next, slot)))
            .map(Some)
            .ok_or_else(promote_unavailable);
    }
    kind.map(|kind| {
        if let Some(name) = config.kinds.get(&kind) {
            return named(config, name);
        }
        let index = fold(kind.grade(), config.slots.len());
        config
            .slots
            .get(index)
            .map(|slot| (index, slot))
            .ok_or_else(|| Error::failure("작업 종류에 맞는 슬롯을 찾을 수 없습니다"))
    })
    .transpose()
}

fn named<'a>(config: &'a OrchConfig, name: &str) -> Result<(usize, &'a Slot), Error> {
    config
        .slots
        .iter()
        .enumerate()
        .find(|(_, slot)| slot.name == name)
        .ok_or_else(|| Error::usage(format!("설정에 지정한 슬롯이 없습니다: {name}")))
}

pub(crate) fn promote_unavailable() -> Error {
    Error {
        kind: errors::PROMOTE_UNAVAILABLE.into(),
        ..Error::failure("승격할 상위 슬롯이 없습니다")
    }
}

pub(crate) fn launch_agent(
    explicit: Option<Agent>,
    picked: Option<(usize, &Slot)>,
) -> Result<Agent, Error> {
    explicit
        .or_else(|| picked.map(|(_, slot)| slot.agent))
        .ok_or_else(|| Error::usage("선택한 슬롯이 없으므로 --agent를 지정하세요"))
}

pub(crate) struct Resolved {
    pub(crate) agent: Agent,
    pub(crate) argv: Vec<String>,
    pub(crate) slot: Option<(String, u32)>,
    pub(crate) model: Option<String>,
}

impl Resolved {
    pub(crate) fn agent_args(&self) -> &[String] {
        if self.model.is_some()
            && let Some((args, _model_flag)) = self.argv.split_last_chunk::<2>()
        {
            return args;
        }
        &self.argv
    }
}

pub(crate) fn assemble(
    mut base: Vec<String>,
    explicit_agent: Option<Agent>,
    explicit_model: Option<String>,
    slot_args: Option<Vec<String>>,
    picked: Option<(usize, &Slot)>,
) -> Result<Resolved, Error> {
    let agent = launch_agent(explicit_agent, picked)?;
    let picked = picked.filter(|(_, slot)| slot.agent == agent);
    if let Some((_, slot)) = picked {
        base.extend(slot_args.unwrap_or_else(|| slot.args.clone()));
    }
    let model = explicit_model.or_else(|| picked.and_then(|(_, slot)| slot.model.clone()));
    if let Some(model) = &model {
        base.extend(["--model".into(), model.clone()]);
    }
    let slot = picked
        .map(|(index, slot)| -> Result<_, Error> {
            let index =
                u32::try_from(index).map_err(|_| Error::usage("슬롯 수가 너무 많습니다"))?;
            Ok((slot.name.clone(), index))
        })
        .transpose()?;
    Ok(Resolved {
        agent,
        argv: base,
        slot,
        model,
    })
}

#[cfg(test)]
mod tests {
    use super::{OnRepeat, OrchConfig, Slot, assemble, fold, pick};
    use crate::agents::Agent;
    use krill_protocol::{errors, orch::TaskKind};

    fn codex_slot(name: &str, model: &str, args: &[&str]) -> Slot {
        Slot {
            name: name.into(),
            agent: Agent::Codex,
            model: Some(model.into()),
            args: args.iter().map(|arg| (*arg).into()).collect(),
            on_repeat: OnRepeat::Handover,
        }
    }

    #[test]
    fn fold_maps_grades_for_one_to_four_slots() {
        assert_eq!([1, 2, 3].map(|g| fold(g, 1)), [0, 0, 0]);
        assert_eq!([1, 2, 3].map(|g| fold(g, 2)), [0, 1, 1]);
        assert_eq!([1, 2, 3].map(|g| fold(g, 3)), [0, 1, 2]);
        assert_eq!([1, 2, 3].map(|g| fold(g, 4)), [0, 2, 3]);
    }

    #[test]
    fn explicit_values_beat_slot_and_foreign_agent_drops_slot_args() {
        let slot = codex_slot(
            "core",
            "gpt-6.2-sol",
            &["-c", "model_reasoning_effort=medium"],
        );
        let r = assemble(
            vec!["--yolo".into()],
            None,
            Some("gpt-x".into()),
            None,
            Some((1, &slot)),
        )
        .unwrap();
        assert_eq!(
            r.argv,
            [
                "--yolo",
                "-c",
                "model_reasoning_effort=medium",
                "--model",
                "gpt-x"
            ]
        );
        let r = assemble(vec![], Some(Agent::Claude), None, None, Some((1, &slot))).unwrap();
        assert_eq!(r.argv, Vec::<String>::new());
        assert_eq!(r.slot, None);
        assert_eq!(r.model, None);
        let r = assemble(
            vec![],
            Some(Agent::Claude),
            Some("claude-x".into()),
            Some(vec!["-c".into()]),
            Some((1, &slot)),
        )
        .unwrap();
        assert_eq!(r.argv, ["--model", "claude-x"]);
        assert_eq!(r.slot, None);
        let r = assemble(
            vec![],
            None,
            None,
            Some(vec!["-c".into(), "model_reasoning_effort=low".into()]),
            Some((1, &slot)),
        )
        .unwrap();
        assert_eq!(
            r.argv,
            ["-c", "model_reasoning_effort=low", "--model", "gpt-6.2-sol"]
        );
    }

    #[test]
    fn kinds_override_and_unknown_slot_errors() {
        let config = OrchConfig {
            slots: vec![
                codex_slot("light", "small", &[]),
                codex_slot("core", "big", &[]),
            ],
            kinds: [(TaskKind::Ui, "light".into())].into(),
            ..OrchConfig::default()
        };
        let selected = |slot, promote| {
            pick(&config, Some(TaskKind::Ui), slot, promote)
                .unwrap()
                .unwrap()
                .0
        };
        assert_eq!(selected(None, None), 0);
        assert_eq!(selected(None, Some(0)), 1);
        assert_eq!(selected(Some("light"), Some(0)), 0);
        assert!(pick(&config, None, Some("missing"), None).is_err());
    }

    #[test]
    fn named_slot_without_slots_is_an_error() {
        let config = OrchConfig::default();
        assert!(pick(&config, None, Some("core"), None).is_err());
        assert!(
            pick(&config, Some(TaskKind::Ui), None, None)
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn promote_past_top_is_unavailable() {
        let config = OrchConfig {
            slots: vec![codex_slot("light", "small", &[])],
            ..OrchConfig::default()
        };
        assert!(matches!(
            pick(&config, None, None, Some(0)),
            Err(error) if error.kind == errors::PROMOTE_UNAVAILABLE
        ));
    }
}
