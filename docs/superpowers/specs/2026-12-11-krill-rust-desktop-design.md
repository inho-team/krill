# krill Rust 데스크톱 전환 설계

상태: 2026-12-11 사용자 승인. gpui 채택, 크레이트 구조와 계층 규칙 변경, 1단계(크레이트 분리) 착수를 승인받았다.

## 의도

데스크톱 앱(macOS·Windows)의 화면을 Flutter에서 순수 Rust로 옮긴다. 사용자는 2026-12-11에 "바로 Rust로 전환을 시작하고, UI·IDE 엔진·AI 엔진·데몬으로 나눠 구조를 잡자", "데스크톱 앱부터 먼저 진행하자"고 정했다. 모바일은 이번 범위 밖이며 지금 Flutter 앱을 유지한다.

## 목표

- 데스크톱 UI를 Rust 크레이트 하나(`krill-desktop`)로 만든다. Dart·Flutter·flutter_rust_bridge 없이 `krill-client`로 데몬과 이야기한다.
- `krill-core`를 IDE 엔진과 AI 엔진으로 나눠 각 부분을 따로 만들고 시험할 수 있게 한다.
- 03 고정 시나리오(터미널 10개)에서 데스크톱 GUI 350 MB 이하 목표를 유지한다.

## 하지 않을 것

- 모바일 UI 전환.
- 데몬 프로토콜의 대규모 변경. 기존 RPC를 그대로 쓰고, 필요한 것만 추가한다.
- Rust 데스크톱이 기능을 갖추기 전에 Flutter 데스크톱을 지우는 일.

## 실패로 보는 경우

- 크레이트를 나누면서 기존 시험이 깨지거나 동작이 바뀐다.
- Rust 데스크톱이 Flutter판보다 메모리를 더 쓴다.

## 크레이트 구조

| 부분 | 크레이트 | 계층 | 내용 |
| --- | --- | --- | --- |
| 공통 | `krill-core` | core | `store`, `platform`, `status`, `tail`, `text`, `remote`, `push`, `receipts`, `replay`, `browser`, `prompt` |
| IDE 엔진 | `krill-ide` (신규) | ide | `editor`, `lsp`, `git`, `worktree`, `search`, `screen`, `holder`, 오케스트레이션 울타리의 변경 타입(`orch::fence::Change`) |
| AI 엔진 | `krill-ai` (신규) | ai | `agent_cli`, `bots`, `orch`, `transcript`, `usage`, `wiki` |
| 데몬 | `krill-daemon` | daemon | 변경 없음. 세 core 크레이트를 엮는다 |
| IDE 엔진(화면 쪽) | `krill-editor` | client | 변경 없음 |
| UI | `krill-desktop` (신규) | frontend | gpui 데스크톱 앱 |

### 계층 규칙 변경

| 계층 | 쓸 수 있는 계층 |
| --- | --- |
| protocol | 없음 |
| core | protocol |
| ide (신규) | core, protocol |
| ai (신규) | ide, core, protocol |
| daemon | ai, ide, core, protocol |
| client, frontend, tooling | 변경 없음(tooling은 새 계층도 쓸 수 있다) |

AI 엔진은 에이전트가 워크트리와 git 위에서 일하므로 IDE 엔진을 쓸 수 있다. IDE 엔진은 AI 엔진을 쓰지 않는다.

### 현재 코드에서 경계를 넘는 참조 (조사 결과)

`krill-core` 모듈 간 `crate::` 참조를 조사했다. 위 배치에서 규칙을 어기는 참조는 세 곳이다.

| 참조 | 처리 |
| --- | --- |
| `git` → `orch::fence::{Change, ChangeKind}` | 변경 타입을 `krill-ide`로 옮기고 `orch`가 가져다 쓴다 |
| `git/forge` → `agent_cli::login_path` | 로그인 셸 PATH 조회를 `krill-core::platform`으로 옮긴다 |
| `holder/term` → `status`, `tail` | `status`, `tail`이 공통에 있으므로 그대로 허용된다 |

`usage` → `git`, `orch` → `worktree`, `wiki` → `bots`는 ai → ide, ai 내부 참조라서 허용된다.

## UI 방식

gpui(`gpui-pre`를 정확한 버전으로 vendor)와 longbridge `gpui-kit`의 필요한 부분을 쓴다. herdr-app(Apache-2.0, `4db83ff`)이 같은 조합이다.

검토한 방식:

