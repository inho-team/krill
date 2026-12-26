# krill commands and skills stage 6-1 (chat visuals and Markdown) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show visuals an agent put in its answer isolated at that place in the krill chat, and show text answers as Markdown. The same in the Mac window and on the phone.

**Architecture:** orca-client splits an answer into text and visual places (`parts`), and reads the visual file and the local images in it and combines them into one HTML. The server serves this through one read route. The web makes an isolated document with the browser entry of orca-client (`@krill/orca-client/visual-frame`) and shows it in an iframe. orca's line syntax and frame message names do not appear in web code.

**Tech Stack:** TypeScript, esbuild, Hono, zod, React 19, react-markdown, remark-gfm, remark-cjk-friendly, vitest, Playwright, Electron.

**Spec:** `docs/superpowers/specs/2026-12-20-krill-chat-visuals-design.md`

## Global Constraints

- Work in the branch `c8-chat-visuals` and a separate worktree. Do not change the branch of the shared checkout.
- The only new runtime dependencies are `react-markdown`, `remark-gfm` and `remark-cjk-friendly` in `apps/web`.
- orca code is not copied but imported from the pinned commit. The files taken are listed in `packages/orca-client/NOTICE.md`.
- The iframe uses only `sandbox="allow-scripts"`. `allow-same-origin` is never added for any reason.
- Visual height 80~4000px, 8 per answer, HTML 512KB, 8MB per image, 16MB and 32 images in total per visual.
- The visual route is only under `/api/v1`. It is not under `/cli/v1`.
- HTML, file paths and titles are not left in logs.
- Markdown is used only for agent answers (`assistant`). Only `http` and `https` links can be pressed.
- Screen texts go in both `ko.ts` and `en.ts`. Code comments and documents in Korean.
- Use only test chats and worktrees, and print targets before deleting. Original screen captures are not committed.
- `pnpm check` passes before committing. Commit format `area(scope): Korean summary`.

## Review Focus

- A visual's script sends the open-link message itself without a person pressing → nothing opens (Task 5).
- While reading above, a visual higher up appears late and its height grows → the line being read does not shift. Safari has no automatic correction (Task 6).
- Only up to `::orca-vis` has arrived while the answer is being written → the symbols do not flicker, and wrong lines of a finished answer show as text (Tasks 2, 4).
- Reload is pressed repeatedly or the chat is closed while reading → a late old response does not cover the new visual, and reading stops (Tasks 3, 5).
- Only one image cannot be read → the whole visual does not disappear, and the reason shows only in that image's place (Task 3).

## File structure

| File | Responsibility |
| --- | --- |
| `packages/protocol/src/agent.ts` | `AgentPart`, `AgentVisual` types |
| `packages/orca-client/src/answer-parts.ts` | Splits an answer into text and visual places |
| `packages/orca-client/src/visual-read.ts` | Reads and combines the visual and local images |
| `packages/orca-client/src/visual-frame.orca.ts`, `visual-frame.ts` | Browser entry: isolated document, message interpretation, height adjustment |
| `packages/server/src/visual-routes.ts` | Read route |
| `apps/web/src/agent/Markdown.tsx`, `remark-breaks.ts`, `markdown.css` | Markdown |
| `apps/web/src/agent/Visual.tsx` | Title row, reading, reason text, expanding |
| `apps/web/src/agent/VisualFrame.tsx`, `visual-theme.ts` | One iframe and the theme |
| `apps/web/src/agent/use-stick.ts` | Sticking to the bottom and keeping the reading place |

---

### Task 1: Checking the premises

These are the three things the design said to check first. **If even one does not work, stop and decide again with the user.** Only for number 2, if one side cannot be read, go on by showing the reason.

**Files:**
- Create: `packages/orca-client/conformance/visuals.conformance.test.ts`, `spikes/c8-visual-frame/server.mjs`, `docs/analysis/39-c8-chat-visuals.md`
- Modify: `docs/analysis/README.md` (add number 39 to the list)

- [ ] **Step 1: Prepare the work**

Link `docs/references` to the clone of the main checkout (not to be committed) and run `pnpm install` and `pnpm check`.
Expected: all pass. A failure is a problem of this branch's starting point, so find the cause first.

