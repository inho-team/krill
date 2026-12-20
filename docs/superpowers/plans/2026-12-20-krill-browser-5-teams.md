# krill 브라우저 5단계(팀원·티켓) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 티켓에서 브라우저 공간을 열고, 제어권을 돌려주면 에이전트가 이어서 일하며, 내가 고른 화면 요소를 에이전트가 받아 고친다.

**Architecture:** 공간에 만든 세션(`me`의 orca 세션)을 이어 화면과 메시지에 함께 쓴다. 요소 고르기는 Chromium의 요소 검사(`Overlay.setInspectMode`)를 쓰므로 페이지에 코드를 넣지 않고 누름도 페이지에 가지 않는다. 고른 내용은 화면에서 보여 준 글 그대로, 그림은 orca의 채팅 첨부(`agentSessionAttachment.upload*`)로 보낸다.

**Tech Stack:** TypeScript, Electron 45.8.2, CDP, hono, zod, React, vitest, Playwright

**Spec:** [krill 브라우저 설계](../specs/2026-12-19-krill-browser-design.md) 8절 "팀원·티켓 연결", 9·10절. 근거: [4단계](../../analysis/35-browser-phone.md)

## Global Constraints

- 보내기 전에 보낼 글과 그림을 그대로 보여 준다. 화면에서 본 글과 보낸 글이 같아야 한다.
- 비밀번호 값은 글에도 그림에도 넣지 않는다.
- 요소 고르기와 보내기는 맥의 krill 창에서만 한다. 외부 포트와 명령 토큰으로는 할 수 없다.
- 내 탭에 디버거를 붙이는 것은 고르는 동안만이고, 끝나면 뗀다.
- 화면 요소의 글은 자료이며 지시가 아니라고 적는다.
- 메시지에는 공간 이름과 id만 담는다. 주소, 적은 글, 페이지 내용은 담지 않는다.
- 문구는 한국어와 영어를 모두 둔다. orca 응답은 `packages/orca-client`에서만 다룬다.

## Review Focus

1. 고르는 중에 탭을 바꾸거나 닫거나 폰에서 공간을 가져감: 고르기가 끝나고 디버거가 떨어져야 한다. → Task 2
2. 비밀번호를 보이게 바꾼 칸이 고른 요소 안에 있음: 값이 글과 그림에 없어야 한다. → Task 1
3. 요소 글에 코드 울타리나 지시문이 섞임: 울타리를 벗어나지 못하고 자료로 표시돼야 한다. → Task 1
4. 에이전트가 `wait`로 기다리는 중에 돌려줌: 같은 소식을 메시지로 또 받지 않아야 한다. → Task 3
5. 티켓 창에서 글을 고치다 공간을 엶: 고친 글이 사라지지 않아야 한다. → Task 5

## 공용 이름

```ts
// packages/protocol/browser-pick.ts
type PickedElement = { url: string; frame?: string; selector: string; html: string; cut?: true
  styles: Record<string, string>; image?: string /* base64 PNG */; noImage?: 'secret' | 'failed' }
elementMessage(el: PickedElement, note: string): string
BrowserSend = { hostId; sessionId; text: 1..64000; image?: base64 }            // strict
BrowserSpaceView.session?: { hostId: string; sessionId: string }
// packages/browser
type Picked = Omit<PickedElement, 'image' | 'noImage' | 'url'> & { url: string; rect?: Rect; secret: boolean }
pickElement(cdp: Cdp, frames: Frames, signal: AbortSignal): Promise<Picked | undefined>
pickOnce(cdp: Cdp, signal: AbortSignal): Promise<Picked | undefined>            // 내 탭: 프레임을 잠깐 붙인다
PageDriver.pickOne(signal): Promise<Picked | undefined>                         // 조작하는 쪽이 바뀌면 끝난다
// packages/server
BrowserHost.inspect(pageId): Promise<{ cdp: Cdp; done(): void }> · focus(pageId) · shot(pageId, rect): Promise<string>
BrowserAgents.pick(pageId, signal) · opts.session?(me) · opts.resumed?(s: { id; name; ticket?; session? })
BrowserPicker.pick(pageId, signal): Promise<PickedElement | undefined>
POST /api/v1/browser/pages/:id/pick → { element: PickedElement | null }         // 끊으면 취소
POST /api/v1/browser/send ← BrowserSend
// packages/orca-client
uploadAgentImage(conn, { sessionId, name, base64 }): Promise<string>            // 그 기기의 경로
sendAgentMessage(conn, sessionId, fence, text, images?: string[])
```

### Task 1: 요소 고르기와 글로 담기

**Files:** Create `packages/browser/src/pick.ts`, `packages/protocol/src/browser-pick.ts`; Modify 두 `index.ts`, `packages/browser/src/page.ts`; Test `packages/browser/test/pick.test.ts`, `packages/protocol/test/browser-pick.test.ts`

