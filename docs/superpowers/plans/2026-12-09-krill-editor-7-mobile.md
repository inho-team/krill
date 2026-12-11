# krill 편집기 계획 7 — 모바일 편집기 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 폰(iOS·Android)에서 에이전트가 바꾼 파일을 변경 목록 → 한 줄 diff로 검토하고, 줄 메모를 에이전트 터미널로 보내고, 진단을 보고, 관문을 통과하면 간단히 고쳐 저장한다.

**Architecture:**
- **관문 먼저:** Task 1에서 실제 iOS·Android 기기로 re_editor의 모바일 경로(소프트 키보드 한글 조합, 선택 핸들, 1만 줄 스크롤, 메모리)를 시험한다. 결과에 따라 이 계획은 두 갈래 중 하나로 간다(아래 "관문과 두 갈래").
- **읽기는 re_editor 없이:** diff와 읽기 전용 파일 보기는 앱이 직접 그리는 가상화 줄 목록(`MobileCodeView`)으로 그린다. 그래서 관문이 실패해도 검토·메모·진단·실시간 보기는 그대로 동작한다. re_editor `CodeEditor`는 편집할 때만(Task 8) 쓴다.
- **문서 모델 공유:** 계획 4의 `EditorDocument`(계약 5)를 그대로 쓰고, 모바일 수명 규칙(백그라운드·재연결)만 `MobileDoc`이 감싼다. 모바일은 문서를 **임대 없이 연다**(`autoLease: false`, Task 5). 강조는 계획 4의 `SyntaxHighlighter`·`SpanCache`(계약 4 `Highlighter`를 감쌈)를 쓴다. 진단은 계약 4의 Rust `Diagnostics`를 감싼 계획 5의 Dart 래퍼(`app/lib/editor/diagnostics.dart`)를 재사용하고, 넣는 입력은 계약 2의 `Lsp` 이벤트 중 `textDocument/publishDiagnostics`뿐이다. 모바일은 자체 진단 저장소를 만들지 않는다.
- **계획 4 이름을 그대로 쓴다:** diff 해석 `parseUnifiedDiff`→`PatchHunk`/`PatchLine`, 두 텍스트 비교 `lineDiff`→`DiffHunk { aStart, aLen, bStart, bLen }`, 줄 메모 `LineComment`·`formatLineComment`, 색 `KrillEditorColors.diff*`, 이벤트 `MachineState.docEvents`·`rawEvents`, 문서 `EditorDocument.applyEvent`·`leasedByMe`·`save`·`saveOverwrite`(계획 4 "다른 계획에 내는 이름" 표).

**Tech Stack:** 계획 4·GUI 계획 6과 같다(Flutter 3.50.x, flutter_rust_bridge 2.13.0, 저장소 안 re_editor 사본 `app/third_party/re_editor/`). 새 pub 패키지는 없다.

**Spec:** [docs/superpowers/specs/2026-12-09-krill-editor-design.md](../specs/2026-12-09-krill-editor-design.md) — §2 파일 읽기와 저장, §3 LSP 세션 다중화(편집 임대·열린 문서 버퍼), §5 모바일, §6 문법 강조, 목표 1·4·6·7, 실패 조건.

이 계획이 기대는 다른 문서와 코드:
- [개요와 계약](2026-12-09-krill-editor-0-overview.md) — 계약 1(위치·변경·해시), 2(`fs.*`·`doc.*`·`git.*`, `Doc`·`Lsp` 이벤트, `Holder`·`you`), 4(`Highlighter`, `Diagnostics`, `lang_of`), 5(`app/lib/editor/mobile/`, `EditorDocument`, 진단 래퍼)
- [계획 4](2026-12-09-krill-editor-4-desktop-editor.md) "다른 계획에 내는 이름" 표 — 이 계획이 쓰는 Dart 이름의 기준
- [계획 3](2026-12-09-krill-editor-3-core-crate.md) Task 12·13 이름 표 — `Highlighter`·`Diagnostics`의 frb Dart 이름
- [계획 5](2026-12-09-krill-editor-5-desktop-intelligence.md) — 진단 Dart 래퍼 `app/lib/editor/diagnostics.dart`
- [GUI 계획 6](2026-12-09-krill-gui-6-mobile.md) — 모바일 빌드, M1–M5, `Fleet`, 작성 시트, 설치 절차
- [GUI 계획 3](2026-12-09-krill-gui-3-daemon-rpc.md) Task 6 — `git.status`·`git.diff`
- [DESIGN.md](../../../DESIGN.md) — 모바일 토큰, 포커스 규칙, 해요체
- 시험 근거: 브랜치 `spike/editor-re-editor`의 `spikes/flutter-editor/RESULTS.md`(macOS만, 모바일 미시험)

## Global Constraints

- **선행:** 계획 1·3·4·5가 main에 있어야 한다(계획 4는 re_editor 사본 `app/third_party/re_editor/`, `EditorDocument`, Task 1 토큰, Task 5 `SyntaxHighlighter`, Task 8 `lineDiff`, Task 9 저장, Task 10 줄 메모, Task 11 `parseUnifiedDiff`; 계획 5는 진단 래퍼 `app/lib/editor/diagnostics.dart`). GUI 계획 6의 Task 1(모바일 빌드)·Task 3(`Fleet`)·Task 4(M2)·Task 5(M3 작성 시트)도 main에 들어간 뒤 시작한다. Task 1(관문)은 re_editor 사본, GUI 계획 6 Task 1, 계획 3 Task 12(브리지에 `krill-editor` 연결)만 있으면 먼저 시작할 수 있다.
- **화면 기준(DESIGN.md):** 기준 폭 390pt, 최소 320px, 터치 대상 최소 48, 가장자리 여백 16, `mobile-body` 15, `mobile-meta` 13, 코드는 JetBrains Mono 13. 단일 열, 하단 탭 바 없음. 화면을 옮기면 첫 포커스는 화면 제목, 시트를 닫으면 연 컨트롤로 돌아간다. Android 뒤로 가기는 한 단계 위로.
- **문구:** 한국어는 해요체, 영어는 DESIGN.md 용어. 새 문구는 `app/lib/l10n/app_ko.arb`·`app_en.arb`에 `editor_m_` 접두사로 둘 다 넣는다.
- **위치 단위:** 모든 `character`는 UTF-16 코드 단위(계약 1). Dart 문자열 offset을 그대로 쓰고 변환하지 않는다.
- **상한(개요):** 편집 상한 5만 줄 또는 5 MB(넘으면 읽기 전용), 바이너리는 열지 않는다. `git.diff` 출력 상한 1 MiB(`truncated`).
- **메모리(spec 목표 7):** 편집기 화면을 열지 않으면 앱 메모리가 이 계획 전과 같다. 화면을 닫으면 `doc.close`를 보내고 화면이 만든 `SyntaxHighlighter`마다 `dispose`를 부른다(계약 4). 1만 줄 열기의 앱 증가는 80 MiB 이하(관문 M1, 개요 공통 제약, 사용자 확정)다. 1만 줄 파일 diff를 연 상태의 앱 증가는 100 MiB 이하로 둔다(이 계획의 기준, 개요의 데스크톱 diff 상한과 같은 값).
- **자동 저장 없음:** 저장은 명시 버튼으로만 한다(spec §4).
- **언어 서버:** 모바일은 진단 표시만 한다. `lsp.request`를 보내지 않는다(완성·이름 바꾸기·코드 액션 없음). LSP JSON을 Dart에서 해석하지 않고 Rust `Diagnostics.applyPublish`에 원문을 넘긴다(계약 4).
- **편집 임대:** `doc.open`은 임대를 잡지 않는다(계약 2). 모바일은 사용자가 편집 버튼을 누를 때만 `doc.lease`를 보낸다. 자기 임대 판별은 `EditorDocument.leasedByMe`(`doc.open`·`doc.lease`가 준 `you: Holder`와 `leaseHolder` 전체 비교)만 쓴다. 임대를 갖지 않은 문서에는 `doc.change`·`doc.save`를 보내지 않는다. 다른 기기가 가진 임대는 사용자가 "여기서 편집"으로 확인했을 때만 가져온다.
- **덮어쓰기:** 충돌 뒤 "내 내용으로 덮어쓰기"는 `EditorDocument.saveOverwrite`, 곧 `doc.save { base_hash: Some(충돌 때 읽은 디스크 해시) }` 한 번이다(계약 2). 모바일은 `fs.write`를 보내지 않는다.
- **테스트 플랫폼:** re_editor의 `kIsAndroid`는 처음 읽힐 때 고정되는 전역 `final`이다. re_editor를 건드리는 모바일 테스트 파일은 `main()` 첫 줄에서 `debugDefaultTargetPlatformOverride`를 정하고, Android 파일과 iOS 파일을 나눈다. 데스크톱(계획 4) 테스트와 한 파일에 섞지 않는다.
- **품질·커밋:** `flutter analyze` 경고 0, `flutter test` 통과, Dart 주석은 영어. 커밋은 `feat(app): 한국어 요약`(문서는 `docs(…)`) + `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **기기 확인(전역 지침):** 사용자는 주로 폰에서 제어한다. `localhost` 안내를 하지 않는다. Android APK는 `devshare apk`로 만든 테일넷 주소(`http://<머신>.<tailnet>.ts.net:<포트>`)로 준다. iOS는 GUI 계획 6과 같이 사용자가 Xcode에서 무료 개인 팀으로 기기에 설치하고, 실행자는 시뮬레이터 빌드까지만 한다.

## 관문과 두 갈래

Task 1의 판정이 이 계획의 범위를 정한다.

| 갈래 | 조건 | 하는 태스크 | 건너뛰는 태스크 |
| --- | --- | --- | --- |
| **편집(full)** | 관문 통과 | 1, 2, 3, 4, 5, 6, 7, 8, 9 | 없음(Task 2는 "패치 대상" 항목이 없으면 건너뜀) |
| **검토 전용(reviewOnly)** | 관문 실패 | 1, 3, 4, 5, 6, 7, 9 | 2(re_editor 모바일 패치), 8(편집·저장·임대 가져오기) |

검토 전용 갈래에서 바뀌는 점:
- Task 5의 읽기 전용 화면에 "여기서 편집" 버튼과 편집 진입 버튼을 두지 않는다. 대신 화면 아래에 `editor_m_review_only` 문구를 한 줄 둔다.
- Task 9의 사용자 확인 목록에서 편집 항목(5·6·7)을 뺀다.
- 모바일은 `doc.lease`·`doc.change`·`doc.save`·`doc.revert`·`fs.write`를 보내지 않는다(Task 5 테스트 `review_only_never_sends_mutations`가 고정한다). 이 전제는 `doc.open`이 임대를 자동으로 잡지 않는다는 계약 2와, 모바일이 `EditorDocument`를 `autoLease: false`로 연다는 Task 5 규칙에 기댄다. 그래서 폰에서 diff나 파일만 열어도 데스크톱의 편집을 막지 않는다.

## 관문 결과

**`reviewOnly` 확정(사용자 확인 2026-12-10).** 사용자가 실기 대신 시뮬레이터와 에뮬레이터에서 진행하도록 지시했다. 실기는 미확인이다. 작업 2와 8은 건너뛴다.

| 환경 | 확인 결과 |
| --- | --- |
| iPhone 18 Pro Max 시뮬레이터, iOS 27.2 기본 한국어 두벌식 | I1–I4·I6와 S1–S4 통과(S3는 도구 막대 연결 후 재시험). X1 조합 밑줄 실패, X3 통과. 앱 RSS +61.95 MiB로 M1 통과. |
| Pixel 7 Play arm64 에뮬레이터, Android 15와 Gboard 14.2.09 한국어 두벌식 | I1–I6·S1·S2·S4·X1 통과. S3에서 여러 줄 잘라내기와 붙여넣기 확인. X2와 X3 실패. 앱 RSS +17.43 MiB, TOTAL PSS +11.46 MiB로 M1 통과. Profile P1 1,566.262 ms, P2 빌드·래스터 p95 8.290·22.008 ms 및 예산 2배 초과 7.80%, P3 33.969 ms는 에뮬레이터 참고값이다. |
| `krill-api36` Google APIs arm64 에뮬레이터, Android 16과 Gboard 15.1.08 | S3 독립 복사를 통과했다. 관문 Profile 시험 앱의 5번 줄에서 `keeps`를 길게 눌러 선택하고 도구 막대의 **Copy**를 눌렀다. 복사 전후에 원문과 클립보드를 읽는 로그를 임시 시험 빌드에 추가해, 클립보드에 선택한 5바이트가 들어가고 원문이 그대로인지 확인했다. |
| B1 브리지 | iOS 시뮬레이터에서 Rust·Kotlin·C# 스모크 3개 통과. iOS 기기용 arm64와 Android arm64·x86_64 네이티브 릴리스 교차 빌드 통과. 기기용 iOS Runner 패키징과 Android arm64·x86_64 APK 패키징 통과. Android Play arm64 에뮬레이터에서 Rust·Kotlin·C# 스모크 3개 통과. |
| B2 앱 크기 | iOS `Runner.app` +23,696 KiB(+23.14 MiB), 실행 파일 +0바이트. Android arm64 Release APK +22,708,224바이트(+21.66 MiB), APK 안의 브리지 +22,714,104바이트(+21.66 MiB). |

