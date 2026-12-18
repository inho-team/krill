# B0 orca 연결 검증 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Node 스크립트로 맥북·맥미니의 켜 둔 orca 앱에 붙어 터미널 구독·입력·크기 변경·폰 뷰어·native chat 메시지 1개를 실제로 확인하고, 설계 5.1·5.3·6.4절의 추정을 확정한다.

**Architecture:** 버리는 시험이다. `spikes/b0-orca/`에 TypeScript 탐침(probe)을 두고, orca 클라이언트 코드는 복사하지 않고 고정 커밋 클론(`docs/references/orca/src`)을 직접 import해 esbuild로 묶는다. 탐침마다 vitest 시험 파일 하나이고, 실제 orca에 붙어 단언(assert)으로 통과·실패를 가른다. 결과는 `docs/analysis/10-b0-orca-connection.md`에 쓰고 설계 문서를 고친다.

**Tech Stack:** Node 26, TypeScript, pnpm 10, vitest, esbuild, `@xterm/headless`(스냅샷 재생 확인), orca 클론의 `zod`·`ws` 등 의존성(Task 1에서 확정).

**Spec:** `docs/superpowers/specs/2026-12-18-krill-design.md` (7절 B0, 5.1·5.3·6.4·6.3절)

## Global Constraints

- 실사용 세션을 건드리지 않는다. 시험용 저장소·워크트리·터미널·에이전트 세션만 만들고 마지막에 지운다.
- krill 전용 `orca serve`를 띄우지 않는다. 켜 둔 orca 앱에 붙는다(설계 4.3).
- orca 코드는 MIT, 고정 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`(`docs/references/orca`)에서 쓴다. 출처·라이선스 고지를 `spikes/b0-orca/NOTICE.md`에 남긴다.
- 페어링 토큰·기기 토큰·`orca-runtime.json`의 `authToken`은 저장소에 넣지 않는다. 자격 정보는 `~/.krill-b0/hosts.json`(권한 0600)에만 둔다. 기록하는 응답 표본(fixture)에서는 토큰·호스트 키·절대 경로를 가린다.
- 문서·커밋 메시지는 한국어, 커밋 형식은 `영역(범위): 한국어 요약`, 문서에 `/Users/` 절대 경로를 쓰지 않는다.
- 커밋 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 로컬 프로세스를 끌 때는 정확한 PID에 SIGTERM만 쓴다(`pkill -f`, `killall` 금지).
- 맥북 orca 앱 1.4.310(설치본)과 클론 커밋이 다르다. 결과 문서에 둘 다 적는다.

## 코드에서 이미 확인한 사실(계획의 전제)

- unix 소켓 전송은 스트리밍 메서드를 받지 않는다(`src/main/runtime/rpc/server/runtime-rpc-lifecycle.ts`의 `allowStreaming: isBrowserEngineSidecarLaunch()`). 그래서 맥북도 스트림은 WebSocket(`ws://0.0.0.0:6768`) + 페어링으로 붙는다고 보고 계획한다. Task 2가 이 전제를 실측으로 확정한다.
- WebSocket은 기기별 토큰 + E2EE로 인증한다(`runtime-rpc-websocket-dispatch.ts`). 페어링은 `orca pair --address <주소> --json`(다른 Orca용 접속 링크)과 `--mobile`(폰, 허용 목록 적용) 두 종류다. krill은 접속 링크로 시작하고, 폰 뷰어가 거절되면 `--mobile`로 한 번 더 시도한다.
- 일반 요청: `sendRemoteRuntimeRequestOnSocket(connection, method, params, timeoutMs, ...)` (`src/shared/remote-runtime/requests/remote-runtime-request-socket.ts`).
- 스트림: `subscribeRemoteRuntimeTransport(connection, method, params, timeoutMs, callbacks, options)` (`.../requests/remote-runtime-subscription-transport.ts`). 콜백은 `onResponse`, `onBinary`, `onError`, `onClose`.
- 페어링: `parsePairingCode` (`.../pairing/pairing.ts`), `exchangeRemotePairingTicket` (`.../pairing/remote-pairing-ticket-exchange.ts`), `pairedRuntimeConnectionFromOffer` (`.../pairing/paired-runtime-connection.ts`). CLI의 사용 예는 `src/cli/runtime/pairing/runtime-remote-pairing.ts`.
- 파라미터 스키마: `src/shared/rpc-contract/terminal/terminal-stream-params.ts`(`TerminalSubscribe`, `TerminalResizeForClient`), `.../terminal-handle-params.ts`(`TerminalSend`). 나머지(`terminal.create`, `agentSession.*`)는 `src/shared/rpc-contract/` 아래에서 찾아 쓴다.
- 폰 뷰어 구독(`client.type: 'mobile'`)은 `capabilities.terminalBinaryStream: 1`이 없으면 `binary_terminal_stream_required`로 거절된다.

