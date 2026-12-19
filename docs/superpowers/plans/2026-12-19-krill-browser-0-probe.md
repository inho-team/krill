# krill 브라우저 0단계(시험) 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** krill 브라우저를 만들기 전에 Google 로그인을 포함한 여섯 가지 불확실한 점을 실제 Electron으로 확인한다.

**Architecture:** krill 앱과 분리된 작은 Electron 프로그램을 `spikes/browser-probe/`에 만든다. 로컬 시험 페이지로 자동 확인하고, 로그인만 사용자가 직접 한다. 시험 코드는 제품에 옮기지 않고, 결과 문서와 설계 수정만 다음 단계로 가져간다.

**Tech Stack:** Electron 45.8.2(`apps/desktop`의 것), Node 24, `node:assert`, CDP(`webContents.debugger`).

**Spec:** `docs/superpowers/specs/2026-12-19-krill-browser-design.md` 9절

## Global Constraints

- 별도 worktree와 브랜치 `browser-0-probe`에서 작업한다. 공유 체크아웃의 브랜치는 바꾸지 않는다.
- 제품 코드(`apps/`, `packages/`)와 잠금 파일을 바꾸지 않는다. 새 의존성을 저장소에 넣지 않는다.
- `userData`는 매번 `mkdtemp`로 만든 `krill-browser-probe-*`만 쓴다. 설치된 krill과 orca의 데이터를 읽지 않는다.
- 지울 때는 경로를 출력하고, 임시 폴더 안에 있으며 이름이 `krill-browser-probe-`로 시작할 때만 지운다.
- 원격 디버깅 포트를 열지 않는다. User-Agent를 Chrome처럼 꾸미지 않는다.
- 쿠키 값, 계정, 이메일, 전체 주소, 로그인 화면 캡처를 로그·문서·커밋에 남기지 않는다. 쿠키는 개수만, 주소는 호스트만 적는다.
- 프로세스는 시험이 띄운 PID만 끝낸다. 주석과 문서는 한국어로 쓴다.

## Review Focus

- 창이 없을 때만 화면 캡처가 끝나지 않음 → 5초 제한을 두고 실패로 기록한다(Task 1).
- 다른 프로세스의 iframe에서 노드 번호가 겹침 → 번호가 같아도 각 프레임의 버튼이 눌려야 한다(Task 2).
- 읽은 뒤 페이지가 바뀜 → 예전 번호로 누르면 `stale_ref`이고 클릭 수는 0이다(Task 2).
- Google 첫 화면은 열리지만 비밀번호나 2단계 인증 뒤에 거절됨 → 로그인된 화면까지 가야 통과다(Task 4).
- 복사한 로그인이 처음에는 되다가 곧 풀림 → 새로고침과 10분 뒤에 다시 확인하고, 원래 탭의 로그인이 유지되는지도 본다(Task 4).

## 파일

| 파일 | 역할 |
| --- | --- |
| `spikes/browser-probe/harness.mjs` | 임시 데이터 폴더, 페이지 생성, CDP, 결과 출력 |
| `spikes/browser-probe/fixtures.mjs` | 로컬 시험 페이지 서버 두 개(다른 출처) |
| `spikes/browser-probe/q1-background.mjs` | 숨은 페이지 동작과 메모리 |
| `spikes/browser-probe/q2-snapshot.mjs` | 페이지 읽기, 요소 번호, `evaluate` |
| `spikes/browser-probe/q4-login.mjs` | 로그인과 복사 |
| `spikes/browser-probe/q5-encryption.sh` | 쿠키 암호화와 adhoc 재서명 |
| `docs/analysis/18-browser-probe.md` | 결과(번호가 이미 쓰였으면 다음 번호) |

모든 `.mjs` 시험은 `pnpm --filter @krill/desktop exec electron "$PWD/spikes/browser-probe/<파일>"`로 실행한다. 항목마다 `PASS|FAIL|INFO <이름> <측정값>` 한 줄을 출력하고, `FAIL`이 있으면 종료 코드 1로 끝난다.

