# t3code 분석

기준 커밋: `pingdotgg/t3code@c567c1a07ceb251df0e25771e37c368a9544e69a`

기준 커밋은 `pingdotgg/t3code@c567c1a07ceb251df0e25771e37c368a9544e69a`(2026-12-18)입니다. 경로는 t3code 저장소 루트 기준이며 `~/orca/projects/melody/docs/references/t3code/` 아래에 있습니다.

## 5줄 요약

1. t3code는 서버 하나에 웹·데스크톱(Electron)·모바일(React Native) 클라이언트가 붙는 구조입니다. "코딩 에이전트 제어판"을 표방하고 MIT 라이선스이며, 서버는 Node/TypeScript(Effect)로 짰습니다. krill의 "상시 데몬 + 데스크톱 + 모바일 Chat UI"와 제품 형태가 거의 같습니다.
2. 에이전트는 PTY 화면을 긁지 않고 구조화된 프로토콜로 구동합니다. Codex는 `codex app-server`와 JSON-RPC(stdio)로, Claude는 `@anthropic-ai/claude-agent-sdk`의 `query()`로, 나머지는 ACP(JSON-RPC)로 붙습니다. 이렇게 받은 이벤트를 공통 `TurnItem` 스키마로 정규화합니다.
3. 오케스트레이션은 이벤트 소싱입니다. 명령 → 이벤트 결정(I/O 없음) → SQLite 한 트랜잭션에 이벤트·프로젝션·outbox를 커밋 → 워커가 부수 효과를 실행하는 순서입니다. 체크포인트는 숨은 Git ref(`refs/t3/checkpoints/...`)로 저장합니다.
4. Chat UI가 krill 모바일 Chat UI의 가장 직접적인 참고가 됩니다. 메시지와 "작업(work) 그룹" 접기, 승인 카드, 계획 카드, 턴 단위 diff, 큐/스티어 컴포저, 모델·권한 피커, 가상 리스트가 들어 있습니다.
5. 버릴 것도 분명합니다. 런타임(Node + Electron + RN)이 무겁고 코드도 비테스트 TS만 약 62만 줄로 거대합니다. krill은 프로토콜·스키마·UX와 와이어 예산 원칙을 가져오고, 구현과 스택, 클라우드 릴레이(Clerk·Cloudflare)는 따르지 않는 편이 맞습니다.

---

## 1. 정체, 기술 스택, 프로세스 모델, 전송

### 정체
- "The open-source control plane for coding agents"(`README.md:9`)입니다. 지원 에이전트는 Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx와 임의의 ACP 에이전트입니다(`README.md:27`).
- 토큰을 되팔지 않고 사용자가 이미 로그인한 CLI 구독을 그대로 씁니다(`README.md:31`).
- `AGENTS.md:3`은 이렇게 요약합니다. "A Node WebSocket server wraps provider CLIs and agents ... and serves web, desktop, and mobile clients."

### 스택과 패키지
- 모노레포입니다(pnpm 12, Node 26.14.0, `package.json:76-79`). 서버 엔진 요구 사항은 `^22.16 || ^23.11 || >=24.10`입니다(`apps/server/package.json:114-115`).
- `apps/server`: WebSocket 서버, 이벤트 소싱 오케스트레이션, 프로바이더, 체크포인트를 맡습니다. 비테스트 `.ts`가 약 40.6만 줄입니다(측정값).
- `apps/web`: React + Vite + Tailwind입니다. 주요 의존성은 TanStack Router, Tiptap(컴포저), `@legendapp/list`(가상 리스트), `@pierre/diffs`, katex, mermaid, pdfjs입니다(`apps/web/package.json` dependencies).
- `apps/desktop`: Electron 44.12.2(`apps/desktop/package.json:26`)입니다.
- `apps/mobile`: React Native 0.88.1과 Expo(`apps/mobile/package.json:128`, `expo-sqlite`)입니다. `apps/mobile-nitro`는 Margelo Nitro UI로 옮겨 보는 시험판이고 RN이 들어가지 않습니다(`apps/mobile-nitro/README.md:1-7`).
- `packages/contracts`: Effect Schema로 정의한 와이어 계약입니다. `Rpc.make(` 호출이 281개입니다(`packages/contracts/src/rpc.ts`, grep 집계).
- `packages/client-runtime`: 웹·데스크톱·모바일이 같이 쓰는 연결·도메인 상태입니다.
- `packages/provider-*`, `packages/effect-codex-app-server`, `packages/effect-acp`: 프로바이더 어댑터와 프로토콜 클라이언트입니다.
- `native/`: Rust `resource-monitor`(sysinfo, `native/resource-monitor/Cargo.toml`)와 `libghostty-vt`(터미널) 등이 있습니다.
- `infra/relay`: Cloudflare Workers 기반 T3 Connect 릴레이입니다.
- 비테스트 `.ts/.tsx` 전체는 약 62.5만 줄입니다(`git ls-files` 기준 측정).

