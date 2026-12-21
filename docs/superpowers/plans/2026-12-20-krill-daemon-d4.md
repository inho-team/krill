# krill 데몬 D4: 설치와 업데이트 안정화 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** D3에서 미뤄 둔 설치·업데이트 문제 9건을 고쳐, 실사용 데몬이 잘못된 버전으로 바뀌거나 복구되지 않는 일을 없앤다.

**Architecture:** 데몬 묶음에 커밋 시각으로 만든 번호를 넣어 데몬과 krill 서버가 버전의 앞뒤를 가린다. 다시 설치할 때는 모든 launcher가 이미 아는 `stopped`로 옛 launcher를 끝내고 새것을 켠다. `current.json`은 잠금 안에서만 고치고, launcher 파이프 이름에는 설치 폴더의 난수를 섞는다.

**Tech Stack:** TypeScript, esbuild, Node 24, zod, vitest, React

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md` 6절 "안정화"

## Global Constraints

- 브랜치 `daemon-d4`에서 작업한다. 푸시, PR, 병합, 맥북 앱 설치는 사용자에게 묻는다.
- 파일서버에서는 `%LOCALAPPDATA%\krill\` 안과 예약 작업 `krill-daemon`만 바꾼다. 재부팅, 로그아웃, 관리자 권한, 방화벽, 다른 예약 작업, Tailscale serve의 다른 항목은 건드리지 않는다.
- 실사용 데몬을 바꾸기 전에 열린 터미널을 확인하고, 있으면 멈추고 묻는다.
- 프로세스는 정확한 PID와 명령을 확인하고 끈다. 데몬과 launcher가 PID만 보고 다른 프로세스를 끄게 만들지 않는다.
- 호스트는 orca 1.4.314 서명본(SHA-256 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`) 그대로다. 실행 중인 파일을 덮어쓰지 않는다.
- `daemon-data`와 `current.json`은 앞 버전도 읽을 수 있어야 한다. 선택 필드만 더한다. 프로토콜도 같다.
- 토큰, 등록 코드, 기기 이름, 사용자 이름, 테일넷 주소, 터미널 내용을 로그·결과·커밋에 남기지 않는다.
- 맥 설치(`mac.ts`)의 동작은 바꾸지 않는다. 함께 쓰는 함수가 바뀌면 `mac-install.test.ts`가 그대로 통과해야 한다.
- 주석·문서·커밋은 한국어. 커밋 전 `pnpm check` 통과. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **D3 launcher가 켜진 PC에 D4를 설치:** launcher가 둘 켜지거나 60초를 기다리다 실패하면 안 된다 → Task 3, 5
- **다시 설치하는 도중 실패:** 데몬이 꺼진 채(`stopped`) 남으면 안 된다 → Task 3
- **D4 이전 앱이 D4 데몬에 업데이트를 보냄:** 앱은 번호를 모르지만 데몬이 거절해야 한다 → Task 1
- **번호가 같은데 내용이 다름(커밋하지 않은 개발 빌드, 의존성만 바뀜):** 지금처럼 업데이트할 수 있어야 한다 → Task 1
- **`schtasks` 자체가 실패:** "작업 없음"으로 보고 파일만 지우면 안 된다. 1분마다 없는 launcher를 켜게 된다 → Task 4

## 파일

| 파일 | 맡는 일 |
| --- | --- |
| `packages/daemon/scripts/bundle.mjs` | 데몬 묶음에 번호를 넣는다 |
| `packages/daemon/src/protocol.ts` | `buildOf`, hello의 `build` |
| `packages/daemon/src/install/update.ts`, `daemon.ts` | 옛 파일 거절 |
| `packages/daemon/src/install/current.ts` | 잠금, `previousRuntime` |
| `packages/daemon/src/install/launcher.ts`, `launcher-status.ts` | 되돌릴 runtime, 파이프 이름 |
| `packages/daemon/src/install/install.ts` | 다시 설치, 깨진 파일, 작업 조회 |
| `packages/daemon/src/install/log-file.ts` | 경로 가리기 |
| `packages/daemon/src/main.ts` | 닫히지 않는 데몬 끝내기, `status` 문구 |
| `packages/server/src/daemon-links.ts`, `daemon-routes.ts` | 앞뒤 비교, 실패 이유 |
| `packages/protocol/src/hosts.ts`, `errors.ts`, `apps/web/src/settings/DaemonLink.tsx`, `i18n/{ko,en}.ts` | 화면 |