---

### Task 1: 숨은 페이지와 메모리

**Files:** Create `harness.mjs`, `fixtures.mjs`, `q1-background.mjs`

**Interfaces — Produces:**
- `startProbe(): Promise<{ dataDir: string; cleanup(): Promise<void> }>`
- `openPage(opts: { partition: string; host: 'none' | 'hidden-window' | 'window'; url: string }): Promise<ProbePage>`
- `ProbePage = { view: WebContentsView; cdp(method: string, params?: object, sessionId?: string): Promise<any>; close(): Promise<void> }`. `cdp`는 5초가 지나면 실패한다.
- `check(name: string, ok: boolean, info?: string): void`
- `startFixtures(): Promise<{ a: string; b: string; hits(id: string): number; close(): Promise<void> }>`. `a`와 `b`는 `127.0.0.1`과 `localhost`의 서로 다른 포트다.

- [ ] **Step 1: 시험을 쓴다.** `host`마다 아래를 확인한다.

```js
check(`${host}: 클릭`, fixtures.hits('save') === 1)
check(`${host}: 접근성 트리`, axNodes.some((n) => n.name?.value === '저장'))
check(`${host}: 화면 캡처`, pngSize.width > 0 && pngSize.height > 0)
check(`${host}: 화면 전송`, frames >= 5) // 움직이는 시험 페이지, 5초
check(`${host}: 포커스 유지`, focusedBefore === focusedAfter)
```

- [ ] **Step 2: 수명 시험을 쓴다.** `window`에 붙인 페이지를 숨은 창으로 옮기고 원래 창을 닫는다. 양식에 넣은 값이 남아 있고 클릭이 되어야 한다. `close()` 뒤 5초 안에 그 페이지의 렌더러 PID가 `app.getAppMetrics()`에서 사라져야 한다.
- [ ] **Step 3: 하네스와 시험 페이지를 만들고 실행한다.** 기대: `none`이나 `hidden-window` 가운데 하나 이상이 전부 `PASS`.
- [ ] **Step 4: 메모리를 잰다.** 페이지 0개, 공간 1개, 공간 4개(공간마다 별도 partition, 페이지 1개)에서 30초 뒤 전체 프로세스의 `memory.workingSetSize` 합을 3번 재고 중앙값을 `INFO`로 낸다.
- [ ] **Step 5: 커밋한다.** `spike(browser): 숨은 페이지와 메모리 시험`

### Task 2: 페이지 읽기와 `evaluate`

**Files:** Create `q2-snapshot.mjs`; Modify `fixtures.mjs`

**Interfaces — Consumes:** Task 1의 `openPage`, `check`, `startFixtures`

**Produces:**
- `snapshot(page): Promise<{ text: string; refs: Map<number, Ref> }>`
- `Ref = { sessionId?: string; frameId: string; loaderId: string; backendNodeId: number; role: string; name: string }`
- `clickRef(page, ref: Ref): Promise<void>`. 문서나 노드가 없으면 `code: 'stale_ref'`로 실패한다.

- [ ] **Step 1: 시험 페이지를 더한다.** 같은 출처 iframe, 다른 출처 iframe, 열린 shadow DOM, 이름이 같은 버튼 두 개, 비밀번호 칸(값 `secret-probe`), 화면 밖 버튼, 조작 요소 1,000개 페이지.
- [ ] **Step 2: 읽기 시험을 쓴다.**

```js
for (const id of ['top', 'same-frame', 'cross-frame', 'shadow', 'dup-1', 'dup-2', 'below-fold']) {
  await clickRef(page, refFor(id))
  check(`클릭 ${id}`, fixtures.hits(id) === 1)
}
check('두 번 읽어도 같음', first.text === second.text)
check('비밀번호 가림', !first.text.includes('secret-probe'))
check('1,000개 찾음', big.refs.size === 1000)
check('1,000개 1초 이내', medianMs < 1000) // 5번의 중앙값
check('바뀐 문서', staleError.code === 'stale_ref' && fixtures.hits('after-reload') === 0)
```

