시뮬레이터·에뮬레이터 기준, 실기 미확인

# 모바일 편집기 관문 결과

2026-12-10에 Apple M3 Pro 맥북의 iPhone 18 Pro Max 시뮬레이터에서 시험했다. iOS 27.2(24B8117), Xcode 27.2(27B52), Flutter 3.50.1(프레임워크 `ae9b586f34`)을 사용했다. 최초 시험 앱은 `164b9bdd`에서 빌드했다. 시뮬레이터의 `AppleKeyboards` 설정에 iOS 기본 한국어 두벌식을 추가했다.

## iOS 빌드와 측정

Flutter CLI의 `flutter build ios --simulator --release`와 기본 Xcode Release 빌드는 모두 Flutter의 시뮬레이터 제한에 걸렸다. 작업 폴더 안의 Flutter SDK 복사본에서 AOT 빌드 제한을 해제하고, `xcodebuild -configuration Release -sdk iphonesimulator ARCHS=arm64`로 시험 앱을 빌드했다. 생성된 AOT 스냅샷과 기기용 arm64 Release 엔진의 Mach-O 대상을 `vtool`로 `IOSSIMULATOR`로 설정했다. 앱에 넣은 보조 라이브러리로 Metal 셰이더 세 개를 같은 SDK의 시뮬레이터용 셰이더로 교체하고, 시뮬레이터가 지원하지 않는 광색역을 껐다. 앱과 프레임워크는 로컬 서명했다.

측정에는 시험 앱 원본을 썼다. XCUITest에서 빈 편집 영역으로 새로 시작해 메모리, 열기, 스크롤, 입력 버튼을 차례로 눌렀다. 앱 RSS와 호스트 footprint는 각각 동일 Runner 프로세스에서 빈 영역과 10,000줄 상태를 세 번씩 재고 중앙값을 썼다. 호스트에서는 `footprint --format bytes --noCategories -p <Runner PID>`를 실행했다. [앱 측정 JSON](evidence/ios-measurements.json), [footprint 표본 JSON](evidence/ios-footprint.json).

| 항목 | iOS 시뮬레이터 | Android |
| --- | --- | --- |
| M1 앱 RSS | 307.19 → 369.14 MiB, **+61.95 MiB**. iOS에서 80 MiB 기준을 충족했다. | 216.94 → 234.38 MiB, **+17.43 MiB**. 80 MiB 기준을 충족했다. |
| M1 호스트 footprint | 33.06 → 58.25 MiB, **+25.19 MiB**. `phys_footprint` 증가분도 25.19 MiB였다. | TOTAL PSS 120.64 → 132.09 MiB, **+11.46 MiB**. |
| P1 열기 | 64.845 ms | **1,566.262 ms**, 500 ms 기준 초과 |
| P2 스크롤 | 빌드 p95 2.083 ms, 래스터 p95 1.086 ms, 예산의 2배를 넘은 프레임 0/296(0%). 앱이 보고한 주사율은 60 Hz였다. | 빌드 p95 8.290 ms, 래스터 p95 **22.008 ms**, 예산의 2배를 넘은 프레임 **22/282(7.80%)**. 60 Hz 예산은 16.667 ms다. |
| P3 입력 | p95 4.636 ms, 200자 | p95 **33.969 ms**, 200자. 예산의 두 배인 33.333 ms를 초과했다. |

iOS의 P1–P3는 위 AOT Release 시뮬레이터 구성의 참고값이다.

## 브리지와 앱 크기