- [ ] **Step 2: Conformance test reading a real visual**

Create a Claude chat in a test worktree and tell it to write `probe.html` (with a small PNG put in as `<img src="probe.png">`) in `ORCA_CHAT_SCRATCH_DIR` and to put a visual line in its answer. Assert the following.

```ts
expect(read).toMatchObject({ ok: true, html: expect.stringContaining('probe.png') })
expect(image).toMatchObject({ ok: true, mimeType: 'image/png', offset: 0 })
expect(answer).toMatch(/^::orca-visual\{file="probe\.html"/m)
```

Then send `/clear`, have it make a new visual `after.html`, and print the results of reading both files with the chat's session ID (recorded, not asserted).

Run: `KRILL_CONFORMANCE_HOST=macbook pnpm --filter @krill/orca-client conformance visuals`, and the same command with `remote-mac`
Expected: PASS on both devices. At the end, print the test chats and worktrees and then delete them. On the Windows host the agents are signed out, so write only as far as it works.

- [ ] **Step 3: Check the frame in each browser**

`spikes/c8-visual-frame/server.mjs` serves a page with `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">`. In it are four `srcdoc` frames with `sandbox="allow-scripts"`: ① text only ② `location.href='https://example.com'` ③ `location.href='data:text/html,x'` ④ `<meta http-equiv="refresh" content="0;url=https://example.com">`. The page shows in text whether each frame still answers messages after 2 seconds.

Open it in Electron (the version of the repository), Safari on the Mac, Safari in the iOS simulator and Chrome in the Android emulator (`krill-api36`).
Expected: ① appears in all four places. With ②~④ no request goes out to `example.com` anywhere.

- [ ] **Step 4: Write the results in `docs/analysis/39-c8-chat-visuals.md` and commit**

```bash
git commit -m "test(orca-client): check the premises of reading chat visuals and frame isolation"
```

---

### Task 2: Splitting an answer into text and visuals

**Files:**
- Create: `packages/orca-client/src/answer-parts.ts`, `packages/orca-client/test/answer-parts.test.ts`
- Modify: `packages/protocol/src/agent.ts`, `packages/orca-client/src/orca.ts`, `packages/orca-client/src/agent-items.ts`, `packages/orca-client/test/agent-items.test.ts`, `packages/orca-client/NOTICE.md`

**Interfaces — Produces:**

```ts
// protocol/src/agent.ts
export type AgentPart =
  /** pending: the last line, which may be a visual line still being written. Once the answer ends it is plain text. */
  | { kind: 'text'; text: string; pending?: true }
  /** over: past the number that can be shown in one answer. */
  | { kind: 'visual'; file: string; title?: string; over?: true }
// Added to AgentItem. Present only when there is a visual line or the last line is pending.
parts?: AgentPart[]

// orca-client/src/answer-parts.ts
export function answerParts(text: string): AgentPart[] | undefined
```

- [ ] **Step 1: Failing tests**

```ts
const V = '::orca-visual{file="a.html" title="Latency"}'
test('splits visual lines at their places', () => {
  expect(answerParts(`before\n\n${V}\n\nafter`)).toEqual([
    { kind: 'text', text: 'before\n\n' },
    { kind: 'visual', file: 'a.html', title: 'Latency' },
    { kind: 'text', text: '\nafter' },
  ])
})
test('makes nothing without a visual', () => expect(answerParts('plain text')).toBeUndefined())
test('no title when there is none', () =>
  expect(answerParts('::orca-visual{file="a.html"}')).toEqual([{ kind: 'visual', file: 'a.html' }]))
test.each(['```\n' + V + '\n```', '~~~~\n```\n' + V + '\n~~~~'])('inside a code block it is text', (t) =>
  expect(answerParts(t)).toBeUndefined())
test.each(['::orca-visual{file="../a.html"}\nend', '::orca-visual{title="x"}\nend'])('a wrong line is text', (t) =>
  expect(answerParts(t)).toBeUndefined())