## Review Focus

- **orca 앱 재시작·업데이트 중 연결 끊김:** 탐침이 멈추지 않고 `onClose`/`onError`의 원인을 담아 실패해야 한다 → Task 3의 `terminal stream reports close reason` 시험.
- **모르는 응답 형식:** orca가 바뀐 응답을 보내면 조용히 넘기지 말고 메서드 이름과 받은 값을 담아 실패해야 한다(설계 6.3) → Task 1의 `expectShape` 시험.
- **자격 정보 노출:** `hosts.json`이 0600이 아니거나 fixture에 토큰이 남으면 실패 → Task 2의 저장소 시험, Task 6의 fixture 검사.
- **시험 뒤 찌꺼기:** 실패해도 시험 터미널·에이전트 세션·워크트리가 남지 않아야 한다 → Task 3·4·5의 `afterAll` 정리와 Task 6의 잔존 확인.
- **폰 크기 복원 누락:** 폰 뷰어가 떠난 뒤 원래 크기로 돌아오지 않으면 데스크톱 사용자가 작은 터미널에 갇힌다 → Task 4의 `restore returns original size` 시험.

---

### Task 1: 탐침 뼈대와 orca 코드 묶기

**Files:**
- Create: `spikes/b0-orca/package.json`, `spikes/b0-orca/tsconfig.json`, `spikes/b0-orca/vitest.config.ts`, `spikes/b0-orca/NOTICE.md`
- Create: `spikes/b0-orca/src/orca.ts` (클론 import를 한곳에서 다시 내보냄)
- Create: `spikes/b0-orca/src/expect-shape.ts`
- Create: `spikes/b0-orca/scripts/bundle-report.mjs`
- Test: `spikes/b0-orca/test/bundle.test.ts`, `spikes/b0-orca/test/expect-shape.test.ts`

**Interfaces:**
- Produces:
  - `src/orca.ts`가 다시 내보내는 것: `sendRemoteRuntimeRequestOnSocket`, `subscribeRemoteRuntimeTransport`, `parsePairingCode`, `exchangeRemotePairingTicket`, `pairedRuntimeConnectionFromOffer`, 타입 `PairedRuntimeConnection`, `RuntimeRpcResponse`, `RemoteRuntimeTransportSubscription`.
  - `expectShape<T>(method: string, value: unknown, schema: z.ZodType<T>): T` — 맞지 않으면 `UnexpectedOrcaResponse`(필드 `method`, `received`, `issues`)를 던진다.
  - `scripts/bundle-report.mjs` → `spikes/b0-orca/out/bundle-report.json`: `{ inputsFromClone: number, externalPackages: string[], unresolved: string[] }`.

- [ ] **Step 1: 시험 작성**

