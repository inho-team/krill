# krill 브라우저 2단계(읽기와 조작) 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 에이전트가 `krill browser` 명령과 스크립트로 자기 공간의 페이지를 읽고 조작하며, 사용자는 그 공간을 krill 화면에서 지켜보고 끝낼 수 있다.

**Architecture:** `packages/browser`의 `PageDriver`가 CDP 통로만 받아 읽기·찾기·입력을 한다. 서버의 `BrowserService`가 공간·실행·한도를 판단하고 페이지마다 `PageDriver`를 둔다. 스크립트는 `krill` 명령 프로세스에서 돌고, 동작 하나가 `/cli/v1/browser` 호출 하나다.

**Tech Stack:** TypeScript, Electron 45.8.2 `webContents.debugger`, hono, zod, vitest, Playwright(Electron)

**Spec:** [krill 브라우저 설계](../specs/2026-12-19-krill-browser-design.md) 4.2, 5, 6, 7.2, 7.3, 8, 9절. 근거: [0단계](../../analysis/26-browser-probe.md), [1단계](../../analysis/27-browser-tabs.md)

## Global Constraints

- 에이전트 공간의 페이지는 최대 5개, 페이지가 떠 있는 공간은 최대 4개. 넘으면 거절한다.
- `agent` 상태에서 30분 동안 명령이 없으면 페이지를 내리고 주소만 남긴다. 다시 열리면 결과에 적는다.
- 페이지 읽기는 기본이 보이는 영역, 상한 12,000자. 잘리면 적는다. 비밀번호 칸의 값은 가린다.
- 요소 번호는 (페이지, 프레임, 문서, 노드)에 묶고, 바뀌면 `stale_ref`다. 비슷한 요소를 대신 누르지 않는다.
- `evaluate`는 `throwOnSideEffect`로 읽기만 한다. CDP를 직접 부르는 동작은 없다.
- 한 공간에는 스크립트를 한 번에 하나만 실행한다.
- 기록은 최근 500개, 시간·동작·사이트 호스트·결과만. 입력한 글자, 전체 주소, 페이지 내용은 남기지 않는다.
- 2단계에는 승인이 없으므로 `--login`, `login`, `handoff`, `wait`, `finish --keep`을 "아직 지원하지 않는다"로 거절한다(종료 코드 1).
- 명령 종료 코드: 0 성공, 1 실패, 2 사용법, 3은 3단계에서 쓴다.
- 명령 경로는 로컬 서버에만 붙인다. 폰과 외부 포트에는 없다.
- 사용자의 마우스·키보드·클립보드·열린 창을 건드리지 않는다. 시험은 임시 폴더와 저장소 안의 시험 페이지만 쓴다.

## Review Focus

1. 스크립트 프로세스가 중간에 죽음(Ctrl+C, 시간 초과): 실행 잠금이 바로 풀리고 남은 동작이 들어가지 않아야 한다. → Task 2 `연결이 끊기면 실행이 끝난다`
2. 동작 도중 페이지가 이동하거나 요소가 사라짐: 멈추지 않고 `stale_ref`나 `timeout`으로 끝나야 한다. → Task 3 `이동하면 예전 번호는 stale_ref`
3. 경고 창이 뜬 채 다른 동작: 기다리지 않고 `dialog_open`이어야 한다. → Task 3 `경고 창`
4. 페이지가 파일 선택 창·인쇄 창·복사를 부름: 사용자 화면에 창이 뜨거나 클립보드가 바뀌지 않아야 한다. → Task 3 `사용자 것을 건드리지 않는다`
5. 스크립트에서 `await`를 빠뜨림: 조용히 성공하지 않고 동작을 기다린 뒤 실패를 알려야 한다. → Task 4 `await를 빠뜨려도 실패를 알린다`

## 공용 이름

