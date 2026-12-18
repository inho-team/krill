# orca 아키텍처·기능 분석

기준 커밋: `stablyai/orca@2bff2a6317e7cfbd7edc011fe96d4649975b696e`

이 커밋은 2026-12-18, v1.4.214입니다(`package.json:3`). 아래 경로는 모두 이 커밋 기준 저장소 상대 경로이고, 로컬 클론 위치는 `docs/references/orca`입니다. 일부 항목은 하위 조사 에이전트 3개의 보고에서 가져왔고, 그중 핵심 줄 번호 일부는 원문과 직접 대조했습니다. 추론한 내용은 "(추정)"으로 표시했습니다.

## 5줄 요약

1. orca는 Electron 45 + React 19 + TypeScript 모노레포입니다. 비테스트 TS/TSX가 `src/main`에 약 200만 줄, `src/renderer`에 약 174만 줄입니다(`wc` 측정, 생성 코드 포함 여부는 미확인). 여기에 Rust 헬퍼 2개(PTY 호스트, 파일 감시), Swift·PowerShell·Python computer-use 헬퍼, React Native 모바일 앱, 클라우드 relay·push가 붙습니다.
2. 프로세스는 Electron main, renderer, backend utilityProcess, 앱과 분리돼 계속 사는 Node/Bun 터미널 데몬, Rust `orca-terminal-host`, Rust `orca-sidecar`, 원격용 headless `orcad`로 나뉩니다. 연결은 NDJSON RPC(Unix 소켓·named pipe)와 E2EE WebSocket(폰·원격)입니다.
3. 에이전트 상태는 세 경로로 판정합니다. 에이전트 CLI 설정에 hook을 심어 로컬 HTTP로 받는 것이 1순위이고, OSC 7501과 터미널 제목이 보조입니다. Chat UI는 Claude Agent SDK, `codex app-server`, ACP 위에서 돌고, 터미널과 서로 전환됩니다.
4. 폰이 터미널을 보면 데스크톱 PTY를 폰 크기로 줄이고, 기본값은 "폰 크기 유지 + Restore"입니다. 폰과 데스크톱은 X25519+HKDF E2EE로 LAN 직결과 클라우드 relay를 경쟁시켜 빠른 쪽을 씁니다.
5. 무거움의 근원은 Chromium 다중 프로세스, V8 isolate 여러 개, 브라우저 탭마다 붙는 webview guest입니다. orca도 semi-space 상한, glibc tunable, idle discard, Bun AOT로 메모리를 깎는 데 공을 들이고 있습니다. krill은 기능 모델은 대부분 가져오고 런타임 구조는 버리는 것이 맞다고 봅니다.

---

## 1. 전체 구조

### 언어와 패키지

- **루트(Electron 앱):** `src/main`(main·데몬·orcad 공용 Node 코드), `src/renderer`(React), `src/preload`, `src/shared`, `src/cli`(`orca` CLI, `package.json:7`), `src/packages/process-host`(`pnpm-workspace.yaml:4-9`).
- **`native/`:** Rust `orca-terminal-host`, `orca-sidecar`, C로 쓴 `worktree-cow-clone`, Swift `computer-use-macos`(`native/computer-use-macos/Package.swift:1`), PowerShell `computer-use-windows/runtime.ps1`, Python `computer-use-linux/runtime.py`, Windows 알림·전원 addon 등.
- **`mobile/`:** Expo 58 / React Native 0.88(`mobile/package.json:40,73`). 터미널은 WebView 안의 xterm.js입니다(`mobile/package.json:37,81`).
- **`cloud/`:** 별도 pnpm workspace입니다. relay(director/cell), push 게이트웨이, connector 계약이 있습니다(`cloud/README.md`). Slack·Linear·GitHub 이벤트를 받는 hosted connector 서비스 본체는 저장소 밖에 있습니다.

### 프로세스 모델

| 프로세스 | 역할 | 근거 |
|---|---|---|
| Electron main | 창, IPC, 서비스 조립 | `src/main/index.ts` |
| renderer (+popout/space 창) | React UI, xterm.js, Monaco, 브라우저 `<webview>` | `src/renderer/*.html`, `BrowserPaneOverlayLayer.tsx:32` |
| backend utilityProcess | 런타임 서비스. role별로 V8 semi-space 4MB(usage) 또는 8MB(runtime) | `src/main/backend-desktop/backend-supervisor-child.ts:86-94` |
| 터미널 데몬 | 세션 소유, headless VT, scrollback. `detached: true`로 앱 종료 뒤에도 생존 | `src/main/daemon/launch/daemon-launched-child-spawn.ts:209-214` |
| `orca-terminal-host`(Rust) | OS PTY 핸들만 보유. VT 처리 없음 | `native/orca-terminal-host/README.md:3,40-44` |
| `orca-sidecar`(Rust) | FSEvents·inotify·RDCW 파일 감시, NDJSON stdio | `native/orca-sidecar/README.md:1-20` |
| computer-use sidecar + 플랫폼 헬퍼 | 접근성 트리, 백그라운드 입력 | `src/main/computer/computer-sidecar.ts:8-44` |
| `orcad` | headless 서버(원격·WSL). Bun 또는 Node | `src/main/orcad/main.ts` |
| 선택적 Bun AOT `orca-runtime` | daemon·backend·computer-sidecar 등을 하나의 Bun 바이너리로 실행. 필요할 때 내려받음 | `src/shared/runtime/desktop-bun-aot-runtime.ts:26-29`, `src/main/runtime/bun-aot-runtime-manager.ts` |

