# 시뮬레이터·에뮬레이터 칸 점검 결과

- 날짜: 2026-12-19
- 설계: [시뮬레이터·에뮬레이터 칸 설계](../superpowers/specs/2026-12-19-krill-emulator-design.md), 계획: [계획](../superpowers/plans/2026-12-19-krill-emulator.md)
- 확인한 기기: 맥북(krill 서버, 로컬 orca), 맥미니(원격 orca), 파일서버(Windows orca). 실기 iPhone·Android는 확인하지 않았다(시뮬레이터·에뮬레이터로 대신).

## 만든 것

- **orca-client:** orca 터널(`network.portForward`) 클라이언트, 에뮬레이터 RPC 감싸기(`availability`, `listDevices`, `attach`, `shutdown`, `button`, `rotate`, `type`, 응답은 zod 검증), 터널 위 adb 클라이언트, scrcpy-server v2.4(H.264 영상·제어). 적합성 시험은 `krill-conf-sim-*`, `krill-conf-avd-*`만 만들고 지운다.
- **서버:** `GET /api/v1/hosts/:id/devices`(iOS + Android AVD + 켜진 adb 기기), `POST …/devices/:deviceId/open`, `POST …/shutdown`, 기기 전용 WebSocket `/api/v1/device-ws`(영상은 바이너리, 상태·입력은 JSON). 기기마다 화면 세션 하나를 화면들이 나눠 쓰고, 마지막 화면이 떠나면 60초 뒤 닫는다. 터널이 끊기면 30초까지 다시 붙는다. 느린 화면에는 최신 프레임만 보낸다. 꺼진 AVD는 orca가 켜는 동안(attach 한도 240초) 기다리고, scrcpy 전에 `sys.boot_completed`를 최대 180초 기다린다. iOS 화면이 10초 멈추면 orca 목록으로 꺼졌는지 본다.
- **맥 창:** `+` → `New simulator`(새 시뮬레이터) → 기기 고르기 → 기기 탭. 도구 줄은 홈, 뒤로(Android), 회전, 키보드, 기기 id 복사, 끄기(두 번 눌러 확인). iOS는 JPEG, Android는 WebCodecs `VideoDecoder`로 그린다.
- **폰:** 세션 화면의 `+` 시트 → `New simulator` → 그 워크트리 기기의 시뮬레이터·에뮬레이터. 화면이 먼저, 도구 줄은 아래(홈·뒤로·키보드·더보기). 손가락 터치, 폰 자판(beforeinput·조합 입력)을 보낸다.

## 쓰는 법