```ts
// test/bundle.test.ts
test('orca client entry bundles with no unresolved imports', async () => {
  const report = await runBundleReport()          // scripts/bundle-report.mjs 실행 후 JSON 읽기
  expect(report.unresolved).toEqual([])
  expect(report.inputsFromClone).toBeGreaterThan(0)
  expect(report.externalPackages).toContain('zod')
})
// test/expect-shape.test.ts
test('expectShape throws with method and received value on mismatch', () => {
  expect(() => expectShape('terminal.create', { nope: 1 }, z.object({ handle: z.string() })))
    .toThrow(UnexpectedOrcaResponse)
  try { expectShape('terminal.create', { nope: 1 }, z.object({ handle: z.string() })) }
  catch (e) { expect(e.method).toBe('terminal.create'); expect(e.received).toEqual({ nope: 1 }) }
})
```

- [ ] **Step 2: 실패 확인**

Run: `cd spikes/b0-orca && pnpm install && pnpm vitest run test/bundle.test.ts test/expect-shape.test.ts`
Expected: FAIL (모듈 없음)

- [ ] **Step 3: 구현**

`src/orca.ts`는 `../../../docs/references/orca/src/shared/...` 상대 경로로 import한다. `bundle-report.mjs`는 esbuild `bundle: true, platform: 'node', metafile: true, packages: 'external'`로 `src/orca.ts`를 묶고, metafile에서 클론 입력 파일 수와 외부 패키지 이름을 뽑는다. 클론 쪽 tsconfig 경로 별칭이 있으면 esbuild `alias`로 맞춘다. 외부 패키지는 `package.json` 의존성에 넣는다(버전은 클론의 `package.json`·lockfile과 같게). `NOTICE.md`에 orca 저장소 주소, 고정 커밋, MIT 전문을 적는다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm vitest run test/bundle.test.ts test/expect-shape.test.ts`
Expected: PASS. `out/bundle-report.json`의 `inputsFromClone`과 `externalPackages`를 결과 문서용으로 메모한다.

- [ ] **Step 5: 커밋**

```bash
git add spikes/b0-orca .gitignore
git commit -m "chore(b0): orca 연결 탐침 뼈대와 클라이언트 묶기"
```
(`.gitignore`에 `spikes/b0-orca/node_modules/`, `spikes/b0-orca/out/` 추가)

---

### Task 2: 페어링과 연결 확인(맥북 로컬)

**Files:**
- Create: `spikes/b0-orca/src/hosts.ts`, `spikes/b0-orca/src/connect.ts`, `spikes/b0-orca/src/local-socket.ts`
- Create: `spikes/b0-orca/scripts/pair.mjs` (CLI: `node scripts/pair.mjs <hostName> '<orca://pair?...>'`)
- Test: `spikes/b0-orca/test/hosts.test.ts`, `spikes/b0-orca/probes/connect.probe.test.ts`

**Interfaces:**
- Consumes: Task 1의 `src/orca.ts`, `expectShape`
- Produces:
  - `type B0Host = { name: string; connection: PairedRuntimeConnection; pairedAt: string; pairingKind: 'access-link' | 'mobile' }`
  - `loadHost(name: string, home = defaultB0Home()): B0Host` / `saveHost(host: B0Host, home = defaultB0Home()): void` — `~/.krill-b0/hosts.json`, 파일 0600·폴더 0700. `KRILL_B0_HOME` 환경 변수로 바꿀 수 있다.
  - `pairFromCode(name: string, code: string, kind: B0Host['pairingKind']): Promise<B0Host>` — `parsePairingCode` → `status.get`으로 호스트 capability 확인 → `exchangeRemotePairingTicket` → `saveHost`.
  - `call<T>(host: B0Host, method: string, params: unknown, schema: z.ZodType<T>, timeoutMs = 15_000): Promise<T>` — 실패 응답이면 `OrcaRpcError(method, code, message)`.
  - `callLocalSocket(method: string, params: unknown): Promise<RuntimeRpcResponse<unknown>>` — `orca-runtime.json`의 unix 전송과 `authToken`으로 한 번 요청(형식은 `src/cli/runtime/connection/transport.ts`를 따른다).

- [ ] **Step 1: 시험 작성**

```ts
// test/hosts.test.ts (임시 폴더를 KRILL_B0_HOME으로)
test('saveHost writes hosts.json with mode 0600 and loadHost round-trips', ...)
  // expect((statSync(file).mode & 0o777)).toBe(0o600); expect(loadHost('mac')).toEqual(host)