참고: Rust PTY 호스트 README는 `portable-pty`를 쓴다고 적었지만(`native/orca-terminal-host/README.md:50`), 실제로는 `libc::openpty`를 직접 부르고 portable-pty의 `pre_exec` 방식을 대체했다고 명시돼 있습니다(`native/orca-terminal-host/src/unix_pty.rs:2,495`, Cargo 의존성은 serde·libc뿐). README가 낡은 것입니다.

### IPC/RPC

- **데몬과 Rust PTY 호스트:** `pty-bridge-v1` 프레임 `[u32 len][u8 kind][payload]`, 상한 16MiB. 0600 Unix 소켓과 peer UID 검증, bearer 토큰을 씁니다(`native/orca-terminal-host/README.md:9-12,48-57`).
- **CLI와 앱:** 인증 토큰은 `<userData>/orca-runtime.json`에서 읽습니다(`src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts:42-45`). 토큰은 `randomBytes(24)`로 만듭니다(`src/main/runtime/rpc/server/runtime-rpc-state.ts:87`). 요청은 NDJSON `{id, authToken, method, params}`이고 상한은 1MiB입니다(`src/cli/runtime/connection/transport.ts:242-257`). RPC 메서드 그룹 디렉터리가 191개 항목입니다(`src/main/runtime/rpc/methods`).
- **모바일·원격:** WebSocket에 E2EE 핸드셰이크를 얹습니다(2.14절과 원격 서버 모델 참고).

### 영속화

- 프로필 상태는 SQLite에 도메인별 문서로 저장하고, 예전 JSON에서 가져오는 경로와 손상 시 격리(quarantine) 경로가 있습니다(`src/main/persistence/profile-state/profile-state-sqlite-authority.ts:1-30`).
- orchestration 데이터는 `node:sqlite`의 `orchestration.db`에 둡니다. 스키마는 대략 v58까지 마이그레이션돼 있습니다(`src/main/runtime/orchestration/db/orchestration-db-file.ts:4-6`).
- 사용량 캐시는 JSON 파일을 gzip으로 저장합니다(`src/main/claude-usage/store.ts:86`).

### 원격 서버 모델

- 원격 호스트에서 orcad가 PTY와 에이전트를 전부 돌리고, 데스크톱은 `remote:<handle>@@<env>` ID로 화면만 미러링합니다(`src/shared/remote-runtime/remote-runtime-pty-id.ts:2-3`).
- 설치는 SSH로 번들과 Node(또는 Bun) 런타임을 올립니다. fence·journal·rollback이 붙어 있습니다(`src/main/managed-server/install/orcad-remote-deploy.ts:1`).
- 실행은 `nohup`/`setsid`로 `127.0.0.1`에 bind합니다(`src/main/managed-server/install/orcad-remote-launch.ts:85-155`, `src/main/managed-server/lifecycle/orcad-managed-runtime-context.ts:35`).
- 데스크톱은 SSH 로컬 포워딩으로 붙습니다. sshd가 포워딩을 거부하면 `/dev/tcp` stdio 브리지로 대체합니다(`src/main/managed-server/lifecycle/orcad-managed-tunnel-transport.ts:1`, `src/main/managed-server/lifecycle/orcad-stdio-bridge-script.ts:25,104`).
- 원격 쪽 WebSocket JSON RPC도 폰과 같은 paired E2EE 핸드셰이크를 씁니다(`src/shared/remote-runtime/remote-runtime-client-handshake.ts`). orcad의 pairing offer는 loopback `ws:`/`wss:`만 받고 `127.0.0.1:<localForwardPort>`로 다시 씁니다(`src/main/managed-server/lifecycle/orcad-tunneled-pairing.ts:9-35`).

---

## 2. 기능별 분석

### 2.1 에이전트 세션