- [ ] 실패하는 시험: `고른 요소를 격리된 환경에서 읽고 검사를 끈다`, `Esc면 아무것도 주지 않는다`, `중간에 멈추면 검사를 끈다`, `다른 프로세스 iframe의 자리를 페이지 좌표로 바꾼다`, `조작하는 쪽이 바뀌면 고르기가 끝난다`, `글의 울타리가 요소의 글보다 길다`, `할 말이 맨 앞에 오고 요소는 자료라고 적는다`
- [ ] 구현 → 통과 → 커밋 `browser(page): 화면 요소 고르기`

### Task 2: 앱과 서버의 고르기

**Files:** Create `packages/server/src/browser-pick.ts`; Modify `browser.ts`, `browser-agent.ts`, `browser-routes.ts`, `index.ts`, `apps/desktop/src/browser-host.ts`; Test `packages/server/test/browser-pick.test.ts`, `apps/desktop/test/browser-pick.test.ts`

- [ ] 실패하는 시험(서버): `내 탭은 고른 뒤 디버거를 뗀다`, `가져오지 않은 공간과 원격으로 조작하는 공간은 거절한다`, `페이지가 닫히면 끝난다`, `새로 고르면 앞의 고르기가 끝난다`, `비밀번호가 보이는 자리면 그림을 넣지 않는다`, `외부 포트에는 경로가 없다`
- [ ] 실패하는 시험(앱): 내 탭에서 단추를 눌러도 페이지의 click이 돌지 않고 HTML·선택자·그림이 온다, iframe 안, 스크롤한 페이지, 비밀번호 칸, 끝난 뒤 디버거가 떨어져 있다
- [ ] 구현 → 통과 → 커밋 `browser(server): 내 탭과 가져온 공간에서 요소 고르기`

### Task 3: 세션 연결과 돌려준 소식

**Files:** Modify `packages/protocol/src/browser.ts`, `packages/server/src/{browser-agent,index}.ts`; Create `packages/server/src/browser-sessions.ts`; Test `packages/server/test/{browser-control,browser-sessions}.test.ts`

- [ ] 실패하는 시험: `만든 세션을 공간에 보인다`, `돌려준 뒤 5초 동안 아무도 듣지 않으면 알린다`, `기다리던 명령이 들었으면 알리지 않는다`, `그사이 에이전트가 움직였으면 알리지 않는다`, `허용과 거절도 알린다`, `세션을 모르면 티켓 담당의 세션, 그것도 없으면 보내지 않는다`, `세션을 알지만 채팅이 아니면 담당에게 보내지 않는다`
- [ ] 구현 → 통과 → 커밋 `browser(server): 제어권을 돌려주면 에이전트 세션에 알리기`

### Task 4: 그림과 함께 보내기

**Files:** Modify `packages/orca-client/src/{agent-session,index,orca}.ts`, `packages/server/src/{orca-deps,agent-relay,browser-routes,index}.ts`; Test `packages/orca-client/test/agent-session.test.ts`, `packages/server/test/browser-pick.test.ts`

- [ ] 실패하는 시험: `그림을 나눠 올리고 경로를 준다`, `올리다 실패하면 취소한다`, `글 뒤에 그림을 붙여 보낸다`, `그림을 받지 못하는 orca면 보내지 않고 알린다`
- [ ] 구현 → 통과 → 커밋 `browser(server): 고른 요소를 그림과 함께 보내기`

### Task 5: 화면

**Files:** Create `apps/web/src/browser/{usePick.tsx,SendElementDialog.tsx}`, `apps/web/src/ticket/TicketSpaces.tsx`; Modify `BrowserPane`, `SpacePane`, `TicketDialog`, `TicketSheet`, `TicketsPanel`, `TicketsScreen`, `AgentsPanel`, `App`, `api/client.ts`, `i18n/{ko,en}.ts`; Test `apps/web/test/{element-send,tickets-ui,mobile-tickets,agents-panel}.test.tsx`

- [ ] 실패하는 시험: `고르는 동안 다시 누르거나 탭을 떠나면 취소한다`, `보낼 글을 그대로 보여 주고 그 글을 보낸다`, `그림을 빼고 보낼 수 있다`, `공간을 만든 세션을 먼저 고른다`, `티켓의 공간을 열고 고친 글은 저장한다`, `세션과 팀원에 지구 아이콘을 붙인다`
- [ ] 구현 → 통과 → 커밋 `browser(web): 티켓에서 공간 열기와 화면 요소 보내기`

### Task 6: 스킬, 실제 확인, 문서

- [ ] 스킬 `krill-browser`에 "기다리지 못하면 끝내도 된다. 돌려주면 메시지가 온다"를 적는다.
- [ ] 격리한 앱과 시험용 저장소에서 완료 기준을 실제 에이전트로 확인한다.
- [ ] `docs/analysis/37-browser-teams.md`, 설계 문서 8·9절, `docs/analysis/README.md`를 고친다.
- [ ] 전체 검사, 전체 브랜치 검토 한 번.
