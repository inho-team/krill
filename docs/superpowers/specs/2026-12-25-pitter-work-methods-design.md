# Pitter work methods design

- Date: 2026-12-25
- Status: implemented (W1). On 2026-12-25 the user decided "let's analyze oh my teams and pstack and adopt them as Pitter's way of working". "My calls" below are confirmed after real use
- Basis: [analysis of oh my teams and pstack](../../analysis/50-omt-pstack-work-methods.md)
- Previous step: [handing out work design](2026-12-20-krill-cli-tasks-design.md)

## Intent

When agents do or hand out work through Pitter, they work in the same order and leave the same evidence. Today `pitter-team` only explains the commands for handing over work, and how to do it and what counts as finished differ by agent. The side that handed it out receives one line, `pitter: 끝냄` ("done"), and does not know what to check.

## Approach

| Method | Verdict |
| --- | --- |
| **A. Shorten the playbooks and principles and put them in as Pitter instructions** | Chosen. With `pitter skills get`, the same text goes to every device and every agent. oh my teams 4.0.0 brought in pstack the same way |
| B. Keep pstack as a dependency | pstack is a Cursor and Claude Code plugin, not an npm package. It cannot go in the bundle sent to other devices and cannot be installed in Codex. Its rules on external actions without asking and forced deletion conflict with Pitter |
| C. The server attaches a playbook to the task header (`task start --type`) | The side taking the work receives it without a command. But the protocol and old commands on other devices get in the way, and it touches the same files as the O1 bundle that changes handing out work. Postponed to W2 |

## What changes

### New instructions `pitter-work`

Instructions without commands. Used both for one's own work and for work taken on.

| Section | Content | Source |
| --- | --- | --- |
| Before starting | The goal in one sentence, pick one type, skip for things that can be checked right away | oh my teams `omt-mode` |
| Picking a type | Criteria and required evidence for investigation, bug fix, feature, refactoring and performance | oh my teams `work-methods/README.md` |
| Procedure per type | 5 of them | pstack playbooks |
| Comparing with the goal | Five points in time | oh my teams `task-workflow.md` |
| Saying it is done | Check the state after the last edit, report checks that could not be run | Both |
| When the work was handed to you | Scope, questions go to the side that handed it out, no choice windows, answers up to 8000 characters, "done" only with evidence | pstack `worker.md`, Pitter header |
| Principles | 24, in one or two sentences each | pstack `principle-*` |

Everything goes in one set of instructions. The bundle sent to other devices carries only skills that have installed instructions (a stub) (`packages/server/src/cli-bundle.ts`), so splitting files by type would add six stubs and lengthen the agents' skill list by that much. The whole is only a little over 150 lines, so it can be read at once.

### Additions to `pitter-team`

| Section | Content |
| --- | --- |
| Where the work goes (new) | Small work is done directly, code changes that are not small use `--new`, read-only work goes in that worktree, do not switch the branch of your own worktree, the side taking the work cannot hand it out again, questions go first to the side that handed it out |
| Hand out a task | Five things to write in the task file: goal, scope, work type and required evidence (have the other side read `pitter skills get pitter-work`), check commands, what the user already decided (verbatim) |
| Answer or continue | When passing on the user's decision, separate the original words, the target and your own interpretation |
| Check the result (new) | `done` is a claim. Compare the diff with the goal, produce the required evidence once yourself, check at the last commit. When and how to get an independent review |
| Deliver and clean up | The side that took the work does not push or merge, permission for a PR is not permission to merge, report delivery and cleanup separately, do not delete your own worktree |

### Tests

- `pitter-work` appears in the skill list.
- Bodies and stubs are paired. Without a pair, the app dies while making the bundle.
- `pitter-work` has sections and required evidence for the five types, grants no rights, and has no commands at the start of a line.
- `pitter-team` has the agent read `pitter-work` and contains the sentences on checking results, branches, merge permission and approval.
- The existing tests actually run the review command example added to `pitter-team`.

## My calls

Decided without asking the user. They can change after use.

| Decision | Reason |
| --- | --- |
| The conditions for handing out work stay as they are | oh my teams assigns work that is not small to a first-level branch by default. Pitter decided to hand out only when the user asks (handing out work design), and agents use the user's limits |
| Five work types | The other 17 in pstack are tied to Cursor features or PR operations, or fit as a step of the five types |
| YAML request and report documents are not brought in | Pitter delivers the last answer as is. There is nowhere to validate a form, and answers are cut at 8000 characters |
| The model choice table is not brought in | `--model` belongs to the user and the device defaults |
| Competing candidates (`arena`) and parallel repetition (`swarm`) are not brought in | One chat can have up to four open tasks, and giving the same work to several agents uses that much more of the limit |
| "Do not wait for people" applies only to reversible work within scope | The pstack original includes external actions |
| Independent review is handed out read-only in the same worktree | The commits of the side that took the work are in that worktree. Pitter cannot enforce read-only, so it is written in the task file and the side handing it out checks with a diff |
| Instructions are written in English | All existing Pitter instructions are in English |

## Not done this time

| Item | What it needs | Where |
| --- | --- | --- |
| Second-level branches (the side taking work hands it out again) | One level of nesting | O5 of the plan to match orchestration |
| Reclaiming worktrees, stopping | `task close`, `task stop` | O1 |
| Ordered work (implement, review, fix) | `task start --after` | O2 |
| Putting the type and procedure in the header (approach C) | `task start --type`, protocol | W2. Done if, after using W1, the side taking the work often does not read the instructions |
| Showing the type and evidence on the task screen | Screen | O6 |

## Risks

| Risk | Response |
| --- | --- |
| The side taking the work does not run `pitter skills get pitter-work` | The side handing it out writes the type and required evidence in the task file, so the evidence requirement gets through. Only the procedure is missing. If frequent, W2 |
| The device of the side taking the work has an old command and does not know `pitter-work` | The command points to `pitter update`. The stub requires evidence from actually running things even without the instructions |
| The instructions grow and cost more to read | Only the section for one type of `pitter-work` has to be followed. If it proves long in use, the principles section is split off |
| pstack or oh my teams changes | The commits read are pinned in `packages/cli/NOTICE.md` and the analysis document. Keeping up is not an obligation |

## Done when

- `pnpm check` passes.
- In the installed app, `pitter skills get pitter-work` prints the body, and it is the same after `pitter update` on another device.
- In real use, the answer to one piece of handed-out work contains the required evidence for its type, and the side that handed it out reproduces that evidence to confirm it.

The first line was confirmed on this branch. The other two are confirmed after the installed app is replaced.