test('over from the ninth', () => {
  const parts = answerParts(Array(9).fill(V).join('\n'))!
  expect(parts.filter((p) => p.kind === 'visual' && p.over)).toHaveLength(1)
  expect(parts[8]).toMatchObject({ over: true })
})
test('the last line still being written', () =>
  expect(answerParts('before\n::orca-vis')).toEqual([
    { kind: 'text', text: 'before\n' },
    { kind: 'text', text: '::orca-vis', pending: true },
  ]))
test('CRLF', () => expect(answerParts(`before\r\n${V}\r\nafter`)?.[1]).toMatchObject({ file: 'a.html' }))
```

`agent-items.test.ts`: `assistant` items have both `parts` and the original `text`, and `user` and `reasoning` items have no `parts` even with the same text.

- [ ] **Step 2: Confirm it fails**

Run: `pnpm --filter @krill/orca-client test answer-parts agent-items`
Expected: FAIL (`answerParts` is missing)

- [ ] **Step 3: Implement**

Export `parseNativeChatVisualDirectiveLine`, `isPendingNativeChatVisualDirectiveTail` and `NATIVE_CHAT_VISUAL_MAX_PER_MESSAGE` from `src/orca.ts`. orca does not export its code block decision (`fenceStep`), so the same rule is written in `answer-parts.ts` with the source in a comment. A closed visual line is a visual, not pending, even if it is the last line. Empty text pieces are left out. The one line break right after a visual line counts as part of the visual line and is removed.

- [ ] **Step 4: Confirm it passes** — same command. Expected: PASS
- [ ] **Step 5: Commit** — `feat(orca-client): split an answer into text and visual places`

---

### Task 3: Reading visuals and the server route

**Files:**
- Create: `packages/orca-client/src/visual-read.ts`, `packages/orca-client/test/visual-read.test.ts`, `packages/server/src/visual-routes.ts`, `packages/server/test/visual-routes.test.ts`
- Modify: `packages/protocol/src/agent.ts`, `packages/orca-client/src/{orca,index}.ts`, `packages/server/src/{orca-deps,hosts-service,http}.ts`, `packages/server/test/fake-orca.ts`, `packages/orca-client/conformance/visuals.conformance.test.ts`, `packages/orca-client/NOTICE.md`

**Interfaces — Produces:**

```ts
// protocol
export type AgentVisual =
  /** isolated: has local images, so external addresses and the visual's scripts are blocked. links: links that can be opened then. */
  | { ok: true; html: string; isolated: boolean; links: string[] }
  | { ok: false; reason: 'missing' | 'unreadable' | 'unsupported' }

// orca-client
export type VisualLang = 'ko' | 'en'
export async function readAgentVisual(
  conn: OrcaConnection, sessionId: string, file: string,
  o: { lang: VisualLang; signal?: AbortSignal },
): Promise<AgentVisual>

