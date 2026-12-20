# 컴퓨터 제어(`krill computer`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** krill 채팅의 에이전트가 사용자가 허용한 앱 창만 `krill computer`로 읽고 조작한다.

**Architecture:** 기기마다 조작 전용 orca 연결을 하나 더 저장한다. 서버의 `ComputerControl`이 채팅·기기·앱 단위 허용을 메모리에 들고, 허용을 확인한 뒤에만 `orcaComputer`를 부른다. 허용 카드와 멈춤은 화면 API로만 답하고 상태는 `computer.changed`로 보낸다.

**Tech Stack:** TypeScript, zod 4, Hono, React 19, vitest, orca RPC `computer.*`

**Spec:** `docs/superpowers/specs/2026-12-20-krill-cli-computer-design.md`

## Global Constraints

- 허용은 채팅+기기+앱 단위이고 메모리에만 둔다. 30분 동안 쓰지 않으면 끝난다. 답 없는 카드도 30분 뒤 사라진다.
- `--front` 허용은 동작 한 번, 답한 뒤 5분. 답을 들은 명령이 5초 안에 없으면 채팅에 알린다.
- `use`와 `--front`는 100초까지 기다리고 종료 코드 3. 한 번의 요청은 `CLI_WAIT_SLICE_MS`(50초) 이하.
- 로그와 오류의 `received`에 화면 내용, 창 제목, 입력한 글, 캡처를 넣지 않는다.
- 입력할 글은 표준 입력으로만 받는다. 캡처는 JPEG, 0600, 한 시간 뒤 삭제.
- 설정 변경은 맥북 창에서만, 답은 화면(맥북 창과 등록한 폰)에서만.
- 주석·문서·명령 출력은 한국어, 스킬 본문과 description은 영어.

## Review Focus

- 카드를 기다리는 명령을 Ctrl-C로 끊은 뒤 사용자가 허용하면 → 동작이 나가지 않는다.
- 요소 번호가 다른 창의 것이면 → 카드에 적힌 요소와 실제로 누르는 요소가 다르지 않다.
- 멈춤이 읽기 도중에 오면 → 읽은 내용이 에이전트에게 가지 않는다.
- 같은 ID의 프로세스가 여럿이거나 허용한 뒤 pid가 다른 앱이 되면 → 다른 앱의 내용이 가지 않는다.
- `echo 글 | krill computer type`의 끝 줄바꿈이 → Enter로 입력되지 않는다.

---

### Task 1: 프로토콜과 orca 호출

**Files:** Create `packages/protocol/src/computer.ts`, `packages/orca-client/src/computer.ts`, 시험 `packages/protocol/test/computer.test.ts`, `packages/orca-client/test/computer.test.ts`, `packages/orca-client/conformance/computer.conformance.test.ts`; Modify 두 `index.ts`, `messages.ts`

**Interfaces — Produces:**
- `ComputerAction`(kind: `click|action|set|type|paste|key|scroll|drag`), `CliComputerUse/Open/Look/Act/Wait` 요청, `CliComputerView`(tree, window, shot?), `CliComputerActed`, `ComputerAsk`, `ComputerUse`, `ComputerServerMessage`(`computer.changed`), `HostComputer`
- `orcaComputer: { info, apps, windows, read, act, launch }`, `notSent(e): boolean`(아무것도 보내지 않았다고 확실한 오류), `treeLines(text)`, `showTree(text, {find,max})`, `treeMatches(...)`

- [ ] 실패하는 시험: 동작마다 부르는 메서드와 파라미터(`key: 'Return'`→`pressKey`, `CmdOrCtrl+A`→`hotkey`, front→`restoreWindow`), 모르는 응답 오류에 화면 글이 없음, 조상과 함께 찾기, 자르기, `notSent`
- [ ] 구현하고 통과 확인, 커밋

### Task 2: 조작 전용 연결

**Files:** Create `packages/server/src/computer-links.ts`, `computer-apps.ts`(막는 앱), 시험 둘; Modify `local-pairing.ts`, `orca-deps.ts`