---

### Task 1: 버전의 앞뒤를 가린다(미룬 문제 9)

**Files:**
- Modify: `packages/daemon/scripts/bundle.mjs`, `bundle.d.mts`, `packages/daemon/src/protocol.ts`, `packages/daemon/src/install/update.ts`, `packages/daemon/src/daemon.ts`, `packages/daemon/src/connection.ts`, `packages/daemon/src/main.ts`
- Test: `packages/daemon/test/update.test.ts`

**Interfaces:**
- Produces: `buildOf(data: Uint8Array): number | undefined`(`@krill/daemon/protocol`), hello의 `build?: number`, `DaemonOptions.install?: { root: string; app: string; build?: number }`, `applyUpdate(root, running: { app: string; build?: number }, data, sha256): 200 | 202 | 400 | 409 | 412`

- [x] **Step 1: 실패하는 시험.** `update.test.ts`에 더한다. 파일의 첫 줄 형식은 `// krill-daemon build=<정수>`다.

| 시험 이름 | 도는 번호 | 받은 파일의 번호 | 기대 |
| --- | --- | --- | --- |
| `더 오래된 파일은 412로 거절하고 아무것도 바꾸지 않는다` | 200 | 100 | 412, `current.json`과 `app` 폴더 그대로 |
| `번호가 없는 파일은 번호가 있는 데몬이 거절한다` | 200 | 없음 | 412 |
| `번호가 같거나 더 새로우면 받는다` | 200 | 200, 201 | 202 |
| `번호를 모르는 데몬은 지금처럼 받는다` | 없음 | 없음, 100 | 202 |

  묶음 시험 `데몬 묶음의 번호는 첫 줄과 hello가 같고 launcher에는 없다`: `buildOf(daemonFile())`이 0보다 크고 `first.hello.build`와 같다. `launcher.mjs`에는 `krill-daemon build=`가 없다.
- [x] **Step 2: 실패 확인** — `cd packages/daemon && npx vitest run test/update.test.ts` → 새 시험이 412 대신 202로 FAIL
- [x] **Step 3: 구현.**
  - `bundle.mjs`: 데몬을 `metafile: true, write: false`로 한 번 묶어 `node_modules`가 아닌 입력 목록을 얻고 `git log -1 --format=%ct -- <입력>`을 번호로 쓴다. git이 없거나 실패하면 번호 없이 묶는다. 두 번째 묶을 때 banner 첫 줄과 `define: { KRILL_DAEMON_BUILD }`에 넣는다. launcher는 따로 묶는다. launcher에 번호가 들어가면 데몬만 바뀌어도 runtime id가 바뀐다.
  - `buildOf`는 첫 줄만 `/^\/\/ krill-daemon build=(\d{1,12})$/`로 읽는다.
  - 412는 `current.app !== running.app || current.stopped`의 409와 해시가 다를 때의 400 다음에 본다. `running.build`가 있을 때만 거절한다.
- [x] **Step 4: 통과 확인** — 같은 명령 → 모두 PASS. 두 번 묶은 `out/app/daemon.mjs`의 SHA-256이 같은지도 본다
- [x] **Step 5: 커밋** — `feat(daemon): 오래된 앱이 데몬을 낮추지 못하게 하기`

### Task 2: 서버와 화면이 앞뒤와 실패 이유를 알린다(문제 9, 3)

**Files:**
- Modify: `packages/server/src/daemon-connection.ts`, `daemon-links.ts`, `daemon-routes.ts`, `packages/protocol/src/hosts.ts`, `packages/protocol/src/errors.ts`, `apps/web/src/settings/DaemonLink.tsx`, `apps/web/src/i18n/{ko,en}.ts`
- Test: `packages/server/test/daemon-update.test.ts`, `apps/web/test/daemon-link.test.tsx`

**Interfaces:**
- Consumes: Task 1의 `buildOf`, hello `build`, 상태 412
- Produces: `HostSummary.daemon.update`에 `'app_older'` 추가, `UpdateFailed.code: 'update_failed' | 'update_reverted' | 'update_timeout' | 'update_older'`, 오류 코드 `daemon_<code>`

