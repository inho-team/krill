# 모바일 데몬 호출에 타입 붙이기 설계

상태: 2026-12-13 사용자 승인. 범위(모바일 호출만)와 방식(브리지 전용 타입)은 사용자가 정했다.

작업 위치: 워크트리 `~/orca/workspaces/melody/mobile-typed-api`, 브랜치 `feat/mobile-typed-api`(`main` 6d214b4b에서 분기). `~/orca/projects/melody` 작업 트리는 다른 세션의 데스크톱 작업이므로 건드리지 않는다.

## 의도

모바일 앱은 Flutter를 유지하되 판단과 상태는 Rust에 두고 Dart에는 화면만 남긴다. 사용자가 이 방향을 고른 이유는 언어를 하나로 모으고 메모리를 줄이는 것이다. 1단계로 기기 연결 상태 기계를 Rust로 옮겼다(MachineWatch, main a93352ee). 이번은 1순위의 남은 절반이다.

지금 Dart는 데몬 호출을 모두 `Session.call(method, paramsJson) -> String`으로 보낸다. 매개변수 JSON을 Dart가 손으로 만들고, 결과 JSON을 Dart의 `fromJson`이나 맵 접근(`result['entries'] as List`)으로 직접 해석한다. Rust `krill-protocol`에는 같은 메서드의 매개변수·결과 타입이 이미 있다. 같은 와이어 형식을 두 언어가 따로 알고 있는 셈이다.

이번 작업은 모바일이 쓰는 호출을 타입이 있는 브리지 함수로 바꾼다. Dart는 `session.gitStatus(path: ...)`를 부르고, 브리지가 만든 타입을 받는다. JSON을 만들고 읽는 일은 Rust가 한다.

메모리는 크게 줄지 않을 것이다 (추정). MachineWatch도 −0.73 MiB였다. 얻는 것은 Dart 해석 코드 제거, 와이어 형식의 단일 출처, 컴파일 시점 검사다. 메모리는 늘지 않았는지 확인한다.

## 사용자 결정

- 범위: 모바일이 쓰는 호출만 바꾼다(1번). Flutter 데스크톱 전용 호출은 gpui로 넘어갈 때까지 JSON 방식으로 둔다.
- 방식: 브리지 전용 타입을 따로 둔다(1번). `krill-bridge`에 화면에 필요한 필드만 담은 타입을 만들고 `krill-protocol` 타입에서 변환한다. MachineWatch의 `WatchTerm`과 같은 방식이다. frb `mirror`나 요청·응답 enum 하나로 묶는 방식은 고르지 않았다.

## 지금 구조

- 브리지 `crates/krill-bridge/src/api/session.rs`: `Session::call(method, params_json)`, `Session::chat(id, cursor) -> Subscription`(줄 단위 JSON), `Session::attach`. 오류는 `rpc:<code>:<message>` 문자열이다.
- 브리지 `api/watch.rs`: `MachineWatch`가 `WatchUpdate::{State, Event(String), Reconnected}`를 보낸다. `Event`는 원본 JSON 줄이다.
- Dart `MachineState.call(method, params)`: live가 아니면 `RpcFailure(-32004)`를 던지고, 아니면 `Session.call`을 부른 뒤 결과를 `JsonObject`로 바꾼다. `RpcFailure.parse`가 오류 문자열을 해석한다.
- Dart `callOnce(call, method, params(ActionKey))`(`model/action_key.dart`): `request_id`를 붙여 `-32004`에서 한 번 다시 시도한다.
- 호출을 감싸는 Dart 추상: `JsonRpc` 함수 타입, `EditorRpc`(`editor/rpc.dart`), 모바일용 `MobileEditorRpc`(`editor/mobile/mobile_doc.dart`), `Fleet.call`(`mobile/fleet.dart`).
- 결과 해석: `model/protocol.dart`(436줄), `editor/protocol.dart`(265줄), 그리고 각 화면 파일 안의 `fromJson`과 맵 접근.
- 테스트 가짜: `test/support/fake_rpc.dart`(`FakeRpc`), `test/editor/mobile/fake_editor_daemon.dart`, 테스트마다 `MachineState.call`을 덮어쓴 `_Machine`. 모두 JSON 맵을 돌려준다.

### 모바일 경로가 쓰는 메서드

