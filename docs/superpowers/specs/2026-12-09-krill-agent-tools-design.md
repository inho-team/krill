# krill 에이전트 도구 — cli·orchestration·browser use·computer use 설계

- 날짜: 2026-12-09
- 상태: 사용자 결정 반영(2026-12-09). 구현 진행 지시를 받음
- 범위: orca 기능 10개 중 cli, orchestration, browser use, computer use. macOS 먼저
- 선행 문서: [1단계 설계](2026-12-08-krill-phase1-design.md), [02-orca](../../analysis/02-orca.md)의 해당 기능 절, [03-requirements](../../analysis/03-requirements.md)
- 근거: orca 고정 커밋 `4eaacae04356849f4e104fa013bbd31551631ed6`. 아래 링크 접두사 `O/`는 `https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/`이다.

## 의도와 이유

1단계로 "터미널을 살려 두고 에이전트 상태를 아는 데몬"이 생겼다. 이번 단계는 에이전트가 그 데몬을 CLI로 불러 일을 나누고(orchestration), 웹 페이지를 다루고(browser use), 데스크톱 앱을 다루게(computer use) 한다. 세 기능 모두 "에이전트 셸 → `krill` CLI → 데몬 RPC" 구조라 CLI 기반을 먼저 넓힌다.

메모리 원칙은 그대로다. 상주 루프를 만들지 않고, Chrome·`agent-browser`·computer use helper는 요청 때 띄워 유휴 시 끈다. 쓰지 않으면 데몬 외 프로세스는 0개다.

## 사용자가 정한 것 (2026-12-09)

| 항목 | 결정 |
| --- | --- |
| 범위 | 네 기능을 함께 진행한다. 03의 MVP 우선순위 초안(computer use "나중")을 이 결정으로 대체한다 |
| CLI 이름 | orca식 그룹(`krill terminal read`, `krill worktree create`, `krill orchestration check`). 기존 `ls`·`send` 등은 별칭으로 남긴다. `orca` 별칭은 만들지 않는다 |
| 깨우기 | orca 방식. Claude·Codex는 Working 중에도 pointer를 넣고, Blocked·최근 사람 입력·모르는 프로그램이면 보류한다 |
| 저장소 | SQLite(`rusqlite` bundled) |
| browser use | 터미널마다 별도 `agent-browser` 세션과 Chrome. headless 기본, 10분 유휴 종료. `agent-browser`는 PATH 설치를 요구한다 |
| computer use | orca Swift helper를 포크한다. SkyLight 비공개 API를 유지한다 |
| 서명 | 자체 서명 인증서 `krill-dev`(1단계 설치 문서와 같은 신원) |
| worktree | `~/krill/worktrees/<repo>/<name>`, 브랜치 이름 = `<name>`(접두사 없음), base는 `origin/<기본 브랜치>`(없으면 로컬 기본 브랜치), setup은 저장소의 `krill.toml`, 새 worktree에 Claude·Codex trust를 미리 쓴다 |
| Windows | macOS 먼저. Windows는 빌드·CI만 유지하고 computer use는 `unsupported` 오류를 낸다 |

### 구현 중 추가 결정 (2026-12-09)

스모크에서 드러난 문제를 보고 사용자가 정했다.

| 항목 | 결정 |
| --- | --- |
| 에이전트 권한 인자 | `<KRILL_HOME>/config.toml`의 `[agents.<이름>] args`. 파일이 없으면 orca와 같이 Claude `--dangerously-skip-permissions`, Codex `--dangerously-bypass-approvals-and-sandbox`. 실행마다 `--agent-arg`·`--no-agent-args`로 바꾼다 |
| 화면 읽기 | `terminal read`를 호출할 때만 보관된 꼬리를 VT 해석기(`vt100`)로 재생한다. 해석 상태를 상주시키지 않는다. 아래 비목표의 "화면 읽기" 항목을 이 방식으로 대체한다 |
| 폴더 trust | worktree가 아닌 폴더에서 띄울 때도 그 폴더(정규화 경로)의 Claude·Codex trust를 미리 쓴다 |
| Codex 훅 신뢰 | krill이 넣는 훅을 krill 전용 Codex 설정에 신뢰 상태로 미리 쓴다(사용자 결정이 아니라 동작에 필요한 수정) |
| 서명 | 자체 서명 `krill-dev`를 폐기한다. Developer ID는 추후에 받고, 그때까지 `scripts/install.sh`는 기본으로 ad-hoc 서명한다. `KRILL_SIGNING_IDENTITY`가 있으면 그 인증서로 서명한다. 위 표의 "서명" 행과 아래 제약의 `krill-dev` 항목을 대체한다 |

