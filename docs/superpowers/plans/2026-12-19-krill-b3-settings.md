# krill B3 all settings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the settings dialog of mockup section 4.9 (General, Connected AI, Daemons · remote, Notifications), the status bar of section 4.0.6 (usage chips, reload, caffeinate, plug) and the mobile settings of section 5.13 with real data.

**Architecture:** `packages/orca-client` turns `rateLimits` of orca `accounts.list` into usage per engine (`EngineUsage`), and the server publishes it per device at `GET /api/v1/hosts/:id/usage`. krill settings (theme, accent color, terminal font, notifications, usage alerts) live in `settings` of the server SQLite and are shared by the screen and phones through `GET/PATCH /api/v1/settings`. For caffeinate, Electron `powerSaveBlocker` is passed to the screen through preload.

**Tech Stack:** zod, Hono, node:sqlite, React 19, xterm.js, Electron, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`, mockup analysis `docs/analysis/01-design-mockup.md` sections 4.0.6, 4.9 and 5.13.

## Global Constraints

- The web UI does not know orca formats. Interpretation of `rateLimits` lives only in `packages/orca-client`.
- Unknown orca responses (for example a new `status` value) are raised as an error with the method name and the value received.
- Account emails, `providerAccountId` and workspace names are not put on screens or in logs or API responses.
- Bar color: `#F2685E` at 80% or more, `accent` at 60% or more, `var(--green)` below that. The number in the status bar is `#F2685E` at 80% or more, otherwise `var(--text)`.
- 4 accent colors: `#E8B86B` (default) `#F07454` `#8FB4FF` `#7FD1A0`.
- Settings dialog z-index 45, maximum 1040×760, backdrop padding 32, left menu 220.
- Tests do not touch orca sessions in real use. The usage conformance test only reads (`refreshUsage:false`).

## Calls (at the planning stage)

- Usage differs per device (each device has its own signed-in account). Connected AI is grouped by device, and the status bar chips use the values of this computer (local), or of the first connected device if there is none.
- Two bars on chips and cards: `5-hour limit` if there is a `session` (5-hour) window, `Weekly limit` for `weekly`, `Monthly limit` for `monthly`. Windows with no value are not drawn. If `status` is not `ok`, the card shows `Not connected` and one line of error, and the chip shows `–`.
- The default model select, `Disconnect`, `+ Connect AI` and `Members on this engine` are not included. This bundle does not use orca RPC that changes accounts, and members belong to the team bundle. Instead, below the cards there is a note that "sign-in is done in the orca app of each device".
- Language is kept per device (localStorage `krill.lang`). The other settings are kept on the server and shared with phones.
- The `System` theme is made to work (`prefers-color-scheme`). The mockup draws it as disabled, but the spec text is "Follow the system".
- Terminal fonts: `JetBrains Mono` (bundled) and `D2Coding` (if installed; JetBrains Mono instead if not), sizes 12, 13 and 14.
- Of the five notifications and the usage checkboxes, `handoff` and `stopAt50` are only stored (applied in the web push and team bundles). `Notify at 80%` is applied now as an on-screen notice (`store.notify`): once, when a window first passes 80%.
- `Restore phone-size sessions` uses the existing remote setting (`restoreMinutes`) as it is. Choices `After 5 min` (5) and `Immediately` (1, the minimum).
- The running servers button is postponed to the browser tab bundle (orca has no port RPC).
- `Show pairing QR` and `+ Connect remote computer` in Daemons · remote show only on the local screen. They open the existing `RemoteDialog` and `AddHostDialog`.
- Latency (ms) is the round-trip time of the connection check (`status.get`), carried as `HostSummary.latencyMs`.

## Review Focus

- When orca on one device does not know `accounts.list` or is off: only that device's card shows an error, and other devices and the status bar must be normal.
- When a settings PATCH brings only some fields, the rest must not be overwritten, and stored values in an old format (missing fields) must still be read merged with the defaults.
- Changing the theme must also change the colors and font of terminals already open.
- When `usedPercent` is over 100 or a decimal: the bar stops at 100% and the number is rounded.
- Outside Electron (browser, phone), the caffeinate button must not be visible.

---

### Task 1: protocol — settings and usage types

**Files:**
- Create: `packages/protocol/src/settings.ts`
- Modify: `packages/protocol/src/index.ts`, `packages/protocol/src/hosts.ts`
- Test: `packages/protocol/test/settings.test.ts`

