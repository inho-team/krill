# krill 명령·스킬 6-1단계(채팅 시각화와 마크다운) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 에이전트가 답에 넣은 그림을 krill 채팅의 그 자리에 격리해 띄우고, 글로 된 답은 마크다운으로 보여 준다. 맥 창과 폰에서 같다.

**Architecture:** orca-client가 답을 글과 그림 자리(`parts`)로 나누고, 그림 파일과 그 안의 로컬 이미지를 읽어 HTML 하나로 합친다. 서버는 이것을 조회 경로 하나로 내준다. 웹은 orca-client의 브라우저용 입구(`@krill/orca-client/visual-frame`)로 격리 문서를 만들어 iframe에 띄운다. orca의 줄 문법과 틀 메시지 이름은 웹 코드에 나오지 않는다.

**Tech Stack:** TypeScript, esbuild, Hono, zod, React 19, react-markdown, remark-gfm, remark-cjk-friendly, vitest, Playwright, Electron.

**Spec:** `docs/superpowers/specs/2026-12-20-krill-chat-visuals-design.md`

## Global Constraints

- 브랜치 `c8-chat-visuals`와 별도 worktree에서 작업한다. 공유 체크아웃의 브랜치는 바꾸지 않는다.
- 새 런타임 의존성은 `apps/web`의 `react-markdown`, `remark-gfm`, `remark-cjk-friendly` 셋뿐이다.
- orca 코드는 복사하지 않고 고정 커밋에서 import한다. 가져온 파일은 `packages/orca-client/NOTICE.md`에 적는다.
- iframe은 `sandbox="allow-scripts"`만 쓴다. `allow-same-origin`은 어떤 이유로도 넣지 않는다.
- 그림 높이 80~4000px, 한 답에 8개, HTML 512KB, 이미지 한 장 8MB, 한 그림의 이미지 합계 16MB·32장.
- 그림 경로는 `/api/v1`에만 둔다. `/cli/v1`에는 두지 않는다.
- 로그에 HTML, 파일 경로, 제목을 남기지 않는다.
- 마크다운은 에이전트의 답(`assistant`)에만 쓴다. 링크는 `http`·`https`만 누를 수 있다.
- 화면 글은 `ko.ts`와 `en.ts`에 함께 넣는다. 코드 주석과 문서는 한국어.
- 시험용 채팅과 워크트리만 쓰고, 지우기 전에 대상을 출력한다. 화면 캡처 원본은 커밋하지 않는다.
- 커밋 전 `pnpm check` 통과. 커밋 형식은 `영역(범위): 한국어 요약`.

## Review Focus

- 그림의 스크립트가 사람이 누르지 않았는데 링크 열기 메시지를 직접 보냄 → 아무것도 열리지 않는다(Task 5).
- 위를 읽는 중에 위쪽 그림이 늦게 떠서 높이가 늚 → 읽던 줄이 밀리지 않는다. Safari에는 자동 보정이 없다(Task 6).
- 답이 쓰이는 도중 `::orca-vis`까지만 옴 → 기호가 깜박이지 않고, 끝난 답의 틀린 줄은 글로 보인다(Task 2, 4).
- 새로 고침을 잇달아 누르거나 읽는 동안 채팅을 닫음 → 늦게 온 옛 응답이 새 그림을 덮지 않고, 읽기가 멈춘다(Task 3, 5).
- 이미지 한 장만 읽지 못함 → 그림 전체가 사라지지 않고 그 이미지 자리에만 이유가 보인다(Task 3).

## 파일 구성

| 파일 | 책임 |
| --- | --- |
| `packages/protocol/src/agent.ts` | `AgentPart`, `AgentVisual` 타입 |
| `packages/orca-client/src/answer-parts.ts` | 답을 글과 그림 자리로 나눈다 |
| `packages/orca-client/src/visual-read.ts` | 그림과 로컬 이미지를 읽어 합친다 |
| `packages/orca-client/src/visual-frame.orca.ts`, `visual-frame.ts` | 브라우저용 입구: 격리 문서, 메시지 해석, 높이 조절 |
| `packages/server/src/visual-routes.ts` | 조회 경로 |
| `apps/web/src/agent/Markdown.tsx`, `remark-breaks.ts`, `markdown.css` | 마크다운 |
| `apps/web/src/agent/Visual.tsx` | 제목 줄, 읽기, 이유 글, 크게 보기 |
| `apps/web/src/agent/VisualFrame.tsx`, `visual-theme.ts` | iframe 하나와 테마 |
| `apps/web/src/agent/use-stick.ts` | 바닥 고정과 읽던 자리 유지 |