test('loadHost throws naming the host when missing', ...)
  // toThrow(/mac-mini/)
// probes/connect.probe.test.ts (B0_HOST 환경 변수로 대상 선택)
test('status.get over paired websocket returns runtimeId and app version', ...)
  // result.runtimeId 문자열, 앱 버전 문자열 → out/observed/<host>-status.json 저장
test('local unix socket answers status.get but refuses terminal.subscribe', ...)  // 맥북에서만
  // status.get ok === true; terminal.subscribe는 ok === false 또는 연결 종료. 받은 그대로 기록
```

- [ ] **Step 2: 실패 확인**

Run: `pnpm vitest run test/hosts.test.ts`
Expected: FAIL (모듈 없음)

- [ ] **Step 3: `hosts.ts`, `connect.ts`, `local-socket.ts`, `scripts/pair.mjs` 구현**

`status.get` 응답 스키마는 `src/shared/remote-runtime/session-graph/runtime-session-contracts.ts`의 `RuntimeStatus`에서 탐침이 쓰는 필드만 골라 zod로 적는다(그 밖의 필드는 `.passthrough()`).

- [ ] **Step 4: 단위 시험 통과 확인**

Run: `pnpm vitest run test/hosts.test.ts`
Expected: PASS

- [ ] **Step 5: 맥북 페어링**

Run: `orca pair --address 127.0.0.1 --json` → 나온 코드로 `node scripts/pair.mjs macbook '<code>'`
Expected: `~/.krill-b0/hosts.json`에 `macbook` 저장. orca 앱 설정의 페어링 기기 목록에 새 기기가 하나 보인다(`orca pair devices --json`로 확인하고 기기 ID를 메모 — Task 6에서 해제).

- [ ] **Step 6: 탐침 실행**

Run: `B0_HOST=macbook pnpm vitest run probes/connect.probe.test.ts`
Expected: 둘 다 PASS. 두 번째 시험이 "unix 소켓으로도 구독된다"로 나오면 실패로 두지 말고 관찰값을 그대로 기록하고 결과 문서에서 5.1절 결론을 바꾼다(시험 단언을 관찰 기록형으로 바꾸는 것은 허용).

- [ ] **Step 7: 커밋**

```bash
git add spikes/b0-orca
git commit -m "feat(b0): orca 페어링·연결 확인 탐침"
```

---

### Task 3: 시험 작업 공간과 터미널 탐침

**Files:**
- Create: `spikes/b0-orca/scripts/scratch-setup.sh` (`scratch-setup.sh create|destroy`)
- Create: `spikes/b0-orca/src/terminal.ts`
- Test: `spikes/b0-orca/probes/terminal.probe.test.ts`

**Interfaces:**
- Consumes: `call`, `loadHost`, `expectShape`, `subscribeRemoteRuntimeTransport`
- Produces:
  - 시험 작업 공간 규칙: 대상 기기의 `~/krill-b0-scratch`(빈 git 저장소, 커밋 1개)를 `orca repo add`로 등록하고 `orca worktree create --repo path:<그 경로> --name krill-b0 --setup skip --json`으로 워크트리를 만든다. 워크트리 ID를 `B0_WORKTREE` 환경 변수로 탐침에 넘긴다. `destroy`는 `orca worktree rm`, `orca repo hide`, 폴더 삭제 순서(저장소 등록을 지우는 CLI가 없어서 숨김까지만 한다).
  - `createScratchTerminal(host, worktree): Promise<string>` → 터미널 handle
  - `openTerminalStream(host, handle, opts: { clientId: string; type: 'desktop' | 'mobile'; cols?: number; rows?: number }): Promise<TerminalStream>`
  - `type TerminalStream = { firstFrame: Promise<unknown>; output(): string; waitFor(text: string, ms: number): Promise<void>; closed: Promise<{ code?: number; reason?: string }>; close(): void }`
  - `sendLine(host, handle, text: string): Promise<void>` (`terminal.send`의 `text` + `enter: true`)
  - `closeTerminal(host, handle): Promise<void>`

- [ ] **Step 1: 시험 작성**

```ts
// probes/terminal.probe.test.ts — beforeAll: createScratchTerminal, afterAll: closeTerminal(실패해도)
test('subscribe delivers an initial frame', ...)
  // firstFrame을 out/observed/<host>-terminal-first-frame.json에 저장(토큰·경로 가림)
