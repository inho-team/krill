# krill 브라우저 3단계(제어권과 로그인) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사용자가 에이전트 공간을 가져와 직접 조작하고 돌려주며, 승인한 사이트의 로그인만 그 공간에 복사되고, 내 로그인은 krill을 껐다 켜도 남는다.

**Architecture:** 제어 상태는 서버의 `BrowserAgents`만 바꾼다. 바뀔 때마다 실행의 중단 신호를 이유와 함께 보내므로 진행 중인 동작과 남은 동작이 모두 멈춘다. Electron 쪽(`BrowserHost`)은 공간의 조작 주체에 따라 페이지를 krill 창에 놓거나 투명 창으로 되돌리고, 로그인 복사와 암호화 저장을 맡는다.

**Tech Stack:** TypeScript, Electron 45.8.2(`WebContentsView`, `safeStorage` 비동기 API), hono, zod, tldts(등록 도메인 계산), vitest, Playwright(Electron)

**Spec:** [krill 브라우저 설계](../specs/2026-12-19-krill-browser-design.md) 4.1, 4.2, 6.1, 6.4, 7, 8, 9절. 근거: [0단계](../../analysis/26-browser-probe.md), [2단계](../../analysis/29-browser-agent.md)

## Global Constraints

- 에이전트 동작과 읽기는 `agent`에서만 된다. `waiting`과 `user`에서는 페이지의 주소와 제목도 에이전트에게 주지 않는다.
- 돌려주기와 승인은 krill 화면(세션 토큰)에서만 된다. 명령 토큰의 경로와 외부 포트에는 없다.
- 제어권이 바뀐 실행은 다시 살아나지 않는다. 돌려받은 뒤에는 새 실행으로 시작하고 이전 요소 번호는 모두 `stale_ref`다.
- 로그인 복사 범위는 등록 도메인 하나(`app.example.co.kr` → `example.co.kr`). `co.kr` 같은 공용 접미사는 거절한다. `localhost`와 IP는 그대로 쓴다.
- 승인은 요청마다 새로 받는다. 항상 허용은 없다. 공간의 로그인은 사용자가 고를 때만 내 저장소로 간다.
- 로그인 값(쿠키, localStorage)은 로그, 오류, 화면, 기록에 남기지 않는다.
- 종료 코드 3: 사용자가 제어 중이거나 승인을 기다림.
- 키체인은 설치한 앱에서만 쓴다. 시험과 개발 실행은 쓰지 않는다.
- 문구는 한국어와 영어를 모두 둔다.

## Review Focus

1. 끌기나 누르기 도중에 가져옴: 버튼이 눌린 채 남거나 놓기·클릭이 뒤늦게 일어나지 않아야 한다. → Task 1
2. 돌려주지 않은 채 krill 화면을 다시 읽거나 탭을 닫음: 공간은 `user`로 남고 다시 열면 이어서 조작할 수 있어야 한다. → Task 3
3. 사용자가 조작하는 동안 경고 창·드롭다운·파일 선택·로그인 팝업: 일반 브라우저처럼 떠야 한다. → Task 3
4. 승인 카드를 보는 동안 에이전트가 요청을 바꿈: 본 것과 다른 요청이 승인되지 않아야 한다. → Task 2
5. 키체인 확인 창에 답하지 않거나 거절함: krill이 멈추지 않고, 저장한 로그인 파일을 덮어쓰지 않아야 한다. → Task 5

## 공용 이름

