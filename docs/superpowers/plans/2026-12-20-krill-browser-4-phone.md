# krill 브라우저 4단계(폰과 Needs you) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 에이전트가 넘긴 로그인을 폰에서 마치고 돌려주면 에이전트가 이어 간다. 답이 필요한 공간은 Needs you 수와 폰 알림으로 알 수 있다.

**Architecture:** 페이지마다 CDP 화면 전송(`Page.startScreencast`)을 하나만 켜고, 보는 화면마다 최신 그림 한 장만 대기시켜 새 WebSocket `/api/v1/browser-ws`로 보낸다. 그림 형식과 글자 입력은 기기 칸과 함께 쓴다. 제어 상태는 여전히 `BrowserAgents`만 바꾸며, 사용자가 조작하는 곳을 맥 창(`user`)과 원격 화면(`remote`)으로 나눈다. 원격이면 페이지는 투명 창에 원격 화면의 크기로 남고, 맥에 운영체제 창을 띄우는 동작은 계속 막는다.

**Tech Stack:** TypeScript, Electron 45.8.2, CDP, hono, zod, ws, React, vitest, Playwright

**Spec:** [krill 브라우저 설계](../specs/2026-12-19-krill-browser-design.md) 5.1, 5.2, 7, 8, 9, 10절. 근거: [3단계](../../analysis/33-browser-control.md)

## Global Constraints

- 화면 전송은 보는 화면이 있을 때만 켠다. 화면마다 최신 그림 한 장만 대기시킨다.
- 폰 입력은 공간이 `user`이고 원격 조작 중일 때만 받는다. 그 밖의 입력은 페이지에 하나도 보내지 않는다.
- 내 탭은 폰에 보내지 않는다. 외부 포트에서는 내 탭의 주소·제목·화면·조작이 모두 거절된다. 로그인 파일 초기화도 없다.
- 기기를 해제하면 화면 전송과 입력을 4401로 바로 끊는다. 명령 토큰으로는 화면을 볼 수 없다.
- 폰에서 이어받으면 폰 크기, 돌려주면 1280×800. 같이 볼 때는 마지막에 조작한 쪽의 크기.
- 원격 조작 중에는 맥에 드롭다운·경고 창·파일 선택·인쇄 창이 뜨지 않고, 소리가 나지 않으며, 클립보드가 바뀌지 않는다.
- 사용자가 적은 글은 로그, 오류, 기록에 남기지 않는다.
- `ExternalAccess.listen(port, origins, gate?)`는 Tailscale과 Cloudflare 포트가 함께 쓰고, `gate`는 WebSocket 업그레이드보다 먼저 돈다. 바꾸지 않는다.
- 폰의 터치 대상은 44px 이상. 문구는 한국어와 영어를 모두 둔다.

## Review Focus

1. 폰에서 누르는 도중 맥에서 가져가거나 폰 연결이 끊김: 눌린 채 남지 않고 이후 입력이 들어가지 않아야 한다. → Task 1, 3
2. 폰 화면이 꺼졌다 켜지거나 연결이 바뀜: 공간은 이어서 조작할 수 있고, 떠 있던 경고 창을 다시 보여 줘야 한다. → Task 3, 5
3. 폰에서 드롭다운·날짜·경고 창을 만남: 폰에서 답할 수 있어야 한다. → Task 1, 5
4. 로그인 팝업이 열렸다 닫힘: 폰에서도 팝업이 앞으로 오고, 닫히면 원래 페이지로 돌아와야 한다. → Task 5
5. 알림을 눌렀을 때 앱이 꺼져 있거나 그사이 공간이 끝남: 켜진 뒤 공간을 열거나, 끝난 공간이면 조용히 첫 화면을 보여야 한다. → Task 6

## 공용 이름

