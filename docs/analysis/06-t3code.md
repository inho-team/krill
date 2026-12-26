# t3code analysis

Base commit: `pingdotgg/t3code@c567c1a07ceb251df0e25771e37c368a9544e69a`

The base commit is `pingdotgg/t3code@c567c1a07ceb251df0e25771e37c368a9544e69a` (2026-12-18). Paths are relative to the root of the t3code repository, which is under `docs/references/t3code/` in this repository.

## Five-line summary

1. In t3code, web, desktop (Electron) and mobile (React Native) clients attach to one server. It calls itself a "control plane for coding agents", is MIT licensed, and its server is written in Node/TypeScript (Effect). Its product shape is almost the same as krill's "always-on daemon + desktop + mobile Chat UI".
2. Agents are driven by structured protocols, not by scraping a PTY screen. Codex is attached with `codex app-server` and JSON-RPC (stdio), Claude with `query()` of `@anthropic-ai/claude-agent-sdk`, and the rest with ACP (JSON-RPC). The events received are normalized into a common `TurnItem` schema.
3. Orchestration is event sourced. The order is command → decide events (no I/O) → commit events, projections and outbox in one SQLite transaction → a worker runs the side effects. Checkpoints are stored as hidden Git refs (`refs/t3/checkpoints/...`).
4. Its Chat UI is the most direct reference for the krill mobile Chat UI. It has collapsing of messages and "work groups", approval cards, plan cards, diffs per turn, a queue/steer composer, model and permission pickers and a virtual list.
5. What to leave out is clear too. The runtime (Node + Electron + RN) is heavy, and the code is huge at about 620,000 lines of non-test TS alone. krill should take the protocol, schema, UX and wire budget principles, and not follow the implementation, the stack or the cloud relay (Clerk and Cloudflare).

---

## 1. What it is, tech stack, process model, transport

### What it is
- It is "The open-source control plane for coding agents" (`README.md:9`). It supports Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx and any ACP agent (`README.md:27`).
- It does not resell tokens and uses the CLI subscriptions the user is already signed in to (`README.md:31`).
- `AGENTS.md:3` sums it up: "A Node WebSocket server wraps provider CLIs and agents ... and serves web, desktop, and mobile clients."

### Stack and packages
- It is a monorepo (pnpm 12, Node 26.14.0, `package.json:76-79`). The engine requirement of the server is `^22.16 || ^23.11 || >=24.10` (`apps/server/package.json:114-115`).
- `apps/server`: handles the WebSocket server, event-sourced orchestration, providers and checkpoints. Non-test `.ts` is about 406,000 lines (measured).
- `apps/web`: React + Vite + Tailwind. The main dependencies are TanStack Router, Tiptap (composer), `@legendapp/list` (virtual list), `@pierre/diffs`, katex, mermaid and pdfjs (dependencies in `apps/web/package.json`).
- `apps/desktop`: Electron 44.12.2 (`apps/desktop/package.json:26`).
- `apps/mobile`: React Native 0.88.1 and Expo (`apps/mobile/package.json:128`, `expo-sqlite`). `apps/mobile-nitro` is a trial of moving to Margelo Nitro UI and contains no RN (`apps/mobile-nitro/README.md:1-7`).
- `packages/contracts`: the wire contract defined with Effect Schema. There are 281 `Rpc.make(` calls (`packages/contracts/src/rpc.ts`, counted with grep).
- `packages/client-runtime`: connection and domain state shared by web, desktop and mobile.
- `packages/provider-*`, `packages/effect-codex-app-server`, `packages/effect-acp`: provider adapters and protocol clients.
- `native/`: has the Rust `resource-monitor` (sysinfo, `native/resource-monitor/Cargo.toml`), `libghostty-vt` (terminal) and others.
- `infra/relay`: the T3 Connect relay on Cloudflare Workers.
- All non-test `.ts/.tsx` is about 625,000 lines (measured with `git ls-files`).