- [x] **Step 1: 실패하는 시험(서버).**
  - 앱 번호 100, 데몬 번호 200 → `update`가 `'app_older'`이고 업데이트 요청은 `daemon_update_older`로 400, 데몬에 아무것도 보내지 않는다
  - 앱 200, 데몬 100 / 번호가 같고 해시가 다름 / 데몬에 번호 없음 → `'available'`
  - 데몬이 412 → `daemon_update_older`
  - 끊겼다가 앞 버전으로 다시 붙음 → `daemon_update_reverted`
  - 60초 안에 새 버전으로 붙지 않음 → `daemon_update_timeout`(시험에서는 `switchMs`를 생성자 선택 인자로 줄인다)
- [x] **Step 2: 실패하는 시험(웹).** `app_older`면 "데몬 업데이트" 단추가 없고 안내가 보인다. 세 오류 코드가 각각 다른 문구로 보인다.
- [x] **Step 3: 구현.** 한국어 문구는 아래로 고정하고 영어도 같은 뜻으로 넣는다.

| 키 | 문구 |
| --- | --- |
| `daemonLink.appOlder` | 데몬이 이 앱에 든 버전보다 새로워요. krill 앱을 업데이트하세요. |
| `daemonLink.updateOlder` | 이 앱에 든 데몬이 더 오래돼서 바꾸지 않았어요. krill 앱을 업데이트하세요. |
| `daemonLink.updateReverted` | 새 버전이 켜지지 않아 앞 버전으로 돌아갔어요. |
| `daemonLink.updateTimeout` | 새 버전이 켜졌는지 확인하지 못했어요. 잠시 뒤 상태를 다시 확인하세요. |

- [x] **Step 4: 통과 확인** — `pnpm --filter ./packages/server --filter ./apps/web test` → PASS
- [x] **Step 5: 커밋** — `feat(server,web): 데몬 업데이트의 앞뒤와 실패 이유 알리기`

### Task 3: `current.json` 잠금과 launcher까지 바꾸는 다시 설치(문제 2, 5, 1)

**Files:**
- Modify: `packages/daemon/src/install/current.ts`, `launcher.ts`, `update.ts`, `install.ts`, `packages/daemon/src/main.ts`
- Test: `packages/daemon/test/install.test.ts`, `launcher.test.ts`, `update.test.ts`

**Interfaces:**
- Produces: `Current.previousRuntime?: string`, `changeCurrent(root, change: (now: Current | undefined) => Current | undefined): Current | undefined`(잠금 안에서 읽고, `undefined`를 돌려주면 쓰지 않는다)

- [x] **Step 1: 실패하는 시험.**
  - `current.test.ts`(새로): 프로세스 4개가 `changeCurrent`로 같은 파일의 `app`을 50번씩 1 올리면 200이 된다. 5초 넘게 남은 잠금 파일은 무시하고 진행한다
  - `launcher.test.ts` `앞 버전의 runtime으로 되돌린다`: `{ runtime: 'r2', app: 'b', previous: 'a', previousRuntime: 'r1' }`로 처음 켠 launcher가 `b`의 실패 뒤 `{ runtime: 'r1', app: 'a' }`를 쓴다
  - `install.test.ts` `runtime이 바뀌면 launcher도 새것으로 바꾼다`: 켜진 채 `launcher.mjs`가 다른 묶음을 설치하면 앞 `runLauncher`가 끝나고, 작업이 새 runtime을 가리키고, `/Run`이 다시 불리고, `current.stopped`가 없다
  - `install.test.ts` `데몬 파일만 바뀌면 launcher를 끝내지 않는다`
  - `install.test.ts` `바꾸다 실패하면 앞 버전을 다시 켠다`: 새 작업 등록이 실패하면 오류를 내고, `current.json`은 앞 버전이고 `stopped`가 아니며, 앞 버전이 다시 켜진다
  - `install.test.ts` `current.json이 깨졌어도 켜진 데몬을 끝내고 제거한다`, `current.json이 깨졌어도 다시 설치된다`
