# krill B3 설정 전체 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 시안 4.9절 설정 대화상자(General·Connected AI·Daemons · remote·Notifications), 4.0.6절 상태 표시줄(사용량 칩·새로고침·caffeinate·플러그), 5.13절 모바일 설정을 실제 데이터로 만든다.

**Architecture:** orca `accounts.list`의 `rateLimits`를 `packages/orca-client`가 엔진별 사용량(`EngineUsage`)으로 바꾸고, 서버가 기기별 `GET /api/v1/hosts/:id/usage`로 낸다. krill 설정(테마·강조색·터미널 글꼴·알림·사용량 알림)은 서버 SQLite `settings`에 두고 `GET/PATCH /api/v1/settings`로 화면과 폰이 함께 쓴다. caffeinate는 Electron `powerSaveBlocker`를 preload로 화면에 넘긴다.

**Tech Stack:** zod, Hono, node:sqlite, React 19, xterm.js, Electron, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`, 시안 분석 `docs/analysis/01-design-mockup.md` 4.0.6·4.9·5.13절.

## Global Constraints

- 웹 UI는 orca 형식을 모른다. `rateLimits` 해석은 `packages/orca-client`에만 둔다.
- 모르는 orca 응답(예: 새 `status` 값)은 메서드 이름과 받은 값을 담은 오류로 올린다.
- 계정 이메일, `providerAccountId`, 워크스페이스 이름은 화면·로그·API 응답에 싣지 않는다.
- 막대 색: 80% 이상 `#F2685E`, 60% 이상 `accent`, 그 밑 `var(--green)`. 상태 표시줄 숫자는 80% 이상이면 `#F2685E`, 아니면 `var(--text)`.
- 강조색 4개: `#E8B86B`(기본) `#F07454` `#8FB4FF` `#7FD1A0`.
- 설정 대화상자 z-index 45, 최대 1040×760, 가림막 패딩 32, 왼쪽 메뉴 220.
- 시험은 실사용 orca 세션을 건드리지 않는다. 사용량 적합성 시험은 읽기(`refreshUsage:false`)만 한다.

## 판단(계획 단계)

- 사용량은 기기마다 다르다(기기마다 로그인한 계정). Connected AI는 기기별로 묶어 보여 주고, 상태 표시줄 칩은 이 컴퓨터(로컬) 기기, 없으면 처음 연결된 기기의 값을 쓴다.
- 칩·카드의 막대 두 개: `session`(5시간) 창이 있으면 `5-hour limit`, `weekly`는 `Weekly limit`, `monthly`는 `Monthly limit`. 값이 없는 창은 그리지 않는다. `status`가 `ok`가 아니면 카드에 `Not connected`와 오류 한 줄을 보이고 칩은 `–`.
- 기본 모델 select, `Disconnect`, `+ Connect AI`, `Members on this engine`은 넣지 않는다. 계정을 바꾸는 orca RPC를 이번 묶음에서 쓰지 않고, 팀원은 팀 묶음 몫이다. 대신 카드 아래에 "로그인은 각 기기 orca 앱에서 한다"는 안내를 둔다.
- 언어는 기기마다(localStorage `krill.lang`) 둔다. 나머지 설정은 서버에 두어 폰과 공유한다.
- `System` 테마는 동작하게 만든다(`prefers-color-scheme`). 시안은 비활성으로 그렸지만 사양 문구가 "Follow the system"이다.
- 터미널 글꼴: `JetBrains Mono`(내장) · `D2Coding`(설치돼 있으면, 없으면 JetBrains Mono로 대체), 크기 12·13·14.
- 알림 다섯 개와 사용량 체크박스 중 `handoff`·`stopAt50`은 저장만 한다(웹 푸시·팀 묶음에서 적용). `Notify at 80%`는 이번에 화면 알림(`store.notify`)으로 적용한다: 한 창이 80%를 처음 넘을 때 한 번.
- `Restore phone-size sessions`는 기존 원격 설정(`restoreMinutes`)을 그대로 쓴다. 선택지 `After 5 min`(5)·`Immediately`(1, 최소값).
- 실행 중 서버 버튼은 브라우저 탭 묶음으로 미룬다(orca에 포트 RPC가 없다).
- Daemons · remote의 `Show pairing QR`·`+ Connect remote computer`는 로컬 화면에서만 보인다. 각각 기존 `RemoteDialog`, `AddHostDialog`를 연다.
- 지연(ms)은 연결 확인(`status.get`) 왕복 시간을 `HostSummary.latencyMs`로 싣는다.