**Interfaces — Produces:** `ComputerLinks`(`enable(hostId, code?)`, `disable(hostId): {revoke?}`, `status(hostId): HostComputer`, `get(hostId): {conn, platform}`, 이벤트 `off`), `blockedApp(app, platform): string | undefined`, `isBrowser(id)`

- [ ] 실패하는 시험: 다른 기기의 코드 거절, 권한 없는 코드 거절, 저장 실패 때 이 컴퓨터의 새 페어링 해제, 끄면 `off`와 해제, 기기 삭제 때 정리, 코드가 오류와 로그에 없음, 막는 앱 표
- [ ] 구현, 통과, 커밋

### Task 3: 허용과 조작

**Files:** Create `packages/server/src/computer-control.ts`, `packages/server/test/computer-control.test.ts`

**Interfaces — Produces:** `ComputerControl`(`apps, use, open, windows, read, wait, act, snapshot, answer, stop, permit, close`; 이벤트 `computer`)

- [ ] 실패하는 시험: 설계 "자동 시험"의 항목 전부와 Review Focus 앞 네 줄
- [ ] 구현, 통과, 커밋

### Task 4: 경로·알림·조립

**Files:** Create `packages/server/src/computer-routes.ts`; Modify `cli-access.ts`, `cli-caller.ts`, `external.ts`, `ws.ts`, `index.ts`, `alerts.ts`, `push.ts`, `protocol/src/push.ts`, 시험 `computer-routes.test.ts`, `alerts.test.ts`, `cli-permissions.test.ts`

- [ ] 실패하는 시험: 명령 토큰으로 답하기 401, 폰에서 답하기·멈춤 됨, 폰에서 설정 404, 막힌 기기의 다른 기기 조작 403, 카드마다 알림 한 번
- [ ] 구현, 통과, 커밋

### Task 5: 명령과 스킬

**Files:** Create `packages/cli/src/computer.ts`, `packages/cli/src/skills/krill-computer.md`, `packages/cli/stubs/krill-computer/SKILL.md`, 시험 `computer.test.ts`; Modify `run.ts`, `skills.test.ts`, `krill-browser`·`krill-terminals` 본문의 안내

- [ ] 실패하는 시험: 명령마다 보내는 값, 종료 코드 0/1/2/3, 100초 이어 기다리기, 캡처 권한과 청소, 결과 세 가지 문구, 끝 줄바꿈 하나 제거, 스킬 예시가 모두 실행됨
- [ ] 구현, 통과, 커밋

### Task 6: 화면

**Files:** Create `apps/web/src/computer/ChatComputer.tsx`, `apps/web/src/settings/HostComputer.tsx`, 시험 둘; Modify `store.ts`, `client.ts`, `mock.ts`, `AgentPane.tsx`, `SettingsDialog.tsx`, `open-space.ts`, `sw-source.ts`, `ko.ts`, `en.ts`

기다리는 카드가 있는 채팅은 store에서 상태를 `attention`으로 보이게 한다. Needs you 수, 목록, 폰 화면이 함께 따라온다.

- [ ] 실패하는 시험: 그 채팅에만 카드, 허용·거절·멈춤·거절을 허용으로, 브라우저 경고, 설정 켜기·코드 넣기·끄기·해제 명령, 알림을 누르면 그 채팅
- [ ] 구현, 통과, 커밋

### Task 7: 확인과 마무리

- [ ] `pnpm -r typecheck`, `pnpm exec oxlint`, `pnpm exec prettier --check .`, `pnpm -r test`
- [ ] 새 검토자 한 번, 지적은 실패하는 시험부터 고친다
- [ ] 세 기기 실기: 시험용 TextEdit·메모장 창으로 읽기, 입력, 멈춤, 거절, `--front`, 폰에서 허용
- [ ] 결과 문서 `docs/analysis/40-c10-cli-computer.md`, 시험용 연결 해제