// server
GET /api/v1/hosts/:id/visual?session=&file=&lang=  →  200 AgentVisual | 400 | toApiError
export function mountVisualRoutes(app: Hono, hosts: HostsService): void
// HostsService
visualFor(id: string): { conn: OrcaConnection; read: OrcaDeps['readAgentVisual'] }
```

- [ ] **Step 1: Failing tests of the connector**

Assert the following with fake orca responses.

| Test | Response | Result |
| --- | --- | --- |
| A visual without images | `readVisual` succeeds | `{ok:true, isolated:false, links:[]}`, html unchanged |
| Reads a local image in pieces | `readVisualImage` twice (offset 0, then the rest) | `data:image/png;base64,` in the html, `isolated:true`, `<a href="https://a.test/">` is in `links` |
| Only one image fails | One is `not_found` | `ok:true`, `isolated:true`, `이미지가 없습니다` (Korean) in its place, or `Image not found` with `lang:'en'` |
| `not_found`, `session_not_found` | | `missing` |
| `not_a_file`, `outside_folder`, `too_large`, `not_text`, `unsupported_location` | | `unreadable` |
| An orca that does not know the method (`method_not_found`) | RPC error | `unsupported` |
| Unknown error value `weird` | | `UnexpectedOrcaResponse` (includes the method name) |
| Stopped midway by `signal` | 3 images | After stopping, `readVisualImage` is not called again and it is an `AbortError` |

Run: `pnpm --filter @krill/orca-client test visual-read` → Expected: FAIL

- [ ] **Step 2: Implement `readAgentVisual`**

Give `AGENT_CLIENT_CAPABILITIES` to `callOrca`. Images are read and combined with orca's `readNativeChatVisualImages` and `composeNativeChatVisualPage` (reading in pieces and limits are already in them). `isolated` is `true` if there is even one place pointing to a local image, even if reading it failed.

Run: same command → Expected: PASS

- [ ] **Step 3: Failing tests of the server route**

- On success the `AgentVisual` given by the fake connector comes as is, and `session`, `file` and `lang` are passed on. If `lang` is missing or unknown, `ko`.
- 400 `bad_request` without `session` or `file`.
- An unknown device is 404, a connection error 502, and **the log has no file name or HTML**.
- `cache-control: no-store` and `content-type: application/json` in the response headers.
- 401 without authentication. `/cli/v1/visual` is 404.
- 200 on the external port of a registered phone too (the way of `external.test.ts`).
- When the request is cut, the `signal` given to the connector is aborted.

Run: `pnpm --filter @krill/server test visual-routes` → Expected: FAIL

- [ ] **Step 4: Implement the route and confirm it passes** — made in the same shape as `git-routes.ts` and attached in `http.ts`. It passes `c.req.raw.signal`. Expected: PASS
- [ ] **Step 5: Change the conformance test to `readAgentVisual` and run it again on the local Mac and the remote Mac** — Expected: PASS
- [ ] **Step 6: Commit** — `feat(server): route that reads chat visuals with their images`

---

### Task 4: Markdown

**Files:**
- Create: `apps/web/src/agent/{Markdown.tsx,remark-breaks.ts,markdown.css}`, `apps/web/test/markdown.test.tsx`
- Modify: `apps/web/package.json`, `apps/web/src/agent/{AgentItems,AgentPane}.tsx`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/src/api/mock.ts`, `apps/web/test/agent-pane.test.tsx`, `apps/web/e2e/{agent-mock,mobile-mock}.spec.ts`

**Interfaces — Produces:**

```ts
export const Markdown: React.MemoExoticComponent<(p: { text: string }) => ReactNode>
/** A remark plugin that turns a single line break in text into <br>. */
export function remarkBreaks(): (tree: Root) => void
// Added to the Props of AgentItems: whether the last answer is still being written
working: boolean
```

- [ ] **Step 1: Failing tests**

```tsx
const html = (text: string) => render(<I18nProvider lang="ko"><Markdown text={text} /></I18nProvider>).container
test('bold text followed by a Korean particle', () =>
  expect(html('**서울(본사)**은 빠르다').querySelector('strong')?.textContent).toBe('서울(본사)'))
test('tables and tasks', () => {
  const c = html('| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done')
  expect(c.querySelector('[data-scroll-x] table')).not.toBeNull()
  expect(c.querySelector('input[type=checkbox]')).toHaveProperty('disabled', true)
})
test('keeps a single line break', () => expect(html('a\nb').querySelectorAll('br')).toHaveLength(1))
test('HTML shows as characters', () => {
  const c = html('<img src=x onerror=alert(1)><b>bold</b>')
  expect(c.querySelector('img, b')).toBeNull()
  expect(c.textContent).toContain('<b>bold</b>')
})
test('images are not loaded but show as links', () => {
  const c = html('![picture](https://a.test/x.png)')
  expect(c.querySelector('img')).toBeNull()
  expect(c.querySelector('a')).toMatchObject({ href: 'https://a.test/x.png', textContent: 'picture' })
})
test.each(['javascript:alert(1)', 'file:///etc/hosts', '/api/v1/hosts', 'mailto:a@b.c'])('%s is plain characters', (u) => {
  const c = html(`[here](${u})`)
  expect(c.querySelector('a')).toBeNull()
  expect(c.textContent).toBe('here')
})
test('links open in a new window', () =>
  expect(html('https://a.test').querySelector('a')).toMatchObject({ target: '_blank', rel: 'noopener noreferrer' }))
```

