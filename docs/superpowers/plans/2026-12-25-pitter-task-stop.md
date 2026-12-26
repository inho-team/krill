# Pitter handing out work O1 (stop and cleanup) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** With `pitter task stop`·`close`·`retry` and `--effort`, the side that handed out work stops it, closes finished chats and hands it out again.

**Architecture:** The first body, effort, closing record and previous and next tasks are added to the task record (`SavedTask`). `CliTasks` handles the three new commands. Stopping sends a stop to orca, confirms that it is idle by the agent status `TaskWatch` sees, and stores it. Creating chats and sending text use the current `CliMessages`.

**Tech Stack:** TypeScript, Hono, zod, SQLite (docs of `store.ts`), `node:util` parseArgs, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-pitter-task-stop-design.md`

**Branch:** `feat/task-stop` (branched from `b7ca8da` of `origin/main`). Another session uses the main checkout, so work in a separate worktree.

## Task 1: Conformance test

Make `packages/orca-client/conformance/task-stop.conformance.test.ts`. Use only worktrees of the test repository `krill-conformance` and new chats. Run it with `PITTER_SCRATCH_PREFIX=krill-o1-` so that it does not overlap with tests of other sessions.

- [x] A stop sent without a subscription and without knowing the fence stops a running turn (within 0.1 seconds).
- [x] `agent.wait` of a stopped turn is `done` with `cancellation`. A turn stopped right after starting is `unproven`.
- [x] Text sent with `agent.send` after stopping is executed. Queued text remains and is executed with it.
- [x] Claude waiting at a question prompt stops. For a waiting Codex only the turn ends and the status in the list remains.
- [ ] Stopping at an approval prompt. The permission settings on the local Mac do not ask, so no prompt appeared.
- [x] Sending a stop to an idle chat gives no error.
- [x] Text sent to a closed chat opens the chat again.
- [x] A chat given `effort` starts with that value. An unknown value gives no error.
- [x] Run on the local Mac (Claude, Codex) and the remote Mac (Claude), with the results moved to the design.
- [ ] Windows host. Claude and Codex are not signed in, so turns are refused. Run after the user signs in.

## Task 2: Formats and storage

- [x] `packages/protocol/src/cli-task.ts`: states `halted`·`retried`, `effort`·`chatClosed`·`retryOf`·`retriedBy` in `CliTask`, `effort` in `CliTaskStart`, `CliTaskRetry` input.
- [x] `packages/server/src/task-store.ts`: `body`·`effort`·`chatClosed`·`retryOf`·`retriedBy` in `SavedTask`. Two new states in `isOver`. New values in `taskView`.
- [x] Tests that read old records (tasks without the new fields).
- [x] `pnpm --filter @pitter/protocol test`, `pnpm --filter @pitter/server test`.

## Task 3: Effort

- [x] `CliMessages.openChat` takes `effort`.
- [x] `CliTasks.plan`: refuses `--effort` without `--model`. If the list before a new chat has the model, it is checked first.
- [x] After creating the chat, it checks against that chat's options and current value. If it differs, it does not send the text, closes the chat and fails.
- [x] `effort` goes into the hash that tells whether it is the same request.
- [x] Command `task start --effort` and help.

## Task 4: Stop

- [x] Add "confirms that it stopped" to `TaskWatchPort`. It is one of: idle, not in the list with 0 open places, or `agent.wait` of the last text is `done`. It waits up to 10 seconds.
- [x] `CliTasks.stop`: state branches (starting, already over, working), sending the stop, storing `halted` after confirming, undelivered news becomes `taken`. If the last text was queued, it says so.
- [x] `task send` for stopped work does not look at whether the chat is in the list.
- [x] Tests that no news goes out for a stopped turn, that a waiting `task wait` wakes with `halted`, and tests for a dropped connection and timeout.
- [x] Route `POST /tasks/:id/stop`, command `task stop`. Exit code 1 if it does not become idle in time.

## Task 5: Close

- [x] `CliTasks.close`: finished work only, `closeAgentSession`, storing `chatClosed`, 0 for an already closed chat.
- [x] Add `task retry` to the guidance of `task send` after closing.
- [x] Route `POST /tasks/:id/close`, command `task close`, the "chat closed" mark in `list --all` and `show`.

## Task 6: Handing out again

- [x] `task-text.ts`: the one line for handing out again and the marks of the new states.
- [x] `CliTasks.retry`: makes a new task with the same steps as `start` (same worktree, new chat), and after it becomes `working` changes the previous task to `retried`. The limit and the "while doing given work" rule apply.
- [x] Tests that require `--body-file` for old tasks without a body, that continue a request (`--retry`), and that change the agent, model and effort.
- [x] Route `POST /tasks/:id/retry`, command `task retry`.

## Task 7: Skill and documents

- [x] `packages/cli/src/skills/pitter-team.md`: the three commands, when to use them, fixing "Not available".
- [x] `packages/cli/test/skills.test.ts` and help tests.
- [x] `pnpm check`.

## Task 8: Real check and result document

- [x] With a development run, go through the flow of the design's done condition on the local Mac and one other device. Use an isolated `PITTER_HOME` and do not touch sessions in real use.
- [ ] Call `task list` with an old command (the bundle before this change) and see whether the version notice appears. It appears only for a command installed on another device, so do it when replacing the installed app.
- [x] Write the result document in `docs/analysis/` and add it to the index. Update the O1 status in the plan.
- [ ] Replace the installed app only after asking the user.