`app/lib/mobile/`, `app/lib/editor/mobile/`에서 import를 따라가 실제로 호출되는 것만 셌다. 편집기 문서·SCM·Inbox·위키 모듈은 Flutter 데스크톱과 함께 쓴다(표의 "공용").

| 묶음 | 메서드 | 공용 |
| --- | --- | --- |
| 채팅·터미널 | `chat.history`, `chat.reply`(모바일 호출부만), `prompt.answer`, `send`, `term.size.reclaim`(모바일 호출부만), `term.size.policy`, `term.size.set_policy` | 아니오 |
| 푸시 | `push.info`, `push.register`, `push.unregister`, `push.view` | 아니오 |
| 편집기 문서 | `doc.open`, `doc.close`, `doc.lease`, `doc.change`, `doc.save`, `doc.revert`, `fs.read` | 예(`EditorDocument`) |
| 모바일 검토 | `git.diff`(`diff_screen.dart`), `fs.read`(`diff_screen.dart`) | 아니오 |
| SCM | `git.status`, `git.log`, `git.branches`, `git.pr`, `git.show_commit`, `git.stage`, `git.unstage`, `git.checkout`, `git.cherry_pick`, `git.revert`, `git.sequence`, `git.commit`, `git.push`, `git.pr_create`, `git.job` | 예(`ScmModel`, `GitLogView`, `BranchPicker`) |
| Inbox | `bots.inbox_list`, `bots.inbox_show`, `bots.inbox_done`, `bots.memory_show`, `bots.bot_list`, `bots.memory_decide`, `orch.decision_show`, `orch.decision_answer` | 예 |
| 위키 | `wiki.batch_show`, `wiki.batch_apply`, `wiki.batch_reject`, `wiki.list`, `wiki.search`, `wiki.show`, `wiki.add` | 예 |

스트림: 채팅 구독(`ChatEvent`), 그리고 `WatchUpdate::Event`로 오는 이벤트 중 모바일이 읽는 `doc`, `git_changed`, `git_job`, `inbox`, `wiki`, `lsp`(진단).

모바일에서 import만 되고 호출되지 않는 것: `lsp.*`, `edit.apply`, `fs.project_dir`, `editor.settings`, `layout.*`, 데스크톱 `comments.dart`의 `chat.reply`, `git_gutter.dart`의 `git.diff`. 이것들은 범위 밖이다.

**범위는 호출부 단위다(설계자 판단).** 위 메서드라도 데스크톱 전용 파일이 직접 부르는 곳은 JSON으로 남는다. 예: `desktop/side_panel.dart`의 `git.status`(143행 부근)·`git.diff`(418행 부근), `git_gutter.dart`의 `git.diff`, `comments.dart`의 `chat.reply`, `desktop/shell.dart`의 `term.size.reclaim`. 그래서 같은 메서드의 Dart 해석 코드가 데스크톱 JSON 경로에 아직 쓰이면 지우지 않는다. 공용 모듈 안의 호출은 모두 타입 경로로 바꾼다.

## 목표

1. 위 표의 메서드마다 `krill-bridge`에 타입 있는 함수를 둔다. Dart 호출부는 이 함수를 부르고, 위 메서드에 대해 JSON을 만들거나 읽지 않는다.
2. 채팅 구독과 위 이벤트 종류를 타입으로 받는다.
3. 공용 모듈(`EditorDocument`, `ScmModel`, Inbox, 위키)은 타입 경로로 바꾸고, Flutter 데스크톱도 같은 경로를 쓴다. 데스크톱 동작은 바뀌지 않는다.
4. 쓰이지 않게 된 Dart 해석 코드(`fromJson`, 맵 접근 도우미)를 지운다.
5. 와이어 형식이 바뀌지 않는다. 데몬과 CLI, 이미 설치된 이전 앱은 영향을 받지 않는다.

## 목표가 아닌 것

- Flutter 데스크톱 전용 호출(`lsp.*`, `edit.apply`, `layout.*`, `search.*`, 데스크톱 `chat.reply` 등)과 그 해석 코드. `model/protocol.dart`의 데스크톱 전용 부분(`Layout.fromJson` 등)도 남는다. `MachineState.call` JSON 경로는 이 호출들을 위해 남긴다.
- `Fleet`, `machines_store`, 채팅 화면 상태 로직을 Rust로 옮기는 일. 이번에는 호출과 해석만 바꾼다.
- 데몬 동작 변경. 아래 `orch.decision_*` 타입 추가는 직렬화 결과가 같아야 한다.
- 터미널 스트림(`attach`)과 `WatchSnapshot`은 이미 타입이 있으므로 건드리지 않는다.