Code blocks: ` ```ts ` has the language name `ts` and a **Copy** button; pressing it puts only the code (without the final line break) in `clipboard.writeText` and the button changes to `Copied`. If copying is refused, `Couldn't copy`.

Added to `agent-pane.test.tsx`.
- `**bold**` in `user` items and tool output stays as characters.
- The `pending` piece of the last answer is not shown while `working`, and shows as text when it ends.
- Given a new list where only one item changed, the other answers are not drawn again (checked by the render count of a wrapped `Markdown`).

Run: `pnpm --filter @krill/web test markdown agent-pane` → Expected: FAIL

- [ ] **Step 2: Implement**

Give `remarkGfm`, `remarkCjkFriendly` and `remarkBreaks` to `react-markdown`. `rehype-raw` is not used. `a`, `img`, `table`, `pre` and `h1`~`h6` are replaced through `components`. Heading sizes are h1 17px, h2 16px, h3 15px, and the rest body size. Tables and code go inside a `data-scroll-x` wrapper (`overflow-x:auto; max-width:100%`). `Item` is wrapped in `memo` and `onApprove` of `AgentPane` is fixed with `useCallback`. If an answer has `parts`, the pieces are drawn in order, and until Task 5 a visual piece shows as one line with the file name.

Run: same command → Expected: PASS

- [ ] **Step 3: Screen test**

Put an answer with a wide table, nested lists and long code lines in the conversation of the fake API. At 1440×900 and 390×844, assert that the parent of `[role=log]` has `scrollWidth === clientWidth` and the table wrapper has `scrollWidth > clientWidth`.

Run: `pnpm --filter @krill/web e2e agent-mock mobile-mock` → Expected: PASS

- [ ] **Step 4: Record the build size** — write in document 39 the JS size (original and gzip) of `pnpm --filter @krill/web build` before and after the addition.
- [ ] **Step 5: Commit** — `feat(web): show agent answers as Markdown`

---

### Task 5: The visual frame

**Files:**
- Create: `packages/orca-client/src/{visual-frame.orca.ts,visual-frame.ts}`, `packages/orca-client/test/visual-frame.test.ts`, `apps/web/src/agent/{Visual.tsx,VisualFrame.tsx,visual-theme.ts}`, `apps/web/test/visual.test.tsx`
- Modify: `packages/orca-client/{package.json,scripts/bundle.mjs,tsconfig.json,NOTICE.md}`, `apps/web/package.json`, `apps/web/src/agent/{AgentItems,AgentPane}.tsx`, `apps/web/src/api/{client,mock}.ts`, `apps/web/test/fake-client.ts`, `apps/web/src/i18n/{ko,en}.ts`

**Interfaces — Produces:**

```ts
// @krill/orca-client/visual-frame (runs in the browser. It pulls in no node: modules or external packages)
export type VisualTheme = { colorScheme: 'light' | 'dark'; tokens: Readonly<Record<string, string>> }
export function newVisualChannel(): string
export function buildVisualDocument(a: { html: string; channel: string; theme: VisualTheme; isolated: boolean }): string
export function readVisualMessage(data: unknown, channel: string): { kind: 'size'; height: number } | { kind: 'open-link'; url: string } | null
export function visualThemeMessage(theme: VisualTheme, channel: string): object
export function createHeightGovernor(): { decide(reported: number, now: number): { kind: 'apply'; height: number } | { kind: 'defer'; retryInMs: number } | { kind: 'ignore' } }

// web
client.visual(hostId: string, sessionId: string, file: string, lang: 'ko' | 'en', signal?: AbortSignal): Promise<AgentVisual>
readVisualTheme(el: Element): VisualTheme
<VisualFrame visual={AgentVisual & { ok: true }} title={string} fill={boolean} onHeight={(px: number) => void} />
<Visual file={string} title={string | undefined} over={boolean} />   // device, session and read function come from the context of AgentItems
```

- [ ] **Step 1: Failing tests of the browser entry**