## Review Focus

- 한 기기의 orca가 `accounts.list`를 모르거나 꺼져 있을 때: 그 기기 카드만 오류를 보이고 다른 기기·상태 표시줄은 정상이어야 한다.
- 설정 PATCH가 일부 필드만 올 때 나머지를 덮어쓰지 않아야 하고, 저장된 값이 옛 형식(필드 누락)이어도 기본값과 합쳐 읽어야 한다.
- 테마를 바꾸면 이미 열린 터미널의 색·글꼴도 바뀌어야 한다.
- `usedPercent`가 100을 넘거나 소수일 때: 막대는 100%에서 멈추고 숫자는 반올림한다.
- Electron 밖(브라우저·폰)에서는 caffeinate 버튼이 보이지 않아야 한다.

---

### Task 1: 프로토콜 — 설정·사용량 타입

**Files:**
- Create: `packages/protocol/src/settings.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/protocol/src/hosts.ts`
- Test: `packages/protocol/test/settings.test.ts`

**Interfaces:**
- Produces:
  - `ACCENTS = ['#E8B86B','#F07454','#8FB4FF','#7FD1A0'] as const`
  - `KrillSettings = { theme: 'dark'|'light'|'system'; accent: Accent; terminalFont: 'jetbrains'|'d2coding'; terminalSize: 12|13|14; notify: { needsYou, workDone, inbox, pushPr, dnd: boolean }; usage: { alert80, handoff, stopAt50: boolean } }`
  - `DEFAULT_SETTINGS`: dark, `#E8B86B`, jetbrains, 13, notify {true,true,true,false,false}, usage {true,true,false}
  - `SettingsPatch` zod: 위의 깊은 부분 객체, `.strict()`
  - `mergeSettings(base: KrillSettings, patch: unknown): KrillSettings`: 알 수 없는/틀린 값은 버리고 base 값을 쓴다(저장된 옛 값 읽기용)
  - `UsageWindow = { kind: 'session'|'weekly'|'monthly'; usedPercent: number; resetsAt?: number; resetText?: string }`
  - `EngineUsage = { engine: 'claude'|'codex'|'gemini'; status: 'ok'|'unavailable'|'error'; plan?: string; error?: string; windows: UsageWindow[]; updatedAt?: number }`
  - `HostUsage = { hostId: string; engines: EngineUsage[] }`
  - `HostSummary.latencyMs?: number`

- [ ] 시험: `SettingsPatch`가 `{theme:'light'}`·`{notify:{dnd:true}}`를 받고 `{theme:'blue'}`·`{extra:1}`을 거절. `mergeSettings(DEFAULT_SETTINGS, {theme:'light', notify:{dnd:true}, accent:'#000'})`이 theme light, dnd true, accent 기본값, 나머지 기본값.
- [ ] 실패 확인 → 구현 → 통과 → 커밋 `protocol(settings): 설정·사용량 타입`

### Task 2: orca-client — 사용량 읽기와 지연

**Files:**
- Create: `packages/orca-client/src/usage.ts`, `packages/orca-client/test/usage.test.ts`, `packages/orca-client/conformance/usage.conformance.test.ts`
- Modify: `packages/orca-client/src/index.ts`, `packages/orca-client/src/host-connection.ts`(+시험)

**Interfaces:**
- Produces: `orcaUsage.get(conn, { refresh?: boolean }): Promise<EngineUsage[]>` (`accounts.list {refreshUsage}`), `parseUsage(raw): EngineUsage[]`, `type OrcaUsage`. `HostState` connected에 `latencyMs: number`.