- **두 화면:** 실행은 `'chat' | 'terminal'` 중 하나입니다(`src/shared/agent-launch/contracts/agent-launch-surface.ts:2`).
- **Terminal:** 에이전트별 CLI 설정표에 따라 PTY에서 실행합니다. Claude는 `detectCmd: 'claude'`, 프롬프트는 `--` 뒤 인자, trust preflight가 있습니다(`src/shared/agent-launch/catalog/tui-agent-config.ts:17-34`).
- **Chat(structured)의 백엔드:**
  - Claude는 `@anthropic-ai/claude-agent-sdk`의 `query()`를 쓰고, orca가 직접 `spawnClaudeCodeProcess`와 `canUseTool`을 넘깁니다(`src/main/claude/claude-stream-json-connection.ts:101-131`). 번들 CLI(약 95MB/플랫폼)는 빼고 사용자의 `claude`를 씁니다(`pnpm-workspace.yaml` 주석, `ignoredOptionalDependencies`).
  - Codex는 `codex app-server`를 서버 풀로 돌립니다(`src/main/codex/structured/launch/codex-structured-launch-resolution.ts:273`).
  - 그 밖은 ACP 에이전트입니다(`src/main/acp/launch/acp-launch-registry.ts:57`).
  - 지원하지 않는 에이전트는 터미널로 대체됩니다(`src/main/agent-launch/agent-launch-support-place.ts:21-30`).
- **상태 판정:** 상태는 `working/blocked/waiting/done` 네 가지입니다(`src/shared/agent-status/contracts/agent-status-types.ts:32`).
  1. **Hook:** Claude 계열 설정에 UserPromptSubmit·Stop·PreToolUse·PermissionRequest 등을 심습니다(`src/main/claude/hooks/claude-managed-hook-events.ts:20-58`). 스크립트는 PTY env의 `ORCA_AGENT_HOOK_PORT/_TOKEN`으로 로컬 HTTP 서버에 POST합니다(`src/main/agent-hooks/server/server-runtime-env.ts:13-28`).
  2. **OSC 7501 "Program Status Protocol":** hook이 꺼졌거나 새 SSH 호스트일 때 빈틈을 메웁니다(`src/shared/program-status/osc-scanner.ts`).
  3. **터미널 제목 glyph:** 최후 수단입니다(`src/main/runtime/terminal/output/terminal-title-observation.ts:60`).
  - hook을 OSC로 대체할 수 없는 이유는 OSC에 프롬프트, 도구 입력, 세션 id가 없기 때문입니다.
- **대화 기록(transcript):** Claude는 `<claudeConfigDir>/projects` JSONL, Codex는 `sessions`를 tail합니다. WSL·SSH·zstd 압축 파일도 처리합니다(`src/main/native-chat/session-file-resolver.ts:40-47`, `src/main/native-chat/transcript-watch.ts:1-25`).
- **화면 전환:** 탭마다 `viewMode: 'terminal'|'chat'`을 둡니다(`src/shared/workspace-layout/workspace-layout-command-types.ts:45`). TUI로 돌던 대화를 structured 세션으로 넘겨받는 경로도 있습니다(`src/main/native-chat/conversation-adoption/structured-agent-session-history-adoption.ts:1`).

### 2.2 터미널

- **renderer:** xterm.js 6.1 beta에 webgl(지연 로드), fit, image, ligatures, search, serialize, unicode11 addon을 씁니다(`package.json:304-313`). 상당수에 패치를 덧댔습니다(`pnpm-workspace.yaml` `patchedDependencies`).
- **scrollback:** 기본 5,000행, 범위 1k~50k(`src/shared/terminal/replay/terminal-scrollback-policy.ts:1-3`). 스냅샷 상한은 5MB, 데몬 history는 log 5MB와 checkpoint 200MB입니다(`src/main/daemon/history/storage/terminal-history-file-limits.ts:1-5`).
- **재접속:** 데몬이 `@xterm/headless`와 serialize로 스냅샷을 만들고(`src/main/daemon/emulation/headless-emulator-snapshot.ts`), cold restore는 64KB 단위로 나눠 재생합니다(`src/main/daemon/history/restoration/cold-restore-replay-writer.ts:3-6`).
- **live handover:** 데몬을 업그레이드할 때 Rust 호스트가 출력을 버퍼링하고(PTY당 최대 4MiB), 새 데몬이 `claimController`로 넘겨받습니다(`native/orca-terminal-host/README.md:12`, `src/main/daemon/launch/daemon-live-handover.ts`). 소켓 경로 소유권 규칙은 `src/main/daemon/AGENTS.md`에 정리돼 있습니다. "판단 불가를 죽음으로 보지 말 것", "link → rename, unlink 금지", "sweeper 금지"가 핵심입니다.
- **Rust 호스트의 경계:** PTY 하나당 16MiB 쓰기 큐와 전용 writer 스레드가 있고, XOFF나 SIGSTOP에도 멈추지 않습니다. 마지막 PTY가 끝나고 15초 뒤 스스로 종료합니다(`native/orca-terminal-host/README.md:12-21`). 이 경계가 깨지지 않도록 CI가 금지 토큰과 `alacritty_terminal` 의존을 검사합니다(`native/orca-terminal-host/README.md:44`).

### 2.3 워크트리