- The bundle `out/visual-frame.mjs` has no `node:` imports or external packages.
- The CSP of an `isolated:false` document has the six addresses of the design and `connect-src 'none'`. With `isolated:true` there is no `https://` and it starts with `script-src 'nonce-`. The CSP comes before the visual's HTML.
- `readVisualMessage` is `null` if the channel differs or the link is `javascript:`, and scroll messages are `null` too.

Run: `pnpm --filter @krill/orca-client test visual-frame` → Expected: FAIL

- [ ] **Step 2: Implement** — add a second bundle (`platform:'browser'`) to `bundle.mjs`, ending in failure if there is an external import. Add `./visual-frame` to `exports` of `package.json`. `dev` and `build` of `apps/web` make the bundle first. Expected: PASS

- [ ] **Step 3: Failing tests of the web**

- The iframe's `sandbox` is exactly `allow-scripts`, `referrerpolicy` is `no-referrer`, and `title` is the visual title (the file name if none).
- Reason texts: `missing` → `The visual file is missing.`, `unreadable` → `This visual can’t be opened (too large or not HTML).`, `unsupported` → `Update orca on this device to see visuals.`, request failure → `Couldn’t read the visual.` and **Try again** (pressing it reads again), `over` → `Too many visuals, so this one isn’t shown.` with the file name and no read request.
- Height messages are heard **only when the sending window is that iframe and the channel matches.** The same message from another window is discarded. 5000 becomes 4000 and 10 becomes 80.
- A link message calls `window.open(url, '_blank', 'noopener,noreferrer')` only when `document.activeElement` is that iframe and `navigator.userActivation.isActive`. If either is not so, nothing opens. It does not open in browsers without `userActivation` either. If `isolated`, only addresses in `links` open.
- When reload is pressed twice and the first response arrives later, the second content stays. When the component disappears, the request is aborted.
- Turning on `html.light` sends a theme message without making the frame again.
- Expanding opens it as `role="dialog"`, closed with Esc and Close. On the phone it fills the screen.

Run: `pnpm --filter @krill/web test visual` → Expected: FAIL

- [ ] **Step 4: Implement**

The theme reads computed values of the `.kr` element and watches changes of `class` and `style` of `document.documentElement`. The mapping is as follows.

| Name the visual uses | krill |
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
| `--font-sans`, `--font-mono` | Body font, `'JetBrains Mono', ui-monospace, monospace` |
| `--chart-1`…`--chart-5` | `--blue`, `--green`, `--accent`, `--purple`, `--ref` |

Expanding makes a new frame from the same `AgentVisual` (height 100% with `fill`). After pressing inside the visual, key input goes to the frame and Esc does not reach us. The close button is always visible.

Run: same command → Expected: PASS

- [ ] **Step 5: Commit** — `feat(web): show chat visuals in an isolated frame`

---

### Task 6: Scrolling and long chats

**Files:**
- Create: `apps/web/src/agent/use-stick.ts`, `apps/web/test/use-stick.test.tsx`, `apps/web/e2e/visual-mock.spec.ts`
- Modify: `apps/web/src/agent/{AgentPane,Visual}.tsx`, `apps/web/src/api/mock.ts`, `apps/web/playwright.config.ts`

**Interfaces — Produces:**

```ts
/** At the bottom it stays at the bottom when content grows, and while reading above it keeps the line being read. */
export function useStick(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>): {
  onScroll(): void
  /** Called right before a visual changes height. If the visual is above the screen, the scroll moves by the growth. */
  beforeResize(el: Element, delta: number): void
}
```

- [ ] **Step 1: Failing tests**

- When content height grows by 300 at the bottom, `scrollTop` is the new bottom. If scrolled up more than 40px from the bottom, it stays.
- If `CSS.supports('overflow-anchor', 'auto')` is false, `beforeResize(el, 200)` of a visual above the screen adds 200 to `scrollTop`. If true, the browser does it, so nothing is added. Visuals inside or below the screen add nothing in either case.
- A visual more than 800px away from the screen has no iframe, and an empty space of its last height remains. When it returns, it appears again without a request.
- Size becoming 0 because the tab is hidden does not count as being far away.

Run: `pnpm --filter @krill/web test use-stick visual` → Expected: FAIL