---

### Task 1: 전제 확인

설계가 먼저 확인하라고 한 세 가지다. **하나라도 안 되면 멈추고 사용자와 다시 정한다.** 2번만은 한쪽이 읽히지 않아도 이유를 보이는 것으로 이어 간다.

**Files:**
- Create: `packages/orca-client/conformance/visuals.conformance.test.ts`, `spikes/c8-visual-frame/server.mjs`, `docs/analysis/39-c8-chat-visuals.md`
- Modify: `docs/analysis/README.md`(목록에 39번 추가)

- [ ] **Step 1: 작업 준비**

`docs/references`를 본 체크아웃의 클론으로 잇고(커밋 대상 아님) `pnpm install`, `pnpm check`를 실행한다.
Expected: 모두 통과. 실패하면 이 브랜치의 시작점 문제이므로 먼저 원인을 찾는다.

- [ ] **Step 2: 실제 그림 읽기 적합성 시험**

시험용 워크트리에 Claude 채팅을 만들고, `ORCA_CHAT_SCRATCH_DIR`에 `probe.html`(작은 PNG를 `<img src="probe.png">`로 넣음)을 쓰고 답에 그림 줄을 넣으라고 시킨다. 다음을 단언한다.

```ts
expect(read).toMatchObject({ ok: true, html: expect.stringContaining('probe.png') })
expect(image).toMatchObject({ ok: true, mimeType: 'image/png', offset: 0 })
expect(answer).toMatch(/^::orca-visual\{file="probe\.html"/m)
```

이어서 `/clear`를 보내고 새 그림 `after.html`을 만들게 한 뒤, 두 파일을 채팅의 세션 ID로 읽은 결과를 출력한다(단언하지 않고 기록).

Run: `KRILL_CONFORMANCE_HOST=macbook pnpm --filter @krill/orca-client conformance visuals`, 같은 명령을 `macmini`로
Expected: 두 기기 모두 PASS. 끝나면 시험용 채팅·워크트리를 출력한 뒤 지운다. 파일서버는 에이전트 로그인이 풀려 있으므로 되는 데까지만 적는다.

- [ ] **Step 3: 브라우저별 틀 확인**

`spikes/c8-visual-frame/server.mjs`는 `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">`가 든 페이지를 준다. 그 안에 `sandbox="allow-scripts"` `srcdoc` 틀 넷을 둔다: ①글자만 ②`location.href='https://example.com'` ③`location.href='data:text/html,x'` ④`<meta http-equiv="refresh" content="0;url=https://example.com">`. 페이지는 각 틀이 2초 뒤에도 메시지에 답하는지를 글로 보여 준다.

Electron(저장소의 버전), 맥 Safari, iOS 시뮬레이터 Safari, Android 에뮬레이터(`krill-api36`) Chrome에서 연다.
Expected: ①은 네 곳 모두 뜬다. ②~④는 어디서도 `example.com`으로 요청이 나가지 않는다.

- [ ] **Step 4: 결과를 `docs/analysis/39-c8-chat-visuals.md`에 적고 커밋**

```bash
git commit -m "test(orca-client): 채팅 그림 읽기와 틀 격리 전제 확인"
```

---

### Task 2: 답을 글과 그림으로 나누기

**Files:**
- Create: `packages/orca-client/src/answer-parts.ts`, `packages/orca-client/test/answer-parts.test.ts`
- Modify: `packages/protocol/src/agent.ts`, `packages/orca-client/src/orca.ts`, `packages/orca-client/src/agent-items.ts`, `packages/orca-client/test/agent-items.test.ts`, `packages/orca-client/NOTICE.md`

**Interfaces — Produces:**

```ts
// protocol/src/agent.ts
export type AgentPart =
  /** pending: 그림 줄이 쓰이는 중일 수 있는 마지막 줄. 답이 끝나면 그냥 글이다. */
  | { kind: 'text'; text: string; pending?: true }
  /** over: 한 답에 보여 줄 수 있는 수를 넘었다. */
  | { kind: 'visual'; file: string; title?: string; over?: true }
// AgentItem에 추가. 그림 줄이 있거나 마지막 줄이 pending일 때만 있다.
parts?: AgentPart[]

// orca-client/src/answer-parts.ts
export function answerParts(text: string): AgentPart[] | undefined
```