- **생성:** `git worktree add --no-track -b`를 실행합니다(`src/main/git/worktrees/creation/worktree-add.ts:73-100`). APFS `clonefile`이나 Linux `FICLONE`으로 CoW 템플릿을 쓰는 빠른 경로가 있습니다(`native/worktree-cow-clone/main.c:1-20,765`).
- **이름:** 바다생물 이름을 무작위로 붙입니다. 지운 이름은 다시 쓰지 않습니다. 같은 cwd를 쓰면 이전 에이전트 기록이 노출되기 때문입니다(`src/shared/worktree/naming/worktree-name-suggestion.ts:30-40`).
- **삭제:** 같은 볼륨의 이름으로 바꾼 뒤 백그라운드에서 지웁니다(`src/main/workspaces/removal/worktree-trash.ts:1`).
- **`orca.yaml`:** `setup/initialize/refresh/archive` hook, `defaultTabs`, `secrets`, 공유 디렉터리를 둡니다(`src/shared/workspace-setup/orca-yaml-hook-types.ts:15-43`).
- **폴더 workspace:** git이 아닌 폴더도 workspace로 씁니다(`src/shared/folder-workspaces/folder-workspace-types.ts:18-35`).

### 2.4 git

- **git 명령:** 라이브러리 없이 git CLI를 실행합니다. status는 `--porcelain=v2`(`src/main/git/source-control/status/status-porcelain-stream.ts:17`), 파일 내용은 `git cat-file --batch` 풀로 읽습니다(`src/main/git/source-control/diffs/git-cat-file-batch-pool.ts`).
- **호스팅 서비스:** GitHub는 `gh pr create`(`src/main/github/client/create/create-github-pull-request.ts:93-110`), GitLab은 `glab`을 씁니다. Bitbucket, Gitea, Azure DevOps 폴더도 있습니다.
- **PR CI 감시:** `PRWatchService`(`src/main/github/pr-watch/pr-watch-service.ts:2-4`).
- **화면:** diff는 Monaco DiffEditor(`src/renderer/src/components/editor/diff/monaco-view/DiffViewer.tsx:6`)입니다. git status는 renderer가 polling합니다(`src/renderer/src/components/right-sidebar/source-control/sync/useGitStatusPolling.ts`).

### 2.5 browser

- **페이지 호스팅:** Electron `<webview>`를 worktree 단위로 띄웁니다. reparent하면 guest가 파괴되기 때문에 탭 이동은 CSS로만 처리합니다(`src/renderer/src/components/browser-pane/assemble-chrome/BrowserPaneOverlayLayer.tsx:32,69`). headless orcad에서는 숨긴 `BrowserWindow`를 씁니다(`src/main/browser/backends/offscreen-browser-backend.ts:34`).
- **프로필:** 프로필별 partition입니다(`src/shared/browser/profiles/browser-profile-scope.ts:36-37`). Chrome·Edge 쿠키를 키체인으로 복호화해 가져옵니다(`src/main/browser/cookies/sources/browser-cookie-source-profiles.ts:57-72`).
- **확장과 비밀번호:** 확장 로드(`src/main/browser/extensions/profile-sessions/browser-extension-session-load.ts:64`), OS 비밀 저장소로 암호화한 비밀번호 vault(`src/main/browser-passwords/browser-password-vault-file.ts:56-102`).
- **메모리:** 메모리 압박이 심하면 10분 이상 숨겨진 페이지를 하나씩 해제합니다(`src/main/browser/guest-lifecycle/browser-page-urgent-discard.ts:4-6`). Memory Saver 설정도 있습니다.

### 2.6 browser use

- **흐름:** CLI `browser.*` RPC → 앱 → npm `agent-browser` 0.45.0 바이너리를 `execFile`로 실행합니다(`package.json:314`, `src/main/browser/agent-browser/helper-process/agent-browser-bridge-raw-process.ts:26-37`).
- **CDP:** remote debugging 포트를 열지 않습니다. guest마다 `webContents.debugger` 위에 토큰 붙은 loopback `CdpWsProxy`를 세우고 `--cdp`로 넘깁니다(`src/main/browser/cdp/transport/cdp-ws-proxy.ts:1-30`, `src/main/browser/agent-browser/protocol/agent-browser-passthrough-arguments.ts:62`).
- **보호 장치:** storage-wipe 차단, 포커스 탈취 방지, 접근성 snapshot의 비밀번호 마스킹(`src/main/browser/cdp/snapshots/password-ax-mask.ts`).
- Playwright는 E2E 테스트에만 씁니다(추정).

### 2.7 computer use

- **흐름:** CLI → `computer.*` RPC. `desktop-control` 권한이 필요합니다(`src/main/runtime/rpc/methods/computer/computer.ts:43-48`). 그다음 sidecar → 플랫폼 헬퍼로 갑니다.
- **macOS(Swift `Orca Computer Use.app`):**
  - AX API로 트리와 동작을 다룹니다(`native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift:374,1395`).
  - 캡처는 ScreenCaptureKit, 실패하면 `CGWindowListCreateImage`(`native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift:3938-3964`).
  - `CGEvent.postToPid`와 비공개 SkyLight 프레임워크로 포커스를 뺏지 않고 입력합니다(`native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/BackgroundInputTransport.swift:97-113`).
  - snapshot 캐시는 32개, 2분 상한입니다(`native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/ComputerSnapshotCachePolicy.swift:4-5`).