## 실패로 보는 경우

- 와이어 형식이 바뀌어 데몬·CLI·이전 앱과 어긋난다.
- Flutter 데스크톱의 편집기·SCM·Inbox·위키가 깨진다.
- 오류 처리가 달라진다. 지금 `RpcFailure`의 code로 판단하는 곳(`-32004` 재시도, `callOnce`, 충돌 처리 등)이 같은 code를 받아야 한다.
- Android PSS 중앙값이 main보다 5 MiB를 넘게 는다.
- 타입 변환에서 실패를 조용히 버린다(예: 숫자 범위를 넘는 값을 0으로 바꾼다).

## 접근

| 방식 | 내용 | 장점 | 단점 |
| --- | --- | --- | --- |
| **1. 브리지 전용 타입(선택)** | `krill-bridge`에 화면용 타입을 두고 protocol 타입에서 변환한다. 메서드마다 함수를 둔다. | Dart로 넘길 필드를 고를 수 있어 생성 코드가 작다. u64·char·PathBuf·태그 enum 같은 까다로운 타입을 변환에서 맞춘다. MachineWatch와 같다. | 변환 코드를 손으로 쓴다. protocol에 필드가 늘어도 자동으로 따라오지 않는다. |
| 2. frb `mirror` | protocol 타입을 그대로 Dart에 노출한다. | 손 코드가 가장 적다. | 하위 타입이 모두 넘어가 생성 코드가 커진다. `serde_json::Value`, `#[serde(flatten)]`, 튜플 Vec, PathBuf가 걸린다. |
| 3. 요청·응답 enum | 함수 하나에 큰 enum을 주고받는다. | frb 노출 면이 가장 작다. | Dart가 결과마다 다시 종류를 가려야 해 타입 효과가 약하다. |

## 설계

### Rust: `krill-bridge`

- `Session`에 메서드별 함수를 붙인다. 묶음마다 하위 모듈에 둔다: `api/rpc/{chat,term,push,doc,git,inbox,wiki}.rs`. 이름은 메서드 이름을 snake_case로 옮긴다(`git.status` → `git_status`, `bots.inbox_list` → `inbox_list`).
- 함수는 모두 `async`이고 `Result<T>`를 돌려준다. 내부에서는 공용 도우미 하나가 protocol 매개변수 타입을 직렬화해 보내고, 결과를 protocol 결과 타입으로 역직렬화한 뒤 브리지 타입으로 바꾼다. 메서드 이름은 `krill_protocol::api`의 상수를 쓴다(상수가 없으면 추가한다).
- 오류 문자열은 지금 `Session::call`과 같은 `rpc:<code>:<message>` 형식을 유지한다. 그래야 Dart `RpcFailure.parse`와 code 판단이 그대로 동작한다. 역직렬화·변환 실패도 지금 Dart가 해석에 실패했을 때와 구분되게 오류로 돌려준다(새 code를 만들지 않고 메시지로 구분하는 것은 구현자 판단).
- 브리지 타입은 화면이 읽는 필드만 담는다. 공용 모듈은 데스크톱도 같은 타입을 받으므로, 데스크톱 화면이 공용 모듈을 거쳐 읽는 필드도 넣는다. 메서드별로 읽는 필드는 아래 "부록: 호출부 조사"를 따른다.
- 지금 Dart 해석만큼 관대하게 받는다(설계자 판단). 사용자는 앱과 데몬을 함께 갱신하지만, 갱신 사이에 버전이 잠시 어긋날 수 있다.
  - 모르는 필드는 무시한다(serde 기본 동작, `deny_unknown_fields`를 쓰지 않는다).
  - 빠진 필드는 지금 Dart가 기본값이나 null로 넘기는 곳이면 `#[serde(default)]`나 `Option`으로 받고, 지금도 실패하는 곳이면 오류로 돌려준다.
  - 모르는 enum 값은 지금 Dart가 무시하거나 기본값으로 넘기는 곳이면 `Unknown` variant로 받아 Dart에 그대로 알린다. 지금도 실패하는 곳이면 오류로 돌려준다. 어느 쪽이든 값을 다른 값으로 바꿔치우지 않는다.