- [ ] **Step 1: 실패하는 시험**

```ts
const V = '::orca-visual{file="a.html" title="지연 시간"}'
test('그림 줄을 자리대로 나눈다', () => {
  expect(answerParts(`앞\n\n${V}\n\n뒤`)).toEqual([
    { kind: 'text', text: '앞\n\n' },
    { kind: 'visual', file: 'a.html', title: '지연 시간' },
    { kind: 'text', text: '\n뒤' },
  ])
})
test('그림이 없으면 만들지 않는다', () => expect(answerParts('그냥 글')).toBeUndefined())
test('제목이 없으면 title이 없다', () =>
  expect(answerParts('::orca-visual{file="a.html"}')).toEqual([{ kind: 'visual', file: 'a.html' }]))
test.each(['```\n' + V + '\n```', '~~~~\n```\n' + V + '\n~~~~'])('코드 블록 안은 글이다', (t) =>
  expect(answerParts(t)).toBeUndefined())
test.each(['::orca-visual{file="../a.html"}\n끝', '::orca-visual{title="x"}\n끝'])('틀린 줄은 글이다', (t) =>
  expect(answerParts(t)).toBeUndefined())
test('아홉째부터 over', () => {
  const parts = answerParts(Array(9).fill(V).join('\n'))!
  expect(parts.filter((p) => p.kind === 'visual' && p.over)).toHaveLength(1)
  expect(parts[8]).toMatchObject({ over: true })
})
test('쓰이는 중인 마지막 줄', () =>
  expect(answerParts('앞\n::orca-vis')).toEqual([
    { kind: 'text', text: '앞\n' },
    { kind: 'text', text: '::orca-vis', pending: true },
  ]))
test('CRLF', () => expect(answerParts(`앞\r\n${V}\r\n뒤`)?.[1]).toMatchObject({ file: 'a.html' }))
```

`agent-items.test.ts`: `assistant` 항목은 `parts`와 원래 `text`를 모두 갖고, `user`·`reasoning` 항목은 같은 글이어도 `parts`가 없다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm --filter @krill/orca-client test answer-parts agent-items`
Expected: FAIL(`answerParts`가 없음)

- [ ] **Step 3: 구현**

`src/orca.ts`에서 `parseNativeChatVisualDirectiveLine`, `isPendingNativeChatVisualDirectiveTail`, `NATIVE_CHAT_VISUAL_MAX_PER_MESSAGE`를 export한다. 코드 블록 판정은 orca가 내보내지 않으므로(`fenceStep`) 같은 규칙을 `answer-parts.ts`에 쓰고 출처를 주석에 남긴다. 닫힌 그림 줄이 마지막 줄이어도 pending이 아니라 그림으로 본다. 빈 글 조각은 넣지 않는다. 그림 줄 바로 뒤의 줄바꿈 하나는 그림 줄에 딸린 것으로 보고 뺀다.

- [ ] **Step 4: 통과 확인** — 같은 명령. Expected: PASS
- [ ] **Step 5: 커밋** — `feat(orca-client): 답을 글과 그림 자리로 나누기`

---

### Task 3: 그림 읽기와 서버 경로

**Files:**
- Create: `packages/orca-client/src/visual-read.ts`, `packages/orca-client/test/visual-read.test.ts`, `packages/server/src/visual-routes.ts`, `packages/server/test/visual-routes.test.ts`
- Modify: `packages/protocol/src/agent.ts`, `packages/orca-client/src/{orca,index}.ts`, `packages/server/src/{orca-deps,hosts-service,http}.ts`, `packages/server/test/fake-orca.ts`, `packages/orca-client/conformance/visuals.conformance.test.ts`, `packages/orca-client/NOTICE.md`

**Interfaces — Produces:**

```ts
// protocol
export type AgentVisual =
  /** isolated: 로컬 이미지가 들어 있어 외부 주소와 그림의 스크립트를 막는다. links: 이때 열 수 있는 링크. */
  | { ok: true; html: string; isolated: boolean; links: string[] }
  | { ok: false; reason: 'missing' | 'unreadable' | 'unsupported' }

// orca-client
export type VisualLang = 'ko' | 'en'
export async function readAgentVisual(
  conn: OrcaConnection, sessionId: string, file: string,
  o: { lang: VisualLang; signal?: AbortSignal },
): Promise<AgentVisual>

// 서버
GET /api/v1/hosts/:id/visual?session=&file=&lang=  →  200 AgentVisual | 400 | toApiError
export function mountVisualRoutes(app: Hono, hosts: HostsService): void
// HostsService
visualFor(id: string): { conn: OrcaConnection; read: OrcaDeps['readAgentVisual'] }
```

