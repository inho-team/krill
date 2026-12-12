# 기기 연결 상태를 Rust로 옮기기(MachineWatch) 설계

상태: 2026-12-11 사용자 승인. 방향(①안 공용 어댑터), 메모리 합격선, 작업 위치도 사용자가 정했다.

작업 위치: 워크트리 `~/orca/workspaces/melody/mobile-machine-watch`, 브랜치 `feat/mobile-machine-watch`(`main` 724f7266에서 분기). 같은 저장소에서 다른 세션이 `feat/rust-desktop`로 데스크톱 전환을 진행하므로 섞지 않는다.

## 의도

모바일 앱은 Flutter를 유지하되 판단과 상태는 Rust에 두고 Dart에는 화면만 남긴다. 사용자가 이 방향을 정한 이유는 두 가지다. 언어를 하나로 모으고, 메모리를 줄이는 것이다. 이번 작업은 그 첫 단계다. 지금 Dart `app/lib/model/machine_state.dart`(349줄)가 맡은 기기 연결 상태 기계를 Rust로 옮긴다.

로직만 옮겨서는 메모리가 크게 줄지 않을 수 있다 (추정). 이 점은 사용자에게 미리 알렸다. 메모리 효과는 이전 전후를 재서 확인한다.

## 지금 구조

- 브리지 `crates/krill-bridge/src/api/session.rs`는 `Session::call(method, params_json) -> String`과 줄 단위 `Subscription::next() -> String`만 준다.
- Dart `MachineState`(ChangeNotifier)는 다음을 모두 직접 한다.
  - 연결과 재연결: 실패하면 `retryDelay` 뒤 다시 연결한다. 데스크톱은 1초, 모바일 `Fleet`은 30초를 쓴다.
  - 세대 번호(`_generation`)로 낡은 응답을 버린다.
  - 이벤트를 처리한다. `snapshot`이 오면 터미널 목록을 바꾸고 live로 넘어간다. `missed`가 오면 다음 snapshot까지 이벤트를 무시한다. `status`는 seq가 더 크거나 같을 때만 반영한다. `created`, `status`, `size`, `exited`, `agent`가 오면 그 터미널을 갱신 대기에 넣는다. `layout`이 오면 rev를 비교해 레이아웃을 다시 받는다.
  - 갱신 큐: 쌓인 터미널을 `ls` 한 번으로 묶어 처리한다. 4096개를 넘으면 전체를 갱신한다. 읽는 동안 바뀐 항목은 seq를 보존한다. `layout.get`도 묶어 처리한다.
  - `statusChangedAt`: 상태가 바뀐 시각을 클라이언트가 기록한다.
  - 공개 API: `terms`, `layout`, `phase`, `session`, `lastError`, `rawEvents`, `docEvents`, `reconnected`, `inboxBadge`, `call`, `refreshTerm`, `acceptLayout`, `start`, `reconnect`, `dispose`.
- `MachineState`와 `model/protocol.dart`는 모바일 외에 Flutter 데스크톱, 편집기, Inbox, SCM, 위키 등 약 60개 파일이 쓴다.
- Rust `krill-protocol::api`에는 `TermInfo`, `Event`, 레이아웃 타입이 이미 있다. `krill-client::events::EventLines`가 이벤트 채널을 연다.

## 목표

1. 연결·재연결, 이벤트 처리, 갱신 묶기, 상태 시각 기록을 Rust로 옮긴다. Dart에는 이 로직이 남지 않는다.
2. Dart `MachineState`는 공개 API를 그대로 둔 얇은 어댑터가 된다. 모바일과 Flutter 데스크톱이 같은 구현을 쓰고, 60개 사용처는 고치지 않는다.
3. 상태 로직의 테스트는 Rust로 옮긴다. 지금 Dart 테스트 `test/model/machine_state_test.dart`가 확인하는 동작을 Rust 테스트가 모두 확인해야 한다.
4. 상태 로직은 `krill-client`에 둔다. 그러면 gpui 데스크톱(`krill-desktop`, 다른 세션)도 같은 로직을 쓸 수 있다. 이 작업이 gpui 쪽 사용을 강제하지는 않는다.

## 목표가 아닌 것

- `model/protocol.dart` 삭제, 그리고 편집기·Inbox·SCM 등이 쓰는 `call()`의 JSON 형식 변경. 둘 다 다음 단계에서 한다.
- `rawEvents`(문서·Inbox·git 등 상태 외 이벤트)를 타입으로 바꾸는 일. 이번에는 JSON 문자열로 그대로 넘긴다.
- `Fleet`, `machines_store`, 채팅 피드, 푸시 이전. 이후 단계에서 한다.
- `InboxBadge` 이전. Dart에 그대로 두고 어댑터에 붙인다.

