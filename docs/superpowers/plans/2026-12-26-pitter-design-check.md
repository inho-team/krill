# UI 검사 엔진(U1) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 에이전트가 `pitter design check <주소>`로 실행 중인 웹 화면을 재고, 고친 뒤 `--against`로 해결·남음·새로 생김을 확인한다.

**Architecture:** `packages/browser`가 페이지에서 값을 읽고, 새 패키지 `packages/design`이 그 값을 판정하고 묶고 비교한다. 서버는 임시 공간을 열어 크기마다 재고 닫는다. 명령은 `DESIGN.md`를 읽어 색만 보내고 결과 파일을 쓴다.

**Tech Stack:** TypeScript, zod, Hono, CDP(Electron `debugger`), vitest. 새 외부 의존성은 없다.

**Spec:** `docs/superpowers/specs/2026-12-26-pitter-design-check-design.md`

**Branch:** `feat/design-check`(`origin/main`에서 갈라짐). 본 체크아웃은 다른 세션의 변경이 있으므로 별도 워크트리에서 작업한다.

**시작 조건:** 작업 5가 기다리던 PR #227(`feat/orca-pick-keys`)은 2026-12-26에 병합됐고 이 브랜치는 그 뒤에서 갈라졌다.

## 공통 규칙

- 시험을 먼저 쓰고 실패를 본 뒤 구현한다. 작업마다 `pnpm check`를 통과시키고 커밋한다.
- 푸시, PR, 병합, 설치본 교체는 사용자에게 따로 허락받는다.
- 켜 둔 Pitter와 실사용 orca 세션을 건드리지 않는다. 앱을 띄울 때는 `PITTER_USER_DATA`를 임시 폴더로 준다.
- 페이지에서 도는 코드는 `in-page.ts`처럼 글로 적는다. 빌드가 도우미 함수를 끼워 넣지 못하게 한다.
- `page.ts`(1,035줄)와 `browser-agent.ts`(705줄)에는 연결하는 코드만 더한다. 측정과 검사 순서는 새 파일에 둔다.
- `origin/main`의 줄 번호와 이름은 바뀔 수 있다. 고치기 전에 다시 읽는다.

## 파일

| 파일 | 하는 일 | 작업 |
| --- | --- | --- |
| `packages/protocol/src/design.ts` | 요청, 잰 값, 결과의 zod 타입 | 2 |
| `packages/design/src/color.ts` | CSS 색 읽기, 반투명 겹치기 | 3 |
| `packages/design/src/rules.ts` | 규칙 일곱 개의 판정 | 3 |
| `packages/design/src/report.ts` | 묶기, 비교 | 3 |
| `packages/design/src/design-md.ts` | `DESIGN.md`에서 색 뽑기 | 4 |
| `packages/design/NOTICE.md` | OmD 출처와 MIT 고지 | 3 |
| `packages/browser/src/measure.ts` | 페이지에서 값 읽기, Tab 순서 | 5 |
| `packages/server/src/design/design-check.ts` | 공간 열기, 크기마다 재기, 정리 | 6 |
| `packages/server/src/design/design-routes.ts` | `/cli/v1/design/check` | 6 |
| `packages/cli/src/design.ts` | 명령, 결과 파일, 출력 | 7 |
| `packages/cli/src/skills/pitter-design.md`, `stubs/pitter-design/SKILL.md` | 스킬 | 8 |

## 작업 1: 먼저 확인할 것

버리는 시험이다. `apps/desktop/test/browser-agent.test.ts`의 방식으로 빌드한 앱을 띄워 확인하고 커밋하지 않는다. **하나라도 안 되면 멈추고 사용자에게 알린다.**

- [x] 에이전트 공간에서 서버의 `BrowserService.resize`를 390×844로 부른다. `innerWidth`가 390이고 사진의 폭이 390(화면 배율을 곱한 값)인지 본다. 1440×900도 본다.
- [x] `<button>` 셋이 있는 페이지에서 CDP로 Tab을 보낸다. `document.activeElement`가 옮겨 가고 `matches(':focus-visible')`이 참인지 본다. 투명 창이 포커스를 받지 않는 상태에서 되어야 한다.
- [x] `Emulation.setEmulatedMedia`로 `prefers-reduced-motion: reduce`를 켜고 끈다. `matchMedia` 값이 따라 바뀌는지 본다.
- [x] `pnpm --filter @pitter/web exec vite`로 띄운 `http://127.0.0.1:5174/?mock=1`을 에이전트 공간에서 연다. 본문이 보이는지 사진으로 확인하고, 띄운 서버는 그 PID만 끈다.
- [x] 결과를 설계 문서의 "먼저 확인할 것" 아래에 적는다.