| 항목 | 확인 결과 |
| --- | --- |
| B1 iOS 시뮬레이터 | 맥미니의 `aarch64-apple-ios-sim` 시험에서 앱 빌드와 스모크 3개를 통과했다. Rust, Kotlin, C# 파일에서 모두 비어 있지 않은 span을 반환했고, 정적 라이브러리에 arm64와 x86_64 슬라이스가 있었다. [맥미니 결과](https://github.com/inho-team/krill/blob/dac450d75942d6acf084e4a5c9eacb873fef0072/spikes/mobile-editor/RESULTS.md#b1-브리지). |
| B1 기기용 iOS | 열 가지 문법을 포함한 `aarch64-apple-ios` 릴리스 정적 라이브러리 빌드 통과. `lipo -archs`로 arm64를 확인했다. `c5a1a91`의 기기용 Runner 패키징도 `--release --no-codesign`으로 통과했다. |
| B1 Android | `aarch64-linux-android`, `x86_64-linux-android` 릴리스 브리지 교차 빌드 통과. NDK 28.2, API 26 링커로 만든 ELF의 아키텍처를 각각 확인했다. 제품 APK에 arm64-v8a와 x86_64 브리지를 포함했다. Play arm64 에뮬레이터에서 `editor_bridge_smoke_test.dart`의 Rust·Kotlin·C# 강조 스모크 3개를 모두 통과했다. |
| B2 iOS 앱 크기 | `c5a1a91^` → `c5a1a91`, 기기용 `Runner.app` 34,936 → 58,632 KiB(**+23,696 KiB, +23.14 MiB**). 실행 파일 301,592 → 301,592바이트, 증가 0바이트. 앱 증가량은 계약 4의 약 +20 MiB 추정보다 3.14 MiB 크다. [측정 JSON](evidence/ios-bridge-sizes.json). |
| B2 Android 앱 크기 | 같은 두 커밋의 arm64 분리 릴리스 APK 크기는 미측정이다. 첫 실행은 Gradle 캐시 잠금과 겹쳤고, `--no-pub`로 다시 시도했을 때 릴리스의 생성된 플러그인 목록에 `integration_test`가 남아 Java 컴파일이 실패했다. 기본 pub 갱신을 켠 재시도는 기준 커밋의 arm64 브리지 빌드 중 맥북 이전으로 중단했다. |

## 입력과 선택

XCUITest로 iOS 기본 한국어 두벌식 소프트 키보드의 키를 눌렀다. 이 시험에만 편집기 컨트롤러의 커서, 선택 범위와 인접 줄 내용을 기록하는 별도 빌드를 썼다. [입력·선택 근거 JSON](evidence/ios-input.json)의 줄 번호는 1부터, UTF-16 오프셋은 0부터 센다. 마지막 빈 줄을 포함하면 편집기에서 센 픽스처는 10,001줄이다. 표에서 괄호로 표시한 이름은 JSON의 기록 이름이다. 화면 캡처는 작업 폴더의 `spikes/mobile-editor/build/gate-ios/screenshots/`에 두었다.