### 프로세스 모델
- **서버(environment)**: 워크스페이스를 가진 기계에서 실행이 일어납니다. 클라이언트는 인증된 RPC로 제어만 하고, 자기 파일시스템이나 자격 증명을 대신 쓰지 않습니다(`docs/internals/01_architecture.md:3-6`).
- 서버 소유: 프로바이더 프로세스, 터미널, Git, 체크포인트, 영속 상태(`01_architecture.md:10-11`).
- **CLI(`t3`)**: `t3 serve`/`t3 up`(백그라운드 서비스), `t3 pair`, `t3 service install`, `t3 update`(`docs/user/background-service.md:9-18`).
- **데스크톱**: Electron이 서버를 **자식 프로세스로 spawn**합니다(`apps/desktop/src/backend/DesktopBackendManager.ts:477,535`). 렌더러도 같은 RPC 경계를 따릅니다(`01_architecture.md:5-6`). 크래시 위험이 있는 네이티브 기능은 별도 자식 프로세스에 둡니다(`01_architecture.md:68-72`).
- **웹**: 서버가 직접 호스팅하는 경우와 공개 `app.t3.codes` 두 가지입니다(`AGENTS.md:27`).
- **모바일**: 아무 서버에나 붙는 원격 클라이언트입니다(`AGENTS.md:31`).

### 전송과 프로토콜
- WebSocket 위에 Effect RPC를 올리고 직렬화는 JSON입니다(`packages/client-runtime/src/rpc/session.ts:629` `RpcSerialization.layerJson`). 스트림 청크에는 ack 윈도로 흐름 제어를 겁니다(`session.ts:600-620`).
- 소켓은 업그레이드 시점에 인증합니다. 이후에도 RPC마다 스코프를 검사합니다(`docs/internals/04_environment-auth.md:28-31`).
- 재시도를 맡는 주체는 클라이언트 supervisor 하나뿐입니다. 지터 섞인 지수 백오프를 쓰고, 재연결 시 mutation을 자동 재전송하지 않습니다(`docs/internals/09_connection-runtime.md:9-12,78-79`).
- 모바일 백그라운드 복귀나 데스크톱 슬립 해제 때는 소켓을 무조건 새로 열지 않습니다. 먼저 probe를 보내고, 실패할 때만 교체합니다(`09_connection-runtime.md:13-20`).

---

## 2. 에이전트 통합 심층

### 2.1 화면 긁기가 아니라 구조화 프로토콜