**Interfaces:**
- Produces:
  - `ACCENTS = ['#E8B86B','#F07454','#8FB4FF','#7FD1A0'] as const`
  - `KrillSettings = { theme: 'dark'|'light'|'system'; accent: Accent; terminalFont: 'jetbrains'|'d2coding'; terminalSize: 12|13|14; notify: { needsYou, workDone, inbox, pushPr, dnd: boolean }; usage: { alert80, handoff, stopAt50: boolean } }`
  - `DEFAULT_SETTINGS`: dark, `#E8B86B`, jetbrains, 13, notify {true,true,true,false,false}, usage {true,true,false}
  - `SettingsPatch` zod: a deep partial object of the above, `.strict()`
  - `mergeSettings(base: KrillSettings, patch: unknown): KrillSettings`: drops unknown/wrong values and uses the base values (for reading old stored values)
  - `UsageWindow = { kind: 'session'|'weekly'|'monthly'; usedPercent: number; resetsAt?: number; resetText?: string }`
  - `EngineUsage = { engine: 'claude'|'codex'|'gemini'; status: 'ok'|'unavailable'|'error'; plan?: string; error?: string; windows: UsageWindow[]; updatedAt?: number }`
  - `HostUsage = { hostId: string; engines: EngineUsage[] }`
  - `HostSummary.latencyMs?: number`

- [ ] Tests: `SettingsPatch` accepts `{theme:'light'}` and `{notify:{dnd:true}}` and refuses `{theme:'blue'}` and `{extra:1}`. `mergeSettings(DEFAULT_SETTINGS, {theme:'light', notify:{dnd:true}, accent:'#000'})` gives theme light, dnd true, the default accent and defaults for the rest.
- [ ] Confirm failure → implement → pass → commit `protocol(settings): settings and usage types`

### Task 2: orca-client — reading usage and latency

**Files:**
- Create: `packages/orca-client/src/usage.ts`, `packages/orca-client/test/usage.test.ts`, `packages/orca-client/conformance/usage.conformance.test.ts`
- Modify: `packages/orca-client/src/index.ts`, `packages/orca-client/src/host-connection.ts` (+tests)

**Interfaces:**
- Produces: `orcaUsage.get(conn, { refresh?: boolean }): Promise<EngineUsage[]>` (`accounts.list {refreshUsage}`), `parseUsage(raw): EngineUsage[]`, `type OrcaUsage`. `latencyMs: number` on the connected `HostState`.

- [ ] Tests (`parseUsage`): with the shapes seen in the probe as they are —
  - claude ok `planType:'max_20x'`, `session:null`, weekly 23 → `{engine:'claude', status:'ok', plan:'max_20x', windows:[{kind:'weekly', usedPercent:23, resetsAt, resetText:'Thu 8:00 AM'}]}`
  - codex `status:'error'`, `error:'...401...'` → `{status:'error', error, windows:[]}`
  - gemini `status:'unavailable'`, `updatedAt:0` → no `updatedAt`
  - engines not in `rateLimits` are left out, and other keys such as `opencodeGo` are ignored
  - `status:'weird'` → `UnexpectedOrcaResponse` (method `accounts.list`)
  - even if the response has an email, the result JSON has no `@`
- [ ] Test (host-connection): `latencyMs` is a number in the connected state.
- [ ] Implement, pass, run the conformance test (`orcaUsage.get(conn)` returns an array and the status of each entry is one of three values) on 3 devices → commit `orca-client(usage): engine usage and connection latency`

### Task 3: server — settings and usage routes

**Files:**
- Create: `packages/server/src/settings-routes.ts`, `packages/server/test/settings-routes.test.ts`
- Modify: `packages/server/src/http.ts`, `hosts-service.ts` (`usageFor(id)`, `latencyMs` in summaries), `orca-deps.ts` (`usage`), `test/fake-orca.ts`

**Interfaces:**
- Produces: `GET /api/v1/settings → KrillSettings`, `PATCH /api/v1/settings (SettingsPatch) → KrillSettings`, `GET /api/v1/hosts/:id/usage?refresh=1 → HostUsage`. Setting key `krill.settings`.

- [ ] Tests: the first GET is `DEFAULT_SETTINGS`; after PATCH `{notify:{dnd:true}}`, GET has dnd true and the rest kept; PATCH `{theme:'x'}` gives 400 `bad_request`; usage returns the fake values, and with `refresh=1` refresh true is passed to the fake; an unknown device gives 404; phones (device token) can use settings and usage too; `latencyMs` in summaries.
- [ ] Implement, pass → commit `server(settings): settings and usage API`

### Task 4: desktop — caffeinate

**Files:**
- Create: `apps/desktop/src/caffeinate.ts`, `apps/desktop/test/caffeinate.test.ts`
- Modify: `apps/desktop/src/main.ts`, `apps/desktop/src/preload.ts`, `apps/desktop/src/commands.ts`