## 작업 2: 형식

`packages/protocol/src/design.ts`를 만들고 `index.ts`에서 내보낸다.

```ts
export const DESIGN_RULES = ['contrast', 'overflow', 'clip', 'target', 'focus', 'ko-break', 'token'] as const
export type DesignRule = (typeof DESIGN_RULES)[number]
export type DesignLevel = 'error' | 'warn' | 'note'
export type DesignSize = { width: number; height: number }

/** 페이지에서 읽은 요소 하나. 옳고 그름은 없다. */
export type MeasuredNode = {
  selector: string
  /** 묶을 때 쓰는 모양: 태그와 클래스. */
  shape: string
  text: string // 앞 40자
  rect: { x: number; y: number; w: number; h: number }
  color?: string
  /** 아래에서 위로 겹친 바탕색. 그림·그라데이션·흐림이 끼면 'unknown'. */
  grounds?: string[] | 'unknown'
  fontPx?: number
  weight?: number
  kind: 'heading' | 'control' | 'label' | 'text'
  disabled?: true
  /** 말줄임표와 스크롤 없이 잘린 폭과 높이(px). */
  cut?: { x: number; y: number }
  /** 누르는 요소. inline은 문장 속 링크다. */
  target?: { inline: boolean; seen?: { x: number; y: number; w: number; h: number } } // seen: 스크롤에 가려졌을 때 보이는 부분
  /** 낱말 가운데에서 바뀐 줄. '저/장'처럼 앞뒤 글자를 적는다. */
  broken?: string[]
  /** 색을 스스로 정한 속성과 값. */
  paints?: Record<string, string>
  ignore?: DesignRule[]
}

export type Measured = {
  url: string
  size: DesignSize
  document: { width: number; client: number; wide: string[] }
  nodes: MeasuredNode[]
  focus: { selector: string; shape: string; text: string; changed: boolean }[]
  /** 재지 못한 것의 개수. */
  skipped: { frames: number; canvas: number; nodes: number; focus: boolean }
}

export type DesignGroup = {
  rule: DesignRule
  level: DesignLevel
  message: string
  selectors: string[] // 묶인 요소 전부. 첫째가 대표
  text: string
  value: string
  count: number
  sizes: string[] // '1440x900'
}

export type DesignReport = {
  version: 1
  conditions: { url: string; sizes: string[]; rules: DesignRule[]; palette: string[] | null }
  groups: DesignGroup[]
  unknown: { contrast: number; token: number; frames: number; canvas: number; nodes: number; focus: boolean }
  ignored: number
}
```

- [x] 위 모양을 zod로 쓴다. 요청 `CliDesignCheck`는 `url`이나 `{ space, page }` 가운데 하나만 받는다. 크기는 1–4개, 폭 280–3840, 높이 400–2400이다. 규칙은 하나 이상, `palette`는 `#rrggbb` 500개까지나 `null`이다. `waitFor`는 선택이고 브라우저 명령의 대상 표기다.
- [x] 응답 `CliDesignChecked`는 `{ report, shots: { size, png }[] }`다.
- [x] 시험: 둘 다 준 요청, 둘 다 없는 요청, 크기 다섯 개, 모르는 규칙을 거절한다.
- [x] 커밋 `feat(protocol): UI 검사의 요청과 결과 형식을 정한다`

## 작업 3: 판정과 묶기

`packages/design`을 만든다. `package.json`과 `tsconfig.json`은 `packages/browser`를 따르고 `@pitter/protocol`만 의존한다.

- [x] `color.ts`: `rgb()`, `rgba()`, `#hex`와 `color(srgb …)`를 읽는다. 읽지 못한 색은 `undefined`이고 그 요소의 대비는 "판정 못 함"이다. 겹친 바탕을 아래부터 섞어 `#rrggbb`로 만든다. 대비는 `contrastOf`로 계산한다.
- [x] `rules.ts`: 규칙마다 `Measured`를 받아 지적을 내는 순수 함수를 둔다.