## 실패로 보는 경우

- 모바일이나 Flutter 데스크톱에서 연결 상태 표시, 재연결, 세션 목록, 레이아웃 반영이 지금과 다르게 동작한다.
- 앱을 백그라운드로 보내거나(`Fleet.pause`) 기기를 지운 뒤에도 Rust 스레드나 연결이 남는다.
- 앱 전체 메모리(PSS)가 이전보다 커진다. 합격선은 아래 "테스트와 검증"의 메모리 항목을 따른다.

## 제약

- 프로젝트 규칙(`CLAUDE.md`)을 따른다. 배포 코드에서 `unwrap`, `panic`, 인덱스 접근을 쓰지 않는다. 버퍼에는 상한을 둔다. 공개 항목에는 문서 주석을 단다.
- `krill-client`는 client 계층이라 `krill-protocol`에만 의존한다. 새 외부 의존성은 쓰지 않는다. 지금 쓰는 표준 스레드와 `std::sync::mpsc`로 만든다. tokio는 들이지 않는다.
- frb 생성 코드(`app/lib/src/rust`, `crates/krill-bridge/src/frb_generated.rs`)는 다시 생성한다.

## 고른 방식(Approaches)

| 안 | 내용 | 결과 |
| --- | --- | --- |
| ① 공용 어댑터 | Rust가 상태를 갖고 스냅샷을 스트림으로 보낸다. Dart `MachineState`는 공개 API를 유지한 얇은 어댑터가 된다. 데스크톱과 모바일이 함께 쓴다 | **사용자 선택.** 구현이 하나이고 사용처를 고치지 않는다. Flutter 데스크톱 회귀 확인이 필요하다 |
| ② 모바일만 새 경로 | 데스크톱은 기존 Dart 구현을 gpui로 대체될 때까지 유지한다 | 같은 로직이 두 벌 생긴다. Inbox와 편집기 검토 화면 때문에 어차피 어댑터가 필요해서 이점이 적다 |

`protocol.dart`를 이번에 지우는 안은 60개 파일과 데스크톱 세션의 작업에 걸쳐서 범위에서 뺐다.

## 설계

### Rust: `krill-client::watch`

두 부분으로 나눈다.

1. **순수 상태(`WatchState`).** 입출력이 없다. 이벤트, `ls` 결과, `layout.get` 결과, 연결 끊김을 입력으로 받는다. 그 결과로 바뀐 상태와 다음에 할 일(터미널 갱신 필요, 레이아웃 갱신 필요)을 돌려준다. 시각은 인자로 받는다. 그래서 위의 이벤트 처리 규칙을 네트워크 없이 단위 테스트할 수 있다.
2. **구동기(`Watch`).** 기기 하나당 스레드 최대 2개다(설계자 판단: 지금도 Dart가 기기마다 frb 공용 풀 스레드 하나를 `next()` 대기로 계속 잡고 있어서, 스레드 수보다 메모리로 판정한다). 하나는 이벤트 줄을 읽고, 하나는 상태를 처리하며 `ls`와 `layout.get`을 부른다. 처리 스레드는 `ls`를 기다리는 동안 들어온 이벤트를 모아 두었다가 다음 `ls` 한 번으로 묶는다. 연결 실패나 채널 종료 시에는 세대를 올리고 `reconnecting`으로 바꾼 뒤, 정해진 지연 뒤에 다시 연결한다. `reconnect()`를 부르면 기다리지 않고 바로 다시 연결한다. `close()`나 drop 시에는 두 스레드가 끝나고 연결이 닫혀야 한다.

상태가 바뀔 때마다 구동기는 **스냅샷 전체**를 콜백으로 보낸다. 스냅샷에는 단계, 터미널 목록, 레이아웃, 마지막 오류가 들어간다. 터미널이 수십 개 수준이라 차분(diff)을 보내지 않는다. 모든 이벤트 줄(상태 이벤트 포함)은 원본 JSON을 그대로 따로 보낸다. 지금 Dart가 모든 이벤트를 `rawEvents`로 흘리고 사용처가 유형으로 걸러 쓰므로 같은 동작을 유지한다(설계자 판단: 줄 하나가 수백 바이트라 두 번 넘겨도 비용이 작고, 거르는 목록을 잘못 잡는 회귀 위험이 더 크다). 다시 연결되어 snapshot을 받으면 "재연결됨" 신호를 보낸다.

### 브리지: `krill-bridge::api::watch`