- [ ] **Step 3: `Accessibility.getFullAXTree`와 `Target.setAutoAttach`(`flatten: true`)로 구현하고 실행한다.** 실패한 항목은 고치지 못한 이유와 함께 `FAIL`로 남긴다.
- [ ] **Step 4: 읽기 전용 `evaluate`를 시험한다.** `Runtime.evaluate`에 `throwOnSideEffect: true`를 준다.
  - 거절되어야 함: `setTimeout(() => {}, 0)`, `document.addEventListener('input', () => {})`, `fetch('/hit')`, `document.title = 'x'`, `localStorage.setItem('x', '1')`
  - 되어야 함: `document.title`, `document.querySelectorAll('button').length`, `[...document.querySelectorAll('button')].map((b) => b.textContent)`, `getComputedStyle(document.body).color`
  - 거절된 코드는 실제로도 아무 변화가 없었는지 페이지 상태와 서버 요청 수로 확인한다.
- [ ] **Step 5: 커밋한다.** `spike(browser): 페이지 읽기와 읽기 전용 평가 시험`

### Task 3: 에이전트 세션 구분

**Files:** 없음(결과는 Task 6에서 기록)

- [ ] **Step 1:** 시험용 워크트리에 Claude와 Codex 세션을 하나씩 만든다. 터미널에서 띄운 경우와 krill 에이전트 탭에서 띄운 경우를 나눈다.
- [ ] **Step 2:** 각 에이전트가 `env | cut -d= -f1 | grep '^ORCA_' | sort`를 실행하게 한다. 값은 출력하지 않는다.
- [ ] **Step 3:** 세션을 가리키는 변수가 있으면 krill이 아는 `sessionId` 또는 `terminalId`와 같은지 `일치/불일치`만 기록한다.
- [ ] **Step 4:** 만든 세션과 워크트리만 지운다. 지우기 전에 대상을 출력하고 시험 경로인지 확인한다.

### Task 4: Google과 다른 사이트 로그인(사용자 참여)

**Files:** Create `q4-login.mjs`

**Interfaces — Consumes:** `startProbe`, `openPage`

**Produces:** `copyLogin(from: Session, to: Session, site: string): Promise<{ cookies: number; localStorage: number }>`

- [ ] **Step 1: `copyLogin`을 로컬 시험 페이지로 확인한다.** 사이트 두 개에 로그인한 뒤 하나만 복사한다. 복사한 사이트는 로그인 상태이고 다른 사이트의 쿠키는 0개여야 한다. `httpOnly`, `secure`, `sameSite`, 만료 시각, host-only 여부가 원본과 같아야 한다.
- [ ] **Step 2: 로그인 창을 만든다.** 주소 줄, 뒤로, 새로고침, `격리 공간에서 열기` 버튼을 둔다. `window.open`은 같은 저장소의 새 창으로 열고 `opener`를 유지한다. User-Agent는 `기본값`과 `앱 이름만 뺀 값`(Electron 표시는 유지) 두 가지를 고를 수 있다.
- [ ] **Step 3: 사용자에게 직접 로그인을 부탁한다.** 창을 열기 전에 임시 저장소를 쓰고 시험 뒤 지운다는 점을 알린다. 에이전트는 로그인 중 화면을 읽거나 캡처하지 않는다.

| 순서 | 대상 | 통과 기준 |
| --- | --- | --- |
| 1 | Google 직접 로그인 | 비밀번호와 2단계 인증을 거쳐 계정 화면이 열림 |
| 2 | 다른 사이트의 "Google로 로그인" | 팝업이 닫히고 원래 사이트가 로그인됨 |
| 3 | GitHub, 네이버, 카카오 | 로그인된 첫 화면이 열림. 계정이 없거나 원하지 않으면 건너뜀 |

