# User decisions

Resolve worker questions within the coordinator's authority. Group questions that require the user and identify the tasks waiting on each answer. An active worker routes questions and escalations to its own coordinator, including the Home Chat bot when it coordinates that dispatch.

## Open, append, or cancel

```sh
krill --json orchestration decide --file decision.json
krill --json orchestration decide --append 3 --file follow-up.json
krill --json orchestration decide --cancel 3
```

Use a JSON draft with this shape. Replace task IDs and the optional worker question sequence with values from the current run.

```json
{
  "title": "Search behavior",
  "items": [
    {
      "question": "How should an empty query behave?",
      "context": "The new search panel opens with an empty field.",
      "options": [
        {"key": "recent", "label": "Show recent results", "tradeoff": "Uses local history"},
        {"key": "blank", "label": "Wait for input"}
      ],
      "recommended": "recent",
      "tasks": [12],
      "question_seq": 41
    }
  ]
}
```

A bundle can have 1 to 20 items and each item can have up to 6 options. Omit options or pass an empty list for a free-text question. A text field can hold up to 16 KiB. The serialized decision, including saved answers, can occupy up to 512 KiB.

Opening a decision pauses linked tasks in `waiting_user` and creates a user Inbox item. Other tasks can proceed. Where decision push is configured, opening schedules one notification. Appending updates the existing Inbox item without sending another push. A Home Chat coordinator also gets a note linking to the Inbox item. Only one decision can be open per run.

`decision-list` returns summaries for the coordinator. Use `--run <id>` to select the run and `--include-closed` to include answered and cancelled decisions. Set page size with `--limit` (default 50, maximum 200). Pass `result.next_before` as `--before` for the next page.

## Read and answer as the user

Run these commands from a user terminal. Use `--terminal <id>` if you need to select that terminal explicitly.

```sh
krill --json orchestration decision-show --id 3
krill --json orchestration decide-answer --id 3 --version 1 --pick 1=recent --text '2=Keep existing defaults'
krill --json orchestration decide-answer --id 4 --version 1 --recommended --items 1,2
```

Use the bundle version returned by `decision-show`. Repeat `--pick N=KEY` and `--text 'N=TEXT'` to answer multiple one-based items at once. With `--recommended`, list the reviewed item numbers in `--items`. Krill applies recommendations to those unanswered items. A partial answer is saved. When all items are answered, Krill restores linked tasks, resolves the Inbox item, and wakes the coordinator with an `answer` message. The coordinator interprets it and replies to worker questions by sequence. Cancelling restores the linked tasks as well.

| Error | Action |
| --- | --- |
| `decision_open` | Append to the existing bundle or wait for it to close. |
| `decision_conflict` | Run `decision-show` and review the current bundle before answering. |
| `decision_closed` | Inspect the existing result and open a new bundle for any further decisions. |
| `decision_forbidden` | Have the user show or answer the decision. Krill rejects these operations from any run's coordinator, an active worker, or a bot Home Chat. |

Use `--retry-request` and the original arguments to replay the result of an uncertain mutation. The CLI uses `orch.decide`, `orch.decision_list`, `orch.decision_show`, and `orch.decision_answer`.