| 항목 | iOS 기본 한국어 두벌식 | Android Gboard 한국어 두벌식 |
| --- | --- | --- |
| I1 5,000번째 줄과 문자열 리터럴 | 통과. 5,000번째 줄의 오프셋 24와 `let s = "";`의 따옴표 사이에 각각 `한글 입력 테스트`가 정확히 들어갔다(`I1-exact-middle-before/after`, `I1-literal-before/after`). | 통과. 5,000번째 줄 가운데와 5,001번째 줄의 따옴표 사이에 각각 `한글 입력 테스트`가 한 번 들어갔다. |
| I2 조합 중 Backspace | 통과. `한 → 하 → ㅎ → 빈 문자열` 순으로 바뀌었다(`I2-han` 및 `I2-backspace-1/2/3`). | 통과. `한 → 하 → ㅎ → 빈 문자열` 순으로 바뀌었다. |
| I3 조합 중 다른 줄 탭 | 통과. 커서는 5,000번째 줄에서 탭한 4,989번째 줄로 옮겨 갔다. 원래 줄에는 `한`이 한 번 남았다(`I3-before-tap`, `I3-after-tap`, `I3-original-after-tap`). | 통과. 5,002번째 줄에서 `한`을 조합한 뒤 5,005번째 줄을 탭하자 `한`이 한 번 남고 커서가 탭한 줄로 갔다. |
| I4 조합 중 Enter | 통과. `한`은 한 번 남고 줄이 한 줄 늘었다. 커서는 새 줄로 옮겨 갔다(`I4-before-return`, `I4-after-return`). | 통과. 5,005번째 줄의 `한`을 한 번 확정하고 줄을 하나 추가했다. |
| I5 추천 단어 탭 | 자동화 불가. Gboard와 Samsung Keyboard 대상이다. | 통과. 추천 줄에서 `텍스트`를 누르자 `테스트`를 한 번 치환했다. |
| I6 영어 키보드 전환 | 통과. 두벌식으로 `한`을 넣고 영어 키보드로 바꾸자 문자열이 `한abc`가 됐다(`I6-after-abc`). | 통과. 한국어로 `한`을 넣고 영어로 바꿔 입력한 결과는 `한abc`였다. |
| S1 탭으로 커서 놓기 | 통과. 영문과 한글이 섞인 5번째 줄의 `픽\|스` 경계를 탭하자 커서가 해당 경계(오프셋 53)에 놓였다(`S1-mixed-tap`). | 통과. 영문이 섞인 5,000번째 줄에서 `글\| 입력`을 탭해 글자 경계에 캐럿을 놓았다. |
| S2 선택 핸들 끌기 | 통과. `keeps`를 길게 눌러 선택하고 끝 핸들을 화면 아래에 두자 자동 스크롤로 선택이 5번째 줄에서 52번째 줄까지 늘어났다. 도구 막대도 새 선택 끝에 맞춰 다시 나타났다. | 통과. 5번째 줄에서 `keeps`를 길게 눌렀고, 끝 핸들을 화면 아래로 끌자 16번째 줄까지 선택이 늘어나며 편집 영역이 스크롤됐다. |
| S3 선택 도구 막대 | **통과(재시험).** 단어 복사·잘라내기·붙여넣기와 여러 줄 붙여넣기 결과가 일치했다. 도구 막대는 단어 위와 여러 줄 선택의 끝에 표시됐으며, 두 위치 모두 키보드 위였다. | 도구 막대 연결 빌드에서 복사 메뉴를 표시하고 여러 줄 잘라내기와 붙여넣기를 확인했다. 5–16번째 줄에서 잘라낸 텍스트가 35번째 줄 선택을 치환하고 캐럿이 46번째 줄로 이동했다. 복사 동작은 후속 시도에서 앱 응답 지연 대화 상자가 떠 독립적으로 확인하지 못했다. |
| S4 키보드 위에서 아래쪽 줄 편집 | 통과. 화면 아래의 34번째 줄을 탭하자 키보드가 열렸다. 키보드가 열린 직후 캡처에서는 줄이 가려졌고, `한`을 입력하자 편집기가 스크롤되어 편집한 줄과 커서가 키보드 위에 보였다(`S4-final-before-tap`, `S4-final-focused`, `S4-final-after-edit`). | 통과. 키보드를 올리고 화면 아래의 35번째 줄에서 키를 누르자 편집한 줄과 캐럿이 키보드 위로 스크롤됐다. |
| X1 조합 밑줄 | **실패.** 밑줄을 켠 채 소프트 키보드로 `한`을 입력했을 때 밑줄이 보이지 않았다. 이때 편집기가 기록한 조합 범위는 `[-1, -1]`이었다(`X1-X4-underlining`). | 통과. 한국어로 조합 중인 `한`과 `테스트`에 밑줄이 보였다. |
| X2 전체 선택 | 자동화 불가. Android 대상이다. | **실패.** Gboard의 텍스트 수정 화면에서 `모두 선택`을 눌렀을 때 35번째 줄만 선택됐다. |
| X3 스페이스를 이용한 커서 이동 | 통과. 한국어 소프트 키보드에서 스페이스를 길게 누른 뒤 끌자 커서가 5,000번째 줄에서 4,997번째 줄로 이동했다. 화면에서 기존 `한`과 주위 텍스트가 그대로였다(`X3-confirmed-before/after`). | **실패.** 줄 시작에서 스페이스바를 왼쪽으로 밀자 앞 줄과 현재 줄이 합쳐졌다. 한국어 키보드 전환 없이 재현했다. |
| X4 후보 창 위치 | 자동화 불가. 두벌식 소프트 키보드로 `한`을 입력하는 동안 후보 창이 표시되지 않아 위치를 평가할 수 없었다(`X1-X4-underlining`). | Gboard 추천어는 키보드 바로 위에 표시됐다. 커서 근처의 별도 후보 창은 표시되지 않았다. |

## Android 빌드와 측정