```ts
// packages/protocol/browser-screen.ts
BrowserScreenInput =                                   // 화면 → 서버 (strict)
  | { type: 'size'; width: int 200..2000; height: int 200..2000 }
  | { type: 'touch'; phase: 'begin' | 'move' | 'end'; x: 0..1; y: 0..1 }
  | { type: 'wheel'; x: 0..1; y: 0..1; dx: number; dy: number }   // 페이지 px, ±5000
  | { type: 'text'; text: max 5000 }
  | { type: 'key'; key: DeviceInput의 key }
  | { type: 'answer'; id: string; value: boolean | string | number[] }
type BrowserPrompt = { id: string } & (
  | { kind: 'dialog'; dialog: string; message: string }
  | { kind: 'select'; multiple: boolean; options: { label: string; disabled?: true; selected?: true }[] }
  | { kind: 'input'; input: string; value: string; min?: string; max?: string })
type BrowserScreenMessage =                             // 서버 → 화면 (그림은 기기 프레임 kind 1, 크기 0×0)
  | { type: 'prompt'; prompt: BrowserPrompt | null }
  | { type: 'notice'; code: 'file' }
BrowserSpaceView.remote?: true                          // 사용자가 원격 화면에서 조작 중
BrowserTake = { remote?: boolean }
Alert += { space?: string; ask?: 'handoff' | 'login' | 'permission' }
// packages/browser
type Operator = 'agent' | 'user' | 'remote'
PageDriver.control(who: Operator)
AttachOptions = { who?: Operator; onDialog?; onPick?(p: Pick): Promise<string | number[] | undefined>; onFile?(): void }
type PageInput = { type: 'touch'; phase: 'begin'|'move'|'end'|'cancel'; x; y } | { type: 'wheel'; x; y; dx; dy } | text | key   // px
PageDriver.input(m: PageInput): void                    // remote가 아니면 버린다
// packages/server
BrowserHost.control(spaceId, who: Operator) · BrowserHost.resize(spaceId, size: { width; height })
BrowserAgents.take(id, remote?) · input(pageId, m) · resize(spaceId, size) · prompts(이벤트)
BrowserScreens.attach(pageId, viewer): { input(m); close() }   // 없는 페이지면 BrowserError
/api/v1/browser-ws?page=<페이지 id>                      // 없는 페이지 4404, 해제 4401
```

### Task 1: PageDriver의 원격 조작

**Files:** Modify `packages/browser/src/{page,in-page,index}.ts`; Create `packages/browser/src/remote.ts`; Test `packages/browser/test/remote.test.ts`

- [ ] 실패하는 시험: `원격이 조작할 때는 보호를 켠 채 경고 창만 묻는다`, `원격이 아니면 입력을 보내지 않는다`, `터치·휠·글자·키를 CDP 명령으로 바꾼다`(Enter는 글자 `\r` 포함), `누른 채 넘어가면 touchCancel을 보낸다`, `누르지 않은 move·end는 보내지 않는다`, `고르개를 누르면 묻고 답을 그 문서에 넣는다`(binding → `Runtime.evaluate`의 `contextId`), `원격이 아닐 때 온 고르개 알림은 버린다`, `파일 선택은 onFile로 알린다`
- [ ] `pnpm --filter @krill/browser exec vitest run` → 새 시험만 실패
- [ ] 구현. 고르개 감시는 페이지가 볼 수 없는 따로 떨어진 실행 환경에 넣고 `Runtime.addBinding({ executionContextName })`으로 알린다. `select`와 `date|time|month|week|datetime-local|color`만 본다.
- [ ] 통과 → 커밋 `browser(page): 원격 화면의 입력과 고르개`

### Task 2: 원격 조작 상태

**Files:** Modify `packages/server/src/{browser,browser-agent,browser-routes,external,ws,index}.ts`, `packages/protocol/src/browser.ts`, `apps/desktop/src/browser-host.ts`; Test `packages/server/test/{browser-control,browser-routes,external}.test.ts`

- [ ] 실패하는 시험: `원격으로 가져오면 host와 드라이버에 remote를 알린다`, `맥과 원격 사이를 오갈 수 있다`(실행은 다시 살아나지 않음), `돌려주면 remote 표시가 사라진다`, `외부 포트는 가져오기·돌려주기·답·끝내기·공간 페이지 이동을 받고 항상 remote로 가져온다`, `외부 포트는 내 탭 열기·이동·닫기와 로그인 초기화를 거절한다`(404), `기기에는 내 탭과 로그인 상태를 뺀 browser.changed를 보낸다`
- [ ] 구현. 공간 경로를 함수로 나눠 두 포트에 붙인다. 데스크톱 호스트의 `remote`는 `agent`처럼 투명 창·음소거·권한 질문을 쓰되, 열던 주소를 멈추지 않고 `resize` 크기를 쓴다.
- [ ] 통과 → 커밋 `browser(server): 원격 화면에서 가져오고 돌려주기`

### Task 3: 화면 전송

**Files:** Create `packages/protocol/src/browser-screen.ts`, `packages/server/src/{browser-screen,browser-ws}.ts`; Modify `ws.ts`, `index.ts`; Test `packages/server/test/{browser-screen,browser-ws}.test.ts`

- [ ] 실패하는 시험: `보는 화면이 여럿이어도 전송은 하나, 모두 떠나면 멈춘다`, `늦게 붙은 화면은 마지막 그림을 바로 받는다`, `느린 화면에는 최신 그림 한 장만 남긴다`, `쉬던 페이지가 다시 열리면 전송을 다시 켠다`, `조작 중이 아니면 입력·크기를 버린다`, `마지막에 조작한 화면의 크기를 따른다`, `끊기면 누르던 것을 놓는다`, `경고 창을 보여 주고 답을 한 번만 받으며, 다시 붙은 화면에도 보여 준다`, `해제한 기기는 4401`, `없는 페이지와 내 탭은 4404`, `명령 토큰은 401`
- [ ] 구현: `Page.startScreencast { format: 'jpeg', quality: 60, maxWidth: 1600, maxHeight: 1600 }`. 좌표는 마지막 프레임의 `deviceWidth/deviceHeight`로 바꾼다.
- [ ] 통과 → 커밋 `browser(server): 공간 화면 전송`