## 감사에서 확인한 사실

- orca의 orchestration DAG 루프(`coordinator-start`/`run`)는 이 커밋에서 은퇴했다. 지금은 `orchestration_migration_required`만 돌려준다([O/src/cli/orchestration/dispatches/dispatch-handlers.ts#L86-L100](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/orchestration/dispatches/dispatch-handlers.ts#L86-L100)). 코디네이터 에이전트가 깨어날 때 `task-list --ready`를 보고 직접 시작한다. 02-orca의 "2초 tick" 설명은 현재 동작이 아니다.
- 핵심은 깨우기다. 가이드는 워커를 띄운 뒤 "턴을 끝내라, Orca가 깨운다"고 지시한다([O/skill-guides/orchestration.md#L54-L60](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/skill-guides/orchestration.md#L54-L60)). `worker_done`은 별도 명령이 아니라 `send --type worker_done`이다.
- 알려진 에이전트에는 Working 중에도 pointer를 넣는다. 보류하는 경우는 권한 대화상자, 사람 입력 1.5초 이내, 입력창 초안, 모르는 프로그램, 화면이 정해지지 않음이다([O/src/main/runtime/terminal/wait/terminal-delivery-hold.ts#L14-L85](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/terminal/wait/terminal-delivery-hold.ts#L14-L85)). krill은 VT 화면이 없어 초안을 감지하지 못한다.
- `agent-browser` 0.43.0(Apache-2.0)은 Chrome을 직접 띄우고 세션마다 상주 데몬을 남긴다(이 맥에서 개당 약 3 MB). `AGENT_BROWSER_IDLE_TIMEOUT_MS`로 유휴 종료한다([O/src/main/browser/agent-browser/helper-process/agent-browser-process-environment.ts#L9-L71](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-process-environment.ts#L9-L71)).
- orca는 사용자 값이 전역 옵션으로 해석되지 않게 `batch --json` stdin으로 명령을 넘긴다([O/src/main/browser/agent-browser/protocol/agent-browser-batch-command.ts#L1-L8](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/protocol/agent-browser-batch-command.ts#L1-L8)).
- computer use Swift helper(MIT)는 접속 상대의 명령줄에 `computer-sidecar.js`가 있는지와 orca Team ID를 검사한다([O/native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift#L5228-L5249](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift#L5228-L5249)). 그대로 쓰면 krill 데몬은 모두 거부당한다. 권한 설정 UI가 약 1,000줄이고 MVP에 필요 없다. orca helper에는 유휴 종료가 없다.
- 이 맥의 Apple Development 인증서는 폐기 상태다. `krill-dev` 자체 서명 인증서는 아직 이 맥에 없다.

## 접근

네 기능을 다섯 묶음으로 나눈다. 1이 나머지의 기반이고, 2→3은 순서가 있고, 4와 5는 1 뒤에 병행할 수 있다.

1. **CLI 기반:** 공통 오류·`--json` 계약, `terminal` 그룹, `terminal read`(cursor), `terminal wait`(exit/idle), 사람 입력 시각 기록.
2. **저장소·worktree·에이전트 실행:** `krill.db`(SQLite), `repo`·`worktree` 명령(git CLI 호출), `agent launch`, trust 사전 설정.
3. **orchestration:** run·task·dispatch·message 저장, pointer 깨우기, `check --wait` 대기, 워커 시작·종료·회수, 멱등 요청.
4. **browser use:** 데몬이 `agent-browser`를 명령마다 실행한다.
5. **computer use:** Swift helper 포크, 데몬의 helper 수명 관리, `computer` 명령.

### 계층 배치

계층 표는 바꾸지 않는다.

| 크레이트 | 새로 맡는 일 |
| --- | --- |
| `krill-protocol` | 새 RPC 메서드와 타입(`term.*`, `repo.*`, `worktree.*`, `orch.*`, `browser.*`, `computer.*`), 문자열 오류 코드, computer helper 와이어 타입 |
| `krill-core` | ANSI 제거·줄 분할, git 명령 래퍼, worktree 이름·경로 규칙, SQLite 저장소와 orchestration 도메인(전달 보류 판정, preamble 조립, DAG 승격), `agent-browser` 실행기와 환경 격리 |
| `krill-daemon` | RPC 연결, 대기(Condvar) 관리, pointer 전달 타이머, helper 프로세스 수명(Chrome 세션 정리, computer helper 기동·유휴 종료) |
| `krill-client` | 긴 대기 RPC를 위한 호출별 timeout |
| `krill` | 명령 그룹, 에이전트 실행 준비(훅 주입·trust). 준비된 argv를 데몬에 넘긴다 |

에이전트 실행 준비는 지금처럼 CLI(`krill/src/agents`)가 한다. `worker-start`도 CLI가 argv를 준비해 RPC로 넘기므로 core로 옮길 필요가 없다.

Swift helper(`native/computer-use-macos/`)는 Rust workspace 밖이라 `architecture.toml`의 대상이 아니다(사용자 결정으로 저장소에 넣는다).

## 정한 방식

### 1. CLI 기반

- **오류 계약:** `RpcError`에 선택 필드 `data`(JSON)를 더한다. `message`는 지금처럼 안정된 snake_case 코드다(`hello_required`, `not_found`, `timeout`, `selector_ambiguous`, `browser_unavailable`, `computer_unsupported` 등). `data.next`에 복구 안내 한 줄을 담는다.
- **`--json` 출력:** 성공은 `{"ok":true,"result":…}`, 실패는 `{"ok":false,"error":{"code":…,"message":…,"next":…}}` 한 줄이다. 실패하면 종료 코드 1, 사용법 오류는 2다(지금과 같다). 텍스트 모드 오류는 stderr 한국어 문장이다.
- **명령 그룹:** `krill terminal {list,show,read,wait,send,create,close,rm,attach,status,events}`. 기존 `run`·`ls`·`send`·`kill`·`rm`·`attach`·`status`·`events`는 숨김 별칭으로 남긴다.
- **터미널 지정:** `--terminal <id>`. 생략하면 `KRILL_TERMINAL_ID`를 쓴다. 둘 다 없으면 `terminal_required` 오류다.
- **`term.read`:** 데몬의 1 MiB 꼬리에서 읽는다. 인자는 `{id, cursor?, limit?}`(줄 수, 기본 120, 최대 2000)이고, 결과는 `{state, lines, next_cursor, oldest_cursor, truncated, limited}`다. cursor는 꼬리의 절대 바이트 오프셋이다. ANSI 제거와 줄 분할은 core가 한다. 화면 읽기(`--screen`)는 VT가 없어 하지 않는다.
- **`term.wait`:** `{id, for: exit|idle, timeout_ms}`. idle은 에이전트 상태 Idle·Done이면 충족이고, Blocked면 바로 `satisfied:false`를 돌려준다. 데몬은 이벤트 구독과 Condvar로 기다리고 폴링하지 않는다. 기본 timeout은 5분이다. 클라이언트는 이 호출에만 RPC timeout을 `timeout_ms + 5초`로 늘린다.
- **사람 입력 시각:** attach 뷰어나 `terminal send`로 들어온 입력마다 터미널의 `last_human_input` 시각을 갱신한다(메모리에만 둔다). orchestration 보류 판정에 쓴다.
- **`TermInfo` 추가 필드:** `cwd`, `worktree`(id), `agent`(claude/codex/없음). 모두 `Option`이라 옛 `state.json`도 읽힌다.

### 2. 저장소·worktree·에이전트 실행

- **DB:** `<KRILL_HOME>/sessions/<session>/krill.db` 하나에 repo, worktree, orchestration을 모두 둔다. 첫 사용 때 열고, 5분 동안 쓰지 않으면 닫는다. `PRAGMA cache_size=-2048`(2 MiB), WAL, `busy_timeout=5000`. 스키마 버전은 `user_version`으로 관리하고 마이그레이션은 1부터 쌓는다.
- **git:** 시스템 `git`을 호출한다. `git2`는 libgit2(GPL-2.0 예외 조항)라 쓰지 않는다.
- **repo:** `repo add <path>`(최상위 경로, 기본 브랜치, 이름 기록), `list`, `show`, `set-base <ref>`.
- **worktree 생성:** 경로는 `~/krill/worktrees/<repo>/<name>`, 브랜치는 `<name>`, 겹치면 `-2`, `-3`을 붙인다. base는 `--base`로 지정하고, 없으면 `origin/<기본 브랜치>`, 그것도 없으면 로컬 기본 브랜치다. 생성 전에 `git fetch origin <기본 브랜치>`를 한 번 시도하고 실패하면 경고만 낸다. `--parent <selector>`로 lineage를 기록한다.
- **worktree 명령:** `create`, `list`, `show`, `current`(cwd를 감싸는 가장 안쪽 worktree), `rm`(명시 선택자 필수, `current` 거부, `--delete-branch`, `--force`), `set --comment --status --display-name`.
- **선택자:** `id:<n>`, `path:<경로>`, `branch:<이름>`, `name:<이름>`, `current`. 맨 이름은 name으로 해석하고, 여러 개가 맞으면 `selector_ambiguous`다.
- **setup:** 저장소 루트의 `krill.toml`에서 `[worktree] setup = "<셸 명령>"`을 읽는다. `--setup run|skip`(기본 run)이고, 새 터미널(label `setup`)에서 실행한다.
- **trust 사전 설정:** Codex는 krill 전용 `CODEX_HOME`의 `config.toml`에 `[projects."<경로>"] trust_level = "trusted"`를 쓴다. Claude는 `~/.claude.json`의 `projects["<경로>"].hasTrustDialogAccepted = true`를 쓴다. orca와 같은 방식이다([O/src/main/claude/configuration/claude-folder-trust-file.ts](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/claude/configuration/claude-folder-trust-file.ts)). 사용자 전역 파일을 건드리지 않는다는 1단계 원칙의 예외이며, 사용자가 승인했다(2026-12-09). 그 키 하나만 원자적으로 바꾸고 나머지 내용은 그대로 둔다.
- **`agent launch`:** `--agent claude|codex`, `--worktree <selector>`, `--prompt`(또는 `--prompt-file`), `--model`. CLI가 기존 `Agent::prepare`로 argv를 만들고 프롬프트를 마지막 인자로 붙여 `run`을 부른다. `worktree create --agent …`는 생성 뒤 이것을 부른다. 프롬프트를 argv로 넘기면 trust 대화상자나 입력창 그리기 시점에 흔들리지 않는다(내 판단). 첫 스모크에서 확인하고, 안 되면 orca의 붙여넣기 방식으로 바꾼다.

### 3. orchestration

- **명령(MVP):** `worker-start`, `send`, `check`(`--peek`, `--wait`, `--types`, `--timeout-ms`), `ask`, `reply`, `inbox`, `worker-show`, `worker-read`, `worker-stop`, `run-create`, `run-current`, `run-list`, `task-create`, `task-list`(`--ready`), `task-update`, `request-show`. gate, federation, bot, 구조화 채팅 턴 전송, legacy 명령은 넣지 않는다.
- **출력:** `--json`이면 위 공통 형식이고, `result`의 마지막 필드는 `next`(다음에 할 일 한 줄)다. 텍스트 모드는 `name=value` 줄 뒤에 `Next:` 줄을 쓴다. orca 에이전트 가이드와 같은 모양이라 프롬프트를 옮기기 쉽다.
- **스키마:** `runs`, `tasks`(`deps` JSON, 상태 pending/ready/dispatched/completed/failed/cancelled), `dispatches`(task, run, 워커 터미널, worktree, 에이전트, 시도 번호, `retry_of`, 상태, 터미널의 holder pid), `messages`(from, to, type, subject, body, thread, payload, `sequence`, `read`, `delivered_at`), `receipts`(`(caller, request_id)` 기본키, payload 해시, 결과).
- **주소:** 터미널은 `term:<id>`, 워커는 `dispatch:<id>`(그 dispatch의 워커 터미널), 코디네이터는 `run:<id>`(run의 코디네이터 터미널)다. 호출자는 `KRILL_TERMINAL_ID`로 정한다. 단일 사용자 도구라 소켓 peer 검증은 하지 않는다(내 판단).
- **메시지 유형:** `status`, `escalation`, `worker_done`(`--outcome succeeded|failed`), `question`, `answer`, `note`.
- **`worker-start`:** 순서는 다음과 같다.
  1. 호출자 터미널에 묶인 run을 찾고, 없으면 만든다.
  2. task를 만들거나(`--task`가 없을 때) 지정한 task를 쓴다.
  3. dispatch를 만든다.
  4. `--worktree current|new|<selector>`로 배치를 정한다. `new`는 호출자 worktree를 parent로 새 worktree를 만든다.
  5. CLI가 에이전트 argv를 준비하고 preamble을 프롬프트로 넣어 터미널을 띄운다.
  6. 터미널 id·worktree·dispatch id를 돌려준다.

  preamble 구조는 orca를 따른다(신원 → 규칙 → CLI 명령 → worker_done 뒤 할 일 → 작업 본문, [O/src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts#L112-L228](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts#L112-L228)). 문구는 krill 명령으로 바꿔 쓴다.
- **`worker_done` 처리:** dispatch와 task를 완료 또는 실패로 바꾸고, 의존이 풀린 task를 ready로 올린다(같은 트랜잭션). 코디네이터에게 메시지를 남긴다. `--keep-open`이 없으면 2분 뒤 워커 터미널에 SIGTERM을 보낸다. worktree는 지우지 않는다.
- **신원:** 보고는 dispatch에 기록된 워커 터미널에서 와야 하고, 그 터미널의 holder pid가 기록과 같아야 한다. 다르면 `worker_identity_changed`다.
- **멱등:** 상태를 바꾸는 명령은 `--request-id`를 받는다. CLI가 자동으로 만들고, 연결 오류면 같은 id로 한 번 재시도한다. 같은 id와 같은 payload면 저장된 결과를 돌려주고, payload가 다르면 `request_conflict`다.
- **깨우기:**
  - 메시지를 저장하면 데몬이 수신 터미널의 전달을 시도한다. 수신자가 `check --wait`로 기다리고 있으면 pointer 대신 waiter를 깨운다.
  - 보류 조건은 터미널이 Exited·Unreachable일 때, 에이전트 상태가 Blocked일 때, `last_human_input`이 1.5초 이내일 때, 에이전트가 아닌 프로그램(`agent` 필드 없음)일 때다. 보류하면 상태 변경 이벤트가 오거나 2초 타이머가 돌 때 다시 시도한다. 타이머는 보류 중인 전달이 있을 때만 돈다.
  - pointer 문구: `\nYou have N krill orchestration message(s). Run \`krill orchestration check --terminal H\`.\n`. 텍스트를 쓰고 500 ms 뒤 `\r`을 따로 보낸다([O/src/main/runtime/orchestration/mailbox/formatting/message-formatting.ts#L222-L238](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/mailbox/formatting/message-formatting.ts#L222-L238)).
  - 같은 터미널에 아직 읽지 않은 pointer가 있으면 다시 넣지 않는다(`delivered_at`이 있고 읽히지 않은 메시지 수만 갱신).
- **`check --wait`:** 기본 2분이고, 데몬 연결 하나를 그동안 점유한다. 메시지가 오면 그 배치를 읽음 처리해 돌려준다. 15초마다 stderr에 keepalive 줄을 쓴다.
- **에이전트용 안내:** 저장소 `skills/krill-orchestration/SKILL.md`와 `skills/krill-cli/SKILL.md`를 둔다. `krill skills install`이 `~/.claude/skills/`와 krill 전용 `CODEX_HOME`에 복사한다. 사용자가 명시적으로 실행할 때만 복사한다.

### 4. browser use

- **실행:** 데몬이 명령마다 `agent-browser --session krill-t-<terminal> batch --json`을 실행하고 명령 토큰 배열을 stdin JSON으로 넘긴다. 사용자 값은 argv에 넣지 않는다.
- **환경 격리:** 사용자의 `AGENT_BROWSER_*` 변수를 모두 지우고 다음을 설정한다.
  - `AGENT_BROWSER_IDLE_TIMEOUT_MS=600000`
  - `AGENT_BROWSER_NO_VERSION_CHECK=1`
  - 빈 설정 파일(`{}`)을 가리키는 `AGENT_BROWSER_CONFIG`
  - `<KRILL_HOME>/browser/` 아래 0700 소켓 디렉터리
- **프로필:** 터미널의 worktree마다 `<KRILL_HOME>/browser/profiles/<worktree id>`(worktree가 없으면 `term-<id>`)를 `--profile`로 쓴다. 로그인은 worktree 안에서 유지된다(내 판단).
- **버전:** 첫 사용 때 `agent-browser --version`이 0.43.x인지 확인한다. 없거나 버전이 다르면 `browser_unavailable` 오류와 설치 안내를 낸다.
- **timeout:** 실행 90초. 연속 3번 timeout이 나면 그 세션을 `close`한다.
- **명령(MVP):** `tab list|new|close|switch`, `goto`, `back`, `reload`, `snapshot`(`-i`, `--selector`, `--depth`), `screenshot`(`--full`, `--annotate`), `click`, `fill`(`--value-stdin`), `type`, `press`, `select`, `check`, `hover`, `scroll`, `wait`, `eval`, `dialog accept|dismiss`, `upload`, `exec`(agent-browser 명령을 그대로 넘김). 결과의 `effects` 계산, 쿠키·저장소·네트워크 가로채기 같은 나머지는 `exec`로 쓴다.
- **스크린샷:** `<KRILL_HOME>/tmp/screenshots/`에 저장하고 경로를 출력한다. 24시간 지난 파일은 다음 저장 때 지운다.
- **정리:** 터미널을 `rm`하면 그 세션을 `close`한다. 데몬이 시작할 때 `session list --json`으로 `krill-t-` 세션 중 터미널이 없는 것을 닫는다. 데몬 종료 때는 세션을 닫지 않는다. 업그레이드 중에도 브라우저 상태가 남아야 하고, 유휴 timeout이 정리한다.
- **오류 변환:** stale ref는 `browser_stale_ref`, 대화상자는 `browser_dialog_open`, 나머지는 `browser_error`다. 원문 메시지는 500자로 잘라 `data`에 담는다.

### 5. computer use

- **helper:** orca `native/computer-use-macos`를 `native/computer-use-macos/`로 포크한다. MIT 고지를 `THIRD_PARTY.md`에 더하고, 각 Swift 파일 첫머리에 출처와 해시를 적는다. 다음을 바꾼다.
  - 번들 ID `dev.krill.computer-use`, 앱 이름 `Krill Computer Use.app`.
  - 권한 설정 UI(드래그 도우미 포함)를 지운다. `--permission-status`는 남긴다.
  - 상대 검증: 상대 프로세스의 코드 서명 식별자가 `dev.krill.krill-daemon`이고 helper 자신과 같은 인증서로 서명돼 있어야 한다. orca 문자열 검사는 지운다.
  - 유휴 종료: 마지막 요청 뒤 120초가 지나면 스스로 종료한다(데몬 쪽 타이머와 이중으로 둔다).
- **기동:** 데몬이 `/usr/bin/open -g -n -a <helper.app> --args --agent --socket <경로> --token-file <경로>`로 띄운다. LaunchServices로 띄워야 TCC 권한이 데몬이 아니라 helper 번들에 붙는다(내 판단, 공개 경로). 소켓과 토큰은 `<KRILL_HOME>/sessions/<session>/computer/`(0700)에 둔다. 연결 프로토콜은 orca와 같은 줄 단위 JSON이다.
- **설치:** `scripts/install.sh`가 `swift build -c release`로 빌드하고, Info.plist를 넣어 `.app`을 조립하고, `krill-dev`로 서명해 `~/.krill/apps/`에 둔다. Swift 툴체인이 없으면 computer use를 건너뛰고 경고한다.
- **명령(MVP):** `capabilities`, `list-apps`, `list-windows`, `get-app-state`(`--query`, `--element-index`, `--max-elements`), `click`, `set-value`, `type-text`, `press-key`, `hotkey`, `scroll`, `wait`(CLI 폴링), `permissions`(상태를 보여 주고 시스템 설정 URL을 연다). 공통 플래그는 `--app <이름|번들|pid:N>`, `--window-id`, `--no-screenshot`, `--json`이다. drag·paste·보조 동작·앱 실행·트리 diff는 나중이다.
- **안전:** orca의 비밀번호 관리자 차단 목록과 시스템 단축키 차단을 그대로 둔다(내 판단).
- **Windows·Linux:** `computer_unsupported` 오류.

## 목표

1. 에이전트가 `krill terminal read|wait|send`, `krill worktree create|list|rm`, `krill agent launch`를 쓰고, 출력과 오류를 `--json`으로 분기할 수 있다.
2. 코디네이터 Claude가 `krill orchestration worker-start`로 Codex 워커를 새 worktree에 띄운다. 워커가 `ask`·`send --type worker_done`을 보내면 코디네이터가 pointer로 깨어나 `check`로 읽는다. 데몬을 재시작해도 run·task·message가 남는다.
3. 에이전트가 `krill browser goto/snapshot/click/screenshot`으로 페이지를 다룬다. 10분 동안 쓰지 않으면 Chrome과 `agent-browser` 프로세스가 0개가 된다.
4. 에이전트가 `krill computer get-app-state/click/type-text`로 macOS 앱을 앞으로 가져오지 않고 다룬다. 권한은 helper를 다시 빌드해도 유지된다. 120초 동안 쓰지 않으면 helper가 종료된다.
5. **메모리:** 데몬 + holder footprint가 1단계 측정 조건(터미널 10개)에서 1단계 값보다 5 MB 넘게 늘지 않는다. DB를 연 상태와 닫힌 상태를 모두 잰다.
6. `scripts/check-rust.sh`가 macOS·Windows CI에서 통과한다.

## 비목표

- decision gate, federation, bot, 구조화 채팅 세션, 모바일에서의 질문 응답.
- 화면 읽기(`terminal read --screen`), 입력창 초안 감지.
- 사용자가 보는 browser 패널과 탭 공유(GUI 단계).
- Windows 데몬과 Windows computer use(`runtime.ps1` 재사용은 Windows 단계에서).
- 원격 CLI(다른 머신의 데몬 호출).

## 실패 조건

- 쓰지 않는 동안 Chrome·`agent-browser`·computer helper 중 하나라도 남는다.
- pointer 입력이 권한 대화상자에 들어가 승인·거부를 대신 누른다.
- 데몬 재시작이나 CLI 재시도로 메시지가 두 번 전달되거나 task가 두 번 시작된다.
- computer helper가 krill 데몬이 아닌 프로세스의 접속을 받는다.
- `~/.claude.json`에서 trust 키 외의 내용이 바뀌거나 깨진다.

## 제약

- 1단계 제약(루트 `CLAUDE.md`, lint, 계층, `check-rust.sh`, `Cargo.lock`, 커밋 형식)을 그대로 따른다.
- 새 외부 crate는 `deny.toml`을 통과해야 한다. 예정: `rusqlite`(bundled, MIT). 그 밖에 필요하면 계획에서 적는다.
- 실제 Chrome·Claude·Codex·computer use 동작은 CI에 넣지 않는다. 각각 환경 변수(`KRILL_TEST_BROWSER=1` 등)로 켜는 통합 테스트와 수동 스모크로 확인한다. 실행 전 사용자에게 알린다.
- computer use 서명에는 이 맥에 `krill-dev` 인증서가 있어야 한다. 사용자가 [설치 문서](../../krill/install.md)대로 만든다.

## 빌더에게 맡기는 것

- 작업 순서와 워커 분할(계획 문서에서).
- 각 RPC의 정확한 필드 이름과 마이그레이션 SQL.
- Swift helper에서 지울 코드의 최종 범위(빌드와 MVP 명령이 통과하는 선).