| 규칙 | 걸린다 | 걸리지 않는다 |
| --- | --- | --- |
| `contrast` | 흰 바탕의 `#777777` 16px(4.48:1), 24px의 2.9:1 | `#767676` 16px(4.54:1), 24px의 3:1, 꺼진 단추 |
| `overflow` | 창 390에 문서 412 | 1px 이하 차이 |
| `clip` | 말줄임표 없이 가로로 6px 넘게 잘린 글자 | 말줄임표, `-webkit-line-clamp`, 스크롤 상자, 화면 낭독용 숨은 글자 |
| `target` | 20×20 단추 둘이 붙어 있다 | 24×24, 문장 속 링크, 지름 24px 원이 이웃과 겹치지 않는 20×20 |
| `focus` | 포커스 전후가 같다 | 외곽선이나 그림자가 바뀐다 |
| `ko-break` | 단추의 `저/장`은 경고, 본문은 참고 | 띄어쓴 자리의 줄바꿈 |
| `token` | 표에 없는 `#6b7280` | 표에 있는 색, 완전히 투명한 색, `palette`가 `null` |

- [x] 표의 칸마다 시험을 하나 이상 둔다. 경계값은 기준과 같을 때와 바로 아래일 때를 함께 본다.
- [x] `data-design-ignore`에 적힌 규칙은 지적하지 않고 `ignored`에 센다.
- [x] `report.ts`의 `group`: 규칙, 등급, 원인(대비는 두 색, 잘림은 방향, 누르는 자리는 크기), `shape`가 같으면 묶는다. `token`은 모양과 상관없이 색으로 묶는다. 대표는 문서에서 처음 나온 요소다. 폭이 달라도 같은 묶음이면 `sizes`에 더한다. 개수는 폭마다 세어 가장 큰 값을 쓴다. 순서는 오류, 경고, 참고이고 그 안에서는 개수가 많은 것부터다.
- [x] `report.ts`의 `compare`: `conditions`가 다르면 다른 항목의 이름을 준다. 같으면 `fixed`, `left`, `added`를 준다. 규칙이 같고 묶인 요소가 하나라도 겹치면 같은 문제로 본다. 대표만 견주면 묶음의 첫 요소를 고쳤을 때 해결과 새로 생김이 하나씩 나온다. 색은 값까지 같아야 한다.
- [x] 시험: 같은 모양 12개가 한 묶음, 두 폭의 같은 문제가 한 묶음, 조건이 다르면 비교하지 않음, 고친 것·남은 것·새로 생긴 것.
- [x] `NOTICE.md`: OmD 2.0.6의 저장소 주소, 참고한 파일(`render-integrity.mjs`, `render-check.mjs`), 가져온 방식, MIT 전문.
- [x] 커밋 `feat(design): 잰 값으로 UI 문제를 판정하고 묶고 비교한다`

## 작업 4: `DESIGN.md` 읽기

- [x] `readPalette(text): string[]`. 세 곳에서 색을 모은다.
  - `` - **color.…**: `#rrggbb` `` 줄
  - 첫 칸이 `color.`으로 시작하는 표의 모든 `#hex` 칸
  - 파일 머리 YAML의 `colors:` 아래 한 단계. YAML 라이브러리는 더하지 않고 `이름: '#hex'` 줄만 읽는다
- [x] 세 자리 색은 여섯 자리로 펴고, 소문자로 바꾸고, 겹치는 값은 하나로 줄인다. 여덟 자리 색은 앞 여섯 자리를 쓴다.
- [x] 하나도 없으면 오류를 던진다. 글에 "색을 찾지 못했다"와 읽는 형식을 적는다.
- [x] 시험: 저장소의 `DESIGN.md`를 읽어 `SKIN_COLORS`의 스킨 다섯 개 색이 모두 들어 있다. YAML 머리만 있는 파일, 색이 없는 파일, 본문 설명 속 `#123`은 읽지 않는 것도 본다.
- [x] 커밋 `feat(design): DESIGN.md에서 색을 읽는다`

## 작업 5: 페이지에서 재기