Apple M1 맥미니에서 Flutter 3.50.2로 최초 시험 앱(`164b9bdd`와 동일 소스)의 Profile APK(67,576,280바이트)를 빌드했다. Gradle 기본 AAPT2 데몬 시작 실패 후 Android SDK Build Tools 36.0.0의 AAPT2를 지정했다. Google Play arm64 Android 15(API 35) 리비전 9(다운로드 1,789,211,399바이트)를 WorkDrive에 설치하고 Pixel 7 프로필을 썼다. 첫 부팅이 ADB 오프라인 상태로 끝나 같은 AVD를 재시작했다. 측정 부팅은 4 GiB RAM과 코어 4개, 호스트 OpenGL ES 렌더러로 실행했다. S2–S4와 X2는 선택 도구 막대를 연결한 `fae5f2e`의 Profile APK로 시험했다. 수동 입력은 Gboard `14.2.09.629370537-preload-arm64-v8a`에 한국어 두벌식을 추가해 소프트 키를 ADB 좌표 탭으로 눌렀다.

앱의 네 측정 버튼을 `adb shell input tap`으로 눌렀다. 첫 측정은 AVD 부팅 직후였고, 이 실행 직후 Digital Wellbeing 응답 지연 대화 상자가 표시됐다. P1–P3는 이 에뮬레이터 구성에서 관찰된 값이다. 별도로 동일 편집기 앱 프로세스의 빈 영역과 10,000줄 상태에서 `adb shell dumpsys meminfo dev.krill.mobile_editor_spike`의 TOTAL PSS를 각각 세 번 재고 중앙값을 냈다. [앱 측정 JSON](evidence/android-measurements.json), [PSS 표본 JSON](evidence/android-pss.json).

## Android X3 재현

한국어 Gboard에서 5,002번째 줄의 맨 앞을 탭한 뒤 스페이스바 안에서 오른쪽에서 왼쪽으로 끌었다. 5,001번째 줄의 `let s = "한글 입력 텍스트";` 뒤에 5,002번째 줄의 `detach_attach`가 붙고 아래 줄 번호가 하나씩 당겨졌다. [밀기 전 화면](evidence/android-x3-before.png), [밀기 후 화면](evidence/android-x3-after.png).

