# krill long-term roadmap: finishing work without going back to the orca window

- Date: 2026-12-23
- Status: draft (not yet approved by the user)
- Based on: krill `main` `eb44b7d` (0.4.1), installed orca 1.4.318, reference source `stablyai/orca@2bff2a6317e7`
- Parent design: [krill design](2026-12-18-krill-design.md)
- Detailed design: [design for finishing work (M1–M5)](2026-12-23-krill-finish-work-design.md)
- Implementation plans: [M1](../plans/2026-12-23-krill-m1-agent-answers.md), [M2](../plans/2026-12-23-krill-m2-worktrees.md)

## 1. Goal

Do everything inside krill: hand over work, review the result, fix it and finish it as a PR. It works in the Mac window, on the phone and on the tablet.

Copying every orca feature is not the goal. orca keeps running terminals, agents and worktrees. krill fills in its screens by calling methods orca already provides.

**Whether it is finished is judged by the following scenario.** Complete all of it without opening the orca window once.

1. Create a new worktree and hand work to an agent.
2. Answer the agent's questions and approval requests.
3. Look at the changed code, add notes to lines and have it fixed again.
4. Fix small typos yourself.
5. Commit, create a PR and check the CI results.
6. Merge, then delete the worktree.

## 2. Current differences

| Step | `main` now | Where it gets stuck | Bundle |
| --- | --- | --- | --- |
| Creating worktrees | Only when handing out work with `krill task` | No way to create one on screen | M2 |
| Attachments, permissions, voice | The buttons are off | Being built in `feat/engine-icons` (uncommitted) | M0 |
| Answering questions | Questions show only as text | They cannot be answered | M1 |
| Sending the next message while it works | Sent right away | It cannot be queued or removed | M1 |
| Reviewing changed code | Only working changes per file | No comparison of the whole branch and no line notes | M3 |
| Fixing by hand | Files are read-only | No editing, new files or content search | M4 |
| Discarding changes | None | It has to be done in orca | M3 |
| PRs and CI | The buttons are off | No creating PRs or checking CI | M3 |
| Conflicts | Says "Resolve this in orca" | No resolving, continuing or aborting | M4 |
| Deleting worktrees | None | It has to be done in orca | M2 |
| Quick navigation | None | No ⌘K search | M5 |

## 3. Bundles

```text
M0 groundwork ──┬─► M1 answering agents ─────┐
                ├─► M2 worktrees             ├─► M3 review and PRs ─► M4 editing and conflicts ─► M5 quick navigation
                └─────────────────────────┘                                      │
                                                          M6 remote R3, member main sessions ◄┘
```

M1 and M2 do not wait for each other. But both edit the copy files (`ko.ts`, `en.ts`), so merge one and then bring the other in line. From M3 on, the order is checked again after using the earlier bundles.

| Bundle | Content | Done when (in the installed app) |
| --- | --- | --- |
| **M0** | Merge the composer and rail work in progress, orca 1.4.318 conformance, check approval cards for real | 1.4.318 is among the verified versions, and a real approval card is allowed and denied in krill |
| **M1** | Answering questions, queue | In the Mac window and on the phone, answering an agent's question lets the work continue |
| **M2** | Creating and deleting worktrees | Creating, giving work and deleting are all done in krill. Uncommitted changes are never deleted without confirmation |
| **M3** | Branch comparison, line notes, discarding changes, creating PRs, CI | In a test repository, a change fixed through notes goes up as a PR, and a failed CI is handed to an agent |
| **M4** | Editing files, finding files, searching content, resolving conflicts | Saves without overwriting a file an agent changed at the same time. Resolves a rebase conflict and continues |
| **M5** | ⌘K search, shortcuts | Moves to worktrees and sessions on other devices without a mouse |
| **M6** | My browser tabs and workflow editing on the phone ([remote parity R3](2026-12-20-krill-remote-parity-design.md)), a main session per member | Decided in each design |

### M0 to do

- [ ] Split `feat/engine-icons` into commits, bring it in line with `origin/main`, pass `pnpm check` and merge. It is an uncommitted change that edits 119 files and adds 26 paths, and it is 5 commits behind `main`. **Do not let other work overwrite this change.**
- [ ] M1–M5 start from the merged screens, because this branch edits `App.tsx`, `store.ts`, `Composer.tsx`, `AgentItems.tsx`, `SpacesTree.tsx`, `GitPanel.tsx` and `ws.ts`.
- [ ] Check the orca version on each connected device and run the conformance tests. Put only versions that pass in `VERIFIED_ORCA` in `packages/orca-client/src/version.ts`.
- [ ] Update the reference source to the installed version. The clone's `package.json` is now 1.4.214. After updating, compare the method definitions in section 5 below again.
- [ ] In a test session with permissions set to "Ask", check allowing and denying an approval card for real. So far the auto-allow setting meant no card came, so it [could not be checked](../../analysis/12-b1b-agent-tab.md).
- [ ] Update the installed app on the local Mac to 0.4.1 or later. It is 0.4.0 now.

## 4. Rules for every bundle