- **Windows:** UIAutomation PowerShell 3,083줄(`native/computer-use-windows/runtime.ps1`). **Linux:** AT-SPI Python(`native/computer-use-linux/runtime.py:28-46`).

### 2.8 bot

- **정의:** bot은 이름 붙은 에이전트 persona입니다. `~/.orca/bots` 폴더 workspace를 집으로 삼고, Slack·Linear·GitHub·Discord·Telegram·Lark 연결을 가집니다(`src/shared/bots/bot-record-schemas.ts:153-215`). 원격 지원은 v1에서 local-only입니다(`src/shared/bots/bot-record-schemas.ts:157-158`).
- **메시지 수신 경로:**
  - Telegram: 로컬 long polling(`src/main/telegram/telegram-poller.ts:170`).
  - iMessage: `chat.db`를 읽고 `osascript`로 보냅니다(`src/main/imessage/messages-sender.ts:56`).
  - Lark: WebSocket(`src/main/lark/lark-ws-client.ts`).
  - Slack·Discord·Linear·GitHub: orca가 운영하는 클라우드 connector를 held poll로 받습니다(`src/main/connector-cloud/connector-poll-client.ts:1`).
- **에이전트 구동:** 모두 `ExternalConversationSeam` → `sendAgentTurn`으로 모여, structured 세션이나 터미널 프롬프트에 전달됩니다(`src/main/runtime/orchestration/turn-delivery/send-agent-turn.ts:1,115`).

### 2.9 orchestration

- **저장소:** `orchestration.db`(node:sqlite). 페이지 캐시 32MiB를 두고 60초 유휴 후 줄입니다(`src/main/runtime/orchestration/db/orchestration-db.ts:46,123`).
- **테이블:** `tasks`(deps JSON, 상태 6종), `dispatch_contexts`(heartbeat, 회로 차단기), `decision_gates`, `messages`(worker_done, escalation, question 등)(`create-graph-tables-sql.ts:152-252`, `create-core-tables-sql.ts:23-53`, 두 파일 모두 `src/main/runtime/orchestration/db/` 아래(추정: 하위 폴더 정확한 위치는 미확인)).
- **DAG:** 의존 task가 모두 completed일 때만 `ready`가 됩니다(`src/main/runtime/orchestration/db/tasks/task-store.ts:58-72`).
- **coordinator tick:** 읽지 않은 메일 처리 → gate → `maxConcurrent`까지 dispatch → 수렴 확인(`src/main/runtime/orchestration/coordinator/coordinator.ts:164-240`).
- **`worker_done`:** 정확한 Dispatch를 지정하고 `--outcome`을 줘야 하며, 해당 pane에서 보낸 것만 받습니다(`src/cli/specs/orchestration-send-spec.ts:25-31`).

### 2.10 cli

- **진입점:** `src/cli/index.ts:10-31` → `COMMAND_SPECS`(`src/cli/cli-main.ts:13,25`).
- **연결:** 소켓 `o-<pid>-<suffix>.sock` 또는 `\\.\pipe\orca-…`(`src/main/runtime/rpc/server/runtime-rpc-socket-metadata.ts:69-75`). 신뢰하지 않는 디렉터리는 거부합니다(`src/cli/runtime/connection/transport.ts:62`). 런타임이 재시작되면 기다리고, 런타임 ID를 고정합니다(`src/cli/runtime/connection/local-runtime-send.ts:41-70`).
- **원격:** `ORCA_PAIRING_CODE`가 있으면 WebSocket으로 붙습니다(`src/cli/runtime/client.ts:70-79`).
- **명령 그룹:** browser, computer, worktree, terminal, orchestration, automations, serve/pair, emulator, Jira, Linear, Slack 등(`src/cli/specs/`).

### 2.11 agent usage

- **토큰·비용:** 로컬 파일을 스캔합니다. Claude JSONL(`src/main/claude-usage/transcript-file-discovery.ts:7-8`), Codex rollout(`src/main/codex-usage/codex-session-file-discovery.ts:72-73`), OpenCode SQLite(`src/main/opencode-usage/opencode-database-discovery.ts:94`)를 byte-offset checkpoint로 이어 읽고, worker thread에서 돌립니다(`src/main/usage/source-input/jsonl/jsonl-file-checkpoint.ts:10-20`).
- **한도(rate limit):** provider API를 호출합니다. Claude는 키체인 OAuth로 `api.anthropic.com/api/oauth/usage`(`src/main/rate-limits/providers/claude/claude-oauth-usage-request.ts:24`), Codex는 `chatgpt.com/backend-api/wham/usage` 또는 `app-server`의 `account/rateLimits/read`(`codex-rate-limit-probe.ts:264`, `src/main/rate-limits/providers/` 아래)를 씁니다. 공식 문서화된 API인지는 확인하지 못했습니다(추정: 비공개 엔드포인트).