- 공용 도우미는 `Session::call`의 메서드별 시간 제한(`rpc_timeout`)과 전송 실패 처리를 그대로 재사용한다.
- 타입 변환 규칙:
  - u64·i64 값(커서, 버전, job 번호, 시각, bots·wiki·orch의 id)은 Dart `int`가 되도록 `i64`로 둔다. u64 → i64는 범위를 확인하고 넘으면 오류로 돌려준다.
  - `char`(git 상태 글자)는 `String`으로 바꾼다.
  - `PathBuf`(`WireBot.home`)는 화면이 읽지 않으면 넘기지 않는다. 읽는 경로는 `String`으로 바꾼다.
  - 태그 있는 enum(`ChatItem`, `ChatEvent`, `PickOutcome`, `JobOutcome`, `DocDiskStatus`, `DecisionPick`, `PushScreen`)은 데이터를 가진 Rust enum으로 두어 Dart에서 sealed 클래스로 받는다.
  - `git.stage`·`git.unstage`는 데몬이 `null`을 돌려준다. 타입 함수는 `()`를 돌려준다.
- 매개변수는 Dart에서 이름 있는 인자로 받는다. `request_id`는 Dart가 `ActionKey`로 만든 값을 그대로 받는다.

### Rust: `krill-protocol`·`krill-ai`

- `orch.decision_show`·`orch.decision_answer`의 결과는 지금 `krill-ai` `orch/decisions.rs`가 `json!`으로 만든다. 프로토콜 타입이 없다. `krill-protocol::orch`에 결과 타입(`Serialize + Deserialize`)을 추가하고, `krill-ai`가 그 타입으로 응답을 만들게 바꾼다. 바꾸기 전과 후의 JSON이 같다는 테스트를 둔다.
- 그 밖의 메서드는 protocol 타입이 이미 있다. 결과 타입에 `Deserialize`가 없으면 추가한다.

### 스트림

- 채팅: `Session::chat_typed(id, cursor, sink: StreamSink<ChatUpdate>)`를 추가한다. `ChatUpdate`는 `Entry`, `Reset`, `CaughtUp`이다. 기존 `chat()`은 데스크톱이 쓰지 않으면 지운다(구현자가 확인).
- 이벤트(설계자 판단): `WatchUpdate::Event`가 원본 줄과 함께 타입 있는 값을 싣는다. 모양은 `Event { raw: String, typed: Option<WatchEvent> }`이다. `WatchEvent`는 모바일이 읽는 종류(`doc`, `git_changed`, `git_job`, `inbox`, `wiki`, `lsp`)의 variant를 가진다. `lsp`의 `params`는 Rust 진단 해석기로 다시 넘기므로 JSON 문자열로 둔다. 그 밖의 종류는 `typed`가 `None`이다.
  - Dart `MachineState`는 `rawEvents`(`Stream<JsonObject>`)를 지금처럼 유지한다. 데스크톱 전용 소비자(`desktop/shell.dart`, `side_panel.dart`, `editor_tab_view.dart`, `desktop_intel_session.dart`)는 바꾸지 않는다. 원본 줄은 `rawEvents`에 리스너가 있을 때만 디코딩한다.
  - 타입 스트림 `events`(`Stream<WatchEvent>`)를 새로 두고, 공용·모바일 소비자는 여기로 옮긴다. `docEvents`도 여기서 만든다.
  - 원본 줄을 함께 보내 메모리가 조금 더 든다. 데스크톱이 gpui로 넘어가면 `raw`를 지운다.

### Dart

- `MachineState`에 `Future<T> rpc<T>(Future<T> Function(Session) body)`를 둔다. live가 아니면 `RpcFailure(-32004)`를 던지고, 브리지 오류는 지금처럼 `RpcFailure`로 바꾼다. 호출부는 `machine.rpc((s) => s.gitStatus(path: root))`처럼 쓴다.
- `callOnce`는 같은 재시도 규칙을 가진 제네릭 `callOnce<T>(rpc, (key) => ...)`로 바꾼다.
- `JsonRpc`, `EditorRpc.call`, `MobileEditorRpc.call`, `Fleet.call`은 위 메서드에 대해서는 타입 경로로 바꾼다. 데스크톱 전용 호출이 계속 쓰는 JSON 진입점은 남긴다.
- 화면은 브리지가 만든 타입을 직접 읽는다. 같은 이름의 Dart 클래스(`GitEntry`, `InboxItem`, `DocOpenResult` 등)는 브리지 타입으로 대체하고 지운다. 동작(계산 속성 등)을 가진 클래스는 남기고 브리지 타입을 감싼다. 어느 쪽인지는 구현자 판단이다.
- 테스트 가짜는 JSON 맵 대신 브리지 타입을 돌려준다. frb의 opaque 클래스(`Session`)는 Dart에서 `implements`할 수 있으므로, 가짜 `Session`이 필요한 메서드만 구현한다.