re_editor의 `_CodeInputController.updateEditingValueWithDeltas`는 모바일 입력의 새 선택이 오프셋 0에 접혀 있으면 델타가 텍스트 삭제인지 검사하기 전에 `deleteBackward()`를 호출한다. 이 분기가 줄바꿈을 지운 경로 후보다. Android 입력 델타의 종류는 이 시험 앱에서 기록하지 않았다. [입력 델타 처리](../../app/third_party/re_editor/lib/src/_code_input.dart#L138).

## iOS 선택 도구 막대 재시험

최초 S3 시험에는 선택 도구 막대가 빠져 있었다. 해당 시도는 판정에서 제외했다. 시험 앱에 `MobileSelectionToolbarController`를 연결하고 위치는 re_editor의 선택 앵커에 맡겼다. 버튼은 Flutter의 `AdaptiveTextSelectionToolbar`로 표시하고, 복사·잘라내기·붙여넣기는 기존 re_editor 컨트롤러를 호출한다. [도구 막대 연결](lib/main.dart#L100).

같은 iOS 27.2 시뮬레이터에서 Debug 빌드와 XCUITest로 재시험했다. 도구 막대 버튼을 눌러 동작을 실행하고, `simctl pbpaste`로 시뮬레이터 클립보드를 읽었다. 편집 결과는 컨트롤러에서 덤프한 줄과 비교했다. [재시험 근거 JSON](evidence/ios-selection-toolbar.json).

- 5번째 줄에서 `keeps`를 복사하자 원문은 그대로였고 클립보드에 `keeps`가 들어갔다. 같은 단어를 잘라내자 원문에서 사라졌고, 그 자리에 붙여넣자 원래 줄이 복원됐다.
- 끝 핸들을 끈 뒤 도구 막대의 `복사` 버튼은 화면 y=229pt에서 y=550pt로 옮겨 갔다. 새 위치에서 버튼의 아랫변은 y=604pt였고 키보드의 윗변은 y=653pt였다. 이 버튼으로 선택 범위(5번째 줄 오프셋 18부터 52번째 줄 오프셋 0까지)를 복사했다.
- 원본을 다시 열어 문서 처음에 붙여넣었다. 복사한 1,609바이트와 붙여넣은 텍스트의 SHA-256이 일치했고, 줄바꿈 47개가 추가됐다. 화면 캡처는 작업 폴더의 `spikes/mobile-editor/build/gate-ios/s3-retest/screenshots/`에 두었다.

## X1 패치 범위

조합 밑줄은 실패로 남긴다. 소프트 키보드에서 `한`을 조합했을 때 시험 앱이 기록한 범위는 `[-1, -1]`이었다. re_editor에는 비어 있지 않은 조합 범위를 밑줄로 그리는 코드가 이미 있다. [밑줄 렌더링](../../app/third_party/re_editor/lib/src/_code_field.dart#L1354).

**크기 S 추정.** `_CodeInputController.updateEditingValueWithDeltas`에서 iOS가 보낸 조합 범위가 있는지 확인한다. 유효 범위가 들어오면 접두 문자 제거 때 UTF-16 범위를 원래 줄의 좌표로 되돌리고, `CodeLineEditingController.edit`를 거쳐 렌더러에 전달될 때까지 범위를 보존한다. 모의 IME로 조합 중인 구간의 밑줄과 확정 뒤 밑줄 제거를 재현한다. iOS가 처음부터 조합 범위를 보내지 않는 경우에는 Flutter 입력 연결까지 조사해 범위를 다시 산정해야 한다. [델타 수신](../../app/third_party/re_editor/lib/src/_code_input.dart#L138), [접두 문자 보정](../../app/third_party/re_editor/lib/src/_code_input.dart#L729), [줄 편집 값 반영](../../app/third_party/re_editor/lib/src/_code_line.dart#L282).

## 관문 판정

**`reviewOnly` 확정(사용자 확인 2026-12-10).** 사용자가 실기 대신 시뮬레이터와 에뮬레이터에서 진행하도록 지시했다. 실기는 미확인이다. iOS에서 다시 시험한 S3을 포함한 필수 항목과 양쪽 M1은 기준을 충족했다. Android 에뮬레이터의 참고값 P1·P2·P3는 기준을 넘었고, X3에서 줄바꿈이 사라지는 현상을 재현했다. 편집 기능을 다시 열 때 고칠 항목은 iOS X1 조합 밑줄, Android X2 전체 선택, Android X3 커서 이동 중 줄바꿈 삭제다. 작업 2와 8은 이번 갈래에서 건너뛴다.

Android S3 도구 막대의 복사와 Android B2는 미확인이다. 사용자 결정에 따라 iOS와 Android 실기는 미확인으로 남긴다. Samsung Keyboard와 iOS X4도 미확인이다. iOS에서 I5와 X2는 대상이 아니다.

## 맥북 이전 시 이어서 확인할 항목

- B1은 iOS와 Android에서 강조 스모크 각각 3개를 통과했다. Android 제품 APK에서 arm64-v8a와 x86_64 브리지를 확인했다. iOS 기기용 Runner와 제품 iOS 시뮬레이터 빌드도 통과했다.
- B2는 iOS 값을 위 표와 JSON에 보관했다. Android는 `c5a1a91^`와 `c5a1a91`을 각각 꺼내 `flutter pub get && flutter gen-l10n` 뒤 `flutter build apk --release --split-per-abi --target-platform android-arm64`로 비교한다. 릴리스 플러그인 목록이 갱신되도록 pub 실행을 켠다.
- 제품 앱 작업 9는 별도 Play AVD에서 Debug APK를 실행하고 격리 데몬에 짝지어 시험 Chat까지 열었다. 변경 메뉴 이후의 화면 확인과 제품 앱 PSS 표본을 이어서 잰다. 위 Android RSS와 PSS 수치는 독립 관문 시험 앱의 값이다.
- 맥미니의 시험 AVD를 종료하고 삭제했다. Play API 35 arm64 이미지 리비전 9는 남겼다. 맥북에서는 별도 AVD와 격리 데몬을 준비하고 새 페어링을 발급한다.