```ts
// packages/browser
export interface Cdp {
  send(method: string, params?: object, sessionId?: string): Promise<any>
  on(listener: (method: string, params: any, sessionId?: string) => void): () => void
}
export class ActionError extends Error { code: ActionErrorCode }
export class PageDriver {
  static attach(cdp: Cdp): Promise<PageDriver>
  run(action: BrowserAction, opts: { signal: AbortSignal; allows(url: string): boolean }): Promise<ActionResult>
  dispose(): void
}
// packages/protocol
export const BrowserAction  // zod discriminatedUnion('do')
export type BrowserReceipt = { value?: unknown; notes?: string[]; popups?: string[]; dialog?: { type: string; message: string } }
// packages/server BrowserHost에 더함
cdp(pageId: string): Promise<Cdp>
```

### Task 1: 페이지 읽기와 조작(`packages/browser`)

**Files:** Create `packages/browser/{package.json,tsconfig.json}`, `src/{index,cdp,errors,target,tree,frames,keys,page}.ts`, `test/{target,tree,keys}.test.ts`. Create `packages/protocol/src/browser-agent.ts`.

**Produces:** 위 `Cdp`, `ActionError`, `PageDriver`, `BrowserAction`. 대상 문법은 `ref=3`/`@3`, `loc=role:button[name=저장]`, `loc=css:…`, `text=…`이다. 이름은 공백을 줄여 정확히 비교한다. 여러 개면 `ambiguous`와 후보의 번호를 알린다.

- [ ] 실패하는 단위 시험: 대상 문법(따옴표·대괄호가 든 이름, 빈 값 거절), 접근성 트리 → 글(중복 글자 줄이기, 값·상태 표시, 비밀번호 가림, 12,000자 잘림 표시, 보이는 영역만, 조작 요소만, 두 번 읽어 같은 결과와 같은 번호), 키 이름(`Enter`, `Shift+Tab`, `Meta+A`, 복사·붙여넣기 키 거절)
- [ ] `pnpm --filter @krill/browser test` 실패 확인 → 구현 → 통과
- [ ] 커밋 `browser(driver): 페이지 읽기와 조작`

### Task 2: 공간·실행·기록(`packages/server`)

**Files:** Create `packages/server/src/{browser-agent,browser-cli-routes}.ts`, `test/browser-agent.test.ts`. Modify `browser.ts`, `browser-routes.ts`, `cli-access.ts`, `index.ts`, `test/fake-browser.ts`, `packages/protocol/src/{browser,errors}.ts`.

**Consumes:** Task 1의 `PageDriver`, `BrowserAction`.

**Produces:**
- `POST /cli/v1/browser/spaces {name, ticket?, me?}` → `{space}`, `GET …/spaces?ticket=&me=` → `{spaces}`, `POST …/spaces/:id/finish`
- `POST …/spaces/:id/runs` → 끝나지 않는 응답. 첫 줄 `{"runId":…}`, 15초마다 빈 줄. 연결이 끊기면 실행을 끝낸다.
- `POST …/runs/:runId/actions` `BrowserAction & {page?}` → `{result, space}`
- 화면용 `DELETE /api/v1/browser/spaces/:id`, `browser.changed`에 `spaces: BrowserSpaceView[]`

- [ ] 실패하는 시험: 이름·티켓·세션으로 목록 거르기(둘 다 없으면 빈 목록), 두 번째 실행 거절(`busy`), `연결이 끊기면 실행이 끝난다`, 막은 주소, 새 창이 결과의 `popups`에 `p2`로 담김, 30분 유휴 뒤 페이지가 내려가고 다음 동작 때 다시 열리며 `notes`에 적힘, 실행 중에는 내리지 않음, 다시 켜면 "중단됨"으로 보이고 동작은 `space_closed`, 기록이 500개를 넘지 않고 글자·전체 주소가 없음, 화면 토큰으로 명령 경로를 못 쓰고 명령 토큰으로 화면 경로를 못 씀, 외부 포트에 경로 없음
- [ ] 실패 확인 → 구현 → `pnpm --filter @krill/server test` 통과
- [ ] 커밋 `browser(server): 에이전트 공간의 실행과 동작 API`

### Task 3: 실제 Chromium에 연결(`apps/desktop`)