### 작업 순서

묶음마다 Rust 함수, Dart 호출부, 테스트를 함께 바꾸고 각각 검사를 통과시킨다.

1. 기반: 공용 도우미, 오류 형식, `MachineState.rpc`, `callOnce<T>`, 테스트용 가짜 `Session`. 채팅·터미널·푸시 묶음(공용 아님)으로 경로를 확인한다.
2. 편집기 문서와 모바일 검토(`doc.*`, `fs.read`, `git.diff`).
3. SCM(`git.*`).
4. Inbox(`bots.*`, `orch.decision_*`와 protocol 타입 추가)와 위키(`wiki.*`).
5. 스트림(채팅 구독, `WatchEvent`).
6. 남은 Dart 해석 코드 정리, 검사와 동작 확인, 메모리 측정, `docs/krill/status.md` 기록.

## 검증

- `scripts/check-rust.sh`, `cargo build --release --locked`(경고 0건), `flutter analyze`, `flutter test`. frb 생성 코드를 다시 만들고 `git diff --exit-code`가 깨끗해야 한다(CI와 같은 조건).
- Rust 테스트:
  - 각 브리지 함수가 실제 데몬(`krill-client` 테스트 픽스처)에 대해 결과를 브리지 타입으로 받는다. 묶음마다 대표 메서드는 실제 데몬으로, 나머지는 변환 함수 단위 테스트로 확인한다.
  - u64 범위 초과, 알 수 없는 enum 값, 결과 해석 실패가 오류로 돌아온다.
  - `orch.decision_*` 응답이 바꾸기 전과 같은 JSON이다.
- Dart 테스트: 지금 JSON 가짜로 확인하던 동작을 타입 가짜로 같은 수만큼 확인한다. 테스트 수가 줄면 이유를 적는다.
- 동작 확인(에뮬레이터·시뮬레이터, 격리 데몬 `KRILL_HOME`·`KRILL_SESSION` 지정, 실기 미확인 표시):
  - Android: 채팅 기록·답장·선택지 답, 붙여넣기 전송, 터미널 크기 정책, 변경 목록·diff·파일 보기, Inbox 목록·결정 답하기·위키 묶음 적용·봇 메모리 결정, 푸시 화면 보고.
  - macOS Flutter 데스크톱: 편집기 열기·편집·저장·충돌, SCM 패널(상태·스테이지·커밋·브랜치·로그), Inbox, 위키 브라우저.
- 메모리: MachineWatch와 같은 기준. Android 에뮬레이터 `krill-api36`, 기기 1대·터미널 10개, main과 브랜치를 번갈아 5회씩 TOTAL PSS 중앙값. 증가 +5 MiB 이하이면 통과. iOS·macOS는 기록만 한다.

## 구현자에게 맡기는 것

- 브리지 타입의 이름과 모듈 배치. Dart 이름 충돌은 기존 Dart 클래스를 지우거나 import 접두사로 푼다.
- 동작을 가진 Dart 클래스를 남겨 감쌀지, 브리지 타입으로 바로 바꿀지.
- 변환 실패 메시지 문구.
- 데스크톱만 쓰게 된 JSON 진입점 정리 범위(목표 4의 "쓰이지 않게 된 코드"에 해당하는 것만 지운다).

## 참고

- [MachineWatch 설계](2026-12-11-krill-machine-watch-design.md)

## 부록: 호출부 조사(2026-12-13, main 6d214b4b)

경로 줄임: Dart는 `app/lib/` 아래, `P`는 `crates/krill-protocol/src`. 줄 번호는 조사 시점 기준이며 계획 때 다시 확인한다.

