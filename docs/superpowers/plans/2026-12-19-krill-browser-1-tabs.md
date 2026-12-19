# krill 브라우저 1단계(탭과 공간) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 가운데 칸의 브라우저 탭으로 웹을 쓰고, 창을 닫아도 에이전트 공간이 살아 있으며, 공간을 닫으면 페이지 프로세스가 사라지게 한다.

**Architecture:** `packages/server`의 `BrowserService`가 공간과 페이지의 유일한 기준이고 `BrowserHost`를 주입받는다. `apps/desktop`이 `WebContentsView`로 `BrowserHost`를 구현한다. 웹 UI는 페이지 영역의 위치를 preload로 알리고, 페이지 목록은 로컬 WebSocket으로만 받는다.

**Tech Stack:** TypeScript strict, Electron 45.8.2, Hono, ws, React 19, vitest, Playwright `_electron`.

**Spec:** [krill 브라우저 설계](../specs/2026-12-19-krill-browser-design.md), 근거: [0단계 결과](../../analysis/26-browser-probe.md)

## Global Constraints

- 페이지에는 preload와 Node 기능을 주지 않고 `sandbox`, `contextIsolation`을 켠다. 원격 디버깅 포트를 열지 않는다.
- 주소는 `http`, `https`, `about:blank`만 연다. `file:`과 krill 자신의 포트는 막는다.
- 내 탭은 데스크톱 앱에서만 보인다. 외부 포트(폰·Cloudflare)에는 목록도 경로도 없다.
- User-Agent를 Chrome처럼 꾸미지 않는다. 기본값에서 앱 이름만 뺀다.
- 내 로그인은 메모리에만 둔다(저장 방식은 3단계 전에 사용자와 정한다).
- 화면 문구는 한국어와 영어를 모두 둔다. 코드 주석은 한국어. 커밋 전에 `pnpm check`.
- 시험은 임시 데이터 폴더와 로컬 시험 페이지만 쓴다.

## 이 계획에서 정한 것

| 결정 | 이유 |
| --- | --- |
| 공간당 페이지 5개는 에이전트 공간에만 적용하고 내 탭은 20개 | 내가 쓰는 탭을 5개로 막으면 브라우저로 쓰기 어렵다 |
| krill 포트는 호스트 이름과 상관없이 막는다 | `127.0.0.1`을 가리키는 다른 이름으로 우회하지 못하게 한다 |
| 다시 켠 뒤의 내 탭은 잠든 상태로 두고, 볼 때 연다 | 탭을 모두 다시 열면 메모리와 네트워크를 한꺼번에 쓴다 |
| 보이지 않는 내 탭은 창에서 떼어 둔다. 에이전트 페이지는 투명 창에 붙인다 | 0단계: 떼어 낸 페이지도 살아 있지만 화면 전송은 투명 창에서만 된다 |
| 30분 유휴 내리기, "중단됨" 목록, 에이전트 공간 화면은 2단계 | 에이전트 명령이 생기기 전에는 쓰는 곳이 없다 |
| 주소 줄의 검색, 페이지 전체 화면, 우클릭 메뉴는 만들지 않는다 | 설계에 없다. 써 본 뒤 정한다 |

## Review Focus

1. 페이지가 `window.close()`를 부르면(로그인 팝업이 끝날 때) 탭도 사라진다. → Task 2
2. 탭을 닫는 순간 늦게 온 상태 알림이 탭을 되살리지 않는다. → Task 1, Task 3
3. 메뉴나 대화 상자가 열려 있는 동안 페이지가 그 위를 덮지 않는다. → Task 3
4. 페이지가 krill 포트로 이동하거나 하위 요청을 보내면 막힌다(리다이렉트 포함). → Task 2
5. 페이지를 보던 중 `⌘R`을 눌러도 krill 화면이 새로고침되어 다른 탭이 사라지지 않는다. → Task 2

---

### Task 1: 프로토콜과 서버의 브라우저 서비스

**Files:**
- Create: `packages/protocol/src/browser.ts`, `packages/server/src/{browser-url,browser,browser-routes}.ts`
- Modify: `packages/protocol/src/{index,errors,messages}.ts`, `packages/server/src/{index,ws}.ts`
- Test: `packages/server/test/{browser-url,browser,browser-routes}.test.ts`

**Interfaces (Produces):**