### Process model
- **Server (environment)**: execution happens on the machine that has the workspace. Clients only control it through authenticated RPC and do not use their own file system or credentials instead (`docs/internals/01_architecture.md:3-6`).
- Owned by the server: provider processes, terminals, Git, checkpoints, persistent state (`01_architecture.md:10-11`).
- **CLI (`t3`)**: `t3 serve`/`t3 up` (background service), `t3 pair`, `t3 service install`, `t3 update` (`docs/user/background-service.md:9-18`).
- **Desktop**: Electron **spawns the server as a child process** (`apps/desktop/src/backend/DesktopBackendManager.ts:477,535`). The renderer follows the same RPC boundary (`01_architecture.md:5-6`). Native features at risk of crashing are kept in a separate child process (`01_architecture.md:68-72`).
- **Web**: either hosted directly by the server or the public `app.t3.codes` (`AGENTS.md:27`).
- **Mobile**: a remote client that attaches to any server (`AGENTS.md:31`).

### Transport and protocol
- Effect RPC runs over WebSocket and is serialized as JSON (`packages/client-runtime/src/rpc/session.ts:629` `RpcSerialization.layerJson`). Stream chunks have flow control with an ack window (`session.ts:600-620`).
- The socket is authenticated at upgrade time. After that the scope is checked for every RPC (`docs/internals/04_environment-auth.md:28-31`).
- Only one party, the client supervisor, is responsible for retries. It uses exponential backoff with jitter and does not resend mutations automatically on reconnect (`docs/internals/09_connection-runtime.md:9-12,78-79`).
- When mobile returns from the background or the desktop wakes from sleep, it does not always open a new socket. It sends a probe first and replaces the socket only if that fails (`09_connection-runtime.md:13-20`).

---

## 2. Agent integration in depth

### 2.1 Structured protocols, not screen scraping

| Provider | Method | Evidence |
| --- | --- | --- |
| Codex | A `codex app-server` child process and stdio JSON-RPC. The schema is generated code (`_generated/meta.gen.ts`) | `apps/server/src/provider/codexLaunchArgs.ts:27`, `packages/effect-codex-app-server/src/client.ts:305-321` |
| Claude | Claude Agent SDK `query()`. The SDK spawns the `claude` CLI (`pathToClaudeCodeExecutable`) | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts:80-94,1332-1352` |
| Others | ACP (Agent Client Protocol) JSON-RPC. Agents that are not first-party follow the spec strictly, and branches per vendor are forbidden | `docs/internals/03_providers.md:14-21`, `packages/effect-acp/` |

The methods exposed by Codex app-server were checked too (`packages/effect-codex-app-server/src/_generated/meta.gen.ts:5-207`).
- Threads: `thread/start|resume|fork|revert|compact/start|read`
- Turns: `turn/start|steer|interrupt`
- Approval requests from server to client: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/tool/requestUserInput`
- Streams: `item/agentMessage/delta`, `item/commandExecution/outputDelta`, `item/fileChange/patchUpdated`, `turn/diff/updated`, `item/reasoning/*`

krill can attach Codex and Claude the same way. The raw terminal mode and the Chat mode become different process models (assumption).

### 2.2 Adapter contract (`packages/provider-core/src/server/ProviderAdapter.ts`)
- `ProviderAdapter` provides `getCapabilities`, `planSelectionTransition` and `openSession` (`:1066-1118`).
- What the session runtime (`ProviderAdapterSessionRuntime`, `:857-1064`) provides:
  - Threads and turns: `ensureThread`, `resumeThread`, `startTurn`, `steerTurn`, `interruptTurn`, `respondToRuntimeRequest`, `readThreadSnapshot`, `rollbackThread`, `forkThread`
  - Optional: `compactThread`, `prepareCompaction`, `applyModelSelection`, `stopSubagent`, `unloadThread`, `mcpApps`, `mcpSignIn`
  - Session lifetime: `canResumeAfterRestart`, `idleTimeoutMs`
- The union of events an adapter emits is `ProviderAdapterEvent` (`:136-307`).
  - Normal updates: `provider_session.updated`, `provider_turn.updated`, `message.updated`, `turn_item.updated`, `subagent.updated`, `steer.updated` (pending/completed/cancelled), `runtime_request.updated`, `plan.updated`
  - Signals not persisted: `command_output.delta`, `prompt_suggestion.updated`
  - End: `turn.terminal` (completed/interrupted/cancelled/failed with `threadDisposition: reusable|broken`, including rate limit and retry information)