### 2.12 cli update

- **앱 자체:** `electron-updater` + GitHub releases(`src/main/updater/releases/updater-release-feed-fetch.ts:7`).
- **`orca` 명령 설치:** `/usr/local/bin`이나 `~/.local/bin`에 symlink, Windows는 사용자 PATH 레지스트리입니다(`src/main/cli/installation/cli-install-location.ts:91-95`, `src/main/cli/command-paths/windows-user-path-registry.ts`).
- **에이전트 CLI:** 에이전트별 정의가 있습니다(`claude update`, `codex update`, `opencode upgrade`)(`src/main/agent-cli-update/agent-cli-update-agents.ts:123-175`). 최신 버전은 npm·Homebrew·ACP registry에서 확인하고(`src/main/agent-cli-update/agent-cli-latest-release.ts:52,109-120`), npm age gate가 있습니다. 시작 15초 뒤 첫 확인, 이후 매시간 실행하되 에이전트가 일하는 중이면 건너뜁니다. 동의가 필요합니다(`src/main/agent-cli-update/agent-cli-schedule.ts:52,73`).
- **관리 사본:** 사용자 설치가 없을 때만 orca가 관리하는 사본을 씁니다(`src/main/managed-agent-cli/managed-agent-cli-registry.ts:1`).

### 2.13 caffeinate

- **모드:** `on/off/auto`(`src/shared/app-lifecycle/computer-awake-mode.ts:1`). auto는 running 상태 에이전트가 하나라도 있으면 잠자기를 막습니다(`src/main/power/agent-awake-service.ts:262`). 상태는 hook에서 오고, 2시간 지나면 stale로 봅니다(`src/main/power/agent-awake-status-lease.ts:3,5`).
- **플랫폼별 수단:**
  - 공통: `powerSaveBlocker`(`src/main/power/electron-awake-blocker.ts:1,17`).
  - macOS: `/usr/bin/caffeinate -i -s [-d] -w <pid>`(`src/main/power/macos-system-sleep-assertion.ts:79-81`).
  - Windows: Windows 11에서 powerSaveBlocker가 시스템 요청이 아니라서 `PowerSetRequest` addon을 따로 씁니다(`native/windows-power/src/addon.cc:18-21`).
  - Linux: `systemd-inhibit`(`src/main/power/linux-lid-sleep-assertion.ts:96-104`).

### 2.14 모바일과 폰 크기 터미널

- **pairing:** QR은 `orca://pair?code=<base64url JSON>`이고, endpoint, deviceToken, 고정한 Curve25519 host key, scope, 선택적 relay 블록을 담습니다(`src/shared/remote-runtime/pairing/pairing.ts:27-39`). invite는 최대 10분입니다(`mobile-relay-pairing-offer.ts:11-17`).
- **LAN과 relay 경쟁:** 직결과 relay 후보가 동시에 probe하고 먼저 성공한 쪽을 씁니다. 동시면 직결이 이깁니다(`mobile/src/pairing/pairing-candidate-race.ts:42-100`). 이후 경로 전환에는 hysteresis를 둡니다(`mobile/src/transport/connection/mobile-endpoint-hysteresis.ts:1-17`). 데스크톱 기본 포트는 6768입니다(`src/main/runtime/rpc/server/runtime-rpc-pairing-types.ts:24`).
- **E2EE:** X25519 공유 비밀 → HKDF-SHA256으로 방향별 키 2개와 세션 id를 만듭니다(`src/shared/remote-runtime/e2ee/paired-e2ee-v2-key-schedule.ts:9-29`). host key 불일치와 v1 downgrade를 거부합니다(`src/shared/remote-runtime/e2ee/paired-e2ee-client-handshake.ts:28-41`).
- **resize 동작:** `auto` 모드에서 폰이 구독하면 데스크톱 기준 크기를 저장하고 `{kind:'phone', cols, rows}`로 resize합니다(`src/main/runtime/terminal/layout/mobile-terminal-subscribe-internal.ts:43-123`). 폰이 여러 대면 마지막에 조작한 쪽 크기를 따릅니다(`src/main/runtime/terminal/layout/mobile-terminal-unsubscribe.ts:18-50`).
- **폰이 떠날 때:** 250ms 유예 뒤, auto-restore가 null(기본값 "폰 크기 유지")이면 Restore를 누를 때까지 유지합니다(`src/main/runtime/terminal/layout/mobile-terminal-unsubscribe.ts:99-102`). 값이 있으면 타이머로 복원하며 범위는 5초~1시간입니다(`src/main/runtime/terminal/layout/terminal-desktop-reclaim.ts:4-6`). UI 선택지는 유지/1/5/30분입니다(`src/renderer/src/components/settings/mobile/mobile-auto-restore-options.ts:3-35`).
- **데스크톱 오버레이:** "Restore", "Restore all", 폰이 조작 중일 때 "Take back"(`src/renderer/src/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx:24,96-145`).
- **폰 UI:** 터미널은 WebView 안의 xterm.js입니다(`mobile/src/terminal/webview/TerminalWebView.tsx:9,37`). 네이티브 Chat UI가 있습니다(`mobile/src/session/native-chat/MobileNativeChatView.tsx`).