| 메서드 | Dart 호출 위치 | 매개변수 | 읽는 결과 필드 | protocol 타입 |
| --- | --- | --- | --- | --- |
| `chat.history` | mobile/chat_history.dart:153, 276 | id, before?, session? | entries[].{cursor,item,truncated}, before, resume, session; item.{type,role,text,summary,name} | ChatHistoryParams P/agent.rs:181, ChatHistoryResult :218, ChatHistoryPage :205, ChatHistoryEntry :194, ChatEntry :140, ChatItem :102 |
| `chat.reply` | mobile/chat_screen.dart:283 | id, text, confirm | confirmed | ChatReplyParams agent.rs:228, ChatReplyResult :240 |
| `prompt.answer` | chat_screen.dart:112 | id, index, expect | 없음 | PromptAnswerParams agent.rs:90 |
| `send` | mobile/fleet.dart:260, paste_send.dart:49 | id, bytes_b64 | 없음 | SendParams api.rs:505 |
| `term.size.reclaim` | fleet.dart:260 | id | 없음 | ReclaimParams size.rs:84 |
| `term.size.policy` | terminal_screen.dart:106, terminal_settings.dart:77 | id? | effective.restore_after_minutes | PolicyParams size.rs:98, PolicyResult :106, SizePolicy :55 |
| `term.size.set_policy` | terminal_screen.dart:130, terminal_settings.dart:73 | policy.restore_after_minutes, id? (policy null = 정책 지우기) | 없음 | SetPolicyParams size.rs:118 |
| `doc.open`·`doc.close` | editor/document.dart:190, 201, 314 | path | path, version, text, disk_hash, disk_changed, dirty, lease{conn,device}, you, read_only | DocPathParams editor.rs:98, DocOpenResult :141 |
| `doc.lease/change/save/revert` | document.dart:342, 442, 519, 374 | key, path, version, changes, base_hash, expect_missing | version, text, you, hash | DocKeyParams :105, DocChangeParams :128, DocSaveParams :114, DocLeaseResult :216, DocVersionResult :227, HashResult :91, DocTextResult :234 |
| `fs.read` | editor/mobile/diff_screen.dart:240, document.dart:553 | path | text, hash | FsReadParams editor.rs:58, FsReadResult :65 |
| `git.diff` | diff_screen.dart:135, 137 | path, file, staged | text, binary, truncated | GitDiffParams git.rs:112, GitDiff :123 |
| `git.status` | scm/scm_model.dart:156 | path | root, branch, ahead, behind, entries[].{path,index,worktree}, truncated, operation, conflicts | GitStatusParams git.rs:55, GitStatus :62, GitEntry :99 |
| `git.log` | scm_model.dart:191, git_log_view.dart:135 | path, limit, rev?, skip | commits[].{hash,short,subject,author,time} | LogParams :219, LogResult :235, GitCommit :242 |
| `git.branches` | scm_model.dart:198, git_log_view.dart:165, branch_picker.dart:59 | path | current, local[].{name,upstream,worktree}, remote[] | GitBranches :281, LocalBranch :292 |
| `git.pr` | scm_model.dart:210 | path | pr.{number,url,state,draft,head} | PrResult :477, PullRequest :458 |
| `git.show_commit` | git_log_view.dart:287 | path, commit | commit, body, patch, truncated | ShowParams :259, GitShow :268 |
| `git.stage`·`git.unstage` | scm_model.dart:242, 245 | path, files, request_id | 없음(데몬이 `null`) | FilesParams :307 |
| `git.checkout` | scm_model.dart:248 | path, branch, create, start?, request_id | warning, saved_ref | CheckoutParams :369, CheckoutResult :387 |
| `git.cherry_pick`·`git.revert`·`git.sequence` | scm_model.dart:254, 260 | path, commits 또는 action, request_id | kind, files, current | PickParams :402, SequenceParams :414, PickOutcome :439 |
| `git.commit`·`git.push`·`git.pr_create` | scm_model.dart:290, 292, 299 | path, message 또는 title/body/base?/draft, request_id | job | CommitParams :319, PushParams :331, PrCreateParams :341, JobStarted :362 |
| `git.job` | scm_model.dart:329 | path, job | root, running, kind, outcome.{kind,commit,warning,pr,code,message} | JobParams :484, GitJob :505, JobOutcome :536, PushOutcome :520 |
| `bots.inbox_list` | inbox/inbox_model.dart:98, inbox_badge.dart:37 | include_done | items[] | InboxList bots.rs:918, InboxListResult :957, WireInboxItem :445 |
| `bots.inbox_show`·`bots.inbox_done` | inbox_detail.dart:77, inbox_model.dart:61 | key, id | item | InboxId :925, InboxResult :947 |
| `bots.memory_show` | bot_memory_review.dart:108 | key, bot | broken, pending[].{id,section,op,status,target_text,text,reason} | MemoryShow :1021, MemoryShowResult :1031, WireProposal :1096 |
| `bots.bot_list` | bot_memory_review.dart:131 | include_archived | bots[].{name,archived_at} | BotList :499, BotListResult :571, WireBot :279 |
| `bots.memory_decide` | bot_memory_review.dart:186 | key, decisions [[id, pick]] | proposals[] | MemoryDecide :1128, MemoryDecideResult :1137 |
| `orch.decision_show` | decision_review.dart:123 | id | decision.{items,answers,status,version,title,inbox_id}; items[].{question,context,options[{key,label,tradeoff}],recommended} | DecisionShow orch.rs:314, 결과 타입 없음(krill-ai orch/decisions.rs:70 `json!`) |
| `orch.decision_answer` | decision_review.dart:177 | id, request_id, expected_version, recommended, recommended_items 또는 picks | decision | DecisionAnswer orch.rs:291, DecisionPick :230, 결과 타입 없음 |
| `wiki.batch_show` | wiki_batch_review.dart:102 | id | status, changes[].{path,op,decision,reason,diff}, dismiss[].first_line | BatchShowParams wiki.rs:256, BatchShowResult :278 |
| `wiki.batch_apply`·`wiki.batch_reject` | wiki_batch_review.dart:158 | id, key, exclude | status, applied, excluded, conflict | BatchApplyParams :294, BatchRejectParams :325, 결과 :305, :334 |
| `wiki.list`·`wiki.search`·`wiki.show`·`wiki.add` | wiki/wiki_model.dart:82, 116, 130, wiki_add_sheet.dart:127 | 각 매개변수 | pages, pending_batch / hits / content / 없음 | ListParams :156 … AddParams :128 |
| `push.info`·`push.register`·`push.unregister`·`push.view` | push/push_service.dart:167, 187, 116, push/viewing.dart:42 | handle / screen{kind,id} | gateway, signing_key | PushInfoResult push.rs:20, PushRegisterParams :29, PushViewParams :48, PushScreen :37 |