- [ ] 시험(`parseUsage`): 탐사로 본 모양 그대로 —
  - claude ok `planType:'max_20x'`, `session:null`, weekly 23 → `{engine:'claude', status:'ok', plan:'max_20x', windows:[{kind:'weekly', usedPercent:23, resetsAt, resetText:'Thu 8:00 AM'}]}`
  - codex `status:'error'`, `error:'...401...'` → `{status:'error', error, windows:[]}`
  - gemini `status:'unavailable'`, `updatedAt:0` → `updatedAt` 없음
  - `rateLimits`에 없는 엔진은 빼고, `opencodeGo` 등 다른 키는 무시
  - `status:'weird'` → `UnexpectedOrcaResponse`(메서드 `accounts.list`)
  - 응답에 이메일이 있어도 결과 JSON에 `@`가 없다
- [ ] 시험(host-connection): 연결 성공 상태에 `latencyMs`가 숫자.
- [ ] 구현, 통과, 적합성 시험(`orcaUsage.get(conn)`이 배열을 돌려주고 각 항목 status가 세 값 중 하나) 3기기 실행 → 커밋 `orca-client(usage): 엔진 사용량과 연결 지연`

### Task 3: 서버 — 설정·사용량 경로

**Files:**
- Create: `packages/server/src/settings-routes.ts`, `packages/server/test/settings-routes.test.ts`
- Modify: `packages/server/src/http.ts`, `hosts-service.ts`(`usageFor(id)`, summaries에 `latencyMs`), `orca-deps.ts`(`usage`), `test/fake-orca.ts`

**Interfaces:**
- Produces: `GET /api/v1/settings → KrillSettings`, `PATCH /api/v1/settings (SettingsPatch) → KrillSettings`, `GET /api/v1/hosts/:id/usage?refresh=1 → HostUsage`. 설정 키 `krill.settings`.

- [ ] 시험: 처음 GET이 `DEFAULT_SETTINGS`; PATCH `{notify:{dnd:true}}` 뒤 GET에 dnd true·나머지 유지; PATCH `{theme:'x'}` 400 `bad_request`; usage가 fake 값을 돌려주고 `refresh=1`이면 fake에 refresh true 전달; 없는 기기 404; 폰(device 토큰)도 settings·usage를 쓸 수 있다; summaries에 `latencyMs`.
- [ ] 구현, 통과 → 커밋 `server(settings): 설정·사용량 API`

### Task 4: 데스크톱 — caffeinate

**Files:**
- Create: `apps/desktop/src/caffeinate.ts`, `apps/desktop/test/caffeinate.test.ts`
- Modify: `apps/desktop/src/main.ts`, `apps/desktop/src/preload.ts`, `apps/desktop/src/commands.ts`

**Interfaces:**
- Produces: `createCaffeinate({ blocker: { start(type): number; stop(id): void; isStarted(id): boolean }, load(): boolean|undefined, save(on: boolean): void })` → `{ get(): boolean; set(on: boolean): boolean }`, 기본 켜짐, 타입 `'prevent-app-suspension'`. IPC `krill:caffeinate:get`/`krill:caffeinate:set`. preload `window.krill.caffeinate = { get(): Promise<boolean>; set(on): Promise<boolean> }`. 저장은 userData `caffeinate.json`.
- [ ] 시험: 처음 만들면 start 한 번; set(false) → stop, save(false); 저장값 false면 start 안 함; set(true) 두 번이면 start 한 번.
- [ ] 구현, 통과 → 커밋 `desktop(caffeinate): 잠자기 막기 토글`

### Task 5: 웹 — 설정 상태·외형 적용·사용량 훅

**Files:**
- Create: `apps/web/src/settings/useSettings.ts`, `apps/web/src/settings/useUsage.ts`, `apps/web/src/settings/appearance.ts`, `apps/web/test/settings-state.test.tsx`
- Modify: `apps/web/src/api/client.ts`(`settings.get/patch`, `hosts.usage(id, refresh)`), `apps/web/src/api/mock.ts`(시안 값), `apps/web/src/terminal/TerminalPane.tsx`, `apps/web/src/main.tsx`