```ts
// protocol
type BrowserPage = { id: string; url: string; title: string; loading: boolean; canGoBack: boolean
  sleeping?: true; error?: { code: number; text: string }; openerId?: string; background?: true }
type BrowserSnapshot = { available: boolean; pages: BrowserPage[] }   // 내 탭만
type BrowserServerMessage = { v: 1; type: 'browser.changed' } & BrowserSnapshot
const BrowserAddress = z.object({ url: z.string().max(8192) }).strict()
// ApiErrorCode에 추가: 'browser_unavailable' | 'limit_reached' | 'page_closed' | 'space_closed' | 'blocked_url' | 'bad_url'

// server
function parseAddress(text: string): string            // 'example.com' → 'https://example.com/', 'localhost:5173' → 'http://…'
function isAllowedRequest(url: string, krillPorts: number[]): boolean
class BrowserError extends Error { code; status }
interface BrowserHost {
  bind(events: BrowserHostEvents): void
  open(p: { pageId: string; spaceId: string; owner: 'user' | 'agent'; url: string }): void
  navigate(pageId: string, url: string): void
  back(pageId: string): void
  reload(pageId: string): void
  close(pageId: string): void
  dropSpace(spaceId: string): Promise<void>
}
interface BrowserHostEvents {
  state(pageId: string, patch: Partial<Pick<BrowserPage, 'url' | 'title' | 'loading' | 'canGoBack'>> & { error?: BrowserPage['error'] | null }): void
  popup(openerId: string, url: string, background: boolean): string | undefined   // 새 페이지 id, 거절이면 undefined
  closed(pageId: string): void
  allows(url: string): boolean
}
class BrowserService extends EventEmitter {            // 'pages'(snapshot): 내 탭이 바뀜
  snapshot(): BrowserSnapshot
  openMine(address: string): BrowserPage
  navigate(pageId, address) / back(pageId) / reload(pageId) / closePage(pageId)
  createSpace(name: string): { id: string }
  openPage(spaceId: string, address: string): BrowserPage
  closeSpace(spaceId: string): Promise<void>
  close(): Promise<void>
}
// KrillServerOptions.browser?: BrowserHost, KrillServer.browser: BrowserService
```

- 페이지 id는 `<공간 id>-p<번호>`, 번호는 다시 쓰지 않는다. 내 공간 id는 `me`, 에이전트 공간은 `sp_` + 추측하기 어려운 값.
- 로컬 경로: `POST /api/v1/browser/pages`(답: `BrowserPage`), `POST …/pages/:id/{navigate,back,reload}`, `DELETE …/pages/:id`. 에이전트 공간의 페이지 id를 넣으면 `page_closed`(404).
- 설정 키 `browser.tabs`에 내 탭의 `http(s)` 주소만 저장한다.

- [ ] **Step 1: 실패하는 시험.** `browser-url`: 위 예와 `file:///etc/hosts`·`javascript:1`·`하늘 색`은 `bad_url`, krill 포트는 `127.0.0.1`·`localhost`·`[::1]`·다른 이름·`ws:`에서 모두 거절. `browser`(가짜 host): 열기·상태 반영, 닫은 뒤 온 `state`·`closed` 무시, 번호 재사용 없음, 에이전트 공간의 페이지는 `snapshot()`에 없음, 6번째 페이지와 5번째 에이전트 공간은 `limit_reached`, 공간 닫기는 페이지를 모두 닫고 `dropSpace`, 팝업은 같은 공간에 `openerId`와 함께 생김, host 없음은 `browser_unavailable`, 재시작 후 잠든 탭 복원과 `reload`로 깨우기. `browser-routes`: 토큰 없음 401, 외부 포트 404, 기기 WebSocket에 `browser.changed`가 오지 않음.
- [ ] **Step 2:** `pnpm --filter @krill/server exec vitest run test/browser` → Expected: 모듈이 없어 FAIL
- [ ] **Step 3: 구현.**
- [ ] **Step 4:** 같은 명령 → Expected: PASS. `pnpm --filter @krill/server typecheck` → 오류 없음
- [ ] **Step 5: 커밋** `browser(server): 공간·페이지 서비스와 로컬 API`

### Task 2: 데스크톱의 페이지 호스트

**Files:**
- Create: `apps/desktop/src/browser-host.ts`, `apps/desktop/src/downloads.ts`
- Modify: `apps/desktop/src/{main,preload,commands,menu}.ts`
- Test: `apps/desktop/test/{browser-smoke,downloads}.test.ts`

**Interfaces:**
- Consumes: Task 1의 `BrowserHost`, `BrowserHostEvents`, `KrillServer.browser`
- Produces: `window.krill.browser = { place(pageId: string, bounds: Rect | null): void; capture(pageId: string): Promise<string> }`(capture는 data URL), `DesktopCommand`에 `'new-browser'`

- 내 공간의 저장소는 메모리 partition `krill-me`, 에이전트 공간은 `krill-<공간 id>`. `dropSpace`는 저장소와 임시 다운로드 폴더를 지운다.
- IPC는 krill 서버 출처의 메인 프레임에서 온 것만 받고 내 페이지에만 쓴다.
- 새 창은 `setWindowOpenHandler`의 `createWindow`로 같은 공간의 페이지가 되고 `opener`를 유지한다.
- 권한: 내 탭은 보이는 동안에만 대화 상자로 묻고 끌 때까지 기억한다. 에이전트는 거절한다. 에이전트 페이지의 경고 창은 띄우지 않는다.
- 창이 닫히기 전에 페이지를 창에서 뗀다. krill 화면이 다시 읽히면 놓은 페이지를 모두 뗀다.
- 시험 환경(`KRILL_TEST_HIDDEN=1`)에서만 `globalThis.krillBrowser`로 서비스를 꺼내 에이전트 공간을 시험한다.

