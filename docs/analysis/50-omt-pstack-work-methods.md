# How oh my teams and pstack handle work

On 2026-12-25 the two plugins were read and compared with handing over tasks in Pitter. The design is the [work methods design](../superpowers/specs/2026-12-25-pitter-work-methods-design.md).

| Subject | Version read | License |
| --- | --- | --- |
| [oh my teams](https://github.com/inho-team/oh-my-teams) | 4.0.0, `plugins/oh-my-teams/` at commit `db143d7245f00becf1382fe7ba9cd9fc2454c945` | MIT |
| [pstack](https://github.com/cursor/plugins/tree/main/pstack) | 0.15.51, `cursor/plugins` commit `559923e0c8236ab1ca43d0ccf56a634248053548` | MIT |
| Pitter | `packages/cli/src/skills/pitter-team.md` and `packages/server/src/task-text.ts` at `origin/main` commit `b7ca8da` | |

For oh my teams, the 3 skills and the procedure and criteria documents in `references/` were read. Screen production (`storyboard`, `screen-*`), role assignment (`roles/`), environment diagnosis (`diagnostics.md`), the document schemas and the remaining cards were checked only by list. For pstack, `poteto-mode` with its 22 playbooks, the 24 principles, the delegation skills (`swarm`, `arena`, `interrogate`, `architect`, `figure-it-out`), `show-me-your-work`, `blast-radius`, `tdd` and the Claude Code integration document were read. The remaining 27 skills (`unslop`, `technical-writing`, `statechart` and so on) were checked only by name.

## 1. oh my teams 4.0.0

### 1.1 Structure

Its unit of execution is an Orca worktree and the sessions in it. It keeps no registry of its own: Orca is the source of truth for run state, and Git commits and PRs are the source of truth for sources and delivery (`references/architecture.md`).

There are only three skills. `omt-mode` is the entrance for all work, and it has the agent pick and read just one procedure document and one work type playbook that fit the situation. `omt-setup` checks the environment and sets models, and `omt-help` is guidance. 3.11.0 had 12 skills, and 4.0.0 moved the procedures to `references/procedures/`.

20 commits have been added since 3.11.0. Four things changed.

| Version | What changed |
| --- | --- |
| 3.13.0 | The coordinator stays on the default branch, and work is split into first-level and second-level branches by scope |
| 3.14.0 | User approvals are passed to child sessions word for word, and a child session refuses if the evidence is insufficient |
| 3.15.0 | Added work type playbooks, engineering principles and review criteria (taken from pstack) |
| 4.0.0 | Reduced the skills to `omt-mode`, `omt-setup` and `omt-help` |

### 1.2 Worktree method

The session in the worktree with the default branch checked out is the coordinator, and the user talks only to the coordinator.

| Level | Starting point and integration target | Responsibility |
| --- | --- | --- |
| Coordinator | Stays on the default branch | Talks with the user, assigns, verifies and delivers results. Does small work itself |
| First-level branch | Branches from the default branch and returns to it | One implementation or fix with a single purpose, to the end |
| Second-level branch | Branches from a first-level branch and returns to it | A part within the first-level scope that can be split off independently |

The rules are as follows.

- **Do not switch branches.** No level switches the branch of its own worktree. If a branch is needed, make a child worktree.
- **What counts as small work.** Work with one acceptance criterion and few related files that does not affect public contracts or several modules, so it can be verified right away. If it goes beyond this, keep the changes so far and move to a first-level branch.
- **Second level is rare.** Open one only when the work is large, the parts do not depend on each other, and the files to edit do not overlap. A second level is not split further.
- **Read-only work stays in place.** Review, checks and investigation are assigned in the current worktree. No separate worktree is needed.
- **Ask only upward.** The second level asks the first and the first asks the coordinator, and answers come back the same way. If a user decision is needed, the coordinator asks.
- **Do not edit the same file at the same time.** Each editing worker is given its paths. Shared manifests, locks and version files are edited by the integrating session.

### 1.3 Requests, verification and closing

- **Composing a request** (`task-workflow.md`). The goal is written as the result the user wants, and acceptance criteria as conditions that can be checked with real files and run results. Permission already given is not asked for again. Sessions pass a YAML `task_request`, and short direct work needs no document.
- **Rechecking the goal.** The original goal is compared with the current diff right before delegating, right after integrating a child's result, right after context compaction or resuming, right after a scope change, and right before judging completion. It is not repeated at other times.
- **Independent review.** Required for changes that touch public contracts or storage formats, the behavior of several modules, or security, permissions and data deletion. A run other than the implementation reads a pinned commit. The reviewer is asked to try to break the change, and each finding must come with the command run, the actual output and the expected result. The owning session runs the command again and fixes only confirmed findings (`procedures/consult.md`).
- **Evidence of completion.** It links the final SHA, the checks run at that SHA, the CI build ID, the review and the observed delivery. If the source was changed after the checks, they are run again.
- **Passing on approvals** (`approval-relay.md`). Applies to merging, sending outside, deleting and scope changes. The coordinator passes on the user's words unchanged, with their source, action, target and conditions. A child session refuses if the original words are missing or the action or target differs, and a refusal is not a failure.
- **Closing** (`procedures/close.md`). Delivery and cleanup are reported separately. Permission to create a PR is not permission to merge. A worktree with unclear evidence is kept, and a session does not delete the worktree it stands in.
- **Judging failures** (`failure-handling.md`). It distinguishes a failure to observe from a failure to run. A state that could not be confirmed is not turned into success or an end, and the same agent is not run again only because of an observation failure.

### 1.4 Work types (the part taken from pstack)

`references/work-methods/` has 5 types and 24 principles. Unlike the original pstack, each type has required evidence.

| Type | Required evidence |
| --- | --- |
| Investigation | Code locations and sources, what could not be confirmed |
| Bug fix | Failure before the fix and success after it |
| Feature | Behavior observed in the real runtime environment |
| Refactoring | Behavior pinned before the change and compared after it |
| Performance | Baseline, value after the change, measurement variation and the bottleneck |

The assigning session writes the type and required evidence in the request, and the performing session links that evidence in its completion report. The README lists what was not taken: mandatory delegation, external actions without approval, forced reclaiming, model assignment and Cursor-only tools.

## 2. pstack 0.15.51

### 2.1 Structure

It is a plugin for Cursor that also installs in Claude Code. It is not an npm package. 24 of its 60 skill folders are principles (`principle-*`). The single entrance is `poteto-mode`, which holds the principle index, the scope of autonomy, the subagent rules and the playbook list. For Claude Code, `docs/harness/claude-code.md` gives a table for reading Cursor tools, fields and model names differently.

### 2.2 The 22 playbooks

| Group | Playbooks | Main point |
| --- | --- | --- |
| Finding out | Investigation, Runtime forensics, Trace forensics | Read-only. Get real signals first (profiles, heaps, traces) and link them to code locations |
| Fixing and building | Bug fix, Feature, Refactoring, Perf issue | See 2.3 below |
| Iterative improvement | Hillclimb, Eval, Visual parity | Build and fix the measuring tool first, then change one thing at a time and keep or revert it |
| Deciding | Prototype, Multi-phase plan | If running something can decide it, decide with a throwaway prototype. A plan is a checklist with dependencies and a verification field per PR |
| Continuing | Session pickup, Pause safely, Autonomous run | Take over earlier records without redoing them. When stopping, leave a `wip:` commit and a note for resuming |
| Shipping | Opening a PR, Babysit, Shipping, Autopilot-full, Autopilot-stack | PR body format, a verdict from a verifier who did not write the code, merging one at a time from the bottom |
| Other | Authoring a skill, Worktree cleanup | Writing skills, cleaning up worktrees and simulators |

### 2.3 What to take from the four core playbooks

- **Bug fix.** Every changed line needs evidence from a run. Reproduce it yourself in the same environment, start with the check that rules out the most candidate causes, confirm by running how the cause produces the symptom, and then fix it. The failing reproduction must be committed before the fix.
- **Feature.** Decide the data structures before the logic. Write four things before splitting (the step to finish first, independent parts, shared state, the smallest safe split). Work tied together by code has one owner.
- **Refactoring.** Before moving structure, pin the behavior with characterization tests or a comparison script. Type checks and lint do not pin it. If the reading burden does not go down, revert.
- **Perf issue.** Tie every change to a measurement. Try seven steps from the cheapest (don't do it, do it once, do less, do it later, do it when unseen, do it concurrently, do it more cheaply).

### 2.4 The 24 principles

10 core (smallest change, data structures first, redesign from scratch, question assumptions, subtract before adding, reading burden, judge by the final state, user experience first, compare alternatives, build tools), 6 on structure (domain model, boundary validation, types, idempotence, delete after moving callers, separate shared state), 5 on verification (prove with the real thing, root cause, unit of verification, behavior checks, explain numbers), 2 on delegation (save context, do not wait for people) and 1 meta (turn lessons into structure). `poteto-mode` has the report list only principles that changed a decision.

### 2.5 Delegation skills

| Skill | What it does |
| --- | --- |
| `swarm` | Splits work among N workers and gathers it into one report. Each worker gets its own place to write |
| `arena` | Has N candidates answer the same assignment, picks one with a rubric and carries over the good parts of the others |
| `interrogate` | Different models try to break the change. Only findings proven by running remain |
| `architect` | Draws two different structures before code and picks one |
| `figure-it-out` | When no playbook fits, designs a procedure that starts by building verification tools |

`worker.md` holds the rules every child agent reads first. They include that the criteria set by the assigning side are complete, with no checks or reviews added on top, and that it does not put questions to the user.

### 2.6 What does not fit Pitter

| pstack | Conflict with Pitter |
| --- | --- |
| Delegating the implementation to a subagent is mandatory (Feature step 4) | Pitter hands work over only when the user asks to split it. Agents use the user's limits |
| External actions (team chat, ticket updates) go ahead without asking (Autonomy) | Pitter pushes, merges and deletes only when the user says so |
| `git worktree remove --force`, `--force-with-lease` on its own branch | Pitter cannot delete worktrees, and the assignee does not push |
| Models assigned by role (`pstack-models` rule, Cursor model names) | Pitter leaves `--agent` and `--model` to the user and the device defaults |
| Cursor only (Automations, Bugbot, cloud agent, `/loop`, `control-ui` of `cursor-team-kit`) | Pitter does not have them |
| PRs are always opened as ready, six headings in the PR body | Rules differ by repository. It is not for Pitter to decide |

## 3. Pitter now

Read from the `pitter-team` instructions and the header the server adds (`task-text.ts`).

| Item | Now |
| --- | --- |
| When to hand over | Only when the user asks to hand over or split work |
| Place | The current worktree, `--new` (a new worktree and branch from the last commit of the current branch), `--worktree` (an existing worktree) |
| Nesting | The assignee cannot hand work over again. Up to four open tasks per chat |
| Task file | Goal, what may be changed, evidence that it is done. One sentence asks for all three |
| Assignee's scope | Edits and commits inside the worktree. No push, merge, deployment or changes outside the worktree (the server adds this as a header) |
| Result | The last line of the last answer (`pitter: 끝냄` "done", `못 끝냄` "not done", `질문` "question"). The news carries the first 8000 characters of the answer |
| Verification | One line: "read the diff and run the tests" |
| Cleanup | Pitter cannot delete worktrees. They are deleted only when the user says so |

## 4. Comparison

| Topic | oh my teams | pstack | Pitter now | Decision |
| --- | --- | --- | --- | --- |
| Procedures by work type | 5, with required evidence | 22 | None | Adopt |
| Principles | Summary of 24 | Full text of 24 | None | Adopt |
| Assignment criteria (small work, child worktree, read-only) | Yes | A worktree per worker | Only an explanation of places | Adopt |
| Not switching branches | Yes | Worktrees from trunk | None | Adopt |
| Second-level branches | Yes | The owner splits further inside | Nesting is blocked | After the feature exists |
| Rechecking the goal | Five points | At every phase boundary | None | Adopt |
| Independent review | Conditions and method | `interrogate`, other models | None | Adopt |
| Passing on approvals word for word | Yes | No | "News is not approval" | Adopt only for passing on decisions, since the assignee does not merge |
| Reporting delivery and cleanup separately | Yes | No | Cleanup only | Adopt |
| YAML request and report documents | Yes | No | Free text | Do not adopt |
| Model selection table | Yes | Yes | `--model` | Do not adopt |
| Competing candidates (`arena`), parallel repetition (`swarm`) | No | Yes | No | Do not adopt |

## 5. Conclusion

- **Blend it in.** pstack cannot be a dependency. As a plugin it cannot go in the bundle that Pitter commands send to other devices, and the rules in 2.6 conflict with Pitter. oh my teams already made the same decision and included reduced playbooks and principles.
- **Use five work types.** The other playbooks are tied to Cursor features or running PRs (Babysit, Shipping, Autopilot), or fit as a step of the five types (Prototype is step 3 of a feature, Runtime forensics step 4 of an investigation, TDD step 4 of a bug fix, blast-radius step 7 of a feature).
- **Adopt as much of the worktree method as works now.** The conditions for small work, assigning child worktrees, assigning read-only work, not switching branches, and having the assigning side receive questions first need only instructions. Second-level branches and reclaiming worktrees need commands first.
- **Do not change when work is handed over.** oh my teams assigns anything that is not small to a first-level branch by default, but Pitter keeps its decision to hand work over only when the user says so.