**Interfaces:**
- Produces: `createCaffeinate({ blocker: { start(type): number; stop(id): void; isStarted(id): boolean }, load(): boolean|undefined, save(on: boolean): void })` → `{ get(): boolean; set(on: boolean): boolean }`, on by default, type `'prevent-app-suspension'`. IPC `krill:caffeinate:get`/`krill:caffeinate:set`. preload `window.krill.caffeinate = { get(): Promise<boolean>; set(on): Promise<boolean> }`. Stored in userData `caffeinate.json`.
- [ ] Tests: start once when first created; set(false) → stop, save(false); no start if the stored value is false; set(true) twice starts once.
- [ ] Implement, pass → commit `desktop(caffeinate): keep-awake toggle`

### Task 5: web — settings state, applying appearance, usage hook

**Files:**
- Create: `apps/web/src/settings/useSettings.ts`, `apps/web/src/settings/useUsage.ts`, `apps/web/src/settings/appearance.ts`, `apps/web/test/settings-state.test.tsx`
- Modify: `apps/web/src/api/client.ts` (`settings.get/patch`, `hosts.usage(id, refresh)`), `apps/web/src/api/mock.ts` (mockup values), `apps/web/src/terminal/TerminalPane.tsx`, `apps/web/src/main.tsx`

**Interfaces:**
- Produces:
  - `useSettings(client): { settings: KrillSettings; patch(p: SettingsPatch): Promise<void> }` — applied optimistically; on failure it reverts and throws the error.
  - `applyAppearance(root: HTMLElement, s: KrillSettings, prefersLight: boolean)`: toggles `.light`, sets `--accent`.
  - `terminalFontOf(s) → { fontFamily, fontSize }`
  - `SettingsContext` (provided by main.tsx; TerminalPane reads it and changes `options.theme/fontFamily/fontSize` of open terminals)
  - `useUsage(client, hosts): { byHost: Record<string, HostUsage|Error>; refresh(): void; updatedAt?: number }` — every 60 seconds, only connected devices; the failure of one device is an Error only for that device.
  - `barColor(pct) → '#F2685E'|'var(--accent)'|'var(--green)'`, `primaryUsage(hosts, byHost) → HostUsage|undefined`
  - 80% alert: if `usage.alert80` is on, `store.notify` once when a (device, engine, window) first becomes 80% or more.
- [ ] Tests: applyAppearance (light/system+prefersLight/dark) and accent; reverting when mergeSettings fails; useUsage isolating the failure of one device, and refresh calling with `refresh=true`; barColor boundaries 59/60/79/80; the 80% alert only once.
- [ ] Implement, pass → commit `web(settings): settings state, appearance and usage hook`

### Task 6: web — settings dialog and status bar

**Files:**
- Create: `apps/web/src/settings/SettingsDialog.tsx`, `apps/web/src/settings/UsageBars.tsx`, `apps/web/test/settings-dialog.test.tsx`
- Modify: `apps/web/src/chrome/StatusBar.tsx`, `apps/web/src/App.tsx`, i18n en/ko, `apps/web/src/theme/icons.tsx` (cup, reload)

**Interfaces:**
- Consumes: all of Task 5, `RemoteDialog`, `AddHostDialog`.
- Produces: `SettingsDialog({ section, onSection, onClose, ... })`, sections `'general'|'ai'|'daemons'|'notifications'`.

- [ ] Tests: ⚙ → General, status bar chip → Connected AI, plug → Daemons; pressing Theme Light patches `{theme:'light'}`; choosing an accent circle; the language select calls onLang; notification checkboxes patch; device name and `Connected · 12ms` on Daemons rows; no `Show pairing QR` on a phone (device); the usage card of a device with an error shows `Not connected`; chip values rounded, red at 80% or more, `–` when status is abnormal; caffeinate only when `window.krill.caffeinate` exists.
- [ ] Implement, pass → commit `web(settings): settings dialog and usage in the status bar`

### Task 7: mobile settings screen

**Files:**
- Create: `apps/web/src/mobile/SettingsScreen.tsx`
- Modify: `apps/web/src/mobile/MobileApp.tsx`, `apps/web/test/mobile.test.tsx`

- [ ] Tests: ⚙ opens full-screen settings (back button 44×44); Connected AI cards (grouped by device name); the Theme Dark/Light segment patches; number of connections on the `Remote daemons` row; `Needs-you alerts` and `Alert at 80% of limit` checkboxes patch; the language choice is still there.
- [ ] Implement, pass → commit `web(mobile): mobile settings screen`

### Task 8: e2e and documents

**Files:**
- Create: `apps/web/e2e/settings-mock.spec.ts`, `apps/web/e2e/settings.spec.ts` (real), `docs/analysis/15-b3-settings.md`
- Modify: `docs/analysis/README.md`

- [ ] mock e2e: opening settings, switching sections, applying Light (`.kr.light`), Connected AI by clicking a chip.
- [ ] Real e2e (3 devices): status bar chips are drawn and Connected AI shows device groups (values are not checked).
- [ ] `pnpm check` passes, mockup comparison captures (not committed), result document → commit `docs(b3): settings results and e2e`