```ts
// packages/protocol
type BrowserAsk = { id: string } & (
  | { kind: 'handoff'; reason: string }
  | { kind: 'login'; site: string }
  | { kind: 'permission'; site: string; what: string[] })
type BrowserSpaceView = { …; state: 'agent' | 'waiting' | 'user' | 'interrupted'; ask?: BrowserAsk; kept?: true }
type BrowserPage = { …; site?: string }          // 사용자가 조작하는 공간의 페이지에만
type BrowserSnapshot = { …; login?: 'locked' | 'off' }
CliBrowserWait = { space; answer?: { kind: 'handoff' | 'login' | 'permission'; site?: string; empty?: boolean } }
// packages/browser
ActionErrorCode += 'user_in_control' | 'waiting_approval' | 'denied'
PageDriver.control(user: boolean): Promise<void>   // 돌려받으면 번호도 버린다
PageDriver.attach(cdp, { onDialog? })              // 사용자가 조작할 때 뜬 경고 창에 답하는 곳
// packages/server BrowserHost
control(spaceId: string, who: BrowserOwner): void
message(pageId: string, d: { type: string; message: string }): Promise<boolean>
copyLogin(from: string, to: string, site: string): Promise<number>   // 옮긴 항목 수
BrowserHostEvents.permission(pageId, site, what): Promise<boolean>
BrowserHostEvents.login(state: 'ready' | 'locked' | 'off'): void
// packages/server BrowserAgents
take(id) · giveBack(id, saveSite?) · answer(id, askId, allow)          // 화면
handoff(id, reason) · login(id, site) · wait(id, ms, signal) · keep(id)  // 명령
```

### Task 1: PageDriver의 제어 전환

**Files:** Modify `packages/browser/src/{page,in-page,errors}.ts`; Test `packages/browser/test/control.test.ts`(가짜 CDP)

- [ ] 실패하는 시험: `멈춘 뒤에는 CDP 명령을 하나도 보내지 않는다`(대기 뒤 이어지는 명령도), `중단 이유가 ActionError면 그대로 던진다`, `누른 채 멈추면 화면 밖에서 놓는다`(`mouseReleased`의 x, y가 음수), `돌려받으면 예전 번호는 stale_ref`, `사용자가 조작할 때는 파일 선택 가로채기와 보호를 끄고 경고 창을 onDialog로 넘긴다`
- [ ] `pnpm --filter @krill/browser test` → 새 시험만 실패
- [ ] 구현. 보호 코드(`GUARD`)는 실행마다 임의로 정한 이름의 이벤트로 켜고 끈다. 페이지는 그 이름을 알 수 없다.
- [ ] 시험 통과 → 커밋 `browser(page): 제어권이 바뀌면 입력을 멈추고 보호를 푼다`

### Task 2: 서버의 제어 상태와 경로

**Files:** Modify `packages/protocol/src/{browser,browser-agent,errors}.ts`, `packages/server/src/{browser,browser-agent,browser-routes,browser-cli-routes,browser-url,index}.ts`; Create `packages/server/src/browser-site.ts`; Test `packages/server/test/{browser-control,browser-site,browser-cli,browser-routes}.test.ts`

- [ ] 실패하는 시험: 4.1절 표의 모든 전이, 실행 중 가져오기(진행 중 동작이 `user_in_control`로 끝나고 같은 실행의 다음 동작도 거절, 돌려준 뒤에도 그 실행은 거절), `waiting`의 동작·읽기는 `waiting_approval`, 거절은 다음 명령에 `denied`로 한 번만, 본 요청과 다른 `askId`는 거절, 공용 접미사 거절, 승인 때만 `copyLogin`, 돌려줄 때 고른 사이트가 열린 페이지의 사이트가 아니면 거절, `user`·`waiting`은 쉬지 않음, `keep` 뒤 에이전트 명령은 `space_closed`, 명령 토큰으로 `take`·`return`·`answer` 거절, 에이전트 명령은 사용자 탭에 닿지 않음
- [ ] 실패 확인 → 구현 → 통과 → 커밋 `browser(server): 제어 상태와 승인`

### Task 3: Electron에서 가져온 공간 보여 주기

**Files:** Modify `apps/desktop/src/browser-host.ts`; Test `apps/desktop/test/browser-control.test.ts`, `apps/desktop/test/site.ts`