- **gpui (선택 제안).** 시각 기준인 herdr-app과 같아 터미널 셀 그리기, 한국어 IME 처리를 참고할 수 있다. 1.0 이전이라 vendor 고정이 필요하다.
- iced 0.14. API가 비교적 안정적이나 herdr 수준의 스타일 작업과 웹뷰 연결을 직접 해야 한다.
- wgpu 직접. 텍스트 입력·레이아웃을 모두 만들어야 해서 1인 개발 범위를 넘는다.

터미널 해석은 이미 쓰는 `vt100`(MIT)을 클라이언트에서도 쓴다. herdr-app의 libghostty는 Zig 빌드가 필요해 쓰지 않는다.

## 진행 단계

1. **크레이트 분리.** `krill-ide`, `krill-ai`를 만들고 모듈을 옮긴다. 동작 변경 없음. `scripts/check-rust.sh` 전체 통과가 완료 기준이다. 계층 표 변경은 별도 커밋으로 한다.
2. **데스크톱 골격.** `krill-desktop`: 창, 사이드바, 터미널 한 개(연결, 입력, 한글 조합, 크기 변경). 03 시나리오로 footprint를 재서 Flutter Release와 비교한다.
3. **터미널 작업 공간.** 분할, 탭, 워크트리 전환, 오케스트레이션·에이전트 상태 표시.
4. **나머지 화면.** 편집기(`krill-editor` 재사용), SCM, 위키, 인박스, 설정, 브라우저 패널(wry).
5. **전환.** 기능이 같아지면 데스크톱 배포를 Rust판으로 바꾸고, Flutter 앱은 모바일 전용으로 줄인다.

## 정해 둔 세부 사항

설계 검토에서 나온 질문에 대한 답이다. "(구현자 판단)"은 사용자 결정이 아니라 구현자가 정한 것이며, 사용자가 바꿀 수 있다.

- **첫 계획의 범위.** 첫 구현 계획은 1단계(크레이트 분리)만 다룬다. 2단계부터는 1단계를 마친 뒤 따로 계획한다. (구현자 판단)
- **gpui 출처.** crates.io에 배포된 `gpui-pre`·`gpui-pre-platform` `=0.3.14`를 정확한 버전으로 쓴다. 저장소 안에 소스를 복사하지 않으므로 `deny.toml`의 출처 규칙(crates.io만)과 주석 검사에 걸리지 않는다. herdr-app처럼 패치가 필요해지면 그때 `crates/` 밖 vendor 위치와 검사 예외를 사용자에게 묻는다. (구현자 판단)
- **gpui-kit.** crates.io 이름은 `gpui-component`다. 처음에는 쓰지 않고 gpui 기본 요소로 시작하며, 필요한 위젯이 생기면 추가 여부를 따로 묻는다. (구현자 판단)
- **라이선스와 툴체인.** gpui 의존성 트리에 허용 목록 밖 라이선스가 있거나 1.96.1보다 새 툴체인이 필요하면, 2단계 시작 전에 사용자에게 묻는다. 거부되면 gpui 채택을 다시 검토한다.
- **메모리 관문.** 2단계 끝에서 03 고정 시나리오(창 1개, 사이드바 펼침, 셸 터미널 10개 중 4개 분할 표시)를 Rust판과 Flutter Release판에서 같은 방식(`footprint`)으로 잰다. Rust판이 더 크면 3단계로 넘어가기 전에 사용자에게 결과를 보고하고 계속할지 묻는다. (구현자 판단)
- **Windows.** CI가 macOS와 Windows에서 같은 검사를 돌리므로 `krill-desktop`은 2단계부터 Windows에서도 빌드와 검사를 통과해야 한다. Windows 한글 IME 확인은 3단계에서 한다. (구현자 판단)
- **데몬·CLI의 import 경로.** 모듈이 새 크레이트로 옮겨지므로 `krill-daemon`, `krill` CLI, 시험 코드의 import 경로는 바뀐다. 동작은 바꾸지 않는다.

## 빌더에게 남기는 것

- gpui-kit에서 가져올 위젯 범위.
- 화면 상태 구조(gpui Entity 배치).
- 편집기 위젯을 gpui 위에서 새로 만들지, Zed 편집기 코드를 참고할지(라이선스 확인 필요).

## 사용자 결정 (2026-12-11 승인)

- UI 방식은 gpui로 한다.
- 위 크레이트 구조와 계층 규칙 변경을 승인했다.
- gpui 버전은 herdr-app과 같은 `0.3.14`로 한다.