- Capabilities are declared in `OrchestrationV2ProviderCapabilities` (`packages/contracts/src/orchestrationV2.ts:489-505`). The items are sessions, threads, turns, streaming, tools, approvals, planning, subagents, context and checkpointing.
  - Rule 1: orchestration and clients look at **capabilities, not provider names** (`03_providers.md:3-5`).
  - Rule 2: unsupported features are turned off and degrade cleanly (`03_providers.md:44-46`).

### 2.3 Session, thread and turn model (`docs/internals/00_glossary.md:8-42`)
- **Thread**: a persistent conversation. It remains even if the provider process dies.
- **Turn/Run**: one cycle from user to agent.
- **Session**: a provider runtime attached to a thread. It can stop and resume.
- **Provider instance**: kept separately per account even for the same driver. Session state and credentials are isolated per instance, and ambient credentials the instance did not set are removed (`03_providers.md:11-13`).
- Defaults for cleaning up idle sessions (`apps/server/src/orchestration-v2/ProviderSessionManager.ts:100-103`):
  - A session that can resume ends after 2 minutes.
  - A session that cannot resume is kept for up to 30 minutes.
  - An "idle pin" lasts up to 4 hours.

  Starting when needed and stopping when idle matches krill's approach to memory.

### 2.4 Event-sourced orchestration (`01_architecture.md:30-48`)
- Processing flow:
  1. `Orchestrator` serializes commands and decides events without I/O.
  2. `EventSink` commits the events, projections, command receipts (idempotence) and outbox effects in one DB transaction.
  3. `EffectWorker` runs the side effects after the commit and feeds the results back as commands.
- A command ack only means "the intent was committed", not that the work is finished (`:40-41`).
- Worker lanes are divided by kind so that a stuck provider call cannot block Stop (`:43-44`).
- The event log keeps only a limited replay window. Projections therefore cannot be rebuilt from the beginning with the log alone (`:46-48`).

### 2.5 Approvals and permissions
- There are four modes: Supervised, Auto-accept edits, Auto and Full access (`docs/user/permission-modes.md:7-12`).
- **It does not imitate a mode by answering approvals automatically.** It exposes only modes the provider enforces natively and lowers the rest to Supervised (`03_providers.md:47-50`).
- Native approval option IDs pass through as they are, and it must be possible to decline every request (`03_providers.md:49-50`).
- The default options in the UI are Cancel, Decline, Always allow this session and Approve (`apps/web/src/components/chat/ComposerPendingApprovalActions.tsx:32-45`).
- Approval requests of subagents appear in the parent conversation with their name (`permission-modes.md:14`).
- If the user types a reply while Claude is waiting for approval, it declines with that text as feedback (`permission-modes.md:35`).
- The Claude adapter installs `canUseTool` in every mode, because of AskUserQuestion and ask rules (`ClaudeAdapter.ts:1606-1607`).

### 2.6 Diffs and checkpoints
- Checkpoints are hidden Git refs. They leave no commits on the user's branch (`01_architecture.md:61`). The ref format is `refs/t3/checkpoints/<base64url(threadId)>/turn/<n>` (`apps/server/src/checkpointing/CheckpointStore.test.ts:24`).
- The end of a turn and settling checkpoints and diffs are separate milestones (`01_architecture.md:52-59`).
  - When the turn ends, the run becomes `completed`.
  - The checkpoint is captured afterwards through the outbox.
  - Steer, queue and rollback line up behind until the capture is committed.
- Reverting has to match the conversation and the files together. If the provider cannot roll back the conversation, it **refuses before touching files** (`01_architecture.md:62-63`, `03_providers.md:62-63`).
- The sources of the diff panel are Turn changes, Uncommitted, the whole branch and the latest 100 commits. Selecting lines in a diff and adding a review comment puts it in the composer as a chip (`docs/user/diffs.md:7-27`).