- [ ] **Step 4: 두 User-Agent의 결과를 비교한다.** 하나로 통과하면 나머지는 Google 로그인 화면이 열리는지만 본다. 패스키를 요구하면 다른 인증 방법으로 넘어갈 수 있는지 적는다.
- [ ] **Step 5: 복사를 확인한다.** Google과 통과한 사이트마다 `copyLogin` 뒤 격리 공간에서 로그인 상태인지, 새로고침과 10분 뒤에도 유지되는지, 원래 탭의 로그인이 그대로인지 사용자가 확인한다.
- [ ] **Step 6: 판정한다.** 표 1번이나 2번이 실패하면 거절된 단계와 화면 문구를 적고 멈춘다. 위장으로 우회하지 않고 사용자와 방향을 정한다. 복사만 실패하면 "공간에서 직접 로그인"을 기본으로 바꾸는 안을 결과에 적는다.
- [ ] **Step 7: 임시 저장소를 지우고 커밋한다.** `spike(browser): 로그인과 로그인 복사 시험`

### Task 5: 쿠키 암호화와 adhoc 서명

**Files:** Create `q5-encryption.sh`

- [ ] **Step 1: 사용자에게 알린다.** 키체인에 시험 항목이 생기고 확인 창이 뜰 수 있다고 알리고 동의를 받는다.
- [ ] **Step 2: Electron 앱을 임시 폴더에 복사한다.** 앱 이름과 번들 ID를 `krill-browser-probe`로 바꾸고, 임시 폴더에서만 받은 `@electron/fuses`로 `EnableCookieEncryption`을 켠 뒤 `codesign --force --deep --sign -`로 서명한다.
- [ ] **Step 3: 저장을 확인한다.** 값이 `cookie-probe`인 시험 쿠키를 저장하고 앱을 끈다. 쿠키 DB 파일에 `cookie-probe`가 평문으로 없어야 하고, 다시 켜면 쿠키를 읽어야 한다.
- [ ] **Step 4: 재설치를 흉내 낸다.** 앱 안의 JS 한 줄을 바꿔 다시 adhoc 서명하고 켠다. 키체인 확인 창이 뜨는지와 쿠키가 남는지를 기록한다.
- [ ] **Step 5: 정리하고 커밋한다.** 이름이 정확히 `krill-browser-probe Safe Storage`인 키체인 항목과 임시 폴더만 지운다. `spike(browser): 쿠키 암호화 시험`

### Task 6: 결과와 설계 수정

**Files:** Create `docs/analysis/18-browser-probe.md`; Modify `docs/analysis/README.md`, `docs/superpowers/specs/2026-12-19-krill-browser-design.md`

- [ ] **Step 1: 결과 문서를 쓴다.** 여섯 항목마다 판정, 측정값, 설계에 미치는 영향을 한 표로 적는다. 확인하지 못한 것은 확인하지 못했다고 적는다.
- [ ] **Step 2: 설계를 고친다.** 4.2절(공간 상한), 5.1절(숨은 창), 6.2절(`evaluate`), 7.1절(로그인 복사), 7.4절(암호화, User-Agent), 8절(세션 구분)의 추정을 결과로 바꾼다.
- [ ] **Step 3: 개인정보를 확인한다.** 바뀐 파일에서 이메일, 쿠키 값, 전체 주소, `/Users/`가 없는지 찾는다.
- [ ] **Step 4:** `pnpm check`가 통과하는지 확인하고 커밋한다. `docs(browser): 0단계 시험 결과와 설계 수정`
- [ ] **Step 5: 사용자에게 보고한다.** 1단계를 시작할 수 있는지와 바뀐 설계를 알리고 승인을 받는다.