1. **맥 창:** 가운데 `+` → `New simulator`. 위의 `Computer`에서 기기를 고르고, iOS·Android 목록에서 시뮬레이터나 AVD를 누른다. 꺼진 iOS 시뮬레이터와 AVD는 열면 켜진다. AVD는 첫 부팅에 1–2분 걸리고 그동안 "켜는 중"으로 보인다.
2. 화면을 누르면 탭, 끌면 스와이프, 휠은 스크롤이다. 화면을 한 번 누르면 키보드 입력이 기기로 간다(도구 줄에 "Typing goes to the device"). 키보드 버튼은 켜기·끄기 토글이라, 화면을 누른 뒤 키보드 버튼을 또 누르면 입력이 꺼진다.
3. **폰:** Spaces에서 워크트리의 `+` → `New simulator`. 자판은 도구 줄의 키보드 버튼으로 연다(화면을 누를 때마다 자판이 뜨지 않게).
4. 에이전트는 기기 id 복사 버튼으로 받은 id로 같은 기기를 조작한다(`orca emulator … --device <id>`, `adb -s <serial>`).

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check` | 통과(protocol 33, orca-client 113, web 242, server 171, desktop 9) |
| 가짜 API e2e(`e2e/device-mock.spec.ts`) | 3 통과: 고르기 → 탭 → 가짜 JPEG가 캔버스에 그려짐(픽셀), 클릭이 가짜 API에 touch begin·end(0.5, 0.5)와 home 버튼으로 기록됨, CPU 10배 느리게 해도 그림이 3초에 3번 넘게 바뀌고 입력이 도착함, 폰 390×844 도구 줄 위치 |
| 실제 e2e(`KRILL_E2E_HOST=macbook KRILL_E2E_DEVICE=1 [KRILL_E2E_ANDROID=1] playwright test device`) | 3 통과(최종 수정 뒤 4.0분): 맥 창에서 새로 만든 `krill-conf-sim-*`을 열어 설정 아이콘 자리 누름 → 화면 변화 → 홈 버튼 → 홈 화면, 폰(390×844, 외부 포트 등록)에서 같은 확인, Android `krill-conf-avd-*`(API 36)에서 위로 끌기 → 앱 서랍(H.264 delta가 실제로 풀려야 바뀜) → 홈 → 끄기로 에뮬레이터 프로세스 종료 |

- 실제 e2e 서버(`e2e/real-server.ts`)는 기기 목록을 `krill-conf-` 접두어 기기로만 거른다. 켜진 adb 기기도 AVD 이름이 시험 접두어일 때만 보인다(다른 세션의 에뮬레이터는 숨김).
- 화면 변화는 캔버스를 32×64칸으로 줄여 밝기를 비교해 본다. 위 8%(시계)는 뺀다.
- 최종 수정 때 e2e를 덜 흔들리게 고쳤다. 새 AVD의 런처가 첫 위로 끌기를 무시하거나 독 아이콘을 늦게 넣어 홈 배치가 바뀌므로, 끌기를 세 번까지 다시 하고 홈 복귀는 "서랍에서 벗어남"으로 본다(고치기 전 코드로도 같은 실패를 확인했다). 실사용 orca의 사용량 알림이 폰 시트 항목을 덮으면 먼저 닫는다.

## 측정값

맥북 krill(격리 서버)에 맥북의 Playwright Chromium(1440×900)으로 붙어 쟀다.

| 대상 | 열기 → live | 정지 화면 fps | 움직이는 화면 fps | 탭 → 화면 변화 중앙값(10회) |
| --- | --- | --- | --- | --- |
| iOS, 맥북(로컬), 켜진 시뮬레이터 | 0.8초 | 4.8 | 22.0 | 302ms(216–1379) |
| Android, 맥북(로컬), API 36 | 1.6초 | 25.4 | 35.8 | 149ms(141–173) |
| Android, 맥미니(원격), API 35 | 1.6초(부팅 끝난 뒤) | 13.4 | 17.9 | 580ms(400–1081) |
| iOS, 맥미니(원격), iOS 26.5 | 1.6초 | 4.7 | 24.2 | 359ms(268–415) |

- fps는 기기 WS로 받은 영상 메시지 수다. 움직이는 화면은 8초 동안 앱 열기·홈을 되풀이했다.
- 지연은 페이지 시계로 iOS는 손을 뗀 순간(탭), Android는 위로 끌기를 시작한 순간부터, 캔버스에서 칸의 20%(Android 10%)가 바뀐 첫 그림까지다. iOS 값에는 앱이 열리는 애니메이션의 시작 시간이 들어 있다.
- **원격 iOS 측정 중 겪은 일:** 맥미니의 `xcode-select`가 CommandLineTools를 가리켜 orca가 `simctl`을 쓰지 못했다. `sudo xcode-select --switch /Applications/Xcode.app/Contents/Developer`로 고쳤다. orca `availability`는 그 상태에서도 `iosReady: true`라 krill은 "기기 없음"만 보였다(남은 위험). 원격 iOS를 재면서 서버가 serve-sim에 터널 대신 로컬 포트로 붙던 결함(`agent: false`)을 찾아 고쳤다. 로컬 iOS는 같은 포트의 맥북 serve-sim 때문에 가려졌다. 다시 잰 값은 1.05초 | 4.7 | 21.3 | 357ms(317–405)로 거의 같았다. 지연은 `pointerup`부터 재고, 첫 실행 지연을 빼려고 앱을 한 번 열었다 닫은 뒤 쟀다.

## Windows·Android SDK가 없는 기기

- **파일서버(Windows):** orca가 `platform: win32`, `iosReady: false`를 준다. 기기 고르기에는 iOS 묶음이 없고 Android 묶음에 "Android SDK not found. Install Android Studio and set ANDROID_HOME."이 보인다. 실측 중에 iOS 묶음에도 같은 Android 문구가 붙는 결함을 찾아 고쳤다(아래).
- **맥북:** Android SDK가 `/opt/homebrew/share/android-commandlinetools`에 있지만 orca는 `ANDROID_HOME`(없는 경로)과 `~/Library/Android/sdk`만 찾는다. 그래서 맥북 orca는 SDK가 없다고 하고, krill 기기 고르기도 맥북 Android에 같은 문구를 보인다. orca 설정의 Android SDK 경로(`androidSdkPath`)나 `ANDROID_HOME`을 고치면 보인다. 실제 e2e는 `KRILL_E2E_ANDROID=1`로 이 판단만 바꿔 터널 adb로 시험 AVD를 찾았다.

## 실제 기기로 확인한 것

| 항목 | 결과 |
| --- | --- |
| Android 끄기 | orca `emulator.shutdown`(그 기기에서 `adb emu kill`)을 먼저 부른다. 원격(맥미니): 끄기 204 → 15초 안에 orca 목록 shutdown, qemu 없음, quickboot 스냅샷이 정상 저장돼 다음 열기가 8.7초에 live. Task 9의 `reboot -p`는 끄기 자체는 되지만, quickboot AVD가 꺼지는 중인 상태를 약 2분 동안 스냅샷으로 저장했고 다음 부팅이 그 스냅샷을 읽어 adb `offline`에 멈췄다(orca가 180초 뒤 거절). 그래서 `reboot -p`는 orca가 거절할 때만 쓴다. 로컬 e2e도 끄기까지 통과했다. 켜진 에뮬레이터를 못 찾으면 404 `not_found` 알림 |
| iOS 특수 키(serve-sim `0x06` HID 프레임) | 된다. Spotlight 칸에서 `1234` → Backspace → `123` → ← 뒤 `9` → `1293`, Enter는 검색 실행 |
| iOS 글자(`emulator.type`) | 숫자는 된다. 라틴 글자가 자모로 들어간다(`ab` → `뮤`). orca `typeSimulatorText`(simulator-text-input.ts)는 하드웨어 자판 배열이 US라고 판단하면 키 입력, 아니면 붙여넣기를 고른다. `ab`가 `뮤`가 된 것은 키 입력 경로를 탔다는 뜻이라, 원인은 하드웨어 배열보다 시뮬레이터 안의 한국어 입력기일 가능성이 크다(확인하지 않음). 한글(`한글`)은 US 글자가 아니라 붙여넣기 경로인데, orca가 성공으로 답해도 칸에 들어가지 않았다(원인 미확인) |
| Android H.264(실제 Chromium) | 된다. 로컬·원격 모두 끌기·홈으로 화면이 바뀜(e2e·측정) |
| 꺼진 AVD를 attach로 켜서 열기(맥미니, 최종 수정 뒤) | 된다. 새로 만든 `krill-conf-avd-*`(API 35) 첫 부팅: `starting` → 95초에 live(720×1600). 스냅샷 없이 다시 켜기: 70초에 live. 부팅 중(45초)에 화면을 닫고 다시 열기: 새 세션이 adb에서 serial을 찾아 `boot_completed`를 1초마다 보다가(빈 값 → 61초에 1) 62.5초에 live. 고치기 전에는 16초 뒤 `android_boot_refused`, 부팅 중 다시 열면 `open_failed`였다 |
| iOS 시뮬레이터를 밖에서 끔(맥북, `simctl shutdown`) | 두 번 확인: live 세션이 `simctl shutdown` 시작 뒤 7.9초·9.4초에 `disconnected`. MJPEG 응답이 끝나서다(마지막 프레임은 6.7·8.2초, 꺼지는 화면). 멈춘 화면이 남지 않아 새 감시(10초)는 나서지 않았다. orca의 끄기(`emulator.shutdown`)는 serve-sim 도우미까지 멈춘다(orca 코드) |
| 데스크톱 설치본의 scrcpy jar | `pnpm --filter @krill/desktop dist`로 만든 앱(설치하지 않음)의 `Contents/Resources/scrcpy/scrcpy-server-v2.4` sha256이 고정값과 같음. 설치본 안에서 Android 칸을 실제로 열어 보지는 않았다 |
| 숨은 탭 | 다른 기기 탭으로 바꾸자 숨은 탭 세션의 화면 수가 1 → 0, 62초 뒤 세션이 닫힘. 다시 고르면 새 세션으로 이어짐 |
| 새로 만든 시뮬레이터 | 첫 부팅 직후 홈 버튼을 받고도(오류 없음) 무시한 적이 있다(십여 초 뒤에는 먹음). e2e는 홈 화면이 될 때까지 다시 누른다 |
| 폰 자판(Android) | Android 에뮬레이터(API 36 google_apis, Chrome 133, Gboard)에서 `adb reverse`로 외부 포트에 붙어 krill 폰 화면을 열었다. iOS 시험 시뮬레이터 탭에서 실제 터치(`adb shell input tap`)로 Spotlight를 열고, Gboard 글쇠를 눌렀다: `l`,`l`,⌫ → krill이 `text l`, `text l`, `key backspace`를 한 번씩 보냄(중복 없음). 한국어 두벌식으로 `한글` → 조합이 끝날 때(언어 전환·스페이스·Enter) `text`로 한 번에 보냄 |
| 폰 자판(iOS Safari) | 하지 못했다. 이 맥의 Xcode에는 Simulator 앱 화면이 없어(B1c와 같음) 시뮬레이터 Safari 안의 누름·자판을 다른 krill 화면 너머로 좌표를 찍어 해야 한다. 시간 안에 끝낼 수 없어 Android Chrome만 확인했다 |

## 실측으로 고친 것

| 찾은 것 | 고친 내용 | 시험 |
| --- | --- | --- |
| iOS에서 글자를 친 뒤 바로 지우면 순서가 바뀐다. 100ms 간격 `7`,`8`,⌫ → `78`, 400ms 간격 → `8` | 글자는 orca RPC(느림), 키·터치는 serve-sim WS(빠름)로 가서 앞질렀다. 세션마다 입력 차례를 두어 앞 입력이 끝난 뒤 보낸다. 고친 뒤 두 경우 모두 `7` | `ios keys wait for earlier text so typing order holds`(RED → GREEN) |
| Windows 기기 고르기의 iOS 묶음에 Android SDK 문구가 붙는다 | 맥이 아니면 iOS 묶음에 문구를 싣지 않아 묶음이 숨는다 | `list on windows host hides ios`에 실제 문구로 확인 추가(RED → GREEN) |
| 데스크톱 설치본에서 Android를 열 수 없다(묶은 main의 jar 경로가 `app.asar/vendor`를 가리킴) | jar와 고지를 extraResources `scrcpy/`로 싣고 `scrcpyJarPath`로 넘김 | `apps/desktop/test/scrcpy-jar.test.ts`, `reads jar from given path and checks its hash` |
| 꺼진 AVD 열기가 16초 뒤 거절, 부팅 중 다시 열면 `open_failed` | attach 한도 240초(orca 값), orca가 실패로 답할 때만 거절, scrcpy 전 부팅 완료 대기(180초, 넘으면 `boot_timeout`) | `attach waits as long as orca boots a device`, `android waits for boot_completed before scrcpy` 외 4개 |
| iOS를 밖에서 끄면 멈춘 화면이 남을 수 있다(리뷰 지적) | 10초 동안 JPEG가 없으면 orca 목록을 보고, 꺼졌을 때만 `disconnected` | `ios with no frames for 10s and device not booted goes disconnected` 외 2개 |
| `reboot -p` 끄기 뒤 다음 부팅이 `offline`에 멈춤(이번 실측) | orca `emulator.shutdown` 먼저, 거절될 때만 `reboot -p` | `shutdown asks orca to power off android` 외 3개 |
| 끌 에뮬레이터를 못 찾아도 204 | 404 `not_found`, 화면은 알림 | `shutdown of android that is not running fails`, REST 시험 |
| H.264 디코드 대기열 상한 없음 | 8개(orca 값)면 버리고 다음 키프레임부터 | `full decode queue drops frames until the next key frame` |
| 열기 실패 로그에 원인이 없음 | 이름·adb 상태·orca 코드·errno만 남김(원문 없음). 적합성 시험 로그도 원문 대신 종류 | `open failure log names the cause kind but no raw text` |
| 원격 iOS가 `open_failed`(ECONNREFUSED). 화면 요청에 `agent: false`를 같이 주면 Node 26이 `createConnection`을 무시해 터널 대신 로컬 `streamPort`로 붙음(로컬 iOS는 맥북 serve-sim이 같은 포트라 가려짐) | `agent: false`를 빼서 터널 스트림으로 붙음. 입력 WebSocket은 `ws`가 `createConnection`을 쓰므로 같은 결함이 없음 | `원격 iOS는 streamPort에 직접 붙지 않고 터널로 받는다`(RED → GREEN) |

## 남은 위험

- **iOS 한글·라틴 글자:** orca `emulator.type`에 기댄다. 시뮬레이터 안 입력기가 한국어면 라틴 글자가 자모로 바뀌고(추정, 확인하지 않음), 한글은 들어가지 않는다. 지금 피하는 법: 시뮬레이터의 자판을 영어로 둔다(설정 → 일반 → 키보드). 다음 묶음 시험: `emulator.type`에 `paste: true`를 넘겨 늘 붙여넣기로 보내 보기(orca가 받는 인자).
- **Android 끄기 대체 경로:** orca가 끄기를 거절해 `reboot -p`로 끄면(그 orca가 SDK를 못 찾을 때) quickboot AVD의 다음 부팅이 멈출 수 있다. 그때는 Android Studio에서 Cold Boot하거나 스냅샷을 지운다.
- **adb 서버가 꺼진 기기:** 열기는 터널 adb로 serial을 먼저 찾으므로, 그 기기에 adb 서버가 없으면 orca에 켜 달라고 하기 전에 `adb_not_running`("켜 주세요")이 난다(코드로 확인, 실측하지 않음).
- **iOS `iosReady` 참인데 기기가 없는 경우:** 기기에서 Xcode가 선택돼 있지 않으면 orca가 `iosReady: true`로 답하면서도 기기를 하나도 내지 않는다. krill은 "기기 없음"만 보이고 까닭을 보여 줄 수 없다.
- **Android 정지 화면:** delta를 버린 화면은 다음 키프레임까지 최대 약 5초 멈출 수 있다(scrcpy 2.4에 키프레임 요청이 없음).
- **폰 조합 입력:** Gboard 한국어는 단어 하나를 조합 중으로 두므로, 스페이스·Enter 전에는 기기에 아무것도 가지 않는다.
- **알림이 시트를 가림:** 폰에서 사용량 알림(`Weekly limit 100%`)이 기기 고르기 시트 아래쪽 항목을 덮어 누름을 가로챘다(Playwright 확인).
- **키보드 버튼:** 맥 창에서 화면을 누르면 이미 입력이 켜져, 키보드 버튼을 또 누르면 꺼진다.
- 미룬 사소한 것(리뷰 기록): iOS 입력 WS만 끊기면 다시 열지 않고 한 번 알린 뒤 입력을 버림, 목록을 볼 때마다 터널을 열고 닫음, 끄기 오류 코드·문구 불일치, 탭이 다시 보일 때 이전 상태 배지가 잠깐 남음, Tab·Escape가 칸에 갇힘, Safari의 compositionend 뒤 keydown, 조합 중 줄바꿈 뒤 compositionend가 같은 글자를 또 보낼 수 있음, 폰 기기 시트의 열기 실패 처리 없음, 서버 종료가 시작 한도 타이머로 최대 10초 늦어질 수 있음.
- Windows krill 창에서 기기 칸을 여는 것, 실기 iPhone·Android 브라우저는 확인하지 않았다.