frb에서 까다로운 필드:

- u64·i64: 채팅 cursor·before·resume, git job·PR number·커밋 time, 문서 version, DocDiskStatus 크기, TermSize.restore_at_ms, bots·wiki·orch의 id 전부.
- `#[serde(flatten)]`: ChatHistoryEntry, ChatHistoryResult, ChatEvent::Entry.
- 태그 enum: ChatItem, ChatEvent, PickOutcome, JobOutcome(`Push(PushOutcome)` newtype variant 포함), DocDiskStatus, Event, DecisionPick, PushScreen(인접 태그).
- `char`: GitEntry.index·worktree. `PathBuf`: WireBot.home. `serde_json::Value`: Event::Lsp.params, git.stage·unstage 결과.
- 튜플 Vec: MemoryDecide.decisions `Vec<(i64, WireDecision)>`. BTreeMap: krill-ai Decision.answers(`BTreeMap<u32, Answer>`).
- 지금 Dart와 어긋나는 곳: DocOpenResult.path·disk_changed는 Rust에서 필수, Dart에서 nullable. wiki ShowResult.content는 Rust Option, Dart non-null. git.stage·unstage의 `null` 결과를 지금 Dart `_call`이 `JsonObject`로 캐스팅한다(지금 실패하는지 계획 때 확인).

JSON 가짜를 쓰는 테스트: `test/support/fake_rpc.dart`, `test/editor/mobile/fake_editor_daemon.dart`, `test/mobile/`(chat, inbox_screen, session_list, terminal_settings, scm_screen), `test/editor/mobile/`(changes_screen, diff_screen, file_screen, line_comment, diagnostics_view), `test/push/`, `test/inbox/`, `test/wiki/`, `test/scm/`, `test/model/machine_state_test.dart`, `test/editor/`(document, save, editor_view, multi_cursor_document), `test/desktop/`(desktop_fixture, shell, side_panel).