- [x] `measure.ts`의 `MEASURE`: 문서를 `this`로 받아 `nodes`와 `document`를 돌려주는 글. 열린 shadow DOM 안으로 들어간다. 보이지 않는 요소는 뺀다. 5,000개에서 멈추고 남은 수를 준다.
  - 글자는 자기 텍스트 노드가 있는 요소만 본다. 입력칸은 `placeholder`와 색만 보고 값은 읽지 않는다.
  - 바탕은 조상을 따라 불투명한 색이 나올 때까지 모은다. 그림, 그라데이션, `backdrop-filter`, `mix-blend-mode`, 1보다 작은 `opacity`가 끼면 `unknown`이다.
  - 화면 안에 있는 글자는 `elementsFromPoint`로 한 번 더 본다. 조상이 아닌 요소의 바탕이 글자 아래에 있으면 `unknown`이다.
  - 한글 줄바꿈은 글자마다 `Range.getClientRects`로 줄을 나눠, 앞뒤가 한글이고 사이에 빈칸이 없으면 적는다. `<br>`은 뺀다.
  - 선택자는 `id`, `data-testid`, 클래스, `nth-of-type` 순서로 만들고, 그 문서에서 하나만 맞는지 확인한다.
- [x] `measure.ts`의 `measure(page, size, signal)`: 움직임 줄이기를 켜고, `document.fonts.ready`를 기다리고, 같은 출처의 틀은 `MEASURE`가 바로 들어가 재고 좌표를 맨 위 문서 기준으로 옮긴다. 다른 출처의 틀과 `canvas`는 센다. 크기는 바꾸지 않고, 부른 쪽이 바꾼 크기가 페이지에 닿았는지만 확인한다.
- [x] Tab 순서: Tab을 40번까지 보내고, 포커스를 받았을 때와 떠난 뒤의 모양을 견준다. 포커스가 없던 페이지는 늘 첫 요소부터 본다. 이미 본 요소로 돌아오면 끝낸다. 주소가 바뀌면 멈추고 `focus: true`로 적는다. 끝나면 처음 포커스로 돌리고 움직임 설정을 되돌린다. 중간에 실패해도 되돌린다.
- [x] `PageDriver`에 `measure`를 잇는다. `run`과 같은 줄(`queue`)에 세워 다른 동작과 섞이지 않게 한다. 제한 시간은 30초다. `BrowserPageAction`에는 넣지 않는다.
- [x] `apps/desktop/test/site.ts`에 `/design-bad`(규칙마다 문제 하나)와 `/design-good`(비슷하지만 정상)을 더한다. `apps/desktop/test/design-check.test.ts`에서 심은 문제만 나오고, 정상 페이지에서는 나오지 않고, 다섯 번 재도 같은지 본다.
- [x] 시험: 같은 사이트의 틀, shadow DOM, 다른 사이트의 틀 개수, 입력칸의 값이 결과에 없음.
- [x] 커밋 `feat(browser): 페이지의 글자·바탕·크기·포커스를 잰다`
- 만들며 정한 것
  - 여러 줄을 적는 칸(편집기, 터미널)에서는 페이지가 Tab을 듣지 못하게 한다. 그러지 않으면 재다가 사용자의 글이 바뀐다.
  - 글을 적는 칸은 커서가 포커스를 알리므로 `focus`로 지적하지 않는다.
  - 다른 출처의 틀에 닿으면 Tab을 멈춘다. 그런 틀이 있으면 `focus`는 늘 "다 보지 못함"이다.
  - 막이나 대화상자에 가려 누를 수 없는 단추는 `target`에서 빼고, 스크롤에 가려진 이웃은 보이는 부분만 견준다.
  - 실제 앱에서 시험하려고 작업 6의 `BrowserAgents.measure`를 먼저 넣었다. `focus` 규칙을 고르지 않으면 Tab을 누르지 않는다.

## 작업 6: 서버

- [x] `BrowserAgents`에 둘을 더한다. 둘 다 그 실행이 살아 있을 때만 된다.
  - [x] `measure(runId, page, size, focus): Promise<Measured>`(작업 5에서 넣음)
  - `setSize(runId, size)`. 실행이 끝나면 크기가 스스로 돌아온다. 연결이 끊겨도 되돌리는 일을 빠뜨리지 않는다. 사용자가 공간을 가져가면 지금 있는 `control`이 크기를 되돌린다.
- [x] 호스트의 크기 지우기는 `resize(spaceId, null)`로 연다. 원격 화면이 쓰는 길은 그대로 둔다.
- [x] `DesignChecks.check(q)`:
  1. 주소면 크기마다 새 공간을 만들고 크기를 맞춘 뒤 연다. 앞의 크기에서 저장한 값이 섞이지 않는다. `space`면 그 공간의 실행을 시작한다. 이미 실행 중이면 `busy`다.
  2. 크기마다 바꾸고, `waitFor`가 있으면 기다리고, 사진을 찍고, 잰다. `focus`는 사진 뒤에 잰다. `space`를 재는 사이 주소가 바뀌면 섞지 않고 오류로 끝낸다.
  3. `@pitter/design`으로 판정하고 묶는다.
  4. 끝나거나 실패하거나 연결이 끊기면 크기를 되돌리고 실행을 끝낸다. 만든 공간은 지운다.