- [ ] **Step 1: 연결기의 실패하는 시험**

가짜 orca 응답으로 다음을 단언한다.

| 시험 | 응답 | 결과 |
| --- | --- | --- |
| 이미지 없는 그림 | `readVisual` 성공 | `{ok:true, isolated:false, links:[]}`, html 그대로 |
| 로컬 이미지를 나눠 읽는다 | `readVisualImage` 두 번(offset 0, 이어서) | html에 `data:image/png;base64,`, `isolated:true`, `<a href="https://a.test/">`가 `links`에 있음 |
| 이미지 하나만 실패 | 한 장 `not_found` | `ok:true`, `isolated:true`, 그 자리에 `이미지가 없습니다`(`lang:'en'`이면 `Image not found`) |
| `not_found`, `session_not_found` | | `missing` |
| `not_a_file`, `outside_folder`, `too_large`, `not_text`, `unsupported_location` | | `unreadable` |
| 메서드를 모르는 orca(`method_not_found`) | RPC 오류 | `unsupported` |
| 모르는 오류 값 `weird` | | `UnexpectedOrcaResponse`(메서드 이름 포함) |
| 중간에 `signal` 중단 | 이미지 3장 | 중단 뒤 `readVisualImage`를 더 부르지 않고 `AbortError` |

Run: `pnpm --filter @krill/orca-client test visual-read` → Expected: FAIL

- [ ] **Step 2: `readAgentVisual` 구현**

`callOrca`에 `AGENT_CLIENT_CAPABILITIES`를 준다. 이미지는 orca의 `readNativeChatVisualImages`와 `composeNativeChatVisualPage`로 읽고 합친다(나눠 읽기와 한도가 이미 들어 있다). `isolated`는 로컬 이미지를 가리키는 자리가 하나라도 있으면, 읽기에 실패했어도 `true`다.

Run: 같은 명령 → Expected: PASS

- [ ] **Step 3: 서버 경로의 실패하는 시험**

- 성공하면 가짜 연결기가 준 `AgentVisual`이 그대로 오고, `session`·`file`·`lang`이 전달된다. `lang`이 없거나 모르는 값이면 `ko`.
- `session`이나 `file`이 없으면 400 `bad_request`.
- 모르는 기기는 404, 연결 오류는 502이고 **로그에 파일 이름과 HTML이 없다**.
- 응답 머리에 `cache-control: no-store`와 `content-type: application/json`.
- 인증이 없으면 401. `/cli/v1/visual`은 404.
- 등록한 폰의 외부 포트에서도 200(`external.test.ts`의 방식).
- 요청이 끊기면 연결기에 준 `signal`이 중단된다.

Run: `pnpm --filter @krill/server test visual-routes` → Expected: FAIL

- [ ] **Step 4: 경로 구현, 통과 확인** — `git-routes.ts`와 같은 모양으로 만들고 `http.ts`에서 붙인다. `c.req.raw.signal`을 넘긴다. Expected: PASS
- [ ] **Step 5: 적합성 시험을 `readAgentVisual`로 바꿔 맥북·맥미니에서 다시 실행** — Expected: PASS
- [ ] **Step 6: 커밋** — `feat(server): 채팅 그림을 이미지와 함께 읽는 경로`

---

### Task 4: 마크다운

**Files:**
- Create: `apps/web/src/agent/{Markdown.tsx,remark-breaks.ts,markdown.css}`, `apps/web/test/markdown.test.tsx`
- Modify: `apps/web/package.json`, `apps/web/src/agent/{AgentItems,AgentPane}.tsx`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/src/api/mock.ts`, `apps/web/test/agent-pane.test.tsx`, `apps/web/e2e/{agent-mock,mobile-mock}.spec.ts`

**Interfaces — Produces:**

```ts
export const Markdown: React.MemoExoticComponent<(p: { text: string }) => ReactNode>
/** 글 안의 줄바꿈 하나를 <br>로 바꾸는 remark 플러그인. */
export function remarkBreaks(): (tree: Root) => void
// AgentItems의 Props에 추가: 마지막 답이 쓰이는 중인지
working: boolean
```

- [ ] **Step 1: 실패하는 시험**

```tsx
const html = (text: string) => render(<I18nProvider lang="ko"><Markdown text={text} /></I18nProvider>).container
test('한국어 조사가 붙은 굵은 글씨', () =>
  expect(html('**서울(본사)**은 빠르다').querySelector('strong')?.textContent).toBe('서울(본사)'))
