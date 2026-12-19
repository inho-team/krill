# B0 orca 연결 검증 결과

- 날짜: 2026-12-19
- 계획: [2026-12-18-krill-b0-orca-connection.md](../superpowers/plans/2026-12-18-krill-b0-orca-connection.md)
- 탐침 코드: `spikes/b0-orca/` (버리는 시험, 관찰 표본은 `spikes/b0-orca/observed/`)

## 대상

| 기기 | orca 앱 | 런타임 프로토콜 | 연결 |
| --- | --- | --- | --- |
| 맥북(이 컴퓨터) | 1.4.310 | 3 | `ws://127.0.0.1:6768`, 접속 링크 페어링 |
| 맥미니 | 1.4.295 | 3 | `ws://<테일넷 주소>:6768`, 접속 링크 페어링 |

- orca 클라이언트 코드: 고정 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e` 클론을 직접 import해 esbuild로 묶었다. 끌려온 클론 파일 154개, 외부 패키지 `tweetnacl`, `ws`, `zod` 3개다. orca 소스 일부가 모듈 최상단에서 `__dirname`을 써서, ESM으로 묶을 때 CommonJS 전역 배너가 필요했다(`spikes/b0-orca/scripts/esm-banner.mjs`).
- 두 기기의 앱 버전이 다르고 클론 커밋과도 다르다. 그래도 같은 탐침이 두 기기에서 모두 통과했다(맥북 15개, 맥미니 14개 — unix 소켓 시험은 맥북 전용). 리뷰 뒤 스트림 코드를 고치고 맥북에서 15개를 다시 통과시켰다.

## 탐침 결과

| 탐침 | 맥북 | 맥미니 |
| --- | --- | --- |
| 페어링 후 `status.get` | 통과 | 통과 |
| unix 소켓 `status.get` 응답, `terminal.subscribe` 거절 | 통과 | 해당 없음 |
| 터미널 구독 첫 프레임 | 통과 | 통과 |
| 입력 → 출력에 마커 | 통과 | 통과 |
| 첫 프레임 스냅샷을 `@xterm/headless`에 재생 | 통과 | 통과 |
| 구독 viewport로 PTY 크기 지정(`stty size` = `30 100`) | 통과 | 통과 |
| 터미널 닫힘을 스트림이 알림 | 통과(`type: end`) | 통과 |
| 폰 구독: 바이너리 능력 없으면 거절 | 통과 | 통과 |
| 폰 구독: `subscribed` 응답 | 통과 | 통과 |
| 폰 구독: 바이너리 출력 수신(관찰) | 받음(SnapshotStart·SnapshotChunk·SnapshotEnd·Output) | 받음(SnapshotStart·SnapshotEnd·Output·Metadata) |
| `mobile-fit` 40×20 | 통과 | 통과 |
| `restore`가 이전 크기로 | 통과 | 통과 |
| 폰이 복원 없이 떠난 뒤 자동 복원(관찰, 75초) | 없음 | 없음 |
| 폰 크기 중 입력 허용(관찰) | 실행에 따라 다름(아래) | 폰·client 없음 받음, 데스크톱 거절 |
| native chat 생성 + 첫 메시지 → assistant 답 | 통과(이벤트 14개) | 통과(이벤트 16개) |

## 확정 사항

### 1. 맥북도 페어링으로 붙는다(설계 5.1)

unix 소켓은 `status.get` 같은 단발 요청만 받고 스트리밍 메서드는 `method_not_supported: Method terminal.subscribe requires a streaming transport`로 거절한다. 터미널·에이전트 세션은 모두 스트림이라, 맥북 orca에도 원격과 같은 WebSocket + 페어링(`orca pair --address 127.0.0.1`)으로 붙는다. 설계 5.1절이 대비해 둔 "안 되면 원격과 같은 페어링" 쪽이다. 연결기는 기기 종류와 상관없이 한 가지 길만 가지면 된다.

### 2. 터미널 스냅샷은 xterm 직렬화다(설계 5.3)

데스크톱 구독(`client.type: 'desktop'`)은 JSON 응답 스트림이다.

- 첫 프레임: `{ type: 'scrollback', serialized, lines, truncated, oscLinks, cwd, cols, rows, displayMode: 'auto' }`. 이미 출력이 있는 터미널에서는 `seq`도 왔다. `serialized`를 xterm에 그대로 쓰면 화면이 복원된다(`@xterm/headless`로 확인).
- 이후: `{ type: 'data', chunk }`
- 크기 변경 알림: `{ type: 'fit-override-changed', mode, cols, rows }` (`mobile-fit`, `remote-desktop-fit`)
- 끝: `{ type: 'end' }`
- 구독 때 넘긴 `viewport`가 PTY 크기를 정한다.

### 3. 폰 크기는 orca 기능을 쓸 수 있지만 krill이 "한 기기"로 보인다(설계 6.4)

- `terminal.resizeForClient`의 `mode: 'mobile-fit'`가 PTY를 폰 크기로 줄이고, 응답에 `previousCols/previousRows`를 준다. `mode: 'restore'`는 이전 크기로 되돌리고 `mode: 'desktop-fit'`을 돌려준다. 데스크톱 구독에는 `fit-override-changed`가 온다.
- 폰이 복원 없이 떠나면 75초 동안 폰 크기가 그대로였다. 설계의 "N분 뒤 복원"은 krill 서버가 직접 `restore`를 불러야 할 가능성이 높다(orca의 자동 복원 조건은 찾지 못함).
- orca는 폰 크기 상태와 입력권을 **페어링한 기기 단위**로 다룬다(`resizeForClient`가 `pairedDeviceId ?? clientId`를 키로 씀). krill 서버는 페어링 하나로 데스크톱 화면과 폰 화면을 모두 중계하므로, orca 입장에서는 한 기기가 데스크톱이자 폰이다.
- 폰 크기 동안 `terminal.send` 결과(client 없음 / 데스크톱 client / 폰 client):
  - 마지막 맥북 실행과 맥미니 실행: 받음 / `accepted: false` / 받음. 폰이 입력을 쥐는 orca 규칙과 맞는다.
  - Task 4 중 맥북 실행 2번(하나는 시험 격리 뒤): `mobile_input_floor_unavailable` / 받음 / `mobile_input_floor_unavailable`. 반대 결과다. 원인은 확인하지 못했다(직전 폰 상태가 남은 것으로 추정). 이 실행의 표본은 덮어써져 커밋되지 않았고 기록은 작업 원장에만 있다.
- 폰 구독(`client.type: 'mobile'`, `terminalBinaryStream: 1`)의 바이너리 출력은 시험 실행에서는 두 기기 모두 왔다. 데스크톱 구독 없이 새 터미널에 폰 구독만 연 첫 탐색 실행(맥북)에서는 15초 동안 `subscribed` 말고 아무것도 오지 않았다. 원인은 확인하지 못했다(orca가 폰 첫 화면을 렌더러·headless 상태에서 만드는데, 그 상태가 아직 없었던 것으로 추정).

결론: 폰 바이너리 스트림은 조건에 따라 비어 있을 수 있다. krill은 폰 화면에도 데스크톱 구독(JSON)으로 받은 출력을 중계하고, 폰 크기만 `resizeForClient`로 orca에 요청하는 것이 지금 확인된 가장 안정적인 길이다.

### 4. native chat

- `agentSession.create`에 `firstMessage`를 실어(호스트 capability `agentSession.create.message.v1`) 세션 생성과 첫 메시지를 한 번에 보냈다. 파라미터는 orca의 `structuredAgentSessionCreateParams`로 만든다(작업 지문 포함).
- client capability로 `agent-session.structured.v1`, `agent-session.structured.claude.v1`, `agent-session.structured.registered-agents.v1`을 밝혀야 한다.
- `agentSession.subscribe`: 첫 이벤트 `{ type: 'snapshot', page: { items, submissions, fence, liveCursor, latestTurn, ... }, working }`, 이후 `{ type: 'batch', batch: { cursor, items, removedItemIds, submissions }, latestTurn, working }`. 항목은 `body: { kind: 'message', role: 'user' | 'assistant', blocks }`와 `turnScope`를 가진다.
- 접속 링크 페어링의 `status.get`에 `agentSessionsHidden: true`가 붙지만, 세션 생성·구독·답 수신은 됐다(탭 목록에서만 숨는 것으로 보임, 추정).
- 이어 보내기(`agentSession.send`)는 세션의 런타임 fence와 지문 관리가 필요해 B0에서 하지 않았다.

## B1이 넘겨받는 위험

1. **폰 입력권:** krill이 orca에 한 기기로 보이는 문제. 폰과 데스크톱이 동시에 볼 때 입력이 거절될 수 있다. 후보: 폰용 페어링을 따로 두기, `terminal.openInputSession`(입력 lease) 쓰기, 폰 크기를 쓰지 않고 데스크톱 크기 그대로 폰에서 축소 표시하기(`setDisplayMode: 'desktop'`).
2. **폰 바이너리 스트림:** 데스크톱 구독이 없던 새 터미널에서는 오지 않았다. krill은 JSON 스트림만 쓰면 이 위험을 피한다.
3. **흐름 제어 미검증:** `capabilities.outputAck`(credit)를 켜지 않았다. 출력이 많은 터미널에서 메모리·지연을 B1에서 잰다.
4. **`agentSession.send`·승인 미검증:** 메시지 이어 보내기, 도구 호출 승인(`respondToApproval`), 정지(`cancel`)는 B1에서 처음 붙는다.
5. **버전 차이:** 맥북 1.4.310, 맥미니 1.4.295, 클론은 그보다 새 커밋이다. 이번엔 모두 맞았지만, 설계 6.3절의 적합성 시험을 B1에서 상시 돌린다.
6. **개인정보:** `status.get`의 `machineName`과 터미널 프롬프트에 사용자 이름·컴퓨터 이름이 들어 있다. 로그·표본·화면 캡처에 남기지 않는다.

## 정리 기록

- 두 기기의 시험 워크트리·터미널·에이전트 세션을 지우고, 페어링 기기 2개를 해제하고, `~/.krill-b0`를 지웠다.
- 시험 저장소 `krill-b0-scratch`의 orca 등록은 CLI에 삭제 명령이 없어 숨김 상태로 남았다(두 기기).
- 정리 스크립트의 대상 필터가 처음에 너무 넓어서 melody 본 워크트리에 `worktree rm`을 시도했다(두 번). 본 워크트리라 orca가 거부해 손실은 없었다. 필터를 "id가 `/krill-b0-scratch/krill-b0`로 끝나고 본 워크트리가 아님"으로 고쳤다.