**Files:** Modify `src/browser-host.ts`, `test/site.ts`. Create `test/browser-agent.test.ts`.

**Consumes:** `BrowserHost.cdp`. 빈 `webContents`는 CDP에 답하지 않으므로 먼저 `about:blank`를 연다. 에이전트 페이지는 Electron의 `-run-dialog` 처리기를 빼고 CDP로 답한다.

- [ ] 실패하는 시험(시험 페이지, 빌드한 앱): 양식 저장(글자·선택·체크·날짜), 다른 출처 iframe·shadow DOM, 화면 밖 버튼, 가려진 버튼은 `not_actionable`, `이동하면 예전 번호는 stale_ref`, `경고 창`, 새 창, 끌어 놓기, 올리기, `evaluate` 읽기 전용, 화면 캡처, 요소 1,000개 1초 안, `사용자 것을 건드리지 않는다`(파일 선택·인쇄·복사·초점), 공간 4개 동시 실행
- [ ] 실패 확인 → 구현 → `pnpm --filter @krill/desktop test` 통과
- [ ] 커밋 `browser(desktop): 에이전트 페이지의 CDP 연결`

### Task 4: 명령과 스킬(`packages/cli`)

**Files:** Create `src/browser.ts`, `src/browser-script.ts`, `src/skills/krill-browser.md`, `stubs/krill-browser/SKILL.md`, `test/browser.test.ts`. Modify `run.ts`, `client.ts`, `test/skills.test.ts`. 시작 전에 `origin/main`(C3)을 합친다.

**Produces:** `krill browser create|list|run|finish`. 스크립트의 `space.newPage(url)`, `space.page('p1')`, `space.pages()`, 페이지 동작은 설계 6.2절의 이름.

- [ ] 실패하는 시험: 네 명령의 출력과 종료 코드, 스크립트의 줄 번호가 맞는 오류, `await를 빠뜨려도 실패를 알린다`, 실패해도 마지막에 상태 줄, 화면 캡처를 파일로 저장, 거절하는 명령들, 스킬 예시가 모두 실행됨
- [ ] 실패 확인 → 구현 → `pnpm --filter @krill/cli test` 통과
- [ ] 빌드한 앱과 실제 `krill` 명령으로 공간 두 개에서 동시에 양식을 저장하는 시험을 `apps/desktop/test/browser-agent.test.ts`에 더한다
- [ ] 커밋 `browser(cli): krill browser 명령과 스킬`

### Task 5: 화면(`apps/web`)

**Files:** Create `src/browser/{SpaceList,SpacePane}.tsx`, `test/browser-space.test.tsx`. Modify `AgentsPanel.tsx`, `App.tsx`, `TabRow.tsx`, `api/{client,store,mock}.ts`, `i18n/{ko,en}.ts`, `apps/desktop/src/browser-host.ts`(`capture`가 에이전트 페이지도 읽게).

- Agents 패널의 "브라우저 공간" 묶음에 이름·상태를 보인다. 누르면 탭으로 연다. 탭을 닫아도 공간은 남는다. 에이전트가 공간을 만들어도 화면은 바뀌지 않는다.
- 탭은 페이지 줄, 주소(읽기 전용), `● <이름> 조작 중`, `공간 끝내기`, 화면(보는 동안 0.5초마다 새로 찍은 그림과 마지막 동작 위치)을 보인다. 그림이라 눌러도 입력이 들어가지 않는다.

- [ ] 실패하는 시험 → 구현 → `pnpm --filter @krill/web test` 통과
- [ ] 커밋 `browser(web): 에이전트 공간 보기`

## 마무리

- [ ] Claude 두 세션이 각자의 공간에서 동시에 시험 양식을 저장하는지 실제로 확인한다. Codex는 사용 한도가 풀리는 2026-12-22 뒤에 확인한다.
- [ ] 결과를 `docs/analysis/`에 남기고 설계의 바뀐 곳을 고친다.
- [ ] `pnpm check` 통과, 전체 검토 1회, 수정 1회