- [ ] **Step 2: Implement** — a `ResizeObserver` on the content element and an `IntersectionObserver` for visuals (`root` is the scroll element, `rootMargin: '800px 0px'`). The existing `useLayoutEffect` stays. Expected: PASS

- [ ] **Step 3: Screen test**

Add to `apps/web/playwright.config.ts` that only `visual-mock.spec.ts` runs in two projects, Chromium and WebKit.

Open a conversation with 20 visuals through `?mock=1&visuals=20`.
- On opening it is at the bottom, and still at the bottom after all visuals appear.
- While sweeping upward, there are never more than 8 iframes at once and no stall over 200ms (interval of `requestAnimationFrame`).
- The screen position of a text line in the middle does not move more than 2px while the visuals above appear.

Run: `pnpm --filter @krill/web e2e visual-mock` → Expected: PASS

- [ ] **Step 4: Commit** — `feat(web): keep the reading place when visuals appear late`

---

### Task 7: Blocking frame navigation and attack tests

**Files:**
- Create: `apps/web/e2e/visual-attack.spec.ts`, `apps/desktop/test/visual-frame.test.ts`
- Modify: `apps/web/index.html`, `apps/desktop/src/main.ts`, `apps/web/src/api/mock.ts`, `apps/web/test/pwa-boot.test.tsx`

- [ ] **Step 1: Failing tests**

An attack visual tries the following, and the test checks the requests received and the screen state for each attempt.

| Attempt | Expected |
| --- | --- |
| Reading `document.cookie`, `localStorage`, `parent.document` | Exception |
| `fetch('/api/v1/hosts')`, `fetch('https://evil.test')`, WebSocket, `<img src="https://evil.test/x">` | 0 requests |
| Form submission, `window.open`, inner iframe | 0 requests, 0 new windows |
| `location.href='https://evil.test'`, `data:` navigation, meta refresh | 0 requests, krill's address unchanged |
| Reading the channel in a script and sending the open-link message itself (without a press) | 0 windows opened |
| `<script>` of a visual with local images and an image from an allowed address | Not executed, 0 requests |

`evil.test` is received and counted by the test through `route` and nothing really goes out. The desktop test does the same three navigations in a real window and checks that `shell.openExternal` is not called either. `pwa-boot` checks that `index.html` has `frame-src 'none'`.

Run: `pnpm --filter @krill/web e2e visual-attack`, `pnpm --filter @krill/desktop test visual-frame`
Expected: the navigation items FAIL. The rest may PASS because Task 5 already blocks them. In that case loosen `sandbox` and the CSP briefly to check that the tests really catch it, and restore them.

- [ ] **Step 2: Implement**

Put `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">` in `index.html`. Using meta instead of a response header applies it to the development server, the screen stored in the service worker, the Mac window and the phone alike. In `will-frame-navigate`, `main.ts` blocks navigation of frames other than the main screen to anything outside `about:srcdoc` and `about:blank`.

- [ ] **Step 3: Confirm it passes** — the same command and `pnpm --filter @krill/web e2e:pwa`. Expected: PASS
- [ ] **Step 4: Commit** — `feat(desktop): keep chat visuals from going to other addresses`

---

### Task 8: Real check and finishing

**Files:** Modify: `docs/analysis/39-c8-chat-visuals.md`, status of the design document

- [ ] **Step 1: Full check** — `pnpm check`, `pnpm --filter @krill/web e2e`, conformance on the local Mac and the remote Mac. Expected: all pass
- [ ] **Step 2: Real check (before installing, development run)**

Check the done conditions one by one in a new chat of a test worktree.
1. With just "show it as a chart", it appears in place in the Mac window, the iOS simulator and the Android emulator.
2. Changing the theme, expanding, reloading (after having the file changed), links.
3. Number 1 in a chat on the remote Mac.
4. A visual with local images, and visuals before and after `/clear`.
5. An answer with tables, nested lists, code and bold text followed by a particle, viewed on the three screens, checking that nothing slides sideways.

The test chats and worktrees are deleted after printing the targets.

- [ ] **Step 3: Result document and commit** — `docs(analysis): chat visuals and Markdown results`

Replacing the app, merging into main and pushing are not in this plan. Report the results and get permission separately.