- `MachineWatch`(opaque)는 `start(sink)`, `reconnect()`, `close()`, `session()`을 제공한다. `session()`은 현재 연결된 `Session`을 돌려주며, 터미널 붙이기와 `call()`에 쓴다.
- frb `StreamSink`로 `WatchUpdate`를 보낸다. `WatchUpdate`는 다음 셋 중 하나다: 상태 스냅샷, 원본 이벤트 JSON, 재연결됨.
- 스냅샷의 터미널과 레이아웃은 브리지가 정의한 단순 구조체로 보낸다. Dart가 지금 읽는 필드만 담는다. `krill-protocol` 타입 전체를 frb mirror로 노출하지 않는다.
- 연결 방법(로컬 데몬 또는 페어링한 원격 기기)과 재연결 지연은 생성할 때 받는다. 연결 코드는 지금의 `connect()`를 재사용한다.

### Dart: `MachineState` 어댑터

- 생성자는 `open` 함수 대신 Rust `MachineWatch`를 만드는 함수를 받는다. 테스트에서는 가짜 구현으로 바꿀 수 있어야 한다. `MachineState`를 직접 만들거나 상속하는 테스트 지원 파일(`desktop_fixture.dart`, `fake_editor_daemon.dart`, `session_list_test.dart`, `inbox_badge_test.dart` 등 약 10개)은 새 생성자에 맞춰 고친다(설계자 판단: "사용처를 고치지 않는다"는 배포 코드에 대한 목표다).
- 스트림에서 스냅샷을 받으면 `terms`, `layout`, `phase`, `lastError`를 바꾸고 `notifyListeners()`를 부른다. 원본 이벤트는 `rawEvents`로, 재연결됨은 `reconnected`로 흘린다.
- 브리지 구조체를 기존 Dart `TermInfo`와 `Layout`으로 바꾸는 변환만 Dart에 남는다. 이 변환은 `protocol.dart`를 없애는 다음 단계에서 사라진다.
- `call()`과 `refreshTerm()`의 바깥 동작은 그대로다. `refreshTerm()`은 Rust 구동기에 갱신을 요청하고, 그 갱신이 끝날 때까지 기다린다.
- `acceptLayout()`은 Flutter 데스크톱만 쓴다. Rust에 레이아웃을 넘기고, rev가 더 작으면 무시하는 규칙도 Rust가 맡는다.
- `InboxBadge` 생성과 정리는 지금처럼 어댑터가 한다.

### 테스트와 검증

- Rust 단위 테스트(`WatchState`): `test/model/machine_state_test.dart`의 각 시나리오를 옮긴다. 옮긴 뒤 이 Dart 파일은 어댑터 테스트로 바꾼다. 잘못된 첫 snapshot이면 재연결, snapshot 뒤 status 반영, 이벤트 처리 실패 시 연결 유지, 이벤트 폭주 시 `ls` 묶기와 최신 status 유지 등이다. 여기에 missed 처리, 4096개 상한, layout rev 비교, 세대 교체 시 낡은 응답 버리기를 더한다.
- Rust 통합 테스트(`Watch`): 가짜 데몬 소켓으로 연결, 끊김, 재연결, `close()` 뒤 스레드 종료를 확인한다. 기존 `multiplex_tests`처럼 만든다.
- Dart 테스트: 어댑터가 스냅샷과 원본 이벤트를 공개 API로 정확히 옮기는지 확인한다. 기존 `inbox_badge_test`와 `Fleet` 관련 테스트를 통과시킨다.
- `scripts/check-rust.sh`와 `flutter test`, `flutter analyze`를 통과시킨다.
- 실제 앱 확인: Android 에뮬레이터(krill-api36)에서 페어링한 기기 연결, 데몬 재시작 뒤 재연결, 백그라운드 복귀를 확인한다. macOS Flutter 데스크톱에서는 세션 목록, 레이아웃 변경, 터미널 붙이기를 확인한다.
- 메모리(사용자 결정): Android 에뮬레이터(krill-api36), 페어링한 기기 1대, 터미널 10개 시나리오에서 이전과 이후를 각각 5회 재어 `dumpsys meminfo` PSS 중앙값을 비교한다. **증가가 +5 MiB 이하면 통과**다. iOS 시뮬레이터와 macOS Flutter 데스크톱은 재서 기록만 하고 판정하지 않는다. 결과는 `docs/krill/status.md`에 남긴다.

## 빌더에게 맡기는 것

- 모듈과 타입 이름, 파일 배치.
- 스냅샷 콜백의 정확한 형태(채널 또는 클로저).
- 재연결 지연의 상한과 반복 실패 시 지연을 늘릴지 여부. 단, 지금 값(데스크톱 1초, 모바일 30초)은 유지한다.
- 커밋 단위와 작업 순서.