### 2.7 Interrupt, steer, queue
- Codex uses `turn/interrupt` and `turn/steer` (`CodexAdapter.ts:8061,10071`).
- Claude uses `queryRuntime.interrupt()` of the SDK (`ClaudeAdapter.ts:2321`), and steering puts an `SDKUserMessage` into the input stream (`ClaudeAdapter.ts:16509-16600`).
- Claude handles slash commands as separate turns (`:16595-16599`).
- There is a trap with an early Stop. Cancelling before the provider registers the prompt can strand the session, so it cancels only after receiving the turn-started signal (`03_providers.md:104-105`).
- For an interrupt with no response, "Force stop" is offered after `run_interrupt_request.unresponsiveAt` (`orchestrationV2.ts:2326-2332`).
- The default follow-up action of the composer is either Queue (kept by the server) or Steer. `Cmd+Enter` does the opposite (`docs/user/composer.md:38-52`).
- Every way of ending (completion, Stop, error, process exit) has to settle open tool calls, subagents and pending requests (`03_providers.md:110-111`).

### 2.8 Resuming and multiple providers
- Claude resumes with `resume` + `resumeSessionAt` (message uuid) (`ClaudeAdapter.ts:1334-1335,1788-1812`). Codex uses `thread/resume`.
- There is also a mechanism to continue runs cut off by a server restart (`RestartContinuation.ts`, `resumeThread.restartContinuationRunId` `ProviderAdapter.ts:913-914`).
- The model or provider can be changed in the middle of a thread. A "portable handoff" then picks conversation history within a budget and passes it on. It puts the original request, recent turns and command results first, leaves out reasoning and attachments, and leaves references so omitted parts can be read again with tools (`docs/user/portable-handoffs.md:1-12`).
- The `handoff` TurnItem has five strategy values (`orchestrationV2.ts:2359-2377`).
- Usage limit errors are classified as `usage_limit`, and the reset time is recorded (`03_providers.md:112-113`). There is also a worker that resumes automatically (`UsageLimitRecoveryWorker.ts`).

---

## 3. Chat UI (reference for the krill mobile Chat UI)

### 3.1 TurnItem: the unit drawn on screen
The types of `OrchestrationV2TurnItem` (`packages/contracts/src/orchestrationV2.ts:2193-2444`) are as follows.
- Conversation: `user_message` (attachments, model change mark), `assistant_message` (streaming, phase), `reasoning`
- Plans: `proposed_plan` (markdown), `todo_list` (steps)
- Work: `file_change` (additions/deletions, diffStr), `command_execution` (input, output, exitCode, `outputOmitted`), `file_search`, `web_search`, `dynamic_tool` (MCP and so on)
- Requests: `approval_request` (options), `user_input_request` (questions)
- State and records: `checkpoint` (file summary), `run_interrupt_request/result`, `system_notice`, `error` (retry), `compaction` (token counts before and after), `handoff`, `fork`, `subagent` (prompt, progress, result)

This list can be used almost as is as a draft of the Chat event schema of krill's protocol layer (assumption).

### 3.2 Timeline rendering (`apps/web/src/components/chat/`)
- `deriveMessagesTimelineRows` (`:1945`) in `MessagesTimeline.logic.ts` turns TurnItems into row kinds (`:600-770`). The row kinds are `work`, `work-live`, `working`, `thinking`, `work-toggle`, `turn-fold`, `attempt-fold`, `context-compaction`, `message`, `assistant-meta`, `proposed-plan`, `viewed-images` and `mcp-app`.
- Tool calls are grouped and collapsed into "work groups". While running, a live label and a "Working" timer are shown (`TimelineWorkGroupRows.logic.ts:6`, `liveWorkEntryLabel` `MessagesTimeline.logic.ts:267`). Expanding shows the original command and output (`TimelineWorkEntryRow.logic.ts:14-90`).
- Command output subscribes to a separate stream **only when the row is expanded** (`docs/internals/16_performance-regressions.md:57-61`).
- It uses `LegendList` for virtualization (`MessagesTimeline.tsx:73,1932`), with scroll anchoring, position restore and a minimap (`TimelineMinimap.tsx`, `timelineScrollAnchoring.ts`).
- Long threads are handled with history "gaps". Jumping to an old item records a gap and does not load all the rows between (`16_performance-regressions.md:44-53`).
- Card components: `ProposedPlanCard` (copy, save to workspace), `TimelinePendingApprovalRow`, `ComposerPendingUserInputPanel`, `ChildThreadApprovals`, `ProviderSubagentBar`, `ThreadSubagentsPanel`, `UsageLimitRecoveryBanner`, `ThreadErrorBanner`.
- Markdown: splitting streaming blocks (`markdownStreamBlocks.ts`), Mermaid, KaTeX, tables, file and thread link chips.

