# B1c 모바일 화면·외부 접속·폰 크기 터미널 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 폰 브라우저가 Tailscale 주소로 krill에 붙어(일회용 코드로 기기 등록) 세션 목록·터미널(폰 크기)·에이전트 탭을 쓰고, 데스크톱은 폰 크기 상태를 보고 되돌릴 수 있다.

**Architecture:** krill 서버는 지금의 로컬 포트(세션 토큰) 옆에 외부 전용 포트(기기 쿠키)를 하나 더 열고, `tailscale serve`가 https로 그 포트를 내보낸다. 폰 크기는 orca `terminal.resizeForClient`(`mobile-fit`/`restore`)를 krill 서버가 부르고, 폰이 떠나면 설정에 따라 서버가 타이머로 복원한다. 웹 UI는 폭 640 이하에서 모바일 레이아웃(탭 화면·세션 화면)을 쓴다.

**Tech Stack:** 기존(Hono, ws, node:sqlite, React 19, xterm 6, Playwright) + `qrcode`(QR SVG 생성, MIT).

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md`(5.3, 6.2, 6.4, 7절 B1 모바일), 시안 `docs/analysis/01-design-mockup.md` 5.0·5.2·5.3·5.6·5.8절, B0 관찰 `docs/analysis/10-b0-orca-connection.md` 3절.

## Global Constraints

- 맥북 krill 창은 인증 없음(로컬 포트, 세션 토큰). 외부 포트만 기기 토큰(httpOnly·Secure·SameSite=Strict 쿠키 `krill_device`)을 요구한다(설계 6.2).
- 외부 공개는 설정에서 켜고 끈다. 꺼져 있으면 외부 포트를 열지 않는다. 외부 포트도 `127.0.0.1`에만 바인드하고 `tailscale serve`만 그 앞에 선다.
- `tailscale serve`는 krill 전용 https 포트 `47843`만 추가·삭제한다. 다른 serve 항목(443, 8443 등)은 건드리지 않는다.
- 기기 등록 코드: 일회용, 8자(혼동 글자 제외 대문자·숫자), 5분 유효. 토큰은 32바이트 난수, DB에는 SHA-256만 저장. 코드·토큰은 로그·화면 캡처·커밋에 남기지 않는다.
- 폰 크기: 폰 화면이 터미널을 보면 `mobile-fit`(폰 cols·rows), 떠날 때 기본 "5분 뒤 복원"(설정으로 "폰 크기 유지"), 데스크톱에 `Restore` 버튼. 복원은 krill 서버가 부른다(B0: orca 자동 복원 없음).
- 폰 출력은 데스크톱과 같은 JSON 구독 중계(설계 6.4). orca 폰 바이너리 구독은 쓰지 않는다.
- 모바일 화면 크기 시안 390×844, 터치 대상 44 이상(시안 5.0).
- 화면은 orca 형식을 모른다. 모르는 orca 응답은 메서드 이름과 함께 오류로 올린다.

## Review Focus

- **폰 크기 중 입력 거절:** orca는 폰 크기 동안 입력권을 폰 client로 넘긴다(B0, 실행에 따라 반대 결과도 있었음). 폰·데스크톱 어느 화면에서 쳐도 입력이 가야 한다 → Task 2 적합성 `input is accepted while phone-fit`, Task 3 `retries input with the other client type when rejected`.
- **폰이 떠난 뒤 복원 누락·중복:** 폰 화면이 둘이거나, 떠났다 다시 오면 타이머가 취소돼야 하고, 서버가 꺼질 때 폰 크기인 터미널은 복원돼야 한다 → Task 3 `restores after delay when last phone leaves`, `phone returning cancels restore`, `close restores phone-fit terminals`.
- **외부 포트 인증 우회:** 외부 포트에서 세션 토큰(쿼리·Bearer)이나 위조 Origin으로 API·WebSocket에 들어올 수 없어야 한다. 해제한 기기의 쿠키는 즉시 거절 → Task 4 `external port rejects session token`, `revoked device is rejected`, `ws on external port needs device cookie and same origin`.
- **코드 재사용·추측:** 쓴 코드는 다시 못 쓰고, 틀린 코드 5번이면 그 코드를 버린다 → Task 4 `code is single use`, `code dies after 5 wrong tries`.
- **좁은 창의 데스크톱:** 데스크톱 창을 640 이하로 줄이면 모바일 레이아웃이 되지만 폰 크기(`mobile-fit`)는 걸지 않는다(폰 크기는 외부 기기에서만) → Task 5 `narrow desktop window uses mobile layout without phone fit`.

---

### Task 1: protocol — 폰 크기·외부 접속 메시지

**Files:** Modify `packages/protocol/src/terminal.ts`, Create `packages/protocol/src/remote.ts`, Modify `src/index.ts`; Test `packages/protocol/test/remote.test.ts`

**Interfaces — Produces:**
- `terminal.attach`에 선택 필드 `phone?: true`(폰 화면이 붙는다 → 서버가 폰 크기로 맞춤). 기존 `cols`/`rows`가 폰 크기.
- 화면 → 서버 `terminal.restore {hostId, terminalId}`(데스크톱 Restore 버튼).
- 서버 → 화면 `terminal.fit {hostId, terminalId, mode: 'phone' | 'desktop', cols?, rows?, restoreAt?: number}`.
- `remote.ts`: `RemoteStatus = {enabled, url?: string, port?: number, tailscale: 'ok' | 'missing' | 'error', error?: string, keepPhoneSize: boolean, restoreMinutes: number}`, `PairCode = {code, expiresAt, url}`, `DeviceSummary = {id, name, createdAt, lastSeenAt?}`, zod `RemoteSettingsPatch {enabled?, keepPhoneSize?, restoreMinutes?: 1..120}`, `ClaimRequest {code: /^[A-Z2-9]{8}$/, name: 1..60}`, 서버 → 화면(로컬) `devices.changed {devices}`. 외부 화면에는 `whoami {kind: 'local' | 'device', deviceName?}` HTTP 응답.

- [ ] **Step 1: 시험** `parses phone attach and restore`, `rejects bad claim code`, `remote patch bounds restore minutes`.
- [ ] **Step 2: 실패 확인 → Step 3: 구현 → Step 4: 통과** — `pnpm --filter @krill/protocol test`.
- [ ] **Step 5: 커밋** — `feat(protocol): 폰 크기·외부 접속 메시지`

### Task 2: orca-client — 폰 크기 호출과 적합성

**Files:** Modify `packages/orca-client/src/listing.ts`, `src/index.ts`; Test `test/listing.test.ts`(있으면), `conformance/phone.conformance.test.ts`

**Interfaces — Produces:**
- `resizeForClient(conn, handle, clientId, size: {cols, rows} | 'restore'): Promise<{mode: string; cols?: number; rows?: number}>` — `terminal.resizeForClient {terminal, mode: 'mobile-fit'|'restore', cols?, rows?, clientId}`. 응답 모양은 B0 `ResizeShape`를 따르고, 다르면 `UnexpectedOrcaResponse`.
- `sendInput(conn, handle, text, client: {id, type: 'desktop' | 'mobile'})` — 지금의 `clientId` 인자를 client 객체로 바꾼다(호출부 Task 3).
- 구독 프레임 `fit-override-changed {mode, cols, rows}`를 터미널 스트림 sink의 `onFit?(fit)`로 올린다(지금은 모르는 프레임이면 무엇을 하는지 확인하고, 조용히 버리고 있었다면 이 프레임만 명시적으로 처리).

- [ ] **Step 1: 단위 시험** `resize sends mobile-fit with client id`, `restore sends restore mode`, `unexpected resize reply raises with method`.
- [ ] **Step 2: 적합성 시험**(시험 워크트리·터미널만): `phone-fit shrinks then restore returns previous size`(데스크톱 구독의 fit 프레임 또는 응답 cols로 확인), `input is accepted while phone-fit`(폰 client → 거절이면 데스크톱 client로 한 번 더, 둘 중 하나는 받아야 통과, 어느 쪽이 받았는지 출력).
- [ ] **Step 3: 구현 → 통과** — `pnpm --filter @krill/orca-client test`, `KRILL_CONFORMANCE_HOST=<기기> pnpm --filter @krill/orca-client conformance phone` 세 기기.
- [ ] **Step 4: 커밋** — `feat(orca-client): 폰 크기 요청과 클라이언트 종류별 입력`

### Task 3: server — 폰 크기 관리

**Files:** Create `packages/server/src/phone-fit.ts`; Modify `src/ws.ts`, `src/terminal-relay.ts`(필요 시 fit 프레임 전달), `src/index.ts`, `src/store.ts`(설정 키); Test `test/phone-fit.test.ts`, `test/ws.test.ts`

**Interfaces — Produces:**
- `PhoneFit` 클래스: `attach(viewer, hostId, terminalId, size)`(폰 화면 → `mobile-fit`, 이미 폰 크기면 크기만 갱신), `detach(viewer, …)`(마지막 폰 화면이 떠나면 `keepPhoneSize`가 아니면 `restoreMinutes` 뒤 `restore`), `restore(hostId, terminalId)`(즉시), `inputClient(hostId, terminalId): {id, type}`(폰 크기 중이면 `{id: 'krill-phone', type: 'mobile'}`, 아니면 `{id: 'krill-desktop', type: 'desktop'}`), `closeAll()`(서버 종료 때 폰 크기 터미널 모두 복원), 이벤트 `fit(hostId, terminalId, {mode, cols?, rows?, restoreAt?})` → 모든 화면에 `terminal.fit`.
- ws: `terminal.attach`에 `phone`이면 relay attach 뒤 `phoneFit.attach`. 입력은 `phoneFit.inputClient`로 보내고 `input_rejected`면 다른 종류로 한 번 다시 보낸다. `terminal.restore` 처리. 소켓이 닫히면 그 화면의 폰 attach를 모두 detach.
- 설정(`keepPhoneSize` 기본 false, `restoreMinutes` 기본 5)은 store의 settings 표에서 읽는다(Task 4와 같은 표).

- [ ] **Step 1: 시험** `phone attach calls mobile-fit with phone size`, `restores after delay when last phone leaves`(가짜 타이머, 5분), `phone returning cancels restore`, `keep phone size skips restore`, `desktop restore button restores now and broadcasts desktop fit`, `input uses mobile client while phone-fit`, `retries input with the other client type when rejected`, `close restores phone-fit terminals`.
- [ ] **Step 2: 실패 → 구현 → 통과** — `pnpm --filter @krill/server test`.
- [ ] **Step 3: 커밋** — `feat(server): 폰 크기 맞춤·복원과 입력 경로`

### Task 4: server — 외부 접속(기기 등록·외부 포트·Tailscale)

**Files:** Create `packages/server/src/remote.ts`(설정·코드·기기), `src/tailscale.ts`, `src/external.ts`(외부 앱·리스너); Modify `src/store.ts`(표 `devices`, `settings`), `src/http.ts`(로컬 API 추가), `src/ws.ts`(인증 방식 주입), `src/index.ts`; Test `test/remote.test.ts`, `test/external.test.ts`, `test/tailscale.test.ts`

**Interfaces — Produces:**
- 로컬 API(세션 토큰): `GET /api/v1/remote` → `RemoteStatus`, `PATCH /api/v1/remote` `RemoteSettingsPatch`(enabled 바꾸면 외부 리스너·tailscale serve 켜고 끔), `POST /api/v1/remote/code` → `PairCode`(url = `<tailscale https url>/pair?code=…`), `GET /api/v1/devices`, `DELETE /api/v1/devices/:id`(그 기기의 열린 WebSocket도 닫는다).
- 외부 포트(기본 47801, 127.0.0.1): `POST /api/v1/pair` `ClaimRequest` → 쿠키 발급(코드 검증, 일회용), `GET /api/v1/whoami`, 나머지 `/api/*`와 `/api/v1/ws`는 기기 쿠키 필수(세션 토큰 무시), WebSocket Origin은 외부 https 주소만 허용. 웹 파일(`webRoot`)은 인증 없이 준다(로그인 전 `/pair` 화면).
- `Tailscale` 래퍼(실행기 주입): `status(): {ok, dnsName?}`(`tailscale status --json`의 `Self.DNSName`), `serve(port)`(`tailscale serve --bg --https=47843 http://127.0.0.1:<port>`), `unserve()`(`tailscale serve --https=47843 off`). CLI 경로는 `/usr/local/bin/tailscale`, 없으면 `/Applications/Tailscale.app/Contents/MacOS/Tailscale`, 둘 다 없으면 `missing`.
- 시작할 때 settings.enabled면 외부를 다시 연다.

- [ ] **Step 1: 시험** `code is single use`, `code expires after 5 minutes`, `code dies after 5 wrong tries`, `claim sets httpOnly secure cookie and stores only hash`, `external port rejects session token`, `revoked device is rejected`(쿠키 재사용 401, 열린 ws 닫힘), `ws on external port needs device cookie and same origin`, `enable runs tailscale serve on 47843 only`, `disable runs serve off`, `missing tailscale reports missing and keeps local working`.
- [ ] **Step 2: 실패 → 구현 → 통과** — `pnpm --filter @krill/server test`.
- [ ] **Step 3: 커밋** — `feat(server): 외부 접속과 기기 등록`

### Task 5: web — 모바일 레이아웃·폰 등록·데스크톱 설정

**Files:** Create `apps/web/src/mobile/MobileApp.tsx`, `mobile/SpacesScreen.tsx`, `mobile/SessionScreen.tsx`, `mobile/NewTabSheet.tsx`, `mobile/ShortcutKeys.tsx`, `mobile/PairScreen.tsx`, `chrome/RemoteDialog.tsx`; Modify `src/main.tsx`(폭으로 레이아웃 고름, `/pair` 경로), `src/api/client.ts`(외부에서는 쿠키 인증·같은 출처 ws), `src/api/store.ts`(`connectPane`에 `phone` 옵션, `terminal.fit` 상태, remote·devices API), `src/terminal/TerminalPane.tsx`(폰 크기 띠·Restore), `src/agent/*`(모바일 변형: 아바타 없음, 말풍선 r14 82%, 승인 버튼 h44), `src/i18n/en.ts`·`ko.ts`, `package.json`(`qrcode`); Test `test/mobile.test.tsx`, `test/remote-dialog.test.tsx`, `test/store-phone.test.ts`

**Interfaces — Consumes:** Task 1 메시지, Task 4 API.

- 레이아웃: `matchMedia('(max-width: 640px)')`. 외부 기기(`whoami.kind === 'device'`)이고 모바일 레이아웃일 때만 터미널을 `phone: true`로 붙인다.
- 탭 화면(5.0.1): 제목 `Spaces`, 본문은 기기 → 저장소 카드(5.6) → 워크트리 행 아래 터미널·에이전트 세션 행. 위쪽에 도움 필요·진행 중 에이전트 묶음. 하단 탭 `Teams`·`Tickets`(다음 묶음, 누르면 안내)·`Spaces`(활성). 설정 버튼 → 언어·폰 크기 유지 설정만.
- 세션 화면(5.0.2): 머리 2줄(뒤로·제목·부제 `기기 / 워크트리`·⋮), 탭 줄(열린 탭, 상태 점), `+` → 새 탭 시트(5.8: Terminal, Start agent, Attach). 터미널 본문 위에 `Phone size · restores N min after you leave`(muted), 아래 단축키 줄(`esc ctrl alt tab ↑ ↓ ⏎`, ctrl은 다음 글자 한 번 Ctrl로). 에이전트 본문은 5.3 수치.
- 폰 등록 화면 `/pair?code=`: 코드(채워짐)·이 기기 이름 입력 → `POST /api/v1/pair` → 앱으로. 쿠키 없이 외부에서 열면 이 화면으로 보낸다.
- 데스크톱 설정(헤더 ⚙) → `RemoteDialog`: 외부 접속 켜기/끄기, Tailscale 상태·주소, `Add phone`(QR + 코드 + 남은 시간), 등록 기기 목록·해제, 폰 크기 유지/복원 분. 나머지 설정 항목은 "다음 묶음".
- 데스크톱 터미널: `terminal.fit` mode `phone`이면 칸 위 띠 `Phone size 40×20` + `Restore` 버튼.

- [ ] **Step 1: 시험** store: `phone pane attaches with phone flag and phone size`, `fit message updates pane fit state`, `narrow desktop window uses mobile layout without phone fit`. 화면: `spaces screen lists worktrees with sessions`, `session screen tab strip switches tabs`, `shortcut keys send escape and ctrl sequences`, `pair screen claims code and enters app`, `remote dialog shows qr and revokes device`, `desktop pane shows restore when phone-fit`.
- [ ] **Step 2: 실패 → 구현 → 통과** — `pnpm --filter @krill/web test`, `pnpm check`.
- [ ] **Step 3: 커밋** — `feat(web): 모바일 화면, 폰 등록, 외부 접속 설정`

### Task 6: 실사용 점검·e2e·결과 문서

**Files:** Create `apps/web/e2e/mobile.spec.ts`, `docs/analysis/13-b1c-mobile-remote.md`; Modify `apps/web/e2e/real-server.ts`(외부 포트·가짜 tailscale), `docs/analysis/README.md`, `README.md`(폰 연결 방법)

- e2e(390×844, 실제 서버 외부 포트 + 기기 orca 시험 워크트리, tailscale은 가짜 실행기): `phone pairs with code`, `phone opens scratch terminal at phone size`(`stty size`가 폰 크기), `leaving restores after delay`(시험용 restoreMinutes 짧게: 서버 설정 `restoreSeconds` 시험 옵션), `desktop restore button restores`, `phone agent tab answers`(KRILL_E2E_AGENT=1일 때).
- 시안 비교(390×844): 하단 탭 y 762–828, 세션 머리·단축키 줄 높이, 말풍선 r14.
- 실제 폰 확인: iOS 시뮬레이터 Safari로 맥북 Tailscale 주소를 열어 등록·터미널·에이전트를 확인한다(사용자 기기 대신, 메모리 규칙). 실 Tailscale serve는 이때만 켜고 끝나면 끈다.
- `pnpm --filter @krill/desktop dist` 뒤 /Applications 재설치(실행 중이면 확인).
- 결과 문서: 기기별 폰 크기 적합성(입력이 어느 client로 받혔는지), e2e, 시안 비교, 남은 위험, 내린 판단.

- [ ] **Step 1** e2e 세 기기(파일서버는 터미널만), 시뮬레이터 확인.
- [ ] **Step 2** 결과 문서·README.
- [ ] **Step 3: 커밋** — `test(web): 모바일·외부 접속 e2e`, `docs(b1c): 모바일·외부 접속 실사용 점검 결과`
