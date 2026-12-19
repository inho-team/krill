# D3 krill 데몬 설치와 업데이트 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 파일서버에 로그인하면 krill 데몬이 저절로 켜지고, 터미널을 켜 둔 채 맥북 krill에서 데몬을 새 버전으로 올린다.

**Architecture:** 작업 스케줄러가 로그인할 때 작은 감시 프로그램(launcher)을 창 없이 띄운다. launcher는 `current.json`이 가리키는 데몬을 자식으로 실행하고, 데몬이 죽으면 다시 켜고, `current.json`이 바뀌면 새 버전으로 바꾸고, 새 버전이 켜지지 않으면 앞 버전으로 되돌린다. 맥북 krill 앱은 자기에게 든 데몬 파일 하나(약 0.7MB)를 이미 등록된 연결의 토큰으로 보낸다. 셸은 호스트가 쥐고 있으므로 데몬이 바뀌어도 계속 돈다.

**Tech Stack:** TypeScript, Node 24, 작업 스케줄러(`schtasks /XML`), `conhost --headless`, zod, vitest, React

**Spec:** `docs/superpowers/specs/2026-12-19-krill-daemon-design.md`(2·6·7·9절). 앞 결과: `docs/analysis/24-d0-windows-daemon.md`, `docs/analysis/30-d2-daemon-link.md`

## Global Constraints

