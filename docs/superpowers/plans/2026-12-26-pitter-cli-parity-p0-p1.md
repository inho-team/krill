# 명령 대응표(P0)와 화면 캡처(P1) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 화면 기능에 대응하는 명령이 빠지면 `pnpm check`가 실패한다. 에이전트가 `pitter capture`로 Pitter 화면을 사용자의 화면을 가리지 않고 찍는다.

**Architecture:** P0은 실제로 조립한 서버의 경로와 `ClientMessage`를 `scripts/cli-parity.json`과 견주는 시험이다. P1은 웹 파일만 내주는 임시 서버를 열고, 에이전트 브라우저 공간에서 `?mock=1` 화면을 열어 찍는다. 메뉴는 데스크톱이 만든 템플릿을 글로 읽는다.

**Tech Stack:** TypeScript, zod, Hono, vitest, Playwright. 새 외부 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-26-pitter-cli-parity-design.md`

**Branch:** 문서는 `docs/cli-parity`, 구현은 `feat/cli-parity`(P0)와 `feat/cli-capture`(P1). P0을 병합한 뒤 P1을 갈라낸다.

## 공통 규칙

- 시험을 먼저 쓰고 실패를 본 뒤 구현한다. 작업마다 `pnpm check`를 통과시키고 커밋한다.
- 푸시, PR, 병합, 설치본 교체는 사용자에게 따로 허락받는다.
- 켜 둔 Pitter와 실사용 orca 세션을 시험에 쓰지 않는다. 앱을 띄우는 시험은 `PITTER_USER_DATA`를 임시 폴더로 주고 `PITTER_TEST_HIDDEN=1`로 띄운다.
- `index.ts`(863줄), `main.ts`(555줄), `mock.ts`(2,489줄)에는 연결하는 코드만 더한다.
- 줄 번호와 이름은 `ac794b66` 기준이다. 고치기 전에 다시 읽는다.
- 워크트리에 `node_modules`가 없다. 시작할 때 `pnpm install`을 한다.

## 파일

| 파일 | 하는 일 | 작업 |
| --- | --- | --- |
| `packages/server/src/index.ts`, `app/external.ts` | 조립한 경로를 시험에 알린다 | 1 |
| `scripts/cli-parity.json` | 대응표 | 2 |
| `packages/server/test/cli-parity.test.ts` | 경로와 소켓 요청을 표와 견준다 | 1, 2 |
| `packages/cli/test/parity.test.ts` | 표에 적힌 명령이 있는지 본다 | 2 |
| `packages/protocol/src/capture.ts` | 화면 목록, 요청, 결과의 타입 | 3 |
| `apps/web/public/demo-screens.json` | 찍을 수 있는 화면 | 4 |
| `apps/web/src/api/demo-settings.ts` | 주소의 스킨과 테마를 예시 설정에 넣는다 | 4 |
| `packages/server/src/capture/demo-site.ts` | 웹 파일만 내주는 임시 서버 | 5 |
| `packages/server/src/capture/capture.ts` | 공간을 열고 찍고 정리한다 | 6 |
| `packages/server/src/capture/capture-routes.ts` | `/cli/v1/capture/*` | 6, 7 |
| `apps/desktop/src/menu-list.ts` | 메뉴 템플릿을 글로 바꾼다 | 7 |
| `packages/cli/src/capture.ts` | 명령, 파일 쓰기, 출력 | 8 |
| `packages/cli/src/skills/pitter-capture.md`, `stubs/pitter-capture/SKILL.md` | 스킬 | 9 |

---

# P0: 대응표

## 작업 1: 조립한 경로를 읽는다

경로를 변수로 만든 곳이 많아 소스의 글자로는 다 찾지 못한다. 실제로 만든 Hono 앱에서 읽는다.

- [ ] `PitterServerOptions`와 `ExternalAccess`의 옵션에 다음을 더한다. 로컬 앱은 `listen` 직전에, 폰 앱은 만들 때마다 부른다.

```ts
/** 조립한 경로를 시험에 알린다. */
onRoutes?: (at: 'local' | 'phone', routes: readonly { method: string; path: string }[]) => void
```

- [ ] `packages/server/test/cli-parity.test.ts`에 모으는 함수를 쓴다. `external-fixture.ts`의 `start('ok', undefined, { onRoutes })`로 띄우고 `enable()`로 폰 앱까지 만든다.

```ts
const screenRoutes = (all: readonly { method: string; path: string }[]) =>
  [
    ...new Set(
      all
        .filter((r) => r.method !== 'ALL' && /^\/api\/v1\//.test(r.path) && !r.path.includes('*'))
        .map((r) => `${r.method} ${r.path}`),
    ),
  ].sort()

const socketRequests = () => ClientMessage.options.map((o) => `WS ${o.shape.type.value}`).sort()
```

- [ ] 선택 기능(`knowledge`, `browser`, `calendar`, `sceneKit`, `videoEngine`)을 주지 않으면 그 경로가 빠진다. 가짜를 모두 넣는다. `POST /api/v1/knowledge/ask`, `GET /api/v1/scenes`, `GET /api/v1/browser/history`, `POST /api/v1/unlock/pin`, `POST /api/v1/push/app`이 모두 모였는지 시험한다.
- [ ] 소켓 요청에 `agent.approve`와 `terminal.input`이 있는지 시험한다.

`devices`, `screen`, `browser` 화면이 쓰는 별도 WebSocket은 여기에 나오지 않는다. 표의 `manual` 칸에 손으로 적는다(작업 2).

확인: `pnpm --filter @pitter/server exec vitest run --dir test cli-parity`

## 작업 2: 대응표와 검사

- [ ] `scripts/cli-parity.json`을 만든다.

```json
{
  "todo": 0,
  "calls": {
    "GET /api/v1/tickets": { "command": "ticket list" },
    "DELETE /api/v1/tickets/:id": { "todo": "P2" },
    "POST /api/v1/computer/asks/:id/answer": { "user": "앱 조작 승인이다" },
    "PUT /api/v1/browser/prefs": { "todo": "P5" },
    "WS terminal.resize": { "screen": "보고 있는 화면의 크기에 맞춘다" }
  },
  "manual": {
    "기기 화면 조작 소켓": { "todo": "P5" },
    "앱 메뉴 › 업데이트 확인": { "user": "앱을 바꾸는 일이다" }
  }
}
```

- [ ] 시험이 다음을 확인한다. 실패하면 빠진 줄을 모두 보인다.
  - 모은 호출이 `calls`에 모두 있고, 표에만 남은 경로가 없다.
  - 항목마다 `command`, `user`, `screen`, `todo` 가운데 정확히 하나만 있다. `user`와 `screen`은 빈 글이 아니다. `todo`는 `P2`부터 `P5`다. `todo`에는 등급 `grade`(`confirm`은 확인, `ask`는 요청)를 함께 적을 수 있다.
  - `todo` 항목의 수가 맨 위의 `todo`와 같다.
- [ ] 판정은 `compare(calls, table)`로 빼고, 지어낸 경로 하나를 더하면 실패하는 시험과 표에 없어진 경로를 남기면 실패하는 시험을 쓴다.
- [ ] `run.ts`의 `USAGE`를 내보내고 `packages/cli/test/parity.test.ts`에서 표의 `command`가 `  pitter <command>`로 시작하는 줄과 맞는지 본다. `ticket lis`가 통과하지 않게 뒤에 빈칸이나 줄 끝이 오는지까지 본다.
- [ ] 작업 1이 모은 목록으로 표를 채운다. 하나씩 화면 코드를 읽고 나눈다. 등급이 애매하면 설계의 "권한"을 따르고, 거기에 없으면 `todo`로 두고 이유를 PR에 적는다.
- [ ] 데스크톱 메뉴, 창 동작과 별도 소켓을 `manual`에 적는다. 메뉴는 `menu.ts`, `tray.ts`, `browser-menu.ts`를 읽는다.
- [ ] `CLAUDE.md`의 "코드 규칙"에 한 줄을 더한다: "화면 기능을 더하면 명령과 스킬도 함께 넣고 `scripts/cli-parity.json`에 적는다."

**P0 완료 기준**

- `pnpm check`가 통과한다.
- 아무 화면 경로나 하나 더하면 `pnpm check`가 그 경로 이름을 보이며 실패한다.
- 표의 `command`, `user`, `screen`, `todo` 개수를 사용자에게 보고한다. P2 이후의 크기를 이 숫자로 다시 잡는다.

---

# P1: 화면 캡처

## 작업 3: 타입

- [ ] `packages/protocol/src/capture.ts`를 만들고 `index.ts`에서 내보낸다. 크기는 `DesignSize`, 스킨은 `SKINS`, 동작은 `BrowserPageAction`을 쓴다.

```ts
/** 화면을 연 뒤에 시킬 수 있는 동작. 주소 이동, 파일 올리기, 코드 실행은 받지 않는다. */
const STEPS = ['click', 'hover', 'fill', 'press', 'select', 'scroll', 'drag', 'waitForText', 'waitForSelector', 'screenshot'] as const
export const CaptureStep = BrowserPageAction.refine(
  (a) => (STEPS as readonly string[]).includes(a.do),
  { error: `쓸 수 있는 동작: ${STEPS.join(', ')}` },
)

export const DemoScreen = z
  .object({
    id: z.string().regex(/^[a-z][a-z0-9-]*$/),
    name: z.object({ ko: z.string().min(1), en: z.string().min(1) }),
    /** mock과 lang 말고 더 붙일 주소 값. 예: chat=markdown */
    query: z.record(z.string(), z.string()).default({}),
    size: DesignSize.optional(),
    steps: z.array(CaptureStep).default([]),
    /** 이 요소가 보이면 준비된 것이다. */
    ready: z.string().min(1),
  })
  .strict()

export const CAPTURE_SHOTS_MAX = 12
export const CliCaptureShot = z
  .object({
    screen: z.string().min(1).max(80),
    size: DesignSize.optional(),
    lang: z.enum(['ko', 'en']).default('ko'),
    skin: z.enum(SKINS).optional(),
    theme: z.enum(['dark', 'light']).optional(),
    steps: z.array(CaptureStep).max(60).default([]),
  })
  .strict()
  .refine((q) => q.steps.filter((s) => s.do === 'screenshot').length < CAPTURE_SHOTS_MAX, {
    error: `한 번에 ${CAPTURE_SHOTS_MAX}장까지 찍는다.`,
  })

/** at은 화면을 연 때부터의 시각(ms). */
export const CliCaptured = z.object({
  screen: z.string(),
  size: DesignSize,
  shots: z.array(z.object({ png: z.string(), at: z.number() })).min(1),
})

export type MenuLine = { label: string; keys?: string; enabled: boolean; checked?: boolean; items?: MenuLine[] }
```

- [ ] 시험: `goto`, `upload`, `evaluate`는 거절한다. 사진이 12장을 넘으면 거절한다.

## 작업 4: 웹의 화면 목록

- [ ] 여는 단추가 언어에 따라 달라지지 않게 `RailButton`에 `data-screen`을 단다. 값은 화면 목록의 `id`와 같다.
- [ ] `apps/web/public/demo-screens.json`을 만든다. 첫 판의 화면은 다음과 같다.

| id | 여는 방법 |
| --- | --- |
| `home` | 동작 없음 |
| `bots`, `connections`, `board`, `calendar`, `work`, `videos`, `knowledge`, `automations`, `phone`, `search`, `settings` | 왼쪽 단추 |
| `chat` | `chat=markdown` |
| `phone-home` | `device=1`, 390×844 |

```json
{
  "id": "settings",
  "name": { "ko": "설정", "en": "Settings" },
  "steps": [{ "do": "click", "target": "loc=css:[data-screen=settings]" }],
  "ready": "loc=css:.settings"
}
```

- [ ] `ready`의 요소는 실제 화면에서 찾아 적는다. 위의 `.settings`는 예시다.
- [ ] `demo-settings.ts`에서 `skin`과 `theme` 주소 값을 읽어 `createMockClient`의 `DEFAULT_SETTINGS`에 덮어쓴다. 모르는 값은 버린다.
- [ ] 예시 데이터의 `krill`을 `pitter`로 바꾼다. 화면에 보이는 이름만 바꾸고, 이 글자를 찾는 화면 시험도 함께 고친다.
- [ ] `apps/web/e2e/demo-screens-mock.spec.ts`: 목록 전체를 한국어와 영어로 열어 `ready`가 보이는지, 페이지 오류가 없는지 본다. `id`가 겹치지 않는지도 본다. 다른 워크트리의 서버를 쓰지 않게 `PITTER_E2E_PORT`를 준다.

## 작업 5: 웹 파일만 내주는 임시 서버

`scene-shot.ts`의 `serveOnce`처럼 `127.0.0.1`의 빈 포트에 연다. 문서 하나가 아니라 웹 폴더를 내준다.

- [ ] 시험을 먼저 쓴다.

```ts
test('웹 파일만 준다', async () => {
  const site = await openDemoSite(root)
  onTestFinished(site.close)
  expect((await fetch(`${site.url}/`)).status).toBe(200)
  for (const path of ['/api/v1/hosts', '/cli/v1/tickets', '/../secret.txt', '/%2e%2e/secret.txt', '/none.js'])
    expect((await fetch(site.url + path)).status, path).toBe(404)
  expect((await fetch(`${site.url}/`, { method: 'POST' })).status).toBe(404)
})
```

- [ ] `fetch`는 `..`을 미리 정리하므로 `node:http`로 원래 경로를 그대로 보내는 시험도 쓴다. 폴더 밖을 가리키는 심볼릭 링크도 404다.
- [ ] `openDemoSite(webRoot): Promise<{ url: string; close(): void }>`를 만든다. `realpath`로 폴더 안인지 확인하고, 없는 파일을 `index.html`로 대신하지 않는다. `Host`가 `127.0.0.1:<포트>`가 아니면 거절한다. 응답에는 `cache-control: no-store`를 붙인다.
- [ ] 화면을 여는 데 필요한 만큼만 허용하는 CSP를 붙인다. `connect-src 'self' data: blob:`로 바깥 요청을 막는다. 작업 4의 화면이 모두 열리는지로 확인한다.

## 작업 6: 찍기

- [ ] `packages/server/src/capture/`를 만들고 `lint-server-folders.mjs`에 `capture: ['browser']`를, `cli`의 목록에 `capture`를 더한다.
- [ ] `Captures`를 만든다. `DesignChecks`처럼 한 번에 하나씩 하고, 연결이 끊기면 멈춘다.

```ts
private async run(q: CliCaptureShot, signal: AbortSignal): Promise<CliCaptured> {
  signal.throwIfAborted()
  const screen = this.screen(q.screen)
  const size = q.size ?? screen.size ?? { width: 1440, height: 900 }
  const site = await openDemoSite(this.webRoot)
  let space: string | undefined
  let stop: (() => void) | undefined
  try {
    space = this.browser.create({ name: `화면 캡처: ${screen.name.ko}` }).id
    const run = this.browser.start(space)
    stop = run.end
    signal.addEventListener('abort', run.end)
    this.browser.setSize(run.id, size)
    const { page = 'p1' } = await this.browser.act(run.id, { open: demoUrl(site.url, screen, q) })
    const from = this.now()
    const act = async (action: BrowserPageAction) =>
      (await this.browser.act(run.id, { page, action })).receipt.value
    const shots: CliCaptured['shots'] = []
    const shoot = async () => shots.push({ png: String(await act({ do: 'screenshot' })), at: this.now() - from })
    for (const step of screen.steps) await act(step)
    await act({ do: 'waitForSelector', target: screen.ready, timeout: 30_000 })
    for (const [i, step] of q.steps.entries())
      await (step.do === 'screenshot' ? shoot() : act(step)).catch((e: unknown) => {
        throw stepFailed(i + 1, step, e)
      })
    if (q.steps.at(-1)?.do !== 'screenshot') await shoot()
    return { screen: screen.id, size, shots }
  } finally {
    if (stop) signal.removeEventListener('abort', stop)
    stop?.()
    if (space) await this.browser.finish(space).catch(() => undefined)
    site.close()
  }
}
```

- [ ] `stepFailed`는 몇 번째 동작인지와 동작 이름, 이유를 적는다. 입력한 글은 적지 않는다.
- [ ] 시험은 `fake-browser.ts`로 쓴다.
  - 화면의 동작, 준비 확인, 요청한 동작, 찍기의 순서
  - 모르는 화면이면 공간을 만들지 않고 쓸 수 있는 화면을 알려 준다
  - 준비되지 않으면 사진 없이 실패한다
  - 찍는 도중 실패하거나 연결이 끊겨도 공간과 임시 서버가 남지 않는다
  - 두 요청이 겹치면 차례로 한다
- [ ] `GET /cli/v1/capture/screens`와 `POST /cli/v1/capture/shot`을 붙인다. 다른 기기의 토큰이면 403이다. `webRoot`가 없으면 이유를 알린다.

## 작업 7: 메뉴를 글로 읽기

켜 둔 메뉴를 읽지 않고 같은 템플릿을 예시 값으로 만든다. 기기 이름과 사용자의 페이지가 나오지 않는다.

- [ ] `buildMenu`와 `createTray`에서 템플릿을 만드는 부분을 `menuTemplate`, `trayTemplate`으로 뺀다. 메뉴의 모양과 동작은 바꾸지 않는다. `pageMenu`는 이미 템플릿을 준다.
- [ ] `menu-list.ts`의 `listMenu(template): MenuLine[]`이 구분선을 빼고 이름, 단축키, 활성 여부, 하위 항목을 준다. `role`만 있는 항목은 `Menu.buildFromTemplate`이 채운 이름을 쓴다.
- [ ] `page`는 빈 곳, 링크, 그림, 입력칸, 선택한 글의 다섯 경우를 나눠 준다.
- [ ] 서버 옵션에 `menus?: (which: 'app' | 'tray' | 'page', lang: 'ko' | 'en') => MenuLine[]`를 더하고 `GET /cli/v1/capture/menu/:which`에서 부른다. 데스크톱이 아니면 이유를 알린다.
- [ ] 시험: 두 언어의 이름, 업데이트 항목이 없는 경우, 우클릭한 자리마다 다른 항목. `popup`과 `setContextMenu`를 부르지 않는다. 항목의 `click`도 부르지 않는다.
- [ ] 메뉴 항목이 늘거나 줄면 실패하는 시험을 둔다. 실패 글에 `scripts/cli-parity.json`의 `manual`을 고치라고 적는다.

## 작업 8: 명령

- [ ] `packages/cli/src/capture.ts`를 만들고 `run.ts`의 `LOCAL`과 `USAGE`에 더한다. `--size`를 읽는 코드는 `design.ts`의 것을 함께 쓰게 뺀다.

```text
$ pitter capture shot settings --size 1440x900 --out settings.png
찍음: settings.png (1440×900, 설정)
예시 데이터로 연 화면이다. 실제 기기의 상태가 아니다.
```

- [ ] `--steps` 파일은 동작의 배열이다. JSON이 아니거나 모르는 동작이면 서버에 보내기 전에 몇 번째인지 알리고 종료 코드 2로 끝낸다.
- [ ] `--out`이 없으면 임시 폴더에 쓴다. 여러 장이면 폴더로 보고 `01.png`부터 쓴다. 여러 장인데 `.png` 파일을 주면 찍기 전에 거절한다. 있는 파일은 덮어쓰지 않고 거절한다.
- [ ] `--json`은 파일 경로, 크기, 시각을 준다. 그림은 넣지 않는다.
- [ ] 기다리는 시간은 앞의 캡처와 동작 시간까지 본다. `design.ts`의 280초를 따른다.
- [ ] `scripts/cli-parity.json`에서 메뉴처럼 이번에 명령이 생긴 항목을 고친다.

## 작업 9: 스킬

- [ ] `pitter-capture.md`와 안내문을 만든다. 담을 내용은 다음과 같다.
  - Pitter 화면이 필요하면 이 명령을 쓴다. Pitter를 하나 더 띄우거나 창을 앞으로 올리지 않는다
  - 화면 목록 보기, 한 장 찍기, 동작을 거쳐 여러 장 찍기의 예
  - 찍은 그림을 열어 확인한 뒤에 쓴다
  - 예시 데이터이고, 데스크톱 전용 부분은 실제와 다르다
  - 사진을 `ffmpeg`로 영상으로 묶는 예. 장면 길이는 `at`으로 정한다
  - 할 수 없는 것: 켜 둔 Pitter 찍기, macOS가 그린 메뉴의 그림
- [ ] `cli-bundle.ts`의 `LOCAL_ONLY`에 `pitter-capture`를 더한다. `skills.test.ts`의 두 목록에도 더한다.
- [ ] 설치하는 스킬의 수를 적은 시험과 문서를 찾아 고친다.

## 작업 10: 빌드한 앱에서 확인

- [ ] `apps/desktop/test/capture-cli.test.ts`를 `design-cli.test.ts`처럼 쓴다. 빌드한 명령으로 빌드한 앱에서 돌린다.
  - 화면 목록 전체를 한 번씩 찍고, 사진의 가로세로 비율과 색이 둘 이상인지 본다
  - `BrowserWindow`의 `show`와 `app.focus`가 불리지 않는다
  - 끝난 뒤 공간이 없고 임시 포트가 닫혀 있다
- [ ] 사용자에게 허락받고 설치본을 바꾼 뒤 실제 사용 조건에서 확인한다.
  - 다른 앱을 쓰는 동안 화면 열 개를 이어 찍고, 0.1초마다 맨 앞 앱을 기록한다. 바뀌면 실패다
  - 사진을 눈으로 모두 본다
- [ ] `os10` 담당 범위(`assigned.tsv`)를 이 명령으로 할 수 있는 것과 없는 것으로 나눠 보고한다. 촬영을 다시 시작할지는 사용자가 정한다.
- [ ] 결과와 한계를 `docs/analysis/`에 적고 색인과 [남은 일](2026-12-24-pitter-remaining-work.md)을 고친다.

**P1 완료 기준**

- 화면 목록 전체가 한국어와 영어로 찍힌다.
- 찍는 동안 맨 앞 앱이 바뀌지 않는다.
- 매뉴얼 장면 하나를 명령만으로 다시 찍는다.

## 위험

| 위험 | 대응 |
| --- | --- |
| 다른 세션이 `AppRail.tsx`, `mock.ts`, 설정 화면을 고치고 있다 | 작업 4를 시작하기 전에 열린 브랜치를 확인하고, 겹치면 순서를 맞춘다 |
| 대응표를 채우다 경로를 잘못 나눈다 | 승인, 등록, 잠금에 관한 경로는 따로 모아 한 번 더 본다. `todo`가 `command`보다 안전하다 |
| 예시 데이터가 실제 화면과 멀어진다 | 화면 시험이 같은 예시 데이터로 돈다. 스킬에 한계를 적는다 |
| 에이전트 브라우저 공간의 수가 찬다 | 있는 오류를 그대로 알린다. 다른 세션의 공간을 닫지 않는다 |

## 이번에 하지 않는 것

- 켜 둔 Pitter 창 찍기(`capture live`): P5
- 영상으로 묶기: `ffmpeg`로 한다
- 도움말을 영역별로 나누기, 사용자만 하는 기능의 안내, 삭제의 확인 값: P2에서 첫 명령과 함께 넣는다