- [x] 한 번에 하나씩 돌린다. 기다리는 요청의 연결이 끊기면 줄에서 뺀다.
- [x] `cli.use('/design/*')`로 앱이 있는 컴퓨터만 받는다. 오류 응답은 브라우저 경로와 같은 코드(`busy`, `user_in_control`, `blocked_url` 등)를 쓴다. `browser-cli-routes.ts`의 변환을 함께 쓰도록 꺼낸다.
- [x] 로그에 주소, 글자, 선택자를 남기지 않는다.
- [x] 시험(`packages/server/test/design-check.test.ts`, 가짜 브라우저): 실패와 끊김 뒤에 공간이 남지 않음, `space`의 크기가 돌아옴, 실행 중이면 `busy`, 사용자가 가져가면 `user_in_control`, 다른 기기는 403, Pitter의 포트는 `blocked_url`.
- [x] 커밋 `feat(server): 임시 공간에서 화면을 크기마다 검사한다`

## 작업 7: 명령

- [x] `design.ts`와 `run.ts`의 사용법. 옵션은 설계의 "명령" 절을 따른다. `--rule`과 `--size`는 쉼표로 나눈다.
- [x] `DESIGN.md`를 `.git`이 있는 폴더까지 올라가며 찾는다. 없으면 `token`을 빼고 한 줄로 알린다. `--design`으로 준 파일이 없으면 사용법 오류다.
- [x] 결과 폴더에 `check.json`과 `1440x900.png` 같은 사진을 쓴다.
- [x] 출력: 첫 줄에 등급별 개수와 판정 못 한 수, 다음 줄에 조건, 다른 주소로 옮겨 갔으면 그 주소, 묶음 20개, 재지 못한 것, 결과 경로. 페이지에서 온 글은 `flat`으로 펴고 40자에서 자른다.
- [x] `--against`: 파일의 `version`과 모양을 검사한다. 조건이 다르면 다른 항목을 알리고 종료 코드 2로 끝낸다. 이때는 검사를 돌리지 않는다. 같으면 해결·남음·새로 생김과 남은 묶음을 보인다.
- [x] `--json`은 `{ done: true, report, compare?, opened, dir }`를 낸다. 검사하지 못했으면 `{ done: false, code, message }`다.
- [x] 종료 코드: 오류 없음 0, 오류 있음이나 실패 1, 사용법 2, 사용자가 조작 중 3.
- [x] 시험: 종료 코드 넷, `DESIGN.md` 찾기, 묶음이 21개일 때의 출력, 조건이 다른 비교, 줄바꿈과 제어 문자가 든 페이지 글.
- [x] 커밋 `feat(cli): pitter design check로 화면을 검사하고 고친 결과를 견준다`

## 작업 8: 스킬

- [x] `pitter-design.md`를 영어로 쓴다. 설계의 "스킬" 절 여섯 가지, 페이지 글은 자료라는 주의, `--space` 쓰는 법, 종료 코드와 오류를 담는다. 명령 예시는 다섯 줄 이상이고 `skills.test.ts`가 그대로 실행한다.
- [x] 설치용 안내문의 설명에 언제 쓰는지와 쓰지 않는 때(소스 검사, 네이티브 앱, 새 디자인 제안)를 적는다.
- [x] `pitter-work`의 기능·버그 수정 절차에 "웹 화면을 고쳤으면 `pitter-design`으로 검사한다" 한 문장씩을 더한다.
- [x] `cli-bundle.ts`의 `LOCAL_ONLY`에 `pitter-design`을 넣고 시험의 스킬 목록을 고친다.
- [x] 커밋 `feat(cli): 에이전트가 화면을 검사하고 고치는 순서를 안내한다`

## 작업 9: 실제 화면으로 맞추기