test('send echoes a unique marker back on the stream', ...)
  // marker = `krill-b0-${randomUUID().slice(0,8)}`; sendLine(`echo ${marker}`); waitFor(marker, 5000)
test('initial snapshot replays into @xterm/headless', ...)
  // 마커 출력 뒤 새 구독을 열어 첫 프레임의 스냅샷을 headless Terminal에 write → 버퍼 텍스트에 marker 포함
test('desktop viewport change resizes the pty', ...)
  // 데스크톱 구독의 viewport(또는 terminal.updateViewport)로 cols 100 rows 30 → sendLine('stty size') → '30 100'
test('terminal stream reports close reason', ...)
  // 구독 중 closeTerminal → closed가 10초 안에 풀리고 code 또는 reason이 있다
```

- [ ] **Step 2: 실패 확인**

Run: `B0_HOST=macbook B0_WORKTREE=<id> pnpm vitest run probes/terminal.probe.test.ts`
Expected: FAIL (모듈 없음)

- [ ] **Step 3: `scratch-setup.sh`와 `terminal.ts` 구현**

스트림 첫 프레임이 JSON 응답(`onResponse`)으로 오는지 바이너리(`onBinary`)로 오는지는 관찰해 기록한다. 바이너리 프레임 해석은 `src/main/runtime/rpc/methods/terminal/terminal-subscribe-binary-live.ts`와 `src/shared/remote-runtime/protocol/runtime-binary-channel.ts`를 따른다. 데스크톱 구독은 `capabilities.outputAck`를 켜지 않는다(B0 범위 밖, 결과 문서에 "흐름 제어 미검증"으로 적는다).

- [ ] **Step 4: 맥북에서 통과 확인**

Run: `scripts/scratch-setup.sh create` → `B0_HOST=macbook B0_WORKTREE=<id> pnpm vitest run probes/terminal.probe.test.ts`
Expected: 5개 PASS. 스냅샷 시험이 실패하면 받은 형식을 기록하고 결과 문서에 "xterm 직렬화 아님, B1에서 변환 필요"로 적는다(5.3절 추정 반증도 결과다).

- [ ] **Step 5: 커밋**

```bash
git add spikes/b0-orca
git commit -m "feat(b0): 터미널 구독·입력·크기 탐침"
```

---

### Task 4: 폰 뷰어 탐침

**Files:**
- Modify: `spikes/b0-orca/src/terminal.ts` (모바일 구독 옵션, `resizeForClient`)
- Test: `spikes/b0-orca/probes/phone-viewer.probe.test.ts`

**Interfaces:**
- Consumes: Task 3의 `openTerminalStream(..., { type: 'mobile' })`, `createScratchTerminal`, `sendLine`
- Produces: `resizeForClient(host, handle, clientId: string, size: { cols: number; rows: number } | 'restore'): Promise<unknown>` (`terminal.resizeForClient`, `mode: 'mobile-fit' | 'restore'`)

- [ ] **Step 1: 시험 작성**

```ts
test('mobile subscribe without binary capability is refused', ...)
  // capabilities 없이 type 'mobile' → 오류 메시지에 'binary_terminal_stream_required'
test('mobile subscribe with terminalBinaryStream receives output', ...)
  // capabilities.terminalBinaryStream = 1, 마커 echo가 스트림에 보인다