| 프로바이더 | 방식 | 근거 |
| --- | --- | --- |
| Codex | `codex app-server` 자식 프로세스와 stdio JSON-RPC. 스키마는 생성 코드(`_generated/meta.gen.ts`) | `apps/server/src/provider/codexLaunchArgs.ts:27`, `packages/effect-codex-app-server/src/client.ts:305-321` |
| Claude | Claude Agent SDK `query()`. SDK가 `claude` CLI를 spawn(`pathToClaudeCodeExecutable`) | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts:80-94,1332-1352` |
| 그 외 | ACP(Agent Client Protocol) JSON-RPC. 비1st-party 에이전트는 스펙을 엄격히 준수하고 벤더별 분기를 금지 | `docs/internals/03_providers.md:14-21`, `packages/effect-acp/` |

Codex app-server가 노출하는 메서드도 확인했습니다(`packages/effect-codex-app-server/src/_generated/meta.gen.ts:5-207`).
- 스레드: `thread/start|resume|fork|revert|compact/start|read`
- 턴: `turn/start|steer|interrupt`
- 서버→클라이언트 승인 요청: `item/commandExecution/requestApproval`, `item/fileChange/requestApproval`, `item/tool/requestUserInput`
- 스트림: `item/agentMessage/delta`, `item/commandExecution/outputDelta`, `item/fileChange/patchUpdated`, `turn/diff/updated`, `item/reasoning/*`

krill은 Codex와 Claude를 같은 방식으로 붙이면 됩니다. 원시 터미널 모드와 Chat 모드는 서로 다른 프로세스 모델이 됩니다(추정).

### 2.2 어댑터 계약 (`packages/provider-core/src/server/ProviderAdapter.ts`)
- `ProviderAdapter`는 `getCapabilities`, `planSelectionTransition`, `openSession`을 제공합니다(`:1066-1118`).
- 세션 런타임(`ProviderAdapterSessionRuntime`, `:857-1064`)이 제공하는 것:
  - 스레드·턴: `ensureThread`, `resumeThread`, `startTurn`, `steerTurn`, `interruptTurn`, `respondToRuntimeRequest`, `readThreadSnapshot`, `rollbackThread`, `forkThread`
  - 선택적: `compactThread`, `prepareCompaction`, `applyModelSelection`, `stopSubagent`, `unloadThread`, `mcpApps`, `mcpSignIn`
  - 세션 수명: `canResumeAfterRestart`, `idleTimeoutMs`
- 어댑터가 내는 이벤트 유니온은 `ProviderAdapterEvent`(`:136-307`)입니다.
  - 일반 갱신: `provider_session.updated`, `provider_turn.updated`, `message.updated`, `turn_item.updated`, `subagent.updated`, `steer.updated`(pending/completed/cancelled), `runtime_request.updated`, `plan.updated`
  - 비영속 신호: `command_output.delta`, `prompt_suggestion.updated`
  - 종료: `turn.terminal`(completed/interrupted/cancelled/failed와 `threadDisposition: reusable|broken`, rate limit·재시도 정보 포함)
- 능력 선언은 `OrchestrationV2ProviderCapabilities`(`packages/contracts/src/orchestrationV2.ts:489-505`)입니다. 항목은 sessions, threads, turns, streaming, tools, approvals, planning, subagents, context, checkpointing입니다.
  - 규칙 1: 오케스트레이션과 클라이언트는 **프로바이더 이름이 아니라 능력**을 봅니다(`03_providers.md:3-5`).
  - 규칙 2: 지원하지 않는 기능은 끄고 깔끔하게 퇴화시킵니다(`03_providers.md:44-46`).

### 2.3 세션·스레드·턴 모델 (`docs/internals/00_glossary.md:8-42`)
- **Thread**: 영속 대화입니다. 프로바이더 프로세스가 죽어도 남습니다.
- **Turn/Run**: 사용자→에이전트 한 사이클입니다.
- **Session**: 스레드에 붙은 프로바이더 런타임입니다. 멈췄다가 재개할 수 있습니다.
- **Provider instance**: 같은 드라이버라도 계정마다 따로 둡니다. 세션 상태와 자격 증명은 인스턴스 단위로 격리하고, 인스턴스가 설정하지 않은 주변 자격 증명은 제거합니다(`03_providers.md:11-13`).
- 유휴 세션 정리 기본값(`apps/server/src/orchestration-v2/ProviderSessionManager.ts:100-103`):
  - 재개 가능한 세션은 2분 뒤 종료합니다.
  - 재개 불가능한 세션은 30분까지 둡니다.
  - "유휴 핀"은 최대 4시간입니다.

  필요할 때 띄우고 유휴 시 끄는 방식이라 krill의 메모리 기조와 맞습니다.

### 2.4 이벤트 소싱 오케스트레이션 (`01_architecture.md:30-48`)
- 처리 흐름:
  1. `Orchestrator`가 명령을 직렬화하고, I/O 없이 이벤트를 결정합니다.
  2. `EventSink`가 이벤트, 프로젝션, command receipt(멱등성), outbox effect를 한 DB 트랜잭션에 커밋합니다.
  3. `EffectWorker`가 커밋 뒤에 부수 효과를 실행하고, 결과를 다시 명령으로 넣습니다.
- 명령 ack는 "의도가 커밋됐다"는 뜻일 뿐, 작업이 끝났다는 뜻이 아닙니다(`:40-41`).
- 워커 레인은 종류별로 나눠서, 멈춘 프로바이더 호출이 Stop을 막지 못하게 합니다(`:43-44`).
- 이벤트 로그는 제한된 replay 윈도만 남깁니다. 따라서 로그만으로 프로젝션을 처음부터 재구성할 수 없습니다(`:46-48`).

### 2.5 승인과 권한
- 모드는 Supervised, Auto-accept edits, Auto, Full access 네 가지입니다(`docs/user/permission-modes.md:7-12`).
- **승인을 자동 응답해서 모드를 흉내 내지 않습니다.** 프로바이더가 네이티브로 강제하는 모드만 노출하고, 나머지는 Supervised로 내립니다(`03_providers.md:47-50`).
- 네이티브 승인 옵션 ID는 그대로 통과시키고, 모든 요청은 거절할 수 있어야 합니다(`03_providers.md:49-50`).
- UI 기본 옵션은 Cancel, Decline, Always allow this session, Approve입니다(`apps/web/src/components/chat/ComposerPendingApprovalActions.tsx:32-45`).
- 서브에이전트의 승인 요청은 부모 대화에 이름과 함께 표시됩니다(`permission-modes.md:14`).
- Claude는 승인 대기 중에 사용자가 답장을 치면, 그 내용을 피드백으로 달아 거절합니다(`permission-modes.md:35`).
- Claude 어댑터는 모든 모드에서 `canUseTool`을 설치합니다. AskUserQuestion과 ask 규칙 때문입니다(`ClaudeAdapter.ts:1606-1607`).

### 2.6 diff와 체크포인트
- 체크포인트는 숨은 Git ref입니다. 사용자 브랜치에 커밋을 남기지 않습니다(`01_architecture.md:61`). ref 형식은 `refs/t3/checkpoints/<base64url(threadId)>/turn/<n>`입니다(`apps/server/src/checkpointing/CheckpointStore.test.ts:24`).
- 턴 종료와 체크포인트·diff 정리는 별개의 마일스톤입니다(`01_architecture.md:52-59`).
  - 턴이 끝나면 run은 `completed`가 됩니다.
  - 체크포인트는 그 뒤 outbox로 캡처합니다.
  - 캡처가 커밋되기 전까지는 steer, 큐, 롤백이 뒤에 줄을 섭니다.
- 되돌리기는 대화와 파일을 함께 맞춰야 합니다. 프로바이더가 대화를 롤백할 수 없으면 **파일을 건드리기 전에 거절**합니다(`01_architecture.md:62-63`, `03_providers.md:62-63`).
- Diff 패널의 소스는 Turn changes, Uncommitted, 브랜치 전체, 최근 커밋 100개입니다. diff에서 줄을 선택해 리뷰 코멘트를 달면 컴포저 칩으로 들어갑니다(`docs/user/diffs.md:7-27`).

### 2.7 중단, 스티어, 큐
- Codex는 `turn/interrupt`와 `turn/steer`를 씁니다(`CodexAdapter.ts:8061,10071`).
- Claude는 SDK의 `queryRuntime.interrupt()`(`ClaudeAdapter.ts:2321`)를 쓰고, 스티어는 `SDKUserMessage`를 입력 스트림에 넣는 방식입니다(`ClaudeAdapter.ts:16509-16600`).
- Claude는 슬래시 명령을 별도 턴으로 처리합니다(`:16595-16599`).
- 조기 Stop 함정이 있습니다. 프로바이더가 프롬프트를 등록하기 전에 취소하면 세션이 고립될 수 있어서, turn-started 신호를 받은 뒤에만 취소합니다(`03_providers.md:104-105`).
- 응답이 없는 중단에는 `run_interrupt_request.unresponsiveAt` 뒤에 "Force stop"을 제공합니다(`orchestrationV2.ts:2326-2332`).
- 컴포저의 기본 후속 동작은 Queue(서버 보관) 또는 Steer 중에서 고릅니다. `Cmd+Enter`는 반대 동작입니다(`docs/user/composer.md:38-52`).
- 모든 종료 경로(완료, Stop, 오류, 프로세스 종료)에서 열린 도구 호출, 서브에이전트, 대기 요청을 정리해야 합니다(`03_providers.md:110-111`).

### 2.8 재개와 다중 프로바이더
- Claude는 `resume` + `resumeSessionAt`(메시지 uuid)으로 재개합니다(`ClaudeAdapter.ts:1334-1335,1788-1812`). Codex는 `thread/resume`입니다.
- 서버가 재시작돼 끊긴 run을 이어 가는 장치도 있습니다(`RestartContinuation.ts`, `resumeThread.restartContinuationRunId` `ProviderAdapter.ts:913-914`).
- 스레드 도중에 모델·프로바이더를 바꿀 수 있습니다. 이때 "portable handoff"로 예산 안에서 대화 기록을 골라 넘깁니다. 원 요청, 최근 턴, 명령 결과를 우선하고, 추론과 첨부는 빼며, 생략한 부분은 도구로 다시 읽을 수 있게 참조를 남깁니다(`docs/user/portable-handoffs.md:1-12`).
- `handoff` TurnItem의 전략 값은 다섯 가지입니다(`orchestrationV2.ts:2359-2377`).
- 사용량 한도 오류는 `usage_limit`으로 분류하고 리셋 시각을 기록합니다(`03_providers.md:112-113`). 자동 재개 워커도 있습니다(`UsageLimitRecoveryWorker.ts`).

---

## 3. Chat UI (krill 모바일 Chat UI 참고)

### 3.1 TurnItem: 화면에 그리는 단위
`OrchestrationV2TurnItem`(`packages/contracts/src/orchestrationV2.ts:2193-2444`)의 타입은 다음과 같습니다.
- 대화: `user_message`(첨부, 모델 전환 표시), `assistant_message`(streaming, phase), `reasoning`
- 계획: `proposed_plan`(markdown), `todo_list`(steps)
- 작업: `file_change`(additions/deletions, diffStr), `command_execution`(input, output, exitCode, `outputOmitted`), `file_search`, `web_search`, `dynamic_tool`(MCP 등)
- 요청: `approval_request`(options), `user_input_request`(질문)
- 상태·기록: `checkpoint`(파일 요약), `run_interrupt_request/result`, `system_notice`, `error`(retry), `compaction`(전후 토큰 수), `handoff`, `fork`, `subagent`(prompt, progress, result)

이 목록은 krill protocol 계층의 Chat 이벤트 스키마 초안으로 거의 그대로 쓸 수 있습니다(추정).

### 3.2 타임라인 렌더링 (`apps/web/src/components/chat/`)
- `MessagesTimeline.logic.ts`의 `deriveMessagesTimelineRows`(`:1945`)가 TurnItem을 행 종류로 바꿉니다(`:600-770`). 행 종류는 `work`, `work-live`, `working`, `thinking`, `work-toggle`, `turn-fold`, `attempt-fold`, `context-compaction`, `message`, `assistant-meta`, `proposed-plan`, `viewed-images`, `mcp-app`입니다.
- 도구 호출은 "작업 그룹"으로 묶어 접습니다. 진행 중에는 라이브 라벨과 "Working" 타이머를 보여 줍니다(`TimelineWorkGroupRows.logic.ts:6`, `liveWorkEntryLabel` `MessagesTimeline.logic.ts:267`). 펼치면 명령 원문과 출력이 나옵니다(`TimelineWorkEntryRow.logic.ts:14-90`).
- 명령 출력은 **행을 펼쳤을 때만** 별도 스트림을 구독합니다(`docs/internals/16_performance-regressions.md:57-61`).
- 가상화에는 `LegendList`를 쓰고(`MessagesTimeline.tsx:73,1932`), 스크롤 앵커링, 위치 복원, 미니맵을 붙였습니다(`TimelineMinimap.tsx`, `timelineScrollAnchoring.ts`).
- 긴 스레드는 히스토리 "gap"으로 처리합니다. 오래된 항목으로 점프하면 사이 행을 다 불러오지 않고 gap으로 기록합니다(`16_performance-regressions.md:44-53`).
- 카드 컴포넌트: `ProposedPlanCard`(복사, 워크스페이스에 저장), `TimelinePendingApprovalRow`, `ComposerPendingUserInputPanel`, `ChildThreadApprovals`, `ProviderSubagentBar`, `ThreadSubagentsPanel`, `UsageLimitRecoveryBanner`, `ThreadErrorBanner`.
- 마크다운: 스트리밍 블록 분할(`markdownStreamBlocks.ts`), Mermaid, KaTeX, 표, 파일·스레드 링크 칩.

### 3.3 컴포저
- Tiptap 기반 라이브 마크다운입니다(`ComposerPromptEditorTiptap.tsx`, `docs/user/composer.md:10-17`).
- 메시지는 최대 12만 자입니다. 32KiB 넘는 붙여넣기는 텍스트 파일 첨부로 바뀝니다(`composer.md:7-8`).
- 첨부는 최대 100개입니다. 이미지는 10MiB씩이며 HEIC를 JPEG로 바꿉니다. 첨부하는 즉시 서버 기계로 업로드합니다(`composer.md:21-26`).
- 첨부는 프로젝트 트리 밖에 저장합니다. 샌드박스 우회를 막기 위해서입니다(`03_providers.md:73-74`).
- 슬래시 명령·스킬·@멘션 메뉴(`ComposerCommandMenu.tsx`, `composerSlashCommandSearch.ts`), 프롬프트 stash, 큐 편집(`Alt+Up`), 음성 입력, 사용량 한도 표시(`ComposerUsageLimits.tsx`)가 있습니다.
- 모델 피커: 프로바이더 인스턴스별 사이드바(`ModelPickerSidebar.tsx`), 추론 강도(`ComposerModelEffort.tsx`, `EffortGlyph.tsx`), 서비스 티어(`TraitsSpeed.tsx`), 권한 모드(`mod+shift+a`), 여러 모델에 동시 전송(`useMultipleModelSend.ts`).
- 모바일 오프라인 큐가 있습니다. 초안·첨부를 로컬에 두고, 다시 연결되면 업로드를 재개합니다(`composer.md:54-56`).
- 모바일에도 같은 구성 요소가 RN 버전으로 있습니다(`apps/mobile/src/features/threads/PendingApprovalCard.tsx`, `PendingUserInputCard.tsx`, `ComposerQueuedEdit.tsx` 등).

### 3.4 터미널 (원시 모드 참고)
- 서버는 node-pty를 쓰고(`apps/server/package.json:73`), 웹은 `libghostty-vt` WASM을 씁니다(`apps/web/package.json` `build:ghostty-wasm`). 모바일은 네이티브 ghostty 서피스입니다(`apps/mobile/src/features/terminal/NativeTerminalSurface.tsx:28,274-306`).
- **여러 뷰어가 PTY 하나를 공유하고, 크기는 가장 작은 뷰어에 맞춥니다**(`apps/server/src/terminal/Manager.ts:212-214,2655-2662`). krill이 확정한 "폰 크기로 줄이기 + 복원" 방식과 비슷합니다. 다만 t3code에는 "폰 크기 유지 / N분 뒤 복원" 선택이 없고, 뷰어가 떨어지면 크기가 자동으로 바뀌는 것으로 보입니다(추정).
- 스크롤백은 서버에 5,000줄, 8MiB까지 보관합니다(`docs/user/terminal.md` "Scrollback").
- 에이전트 세션 자체는 터미널이 아니라 Chat으로만 보여 줍니다. "Chat을 원시 터미널로 전환"하는 기능은 없습니다. 터미널은 스레드에 딸린 별도 셸입니다(추정, `ThreadTerminalDrawer.tsx`, `ThreadTerminalRouteScreen.tsx` 구조 기준).

### 3.5 시각 디자인 토큰 (간단히)
- 글꼴은 시스템 우선입니다. `-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI"`, 모노는 `ui-monospace, "SF Mono", Menlo, Consolas`(`apps/web/src/index.css:187-191`).
- 라이트: `--radius: 0.5rem`, 배경 `zinc-25`, 전경 `zinc-900`, border `zinc-200`, primary `oklch(0.488 0.217 264)`(파랑-보라)(`index.css:1243-1284`).
- 다크: 배경 `#000`, primary `oklch(0.571 0.21 264)`, muted는 흰색 3% 알파(`index.css:1325-1336`).
- radius 단계는 sm −4px, md −2px, lg 기준, xl +4px(`index.css:312-317`)이고, shadcn 계열 프리미티브를 restyle하지 못하게 lint로 막습니다(`docs/internals/10_web-ui.md:5-9`).
- krill 시각 디자인의 기준은 herdr-app이므로 t3code 토큰은 참고만 하면 됩니다.

---

## 4. 영속성, 원격 접속, 모바일, 인증

### 영속성
- SQLite `~/.t3/userdata/statev2.sqlite`(`apps/server/src/config.ts:155-157`)를 씁니다. 드라이버는 Node 내장 sqlite 래퍼로 보입니다(`@t3tools/shared/nodeSqliteClient`, `apps/server/src/persistence/Sqlite.ts:10`).
- 마이그레이션 파일은 180개입니다(`persistence/Migrations`).
- 보관된 이벤트는 업그레이드 뒤에도 디코딩할 수 있어야 합니다(`01_architecture.md:46-48`).
- V1 DB는 V2로 복사해 마이그레이션합니다. 이때 체크포인트, 도구 활동, 라이브 세션은 옮기지 않습니다(`docs/user/thread-migration.md:1-10`).
- 클라이언트 캐시는 플랫폼마다 다릅니다. RN은 SQLite, Nitro 시험판은 캐시 파일입니다(`apps/mobile-nitro/README.md`).

### 원격 접속 (`docs/user/remote-access.md`)
- 경로는 LAN, Tailscale HTTPS, VPN, 공개 URL, SSH(데스크톱이 원격에 런타임을 내려받아 포트 포워딩), T3 Connect입니다. 경로가 여럿이면 가장 빠른 쪽으로 자동 전환합니다(`:39-70`).
- T3 Connect는 Clerk 계정과 Cloudflare 터널(cloudflared)을 씁니다. 데이터는 릴레이를 거치지 않고 터널 호스트로 직접 갑니다. 릴레이는 부트스트랩 자격 증명만 중개합니다(`docs/internals/06_t3-connect.md:3-5,18-21`).
- 무료 계정은 호스트 3대까지입니다(`remote-access.md:35`).
- 기계 가동률을 스스로 측정해 `alwaysOn`을 표시합니다. 노트북처럼 자주 꺼지는 기계는 기다리지 않습니다(`09_connection-runtime.md:59-68`).

### 모바일
- iOS·Android 스토어 앱이 있고 RN 버전이 정식입니다.
- 푸시, Live Activity, 홈 위젯이 있습니다. 단 **백그라운드 푸시는 T3 Connect가 필요**하고, 직결이나 Tailscale만으로는 오지 않습니다(`docs/user/mobile-notifications.md:5-9`).
- Android는 백그라운드에서 JS 타이머를 멈춥니다. 그래서 백그라운드로 갈 때 보내야 하는 것은 AppState 이벤트에서 즉시 보냅니다(`09_connection-runtime.md:21-23`).
- 레이아웃은 compact(600pt 미만), medium, expanded 3단 폭 클래스입니다(`docs/internals/11_mobile-layout.md:19-28`).

### 인증 (`docs/internals/04_environment-auth.md`)
- 서버가 세션을 직접 발급합니다. 1회용 페어링 링크·QR을 쓰고 스코프는 좁히기만 가능합니다(`:10-16`).
- DPoP(ES256)로 토큰을 클라이언트 키에 묶습니다. WebSocket에는 HTTP로 발급한 단기 티켓을 쓰고, 긴 토큰을 URL에 넣지 않습니다(`:23-31`).
- RPC마다 스코프를 선언하고 검사합니다(`RpcAuthorization.ts`).
- 외부 에이전트는 `/mcp`에서 PKCE OAuth로 별도 audience를 받습니다(`:53-63`, `docs/user/outside-agents.md`).
- 게스트 공유 링크는 HMAC 토큰으로 처리합니다. 세션이 아니라서 RPC로는 접근할 수 없습니다(`:48-52`).
- 30일 동안 쓰지 않은 세션은 다시 페어링해야 합니다(`remote-access.md:42`).

---

## 5. 메모리·성능 특성과 라이선스

### 성능 원칙 (krill이 가져갈 만한 것)
- 성능을 제품 기능으로 다룹니다("we treat a dropped frame as a bug", `README.md:37`; `AGENTS.md` 성능 항목).
- 와이어 예산을 CI 게이트로 막습니다(`16_performance-regressions.md:30-41`).
  - 스냅샷에 원시 도구 본문을 넣지 않습니다(`textOmitted`/`outputOmitted` 마커를 두고 `getTurnItem`으로 지연 로드).
  - 콜드 오픈과 히스토리 페이지는 바이트·행 상한을 둡니다.
  - 셸(사이드바) 동기화는 증분으로 합니다(`:42-64`).
- **명령 출력 델타는 이벤트 저장소를 거치지 않습니다.** 바쁜 명령이 이벤트 저장소를 넘치게 해 모든 스레드를 멈추게 한 경험에서 나온 규칙입니다(`:57-61`).
- 텍스트 델타는 coalescer로 묶어 flush합니다(`Adapters/ProviderTextDeltaCoalescer.ts:43-133`).
- 서버 RSS, 힙, CPU, 깨어남 횟수를 soak 측정으로 추적합니다(`16_performance-regressions.md:66-80`).
- 헬스 체크는 수동적으로만 합니다. 상태 probe가 MCP 서버나 훅을 띄우는 세션을 열지 않습니다(`03_providers.md:67-69`).

### 메모리 특성 (추정)
- 저장소 안에서 메모리 절대값 목표는 찾지 못했습니다.
- 구조상 Node 서버, Electron(Chromium), RN Hermes가 각각 상주합니다. 여기에 프로바이더 CLI 프로세스(Claude CLI, codex app-server)가 세션마다 붙습니다.
- 그래서 krill의 "메모리가 무거움" 기준으로는 런타임 선택 자체가 반면교사입니다. 유휴 세션을 2분 뒤 내리는 정책과 와이어·뷰 예산 원칙은 반대로 krill과 잘 맞습니다.

### 라이선스
- 소스는 MIT(`LICENSE`, Copyright 2026 T3 Tools Inc.)입니다.
- 상표(T3 Code 이름, 로고, 아이콘)는 제외입니다. 포크하면 자체 브랜딩을 써야 합니다(`README.md` "Trademarks and forks", `TRADEMARK.md`).
- 코드나 스키마를 직접 옮기면 MIT 고지를 유지해야 합니다.

---

## 6. 결론: krill이 가져올 것, 고칠 것, 피할 것

### 가져올 것
1. **에이전트 구동 방식.**
   - Codex는 `codex app-server` JSON-RPC로 붙입니다.
   - Claude는 SDK 또는 CLI stream-json으로 붙입니다(Rust에는 공식 SDK가 없으니 아래 질문 참고).
   - 그 외는 ACP로 붙입니다.

   PTY 긁기 없이 Chat UI용 구조화 이벤트를 얻는 길입니다.
2. **어댑터 계약과 능력 선언.** `startTurn/steerTurn/interruptTurn/respondToRuntimeRequest/rollbackThread/forkThread`와 capabilities 구조체를 krill `ai` 계층의 trait 초안으로 씁니다. 프로바이더 이름으로 분기하지 않는 규칙도 함께 가져옵니다.
3. **TurnItem 스키마**(`orchestrationV2.ts:2193-2444`)를 krill `protocol` 계층의 Chat 이벤트 타입 초안으로 씁니다. Flutter 위젯 하나가 TurnItem 한 종류에 대응하도록 맞춥니다.
4. **정직한 권한.** 흉내 낸 모드를 금지하고, 네이티브 승인 옵션을 그대로 통과시키며, 모든 요청에 거절 경로를 둡니다.
5. **숨은 Git ref 체크포인트**와 "대화를 롤백할 수 없으면 파일을 건드리기 전에 거절하는" 규칙.
6. **턴 종료와 정리 단계 분리**, 그리고 모든 종료 경로에서 열린 항목을 정리하는 규칙.
7. **와이어·메모리 원칙.**
   - 명령 출력은 이벤트 로그를 우회하고, 펼쳤을 때만 구독합니다.
   - 스냅샷은 본문을 빼고 지연 로드합니다.
   - 이벤트 로그는 제한된 윈도만 보관합니다.
   - 유휴 세션은 2분 뒤 내립니다.
   - 버퍼에 상한을 둡니다(스크롤백 5,000줄·8MiB 같은 예).
8. **클라이언트 연결 런타임 규칙.** 재시도 주체를 하나로 두고, 재연결 시 probe를 먼저 보내며, mutation은 자동으로 재전송하지 않습니다. 이 로직은 krill `client` 계층(Rust)에 두면 데스크톱과 모바일(frb)이 공유할 수 있습니다. 메모리 "krill 모바일 로직 Rust 이전" 결정과도 맞습니다(추정).
9. **Chat UX.** 작업 그룹 접기, Queue/Steer 토글, 승인·질문 카드를 컴포저에 고정, 계획 카드, 턴 diff와 줄 단위 리뷰 코멘트를 컴포저 칩으로, 모델·추론 강도·권한 피커, 큰 붙여넣기를 첨부로 전환, 모바일 오프라인 큐.

### 바꿔서 가져올 것
- **터미널 크기**: t3code는 가장 작은 뷰어에 맞춥니다. krill은 이미 정한 "폰 크기 유지 / N분 뒤 복원 + 데스크톱 Restore" 방식으로 확장합니다.
- **Chat과 원시 터미널 전환**: t3code에는 없는 기능입니다. 구조화 프로토콜 세션을 터미널로 바꾸는 일은 같은 세션 안에서 될 수 없습니다. 네이티브 세션 ID로 CLI를 `resume`해서 PTY로 넘기는 방식이 필요해 보입니다(추정).
- **이벤트 소싱**: 명령 → 결정 → 단일 트랜잭션 → outbox 구조는 Rust와 SQLite로도 작게 구현할 수 있습니다. 다만 t3code 규모(마이그레이션 180개, 서비스 수십 개)를 따라가지 않도록 최소 모델로 시작해야 합니다.
- **인증**: 페어링 QR, 스코프, DPoP, WS 티켓 개념은 krill의 직결 + E2EE 결정과 함께 검토합니다.

### 피할 것
- 런타임 스택: Node 서버, Electron, React Native. 상주 메모리가 krill 목표와 맞지 않습니다.
- Clerk와 Cloudflare 릴레이에 기대는 T3 Connect 구조. krill은 직결, E2EE, 자체 푸시 게이트웨이로 이미 정했습니다.
- 기능 폭: workflows, MCP apps, 게스트 공유, 1Password, 이슈 트래커, 로드 밸런싱 등. 1인 사용자 MVP 범위를 넘습니다.
- 소스 전체를 그대로 옮기는 것과 상표 사용.

### 사용자에게 물을 열린 질문
1. Claude 연동을 Rust에서 무엇으로 할지 정해야 합니다. 공식 SDK는 TS/Python뿐입니다. 후보는 (a) `claude` CLI의 `--output-format stream-json --input-format stream-json` 직접 구동, (b) 작은 Node 보조 프로세스(상주 금지 규칙과 충돌), (c) ACP 어댑터 경유입니다. 사용자 결정이 필요합니다.
2. Chat 세션을 원시 터미널로 바꾸는 방식을 정해야 합니다. 같은 네이티브 세션 resume, 별도 PTY 세션, 읽기 전용 중 무엇으로 할지 정하지 않았습니다.
3. 이벤트 소싱 범위를 정해야 합니다. t3code처럼 프로젝션과 outbox를 쓸지, 단순 상태 테이블과 append 로그로 시작할지입니다.
4. TurnItem 스키마 가운데 MVP에 넣을 종류를 정해야 합니다(예: 메시지, 추론, 명령, 파일 변경, 승인, 질문, 계획, 오류, 체크포인트).
5. t3code를 krill의 정식 참고 제품으로 둘지 정해야 합니다. 정식으로 두면 고정 커밋(`c567c1a`)을 기록하고, 요구사항 문서의 '가져올 것' 목록과 메모리 목표에 맞지 않는 항목을 함께 정리해야 합니다. 이 결정은 사용자 승인이 필요합니다.