- 브랜치 `d3-daemon-install`에서 작업한다. 푸시, 병합, GitHub Release 게시는 사용자에게 묻는다.
- 파일서버에서는 `%LOCALAPPDATA%\krill\`과 작업 스케줄러의 `krill-daemon` 작업 하나만 만들거나 바꾼다. 다른 예약 작업, 실사용 orca 앱·세션, 방화벽, 보안 설정, Tailscale serve의 다른 항목은 건드리지 않는다. 관리자 권한을 쓰지 않는다.
- 파일서버를 재부팅하거나 로그아웃하지 않는다. 사용자가 직접 할 때 확인한다.
- 호스트는 orca 1.4.314 서명본이며 SHA-256은 `7d09889dfd6c7591670164f37d14d2f675e4d6ba0c8190e122da3e66a9f61eb3`이다. 다르면 설치를 멈춘다.
- 실행 중인 파일을 덮어쓰지 않는다. 제품 코드는 PID로 프로세스를 끄지 않는다(launcher가 직접 띄운 자식만 IPC로 멈춘다). `rmSync`와 `cpSync`를 쓰지 않는다.
- 토큰, 등록 코드, 기기 이름, 사용자 이름, 테일넷 주소, 터미널 내용을 로그·결과·커밋에 남기지 않는다.
- 데이터 폴더(`daemon-data`)의 저장 형식은 앞 버전도 읽을 수 있어야 한다. 되돌리기가 있기 때문이다.
- 주석·문서·커밋은 한국어. 커밋 전 `pnpm check` 통과. 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- **새 데몬이 켜지자마자 죽거나 멈춤:** 사용자가 파일서버에 가지 않아도 앞 버전으로 돌아오고 터미널이 이어져야 한다 → Task 2
- **업데이트 파일이 전송 중에 끊기거나 깨짐:** 지금 버전이 그대로 돌고 다시 시도할 수 있어야 한다 → Task 3
- **재부팅 직후 Tailscale이 데몬보다 늦게 켜짐:** 사람이 손대지 않아도 나중에 맥북이 붙어야 한다 → Task 3
- **설치 명령을 두 번 실행하거나 켜진 채로 다시 설치:** 데몬이 둘이 되거나 등록과 터미널이 사라지지 않아야 한다 → Task 4
- **사용자 폴더 경로에 한글·공백·`&`가 있음:** 예약 작업이 등록되고 실행돼야 한다 → Task 4

## 정한 것

- **서명은 새로 받지 않는다.** 실행 파일은 모두 이미 서명돼 있다(`node.exe`는 OpenJS, ConPTY는 Microsoft, 호스트는 orca의 SignPath). 스마트 앱 컨트롤이 켜진 파일서버에서 모두 실행됐다. krill이 만드는 것은 `.mjs` 파일뿐이라 서명이 필요 없다. orca와 다른 호스트를 직접 빌드해 배포해야 할 때 다시 정한다.
- **라이선스는 이 묶음의 조건이 아니다.** 무료 서명을 신청하지 않으므로 필요 없다. 함께 배포하는 orca, Node.js, ConPTY의 고지는 넣는다.
- **폴더를 둘로 나눈다.** 설계 6절은 버전마다 전부를 넣었지만, 데몬 파일만 자주 바뀌고 `node.exe`가 90MB라서 나눈다.

  ```
  %LOCALAPPDATA%\krill\
    daemon\
      current.json                 {"runtime","app","previous"?,"stopped"?}
      runtime\<id>\                node.exe, launcher.mjs, bin\(호스트, conpty), 고지 파일
      app\<id>\daemon.mjs
      daemon.log, daemon.log.1     각각 1MB까지
    daemon-data\                   등록 정보와 터미널 기록(D2 그대로)
  ```

- **버전은 파일 해시로 구분한다.** `app`의 id는 `daemon.mjs` SHA-256의 앞 12자리다. krill 앱에 든 것과 돌고 있는 것이 다르면 "업데이트 있음"으로 본다.
- **업데이트는 단추로 시작한다.** 설정의 기기 줄에 보이고, 저절로 올리지 않는다.
- **원격 업데이트는 데몬 파일만 바꾼다.** Node, 호스트, launcher는 설치 명령을 다시 실행해 바꾼다. 켜져 있는 호스트는 터미널이 하나도 없어 스스로 끝날 때까지 그대로 쓴다.
- **launcher가 죽으면:** 데몬도 닫히고, 예약 작업의 1분 반복 트리거가 다시 켠다(Task 1에서 2초~1분 안에 되살아나 같은 셸에 붙는 것을 확인). 켜져 있을 때는 `IgnoreNew`라 아무 일도 없다. `conhost`가 늘 종료 코드 0을 돌려줘 작업 스케줄러의 "실패하면 다시 시작"은 쓸 수 없다. t3code와 같은 방식이다.
- **권한:** 데몬 업데이트는 등록된 토큰이 있어야 한다. 토큰을 가진 쪽은 이미 터미널에서 무엇이든 실행할 수 있으므로 권한이 늘지 않는다. 폰에서는 할 수 없다(로컬 창 전용 API).

---

### Task 1: 자동 시작 시험

예약 작업이 안 되면 뒤의 구조가 바뀌므로 먼저 확인한다.

**Files:**
- Create: `.superpowers/sdd/`의 버리는 스크립트(커밋하지 않음)
- Modify: `docs/superpowers/specs/2026-12-19-krill-daemon-design.md`(6절)

- [x] **Step 1:** 파일서버에 `krill-daemon-probe` 작업을 XML로 등록한다. `LogonTrigger`와 `Principal`에 현재 사용자, `LogonType` `InteractiveToken`, `RunLevel` `LeastPrivilege`, `MultipleInstancesPolicy` `IgnoreNew`, `ExecutionTimeLimit` `PT0S`, 배터리에서도 실행. 동작은 `conhost.exe --headless "<node.exe>" "<시험 파일>"`이다. Expected: 관리자 권한 없이 등록된다
- [x] **Step 2:** `schtasks /Run`으로 실행한다. Expected: 창이 뜨지 않고, 시험 파일이 자식 Node와 IPC를 주고받은 기록이 남는다
- [x] **Step 3:** 등록과 실행을 명령한 orca 시험 터미널을 닫는다. Expected: 시험 프로세스가 살아 있다
- [x] **Step 4:** 시험 프로세스에서 호스트와 셸을 띄우고, 시험 프로세스만 끝낸 뒤 다시 실행한다. Expected: 같은 PID의 셸에 다시 붙는다
- [x] **Step 5:** Node 24.24.0 공식 `node.exe`(SHA-256 `48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e`)로 D1 확인 묶음을 돌린다. Expected: 통과. 실패하면 24.11.0을 유지하고 Ruling으로 남긴다
- [x] **Step 6:** 시험 작업과 파일을 지우고, 예약 작업 목록이 시작 전과 같은지 비교한다. Step 1~4가 실패하면 멈추고 시작프로그램 폴더 방식을 사용자에게 묻는다
- [x] **Step 7:** 설계 6절의 폴더 구성과 서명 항목을 위 "정한 것"에 맞게 고친다. 커밋 `docs(daemon): D3 설치 구조와 서명 방침을 정함`

### Task 2: launcher

**Files:**
- Create: `packages/daemon/src/install/current.ts`, `packages/daemon/src/install/launcher.ts`, `packages/daemon/src/install/log-file.ts`
- Modify: `packages/daemon/src/main.ts`, `packages/daemon/src/daemon.ts`, `packages/daemon/scripts/bundle.mjs`
- Test: `packages/daemon/test/launcher.test.ts`

**Interfaces:**
- Produces:
  - `Current = { runtime: string; app: string; previous?: string; stopped?: boolean }`, `readCurrent(root): Current | undefined`, `writeCurrent(root, c: Current): void`(임시 파일에 쓰고 이름 바꾸기). id는 `/^[0-9a-z.-]{1,40}$/`만 받는다
  - `runLauncher(opts: { root: string; dataDir: string; healthyMs?: number; pollMs?: number; backoffMs?: number[]; args?: string[] }): Promise<void>`. `stopped`가 되면 끝난다
  - 데몬과 launcher 사이 IPC: 데몬 → `{type: 'ready'}`(호스트에 붙고 포트를 연 뒤), launcher → `{type: 'stop'}`. 데몬은 IPC가 끊겨도 스스로 닫는다
  - 묶음 산출물 `out/app/launcher.mjs`

- [x] **Step 1: 실패하는 시험.** 가짜 `daemon.mjs`(시작 기록을 파일에 남기는 몇 줄)를 실제 Node 프로세스로 띄운다. `healthyMs`, `pollMs`, `backoffMs`는 짧게 준다.

```ts
test('데몬이 죽으면 다시 켠다')                      // starts: ['a', 'a']
test('current.json이 바뀌면 멈추라고 한 뒤 새 버전을 켠다') // ['a', 'a 정상 종료', 'b']
test('새 버전이 ready를 보내기 전에 죽으면 앞 버전으로 되돌린다')
  // current.app === 'a', previous === undefined, starts의 마지막 'a'