test('mobile-fit shrinks the pty to phone size', ...)
  // resizeForClient(clientId, { cols: 40, rows: 20 }) → stty size → '20 40'
test('restore returns original size', ...)
  // 시작 전 stty size 기록 → resizeForClient(clientId, 'restore') → 같은 값
test('leaving without restore: observe auto-restore timing', ...)
  // mobile-fit 뒤 구독만 닫고 70초 동안 10초마다 stty size 기록 → out/observed/<host>-auto-restore.json (단언 없음, 관찰)
```

- [ ] **Step 2: 실패 확인**

Run: `B0_HOST=macbook B0_WORKTREE=<id> pnpm vitest run probes/phone-viewer.probe.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현**

접속 링크 페어링에서 모바일 구독이 권한 오류로 거절되면, `orca pair --mobile --address 127.0.0.1 --json`으로 `macbook-mobile` 호스트를 따로 페어링하고(`pairingKind: 'mobile'`) 이 파일의 시험만 그 호스트로 돌린다. 어느 쪽에서 됐는지 기록한다.

- [ ] **Step 4: 통과 확인**

Run: 위와 같음
Expected: 앞의 4개 PASS, 다섯째는 관찰 파일 생성. mobile-fit 중에 맥북 orca 앱 창을 `orca computer` 스크린샷으로 찍어 Take back/Restore 배너가 떴는지 기록한다(스크린샷은 커밋하지 않고 결과 문서에 글로만 적는다).

- [ ] **Step 5: 커밋**

```bash
git add spikes/b0-orca
git commit -m "feat(b0): 폰 뷰어 구독·폰 크기 탐침"
```

---

### Task 5: native chat 탐침

**Files:**
- Create: `spikes/b0-orca/src/agent-session.ts`
- Test: `spikes/b0-orca/probes/agent-session.probe.test.ts`

**Interfaces:**
- Consumes: `call`, `subscribeRemoteRuntimeTransport`, `B0_WORKTREE`
- Produces:
  - `createChat(host, worktree, agent: 'claude' | 'codex'): Promise<string>` (`agentSession.create`) → 세션 ID
  - `openChatStream(host, sessionId): Promise<{ events: unknown[]; waitForText(text: string, ms: number): Promise<void>; close(): void }>` (`agentSession.subscribe`)
  - `sendChat(host, sessionId, text: string): Promise<void>` (`agentSession.send`)
  - `closeChat(host, sessionId): Promise<void>` (`agentSession.close`)

- [ ] **Step 1: 시험 작성**

```ts
// beforeAll: createChat(..., 'claude'), afterAll: closeChat (실패해도)
test('agentSession.subscribe delivers events for the new session', ...)
  // 첫 이벤트를 out/observed/<host>-chat-first-event.json에 저장
test('sent message gets an assistant reply containing the marker', ...)
  // sendChat('Reply with exactly: krill-b0-ok'); waitForText('krill-b0-ok', 120_000)
  // 받은 이벤트 전체를 out/observed/<host>-chat-events.json에 저장(메시지·도구 호출·승인 이벤트 종류 목록 포함)
```

- [ ] **Step 2: 실패 확인**

Run: `B0_HOST=macbook B0_WORKTREE=<id> pnpm vitest run probes/agent-session.probe.test.ts`
Expected: FAIL

- [ ] **Step 3: 구현**

파라미터·응답 스키마는 `src/shared/rpc-contract/` 아래 agentSession 계약과 `src/main/runtime/rpc/methods/agent-conversations/`를 읽어 정한다. 클라이언트 capability는 `src/cli/runtime/connection/websocket-transport.ts`의 `AGENT_READ_CLIENT_CAPABILITIES`와 같은 묶음을 넘긴다. 모델은 지정하지 않는다(호스트 기본값).

- [ ] **Step 4: 통과 확인**

Run: 위와 같음
Expected: 2개 PASS

- [ ] **Step 5: 커밋**