- [x] **Step 2: 실패 확인** — `npx vitest run test/current.test.ts test/launcher.test.ts test/install.test.ts` → 새 시험 FAIL
- [x] **Step 3: 구현.**
  - 잠금은 `current.lock`을 `wx`로 만들고 끝나면 지운다. 1초까지 25ms 간격으로 기다리고, 만든 지 5초가 넘었으면 버려진 것으로 본다. 함수는 동기다. launcher의 확정·되돌리기, `applyUpdate`, `install`, `stopLauncher`가 쓴다. `INSTALLED`에 `current.lock`을 더한다.
  - 켜져 있고 runtime이 바뀌면 `install`은 ① `stopLauncher`로 끝내고 ② 새 작업을 등록하고 ③ `{ runtime, app, previous, previousRuntime }`을 쓰고 ④ launcher가 답할 때까지 2초마다 `/Run`을 부르며 `untilReady`를 기다린다. 방금 끝난 작업이 아직 돌고 있으면 `IgnoreNew`가 첫 `/Run`을 버리므로 되풀이한다.
  - ①~③이 실패하면 앞 작업을 다시 등록하고 `stopped` 없는 앞 `current`를 쓰고 `/Run`한 뒤 원래 오류를 던진다.
  - runtime이 같으면 지금처럼 `current`만 바꾼다.
  - 되돌릴 runtime은 `next.previousRuntime ?? ranOn.get(previous) ?? now.runtime` 순이다. 확정할 때 `previous`와 함께 지운다.
  - `stopLauncher`는 `current.json`을 읽지 못하면 `askLauncher`가 알려 준 `runtime`·`app`에 `stopped`를 붙여 쓴다.
  - `status`는 파일이 있는데 읽지 못하면 `설치 정보가 깨졌다. 설치 명령을 다시 실행한다`라고 한다.
- [x] **Step 4: 통과 확인** — `npx vitest run` → 모두 PASS(`mac-install.test.ts` 포함)
- [x] **Step 5: 커밋** — `fix(daemon): 다시 설치하면 launcher까지 바꾸고 current.json을 잠그기`

### Task 4: 제거와 복구(문제 7, 8, 6)

**Files:**
- Modify: `packages/daemon/src/install/install.ts`, `log-file.ts`, `packages/daemon/src/main.ts`
- Test: `packages/daemon/test/install.test.ts`, `launcher.test.ts`, `main.test.ts`

**Interfaces:**
- Produces: `logFile(path: string, home?: string)`(기본값 `homedir()`)

- [x] **Step 1: 실패하는 시험.**
  - `예약 작업을 조회하지 못하면 설치도 제거도 하지 않는다`: 이름 조회와 전체 조회가 모두 실패하면 오류를 내고 파일과 켜진 데몬이 그대로다
  - `이름으로 찾지 못해도 전체 목록에 있으면 없다고 보지 않는다`
  - `기록에는 사용자 폴더를 ~로 적는다`: `C:\Users\홍 길동\x`, 대소문자가 다른 것, `C:\\Users\\홍 길동`(JSON), `file:///C:/Users/%ED%99%8D%20%EA%B8%B8%EB%8F%99/x`가 모두 `~`로 바뀐다
  - `launcher가 사라졌는데 닫히지 않는 데몬은 스스로 끝난다`: 호스트를 SIGSTOP으로 멈추고 `close`도 끝나지 않게 한 데몬에서 launcher를 강제 종료하면 12초 안에 데몬 프로세스가 끝난다(Windows는 건너뛴다)
- [x] **Step 2: 실패 확인** — `npx vitest run test/install.test.ts test/launcher.test.ts test/main.test.ts` → 새 시험 FAIL
- [x] **Step 3: 구현.**
  - `findTask`: `/Query /TN krill-daemon /XML`이 실패하면 `/Query /FO CSV /NH`로 전체를 본다. 성공하고 첫 칸이 `"\krill-daemon"`인 줄이 없을 때만 `none`이다. 전체 목록은 기록하거나 화면에 내지 않는다. 설치와 제거는 다른 것을 바꾸기 전에 이것부터 확인한다.
  - `main.ts`의 `stop`: 9초 안에 `close()`가 끝나지 않으면 `process.exit(1)`한다. launcher가 강제로 끝내는 10초보다 짧고, 호스트 응답을 기다리는 5초보다 길다.
  - 프로세스가 완전히 멈춰 타이머도 돌지 않는 경우는 다루지 않는다. launcher가 남의 프로세스를 추측해 끄지 않게 하려는 것이다. 결과 문서에 한계로 적는다.
- [x] **Step 4: 통과 확인** — `npx vitest run` → PASS
- [x] **Step 5: 커밋** — `fix(daemon): 작업 조회 실패와 닫히지 않는 데몬 다루기, 기록의 경로 가리기`

### Task 5: launcher 파이프 이름에 난수를 섞는다(문제 4)

**Files:**
- Modify: `packages/daemon/src/install/launcher-status.ts`, `install.ts`
- Test: `packages/daemon/test/install.test.ts`, `launcher.test.ts`