- [ ] **Step 1: 실패하는 시험.** 로컬 시험 서버로: 내 탭 열기와 제목·뒤로, `localStorage`·쿠키가 공간끼리 섞이지 않음, 페이지에 `window.krill`·`require` 없음, 팝업이 `opener`를 유지하고 `window.close()`로 탭이 사라짐, krill 포트로 이동·리다이렉트·`fetch` 모두 막힘, 배치한 위치와 크기, 다른 페이지에서 보낸 IPC 거절, 에이전트 권한 거절, 다운로드가 공간 폴더로 가고 닫으면 지워짐, 창을 닫아도 내 탭과 에이전트 페이지가 같은 프로세스로 살아 있음, 공간을 닫으면 프로세스와 투명 창이 사라짐. `downloads`: 같은 이름이면 `a (1).txt`.
- [ ] **Step 2:** `node scripts/build.mjs && vitest run --dir test browser` → Expected: FAIL
- [ ] **Step 3: 구현.** `⌘R`은 페이지에 초점이 있으면 그 페이지만, 아니면 krill 화면을 새로고침한다.
- [ ] **Step 4:** 같은 명령과 기존 `main-smoke` → Expected: PASS
- [ ] **Step 5: 커밋** `browser(desktop): WebContentsView 페이지 호스트`

### Task 3: 웹 UI의 브라우저 탭

**Files:**
- Create: `apps/web/src/browser/BrowserPane.tsx`, `apps/web/src/browser/cover.ts`
- Modify: `apps/web/src/{App,main}.tsx`, `api/{client,store,mock}.ts`, `terminal/NewTabMenu.tsx`, `mobile/{SessionScreen,NewTabSheet}.tsx`, `chrome/TabRow.tsx`, `i18n/{ko,en}.ts`
- Test: `apps/web/test/{store-browser.test.ts,browser-pane.test.tsx}`, 기존 `NewTabMenu`·`desktop-commands` 시험

**Interfaces:**
- Consumes: Task 1의 메시지·경로, Task 2의 `window.krill.browser`·`new-browser`
- Produces: `BrowserTab = { id: string; kind: 'browser'; pageId: string; title: string }`, `KrillState.browserPages: Record<string, BrowserPage>`, `KrillClient.browser = { open, navigate, back, reload, close }`, `store.openBrowser(url?)`

- 탭은 `browser.changed`에서 만든다. 데스크톱 통로(`window.krill.browser`)가 없으면 무시한다.
- 시안 4.3절: 본문 padding 12, 주소 줄 padding 6px 10px·테두리 `--line2`·r8·바탕 `--surface`·간격 8, 주소 mono 12 `--text4`, 페이지 영역 위 여백 10·r8.
- 대화 상자가 있거나 메뉴가 페이지 영역과 겹치면 정지 화면을 먼저 보인 뒤 페이지를 뗀다.

- [ ] **Step 1: 실패하는 시험.** 스냅샷으로 탭 생성·제거·제목, 닫은 탭이 늦은 스냅샷으로 되살아나지 않음, 보던 탭이 연 팝업은 앞으로·`background`는 그대로, 활성 탭만 `place`, 탭 전환·언마운트 때 `null`, 메뉴가 겹치면 `capture` 뒤 `null`이고 닫히면 다시 배치, 주소 입력 Enter로 이동, 막힌 주소·열지 못한 페이지의 이유 표시, 잠든 탭은 볼 때 `reload`, 다른 기기 워크트리에서 `localhost` 안내, `⌘⇧B`·`+` 메뉴, 일반 브라우저에서는 메뉴 비활성.
- [ ] **Step 2:** `pnpm --filter @krill/web exec vitest run --dir test browser` → Expected: FAIL
- [ ] **Step 3: 구현.**
- [ ] **Step 4:** `pnpm --filter @krill/web test` → Expected: PASS
- [ ] **Step 5: 커밋** `browser(web): 브라우저 탭`

### Task 4: 실제 앱 확인과 결과 문서

**Files:**
- Modify: `apps/desktop/test/browser-smoke.test.ts`, `docs/analysis/README.md`, 설계 문서(달라진 것)
- Create: `docs/analysis/27-browser-tabs.md`

- [ ] **Step 1:** 빌드한 앱에서 화면으로 확인하는 시험을 더한다: `⌘⇧B` 명령 → 주소 입력 → 페이지가 영역과 같은 위치에 놓임 → `+` 메뉴를 열면 떼어지고 정지 화면이 보임 → 탭을 닫으면 프로세스가 사라짐.
- [ ] **Step 2:** 임시 데이터 폴더로 앱을 띄워 실제 화면을 캡처해 눈으로 본다(캡처는 커밋하지 않음).
- [ ] **Step 3:** 에이전트 공간 4개의 메모리를 다시 재고 결과를 적는다.
- [ ] **Step 4:** `pnpm check` → Expected: 모두 통과
- [ ] **Step 5: 커밋** `docs(browser): 1단계 결과`