### 3.3 Composer
- Live Markdown based on Tiptap (`ComposerPromptEditorTiptap.tsx`, `docs/user/composer.md:10-17`).
- A message has at most 120,000 characters. A paste over 32KiB becomes a text file attachment (`composer.md:7-8`).
- There are at most 100 attachments. Images are 10MiB each, and HEIC is converted to JPEG. They are uploaded to the server machine as soon as they are attached (`composer.md:21-26`).
- Attachments are stored outside the project tree, to prevent bypassing the sandbox (`03_providers.md:73-74`).
- It has slash command, skill and @mention menus (`ComposerCommandMenu.tsx`, `composerSlashCommandSearch.ts`), a prompt stash, queue editing (`Alt+Up`), voice input and usage limits (`ComposerUsageLimits.tsx`).
- Model picker: a sidebar per provider instance (`ModelPickerSidebar.tsx`), reasoning effort (`ComposerModelEffort.tsx`, `EffortGlyph.tsx`), service tier (`TraitsSpeed.tsx`), permission mode (`mod+shift+a`) and sending to several models at once (`useMultipleModelSend.ts`).
- There is an offline queue on mobile. Drafts and attachments are kept locally, and uploads resume when reconnected (`composer.md:54-56`).
- The same components exist on mobile in RN versions (`apps/mobile/src/features/threads/PendingApprovalCard.tsx`, `PendingUserInputCard.tsx`, `ComposerQueuedEdit.tsx` and others).

### 3.4 Terminal (reference for the raw mode)
- The server uses node-pty (`apps/server/package.json:73`) and the web uses `libghostty-vt` WASM (`build:ghostty-wasm` in `apps/web/package.json`). Mobile uses a native ghostty surface (`apps/mobile/src/features/terminal/NativeTerminalSurface.tsx:28,274-306`).
- **Several viewers share one PTY, and the size follows the smallest viewer** (`apps/server/src/terminal/Manager.ts:212-214,2655-2662`). This is similar to krill's settled "shrink to phone size + restore". t3code has no choice between "keep phone size / restore after N minutes", and the size appears to change automatically when a viewer detaches (assumption).
- Scrollback is kept on the server up to 5,000 lines and 8MiB ("Scrollback" in `docs/user/terminal.md`).
- Agent sessions themselves are shown only as Chat, not as terminals. There is no feature to "switch a Chat to a raw terminal". Terminals are separate shells attached to a thread (assumption, from the structure of `ThreadTerminalDrawer.tsx` and `ThreadTerminalRouteScreen.tsx`).

### 3.5 Visual design tokens (briefly)
- Fonts put the system first: `-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI"`, and for mono `ui-monospace, "SF Mono", Menlo, Consolas` (`apps/web/src/index.css:187-191`).
- Light: `--radius: 0.5rem`, background `zinc-25`, foreground `zinc-900`, border `zinc-200`, primary `oklch(0.488 0.217 264)` (blue-violet) (`index.css:1243-1284`).
- Dark: background `#000`, primary `oklch(0.571 0.21 264)`, muted is white at 3% alpha (`index.css:1325-1336`).
- The radius steps are sm −4px, md −2px, lg as the base and xl +4px (`index.css:312-317`), and lint prevents restyling shadcn-type primitives (`docs/internals/10_web-ui.md:5-9`).
- krill's visual design is based on herdr-app, so the t3code tokens are only for reference.

---

## 4. Persistence, remote access, mobile, authentication

### Persistence
- It uses SQLite at `~/.t3/userdata/statev2.sqlite` (`apps/server/src/config.ts:155-157`). The driver appears to be a wrapper around Node's built-in sqlite (`@t3tools/shared/nodeSqliteClient`, `apps/server/src/persistence/Sqlite.ts:10`).
- There are 180 migration files (`persistence/Migrations`).
- Stored events must remain decodable after an upgrade (`01_architecture.md:46-48`).
- The V1 DB is copied and migrated to V2. Checkpoints, tool activity and live sessions are not moved (`docs/user/thread-migration.md:1-10`).
- The client cache differs by platform. RN uses SQLite, and the Nitro trial uses cache files (`apps/mobile-nitro/README.md`).