Android B2는 `c5a1a91^`와 `c5a1a91`을 각각 임시 워크트리에 꺼내 `flutter pub get`과 `flutter gen-l10n`을 실행한 뒤, 같은 Flutter와 NDK에서 `flutter build apk --release --split-per-abi --target-platform android-arm64`로 비교했다.

| Android arm64 Release | `c5a1a91^` (`ce93239a`) | `c5a1a91` | 증가 |
| --- | ---: | ---: | ---: |
| 분리 APK (바이트) | 31,521,796 | 54,230,020 | 22,708,224 |
| APK 안의 `lib/arm64-v8a/libkrill_bridge.so` (바이트) | 1,779,488 | 24,493,592 | 22,714,104 |

브리지 증가량은 계약 4의 arm64 추정치인 약 20 MiB보다 1.66 MiB 컸다. B2에는 합격 상한을 두지 않았다.

Android X3은 한국어 Gboard가 열린 상태에서 줄 시작을 탭하고 스페이스바 안에서 오른쪽에서 왼쪽으로 끌면 재현된다. 앞 줄과 현재 줄 사이의 줄바꿈이 사라졌다. 편집을 다시 열 때 re_editor의 `_CodeInputController.updateEditingValueWithDeltas`에서 텍스트 변경 없는 오프셋 0 이동과 실제 Backspace를 구별하고, iOS X1의 조합 범위 전달도 점검한다. [입력·성능·브리지 시험 기록](https://github.com/inho-team/krill/blob/spike/editor-mobile/spikes/mobile-editor/RESULTS.md).

### 제품 앱 에뮬레이터 확인

2026-12-10에 제품 Android Debug APK의 arm64·x86_64 브리지와 iOS 시뮬레이터 Runner 빌드를 확인했다. Android Play AVD의 제품 앱을 격리 데몬에 페어링하고 10,000줄 Git 픽스처의 시험 터미널 Chat을 열었다. 사용자의 맥북 이전 지시로 변경 메뉴를 열기 전에 중단했다.

- 2026-12-11에는 맥북에 설치한 NDK와 API 36 Google APIs arm64 이미지로 제품 앱 검토 흐름과 TOTAL PSS를 확인했다. [작업 9의 Android 결과](#android-release-제품-앱-확인).
- `spike/editor-mobile`의 10,000줄 픽스처를 별도 Git 저장소에 커밋하고 한 줄을 바꿔 사용했다. 메모 수신 시험에는 에이전트 메타데이터가 있는 표준 입력 기록용 테스트 터미널을 준비했다.
- 코드 검증은 계획 6 병합 뒤 Rust 1,295개 통과 및 제외 6개, 릴리스 빌드 통과, Flutter 분석 0건·시험 381개 통과였다. Review Focus와 메모 전송 관련 시험 7개를 개별 재실행해 통과했다.

### 맥북 iOS 시뮬레이터 확인

Apple M3 Pro 맥북에서 `app/tool/build_ios_sim.sh`로 만든 제품 앱을 iPhone 18 Pro Max(iOS 27.2)에 설치했다. 데몬은 워크트리 안의 별도 `KRILL_HOME`에서 실행했다. 첫 연결 화면의 클립보드 붙여넣기는 자동화에서 확인하지 못했다. 제품 Rust 브리지로 발급된 페어링 주소를 등록하고, 그 기기의 키와 머신 등록 정보를 시뮬레이터 앱의 데이터 디렉터리에 복사해 암호화 연결을 시험했다.

- Chat에서 **View changes**를 눌러 `review.rs`의 변경 항목을 열었다. diff에 2번 줄의 삭제와 추가, 9,995줄 접힘이 나타났다.
- 시험 LSP가 보낸 오류가 칩에 1건으로 집계됐다. 추가된 2번 줄에 오류 아이콘과 밑줄이 나타났고 진단 시트에 메시지와 위치 `2:7`이 표시됐다.
- diff의 추가 줄 번호를 눌러 메모를 전송했다. 같은 저장소의 시험 에이전트 터미널이 `File: review.rs`, `Line: 2`, `User comment: "Plan 7 simulator line review"`를 받았다.
- iOS 앱에서 파일을 열었을 때 데몬의 임대가 비어 있었다. 데스크톱과 같은 로컬 RPC로 임대를 얻고 미저장 수정을 보내자 iOS 앱에 `Plan 7 Desktop is editing this file` 띠와 `live_desktop_revision`이 나타났다. 파일 보기는 읽기 전용으로 유지됐다.

XCUITest의 제품 검토 흐름 1개가 통과했다. 시험을 마친 뒤 격리 데몬과 시뮬레이터를 종료했다. 스크린샷은 맥북 워크트리의 `target/plan7-ios/screenshots/`에 보관했다. [수신 메모와 메모리 원시값](../../krill/editor-plan-7-ios.json).

제품 앱의 메모리 재측정은 관문과 같은 iOS AOT Release 구성에서 진행했다. [Release 측정과 화면 종료 확인](../../krill/status.md#ios-release-메모리-재측정).

## Review Focus

1. **다른 기기에 저장 안 한 변경이 있는 문서의 diff:** `git.diff`는 디스크 기준인데 진단은 버퍼 기준이다. `doc.open`의 `dirty == true`면 diff 위에 `editor_m_dirty_elsewhere` 띠를 보이고 diff의 진단 표시를 숨겨야 한다(줄 번호가 어긋난 밑줄 금지). Task 4 `dirty_elsewhere_hides_diagnostics_and_shows_banner`가 고정한다.
2. **편집 중 임대를 빼앗김:** 폰에서 한글을 조합하는 동안 데스크톱이 "여기서 편집"을 누르면, `EditorDocument.applyEvent`(`lease`)가 조합 글자를 지우고 보류 편집을 버리며 `leasedByMe`가 거짓이 된다. 폰은 그것을 보고 입력 연결을 닫고 읽기 전용으로 바뀌며 데몬 버퍼 내용을 보여야 한다. 응답 대기 중이던 `doc.change`가 `doc_not_leased`로 오면 다시 보내지 않고 토스트로 알린다. Task 8 `lease_lost_mid_edit_switches_read_only`가 고정한다.
3. **편집 중 백그라운드·연결 끊김:** 끊기면 데몬이 임대를 푼다. 새 연결은 `you`가 바뀌므로 옛 임대는 자기 것이 아니다. 끊긴 동안은 입력을 막고, 다시 붙으면 `EditorDocument`의 재연결 재동기화(`doc.open`)가 준 `version`이 마지막으로 확인한 버전과 같고 임대가 비어 있을 때만 자동으로 다시 임대한다. 다르면 읽기 전용으로 데몬 내용을 보이고 `editor_m_changed_while_away` 토스트를 띄운다. Task 8 `reconnect_reacquires_only_when_version_matches`가 고정한다.
4. **보고 있는 파일을 에이전트가 지움:** `Doc` `kind: "disk"`이고 `disk_hash`가 `None`이면 삭제다(계약 2). `EditorDocument.diskState == deletedOnDisk`를 보고 `editor_m_deleted_on_disk` 띠를 보인다. 편집 갈래에서는 저장 버튼을 "다시 만들기"로 바꾸지 않고 그대로 둔다. 저장은 계획 4 규칙대로 `doc.save { base_hash: None }`으로 파일을 다시 만들고, `fs_conflict`면 충돌 시트로 간다. Task 5 `disk_deleted_shows_banner`가 고정한다.
5. **이모지·한글이 섞인 줄의 진단 범위:** UTF-16 범위가 서로게이트 쌍 가운데를 가리키거나 줄 끝을 넘으면 밑줄을 가장 가까운 글자 경계·줄 끝으로 자르고 죽지 않아야 한다. Task 6 `diagnostic_range_clamps_surrogates_and_line_end`가 고정한다.

---

### Task 1: 관문 — 실제 기기에서 re_editor 모바일 시험

**Files:**
- Create(브랜치 `spike/editor-mobile`, main에 합치지 않음): `spikes/mobile-editor/`(독립 Flutter 앱, `pubspec.yaml`에서 re_editor를 `path: ../../app/third_party/re_editor`로 씀), `spikes/mobile-editor/lib/main.dart`, `spikes/mobile-editor/lib/scenarios.dart`, `spikes/mobile-editor/lib/checklist.dart`, `spikes/mobile-editor/assets/fixture_10k.rs`, `spikes/mobile-editor/RESULTS.md`, `spikes/mobile-editor/README.md`
- Create(같은 시험 브랜치): `spikes/mobile-editor/tool/bridge_size.sh`(브리지 교차 빌드·크기 측정), `app/integration_test/editor_bridge_smoke_test.dart`(B1 확인용, main에 합치지 않음)
- Modify(main): 이 계획의 "관문 결과" 절

**Interfaces:**
- Consumes: 계획 4의 re_editor 사본과 그 패치, 브랜치 `spike/editor-re-editor`의 10k 픽스처 생성 도구(같은 시드, 351,293바이트, 한글 주석 포함)와 측정 코드(`FrameTiming` 수집), GUI 계획 6 Task 1의 cargokit 연결(`app/rust_builder/`)과 `app/tool/build_android.sh`·`build_ios_sim.sh`, 계획 3 Task 12(브리지가 `krill-editor`와 문법 10개를 품은 커밋)
- Produces: 판정 `full` 또는 `reviewOnly`, "패치 대상" 항목 목록(Task 2 입력), 브리지 교차 빌드 결과와 앱 크기 증가(B1·B2)

시험 앱 화면:
- 편집기 화면: 10k 픽스처를 `CodeEditor`로 연다. 5,000번째 줄과 문자열 리터럴 `let s = "";` 줄로 가는 버튼, 조합 밑줄(spike와 같은 `spanBuilder` 방식) 켜기 토글.
- "측정" 버튼 4개: 열기(첫 프레임 표시까지), 스크롤(5초 동안 매 프레임 `verticalScroller.jumpTo(+40px)`, 끝에서 방향 전환), 입력(5,000번째 줄 가운데에서 `replaceSelection`으로 200자), 메모리(편집기 없는 빈 화면과 10k 편집기 연 뒤 각각 1.5초 안정화 후 `ProcessInfo.currentRss` 중앙값 3회). 결과는 화면에 JSON으로 보이고 "복사" 버튼으로 클립보드에 넣는다(사용자가 폰에서 Claude 세션에 붙여넣는다).
- 체크리스트 화면: 아래 수동 항목마다 키보드별 통과·실패·메모를 고르고, 전체를 JSON으로 복사한다.

**판정 기준** (기기: 사용자의 Android 폰과 iPhone. 키보드: Gboard 한국어, Samsung Keyboard 한국어(삼성 기기가 있을 때), iOS 기본 한국어 두벌식):

필수 항목(하나라도 실패하면 `reviewOnly`):

| ID | 항목 | 통과 조건 |
| --- | --- | --- |
| I1 | 5,000번째 줄 가운데와 `""` 안에서 "한글 입력 테스트" 입력 | 줄 내용이 정확히 일치, 자모 분리·음절 누락·중복 없음 |
| I2 | "한" 조합 중 Backspace 3번 | 하 → ㅎ → 빈칸, 자모가 남지 않음 |
| I3 | 조합 중 다른 줄을 탭 | 조합 글자가 원래 자리에 한 번만 확정되고 커서가 탭한 곳으로 감 |
| I4 | 조합 중 Enter | 확정 글자 + 줄바꿈이 한 번씩만 들어감 |
| I5 | Gboard·Samsung 추천 단어 탭 | 단어가 한 번만 바뀌어 들어감(중복·잔여 없음) |
| I6 | 한국어 입력 뒤 영어로 바꿔 "abc" | 첫 글자부터 정상, 자동 대문자로 바뀌어도 내용 손상 없음 |
| S1 | 탭으로 커서 놓기(한글·영문 섞인 줄) | 탭한 글자 경계에 커서가 감 |
| S2 | 길게 눌러 단어 선택 후 핸들 끌기(화면 끝에서 자동 스크롤 포함, 여러 줄) | 선택이 핸들을 따라 넓어짐 |
| S3 | 선택 도구 막대의 복사·잘라내기·붙여넣기(여러 줄 붙여넣기 포함) | 결과 텍스트가 정확함 |
| S4 | 키보드가 올라온 상태에서 아래쪽 줄 편집 | 커서 줄이 키보드에 가리지 않게 스크롤됨 |
| P1 | 10k 열기 | 첫 프레임 표시 500 ms 이하(profile 빌드) |
| P2 | 5초 스크롤 | build p95·raster p95가 각각 프레임 예산(`1000 / refreshRate` ms) 이하, `totalSpan`이 예산 2배를 넘는 프레임 2% 이하 |
| P3 | 200자 입력 | 입력→프레임 p95가 예산 2배 이하 |
| M1 | 메모리 | 10k 편집기 1개의 증가가 Android·iOS 모두 80 MiB 이하(개요 공통 제약, 사용자 결정 2026-12-10. 데스크톱 시험 +56 MiB) |

브리지 교차 빌드 항목(시험 앱이 아니라 `app/`으로 잰다. tree-sitter 문법 10개는 C 코드라 모바일 툴체인에서 따로 확인해야 한다. 계약 4):

| ID | 항목 | 통과 조건 |
| --- | --- | --- |
| B1 | 문법 10개(Kotlin은 `tree-sitter-kotlin-sg`)를 품은 `krill-bridge`의 교차 빌드 | `aarch64-linux-android`·`x86_64-linux-android`(APK)와 `aarch64-apple-ios`·`aarch64-apple-ios-sim`(iOS)이 모두 빌드되고, 각 플랫폼에서 `Highlighter.forPath`로 Rust·Kotlin·C# 파일 하나씩 `spans`가 비지 않은 결과를 준다 |
| B2 | 앱 크기 증가 | 계획 3 Task 12 직전 커밋과 이후 커밋의 크기 차이를 기록한다: Android는 `--split-per-abi` arm64 release APK 크기와 그 안 `lib/arm64-v8a/libkrill_bridge.so` 크기, iOS는 `flutter build ios --release --no-codesign`의 `Runner.app` 크기(`du -sk`)와 실행 파일 크기. 상한은 두지 않고 계약 4 추정(arm64 약 +20 MiB)과 비교해 Step 7에서 사용자에게 보인다 |

B1이 실패하면 강조와 진단 저장소(둘 다 브리지의 `krill-editor`)를 모바일에서 쓸 수 없다. 이것은 편집·검토 갈래와 별개의 문제라 판정을 내지 않고, 실패한 타깃·문법·오류 원문을 모아 사용자에게 묻고 멈춘다.

패치 대상 항목(실패하면 Task 2에서 고친다. 각 항목이 S 크기를 넘거나 3개를 넘으면 판정 전에 사용자에게 묻는다):

| ID | 항목 | 통과 조건 |
| --- | --- | --- |
| X1 | 조합 밑줄 | 조합 중 글자에 밑줄이 보임 |
| X2 | 전체 선택(Android, 이슈 #28) | 문서 전체가 선택됨 |
| X3 | 문서 단위 커서 이동(이슈 #117): iOS 스페이스 길게 눌러 트랙패드, Gboard 스페이스 밀기 | 줄을 넘어 이동하거나, 적어도 현재 줄 안에서 이동하고 내용 손상 없음(손상이 나면 필수 실패로 본다) |
| X4 | 조합 중 후보 창·커서 위치 | 커서 근처에 표시됨 |

- [ ] **Step 1: 시험 앱 만들기** — 위 화면과 측정 4개, 체크리스트를 만든다. 위젯 테스트 `test/scenarios_test.dart`(기본 플랫폼 Android): `measure_json_has_all_keys` — 측정 JSON에 `open_ms`, `scroll.build_p95`, `scroll.raster_p95`, `scroll.over_budget_ratio`, `type.p95`, `rss_empty`, `rss_10k`, `refresh_rate`가 있다. `flutter test` 통과.
- [ ] **Step 2: 빌드** — `flutter build apk --profile`, `flutter build ios --simulator --debug`(시뮬레이터에서 화면이 뜨는지만 확인). Android에서는 `devshare apk build/app/outputs/flutter-apk/app-profile.apk`로 테일넷 설치 주소를 만든다.
- [ ] **Step 3: 브리지 교차 빌드와 크기(B1·B2)** — `tool/bridge_size.sh <before-commit> <after-commit>`를 쓴다. 두 커밋을 각각 임시 `git worktree`로 꺼내 `app/`에서 `flutter build apk --release --split-per-abi`와 `flutter build ios --release --no-codesign`을 돌리고, B2 표의 네 값을 JSON(`{android: {apk_bytes, so_bytes}, ios: {app_kbytes, exe_bytes}}`)으로 두 번 출력한 뒤 차이를 낸다. 끝나면 임시 worktree를 `git worktree remove`로 지운다. B1의 `spans` 확인은 `after` 커밋에서 GUI 계획 6의 `integration_test/bridge_smoke_test.dart` 옆에 둔 `integration_test/editor_bridge_smoke_test.dart`(시험 브랜치에만 둠)를 Android 에뮬레이터와 iOS 시뮬레이터에서 `flutter test integration_test/editor_bridge_smoke_test.dart -d <기기>`로 돌린다. NDK·Rust 타깃이 없으면 GUI 계획 6 Task 1 Step 3의 설치 명령을 보고에 적고 멈춘다.
- [ ] **Step 4: 사용자에게 설치 안내** — `ask`로 보낸다: Android는 테일넷 APK 주소, iOS는 맥에서 `open spikes/mobile-editor/ios/Runner.xcworkspace` → Signing에서 개인 팀 선택 → 기기 선택 → Product › Scheme › Edit Scheme › Run을 Profile로 → 실행(무료 개인 팀 설치는 7일 뒤 만료). 체크리스트와 측정 4개를 각 기기에서 하고 두 JSON을 붙여 달라고 한다. Android 폰에 무선 디버깅이 켜져 있으면 `adb connect <폰 테일넷 주소>:<포트>` 뒤 `adb shell dumpsys meminfo <패키지>`의 TOTAL PSS도 함께 기록한다.
- [ ] **Step 5: 결과 정리** — 받은 JSON과 Step 3 출력으로 `RESULTS.md`를 쓴다(기기·OS·키보드 버전, 표 세 개, 실패 항목 재현 절차, B2 크기 차이). 실패한 필수 항목이 re_editor 코드의 어느 곳 때문인지 찾아 적는다.
- [ ] **Step 6: 판정 초안** — B1 통과를 전제로, 필수 전부 통과 → `full`, 패치 대상 목록 작성. 필수 하나라도 실패 → `reviewOnly`. 삼성 기기가 없어 Samsung Keyboard를 못 봤으면 "미확인"으로 적고 판정에 넣지 않는다. M1 상한 80 MiB는 사용자가 이미 정했으므로 다시 묻지 않는다.
- [ ] **Step 7: 사용자 확인** — 판정 초안과 B2 크기 차이(계약 4 추정 +20 MiB와 비교)를 `ask`로 보내 사용자 확인을 받는다. 확인 결과를 이 계획의 "관문 결과" 절에 적는다.
- [ ] **Step 8: 커밋** — 시험 브랜치: `git add spikes/mobile-editor app/integration_test/editor_bridge_smoke_test.dart && git commit -m "spike(editor): 모바일 re_editor 실기 관문 시험"`. main: `git add docs/superpowers/plans/2026-12-09-krill-editor-7-mobile.md && git commit -m "docs(plans): 모바일 편집기 관문 결과 기록"`.

---

### Task 2: re_editor 모바일 패치 *(편집 갈래만. 패치 대상이 없으면 건너뜀)*

**Files:**
- Modify: `app/third_party/re_editor/lib/src/…`(Task 1 Step 5가 찾은 파일), `app/third_party/re_editor/PATCHES.md`
- Test: `app/third_party/re_editor/test/mobile_patches_android_test.dart`, `app/third_party/re_editor/test/mobile_patches_ios_test.dart`

**Interfaces:**
- Consumes: Task 1의 패치 대상 목록과 원인 위치
- Produces: 패치된 사본. 공개 API를 새로 내면 `PATCHES.md`에 이름과 이유를 적는다.

- [ ] **Step 1: 실패하는 테스트 작성** — 패치 대상마다 하나씩. 파일 첫 줄에서 `debugDefaultTargetPlatformOverride`를 Android(또는 iOS)로 정한다.
  - X1 `composing_range_is_underlined`: 모의 입력기로 "한"을 조합 중일 때 조합 범위 `TextSpan`의 `decoration`이 `TextDecoration.underline`.
  - X2 `select_all_selects_whole_document_android`: 3줄 문서에서 선택 도구 막대 "전체 선택" 동작 뒤 `controller.selection`이 (0,0)–(2, 마지막 줄 길이).
  - X3 `floating_cursor_crosses_lines`: `updateFloatingCursor`로 한 줄 높이만큼 아래로 옮기면 커서 줄이 1 늘고 텍스트는 그대로.
  - X4 `caret_rect_reported_to_ime`: 커서를 옮기면 입력 연결의 `setCaretRect`(또는 `setComposingRect`)가 그 줄 위치로 호출된다.
- [ ] **Step 2: 실패 확인** — `cd app/third_party/re_editor && flutter test test/mobile_patches_android_test.dart` → FAIL.
- [ ] **Step 3: 구현** — 가장 작은 범위로 고친다. 상류에도 의미 있는 수정이면 `PATCHES.md`에 "상류 PR 예정"으로 적는다(상류 PR 제출은 사용자 승인 뒤).
- [ ] **Step 4: 통과 확인** — 두 테스트 파일과 계획 4의 re_editor 테스트 전체가 통과. 시험 앱 APK를 다시 만들어 실패했던 항목만 사용자에게 다시 확인받는다.
- [ ] **Step 5: 커밋** — `feat(app): re_editor 모바일 입력·선택 패치`

---

### Task 3: 변경 목록 화면과 진입점

**Files:**
- Create: `app/lib/editor/mobile/changes_screen.dart`, `app/test/editor/mobile/fake_editor_daemon.dart`, `app/test/editor/mobile/changes_screen_test.dart`
- Modify: `app/lib/mobile/chat_screen.dart`·`app/lib/mobile/terminal_screen.dart`(⋯ 메뉴에 "변경 보기"), `app/lib/l10n/app_ko.arb`, `app/lib/l10n/app_en.arb`

**Interfaces:**
- Consumes: 계획 4 `EditorRpc`(`call`, `docEvents`, `reconnected`)·`MachineEditorRpc`, 계획 4 `MachineState.rawEvents`·`docEvents`, GUI 계획 3 `git.status{path}` → `GitStatus`, GUI 계획 6 `Fleet`·`SessionRef`
- Produces:
  - `class ChangesScreen extends StatefulWidget { const ChangesScreen({required this.machineId, required this.root, required this.origin}); }` — `root`는 세션 `TermInfo.cwd`, `origin`은 들어온 세션의 `SessionRef`(Task 7 메모 기본 대상). 데몬 호출은 그 머신의 `MachineEditorRpc.call`로 한다.
  - `FakeEditorDaemon`(테스트): 계획 4 `EditorRpc`를 구현하고 `Stream<JsonObject> rawEvents`를 더한다. `git.status`·`git.diff`·`fs.read`·`doc.*`에 미리 정한 답을 주고, 받은 호출 목록 `List<(String method, Map params)> calls`를 기록한다. `emitDoc(Map)`은 `DocEvent.fromJson`으로 바꿔 `docEvents`와 `rawEvents`에, `emitLsp(Map)`은 `{type: "lsp", …}`로 `rawEvents`에 흘린다. `emitReconnected()`는 `reconnected`에 낸다. 이후 모든 모바일 편집기 테스트가 쓴다.
- 화면:
  - 제목 "변경", 아래 줄 `space · 머신 · 브랜치`
  - 행 높이 64: 상태 글자(M/A/D/R/?) · 파일 이름(굵게) · 아래 줄 상위 폴더 경로(`mobile-meta`, 길면 앞을 `…`로 줄임). `staged`(index 글자)가 있으면 "스테이징됨" 표시.
  - 당겨서 새로 고침으로 `git.status`를 다시 부른다. 자동 주기 갱신은 없다.
  - 빈 상태: `editor_m_changes_empty` "커밋하지 않은 변경이 없어요". 저장소가 아니면(`-32014`) `editor_m_not_repo` "git 저장소가 아니에요". `truncated`면 목록 끝에 `editor_m_changes_truncated` "변경이 많아 2000개까지만 보여요".
  - 행을 누르면 Task 4 `DiffScreen`으로, 삭제된 파일(D)은 diff만(파일 보기 버튼 없음).
  - `cwd`가 없는 세션은 ⋯ 메뉴의 "변경 보기"를 disabled로 두고 이유 `editor_m_no_folder` "이 세션은 폴더를 알 수 없어요"를 보인다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `lists_entries_with_status_letter_and_folder`: 항목 3개(M, A, D)가 그 글자와 파일 이름으로 보인다.
  - `empty_and_not_repo_states`: 빈 목록이면 "커밋하지 않은 변경이 없어요", `-32014`면 "git 저장소가 아니에요".
  - `pull_to_refresh_calls_status_again`: `calls`에 `git.status`가 두 번.
  - `menu_entry_disabled_without_cwd`
  - `first_focus_is_title`: 화면을 열면 시맨틱 포커스가 제목.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/mobile/changes_screen_test.dart` → FAIL
- [ ] **Step 3: 구현** — 위 Interfaces대로.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS, `flutter analyze` 경고 0
- [ ] **Step 5: 커밋** — `feat(app): 모바일 변경 목록 화면`

---

### Task 4: 한 줄 diff 화면과 코드 줄 보기

**Files:**
- Create: `app/lib/editor/mobile/inline_diff.dart`, `app/lib/editor/mobile/code_view.dart`, `app/lib/editor/mobile/diff_screen.dart`, `app/test/editor/mobile/inline_diff_test.dart`, `app/test/editor/mobile/diff_screen_test.dart`, `app/integration_test/mobile_highlight_test.dart`

unified diff 해석기는 만들지 않는다. 계획 4 Task 11의 `app/lib/editor/unified_diff.dart`를 쓴다. 강조 캐시도 만들지 않는다. 계획 4 Task 5의 `SpanCache`를 쓴다.

**Interfaces:**
- Consumes:
  - `git.diff{path, file, staged: false}` → `{text, truncated, binary}`
  - 계획 4 `parseUnifiedDiff(String unifiedDiff) -> List<PatchHunk>`, `PatchHunk { oldStart, oldCount, newStart, newCount /* 1-based */, lines }`, `PatchLine { PatchLineKind kind /* context·added·removed */, text, noNewlineAfter }`
  - 계획 4 `lineDiff(List<String> a, List<String> b) -> List<DiffHunk>`, `DiffHunk { aStart, aLen, bStart, bLen }`(0-based, Task 8 충돌 비교에 씀)
  - 계획 4 `SyntaxHighlighter { edit(List<Change>, int version) /* sync */, spans(seq, first, last), dispose() }`, `rustSyntaxHighlighter(path, text)`, `SpanCache(h)`의 `request`·`line`·`onChanges`·`dispose`(계약 4: 한 편집에 `edit` 한 번, 마지막 `seq` 응답만 적용, 화면을 닫을 때 `dispose`)
  - 계획 4 `KrillEditorColors.diffAdded`·`diffRemoved`·`syntax[kind]`
  - Task 5의 `MobileDoc`(diff 화면이 문서를 열어 진단과 `dirty`를 얻는다. Task 5가 먼저 끝나지 않았으면 이 태스크는 `EditorDocument(autoLease: false)`를 직접 열고 Task 5에서 `MobileDoc`으로 바꾼다)
- Produces:
  - `String reconstructOld(String newText, List<PatchHunk> hunks)` — 작업 트리 텍스트에 hunk를 거꾸로 적용해 비교 기준 텍스트를 만든다. `noNewlineAfter`인 마지막 옛 줄은 끝 줄바꿈 없이 복원한다. 안 맞으면 `DiffMismatch` 예외.
  - `List<DiffRow> rowsFromPatch(List<PatchHunk> hunks, {required int newLineCount, int context = 3})` — `git.diff` 결과에서 행을 만든다.
  - `List<DiffRow> rowsFromLineDiff(List<DiffHunk> hunks, List<String> oldLines, List<String> newLines, {int context = 3})` — 두 텍스트 비교 결과에서 같은 행을 만든다(Task 8 충돌 비교).
  - `DiffRow`는 `CodeRow(PatchLineKind kind, int? oldLine, int? newLine, String text)`(줄 번호 1-based) 또는 `FoldRow(fromNew, toNew, hiddenCount)`.
  - `class MobileCodeView extends StatelessWidget` — `itemCount`, `rowBuilder` 기반 가상화 목록(`ListView.builder`). 줄은 항상 줄바꿈(폰 폭), 줄 번호 거터 폭은 최대 줄 번호 자릿수에 맞춤, 거터 탭 콜백 `onGutterTap(int rowIndex)`, 줄별 밑줄 범위 `List<UnderlineRange>`(계획 5 `diagnostics.dart`의 타입, Task 6이 채움), 보이는 문서 줄 범위 콜백 `onVisibleLines(int first, int last)`.
  - `class DiffScreen extends StatefulWidget { const DiffScreen({required machineId, required root, required GitEntry entry, required SessionRef origin}); }`
- 화면:
  - 머리: 뒤로, 파일 이름, 아래 줄 상대 경로. 오른쪽에 "파일 보기"(Task 5, D가 아니고 바이너리가 아닐 때)와 진단 칩(Task 6).
  - 행: 추가 줄은 `+` 기호와 `KrillEditorColors.diffAdded` 배경, 삭제 줄은 `−` 기호와 `KrillEditorColors.diffRemoved` 배경(색만으로 구분하지 않도록 기호를 함께), 줄 번호는 추가·문맥 줄은 새 번호, 삭제 줄은 옛 번호. 모바일 전용 diff 색 토큰은 만들지 않는다.
  - 접힌 구간 행: `editor_m_fold` "{n}줄 접힘", 누르면 그 구간을 펼친다(텍스트는 이미 가진 새 텍스트에서).
  - 강조: 추가·문맥 줄은 `MobileDoc.doc.highlighter`(문서가 가진 `SyntaxHighlighter`)를 감싼 `SpanCache`, 삭제 줄은 `reconstructOld` 결과로 `rustSyntaxHighlighter(path, oldText)`를 하나 더 만들어 감싼 두 번째 `SpanCache`. 보이는 범위가 바뀌면(`onVisibleLines`) 두 캐시에 `request`를 부른다(새 줄 범위와, 그 구간의 옛 줄 범위). `truncated`이거나 `DiffMismatch`이거나 `lang_of`가 `null`이면 삭제 줄은 강조 없이 그린다. 옛 텍스트는 바뀌지 않으므로 두 번째 강조기에는 `edit`를 부르지 않는다.
  - `binary` → `editor_m_binary` "바이너리 파일은 열 수 없어요". `truncated` → 위에 `editor_m_diff_truncated` "diff가 커서 앞부분만 보여요" 띠.
  - `doc.open` 결과 `dirty == true`면 위에 `editor_m_dirty_elsewhere` "다른 기기에 저장하지 않은 변경이 있어요" 띠와 "파일 보기" 버튼, 그리고 진단 밑줄 숨김.
  - `MachineState.docEvents`에서 이 경로의 `disk`·`saved`가 오면(문서 상태는 `EditorDocument.applyEvent`가 이미 적용한다. 화면은 다시 가져올 시점만 본다) 500 ms 디바운스 뒤 `git.diff`를 다시 부르고 스크롤 위치는 같은 새 줄 번호를 유지한다. 옛 텍스트가 바뀌면 두 번째 강조기를 `dispose`하고 새로 만든다.
  - `renamed`가 오면 머리의 파일 이름·경로를 `new_path`로 바꾸고 `git.diff`를 새 경로로 다시 부른다.
  - 화면을 닫으면 `doc.close` 한 번(`MobileDoc.close`, 그 안에서 문서 강조기 `dispose`)과 두 번째 강조기의 `SpanCache.dispose`(→ `SyntaxHighlighter.dispose`) 한 번.

- [ ] **Step 1: 실패하는 테스트 작성** (`inline_diff_test.dart`, 순수 Dart. 해석은 계획 4 `parseUnifiedDiff`로 한다)
  - `reconstruct_old_roundtrip`: 알려진 옛 텍스트·새 텍스트로 만든 patch를 `parseUnifiedDiff`로 해석한 뒤 `reconstructOld(new, hunks) == old`(한글·CRLF 줄 포함).
  - `reconstruct_old_keeps_missing_final_newline`: 옛 파일 끝에 줄바꿈이 없고(`noNewlineAfter`) 새 파일에는 있을 때 복원한 옛 텍스트도 끝 줄바꿈이 없다.
  - `reconstruct_mismatch_throws`: 새 텍스트를 한 줄 바꾸면 `DiffMismatch`.
  - `rows_fold_long_context`: 100줄 파일 50번째 줄 하나 변경 → `rowsFromPatch`의 행은 `FoldRow(hiddenCount: 46)`, 문맥 3줄, 삭제 1, 추가 1, 문맥 3, `FoldRow(hiddenCount: 47)` 순.
  - `rows_from_line_diff_match_rows_from_patch`: 같은 두 텍스트에서 `rowsFromLineDiff(lineDiff(old, new), …)`와 `rowsFromPatch(parseUnifiedDiff(patch), …)`의 행 종류·줄 번호가 같다(0-based `DiffHunk`를 1-based 줄 번호로 바꾸는지 확인).
- [ ] **Step 2: 실패하는 테스트 작성** (`diff_screen_test.dart`, `FakeEditorDaemon`)
  - `added_and_removed_rows_have_sign_and_numbers`: 추가 행에 `+`와 새 번호, 삭제 행에 `−`와 옛 번호.
  - `binary_and_truncated_states`
  - `dirty_elsewhere_hides_diagnostics_and_shows_banner`: `doc.open`이 `dirty: true`를 주고 진단 1개를 흘려도 밑줄이 0개이고 띠가 보인다.
  - `disk_event_refetches_diff_once_after_debounce`: 100 ms 간격 `disk` 이벤트 3개 → 600 ms 뒤 `git.diff` 호출이 1번 더.
  - `close_sends_doc_close_and_disposes_highlighters`(가짜 `SyntaxHighlighter` 두 개): `doc.close` 1회, 두 강조기 모두 `dispose` 1회.
  - `diff_colors_use_plan4_tokens`: 추가 행 배경이 `KrillEditorColors.diffAdded`, 삭제 행 배경이 `KrillEditorColors.diffRemoved`다.
  - `renamed_event_refetches_with_new_path`: `emitDoc({kind: "renamed", new_path: …})` → 머리 경로가 바뀌고 다음 `git.diff`의 `file`이 새 경로다.
  - `scroll_requests_spans_only_for_latest_seq`(가짜 `SyntaxHighlighter`, 응답을 손으로 늦춤): 빠르게 세 번 스크롤해 `spans` 세 번이 나간 뒤 응답이 3·1·2 순으로 와도 3의 결과만 그려진다(계획 4 `SpanCache` 규칙을 모바일 화면에서 확인).
- [ ] **Step 3: 실패 확인** — `flutter test test/editor/mobile/inline_diff_test.dart test/editor/mobile/diff_screen_test.dart` → FAIL
- [ ] **Step 4: 구현** — 위 Interfaces대로. `MobileCodeView`는 행마다 `RichText` 하나로 그리고, 보이는 범위가 바뀔 때만 `SpanCache.request`를 부른다. `SpanCache`가 알리면(`notifyListeners`) 보이는 행만 다시 그린다.
- [ ] **Step 5: 통과 확인** — 같은 명령 → PASS
- [ ] **Step 6: 기기 강조 측정** — `integration_test/mobile_highlight_test.dart`: 10k 픽스처(Task 1과 같은 파일)로 `rustSyntaxHighlighter` 생성 시간, 화면 한 장(60줄) `spans` 시간 p95, 한 글자 `edit`(동기) + `spans` p95를 잰다. 통과 조건: 생성 300 ms 이하, `spans` p95 4 ms 이하, `edit+spans` p95 8 ms 이하. Android 에뮬레이터(또는 무선 디버깅으로 붙은 사용자 폰)에서 `flutter test integration_test/mobile_highlight_test.dart -d <기기> --profile`. 넘으면 실패가 아니라 수치를 보고하고, 사용자에게 모바일에서 강조를 끌지 묻는다.
- [ ] **Step 7: 커밋** — `feat(app): 모바일 한 줄 diff 화면과 코드 줄 보기`

---

### Task 5: 문서 열기·실시간 읽기 전용 보기·임대 표시

**Files:**
- Create: `app/lib/editor/mobile/mobile_doc.dart`, `app/lib/editor/mobile/file_screen.dart`, `app/lib/editor/mobile/lease_banner.dart`, `app/test/editor/mobile/file_screen_test.dart`
- Modify: `app/lib/editor/mobile/diff_screen.dart`(직접 열던 `EditorDocument`를 `MobileDoc`으로), l10n 두 파일

**Interfaces:**
- Consumes: 계획 4 `EditorDocument`(생성자 인자 `autoLease`(기본 `true`, 계획 4 Task 4), 필드 `path`, `version`, `leaseHolder`, `you`, `leasedByMe`, `dirty`, `diskHash`, `readOnly`, `readOnlyReason`, `diskState`, `failure`, `controller`, `highlighter`; 메서드 `open()`, `close()`, `applyEvent(DocEvent)`, 재연결 처리), 계획 4 `MachineState.docEvents`·`MachineEditorRpc`, `rustSyntaxHighlighter`, 계약 2 `doc.open`·`doc.close`, `Doc` 이벤트, 오류 `fs_too_large`·`fs_binary`·`fs_forbidden`, GUI 계획 6 앱 생명주기(`Fleet.pause`·`resume`)
- Produces:
  - 모바일은 계획 4 `EditorDocument`를 `autoLease: false`로만 연다. 임대를 잡지 않은 문서는 `leasedByMe == false`이고, 모바일은 이 상태에서 편집 입력을 열지 않는다(`MobileCodeView`는 읽기 전용). `EditorDocument` 파일은 고치지 않는다.
  - `class MobileDoc extends ChangeNotifier` — `static Future<MobileDoc> open(MachineState m, String path)`: `EditorDocument(path: path, rpc: MachineEditorRpc(m), syntax: rustSyntaxHighlighter, autoLease: false)`를 만들고 `open()`한다. `EditorDocument get doc`, `bool get connected`, `bool get deletedOnDisk`(`doc.diskState == DiskState.deletedOnDisk`), `Future<void> close()`(한 번만 `doc.close()`). `Doc` 이벤트는 `EditorDocument`가 `EditorRpc.docEvents`(= `MachineState.docEvents`)에서 받아 `applyEvent`로 적용한다(계획 4). `MobileDoc`은 이벤트를 다시 넘기지 않고(두 번 적용 금지) `EditorDocument`의 알림만 듣는다. `Doc` 이벤트 해석(`changes: None`이면 `doc.open` 재동기화, `disk_hash: None`이면 삭제, `renamed`면 `path` 교체)은 모두 `applyEvent`가 하고 모바일은 다시 구현하지 않는다. 앱이 `paused`가 되면 아무것도 보내지 않는다(연결이 닫히면 데몬이 문서를 닫고 임대를 푼다). 다시 붙으면 `doc.open`은 `EditorDocument`의 재연결 처리(계획 4 Task 4, `reconnected`)가 한 번 부르고, `MobileDoc`은 그 재동기화가 끝난 뒤 `onReopened(int version, Holder? lease)`를 알린다(Task 8이 씀). `MobileDoc`은 `doc.open`을 따로 부르지 않는다.
  - `LeaseBanner` — `leaseHolder != null && !leasedByMe`면 `editor_m_lease_other` "{device}에서 편집 중이에요". 같은 기기 이름이라도 `conn`이 다르면 남의 임대다(`Holder` 전체 비교). 편집 갈래에서는 오른쪽에 "여기서 편집" 버튼 자리(`onTakeover`, Task 8이 연결)를 둔다.
  - `FileScreen({machineId, root, path, origin, int? initialLine})` — `MobileCodeView`로 전체 파일을 읽기 전용으로 보인다. 텍스트는 `doc.controller`의 값을 읽는다. `Doc` `changed` 이벤트는 `applyEvent`가 컨트롤러와 `highlighter.edit`(변경 묶음 한 번)에 적용하므로, 화면은 `EditorDocument`가 알릴 때 다시 그리기만 한다.
- 화면 상태:
  - 연 직후 `readOnlyReason == tooLarge` → `editor_m_too_large` "파일이 커서 읽기 전용으로 열었어요".
  - `failure == binary` → "바이너리 파일은 열 수 없어요", `failure == forbidden` → `editor_m_forbidden` "이 폴더 밖의 파일은 열 수 없어요".
  - `deletedOnDisk`(`Doc` `disk`이고 `disk_hash == null`) → `editor_m_deleted_on_disk` "디스크에서 파일이 지워졌어요" 띠.
  - `renamed` → 제목·경로를 `new_path`로 바꾼다.
  - 연결이 끊기면 GUI 계획 6의 connection-line을 화면 위에 보인다.
  - 검토 전용 갈래: 아래에 `editor_m_review_only` "폰에서는 읽기만 해요" 한 줄, 편집 버튼 없음.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `mobile_doc_opens_without_lease`: `lease: null`인 문서를 `MobileDoc.open`으로 열면 `doc.lease`가 0회이고 `leasedByMe`가 거짓이다(계획 4 `open_without_auto_lease_never_leases`가 `EditorDocument` 쪽을 고정한다).
  - `live_changes_from_other_device_appear`: 데스크톱 임대 상태에서 `emitDoc({kind: "changed", version: 4, changes: [...]})` → 해당 줄 텍스트가 바뀌고 `doc.version == 4`이며, 가짜 `SyntaxHighlighter.edit`가 그 `changes` 그대로 정확히 1번 불린다(두 번 적용 없음).
  - `changed_without_changes_resyncs_view`: `emitDoc({kind: "changed", changes: null})` → `doc.open` 1회, 화면이 새 텍스트를 보인다.
  - `lease_banner_names_other_device`: `lease: {conn: "3", device: "MacBook"}`, `you: {conn: "9", device: "iPhone"}` → "MacBook에서 편집 중이에요".
  - `same_device_name_other_conn_shows_banner`: `lease: {conn: "3", device: "iPhone"}`, `you: {conn: "9", device: "iPhone"}` → 띠가 보인다.
  - `too_large_and_binary_and_forbidden_states`
  - `disk_deleted_shows_banner`: `emitDoc({kind: "disk", disk_hash: null, changes: null})` → 띠가 보이고 텍스트는 그대로다.
  - `renamed_event_updates_title`
  - `pause_sends_nothing_resume_reopens`: `paused` 뒤 `calls` 증가 0, `emitReconnected()` 뒤 `doc.open` 정확히 1번, `doc.lease` 0번.
  - `close_sends_doc_close_once`: 뒤로 가기와 dispose가 겹쳐도 `doc.close`는 1번이고 문서 강조기 `dispose`도 1번.
  - `review_only_never_sends_mutations`: 검토 전용 빌드 설정으로, `doc.open`이 `lease: null`(빈 임대)을 돌려주는 문서에서 Task 3–7 흐름(목록 → diff → 파일 보기 → 메모 보내기)을 지나도 `calls`에 `doc.lease`·`doc.change`·`doc.save`·`doc.revert`·`fs.write`가 없다. 편집 갈래에서는 Task 8 뒤에 이 테스트를 "사용자가 편집을 누르기 전까지"로 범위를 좁혀 유지한다.
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/mobile/file_screen_test.dart` → FAIL
- [ ] **Step 3: 구현** — `EditorDocument`는 고치지 않는다. `MobileDoc`은 `EditorDocument`를 만들고 이벤트 구독과 생명주기만 더한다. 그 밖의 모바일 전용 상태를 `EditorDocument`에 넣지 않는다.
- [ ] **Step 4: 통과 확인** — 같은 명령, 계획 4의 `test/editor/` 전체, Task 4 테스트 → PASS
- [ ] **Step 5: 커밋** — `feat(app): 모바일 파일 보기와 편집 임대 표시`

---

### Task 6: 진단 표시

진단 저장은 계약 4의 Rust `Diagnostics`가 하고, 그것을 감싸 화면에 알리는 Dart 래퍼는 계획 5가 만든 `app/lib/editor/diagnostics.dart`를 그대로 쓴다(계약 5). 이 태스크는 저장소를 만들지 않는다. `Lsp` 이벤트를 래퍼에 넣는 연결, 모바일 줄 보기의 밑줄 계산, 칩·시트만 만든다.

**Files:**
- Create: `app/lib/editor/mobile/diagnostics_feed.dart`, `app/lib/editor/mobile/diagnostics_sheet.dart`, `app/test/editor/mobile/diagnostics_feed_test.dart`, `app/test/editor/mobile/diagnostics_view_test.dart`
- Modify: `app/lib/editor/mobile/code_view.dart`(밑줄과 거터 표시), `diff_screen.dart`·`file_screen.dart`(칩), `mobile_doc.dart`(변경 묶음을 `shift`로 넘김), l10n 두 파일

**Interfaces:**
- Consumes:
  - 계약 2 `Lsp` 이벤트 `{ lang, root, method, params, token }`(계획 4 `MachineState.rawEvents`에서 `type == "lsp"`) 중 `method == "textDocument/publishDiagnostics"`이고 `token == null`인 것만. `token`이 있는 이벤트(서버발 요청)는 무시한다(모바일은 원인 요청을 보내지 않으므로 오지 않아야 한다).
  - 계획 5 Task 3 래퍼 `EditorDiagnostics`(`app/lib/editor/diagnostics.dart`, Rust `Diagnostics`를 감싸고 바뀌면 알림): `onLspEvent(JsonObject event)`(`publishDiagnostics`이고 `token`이 없을 때만 Rust `applyPublish`), `forPath(path) -> List<fx.Diagnostic>`(시작 위치·심각도 순), `countsFor(path) -> ({int errors, int warnings})`, `shift(path, List<Change>)`, `remove(path)`, `lastChangedPath`. 같은 파일의 `underlinesForLine(all, line, lineText) -> List<UnderlineRange>`와 `UnderlineRange { start, end, severity }`. frb `Diagnostic { range, severity /* "error"|"warning"|"information"|"hint" */, message, source, code, tags, rawJson }`. URI → 경로 변환, 빈 목록, 버전, 파일당 1,000개 상한은 Rust가 한다.
- Produces:
  - `class MobileDiagnosticsFeed` — `MobileDiagnosticsFeed({required Stream<JsonObject> rawEvents, required void Function(JsonObject event) onLspEvent})`. `rawEvents` 중 `type == "lsp"`이고 위 조건에 맞는 이벤트를 그대로 `onLspEvent`에 넘긴다(앱에서는 `EditorDiagnostics.onLspEvent`). `dispose()`로 구독을 끊는다. 머신마다 하나이고 편집기 화면을 처음 열 때 만든다. 데스크톱은 계획 5 `LspEventRouter`가 같은 일을 하지만 그것은 `LspClient`·서버 요청 처리까지 묶여 있어 모바일은 이 작은 구독만 둔다(같은 앱에서 둘을 함께 만들지 않는다).
  - 칩 숫자는 `EditorDiagnostics.countsFor(path)`, 줄 밑줄은 `underlinesForLine`(계획 5)을 그대로 쓴다. 모바일 전용 계산 함수를 만들지 않는다.
  - `MobileDoc`의 `shift` 연결: `MobileDoc.open`에 인자 `{DiagnosticsShift? shift}`(`typedef DiagnosticsShift = void Function(String path, List<Change> changes)`, 앱에서는 `EditorDiagnostics.shift`)를 더한다. 다른 기기의 `Doc` `changed`(`changes != null`)와 Task 8의 자기 편집 묶음(`doc.change`로 보낸 것과 같은 `List<Change>`)을 `shift(path, changes)`에 한 번씩 넘긴다. 데스크톱의 `EditorDiagnostics.attach(IntelDocument)`는 모바일에서 부르지 않는다(같은 변경을 두 번 옮기지 않게). 화면이 문서를 닫을 때 `remove(path)`를 부른다.
- 표시:
  - 밑줄: 오류는 `color.feedback.error`, 경고는 `color.feedback.warning`, 정보·힌트는 `color.text.muted`. 거터에 같은 색 아이콘(오류 ✕ 원, 경고 삼각형 — DESIGN.md 기호 규칙). diff 화면에서는 새 줄(추가·문맥) 행에만 밑줄을 그린다(진단은 버퍼 기준이고 삭제 줄은 버퍼에 없다).
  - 머리 칩: `editor_m_diag_chip` "오류 {e} · 경고 {w}"(둘 다 0이면 숨김). 누르면 시트: 심각도 아이콘 · `줄:열` · 메시지(최대 3줄) · source. 행을 누르면 그 줄로 스크롤하고 시트를 닫으며 포커스는 칩으로 돌아간다.
  - 거터 아이콘을 누르면 그 줄 진단만 시트로 보인다(메모 보내기 거터 탭과 겹치지 않게 아이콘 영역 48×48을 따로 둔다).
  - 래퍼가 바뀌었다고 알리면 그 경로를 보는 화면만 다시 그린다.

- [ ] **Step 1: 실패하는 테스트 작성** (`diagnostics_feed_test.dart`, 순수 Dart. `onLspEvent`는 받은 이벤트를 기록하는 함수)
  - `feeds_diagnostics_events_verbatim`: `emitLsp({method: "textDocument/publishDiagnostics", params: {...}})` → `onLspEvent`가 그 이벤트 그대로 1번 불린다.
  - `ignores_other_methods_and_server_requests`: `window/logMessage`와 `token`이 있는 이벤트는 넘기지 않는다.
  - `shift_applied_once_per_change`(`FakeEditorDaemon`, 기록하는 `shift` 콜백): 다른 기기 `changed` 이벤트 1개 → `shift` 1번(그 `changes` 그대로). `shift: null`로 연 `MobileDoc`에서는 0번이다.
- [ ] **Step 2: 실패하는 테스트 작성** (`diagnostics_view_test.dart`. 진단은 계획 5 래퍼에 Rust `Diagnostics`를 붙여 넣는다. 브리지 라이브러리를 찾지 못하는 환경에서는 계획 4 Task 5 `real_highlighter_colors_rust_fn`과 같은 방식으로 건너뛰고, 건너뛴 사실을 테스트 출력에 남긴다)
  - `chip_counts_and_hidden_when_zero`
  - `sheet_row_scrolls_to_line_and_returns_focus_to_chip`
  - `underline_colors_by_severity`
  - `diff_underlines_only_on_new_side_rows`
- [ ] **Step 3: 실패 확인** — `flutter test test/editor/mobile/diagnostics_feed_test.dart test/editor/mobile/diagnostics_view_test.dart` → FAIL
- [ ] **Step 4: 구현** — 위 Interfaces대로. Dart에서 LSP 진단 JSON을 해석하지 않는다(계약 4).
- [ ] **Step 5: 통과 확인** — 같은 명령과 계획 5의 진단 래퍼 테스트 → PASS
- [ ] **Step 6: 커밋** — `feat(app): 모바일 진단 표시`

---

### Task 7: 줄 메모를 에이전트 터미널로 보내기

**Files:**
- Create: `app/lib/editor/mobile/line_comment_sheet.dart`, `app/test/editor/mobile/line_comment_test.dart`
- Modify: `diff_screen.dart`·`file_screen.dart`(거터 탭 → 시트), GUI 계획 6 작성 시트의 전송 코드(아래 함수로 꺼냄), l10n 두 파일

**Interfaces:**
- Consumes:
  - 계획 4 Task 10의 `LineComment { String relPath /* git.status root 기준 상대 경로 */; int startLine, endLine /* 1-based, 작업 트리 줄 */; String body; }`와 `String formatLineComment(LineComment c)`(orca 형식 `File / Line(s) / User comment`, 줄바꿈 escape 포함). 모바일은 한 번에 메모 하나를 보내므로 `formatLineComments`는 쓰지 않는다.
  - GUI 계획 6 Task 5 작성 시트의 "붙여넣기 후 Enter" 전송. 함수 이름이 없으면 이 태스크가 `app/lib/mobile/paste_send.dart`의 `Future<void> sendPasteThenEnter(Session s, int termId, String text)`로 꺼내고 작성 시트도 이것을 쓰게 바꾼다(브래킷 붙여넣기 `ESC[200~ … ESC[201~` 뒤 `\r`, 기존 작성 시트와 같은 바이트).
  - `Fleet`의 같은 머신·같은 space 세션 목록.
- Produces:
  - `sealed class CommentAnchor`: `WorkTreeLines(int start, int end)`(작업 트리 줄, 1-based) | `RemovedLines(int oldStart, int oldEnd, int anchorLine, List<String> removed)`(삭제 줄의 옛 번호, 붙일 작업 트리 줄, 삭제된 줄 텍스트)
  - `LineComment commentFor(String relPath, CommentAnchor a, String text)` — 계획 4 `LineComment` 모양을 바꾸지 않고 옛/새 쪽 차이를 표현한다.
    - `WorkTreeLines`: `LineComment(relPath, start, end, text)`. 데스크톱과 같다.
    - `RemovedLines`: `startLine == endLine == anchorLine`이고 `body`는 `"Removed lines (old <oldStart>-<oldEnd>):\n" + removed.join("\n") + "\n\n" + text`다(한 줄이면 `(old <n>)`). 계획 4가 `Line`을 작업 트리 줄로 정했으므로 옛 번호를 `Line`에 넣지 않는다. 에이전트는 `Line`으로 지금 파일의 위치를 찾고, 본문 첫 부분으로 무엇이 지워졌는지 본다.
    - `anchorLine`은 삭제 구간 바로 뒤 행의 새 줄 번호다. 삭제 구간이 파일 끝이면 마지막 새 줄 번호, 새 파일이 비었으면 1이다.
  - `LineCommentSheet({required String relPath, required CommentAnchor anchor, required List<SessionRef> targets, required SessionRef defaultTarget})`
- 동작:
  - diff·파일 보기에서 줄 번호 거터를 누르면 그 줄로 시트를 연다. 삭제 줄이면 `RemovedLines`, 그 밖에는 `WorkTreeLines`.
  - 시트: 제목 `editor_m_comment_title` "메모 보내기", 대상 줄 미리보기(코드 글꼴, 최대 3줄), 범위 조절 "위로 한 줄"·"아래로 한 줄"(같은 종류 안에서만: 삭제 줄은 이어진 삭제 줄끼리, 그 밖은 작업 트리 줄끼리, 최대 50줄), 받는 터미널 선택(같은 space의 에이전트 터미널, `agent != null`, 기본은 들어온 세션), 입력칸(placeholder `editor_m_comment_hint` "에이전트에게 남길 메모"), 보내기 버튼.
  - 입력이 비었거나 받는 터미널이 끝났으면(`state != running`) 보내기 disabled.
  - 보내기 성공 → 시트 닫기, 토스트 `editor_m_comment_sent` "메모를 보냈어요", 포커스는 누른 거터 줄로. 실패 → 입력 유지, 칸 아래 `editor_m_comment_failed` "보내지 못했어요. 다시 시도해 주세요".
  - 받는 터미널이 `blocked`(응답 카드 대기)이면 보내기 전에 `editor_m_comment_blocked` "이 에이전트가 응답을 기다리고 있어요. 그래도 보낼까요?" 확인.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `gutter_tap_on_worktree_line_uses_its_number`: 추가 줄(새 12번) 탭 → `commentFor` 결과가 `startLine == endLine == 12`, `body`가 입력 그대로.
  - `removed_line_comment_anchors_to_worktree_line`: 옛 10–11번이 지워지고 다음 행이 새 10번일 때 삭제 줄 탭 후 범위를 한 줄 넓히면 `startLine == endLine == 10`, `body`가 `"Removed lines (old 10-11):\n<옛 10번>\n<옛 11번>\n\n<입력>"`.
  - `removed_at_end_of_file_anchors_to_last_line`
  - `range_extends_within_kind_max_50`: 삭제 줄에서 넓혀도 작업 트리 줄로 넘어가지 않고, 50줄에서 멈춘다.
  - `send_uses_paste_then_enter_with_formatted_text`: `FakeEditorDaemon`의 `send` 바이트를 base64 풀어 `"\x1b[200~" + formatLineComment(시트가 만든 LineComment) + "\x1b[201~"` 다음 `"\r"`.
  - `default_target_is_origin_and_only_same_space_agents_listed`
  - `send_disabled_when_empty_or_target_exited`
  - `blocked_target_asks_before_sending`
  - `failure_keeps_text_and_shows_error`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/mobile/line_comment_test.dart` → FAIL
- [ ] **Step 3: 구현** — 위 Interfaces대로. GUI 계획 6 작성 시트 테스트(`compose_sheet_sends_paste_then_enter`)가 계속 통과해야 한다.
- [ ] **Step 4: 통과 확인** — 같은 명령과 `flutter test test/mobile/terminal_test.dart` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 모바일 줄 메모를 에이전트 터미널로 보내기`

---

### Task 8: 간단한 편집·저장·충돌·"여기서 편집" *(편집 갈래만)*

**Files:**
- Create: `app/lib/editor/mobile/edit_view.dart`, `app/lib/editor/mobile/save_flow.dart`, `app/lib/editor/mobile/takeover.dart`, `app/test/editor/mobile/edit_android_test.dart`, `app/test/editor/mobile/edit_ios_test.dart`
- Modify: `file_screen.dart`(편집 버튼·저장 버튼·나가기 확인), `diff_screen.dart`(행 길게 누르기 → 그 줄에서 편집), `lease_banner.dart`(`onTakeover` 연결), l10n 두 파일

**Interfaces:**
- Consumes: 계획 4 `EditorDocument`의 `takeLease()`(`doc.lease`), 편집 묶음 전송(`lastEditBatch` → `doc.change` 한 번 + `highlighter.edit` 한 번), `save()`·`saveOverwrite(conflict)`·`revert()`, `leasedByMe`, `applyEvent`의 `lease` 처리(조합 지우기·보류 편집 버리기), 재연결 처리; 계획 4 Task 9 `sealed class SaveResult`(`Saved` | `SaveConflict(diskText, diskHash)` | `SaveFailed(code)`); 계획 4 `lineDiff`; 계획 4 Task 5 `SpanCache`·`editorSpanBuilder`; Task 2 패치된 re_editor; Task 4 `rowsFromLineDiff`; Task 5 `MobileDoc.onReopened`; Task 6 `DiagnosticsShift`
- Produces:
  - `EditView({required MobileDoc doc, int? initialLine})` — re_editor `CodeEditor` + `doc.doc.controller`, 조합 밑줄 켬, 줄 번호 거터, 강조는 `editorSpanBuilder(doc: doc.doc, cache: 문서 강조기의 SpanCache, …)`, 진단 밑줄은 그 `extra`로 넣는다. 키보드가 올라오면 커서 줄이 보이게 스크롤. `doc.doc.leasedByMe`가 거짓이 되는 순간 입력 연결을 닫고 `FileScreen`으로 돌아간다.
  - `Future<MobileSaveOutcome> saveFlow(BuildContext ctx, MobileDoc doc)`; `enum MobileSaveOutcome { saved, keptLocal, tookDisk, overwrote }`(계획 4의 `SaveResult`와 이름을 나눈다)
  - `Future<bool> confirmTakeover(BuildContext ctx, String device)`
- 동작:
  - 들어가기: `FileScreen`의 "편집" 버튼(연필, 48×48). 모바일이 `doc.lease`를 보내는 곳은 이 버튼, `confirmTakeover`, 다시 연결 세 곳뿐이다. 임대가 비어 있으면 바로 `takeLease()`. 다른 기기가 갖고 있으면 `confirmTakeover`: 제목 `editor_m_takeover_title` "여기서 편집할까요?", 본문 `editor_m_takeover_body` "{device}의 편집을 가져와요. 저장하지 않은 내용도 함께 가져와요", [가져오기] [취소]. 가져오면 `takeLease()`가 `doc.lease` 응답의 `text`·`version`·`you`로 문서를 바꾸고, `leasedByMe`가 참이 된 뒤 `EditView`로 간다.
  - `readOnlyReason == tooLarge`(상한 초과) 문서는 편집 버튼을 두지 않는다.
  - 편집 중 머리: 저장(dirty일 때만 활성), ⋯(변경 버리기 = `doc.revert` 확인 시트, 편집 끝내기). 연결이 끊긴 동안은 입력을 막고(`readOnly` 전환) connection-line을 보인다.
  - 자기 편집: 한 사용자 편집은 계획 4 규칙대로 `doc.change` 한 번과 `highlighter.edit` 한 번이고, 같은 `List<Change>`를 Task 6 `shift`에 한 번 넘긴다.
  - 저장: `doc.doc.save()`(`doc.save { base_hash: None }`). `Saved` → 토스트 `editor_m_saved` "저장했어요". `SaveConflict` → 충돌 시트 `editor_m_conflict_title` "디스크의 파일이 바뀌었어요":
    - [비교하기]: `SaveConflict.diskText`(계획 4 `save()`가 `fs.read`로 이미 읽음)와 현재 버퍼를 `lineDiff`(줄 목록)로 비교하고 Task 4 `rowsFromLineDiff`로 한 줄 diff 시트에 보인다(읽기 전용). 지워진 파일(`diskHash == null`)이면 모든 줄이 추가 줄이다.
    - [디스크 버전 쓰기]: `doc.doc.revert()`(`doc.revert`) → `tookDisk`.
    - [내 내용으로 덮어쓰기]: 확인 뒤 `doc.doc.saveOverwrite(conflict)` → `overwrote`. 이것은 `doc.save { base_hash: Some(conflict.diskHash) }` 한 번이다(지워진 파일이면 `None`으로 다시 만든다, 계획 4 Task 9). 모바일은 충돌 화면에서 텍스트를 고치지 않으므로 `text` 인자를 넘기지 않는다. 그 사이 또 바뀌었으면 새 `SaveConflict`가 오고 시트를 새 디스크 내용으로 다시 보인다. `fs.write`는 쓰지 않는다. 조용히 덮어쓰는 경로는 없다(spec 실패 조건).
    - [닫기]: `keptLocal`, 버퍼는 dirty로 남는다.
  - 임대를 잃음(`Doc` `lease` 이벤트의 holder가 `you`와 다름): `EditorDocument.applyEvent`가 조합 글자를 지우고 보류 편집을 버리고 `leasedByMe`를 거짓으로 만든다. `EditView`는 입력 연결을 닫고 읽기 전용 `FileScreen`으로 돌아가며 토스트 `editor_m_lease_lost` "{device}에서 편집을 가져갔어요"를 띄운다. 응답을 기다리던 `doc.change`가 `doc_not_leased`면 `EditorDocument`가 다시 보내지 않는다.
  - `doc_version_mismatch`: `EditorDocument`가 다시 보내지 않고 `doc.open`으로 데몬 내용을 다시 받는다(계획 4 Task 4). 모바일은 `editor_m_changed_while_away` "다른 기기에서 바뀌어서 다시 불러왔어요" 토스트를 띄운다.
  - 다시 연결(`onReopened(version, lease)`): 재동기화한 `EditorDocument`가 이미 `leasedByMe`면(계획 4가 보류 편집을 보내려고 다시 임대함) 그대로 이어서 편집한다. 아니고 `lease == null`이며 `version`이 마지막으로 확인한 버전과 같으면 `takeLease()`로 이어서 편집한다. 그 밖에는 읽기 전용 `FileScreen`으로 돌아가 `editor_m_changed_while_away` 토스트를 띄운다.
  - 나가기(뒤로·Android 뒤로 가기)에서 dirty면 시트 `editor_m_leave_title` "저장하지 않은 변경이 있어요": [저장하고 나가기] [변경 버리기](`doc.revert` 뒤 `doc.close`) [계속 편집].

- [ ] **Step 1: 실패하는 테스트 작성** (`edit_android_test.dart`는 첫 줄에서 플랫폼을 Android로, `edit_ios_test.dart`는 iOS로 정하고 같은 테스트 이름을 둔다)
  - `free_lease_is_taken_without_prompt`
  - `held_lease_asks_then_takes_over_with_unsaved_text`: `doc.lease`가 준 미저장 텍스트가 편집기에 보인다.
  - `composing_hangul_sends_single_change_on_commit`: 모의 입력기로 "한" 조합 → 확정하면 데몬에 간 `doc.change`를 모두 적용한 결과 텍스트에 "한"이 한 번만, 자모가 남지 않는다(조합 중 변경은 계획 4 규칙대로 보내되 최종 버퍼가 맞아야 함).
  - `save_conflict_offers_compare_take_disk_overwrite`: `fs_conflict` → 버튼 4개, "덮어쓰기"가 `doc.save`에 `base_hash`를 충돌 때 읽은 디스크 해시로 보낸다. `fs.write`·`doc.revert`는 0회다.
  - `compare_uses_line_diff_rows`: [비교하기] 시트의 행이 `rowsFromLineDiff(lineDiff(디스크 줄, 버퍼 줄), …)`와 같다.
  - `overwrite_conflict_again_reopens_sheet`
  - `deleted_file_overwrite_recreates_with_no_base`: `SaveConflict("", null)` → "덮어쓰기"가 `doc.save { base_hash: null }` 한 번.
  - `lease_lost_mid_edit_switches_read_only`: 조합 중 `emitDoc({kind: "lease", holder: {conn: "3", device: "MacBook"}})` → 입력 연결 닫힘, 읽기 전용, 토스트, 대기 중 `doc.change` 재전송 없음.
  - `own_edit_shifts_diagnostics_once`: 한 글자 입력 → `doc.change` 1회, `shift` 1회(같은 `changes`).
  - `reconnect_reacquires_only_when_version_matches`: 같은 버전 → `doc.lease` 1번, 다른 버전 → `doc.lease` 0번 + 토스트. 두 경우 모두 `doc.open`은 1번(`EditorDocument` 재연결 처리)이다.
  - `disconnected_blocks_input`
  - `dirty_back_asks_save_discard_continue`
  - `read_only_large_file_has_no_edit_button`
- [ ] **Step 2: 실패 확인** — `flutter test test/editor/mobile/edit_android_test.dart test/editor/mobile/edit_ios_test.dart` → FAIL
- [ ] **Step 3: 구현** — 위 Interfaces대로. 변경 전송·버전 관리는 `EditorDocument`에 이미 있는 것을 쓰고 모바일에서 다시 만들지 않는다.
- [ ] **Step 4: 통과 확인** — 같은 명령, Task 5 `review_only_never_sends_mutations`(범위를 좁힌 형태), 전체 `flutter test` → PASS
- [ ] **Step 5: 커밋** — `feat(app): 모바일 간단 편집과 저장 충돌·편집 가져오기`

---

### Task 9: 실기 확인과 측정 기록

**Files:**
- Modify: `docs/krill/status.md`와 이 계획의 "관문 결과" 절
- Create: `docs/krill/editor-plan-7-ios.json`, `docs/krill/editor-plan-7-ios-release.json`

맥북에서는 iOS 시뮬레이터와 Android 에뮬레이터의 제품 앱으로 아래 1–4번을 확인했다. 검토 전용이므로 5–7번은 범위에서 제외했다. [iOS 동작과 근거](#맥북-ios-시뮬레이터-확인).

#### Android Release 제품 앱 확인

2026-12-11에 제품 커밋 `cf9cea7e`를 Flutter 3.50.1과 NDK 28.2.13676358로 arm64 Release APK로 빌드했다. Android 16(API 36) AVD `krill-api36`은 Google APIs arm64 이미지 리비전 7을 사용했다. 앞선 관문 시험은 Android 15 Google Play 이미지에서 진행했다. 제품 APK를 이 에뮬레이터에 설치하고 앱의 주소 붙여넣기로 격리 데몬에 페어링했다.

1. **변경 목록과 diff를 확인했다.** Chat에서 **View changes**를 누르자 소스 컨트롤에 `review.rs`의 변경 한 건이 나타났다. 10,000줄 파일의 diff에서 2번 줄 삭제·추가와 9,995줄 접힘을 확인했다.
2. **줄 메모 전송을 확인했다.** 추가된 2번 줄 번호를 눌러 전송하자 시험 에이전트 터미널의 표준 입력에 `File: review.rs`, `Line: 2`, `User comment: "Plan 7 Android line review"`가 들어왔다.
3. **진단을 확인했다.** 오류 1건, 경고 0건을 칩에 표시했고 2번 줄에 오류 아이콘과 밑줄을 그렸다. 진단 시트에 `Plan 7 Android diagnostic`과 위치 `2:7`이 나타났다.
4. **읽기 전용 보기와 임대를 확인했다.** 폰에서 파일을 열었을 때 데몬에 임대가 없었다. 데스크톱이 사용하는 로컬 RPC로 임대를 얻고 미저장 변경을 보내자 `Plan 7 Android Desktop is editing this file` 띠와 `live_desktop_revision`이 파일 보기에 나타났다. 파일 보기는 읽기 전용이었고 변경은 디스크에 쓰이지 않았다. diff로 돌아가니 미저장 변경 띠가 나타나고 진단 칩과 밑줄이 숨겨졌다.

#### Android 앱 메모리

같은 Release 앱 프로세스에서 `adb shell dumpsys meminfo dev.krill.app`의 TOTAL PSS를 화면마다 1.5초 간격으로 세 번 읽어 중앙값을 구했다. M1은 편집기 화면을 열기 전 Agents 목록이다. diff가 표시된 뒤 파일 보기를 열고, 파일 보기·diff·변경 목록을 닫아 Chat으로 돌아왔다. 이어 Chat을 닫고 M1으로 돌아왔다.

| 화면 | TOTAL PSS 표본 (KiB) | 중앙값 (MiB) | M1 대비 (MiB) | 판정 |
| --- | --- | ---: | ---: | --- |
| M1 Agents | 106369 / 109031 / 109019 | 106.46 | 0.00 | 기준값 |
| 변경 목록 열기 전 Chat | 113900 / 109777 / 109777 | 107.20 | +0.74 | 참고 |
| 10,000줄 파일 diff | 156370 / 156283 / 156283 | 152.62 | +46.16 | 통과(≤100 MiB) |
| 10,000줄 파일 보기 | 157328 / 157218 / 157214 | 153.53 | +47.07 | 통과(≤80 MiB) |
| 화면을 닫고 돌아온 Chat | 153956 / 153894 / 153871 | 150.29 | +43.82 | 참고 |
| Chat을 닫고 돌아온 M1 | 135203 / 135162 / 135161 | 131.99 | +25.53 | 실패(±5 MiB) |
| M1에서 추가 대기 | 135163 / 135093 / 135087 | 131.93 | +25.46 | 실패(±5 MiB) |

첫 측정에서 파일 보기와 diff를 닫은 뒤 시험 LSP가 `textDocument/didClose`를 한 번 받았다.

##### Android 화면 종료 후 반복 측정

같은 에뮬레이터와 Release APK에서 앱을 새로 실행한 뒤 M1을 기준으로 삼았다. 격리 데몬의 10,000줄 `review.rs` 파일 보기를 열고 diff로 돌아간 뒤 나머지 화면을 닫아 M1으로 돌아오는 흐름을 같은 프로세스에서 다섯 번 반복했다. 종료 후 M1을 확인하고 `adb shell dumpsys meminfo -d dev.krill.app`을 1.5초 간격으로 세 번 읽어 중앙값을 기록했다. 마지막 종료 후 약 120초 동안 화면 조작을 멈추고 같은 방법으로 다시 측정했다. Release 앱에서는 GC를 요청하지 않았다.

표의 단위는 KiB다. `Native Heap Alloc`은 할당량이며 `Graphics`와 `Code`는 `App Summary`의 값이다. `GL mtrack` 항목은 어느 표본에도 따로 나오지 않았다. `Code`와 매핑 항목은 집계 범위가 겹친다. `Unknown`에는 여러 영역이 포함될 수 있어 Dart 힙은 아래 Profile VM 서비스에서 직접 읽었다.

| 화면 | TOTAL PSS | Native Heap | Native Heap Alloc | Dalvik Heap | Dalvik Other | Unknown | Graphics | Code | .so mmap | .apk mmap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| M1 기준 | 100,966 | 30,171 | 42,893 | 6,584 | 993 | 12,870 | 0 | 35,908 | 4,345 | 21,612 |
| 첫 파일 보기 | 154,723 | 62,135 | 71,174 | 6,616 | 1,005 | 31,702 | 0 | 38,724 | 4,365 | 24,432 |
| 첫 diff | 154,781 | 62,087 | 70,444 | 6,596 | 1,011 | 31,702 | 0 | 38,772 | 4,482 | 24,432 |
| 1회 닫은 뒤 | 132,116 | 39,359 | 46,067 | 6,588 | 1,011 | 31,706 | 0 | 38,772 | 4,482 | 24,432 |
| 2회 닫은 뒤 | 130,468 | 39,491 | 45,634 | 6,592 | 1,011 | 29,914 | 0 | 38,772 | 4,481 | 24,432 |
| 3회 닫은 뒤 | 133,284 | 39,867 | 46,051 | 6,592 | 1,019 | 32,314 | 0 | 38,772 | 4,481 | 24,432 |
| 4회 닫은 뒤 | 133,564 | 40,131 | 46,406 | 6,592 | 1,019 | 32,314 | 0 | 38,800 | 4,481 | 24,460 |
| 5회 닫은 뒤 | 132,671 | 40,251 | 46,426 | 6,592 | 1,019 | 31,290 | 0 | 38,800 | 4,482 | 24,460 |
| 5회 닫고 120초 유휴 | 132,618 | 40,251 | 46,413 | 6,587 | 1,019 | 31,282 | 0 | 38,800 | 4,482 | 24,460 |

파일 보기와 diff의 TOTAL PSS는 M1보다 각각 52.50 MiB와 52.55 MiB 늘었다. 닫은 뒤 PSS는 127.41–130.43 MiB 사이에서 오르내렸고, 5회 종료 값은 1회보다 555 KiB 높았다. Native Heap PSS는 1회에서 5회까지 892 KiB 늘었으며, Native Heap 할당량은 회차마다 오르내렸다. 약 120초 유휴 뒤 TOTAL PSS는 129.51 MiB로 5회 종료 직후보다 53 KiB 줄었고, M1 기준보다 30.91 MiB 높아 ±5 MiB 기준은 여전히 미달이었다. 유휴 뒤 증가분은 주로 `Unknown`(+18,412 KiB), Native Heap PSS(+10,080 KiB), 코드(`Code` +2,892 KiB)에 남았다. 시험 LSP는 5회 모두 `didOpen`과 `didClose`를 한 건씩 받았다.

같은 에뮬레이터에서 제품 소스에 `doc.close` 응답과 Rust 강조기 해제를 기록하는 임시 로그를 넣어 arm64 Profile APK를 별도로 빌드했다. Profile에서도 같은 화면 흐름을 반복했다. Dart VM 서비스의 `getAllocationProfile(gc: true)`로 객체를 세고, 각 요청에서 old generation GC 횟수가 늘어난 것을 확인했다.

| Dart 클래스 | 첫 파일 보기 | 파일을 닫고 첫 diff로 돌아온 뒤 |
| --- | ---: | ---: |
| `EditorDocument`, `MobileDoc`, `_CodeLineEditingControllerImpl` | 각 1 | 각 1 |
| `HighlighterImpl`, `_RustSyntax`, `SpanCache` | 각 2 | 각 2 |
| `DiffScreen`, `_DiffScreenState`, `ChangesScreen`, `_ChangesScreenState` | 각 1 | 각 1 |
| `FileScreen`, `_FileScreenState` | 각 1 | 각 0 |
| `MobileCodeView`, `_MobileCodeViewState`, `MobileCodeController` | 각 2 | 각 1 |

위 클래스와 `MobileEditorRpc`, `MobileDiagnostics`를 포함해 확인한 22개 클래스의 인스턴스가 다섯 번 모두 종료 후 GC를 거쳐 각각 0개가 됐다. Dart VM이 보고한 힙 수치의 단위는 바이트다.

| 화면 | 살아 있는 Dart 힙 | Dart 힙 용량 | Dart가 참조하는 외부 메모리 |
| --- | ---: | ---: | ---: |
| M1 기준 | 15,390,672 | 18,350,080 | 1,248 |
| 첫 파일 보기 | 19,878,432 | 25,018,368 | 18,376 |
| 첫 diff | 19,012,512 | 26,591,232 | 14,696 |
| 1회 닫은 뒤 | 15,478,192 | 21,348,352 | 1,264 |
| 2회 닫은 뒤 | 15,483,824 | 25,825,280 | 1,264 |
| 3회 닫은 뒤 | 15,487,328 | 29,491,200 | 1,264 |
| 4회 닫은 뒤 | 15,487,440 | 23,900,160 | 1,264 |
| 5회 닫은 뒤 | 15,491,632 | 28,094,464 | 1,264 |

Profile에서는 매회 `doc.close` 응답 1건과 LSP `didClose` 1건을 확인했다. Rust 로그에서 회차마다 강조기 2개가 만들어졌고, 브리지가 두 강조기의 텍스트·구문 트리·쿼리를 해제한 뒤 핸들이 모두 소멸했다. 마지막 핸들 수는 매회 0이었다. 임시 계측은 시험용 APK에만 넣었다.

다섯 번 동안 종료 후 TOTAL PSS는 좁은 범위에 머물렀고, GC 뒤 살아 있는 Dart 힙은 1회에서 5회까지 13.13 KiB 늘었다. 관찰한 편집기 객체나 Rust 핸들이 누적되는 누수의 증거는 없었다. 처음 열 때 늘어난 뒤 남은 PSS는 할당자가 유지하는 페이지와 코드 매핑이 남는 현상에 부합한다. `Unknown`에 남은 페이지의 개별 소유자는 식별하지 못했다.

#### iOS 앱 메모리

Debug 제품 앱의 Runner 프로세스에서 각 화면마다 0.2초 간격으로 3회 측정한 중앙값이다. 변경 목록을 열기 전 Chat을 기준으로 증가량을 계산했다. 화면을 닫고 2초 뒤 Chat에서 다시 측정했다.

| 화면 | RSS (MiB) | RSS 증감 (MiB) | 물리 메모리 (MiB) | 물리 메모리 증감 (MiB) |
| --- | ---: | ---: | ---: | ---: |
| 연결 직후 빈 Agents | 592.81 | +52.06 | 185.13 | −22.52 |
| 변경 목록 열기 전 Chat | 540.75 | 0.00 | 207.64 | 0.00 |
| 10,000줄 파일 diff | 590.03 | +49.28 | 228.61 | +20.97 |
| 10,000줄 파일 보기 | 623.45 | +82.70 | 265.10 | +57.45 |
| 화면을 닫고 돌아온 Chat | 621.67 | +80.92 | 240.96 | +33.31 |

이 값은 동작 확인 중에 수집했다. 1만 줄 파일 보기와 diff의 메모리 기준은 Release 앱의 재측정에 적용했다. [iOS Release 메모리 재측정](../../krill/status.md#ios-release-메모리-재측정).

- [x] **Step 1: 빌드.** 에뮬레이터용 arm64 Release APK를 `flutter build apk --release --split-per-abi --target-platform android-arm64`로 만들고 `adb`로 설치했다. iOS는 시뮬레이터 빌드를 사용했다. 양쪽 실기 설치와 Android 테일넷 APK 배포는 이번 확인 범위에서 제외했다.
- [x] **Step 2: 메모리 기록.** Android Release에서 파일 보기와 diff는 각각 80 MiB와 100 MiB 기준을 통과했다. 다섯 번 닫은 뒤 PSS는 일정 범위에 머물렀고 2분 유휴 후에도 초기 M1의 ±5 MiB 이내로 돌아오지 않았다. Profile에서 확인한 Dart 편집기 객체와 Rust 강조기 핸들은 매회 0개가 됐다. [Android 측정표](#android-화면-종료-후-반복-측정).
- [x] **Step 3: 검토 흐름 확인.** iOS 시뮬레이터와 Android 에뮬레이터에서 아래 1–4번을 통과했다. 검토 전용 갈래에 따라 5–7번은 제외했다.
  1. M2 ⋯ "변경 보기" → 변경 목록 → 파일 diff
  2. diff 줄 번호를 눌러 메모를 보내고, 받은 에이전트 터미널(M3)에 `File / Line / User comment` 형식으로 들어간 것 확인
  3. 오류가 있는 파일에서 진단 칩·밑줄·시트
  4. 데스크톱에서 같은 파일을 편집하는 동안 폰의 파일 보기에 실시간으로 반영되고 "MacBook에서 편집 중이에요" 띠
  5. 폰에서 "여기서 편집" → 데스크톱의 미저장 내용이 이어짐 → 폰 키보드로 한글 한 줄 입력 → 저장
  6. 에이전트(또는 데스크톱)가 디스크 파일을 바꾼 뒤 폰에서 저장 → 충돌 시트 → 비교하기
  7. 편집 중 앱을 백그라운드로 보냈다가 돌아오기 → 이어서 편집
- [x] **Step 4: 기록.** 동작 확인과 메모리 결과, Android의 반복 측정 및 해제 확인 결과를 위에 기록했다.
- [x] **Step 5: 커밋.** `docs(editor): 계획 7 Android 확인과 메모리 측정 기록`, `docs(editor): Android 편집기 종료 후 메모리 재측정 기록`

---

## 개요 반영 결과

초안 끝 메모 일곱 개가 개요에 어떻게 반영됐고 이 계획에서 무엇을 바꿨는지 적는다. 번호는 개요의 "(7-N)"과 같다.

1. **자기 임대 판별(7-1):** 개요 계약 2가 `doc.open`·`doc.lease`에 `you: Holder`를 더하고 `Holder` 전체 비교로 판별하게 했다. 이 계획은 `EditorDocument.leasedByMe`만 쓴다. `LeaseBanner`, 편집 진입, 임대 잃음, 재연결 판단이 모두 이 값을 본다. 같은 기기 이름에 다른 `conn`이면 남의 임대다(Task 5 `same_device_name_other_conn_shows_banner`).
2. **계획 4 이름(7-2):** 계획 4 "다른 계획에 내는 이름" 표로 바꿨다.
   - diff 해석: 자체 `parseUnifiedDiff`·`DiffHunk`·`DiffLine`을 없애고 계획 4 `parseUnifiedDiff` → `PatchHunk`/`PatchLine`을 쓴다. `reconstructOld`·`rowsFromPatch`는 `PatchHunk`를 받는다(Task 4).
   - 두 텍스트 비교: 충돌 [비교하기]는 계획 4 `lineDiff` → `DiffHunk { aStart, aLen, bStart, bLen }`(0-based)과 새 `rowsFromLineDiff`로 그린다(Task 4, 8).
   - 줄 메모: `LineComment { relPath, startLine, endLine, body }`·`formatLineComment`를 쓴다. 계획 4 모양에는 옛/새 쪽 필드가 없고 `Line`은 작업 트리 줄이다. 그래서 삭제 줄 메모는 모양을 바꾸지 않고, `startLine == endLine ==` 삭제 구간 바로 뒤의 작업 트리 줄로 두고, `body` 앞에 `Removed lines (old a-b):`와 지워진 줄 텍스트를 붙여 표현한다(Task 7 `CommentAnchor`·`commentFor`).
   - 색: 모바일 전용 diff 색 토큰을 만들지 않고 `KrillEditorColors.diffAdded`·`diffRemoved`를 쓴다(Task 4).
   - 이벤트: `Doc` 이벤트는 `MachineState.docEvents`, `Lsp` 이벤트는 `MachineState.rawEvents`에서 받는다. `Doc` 적용은 `EditorDocument.applyEvent` 한 곳이고 모바일은 다시 구현하지 않는다(Task 5).
   - 강조: 자체 `SpanSource`를 없애고 계획 4 `SyntaxHighlighter`·`SpanCache`·`rustSyntaxHighlighter`·`editorSpanBuilder`를 쓴다(Task 4, 8).
   - 저장: 자체 `enum SaveResult`는 계획 4의 `sealed class SaveResult`와 이름이 겹쳐 `MobileSaveOutcome`으로 바꿨다(Task 8).
3. **진단(7-3):** 자체 `Diagnostic`·`DiagnosticsStore`·`app/test/editor/diagnostics_test.dart`를 없앴다. 저장은 계약 4 Rust `Diagnostics`가 하고, Dart 래퍼는 계획 5의 `EditorDiagnostics`(`onLspEvent`, `forPath`, `countsFor`, `shift`, `remove`)와 `underlinesForLine`을 재사용한다. 모바일은 `Lsp` 이벤트를 래퍼에 넣는 `MobileDiagnosticsFeed`만 만든다(Task 6). 선행 계획에 5를 더했다(Global Constraints).
4. **`doc.open`은 임대를 잡지 않음(7-4):** 계약 2대로다. 계획 4 `EditorDocument.open()`은 빈 임대를 `doc.lease`로 가져오므로, 계획 4 Task 4가 둔 생성자 인자 `autoLease`(기본 `true`)를 모바일은 `false`로 쓴다(Task 5). 검토 전용 갈래의 `review_only_never_sends_mutations` 전제가 이것으로 유지된다.
5. **강제 저장(7-5):** "내 내용으로 덮어쓰기"는 `EditorDocument.saveOverwrite(conflict)`, 곧 `doc.save { base_hash: Some(충돌 때 읽은 디스크 해시) }` 한 번이다. `fs.write` 우회와 그 뒤 `disk_hash`·`dirty` 갱신 문제가 함께 없어졌다(Task 8, Global Constraints).
6. **`Doc` 이벤트 의미(7-6):** `kind: "disk"`·`disk_hash: None`은 삭제(`DiskState.deletedOnDisk` → 띠), `changes: None`은 `doc.open` 재동기화, `renamed`는 `new_path`로 제목·경로·diff 대상을 바꾼다. 셋 다 `applyEvent`가 문서 상태를 바꾸고 모바일 화면은 그 결과만 그린다(Task 4, 5 테스트 추가).
7. **`Highlighter`(7-7):** `edit(List<Change>, version)`는 동기이고 한 편집에 한 번, `spans(seq, …)`는 마지막 `seq` 응답만 적용, 화면을 닫을 때 강조기마다 `dispose`를 부른다(Task 4 `scroll_requests_spans_only_for_latest_seq`, `close_sends_doc_close_and_disposes_highlighters`). 문법 10개의 모바일 교차 빌드 가능 여부와 앱 크기 증가는 Task 1의 B1·B2로 잰다.
8. **관문 M1:** 1만 줄 열기의 앱 메모리 증가 80 MiB 이하는 사용자가 확정했다(개요 공통 제약). Task 1 Step 7에서 다시 묻지 않는다.

이 계획이 개요에 없어 정한 것:

- 삭제 줄 메모 표현(위 2). 데스크톱은 작업 트리 줄에만 메모를 달므로 영향이 없다.
- B1(브리지 교차 빌드)이 실패하면 편집·검토 판정과 별개로 멈추고 사용자에게 묻는다(Task 1).

가정한 것(선행 계획이 다르게 정하면 해당 태스크만 맞춘다):

- `EditorDocument`는 생성자로 받은 `EditorRpc.docEvents`를 스스로 구독해 `applyEvent`를 부른다(계획 4 Task 4 "`docEvents`에서 `e.path == path`인 것만 받는다"). 그래서 `MobileDoc`은 이벤트를 다시 넘기지 않는다.
- `renamed`를 적용할 때 계획 4가 부르는 `DocRegistry.rekey`·`EditorTabs.renamePath`는 데스크톱 소유자가 연결하는 것이고, `EditorDocument`만 있는 모바일에서도 `path`는 바뀐다.