test('새 버전이 제한 시간 안에 ready를 보내지 않으면 되돌린다')
test('되돌릴 버전이 없으면 간격을 늘리며 계속 다시 켠다')
test('한 번 ready를 보낸 버전은 나중에 죽어도 되돌리지 않는다')
test('current.json이 깨지면 지금 데몬을 그대로 둔다')
test('stopped가 되면 데몬을 닫고 끝난다')
test('launcher가 강제로 끝나면 데몬도 스스로 닫는다')
test('기록 파일은 1MB를 넘으면 하나만 남기고 새로 쓴다')
```

- [x] **Step 2:** 실행해 실패를 확인한다. Expected: `runLauncher` 없음
- [x] **Step 3:** 구현한다. `current.json`은 `pollMs`(기본 2초)마다 읽는다. 정상 종료는 IPC `stop` 뒤 10초까지 기다리고, 그 뒤에는 자기가 띄운 `ChildProcess`만 `kill()`한다. `healthyMs` 기본값은 30초다. launcher는 Node 내장 모듈만 쓴다
- [x] **Step 4:** `daemon.ts`의 첫 시작이 실패하면 `closing = true`로 두어 포트 없는 데몬이 남지 않게 한다(D2에서 미룬 것). 시험 `첫 시작 도중 호스트를 잃으면 프로세스가 끝난다`를 먼저 쓴다
- [x] **Step 5:** 시험 통과, `pnpm check`, 커밋 `feat(daemon): 데몬을 지켜보고 되돌리는 launcher`

### Task 3: 데몬이 새 버전을 받기

**Files:**
- Create: `packages/daemon/src/install/update.ts`
- Modify: `packages/daemon/src/daemon.ts`, `packages/daemon/src/connection.ts`, `packages/daemon/src/protocol.ts`, `packages/daemon/src/main.ts`
- Test: `packages/daemon/test/update.test.ts`, `packages/daemon/test/main.test.ts`

**Interfaces:**
- Consumes: Task 2의 `readCurrent`, `writeCurrent`
- Produces:
  - `hello`에 `app?: string` 추가. launcher가 띄운 데몬만 보낸다. 없으면 원격 업데이트를 할 수 없는 데몬이다
  - `POST /v1/update`: `Authorization: Bearer`, 본문은 `daemon.mjs` 그대로(최대 8MiB), 헤더 `x-krill-sha256`. 응답은 202(받음), 200(이미 그 버전), 400(해시가 다름), 401, 403(Origin 있음), 409(launcher 없이 떴거나 앞 업데이트가 진행 중), 413
  - `installApp(root: string, data: Buffer, sha256: string): string`(id). `app\<id>.tmp`에 쓰고 해시를 다시 읽어 확인한 뒤 이름을 바꾼다

- [x] **Step 1: 실패하는 시험**

```ts
test('받은 파일을 새 폴더에 두고 current를 바꾼다')      // previous는 옛 app
test('해시가 다르면 400이고 current와 app 폴더가 그대로다')
test('보내다 끊기면 아무것도 바뀌지 않고 다시 보낼 수 있다')
test('토큰이 없거나 Origin이 있으면 거절한다')           // 401, 403
test('8MiB를 넘으면 413이다')
test('launcher 없이 뜬 데몬은 409이고 hello에 app이 없다')
test('지금 버전과 앞 버전만 남기고 옛 app 폴더를 지운다')   // 지우지 못하면 넘어간다
test('tailscale serve가 실패하면 간격을 두고 다시 시도한다') // 가짜 exec: 실패 2번 뒤 성공
```

- [x] **Step 2:** 실패를 확인하고 구현한다. tailscale 재시도 간격은 5초, 15초, 그 뒤 60초마다이며 성공하면 멈춘다. 포트를 다른 곳에 쓰고 있는 경우는 다시 시도하지 않는다
- [x] **Step 3: 실제 묶음으로 확인하는 시험** `실제 데몬을 올려도 같은 셸이 이어진다`: launcher로 데몬 A를 띄우고 셸에서 출력을 계속 낸다. 내용만 다른 데몬 B를 `/v1/update`로 보낸다. 다시 붙어 셸 PID가 같고, 번호가 빠지지 않고, `hello.app`이 B인지 확인한다. 이어서 시작하자마자 끝나는 파일을 보내고, B로 돌아와 같은 셸이 이어지는지 확인한다
- [x] **Step 4:** `pnpm check`, 커밋 `feat(daemon): 연결한 krill에서 새 버전을 받음`

### Task 4: 설치, 제거, 설치 묶음

**Files:**
- Create: `packages/daemon/src/install/install.ts`, `packages/daemon/src/install/task-xml.ts`, `packages/daemon/scripts/pack-install.mjs`
- Modify: `packages/daemon/src/main.ts`, `packages/daemon/scripts/pack-check.mjs`(내려받기와 해시 확인을 함께 쓰도록 뺀다), `packages/daemon/NOTICE.md`
- Test: `packages/daemon/test/install.test.ts`

**Interfaces:**
- Consumes: Task 2의 `Current`, Task 3의 `installApp`
- Produces:
  - 명령 `install`, `uninstall [--data]`, `status`. `install`은 끝나면 등록 코드를 만드는 `pair` 명령을 안내한다
  - `taskXml(opts: { userId: string; conhost: string; node: string; launcher: string; root: string }): string`
  - `pack-install.mjs <호스트>` → `out/krill-daemon-win-x64.zip`과 `manifest.json`(파일별 SHA-256)

- [x] **Step 1: 실패하는 시험.** 파일 작업은 임시 폴더에서, `schtasks`는 가짜 실행기로 한다.

```ts
test('예약 작업 XML은 이 사용자로 로그인할 때와 1분마다 창 없이 launcher를 켠다')
test('경로의 공백·한글·&가 XML에서 깨지지 않는다')          // 다시 읽어 원래 경로와 비교
test('묶음의 파일 해시가 manifest와 다르면 아무것도 바꾸지 않는다')
test('호스트 해시가 정해 둔 값과 다르면 멈춘다')
test('두 번 설치해도 등록 정보와 터미널 기록이 그대로다')
test('켜진 채로 다시 설치하면 current만 바꾸고 launcher가 이어받는다')
test('uninstall은 작업과 daemon 폴더를 지우고 자료는 남긴다')  // --data면 자료도
test('이름이 같은 다른 예약 작업은 덮어쓰지 않는다')
```

- [x] **Step 2:** 실패를 확인하고 구현한다. XML은 UTF-16LE와 BOM으로 쓰고 `schtasks /Create /TN krill-daemon /XML <파일> /F`로 등록한 뒤 `/Run`한다. 작업의 동작은 고른 runtime 폴더의 `node.exe`와 `launcher.mjs`를 가리킨다. `uninstall`은 `stopped`를 쓰고 launcher가 끝난 뒤 지우며, `tailscale serve`의 47810이 이 데몬을 가리킬 때만 그 항목을 끈다. 터미널이 남아 있으면 몇 개가 끝나는지 알리고 `--yes`를 요구한다
- [x] **Step 3:** t3code의 작업 XML을 참고했으므로 `NOTICE.md`에 출처(MIT, `c567c1a`)를 적는다. 설치 묶음에 orca, Node.js, ConPTY 고지를 넣는다
- [x] **Step 4:** `pnpm check`, 커밋 `feat(daemon): 설치·제거 명령과 설치 묶음`

### Task 5: krill 앱에서 업데이트

**Files:**
- Modify: `apps/desktop/scripts/build.mjs`, `apps/desktop/electron-builder.yml`, `apps/desktop/src/main.ts`, `packages/server/src/index.ts`, `packages/server/src/daemon-connection.ts`, `packages/server/src/daemon-links.ts`, `packages/server/src/daemon-routes.ts`, `packages/server/src/hosts-service.ts`, `packages/protocol/src/hosts.ts`, `packages/protocol/src/errors.ts`, `apps/web/src/api/client.ts`, `apps/web/src/api/mock.ts`, `apps/web/src/settings/DaemonLink.tsx`, `apps/web/src/i18n/{ko,en}.ts`
- Test: `packages/server/test/daemon-update.test.ts`, `packages/server/test/fake-daemon.ts`, `apps/web/test/daemon-link.test.tsx`

**Interfaces:**
- Consumes: Task 3의 `hello.app`과 `POST /v1/update`
- Produces:
  - `KrillServerOptions.daemonFile?: string`(앱에 든 `daemon.mjs` 경로). 없으면 업데이트를 보이지 않는다
  - `HostSummary.daemon.update?: 'available' | 'updating' | 'manual'`. `manual`은 `hello.app`이 없어 파일서버에서 설치해야 하는 데몬이다
  - `POST /api/v1/hosts/:id/daemon/update` → 202. 오류 코드 `daemon_update_failed`. 로컬 창에서만 된다

- [x] **Step 1: 실패하는 시험**

```ts
// server
test('앱에 든 것과 다른 버전이면 업데이트가 있다고 알린다')   // 같으면 update 없음
test('업데이트하면 파일과 해시를 보내고, 새 버전으로 다시 붙으면 끝난다')
test('앞 버전으로 되돌아왔으면 실패로 알린다')             // 60초 안에 새 app이 안 보이면 실패
test('업데이트 중에도 보던 터미널은 닫히지 않는다')
test('등록한 폰에서는 업데이트할 수 없다')                // 403
// web
test('업데이트 단추를 누르면 진행을 보이고 끝나면 사라진다')
test('실패하면 이유와 다시 시도할 단추를 보인다')
test('설치가 필요한 데몬은 방법을 알린다')
```

- [x] **Step 2:** 실패를 확인하고 구현한다. 단추 옆 설명은 "열어 둔 터미널은 계속 실행돼요."이다
- [x] **Step 3:** 1440×900과 390×844에서 화면을 확인한다. `pnpm check`와 모의 e2e를 돌리고 커밋 `feat(daemon): krill에서 데몬 업데이트`

### Task 6: 파일서버 설치와 실제 확인

**Files:**
- Create: `docs/analysis/NN-d3-daemon-install.md`(병합할 때 비어 있는 다음 번호)
- Modify: `docs/analysis/README.md`, 설계 8절

- [x] **Step 1:** 지금 켜진 데몬(`daemon\dev`)에 열린 터미널이 있는지 본다. 있으면 멈추고 사용자에게 묻는다. 없으면 실행 파일 경로와 명령을 확인해 그 프로세스만 끝낸다
- [x] **Step 2:** 설치 묶음을 테일넷으로 옮겨 해시를 확인하고 `install`을 실행한다. Expected: 데몬이 켜지고, 전에 등록한 krill이 다시 등록하지 않아도 붙는다
- [x] **Step 3: 끝나는 조건.** 터미널에서 번호를 계속 출력하는 프로그램과 `claude`를 켜 둔 채 맥북 krill에서 업데이트한다. Expected: 같은 PID로 계속 돌고, 번호가 빠지지 않고, 화면이 다시 이어진다. 끊긴 시간을 잰다
- [x] **Step 4:** 시작하지 못하는 시험 버전을 보낸다. Expected: 앞 버전으로 돌아오고 화면에 실패를 알린다
- [x] **Step 5:** 데몬만 강제로 끝낸다. Expected: 저절로 다시 켜지고 터미널이 이어진다. launcher를 끝낸 뒤 `schtasks /Run`으로 다시 켠다. Expected: 같다
- [x] **Step 6:** 모든 터미널을 닫고 launcher, 데몬, 호스트의 메모리와 남은 프로세스를 본다. `daemon\dev` 폴더를 지운다(지우기 전에 목록을 출력한다)
- [x] **Step 7:** 결과 문서를 쓰고 커밋한다. 재부팅 확인은 "사용자가 재부팅할 때 확인"으로 남기고, 볼 것(데몬이 켜짐, 맥북이 붙음, 옛 터미널이 끝난 기록으로 보임)을 적는다
- [ ] **Step 8:** 사용자에게 묻는다: 푸시와 PR, 맥북 앱 설치, 설치 묶음을 GitHub Release에 올릴지

## 이 계획에서 하지 않는 것

자동 업데이트, 되살린 터미널의 명령 다시 실행, ARM64와 Windows 10 확인, WSL·Git Bash 셸, 직접 빌드한 호스트의 서명, 저장소 라이선스, macOS·Linux 배포