### Remote access (`docs/user/remote-access.md`)
- The routes are LAN, Tailscale HTTPS, VPN, a public URL, SSH (the desktop downloads the runtime on the remote side and forwards a port) and T3 Connect. With several routes it switches to the fastest automatically (`:39-70`).
- T3 Connect uses a Clerk account and a Cloudflare tunnel (cloudflared). Data goes directly to the tunnel host, not through the relay. The relay only brokers bootstrap credentials (`docs/internals/06_t3-connect.md:3-5,18-21`).
- A free account allows up to 3 hosts (`remote-access.md:35`).
- It measures the uptime of a machine by itself and marks it `alwaysOn`. It does not wait for machines that are often off, such as laptops (`09_connection-runtime.md:59-68`).

### Mobile
- There are store apps for iOS and Android, and the RN version is the official one.
- It has push, Live Activity and home widgets. **Background push needs T3 Connect** and does not arrive with only a direct connection or Tailscale (`docs/user/mobile-notifications.md:5-9`).
- Android stops JS timers in the background. What has to be sent when going to the background is therefore sent immediately in the AppState event (`09_connection-runtime.md:21-23`).
- The layout has 3 width classes: compact (under 600pt), medium and expanded (`docs/internals/11_mobile-layout.md:19-28`).

### Authentication (`docs/internals/04_environment-auth.md`)
- The server issues sessions itself. It uses one-time pairing links and QR codes, and scopes can only be narrowed (`:10-16`).
- DPoP (ES256) binds a token to a client key. WebSocket uses a short-lived ticket issued over HTTP, and long tokens are not put in URLs (`:23-31`).
- A scope is declared and checked for every RPC (`RpcAuthorization.ts`).
- External agents get a separate audience through PKCE OAuth at `/mcp` (`:53-63`, `docs/user/outside-agents.md`).
- Guest share links use HMAC tokens. They are not sessions, so they cannot be used for RPC (`:48-52`).
- A session unused for 30 days has to be paired again (`remote-access.md:42`).

---

## 5. Memory and performance characteristics, license

### Performance principles (worth taking for krill)
- It treats performance as a product feature ("we treat a dropped frame as a bug", `README.md:37`; the performance items in `AGENTS.md`).
- A CI gate enforces the wire budget (`16_performance-regressions.md:30-41`).
  - Raw tool bodies are not put in snapshots (there are `textOmitted`/`outputOmitted` markers, and `getTurnItem` loads them lazily).
  - Cold open and history pages have byte and row limits.
  - The shell (sidebar) syncs incrementally (`:42-64`).
- **Command output deltas do not go through the event store.** This rule came from an experience in which a busy command flooded the event store and stopped every thread (`:57-61`).
- Text deltas are grouped by a coalescer and flushed (`Adapters/ProviderTextDeltaCoalescer.ts:43-133`).
- Server RSS, heap, CPU and wakeups are tracked with soak measurements (`16_performance-regressions.md:66-80`).
- Health checks are only passive. A state probe does not open a session that starts MCP servers or hooks (`03_providers.md:67-69`).

### Memory characteristics (assumption)
- No absolute memory target was found in the repository.
- By structure, the Node server, Electron (Chromium) and RN Hermes are each resident. On top of that, provider CLI processes (Claude CLI, codex app-server) are attached per session.
- By krill's "memory is too heavy" criterion, the choice of runtime is itself an example of what not to do. The policy of unloading idle sessions after 2 minutes and the wire and view budget principles, on the other hand, fit krill well.

### License
- The source is MIT (`LICENSE`, Copyright 2026 T3 Tools Inc.).
- Trademarks (the T3 Code name, logo and icons) are excluded. A fork has to use its own branding ("Trademarks and forks" in `README.md`, `TRADEMARK.md`).
- Porting code or schemas directly requires keeping the MIT notice.