**Interfaces:**
- Produces:
  - `useSettings(client): { settings: KrillSettings; patch(p: SettingsPatch): Promise<void> }` — 낙관 반영, 실패 시 되돌리고 오류를 던진다.
  - `applyAppearance(root: HTMLElement, s: KrillSettings, prefersLight: boolean)`: `.light` 토글, `--accent` 설정.
  - `terminalFontOf(s) → { fontFamily, fontSize }`
  - `SettingsContext`(main.tsx가 공급, TerminalPane이 읽고 열린 터미널의 `options.theme/fontFamily/fontSize`를 바꾼다)
  - `useUsage(client, hosts): { byHost: Record<string, HostUsage|Error>; refresh(): void; updatedAt?: number }` — 60초마다, 연결된 기기만, 한 기기 실패는 그 기기만 Error.
  - `barColor(pct) → '#F2685E'|'var(--accent)'|'var(--green)'`, `primaryUsage(hosts, byHost) → HostUsage|undefined`
  - 80% 알림: `usage.alert80`이 켜져 있으면 (기기, 엔진, 창)이 80% 이상으로 처음 바뀔 때 `store.notify` 한 번.
- [ ] 시험: applyAppearance(light/system+prefersLight/dark)와 accent; mergeSettings 실패 시 되돌림; useUsage 한 기기 실패 격리·refresh가 `refresh=true` 호출; barColor 경계 59/60/79/80; 80% 알림 한 번만.
- [ ] 구현, 통과 → 커밋 `web(settings): 설정 상태·외형·사용량 훅`

### Task 6: 웹 — 설정 대화상자와 상태 표시줄

**Files:**
- Create: `apps/web/src/settings/SettingsDialog.tsx`, `apps/web/src/settings/UsageBars.tsx`, `apps/web/test/settings-dialog.test.tsx`
- Modify: `apps/web/src/chrome/StatusBar.tsx`, `apps/web/src/App.tsx`, i18n en/ko, `apps/web/src/theme/icons.tsx`(컵·새로고침)

**Interfaces:**
- Consumes: Task 5 전부, `RemoteDialog`, `AddHostDialog`.
- Produces: `SettingsDialog({ section, onSection, onClose, ... })`, 섹션 `'general'|'ai'|'daemons'|'notifications'`.

- [ ] 시험: ⚙ → General, 상태 표시줄 칩 → Connected AI, 플러그 → Daemons; Theme Light 누르면 patch `{theme:'light'}`; 강조색 원 선택; 언어 select가 onLang; 알림 체크가 patch; Daemons 행에 기기 이름·`Connected · 12ms`; 폰(device)에는 `Show pairing QR` 없음; 사용량 카드 오류 기기는 `Not connected`; 칩 값 반올림·80% 이상 빨강·status 비정상 `–`; caffeinate는 `window.krill.caffeinate`가 있을 때만.
- [ ] 구현, 통과 → 커밋 `web(settings): 설정 대화상자와 상태 표시줄 사용량`

### Task 7: 모바일 설정 화면

**Files:**
- Create: `apps/web/src/mobile/SettingsScreen.tsx`
- Modify: `apps/web/src/mobile/MobileApp.tsx`, `apps/web/test/mobile.test.tsx`

- [ ] 시험: ⚙가 전체 화면 설정을 연다(뒤로 버튼 44×44); Connected AI 카드(기기 이름 묶음); Theme Dark/Light 세그먼트가 patch; `Remote daemons` 행에 연결 수; `Needs-you alerts`·`Alert at 80% of limit` 체크가 patch; 언어 선택이 남아 있다.
- [ ] 구현, 통과 → 커밋 `web(mobile): 모바일 설정 화면`

### Task 8: e2e·문서

**Files:**
- Create: `apps/web/e2e/settings-mock.spec.ts`, `apps/web/e2e/settings.spec.ts`(실제), `docs/analysis/15-b3-settings.md`
- Modify: `docs/analysis/README.md`

- [ ] mock e2e: 설정 열기·섹션 전환·Light 적용(`.kr.light`)·칩 클릭으로 Connected AI.
- [ ] 실제 e2e(3기기): 상태 표시줄 칩이 그려지고 Connected AI에 기기 묶음이 보인다(값은 검사하지 않음).
- [ ] `pnpm check` 통과, 시안 비교 캡처(커밋하지 않음), 결과 문서 → 커밋 `docs(b3): 설정 결과와 e2e`