### Task 4: 글자 입력 공용화

**Files:** Create `apps/web/src/device/KeySink.tsx`; Modify `DevicePane.tsx`; Test 기존 `device-pane.test.tsx`(그대로 통과), `key-sink.test.tsx`(`붙여 넣은 글을 한 번에 보낸다`)

- [ ] 숨은 textarea의 처리기를 `KeySink({ live, label, onInput, onTyping, ref })`로 옮긴다. 커밋 `web(device): 글자 입력을 공용으로`

### Task 5: 공간 화면(데스크톱·일반 브라우저·폰)

**Files:** Create `apps/web/src/browser/{ScreenView,PromptSheet,useSpace,MobileSpacePane}.tsx`; Modify `SpacePane.tsx`, `AskCard.tsx`, `api/{client,store,mock}.ts`, `App.tsx`, `mobile/SessionScreen.tsx`, `i18n/{ko,en}.ts`; Test `browser-space.test.tsx`, `mobile-space.test.tsx`

- [ ] 실패하는 시험: `보기는 화면 전송으로 그린다`, `폰에서 이어받으면 크기를 보내고 터치를 보낸다`, `에이전트가 조작할 때 누르면 안내만 한다`, `폰에서 조작 중이면 맥에는 [여기서 조작]을 보인다`(반대도), `경고 창·목록·날짜에 답한다`, `붙여넣기`, `연결이 끊기면 다시 붙는다`, `새 창이 앞으로 오고 닫히면 돌아온다`, `폰은 내 탭을 만들지 않는다`
- [ ] 구현: 폰 배치는 시안 5.4절(주소 mono 12, 페이지 r12, 아래 6px 점과 `{name} 조작 중`, padding `10px 12px 16px`, 간격 10). 아래 표시 옆에 `이어받기`·`돌려주기`, 조작 중에는 뒤로·새로고침·자판·붙여넣기.
- [ ] 통과 → 커밋 `web(browser): 폰에서 공간을 보고 조작한다`

### Task 6: Needs you와 알림

**Files:** Modify `alerts.ts`, `push.ts`(server·protocol), `index.ts`, `App.tsx`, `mobile/{MobileApp,SpacesScreen,TeamsScreen}.tsx`, `pwa/sw-source.ts`; Create `apps/web/src/pwa/open-space.ts`; Test `alerts`, `push`, `pwa-sw`, `mobile`, `browser-space`

- [ ] 실패하는 시험: `답이 필요한 공간을 요청마다 한 번 알린다`, `푸시에 공간 id를 담는다`, `헤더 수에 공간을 더하고 누르면 그 공간을 연다`, `모바일 Spaces·Teams에 공간이 보인다`, `알림을 누르면 열린 창에 공간을 알리고, 없으면 /?space=로 연다`, `목록이 온 뒤 공간을 열고 주소의 space를 지운다`, `끝난 공간이면 열지 않는다`
- [ ] 통과 → 커밋 `browser(alerts): 답이 필요한 공간을 폰에 알린다`

### Task 7: 실제 앱 확인과 문서

**Files:** Create `apps/desktop/test/browser-phone.test.ts`, `docs/analysis/34-browser-phone.md`(번호 재확인); Modify `docs/analysis/README.md`, 설계 5.2·9절

- [ ] 완료 기준 시험: 실제 앱, 외부 포트, 등록한 기기 쿠키, 390×844 Chromium. 에이전트 `handoff` → 폰에서 이어받기 → 시험 페이지에 한글과 비밀번호 입력, 드롭다운·경고 창 답하기 → 로그인 → 돌려주기 → `wait`가 끝나고 로그인한 페이지를 읽음. 이어서 `기기를 해제하면 화면이 끊긴다`
- [ ] 맥 쪽 확인: 원격 조작 중 맥의 초점·클립보드·창이 바뀌지 않음
- [ ] Android 에뮬레이터 Chrome(krill-api36)에서 자판 입력과 스크롤 확인
- [ ] `pnpm check`, 화면 캡처 확인(커밋하지 않음), 결과 문서 → 커밋

## 하지 않는 것

폰에서 파일 올리기(맥에서 하라고 안내), 두 손가락 확대, 폰에서 내 탭 보기, 팀원 세션에 돌려받음 메시지(5단계).