```bash
git add spikes/b0-orca
git commit -m "feat(b0): native chat 메시지 탐침"
```

---

### Task 6: 맥미니에서 같은 탐침, 정리, 결과 기록

**Files:**
- Create: `spikes/b0-orca/scripts/check-fixtures.mjs`
- Create: `docs/analysis/10-b0-orca-connection.md`
- Modify: `docs/analysis/README.md` (문서 목록에 10 추가)
- Modify: `docs/superpowers/specs/2026-12-18-krill-design.md` (5.1·5.3·6.4절 확정, 6.3절의 검증 버전 기록)
- Create: `spikes/b0-orca/test/fixtures-clean.test.ts`

**Interfaces:**
- Consumes: Task 2–5의 탐침 전부

- [ ] **Step 1: fixture 검사 시험 작성**

```ts
test('observed fixtures contain no tokens, host keys or absolute home paths', ...)
  // out/observed/*.json 전체에서 /Users\//, /deviceToken|authToken|publicKeyB64/ 값이 '<redacted>' 외에는 없다
```

- [ ] **Step 2: 맥미니 준비와 페어링**

맥미니에서 `orca terminal create --environment 'Mac Mini1'`로 터미널을 하나 열고, 거기서 `scripts/scratch-setup.sh create`와 같은 명령, 그리고 `orca pair --address <맥미니 테일넷 주소> --json`을 실행한다(페어링 코드는 터미널 출력에서 읽고 저장소·로그에 남기지 않는다). 맥북에서 `node scripts/pair.mjs mac-mini '<code>'`.
Expected: `hosts.json`에 `mac-mini` 저장.

- [ ] **Step 3: 맥미니 탐침 실행**

Run: `B0_HOST=mac-mini B0_WORKTREE=<id> pnpm vitest run probes/` (unix 소켓 시험은 맥북 전용이라 건너뛴다)
Expected: Task 2–5와 같은 결과. 다르면 차이를 기록한다.

- [ ] **Step 4: 정리**

양쪽에서 `scratch-setup.sh destroy`, `orca pair devices --json`으로 krill-b0 기기를 찾아 `orca pair revoke <id>`, `rm -rf ~/.krill-b0`.
Expected: `orca terminal list --json`·`orca worktree list --json`에 krill-b0 항목이 없다. 페어링 기기 목록에 krill-b0이 없다.

- [ ] **Step 5: fixture 검사 통과 확인**

Run: `pnpm vitest run test/fixtures-clean.test.ts`
Expected: PASS. 결과 문서에 넣을 표본은 `out/`에서 가린 것만 `spikes/b0-orca/observed/`로 옮겨 커밋한다.

- [ ] **Step 6: 결과 문서 작성**

`docs/analysis/10-b0-orca-connection.md`에 다음을 쓴다: 대상(기기, orca 앱 버전, 클론 커밋), 탐침별 결과표(통과/실패/관찰), 확정 사항 3개(5.1 로컬 연결 경로, 5.3 스냅샷 형식, 6.4 폰 뷰어 경로와 필요한 페어링 종류), 묶은 클론 파일 수와 외부 패키지(Task 1), B1이 넘겨받을 위험(흐름 제어 미검증, 바이너리 프레임 형식, 버전 차이 등).

- [ ] **Step 7: 설계 문서 갱신**

5.1·5.3·6.4절의 "(추정, B0에서 확인)" 문구를 결과로 바꾸고, 6.3절에 "검증한 orca 버전: <버전>, 클론 커밋: <커밋>"을 넣는다. 결과가 설계를 바꿔야 하는 수준이면(예: 맥북도 페어링 필수) 바뀐 문장을 사용자에게 먼저 보여 승인받는다.

- [ ] **Step 8: 커밋과 푸시**

```bash
git add spikes/b0-orca docs/analysis docs/superpowers/specs/2026-12-18-krill-design.md
git commit -m "docs(b0): orca 연결 검증 결과와 설계 확정"
git push origin main
gh run list --limit 3
```
