# 시뮬레이터·에뮬레이터 칸 점검 결과

- 날짜: 2026-12-19
- 설계: [시뮬레이터·에뮬레이터 칸 설계](../superpowers/specs/2026-12-19-krill-emulator-design.md), 계획: [계획](../superpowers/plans/2026-12-19-krill-emulator.md)
- 확인한 기기: 맥북(krill 서버, 로컬 orca), 맥미니(원격 orca), 파일서버(Windows orca). 실기 iPhone·Android는 확인하지 않았다(시뮬레이터·에뮬레이터로 대신).

## 만든 것

- **orca-client:** orca 터널(`network.portForward`) 클라이언트, 에뮬레이터 RPC 감싸기(`availability`, `listDevices`, `attach`, `shutdown`, `button`, `rotate`, `type`, 응답은 zod 검증), 터널 위 adb 클라이언트, scrcpy-server v2.4(H.264 영상·제어). 적합성 시험은 `krill-conf-sim-*`, `krill-conf-avd-*`만 만들고 지운다.
- **서버:** `GET /api/v1/hosts/:id/devices`(iOS + Android AVD + 켜진 adb 기기), `POST …/devices/:deviceId/open`, `POST …/shutdown`, 기기 전용 WebSocket `/api/v1/device-ws`(영상은 바이너리, 상태·입력은 JSON). 기기마다 화면 세션 하나를 화면들이 나눠 쓰고, 마지막 화면이 떠나면 60초 뒤 닫는다. 터널이 끊기면 30초까지 다시 붙는다. 느린 화면에는 최신 프레임만 보낸다.
- **맥 창:** `+` → `New simulator`(새 시뮬레이터) → 기기 고르기 → 기기 탭. 도구 줄은 홈, 뒤로(Android), 회전, 키보드, 기기 id 복사, 끄기(두 번 눌러 확인). iOS는 JPEG, Android는 WebCodecs `VideoDecoder`로 그린다.
- **폰:** 세션 화면의 `+` 시트 → `New simulator` → 그 워크트리 기기의 시뮬레이터·에뮬레이터. 화면이 먼저, 도구 줄은 아래(홈·뒤로·키보드·더보기). 손가락 터치, 폰 자판(beforeinput·조합 입력)을 보낸다.

## 쓰는 법