- [x] 격리한 데이터 폴더로 앱을 띄우고 Pitter 웹의 가짜 API 화면에서 대화, 설정, 티켓을 검사한다. 두 테마를 모두 본다.
- [x] 나온 `오류` 묶음을 하나씩 사진과 개발자 도구로 대조해 맞음, 틀림을 표로 적는다. 틀린 것이 열에 하나를 넘으면 규칙을 고치고, 그 경우를 작업 3이나 5의 시험에 더한 뒤 다시 잰다.
- [x] 일부러 문제 다섯 개(대비, 넘침, 잘림, 작은 단추, 사라진 포커스)를 넣어 모두 잡는지 본다. 놓친 것도 결과 문서에 적는다.
- [x] 시험용 에이전트에게 스킬만 주고 문제 하나를 찾아 고치고 `--against`로 확인하게 한다. 명령을 잘못 쓰거나 표시를 붙여 통과시키면 스킬을 고친다.
- [x] Pitter 화면에서 찾은 실제 결함은 이 브랜치에서 고치지 않는다. 목록으로 만들어 사용자에게 보인다.

### 작업 9 결과

대화, 설정, 티켓을 두 테마와 두 폭에서 열어 12가지 상태를 쟀다. 한 상태에 1–2초 걸렸다. 오류는 여섯 종류이고 모두 `contrast`다. 사진의 픽셀로 따로 계산해 모두 맞음을 확인했다.

| 오류 | 잰 값 | 나온 곳 | 판정 |
| --- | --- | --- | --- |
| 왼쪽 아이콘 줄의 숫자 뱃지 | 4.24:1 | 1440×900 | 맞음 |
| 이름 아이콘 "서" | 3.61:1 | 대화 탭, 티켓 보드 | 맞음 |
| 이름 아이콘 "하" | 3.99:1 | 티켓 보드 | 맞음 |
| 이름 아이콘 "태" | 4.36:1 | 티켓 보드 | 맞음 |
| 설정 검색 칸의 안내 글(어두운 테마) | 3.85:1 | 설정 | 맞음 |
| 설정 검색 칸의 안내 글(밝은 테마) | 4.43:1 | 설정 | 맞음 |

대조하며 고친 것:

- `--space` 검사가 공간의 모든 페이지 크기를 바꿔 다른 페이지에 연 창이 닫혔다. 고른 페이지만 바꾼다.
- 화면을 덮은 막 뒤의 글을 "판정 못 함"으로 세어 티켓 보드에서 41곳이 나왔다. 지금 쓰는 화면이 아니므로 뺀다.
- 포커스가 나가면 사라지는 단추를 "변화 없음"으로 잘못 경고했다. 견줄 모습이 없으므로 "판정 못 함"으로 센다.

Pitter 화면에 대비, 넘침, 잘림, 작은 단추, 사라진 포커스를 하나씩 심었고 다섯 모두 그것만 새로 나왔다. 스킬만 받은 에이전트는 시험 사이트에서 대비와 넘침을 고치고 `--against`로 해결을 확인했다. `DESIGN.md`의 색을 썼고, 까닭이 있을 수 있는 색은 두고 물었다.

알려진 한계: 폭에 따라 다른 화면을 그리는 앱은 창 크기가 바뀌면 열어 둔 창이 닫힌다. 공간의 페이지는 1280×800으로 열리므로, 휴대폰 폭에서만 열 수 있는 상태는 명령만으로 잴 수 없다. 위의 휴대폰 상태는 시험용 실행기로 크기를 먼저 맞추고 쟀다.

## 작업 10: 마무리

- [x] `pnpm check`를 통과시키고 `origin/main`을 다시 합친 상태에서 한 번 더 돌린다.
- [x] 결과 문서를 `docs/analysis/`에 쓰고 색인에 올린다. 번호는 그때의 다음 번호를 쓴다. 대조 표, 걸린 시간, 알려진 한계를 담고 사진 원본은 커밋하지 않는다.
- [x] 잔여 업무 장부에 U1의 상태와 U2의 다음 할 일을 적는다.
- [x] 사용자에게 푸시와 PR을 허락받는다.
- [ ] 병합 뒤 `main`의 CI를 확인한다.
- [ ] 설치본 교체를 허락받고, 설치본에서 `pitter design check`를 한 번 돌린다.
- [ ] 사용자가 써 본 뒤 U2 설계를 시작한다.

## 완료 확인

설계의 완료 기준과 맞춘 것이다.

| 기준 | 확인하는 작업 |
| --- | --- |
| `pnpm check` 통과 | 10 |
| 설치본에서 실행 중인 화면을 재고 결과와 사진을 남긴다 | 10 |
| 대화·설정·티켓의 오류를 모두 대조하고 틀린 것이 열에 하나 이하 | 9 |
| 에이전트가 스킬만 읽고 검사·수정·재검사를 끝낸다 | 9 |