### 2.15 알림

- **출처:** `agent-task-complete`, `terminal-bell`(`src/shared/notifications/notification-settings-types.ts:65`).
- **데스크톱 처리:** tray 표시 → 폰 fan-out → 포커스 중이면 억제 → 연속 알림 cooldown(`src/main/notifications/notification-delivery-service.ts:134-262`).
- **폰 push:** 호스트가 X25519 challenge로 게이트웨이에 인증합니다(`push-host-proof.ts:1-15`, `src/main/runtime/push/` 아래(추정)). `full/redacted/disabled` 모드가 있습니다(`src/main/runtime/push/mobile-push-delivery-policy.ts:7-40`).
- **macOS 권한 확인:** 알림 권한 상태를 읽는 Swift 헬퍼가 따로 있습니다(`native/notification-status-macos/main.swift:1-20`).

---

## 3. 메모리·성능 특성

### 무거운 이유

- **Chromium 다중 프로세스:** main, GPU, renderer(창마다), utility, 그리고 브라우저 탭마다 webview guest renderer가 생깁니다. 앱 스스로 main/renderer/other와 데몬을 따로 집계합니다(`src/main/memory/app-memory-buckets.ts:22-50`).
- **V8 isolate가 여러 개:** main, backend utility, usage utility, 데몬, worker thread가 각각 V8을 띄웁니다.
  - "V8 기본 CodeRange가 worker당 약 600MB 주소 공간을 쓴다" → 64MB로 제한(`src/main/worker-threads/worker-thread-spawn.ts:10-12`).
  - worker 측정치는 100MB 미만(`src/main/worker-threads/worker-thread-spawn.ts:20`).
- **런타임 오버헤드 실측치(코드 주석):**
  - semi-space를 절반으로 줄여 idle RSS 약 30MB 절감(`src/main/managed-server/install/orcad-remote-launch.ts:81`).
  - glibc arena에 갇힌 약 70MB를 mmap 임계값으로 회수: orcad 232→192MB, 데몬 79→71MB(idle, WSL)(`src/main/memory/host-malloc-tunables.ts:1-5`).
  - Node 브리지 약 50MB 대 bash `/dev/tcp` 약 5MB(`src/main/managed-server/lifecycle/orcad-stdio-bridge-script.ts:89`).
  - Zod만 로드해도 약 12MB RSS(`src/shared/ai-vault/search/ai-vault-search-request-parse.ts:185`).
  - idle writer 스레드 하나에 약 13~15MB(`src/main/orcad/profile-state/orcad-profile-state-startup.ts:13`).
- **코드량:** 비테스트 TS가 약 400만 줄입니다(`src/main`+`src/renderer`+`src/shared`, 앞의 측정). eager boot graph를 줄이는 ratchet 스크립트만 수십 개입니다(`package.json` `check:*-ratchet`). 시작 비용과 상주 힙을 키우는 구조입니다(추정).

### 완화 장치

- Bun AOT 단일 런타임(`src/shared/runtime/desktop-bun-aot-runtime.ts:26-29`).
- PTY와 파일 감시는 Rust로 분리.
- 브라우저 idle·urgent discard, SQLite 캐시 유휴 축소.
- 앱 내 메모리 진단: `src/main/memory/*`, hang watchdog(`src/main/hang-watchdog/`).

### krill에 주는 시사점

orca의 idle 비용은 Electron 기본값 수백 MB에 데몬 70~80MB, orcad 약 190MB가 더해지는 수준입니다(추정). krill이 Rust 단일 데몬과 네이티브 GUI로 가면 이 차이가 가장 큰 이점입니다(추정).

---

## 4. 라이선스

- **저장소:** MIT, "Copyright (c) 2026 Lovecast Inc."(`LICENSE:1-3`). `cloud/`도 루트 MIT를 따릅니다(`cloud/README.md`).
- **주요 의존성:** `node_modules`가 없어 직접 확인하지 못했고, 일반 지식에 기댄 항목입니다(추정).
  - Electron, xterm.js, node-pty, Monaco, TipTap, ssh2, React, zustand: MIT.
  - tweetnacl: Unlicense.
  - `agent-browser`: Apache-2.0.
  - `@anthropic-ai/claude-agent-sdk`: Anthropic 상용 약관("SEE LICENSE IN README"). 재배포·임베드 조건을 확인해야 합니다.