**Interfaces:**
- Consumes: Task 3의 다시 설치 순서
- Produces: `endpointOf(root: string, platform?: string): string`(내보낸다)

- [x] **Step 1: 실패하는 시험.**
  - `launcher.id가 있으면 파이프 이름이 폴더만으로 정해지지 않는다`: `endpointOf(root, 'win32')`가 난수마다 다르고, 파일이 없으면 D3 이름 `\\.\pipe\krill-launcher-<폴더 해시 12자>`와 같다
  - `launcher는 launcher.id를 한 번만 만들고 다시 켜도 그대로 쓴다`
  - `옛 launcher가 켜진 채 설치하면 하나만 남는다`: `launcher.id` 없이 켠 launcher를 새 묶음으로 바꾸면 launcher가 끝까지 하나고 60초를 기다리지 않는다
- [x] **Step 2: 실패 확인** — `npx vitest run test/install.test.ts test/launcher.test.ts` → FAIL
- [x] **Step 3: 구현.** `holdLauncher`만 `launcher.id`(16바이트 hex, `wx`, `0o600`)를 만든다. 묻는 쪽은 만들지 않고 있으면 쓴다. 그래서 D3 launcher에는 옛 이름으로 묻고 끝낸 뒤 새 launcher가 파일을 만든다. macOS 소켓(`l.sock`)은 0700 폴더 안이라 그대로다. `INSTALLED`에 `launcher.id`를 더하고, 제거할 때 launcher가 끝난 뒤에 지운다.
- [x] **Step 4: 통과 확인** — `npx vitest run` → PASS
- [x] **Step 5: 커밋** — `fix(daemon): 다른 사용자가 launcher 파이프 이름을 차지하지 못하게 하기`

### Task 6: 전체 검사와 파일서버 확인

**Files:**
- Create: `docs/analysis/42-d4-daemon-hardening.md`(그사이 번호가 쓰였으면 다음 번호)
- Modify: `docs/analysis/README.md`(색인이 있으면), 이 계획의 체크 표시

- [x] **Step 1:** 저장소 루트에서 `pnpm check` → 통과
- [x] **Step 2:** 설치 묶음을 만든다. 묶음의 `daemon.mjs`가 지금 설치본(`3ca2373cfc41`)과 다르고 번호가 들었는지 확인한 뒤에만 보낸다. 앞 명령이 실패하면 멈추게 `set -e`로 돌린다
- [x] **Step 3:** 파일서버의 열린 터미널이 0개인지 확인한다. 있으면 멈추고 묻는다
- [x] **Step 4:** 시험 워크트리에 krill 시험 터미널 하나를 열어 번호를 계속 찍게 하고 실제 데몬을 다시 설치한다. 확인할 것:

| 확인 | 통과 기준 |
| --- | --- |
| D3 launcher에서 D4로 다시 설치 | 같은 셸이 이어지고 번호가 빠지지 않는다. launcher PID가 바뀌고 새 runtime의 `node.exe`로 돈다. launcher와 데몬은 하나씩이다 |
| 같은 묶음 다시 설치 | launcher PID가 그대로다 |
| launcher만 바뀐 시험 묶음으로 D4 → D4 다시 설치 | 위 첫 줄과 같다. 출력이 멈춘 시간을 적는다 |
| 번호가 없는 파일을 원격으로 보냄 | 412, 데몬 그대로 |
| 켜지지 않는 데몬이 든 묶음 설치 | 앞 app과 앞 runtime으로 돌아오고 오류를 알린다 |
| `daemon.log` | 사용자 폴더 경로가 없다 |
| 등록·`tailscale serve`·다른 예약 작업 | 전과 같다 |

  번호가 없는 파일을 보낼 때 쓸 등록은 시험용으로 하나 만들고 끝나면 해제한다. 실제 `uninstall`은 하지 않는다. 제거 경로는 자동 시험으로만 확인하고 문서에 그렇게 적는다.
- [x] **Step 5:** 진짜 D4 묶음이 설치된 상태로 끝내고, 시험 터미널·시험 묶음·시험 등록을 지운다
- [x] **Step 6:** 결과 문서를 쓴다. D3 문서 "남은 것"에서 풀린 항목에 이 문서를 잇는다. 남는 한계(완전히 멈춘 데몬, D4가 켜진 PC에 D3 묶음을 설치하면 새 이름을 몰라 실패하므로 먼저 제거해야 함)를 적는다
- [x] **Step 7: 커밋** — `docs(analysis): D4 데몬 안정화 결과`