- [ ] 실패하는 시험(빌드한 앱): 연속 클릭 스크립트 실행 중에 가져오면 이후 페이지의 입력 수가 늘지 않음, 가져온 페이지가 krill 창에 놓이고 실제 입력이 들어감, 경고 창이 사용자에게 뜸, 사용자가 누르면 팝업이 같은 공간에 열림, 돌려주면 1280×800으로 되돌아가 에이전트가 이어서 조작함, 에이전트 상태의 페이지는 놓이지 않음, 위치 권한 요청이 `waiting`이 됨
- [ ] 실패 확인 → 구현 → 통과 → 커밋 `browser(desktop): 가져온 공간을 krill 창에서 조작`

### Task 4: 로그인 복사

**Files:** Create `apps/desktop/src/browser-login.ts`; Modify `apps/desktop/src/browser-host.ts`; Test `apps/desktop/test/browser-login.test.ts`

- [ ] 실패하는 시험: 두 사이트(`127.0.0.1`, `localhost`)에 로그인한 내 탭에서 하나만 승인하면 그 공간에만 쿠키(`httpOnly` 포함)와 localStorage가 있고 다른 사이트와 다른 공간에는 없음, 공간에서 바꾼 쿠키가 내 탭에 오지 않음, 돌려줄 때 고르면 내 탭에 저장됨, 복사 중 사이트로 요청이 가지 않음
- [ ] 실패 확인 → 구현 → 통과 → 커밋 `browser(desktop): 승인한 사이트의 로그인만 복사`

### Task 5: 내 로그인 저장

**Files:** Modify `apps/desktop/src/{browser-login,browser-host,main}.ts`; Test `apps/desktop/test/{login-store,browser-login}.test.ts`

- [ ] 실패하는 시험: 앱을 껐다 켜도 로그인이 남음(쿠키, localStorage), 파일에 값이 평문으로 없고 권한이 600, 키가 늦게 열리면 로그인 없이 먼저 열고 `locked`를 알림, 키가 거절되면 `off`이고 파일이 그대로 남음, 시험·개발 실행은 키체인을 부르지 않음
- [ ] 실패 확인 → 구현 → 통과 → 커밋 `browser(desktop): 내 로그인을 키체인 키로 암호화해 저장`

### Task 6: 명령과 스킬

**Files:** Modify `packages/cli/src/{browser,browser-script,run}.ts`, `packages/cli/src/skills/krill-browser.md`, `packages/cli/stubs/krill-browser/SKILL.md`; Test `packages/cli/test/{browser,skills}.test.ts`

- [ ] 실패하는 시험: `login`·`handoff`는 요청한 뒤 3, `wait`는 허용·돌려줌 0, 시간이 지나면 3, 거절 1(`denied`), `create --login`, `finish --keep`, 실행 중 제어권이 바뀌면 3과 끝난 동작 수
- [ ] 실패 확인 → 구현 → 통과 → 커밋 `cli(browser): login, handoff, wait, --keep`

### Task 7: 화면

**Files:** Modify `apps/web/src/browser/{SpacePane,SpaceList,BrowserPane}.tsx`, `apps/web/src/api/{client,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`, 알림 위치; Create `apps/web/src/browser/{AskCard,usePlacedPage}.ts(x)`; Test `apps/web/test/browser-space.test.tsx`

- [ ] 실패하는 시험: `[가져오기]`와 `[서하에게 돌려주기]`, 보기만 할 때 페이지를 누르면 안내, 가져온 페이지를 놓고 메뉴가 겹치면 정지 화면, 팝업이 열리면 그 페이지로 옮김, 승인 카드(사이트·공간·팀원·티켓·뜻, `이번만 허용`/`거절`), 로그인 저장 선택은 꺼진 채 시작, 목록의 상태 배지, 내 탭의 로그인 잠김 안내
- [ ] 실패 확인 → 구현 → 통과. 알림이 페이지 뒤에 가려지는 1단계 문제도 함께 고친다 → 커밋 `browser(web): 가져오기·돌려주기와 승인 카드`

### Task 8: 전체 확인과 문서

- [ ] `pnpm check`와 실제 앱 시험, 화면 캡처 확인(캡처는 커밋하지 않음), 설계 4.1·7.1·7.4·9절과 결과 문서 갱신