- **Rust 헬퍼:** serde, libc, notify, inotify, regex 모두 MIT/Apache 계열입니다(`native/orca-terminal-host/Cargo.toml`, `native/orca-sidecar/Cargo.toml`).
- **주의:** macOS computer-use가 비공개 SkyLight 프레임워크를 씁니다(`native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/BackgroundInputTransport.swift`). 라이선스 문제는 아니지만 배포·호환성 위험입니다.

---

## 5. 결론: krill에 대한 제안

### 그대로 가져올 것(설계 개념)

1. **PTY 호스트를 얇게 분리하는 경계:** "PTY 핸들, 프로세스, 쓰기 큐만 담당하고 VT 처리와 도메인 개념은 없음", 데몬 업그레이드 때 핸들을 넘기는 handover, 유휴 자기 종료. krill 데몬 안의 모듈로 두든 별도 바이너리로 두든 이 계약은 유효합니다(`native/orca-terminal-host/README.md:40-44`).
2. **소켓 endpoint 소유권 규칙:** `src/main/daemon/AGENTS.md`. 예전 세대 데몬을 정리하는 krill 원칙과 직결되고, sweeper 금지와 "판단 불가 ≠ 죽음"은 그대로 쓸 만합니다.
3. **에이전트 상태 3단계:** hook → OSC 7501 → 제목. 이유도 같이 가져올 가치가 있습니다(hook만 프롬프트와 세션 id를 줌).
4. **폰 크기 resize 정책:** 기준 크기 저장, 마지막 조작자 우선, 기본 유지와 Restore, 5초~1시간 타이머, resize echo 무시. krill의 확정 결정과 사실상 같습니다.
5. **LAN과 relay를 경쟁시키는 연결과 hysteresis**, X25519+HKDF로 방향별 키를 나누는 E2EE, host key 고정(pinning) QR.
6. **caffeinate:** `auto` = 실행 중 에이전트 수 > 0. 플랫폼별 수단(Windows는 `PowerSetRequest`).
7. **orchestration 스키마:** tasks/dispatch/gates/messages, `worker_done` 송신자 검증, 회로 차단기. SQLite 하나로 충분합니다.
8. **git·gh CLI 실행 방식**, CoW worktree 복제, 지운 이름 재사용 금지.

### krill에 맞게 바꿀 것

- **headless VT:** `@xterm/headless` 대신 Rust VT(예: alacritty_terminal이나 vte) 하나로 데몬 스냅샷과 클라이언트 렌더를 함께 처리합니다(추정: 메모리상 유리).
- **Chat UI 백엔드:** Claude Agent SDK는 Node 전용이라, Rust에서는 `claude -p --output-format stream-json`(추정)·`codex app-server`·ACP 같은 프로세스 프로토콜로 직접 붙는 편이 낫습니다. transcript tail 방식은 유지합니다.
- **사용량:** JSONL 오프셋 checkpoint는 유지합니다. 비공개 rate-limit API 호출은 선택 기능으로 둡니다.
- **browser use:** agent-browser와 Electron webview CDP proxy에 묶인 구조는 그대로 옮길 수 없습니다. 브라우저를 필요할 때 띄우는 외부 Chromium + CDP 방식으로 바꿔야 합니다(추정).

### 피할 것

- **Electron과 탭마다 webview:** 메모리의 주범입니다. 브라우저를 상주 기능에서 빼고 필요할 때 띄워야 합니다.
- **V8 런타임 여러 개, Bun과 Node 이중 런타임, 약 400만 줄 규모, 수십 개 ratchet으로 회귀를 막는 구조.**
- **orca 운영 클라우드에 의존하는 connector(Slack·Linear·GitHub)와 relay director/cell 인프라:** 개인 1인용에는 과합니다.
- **비공개 OS API(SkyLight):** 깨질 위험을 감수할지 정해야 합니다.

### 사용자에게 물을 것

1. 브라우저 기능 범위: 내장 브라우저 창이 필요한지, 에이전트 browser use(헤드리스, 필요할 때 실행)만으로 충분한지.
2. Chat UI 백엔드: Claude Agent SDK(Node 필요) 대신 CLI stream-json·ACP로 갈지. SDK 라이선스도 확인이 필요합니다.
3. 폰 연결: orca처럼 relay를 직접 운영할지(사용자 서버가 relay를 겸할 수 있음, `src/main/orcad/orcad-relay.ts:3-9` 참고), LAN·Tailscale 직결만 할지. push 게이트웨이(APNs 키 보관)를 어디에 둘지.
4. bot 채널: 로컬 polling이 되는 Telegram·iMessage만 할지, Slack 등 클라우드 connector가 필요한 채널까지 할지.
5. computer use: macOS 백그라운드 입력에 비공개 API를 쓸지. Windows·Linux 헬퍼 언어를 Rust로 통일할지.
6. 에이전트 rate-limit 조회에 비공개 provider API를 쓸지(약관 위험).
7. 터미널 scrollback·history 상한: orca는 기본 5,000행, history checkpoint 200MB입니다. krill의 메모리 목표값과 함께 정해야 합니다.