1. **맥 창:** 가운데 `+` → `New simulator`. 위의 `Computer`에서 기기를 고르고, iOS·Android 목록에서 시뮬레이터나 AVD를 누른다. 꺼진 iOS 시뮬레이터는 열면 켜진다. 꺼진 AVD는 아래 "남은 위험"을 본다(켜진 AVD를 여는 것을 권한다).
2. 화면을 누르면 탭, 끌면 스와이프, 휠은 스크롤이다. 화면을 한 번 누르면 키보드 입력이 기기로 간다(도구 줄에 "Typing goes to the device"). 키보드 버튼은 켜기·끄기 토글이라, 화면을 누른 뒤 키보드 버튼을 또 누르면 입력이 꺼진다.
3. **폰:** Spaces에서 워크트리의 `+` → `New simulator`. 자판은 도구 줄의 키보드 버튼으로 연다(화면을 누를 때마다 자판이 뜨지 않게).
4. 에이전트는 기기 id 복사 버튼으로 받은 id로 같은 기기를 조작한다(`orca emulator … --device <id>`, `adb -s <serial>`).

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check` | 통과(protocol 33, orca-client 110, web 239, server 158, desktop 7) |
| 가짜 API e2e(`e2e/device-mock.spec.ts`) | 3 통과: 고르기 → 탭 → 가짜 JPEG가 캔버스에 그려짐(픽셀), 클릭이 가짜 API에 touch begin·end(0.5, 0.5)와 home 버튼으로 기록됨, CPU 10배 느리게 해도 그림이 3초에 3번 넘게 바뀌고 입력이 도착함, 폰 390×844 도구 줄 위치 |
| 실제 e2e(`KRILL_E2E_HOST=macbook KRILL_E2E_DEVICE=1 [KRILL_E2E_ANDROID=1] playwright test device`) | 3 통과(3.3분): 맥 창에서 새로 만든 `krill-conf-sim-*`을 열어 설정 아이콘 자리 누름 → 화면 변화 → 홈 버튼 → 홈 화면, 폰(390×844, 외부 포트 등록)에서 같은 확인, Android `krill-conf-avd-*`(API 36)에서 위로 끌기 → 앱 서랍(H.264 delta가 실제로 풀려야 바뀜) → 홈 → 끄기로 에뮬레이터 프로세스 종료 |

- 실제 e2e 서버(`e2e/real-server.ts`)는 기기 목록을 `krill-conf-` 접두어 기기로만 거른다. 켜진 adb 기기도 AVD 이름이 시험 접두어일 때만 보인다(다른 세션의 에뮬레이터는 숨김).
- 화면 변화는 캔버스를 32×64칸으로 줄여 밝기를 비교해 본다. 위 8%(시계)는 뺀다.

## 측정값

맥북 krill(격리 서버)에 맥북의 Playwright Chromium(1440×900)으로 붙어 쟀다.

| 대상 | 열기 → live | 정지 화면 fps | 움직이는 화면 fps | 탭 → 화면 변화 중앙값(10회) |
| --- | --- | --- | --- | --- |
| iOS, 맥북(로컬), 켜진 시뮬레이터 | 0.8초 | 4.8 | 22.0 | 302ms(216–1379) |
| Android, 맥북(로컬), API 36 | 1.6초 | 25.4 | 35.8 | 149ms(141–173) |
| Android, 맥미니(원격), API 35 | 1.6초(부팅 끝난 뒤) | 13.4 | 17.9 | 580ms(400–1081) |
| iOS, 맥미니(원격) | 잴 수 없음(아래) | – | – | – |

- fps는 기기 WS로 받은 영상 메시지 수다. 움직이는 화면은 8초 동안 앱 열기·홈을 되풀이했다.
- 지연은 페이지 시계로 iOS는 손을 뗀 순간(탭), Android는 위로 끌기를 시작한 순간부터, 캔버스에서 칸의 20%(Android 10%)가 바뀐 첫 그림까지다. iOS 값에는 앱이 열리는 애니메이션의 시작 시간이 들어 있다.
- **원격 iOS를 재지 못한 까닭:** 맥미니의 `xcode-select`가 CommandLineTools를 가리켜, 그 orca가 `simctl`을 쓰지 못한다. orca `emulator.attach`가 `emulator_simctl_unavailable`(“Install full Xcode … `sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer`”)로 거절하고, `listDevices`에 iOS 기기가 하나도 없다. 그런데 `availability`는 `iosReady: true`라서 krill의 iOS 묶음은 "기기 없음"으로 보인다. 맥미니에서 위 명령(관리자 권한)을 실행하면 풀린다. 원격 처리량은 Android 값으로 가늠했다.

## Windows·Android SDK가 없는 기기

- **파일서버(Windows):** orca가 `platform: win32`, `iosReady: false`를 준다. 기기 고르기에는 iOS 묶음이 없고 Android 묶음에 "Android SDK not found. Install Android Studio and set ANDROID_HOME."이 보인다. 실측 중에 iOS 묶음에도 같은 Android 문구가 붙는 결함을 찾아 고쳤다(아래).
- **맥북:** Android SDK가 `/opt/homebrew/share/android-commandlinetools`에 있지만 orca는 `ANDROID_HOME`(없는 경로)과 `~/Library/Android/sdk`만 찾는다. 그래서 맥북 orca는 SDK가 없다고 하고, krill 기기 고르기도 맥북 Android에 같은 문구를 보인다. orca 설정의 Android SDK 경로(`androidSdkPath`)나 `ANDROID_HOME`을 고치면 보인다. 실제 e2e는 `KRILL_E2E_ANDROID=1`로 이 판단만 바꿔 터널 adb로 시험 AVD를 찾았다.

## 실제 기기로 확인한 것

| 항목 | 결과 |
| --- | --- |
| Android 끄기(`adb shell reboot -p`) | 된다. 로컬: e2e에서 끄기 → 에뮬레이터 프로세스가 90초 안에 끝남. 원격(맥미니): REST 끄기 204 → 10초 안에 orca 목록이 shutdown, 그 AVD의 qemu 프로세스 없음 |
| iOS 특수 키(serve-sim `0x06` HID 프레임) | 된다. Spotlight 칸에서 `1234` → Backspace → `123` → ← 뒤 `9` → `1293`, Enter는 검색 실행 |
| iOS 글자(`emulator.type`) | 숫자는 된다. 시뮬레이터 하드웨어 자판 배열이 한국어라 라틴 글자가 자모로 들어간다(`ab` → `뮤`). 한글(`한글`)은 orca가 성공으로 답하지만 칸에 들어가지 않는다(orca 붙여넣기 경로, orca `emulator.type`을 직접 불러도 같음) |
| Android H.264(실제 Chromium) | 된다. 로컬·원격 모두 끌기·홈으로 화면이 바뀜(e2e·측정) |
| 꺼진 AVD를 attach로 켜서 열기(맥미니) | 바로는 안 된다. 16초 뒤 `error/android_boot_refused`("그 기기의 orca에서 에뮬레이터를 켜 주세요"). orca attach가 부팅을 기다리다 krill RPC 한도(15초)에 걸리지만 에뮬레이터는 계속 켜진다. 부팅 중에 다시 열면 `open_failed`(scrcpy 서버가 `sys.boot_completed` 전이라 끝남). 부팅이 끝난 뒤 다시 열기 → 1.6초에 live |
| 숨은 탭 | 다른 기기 탭으로 바꾸자 숨은 탭 세션의 화면 수가 1 → 0, 62초 뒤 세션이 닫힘. 다시 고르면 새 세션으로 이어짐 |
| 새로 만든 시뮬레이터 | 첫 부팅 직후 홈 버튼을 받고도(오류 없음) 무시한 적이 있다(십여 초 뒤에는 먹음). e2e는 홈 화면이 될 때까지 다시 누른다 |
| 폰 자판(Android) | Android 에뮬레이터(API 36 google_apis, Chrome 133, Gboard)에서 `adb reverse`로 외부 포트에 붙어 krill 폰 화면을 열었다. iOS 시험 시뮬레이터 탭에서 실제 터치(`adb shell input tap`)로 Spotlight를 열고, Gboard 글쇠를 눌렀다: `l`,`l`,⌫ → krill이 `text l`, `text l`, `key backspace`를 한 번씩 보냄(중복 없음). 한국어 두벌식으로 `한글` → 조합이 끝날 때(언어 전환·스페이스·Enter) `text`로 한 번에 보냄 |
| 폰 자판(iOS Safari) | 하지 못했다. 이 맥의 Xcode에는 Simulator 앱 화면이 없어(B1c와 같음) 시뮬레이터 Safari 안의 누름·자판을 다른 krill 화면 너머로 좌표를 찍어 해야 한다. 시간 안에 끝낼 수 없어 Android Chrome만 확인했다 |

## 실측으로 고친 것

| 찾은 것 | 고친 내용 | 시험 |
| --- | --- | --- |
| iOS에서 글자를 친 뒤 바로 지우면 순서가 바뀐다. 100ms 간격 `7`,`8`,⌫ → `78`, 400ms 간격 → `8` | 글자는 orca RPC(느림), 키·터치는 serve-sim WS(빠름)로 가서 앞질렀다. 세션마다 입력 차례를 두어 앞 입력이 끝난 뒤 보낸다. 고친 뒤 두 경우 모두 `7` | `ios keys wait for earlier text so typing order holds`(RED → GREEN) |
| Windows 기기 고르기의 iOS 묶음에 Android SDK 문구가 붙는다 | 맥이 아니면 iOS 묶음에 문구를 싣지 않아 묶음이 숨는다 | `list on windows host hides ios`에 실제 문구로 확인 추가(RED → GREEN) |

## 남은 위험

- **꺼진 AVD 열기:** 위처럼 `android_boot_refused`·`open_failed`가 난다. attach 한도를 늘리고, serial이 나타나 `sys.boot_completed`가 1이 될 때까지 `starting`으로 기다리는 쪽을 권한다. 지금은 켜진 AVD를 여는 것이 안전하다.
- **iOS 한글·라틴 글자:** orca `emulator.type`에 기댄다. 시뮬레이터 자판 배열이 한국어면 라틴 글자가 자모로 바뀌고, 한글은 들어가지 않는다. orca가 고치거나 krill이 다른 길(시뮬레이터 자판 배열 맞추기, 붙여넣기 확인)을 찾아야 한다.
- **원격 iOS:** 맥미니 Xcode 선택을 고치기 전에는 원격 iOS를 쓸 수 없고, krill은 "기기 없음"만 보인다(orca `iosReady`가 참이라 까닭을 못 보임).
- **Android 정지 화면:** delta를 버린 화면은 다음 키프레임까지 최대 약 5초 멈출 수 있다(scrcpy 2.4에 키프레임 요청이 없음).
- **폰 조합 입력:** Gboard 한국어는 단어 하나를 조합 중으로 두므로, 스페이스·Enter 전에는 기기에 아무것도 가지 않는다.
- **알림이 시트를 가림:** 폰에서 사용량 알림(`Weekly limit 100%`)이 기기 고르기 시트 아래쪽 항목을 덮어 누름을 가로챘다(Playwright 확인).
- **키보드 버튼:** 맥 창에서 화면을 누르면 이미 입력이 켜져, 키보드 버튼을 또 누르면 꺼진다.
- 미룬 사소한 것(리뷰 기록): iOS 입력 WS만 끊기면 다시 열지 않고 한 번 알린 뒤 입력을 버림, 목록을 볼 때마다 터널을 열고 닫음, 끄기 오류 코드·문구 불일치와 serial을 못 찾으면 204, 탭이 다시 보일 때 이전 상태 배지가 잠깐 남음, 디코드 대기열 상한 없음, Tab·Escape가 칸에 갇힘, Safari의 compositionend 뒤 keydown, 조합 중 줄바꿈 뒤 compositionend가 같은 글자를 또 보낼 수 있음, 폰 기기 시트의 열기 실패 처리 없음, 서버 종료가 시작 한도 타이머로 최대 10초 늦어질 수 있음.
- Windows krill 창에서 기기 칸을 여는 것, 실기 iPhone·Android 브라우저는 확인하지 않았다.