test('표와 할 일', () => {
  const c = html('| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] 끝')
  expect(c.querySelector('[data-scroll-x] table')).not.toBeNull()
  expect(c.querySelector('input[type=checkbox]')).toHaveProperty('disabled', true)
})
test('줄바꿈 하나를 지킨다', () => expect(html('가\n나').querySelectorAll('br')).toHaveLength(1))
test('HTML은 글자로 보인다', () => {
  const c = html('<img src=x onerror=alert(1)><b>굵게</b>')
  expect(c.querySelector('img, b')).toBeNull()
  expect(c.textContent).toContain('<b>굵게</b>')
})
test('이미지는 불러오지 않고 링크로 보인다', () => {
  const c = html('![그림](https://a.test/x.png)')
  expect(c.querySelector('img')).toBeNull()
  expect(c.querySelector('a')).toMatchObject({ href: 'https://a.test/x.png', textContent: '그림' })
})
test.each(['javascript:alert(1)', 'file:///etc/hosts', '/api/v1/hosts', 'mailto:a@b.c'])('%s는 글자', (u) => {
  const c = html(`[여기](${u})`)
  expect(c.querySelector('a')).toBeNull()
  expect(c.textContent).toBe('여기')
})
test('링크는 새 창으로 연다', () =>
  expect(html('https://a.test').querySelector('a')).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' }))
```

코드 블록: ` ```ts `에 언어 이름 `ts`와 **복사** 단추가 있고, 누르면 `clipboard.writeText`에 코드만(끝 줄바꿈 없이) 들어가며 단추가 `복사됨`으로 바뀐다. 복사가 거절되면 `복사하지 못함`.

`agent-pane.test.tsx`에 더한다.
- `user` 항목과 도구 출력의 `**굵게**`는 글자 그대로다.
- 마지막 답의 `pending` 조각은 `working`이면 보이지 않고, 끝나면 글로 보인다.
- 항목 하나만 바뀐 새 목록을 주면 나머지 답은 다시 그려지지 않는다(`Markdown`을 감싼 렌더 횟수로 확인).

Run: `pnpm --filter @krill/web test markdown agent-pane` → Expected: FAIL

- [ ] **Step 2: 구현**

`react-markdown`에 `remarkGfm`, `remarkCjkFriendly`, `remarkBreaks`를 준다. `rehype-raw`는 쓰지 않는다. `components`로 `a`, `img`, `table`, `pre`, `h1`~`h6`을 바꾼다. 제목 크기는 h1 17px, h2 16px, h3 15px, 나머지는 본문 크기. 표와 코드는 `data-scroll-x` 감싸개(`overflow-x:auto; max-width:100%`) 안에 둔다. `Item`은 `memo`로 감싸고 `AgentPane`의 `onApprove`는 `useCallback`으로 고정한다. 답에 `parts`가 있으면 조각 순서대로 그리고, 그림 조각은 Task 5 전까지 파일 이름 한 줄로 보인다.

Run: 같은 명령 → Expected: PASS

- [ ] **Step 3: 화면 시험**

가짜 API의 대화에 넓은 표, 중첩 목록, 긴 코드 줄이 든 답을 넣는다. 1440×900과 390×844에서 `[role=log]`의 부모가 `scrollWidth === clientWidth`이고 표 감싸개는 `scrollWidth > clientWidth`임을 단언한다.

Run: `pnpm --filter @krill/web e2e agent-mock mobile-mock` → Expected: PASS

- [ ] **Step 4: 빌드 크기 기록** — 추가 전후의 `pnpm --filter @krill/web build` JS 크기(원본·gzip)를 39번 문서에 적는다.
- [ ] **Step 5: 커밋** — `feat(web): 에이전트 답을 마크다운으로 보이기`

---

### Task 5: 그림 틀

**Files:**
- Create: `packages/orca-client/src/{visual-frame.orca.ts,visual-frame.ts}`, `packages/orca-client/test/visual-frame.test.ts`, `apps/web/src/agent/{Visual.tsx,VisualFrame.tsx,visual-theme.ts}`, `apps/web/test/visual.test.tsx`
- Modify: `packages/orca-client/{package.json,scripts/bundle.mjs,tsconfig.json,NOTICE.md}`, `apps/web/package.json`, `apps/web/src/agent/{AgentItems,AgentPane}.tsx`, `apps/web/src/api/{client,mock}.ts`, `apps/web/test/fake-client.ts`, `apps/web/src/i18n/{ko,en}.ts`

**Interfaces — Produces:**

```ts
// @krill/orca-client/visual-frame (브라우저에서 돈다. node: 모듈과 외부 패키지를 끌어오지 않는다)
export type VisualTheme = { colorScheme: 'light' | 'dark'; tokens: Readonly<Record<string, string>> }
export function newVisualChannel(): string
export function buildVisualDocument(a: { html: string; channel: string; theme: VisualTheme; isolated: boolean }): string
export function readVisualMessage(data: unknown, channel: string): { kind: 'size'; height: number } | { kind: 'open-link'; url: string } | null
export function visualThemeMessage(theme: VisualTheme, channel: string): object
export function createHeightGovernor(): { decide(reported: number, now: number): { kind: 'apply'; height: number } | { kind: 'defer'; retryInMs: number } | { kind: 'ignore' } }

// 웹
client.visual(hostId: string, sessionId: string, file: string, lang: 'ko' | 'en', signal?: AbortSignal): Promise<AgentVisual>
readVisualTheme(el: Element): VisualTheme
<VisualFrame visual={AgentVisual & { ok: true }} title={string} fill={boolean} onHeight={(px: number) => void} />
<Visual file={string} title={string | undefined} over={boolean} />   // 기기·세션·읽기 함수는 AgentItems의 context로 받는다
```

- [ ] **Step 1: 브라우저용 입구의 실패하는 시험**

- 묶음 `out/visual-frame.mjs`에 `node:` import와 외부 패키지가 없다.
- `isolated:false` 문서의 CSP에 설계의 주소 여섯 곳과 `connect-src 'none'`이 있다. `isolated:true`에는 `https://`가 없고 `script-src 'nonce-`로 시작한다. CSP는 그림의 HTML보다 앞에 있다.
- `readVisualMessage`는 채널이 다르거나 `javascript:` 링크면 `null`이고, 스크롤 메시지도 `null`이다.

Run: `pnpm --filter @krill/orca-client test visual-frame` → Expected: FAIL

- [ ] **Step 2: 구현** — `bundle.mjs`에 두 번째 묶음(`platform:'browser'`)을 더하고 외부 import가 있으면 실패로 끝낸다. `package.json`의 `exports`에 `./visual-frame`을 더한다. `apps/web`의 `dev`·`build`는 묶음을 먼저 만든다. Expected: PASS

- [ ] **Step 3: 웹의 실패하는 시험**

- iframe의 `sandbox`가 정확히 `allow-scripts`이고 `referrerpolicy`가 `no-referrer`, `title`이 그림 제목(없으면 파일 이름)이다.
- 이유 글: `missing` → `그림 파일이 없습니다.`, `unreadable` → `그림을 열 수 없습니다(너무 크거나 HTML이 아님).`, `unsupported` → `이 기기의 orca를 업데이트해야 볼 수 있습니다.`, 요청 실패 → `그림을 읽지 못했습니다.`와 **다시 시도**(누르면 다시 읽음), `over` → `그림이 너무 많아 표시하지 않았습니다.`와 파일 이름이고 읽기 요청이 없다.
- 높이 메시지는 **보낸 창이 그 iframe이고 채널이 맞을 때만** 듣는다. 다른 창에서 온 같은 메시지는 버린다. 5000은 4000, 10은 80이 된다.
- 링크 메시지는 `document.activeElement`가 그 iframe이고 `navigator.userActivation.isActive`일 때만 `window.open(url, '_blank', 'noopener,noreferrer')`를 부른다. 둘 중 하나라도 아니면 열지 않는다. `userActivation`이 없는 브라우저에서도 열지 않는다. `isolated`면 `links`에 있는 주소만 연다.
- 새로 고침을 두 번 눌러 첫 응답이 나중에 와도 두 번째 내용이 남는다. 컴포넌트가 사라지면 요청이 중단된다.
- `html.light`를 켜면 틀을 다시 만들지 않고 테마 메시지를 보낸다.
- 크게 보기는 `role="dialog"`로 뜨고 Esc와 닫기로 닫힌다. 폰에서는 화면을 꽉 채운다.

Run: `pnpm --filter @krill/web test visual` → Expected: FAIL

- [ ] **Step 4: 구현**

테마는 `.kr` 요소의 계산된 값을 읽고, `document.documentElement`의 `class`·`style` 변화를 지켜본다. 대응은 다음과 같다.

| 그림이 쓰는 이름 | krill |
| --- | --- |
| `--background`, `--foreground` | `--bg`, `--text` |
| `--card`, `--popover` (+`-foreground`) | `--surface`, `--menu` (`--text`) |
| `--primary`, `--primary-foreground` | `--accent`, `#1a1408` |
| `--secondary`, `--muted`, `--accent` | `--hover`, `--panel`, `--active` |
| `--secondary-foreground`, `--accent-foreground` | `--text` |
| `--muted-foreground` | `--muted` |
| `--destructive`, `--destructive-foreground` | `--redtext`, `--bg` |
| `--border`, `--input`, `--ring` | `--line2`, `--line3`, `--accent` |
| `--radius` | `8px` |
| `--font-sans`, `--font-mono` | 본문 글꼴, `'JetBrains Mono', ui-monospace, monospace` |
| `--chart-1`…`--chart-5` | `--blue`, `--green`, `--accent`, `--purple`, `--ref` |

크게 보기는 같은 `AgentVisual`로 새 틀을 만든다(`fill`이면 높이 100%). 그림 안을 누른 뒤에는 키 입력이 틀로 가서 Esc가 닿지 않는다. 닫기 단추는 늘 보이게 한다.

Run: 같은 명령 → Expected: PASS

- [ ] **Step 5: 커밋** — `feat(web): 채팅 그림을 격리된 틀에 띄우기`

---

### Task 6: 스크롤과 긴 채팅

**Files:**
- Create: `apps/web/src/agent/use-stick.ts`, `apps/web/test/use-stick.test.tsx`, `apps/web/e2e/visual-mock.spec.ts`
- Modify: `apps/web/src/agent/{AgentPane,Visual}.tsx`, `apps/web/src/api/mock.ts`, `apps/web/playwright.config.ts`

**Interfaces — Produces:**

```ts
/** 바닥에 있으면 내용이 늘어도 바닥에 머물고, 위를 읽는 중이면 읽던 줄을 지킨다. */
export function useStick(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>): {
  onScroll(): void
  /** 그림이 높이를 바꾸기 직전에 부른다. 화면보다 위에 있는 그림이면 늘어난 만큼 스크롤을 옮긴다. */
  beforeResize(el: Element, delta: number): void
}
```

- [ ] **Step 1: 실패하는 시험**

- 바닥에서 내용 높이가 300 늘면 `scrollTop`이 새 바닥이다. 바닥에서 40px 넘게 올라가 있으면 그대로다.
- `CSS.supports('overflow-anchor', 'auto')`가 거짓이면 화면 위쪽 그림의 `beforeResize(el, 200)`이 `scrollTop`을 200 더한다. 참이면 브라우저가 하므로 더하지 않는다. 화면 안이나 아래의 그림은 어느 쪽이든 더하지 않는다.
- 화면에서 800px 넘게 떨어진 그림은 iframe이 없고 마지막 높이의 빈자리가 남는다. 돌아오면 요청 없이 다시 뜬다.
- 탭이 숨겨져 크기가 0이 된 것은 멀어진 것으로 보지 않는다.

Run: `pnpm --filter @krill/web test use-stick visual` → Expected: FAIL

- [ ] **Step 2: 구현** — 내용 요소의 `ResizeObserver`와 그림의 `IntersectionObserver`(`root`는 스크롤 요소, `rootMargin: '800px 0px'`). 기존 `useLayoutEffect`는 그대로 둔다. Expected: PASS

- [ ] **Step 3: 화면 시험**

`visual-mock.spec.ts`만 Chromium과 WebKit 두 프로젝트로 돌도록 `apps/web/playwright.config.ts`에 더한다.

`?mock=1&visuals=20`으로 그림 20개인 대화를 연다.
- 열면 바닥에 있고, 그림이 다 떠도 바닥에 있다.
- 위로 훑는 동안 동시에 있는 iframe이 8개를 넘지 않고, 200ms를 넘는 멈춤이 없다(`requestAnimationFrame` 간격).
- 가운데 글 한 줄의 화면 위치가 위쪽 그림이 뜨는 동안 2px 넘게 움직이지 않는다.

Run: `pnpm --filter @krill/web e2e visual-mock` → Expected: PASS

- [ ] **Step 4: 커밋** — `feat(web): 그림이 늦게 떠도 읽던 자리 지키기`

---

### Task 7: 틀 이동 차단과 공격 시험

**Files:**
- Create: `apps/web/e2e/visual-attack.spec.ts`, `apps/desktop/test/visual-frame.test.ts`
- Modify: `apps/web/index.html`, `apps/desktop/src/main.ts`, `apps/web/src/api/mock.ts`, `apps/web/test/pwa-boot.test.tsx`

- [ ] **Step 1: 실패하는 시험**

공격용 그림이 다음을 시도하고, 시험은 시도마다 받은 요청과 화면 상태를 확인한다.

| 시도 | 기대 |
| --- | --- |
| `document.cookie`, `localStorage`, `parent.document` 읽기 | 예외 |
| `fetch('/api/v1/hosts')`, `fetch('https://evil.test')`, WebSocket, `<img src="https://evil.test/x">` | 요청 0건 |
| 폼 제출, `window.open`, 안쪽 iframe | 요청 0건, 새 창 0개 |
| `location.href='https://evil.test'`, `data:` 이동, meta refresh | 요청 0건, krill 화면 주소 그대로 |
| 스크립트에서 채널을 읽어 링크 열기 메시지 직접 보내기(누르지 않음) | 열린 창 0개 |
| 로컬 이미지가 든 그림의 `<script>`와 허용 주소의 이미지 | 실행 안 됨, 요청 0건 |

`evil.test`는 시험이 `route`로 받아 세며 실제로 나가지 않는다. 데스크톱 시험은 같은 이동 세 가지를 실제 창에서 하고 `shell.openExternal`도 불리지 않았음을 확인한다. `pwa-boot`는 `index.html`에 `frame-src 'none'`이 있음을 확인한다.

Run: `pnpm --filter @krill/web e2e visual-attack`, `pnpm --filter @krill/desktop test visual-frame`
Expected: 이동 관련 항목이 FAIL. 나머지는 Task 5에서 이미 막혀 PASS일 수 있다. 그때는 `sandbox`와 CSP를 잠시 풀어 시험이 실제로 잡아내는지 확인하고 되돌린다.

- [ ] **Step 2: 구현**

`index.html`에 `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">`를 넣는다. 응답 머리 대신 meta를 쓰면 개발 서버, 서비스 워커에 저장된 화면, 맥 창, 폰에 모두 걸린다. `main.ts`는 `will-frame-navigate`에서 본 화면이 아닌 틀의 `about:srcdoc`·`about:blank` 밖 이동을 막는다.

- [ ] **Step 3: 통과 확인** — 같은 명령과 `pnpm --filter @krill/web e2e:pwa`. Expected: PASS
- [ ] **Step 4: 커밋** — `feat(desktop): 채팅 그림이 다른 주소로 가지 못하게`

---

### Task 8: 실제 확인과 마무리

**Files:** Modify: `docs/analysis/39-c8-chat-visuals.md`, 설계 문서의 상태

- [ ] **Step 1: 전체 검사** — `pnpm check`, `pnpm --filter @krill/web e2e`, 맥북·맥미니 적합성. Expected: 모두 통과
- [ ] **Step 2: 실제 확인(설치 전, 개발 실행)**

시험용 워크트리의 새 채팅으로 완료 기준을 하나씩 확인한다.
1. "차트로 보여 줘"라고만 했을 때 맥 창, iOS 시뮬레이터, Android 에뮬레이터에서 그 자리에 뜬다.
2. 테마 바꾸기, 크게 보기, 새로 고침(파일을 고치게 한 뒤), 링크.
3. 맥미니 채팅에서 1번.
4. 로컬 이미지가 든 그림과 `/clear` 앞뒤의 그림.
5. 표, 중첩 목록, 코드, 조사가 붙은 굵은 글씨가 든 답을 세 화면에서 보고 옆으로 밀리지 않는지 확인.

시험용 채팅·워크트리는 대상을 출력한 뒤 지운다.

- [ ] **Step 3: 결과 문서와 커밋** — `docs(analysis): 채팅 그림·마크다운 결과`

앱 교체, main 병합, 푸시는 이 계획에 들어 있지 않다. 결과를 보고하고 따로 허락을 받는다.