1. **Build phone and tablet together.** Do not add something only to the Mac and postpone the rest. Ask the user before leaving something out.
2. **Keep orca formats only in `packages/orca-client`.** Screens know only the krill format.
3. **Raise unknown responses as errors that name the method.**
4. **Judge features by capability.** If a device does not support one, turn the button off and show why. Do not guess from version numbers.
5. **For actions that delete or overwrite, show the target first.** The server checks again, and `force` is never added automatically.
6. **If the result is unknown, say so.** Do not automatically resend a write request whose connection dropped after sending.
7. **Install and use every bundle.** Fix the next bundle's plan after user feedback.
8. **Do not use sessions in real use for tests.** Tests run only in the `krill-conformance` repository and test worktrees.

A bundle is finished only when all of the following are met.

- [ ] `pnpm check` passes, and CI on `main` passes after merging (including Windows)
- [ ] Conformance tests for new methods pass on macOS and Windows devices
- [ ] Screen tests at widths 390, 820 and 1440 pass
- [ ] New behavior checked on an iOS simulator and an Android emulator
- [ ] The done condition checked in the installed app, with results and limits recorded in `docs/analysis/`

## 5. Status of checking orca methods

The names of all methods below were found in the files of the installed 1.4.318 app. Parameters and response formats were read from the reference source, and **no real calls have been made yet.** The first task of each bundle confirms them with conformance tests.

| Bundle | Methods |
| --- | --- |
| M1 | `agentSession.respondToQuestion`, `delivery` in `agentSession.send`, `agentSession.queuedMessageUpdate`, `agentSession.queuedMessageDelete` |
| M2 | `worktree.create` (in use), `worktree.rm`, `repo.baseRefDefault`, `repo.searchRefs`, `git.status` (in use) |
| M3 | `git.branchCompare`, `git.branchDiff`, `git.bulkDiscard`, `hostedReview.getCreationEligibility`, `hostedReview.create`, `hostedReview.forBranch`, `github.prChecks`, `github.prCheckDetails`, `github.rerunPRChecks` |
| M4 | `files.writeIfUnchanged`, `files.createFile`, `files.rename`, `files.delete`, `files.searchPaths`, `files.search`, `git.resolveConflict`, `git.abortMerge`, `git.continueRebase`, `git.sequencerContinue` |

The names of `agentSession.queuedMessageSend`, `agentSession.queuedMessagesResume` (M1), `git.atRiskLocalFiles` (M2), `git.completeMerge`, `git.abortRebase` and `git.sequencerAbort` (M4), which are not in the table, also exist.

## 6. What we will not do, and what we decide later

**Not doing.** A plugin system, pets, a feature tour, in-app ads, language servers and debuggers, orca accounts and managed servers, a Linux app.

**Decide when needed.** The evidence for these is too thin now, so they are not in a bundle. If real use keeps reopening orca for the same reason, they are raised to a bundle.

| Candidate | When to raise it |
| --- | --- |
| Replying to PR comments, merging PRs | GitHub is still opened often after M3 |
| AI commit messages, stacked PRs | The user asks for it while using M3 |
| Rewinding conversations, reordering the queue | The user asks for it while using M1 |
| Managing MCP and skills | Settings of several devices need to be aligned from krill |
| Linear, Jira, GitHub issues | External work items need to be linked to krill tickets |
| SSH devices | A device that cannot run the orca app has to be used |

## 7. Risks

| Risk | Response |
| --- | --- |
| An orca update changes methods | Add conformance tests in every bundle. Unverified versions are shown on screen, as now |
| Conflicts with the large change in progress | Do not edit screen code before the M0 merge |
| Files or worktrees are lost remotely | Saving uses only conditional writes. For deletion, the server checks the target again |
| The editor increases memory | The editor loads only when a file is opened. Measure the whole app's memory the same way before and after M4 |
| A registered phone is lost | Terminals can already be used from the phone, so new features do not widen its rights much. Even so, force-deleting worktrees sits behind the extra lock |

## 8. For the user to decide

Only confirm whether to go ahead as recommended. M1 can start regardless of these decisions.

| Question | Recommendation | Needed by |
| --- | --- | --- |
| Bundle order | As above | Before M1 starts |
| Force-deleting worktrees from the phone | Allow, but require a PIN or Face ID | Before M2 starts |
| Scope of PR support | GitHub only. For other services, turn the button off and show why | Before M3 starts |
| Editor | CodeMirror 6. The phone must use the same editor, and Monaco does not support mobile browsers | Before M4 starts |

## 9. Progress

| Bundle | Status | PR | Results document |
| --- | --- | --- | --- |
| M0 | Merged. Approval card checked | #103 | [43](../../analysis/43-m1-agent-answers.md) |
| M1 | Implemented. Installed app, iOS and Windows checks remain | #104, #105 | [43](../../analysis/43-m1-agent-answers.md) |
| M2 | Implemented. Installed app and iOS checks remain | #107, #108 | [44](../../analysis/44-m2-worktrees.md) |
| M3 | Implemented. Installed app check remains | #109, #110, #111, #112 | [45](../../analysis/45-m3-review-pr.md) |
| M4 | Implemented. Installed app check remains | #119, #120, #122 | [46](../../analysis/46-m4-edit-conflicts.md) |
| M5 | Design written | | |
| M6 | Workflow editing merged, main sessions implemented, my browser tabs remain | #177 | |