---

## 6. Conclusion: what krill should take, change and avoid

### To take
1. **How agents are driven.**
   - Codex is attached with `codex app-server` JSON-RPC.
   - Claude is attached with the SDK or CLI stream-json (Rust has no official SDK; see the questions below).
   - Others are attached with ACP.

   This is the way to get structured events for the Chat UI without scraping a PTY.
2. **The adapter contract and capability declaration.** Use `startTurn/steerTurn/interruptTurn/respondToRuntimeRequest/rollbackThread/forkThread` and the capabilities struct as a draft for the trait in krill's `ai` layer. The rule of not branching on provider names comes with it.
3. **The TurnItem schema** (`orchestrationV2.ts:2193-2444`) as a draft for the Chat event types in krill's `protocol` layer. One Flutter widget corresponds to one kind of TurnItem.
4. **Honest permissions.** Forbid imitated modes, pass native approval options through as they are, and give every request a way to decline.
5. **Hidden Git ref checkpoints** and the rule "if the conversation cannot be rolled back, refuse before touching files".
6. **Separating the end of a turn from the settling step**, and the rule of settling open items on every way of ending.
7. **Wire and memory principles.**
   - Command output bypasses the event log and is subscribed to only when expanded.
   - Snapshots leave out bodies and load them lazily.
   - The event log keeps only a limited window.
   - Idle sessions are unloaded after 2 minutes.
   - Buffers have limits (such as 5,000 lines and 8MiB of scrollback).
8. **Rules of the client connection runtime.** Have a single party responsible for retries, send a probe first on reconnect, and do not resend mutations automatically. If this logic goes in krill's `client` layer (Rust), desktop and mobile (frb) can share it. It also matches the decision to move krill's mobile logic to Rust (assumption).
9. **Chat UX.** Collapsing work groups, the Queue/Steer toggle, approval and question cards pinned to the composer, plan cards, turn diffs and line review comments as composer chips, pickers for model, reasoning effort and permissions, turning large pastes into attachments, and the mobile offline queue.

### To change before taking
- **Terminal size**: t3code follows the smallest viewer. krill extends this with its settled "keep phone size / restore after N minutes + Restore on the desktop".
- **Switching between Chat and the raw terminal**: t3code does not have this. A structured protocol session cannot be turned into a terminal within the same session. It appears to need `resume` in the CLI with the native session ID, handed to a PTY (assumption).
- **Event sourcing**: the structure command → decision → single transaction → outbox can be implemented small in Rust and SQLite too. It has to start from a minimal model so as not to follow t3code's scale (180 migrations, dozens of services).
- **Authentication**: the pairing QR, scope, DPoP and WS ticket concepts are to be reviewed together with krill's decision on direct connection + E2EE.

### To avoid
- The runtime stack: a Node server, Electron and React Native. Their resident memory does not fit krill's goals.
- The T3 Connect structure that relies on Clerk and a Cloudflare relay. krill has already chosen direct connection, E2EE and its own push gateway.
- Breadth of features: workflows, MCP apps, guest sharing, 1Password, issue trackers, load balancing and so on. They exceed the scope of an MVP for a single user.
- Porting the whole source as is, and using the trademarks.

### Open questions for the user
1. What to use for Claude integration in Rust has to be decided. The official SDKs are only TS/Python. The candidates are (a) driving the `claude` CLI directly with `--output-format stream-json --input-format stream-json`, (b) a small Node helper process (conflicts with the rule against resident processes) and (c) going through an ACP adapter. The user has to decide.
2. How to turn a Chat session into a raw terminal has to be decided. Whether it is a resume of the same native session, a separate PTY session or read-only is not settled.
3. The scope of event sourcing has to be decided: whether to use projections and an outbox like t3code, or start with simple state tables and an append log.
4. Which kinds in the TurnItem schema go into the MVP has to be decided (for example messages, reasoning, commands, file changes, approvals, questions, plans, errors and checkpoints).
5. Whether to make t3code an official reference product of krill has to be decided. If so, the pinned commit (`c567c1a`) has to be recorded, and the 'to take' list in the requirements document and the items that do not fit the memory goal have to be settled together. This decision needs the user's approval.
