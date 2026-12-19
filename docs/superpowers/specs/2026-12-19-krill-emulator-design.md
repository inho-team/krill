# krill 시뮬레이터·에뮬레이터 칸 설계

- 날짜: 2026-12-19
- 상태: 사용자 승인(2026-12-19)
- 상위 설계: [2026-12-18-krill-design.md](2026-12-18-krill-design.md)
- 근거: 2026-12-19 탐사 두 번(아래 "확인한 것"). 탐사 코드는 `spikes/emulator-probe/`, `spikes/emulator-tunnel/`(버리는 시험, 커밋하지 않음)

## 1. 의도

개발 중인 앱을 krill 가운데 칸에서 iOS 시뮬레이터와 Android 에뮬레이터로 보고 눌러 보며 테스트한다. 기기는 orca가 켜 둔 기기(맥북, 맥미니, 파일서버)에서 돈다. krill은 그 화면을 가져와 보여 주고, 클릭·키보드를 그 기기로 보낸다. 쓰는 사람이 어느 컴퓨터에서 krill을 열든(맥 창, 나중의 Windows 창, 폰 브라우저) 같은 칸이 보인다. 예를 들어 Windows에서도 맥에서 도는 iOS 시뮬레이터로 테스트할 수 있다.

나중에는 orca의 에뮬레이터 코드를 krill로 옮겨 orca 없이도 돌게 할 예정이다(사용자 계획). 그래서 이번에도 Android 화면 경로는 krill이 직접 갖는다(사용자 결정 2026-12-19, "2번").

## 2. 목표, 비목표, 반목표

**목표**
- 가운데 `+` 메뉴에서 기기를 골라 "기기" 탭을 연다. 탭 안에 기기 화면이 실시간으로 보이고 탭·스와이프·키보드·하드웨어 버튼으로 조작한다.
- iOS: 맥 orca 기기(맥북·맥미니)의 시뮬레이터.
- Android: orca 기기 가운데 Android SDK가 있는 기기(맥·Windows)의 에뮬레이터(AVD).
- 폰 krill에서도 같은 기기 탭을 보고 손가락으로 조작한다.
- 같은 기기를 여러 화면(맥 창과 폰)이 동시에 볼 수 있다.

**비목표**
- krill이 가상 기기를 직접 만드는 것(사용자 결정 2026-12-19: orca가 돌리는 것을 보고 제어).
- Windows에서 iOS를 직접 돌리는 것(iOS 시뮬레이터는 macOS 전용).
- 앱 빌드 파이프라인. 빌드·설치는 지금처럼 터미널과 에이전트가 한다(`xcodebuild`, `npx expo run:*`, `orca emulator install/launch`, `adb install`).
- 소리, 카메라, 센서, 실제 iPhone·Android 실기.
- 새 AVD·시뮬레이터 만들기, SDK 설치. 있는 기기만 고른다.

**반목표**
- 실사용 시뮬레이터·AVD를 시험이 지우거나 바꾼다.
- 폰이 느릴 때 krill 서버 메모리가 계속 쌓인다(영상 밀림).
- 끊긴 뒤에 화면이 멈춘 채로 아무 표시가 없다.
- 인증 없이 기기 화면·입력이 외부 주소에 열린다.

## 3. 확인한 것(2026-12-19 탐사, 맥북 orca 1.4.310, krill 페어링 연결)

- `emulator.availability`, `emulator.listDevices`, `emulator.listSimulators`, `emulator.list`가 페어링 연결로 된다. 파일서버(Windows)는 `available: false`, `androidSdkMissing`.
- `emulator.attach { device, backend: 'ios' }`가 시뮬레이터를 부팅하고 serve-sim 주소를 돌려준다: `streamUrl`(MJPEG), `wsUrl`(입력), `axUrl`, `streamCodec: 'mjpeg'`. 모두 그 기기의 `127.0.0.1:3100`.
- `emulator.tap`, `emulator.button`, `emulator.type`은 된다. `emulator.gesture`는 `emulator_no_active`로 거절된다(orca 화면이 보고 있을 때만 받는 것으로 보임).
- `network.portForward`(스트리밍 RPC)를 krill 페어링으로 열 수 있다. 필요한 것은 client capability `network.portForward.v1`, `network.browserTunnel.window.v2`.
  - 터널로 serve-sim MJPEG를 받았다. 부팅 중 36fps, 정지 화면 4fps, 약 2MB/s.
  - 입력 WebSocket으로 보낸 스와이프(`0x03` 태그 + JSON, 좌표 0..1)가 먹혔다.
  - 터널로 그 기기의 adb(5037)에 붙어 `host:devices`가 됐다.
  - scrcpy-server v2.4를 올려 H.264(576×1280) 영상을 받았다.
  - orca가 거절하는 목적지는 자기 런타임 포트, 바깥 주소, 닫힌 포트뿐이다.
- orca 코드 주석상 페어링한 상대에게는 iOS 화면만 넘긴다(`AttachParams.backend`). Android 화면은 krill이 adb·scrcpy로 직접 받아야 한다.
- 탐사는 모두 같은 맥북 안에서 했다. 원격 기기 지연과 Windows 호스트는 확인하지 않았다.

## 4. 접근 방식

| 방식 | 내용 | 판단 |
| --- | --- | --- |
| **A. orca 터널 하나로(선택)** | iOS는 orca `emulator.*`로 켜고, serve-sim 포트를 `network.portForward`로 가져온다. Android는 같은 터널로 그 기기의 adb(5037)를 가져와 krill 서버가 scrcpy를 직접 돌린다. | 사용자 선택(2026-12-19). 원격 기기에 따로 깔 것이 없고, 나중에 orca를 떼어 낼 때 터널만 바꾸면 된다. |
| B. 기기마다 중계 서버 | orca 터미널로 ws-scrcpy 같은 서버를 띄우고 그 포트를 가져온다. | 기기마다 설치·정리가 생기고 그 서버에는 인증이 없다. |
| C. Android는 맥북만 | 터널 없이 krill 서버 기기에서만. | 다른 기기의 Android가 빠진다. |

## 5. 구성

```
웹(맥 창·폰) ──krill WS(영상·입력)──▶ krill 서버(맥북)
                                        ├─ orca RPC: emulator.* (목록·켜기·끄기·iOS 버튼)
                                        └─ orca 터널 network.portForward
                                             ├─ iOS: 그 기기 127.0.0.1:3100 (serve-sim MJPEG·입력 WS)
                                             └─ Android: 그 기기 127.0.0.1:5037 (adb → scrcpy 영상·제어)
```

### 5.1 `packages/orca-client`
- **터널 클라이언트:** orca의 클라이언트 터널 코드(약 15파일, 1,660줄: 프레임 코덱, 스트림 상태, 연결 창, 하트비트)를 가져와 `NOTICE.md`에 고정 커밋과 함께 적는다. `openTunnel(conn): Tunnel`, `tunnel.open({ host: '127.0.0.1', port }): Duplex`를 낸다. 연결할 때 위 두 capability를 알린다.
- **에뮬레이터 RPC 감싸기:** `availability`, `listDevices`, `attach`, `kill`, `tap`, `type`, `button`, `rotate`의 응답을 zod로 검증한다. 모르는 응답은 메서드 이름과 값을 담은 오류로 올린다(프로젝트 규칙).
- **adb 클라이언트:** 터널 Duplex 위에서 adb 스마트 소켓(`host:*`, `host:transport:*`, `shell:`, `sync:` push, `localabstract:`)을 쓰는 최소 클라이언트. 탐사의 직접 구현을 정리한다. 외부 라이브러리를 쓸지는 빌더가 정한다(§10).
- **scrcpy:** orca의 `scrcpy-server-deploy`, `scrcpy-stream-session`, `scrcpy-video-frame-parser`, `scrcpy-control-protocol`을 가져와 adb 클라이언트 위에서 돌린다. scrcpy-server jar는 orca와 같은 판(v2.4)을 krill 앱에 함께 넣는다(Apache-2.0, 고지 추가). 데스크톱 설치본은 jar와 고지를 앱 자원 폴더 `scrcpy/`에 싣고 그 경로를 서버(`scrcpyJarPath`)에 넘긴다. 묶은 main에서는 orca-client의 vendor 상대 경로가 맞지 않기 때문이다(최종 수정).
- **적합성 시험:** 시험 기기(맥북·맥미니)에서 시험용 시뮬레이터·AVD를 만들어 쓰고 끝나면 지운다(§9).

### 5.2 `packages/server`
- **기기 목록:** `GET /api/v1/hosts/:id/devices`. iOS는 `emulator.listDevices`, Android는 터널 adb의 `host:devices`와 orca `emulator.listDevices`(AVD 목록)를 합친다. 항목: `{ hostId, platform: 'ios'|'android', id, name, state }`.
- **기기 열기:** `POST /api/v1/hosts/:id/devices/:deviceId/open`.
  - 워크트리에 묶지 않는다(사용자 결정 2026-12-19). `emulator.attach`에 `worktree`를 넘기지 않으므로 그 기기의 orca 창은 그대로 있고, orca 워크트리의 활성 기기도 바뀌지 않는다.
  - iOS: `emulator.attach { device, backend: 'ios' }` → 돌려받은 포트를 터널로 연다.
  - Android: 기기가 꺼져 있으면 orca `emulator.attach { device, backend: 'android' }`로 켜 본다. orca는 부팅 완료까지 attach 안에서 기다리므로(최대 180초) krill은 attach RPC 한도를 orca `EMULATOR_ATTACH_RPC_TIMEOUT_MS`와 같은 240초로 둔다(iOS도 같음). orca가 실패로 답했을 때만 "그 기기의 orca에서 켜 주세요"(`android_boot_refused`)를 보이고, 시간 초과·연결 오류는 `open_failed`로 둔다(최종 수정, 2026-12-19). 내 판단: orca에는 숨은 터미널이 없어 대체 경로가 사용자 orca에 터미널을 남긴다.
  - Android scrcpy 전에 터널 adb `getprop sys.boot_completed`를 1초마다 보고, 1이 될 때까지 상태를 `starting`(다시 연결 중이면 `reconnecting`)으로 둔다. 180초를 넘으면 `error`/`boot_timeout`. 부팅 중인 기기를 다시 열 때 scrcpy 서버가 곧바로 끝나 `open_failed`가 나던 것을 막는다(최종 수정).
- **화면 세션:** 기기마다 세션 하나를 두고 보는 화면들이 나눠 쓴다. 마지막 화면이 닫히고 1분이 지나면 세션(터널 스트림, scrcpy)을 닫는다. serve-sim 도우미와 기기는 그대로 둔다. 탭을 닫아도 기기는 꺼지지 않는다.
- **기기 끄기(내 판단):** 도구 줄의 끄기는 기기 자체를 끈다. iOS·Android 모두 orca `emulator.shutdown`을 부른다(Android는 orca가 그 기기에서 `adb emu kill`). `emu kill`은 에뮬레이터 콘솔 포트(5554 등)에 붙는 명령이라 krill이 5037 터널로 직접 보낼 수는 없다(Task 6 판단). Task 6은 터널 adb `shell:reboot -p`를 썼지만, 최종 실측에서 quickboot AVD가 꺼지는 중인 화면을 스냅샷으로 저장해 다음 부팅이 그 스냅샷을 읽고 adb `offline`에 멈췄다(2026-12-19). 그래서 `reboot -p`는 orca가 실패로 답할 때(그 orca가 SDK를 못 찾음 등)만 쓴다. 켜진 에뮬레이터를 찾지 못하면 404 `not_found`로 알린다(끈 척하지 않는다). 확인 버튼을 한 번 더 누르게 하고, 그 기기를 쓰는 orca 칸·에이전트도 끊긴다고 적는다. `emulator.kill`(도우미만 멈춤)은 krill에서 부르지 않는다.
- **영상 중계:** krill WS의 바이너리 메시지로 보낸다.
  - iOS: JPEG 한 장 단위.
  - Android: H.264 패킷과 설정(SPS·PPS).
  - 대역폭(내 판단): Android는 scrcpy `max_size`를 폰 1024·데스크톱 1600, 비트레이트 4Mbps로 시작한다(세션 하나를 화면들이 나눠 쓰므로 세션을 연 첫 화면 기준). iOS MJPEG는 serve-sim 그대로 보낸다(정지 화면에서는 4fps로 줄어든다). LTE에서 부족하면 다음 묶음에서 서버 재압축을 검토한다.
  - 화면별로 "최신 프레임 한 장"만 대기시켜, 느린 화면은 중간 프레임을 버린다. H.264는 키프레임 전까지 버린다.
  - 버린 뒤 키프레임을 따로 요청하지 않는다. scrcpy 2.4 제어 메시지에는 키프레임 요청이 없다. 대신 새로 붙는 화면에는 세션이 들고 있는 마지막 config + 키프레임 + 그 뒤 delta를 바로 보낸다. delta를 버린 화면은 다음 키프레임까지 멈춘다. scrcpy의 키프레임 주기는 프레임 수 기준이라, 정지 화면에서는 최대 약 5초 멈출 수 있다(Task 4 관찰, Task 6 판단 2026-12-19).
  - 터널 창 보충(`settleRead`)은 서버가 프레임을 받아 대기열에 넣은 시점에 한다. 화면 속도와 무관하게 서버 메모리는 기기당 프레임 몇 장으로 묶인다.
- **입력:** 화면이 krill WS로 `{ type: 'touch', phase, x, y }`(0..1), `{ type: 'key', … }`, `{ type: 'text', text }`, `{ type: 'button', name }`, `{ type: 'rotate' }`를 보낸다.
  - iOS: 터치·키는 serve-sim 입력 WS, 버튼·회전은 `emulator.button`·`emulator.rotate`.
  - Android: scrcpy 제어 소켓.
- **iOS 멈춤 감시:** live iOS 세션에 JPEG가 10초 동안 오지 않으면(정지 화면도 초당 약 4장이 온다) orca `emulator.listDevices`로 그 시뮬레이터를 본다. 켜져 있지 않으면 `disconnected`, 켜져 있거나 목록을 못 읽으면 끊지 않고 다시 기다린다. 실측에서는 `simctl shutdown` 뒤 MJPEG가 6–8초 안에 끝나 이 감시가 나서지 않았다. 안전망이다(최종 수정).
- **끊김:** 터널이 끊기면 세션 상태를 `reconnecting`으로 알리고, 새 터널로 다시 열고, scrcpy를 새로 띄운다. 30초 안에 못 붙으면 `disconnected`와 다시 열기 버튼.
- **외부(폰):** 기존 기기 쿠키 인증을 그대로 쓴다. 폰도 기기 탭을 열고 조작할 수 있다(git 동작처럼 막지 않는다).

### 5.3 `packages/protocol`
- `DeviceSummary`, `DeviceSession` 상태(`starting|live|reconnecting|disconnected`), 입력 메시지, 영상 프레임 머리(코덱, 크기, 키프레임 여부)를 zod로 정의한다.

### 5.4 `apps/web`
- **탭 종류 `device`:** `+` 메뉴에 `New simulator` 항목을 둔다(새 터미널·새 에이전트 옆). 누르면 기기 고르기가 열린다. 그 워크트리의 기기(orca)를 기본으로 하고, 다른 기기의 기기도 고를 수 있다. 플랫폼별로 묶고 켜짐/꺼짐을 표시한다.
- **기기 칸:** 기기 테두리 안에 화면을 두고, 위에 도구 줄(홈, 뒤로(Android), 회전, 키보드 입력 켜기, 끄기)을 둔다. 화면 모양과 조작 느낌은 orca 시뮬레이터 칸을 기준으로 한다(`docs/references/orca/src/renderer/src/components/emulator-pane/`, MIT, 필요한 부분을 가져온다).
- **영상 그리기:** iOS JPEG는 `createImageBitmap`으로 캔버스에 그린다. Android H.264는 WebCodecs `VideoDecoder`로 푼다.
- **입력:** 마우스 누름·끌기·뗌 → 터치 begin/move/end. 휠 → 스크롤 스와이프. 칸에 초점이 있을 때 키보드 → 키·글자.
- **폰:** 세션 화면에서 기기 탭을 열면 화면 폭에 맞춰 기기 화면을 그리고, 손가락 터치를 그대로 보낸다. 도구 줄은 아래로 접는다.
- **상태 표시:** `starting`(부팅 중), `reconnecting`, `disconnected`(다시 열기), `error`(다시 열기), Android SDK 없음·serve-sim 없음 같은 orca `availability` 메시지.
  - H.264 디코더 대기열(`decodeQueueSize`)이 8(orca `AVCC_MAX_DECODE_QUEUE`)에 이르면 패킷을 버리고 다음 키프레임부터 다시 그린다(최종 수정).
  - 서버가 보내는 오류 코드 외에 화면이 스스로 정하는 코드 `decode_failed`가 있다. H.264 디코더가 출력 없이 오류를 여러 번 내거나 설정에 실패하면 화면이 `error`/`decode_failed`로 바꾸고 다시 열기를 보인다(Task 7).
- 시안에 없는 화면이므로 시안 토큰으로 만들고 확인 때 보여 준다(상위 설계 B1 규칙과 같음).

## 6. 핵심 규칙
- 웹 UI는 orca·serve-sim·scrcpy 형식을 모른다. krill 형식(§5.3)만 쓴다.
- 기기마다 실제로 돌리는 것은 그 기기의 orca다. krill은 새 시뮬레이터·AVD를 만들지 않는다.
- 터널로 여는 목적지는 attach가 알려 준 serve-sim 포트와 adb 포트(5037)뿐이다. 웹이 주소·포트를 정하지 못한다.
- 에이전트는 지금처럼 `orca emulator`(iOS)와 `adb`(Android)로 같은 기기를 조작한다. krill이 워크트리에 묶지 않으므로 에이전트는 기기 id를 지정한다(`orca emulator tap … --device <id>`, `adb -s <serial>`). 기기 칸 도구 줄에 기기 id 복사 버튼을 둔다. krill 칸은 그 결과를 실시간으로 보여 준다.

## 7. 제약
- iOS는 macOS orca 기기에서만. Windows 기기에서는 iOS 항목을 보이지 않는다.
- Android는 그 기기에 Android SDK와 AVD가 있어야 한다. 없으면 orca `availability` 메시지를 보여 준다. 지금 파일서버는 SDK가 없다.
- 원격 기기에서 터널 처리량 상한은 스트림 창(v2 2MiB) ÷ 왕복 시간이다. v2를 모르는 옛 orca(256KiB)에서는 MJPEG가 밀릴 수 있다. 연결된 orca가 v2를 받지 않으면 경고한다.
- 페어링 터널은 `host-admin` 권한이 필요하다. krill 페어링은 이미 이 권한으로 붙는다(탐사 확인).

## 8. 첫 묶음 범위
1. orca-client: 터널, 에뮬레이터 RPC, adb, scrcpy와 적합성 시험.
2. 서버: 목록·열기·화면 세션·중계·입력·끊김.
3. 웹: 기기 탭(맥 창), 기기 고르기, iOS·Android 그리기와 입력.
4. 폰: 기기 탭 보기·터치.
5. e2e와 결과 문서.

## 9. 검증
- **적합성(맥북, 맥미니):**
  - iOS: 시험용 시뮬레이터 `krill-conf-sim-*`를 만들어 attach → 터널 MJPEG 프레임 수신 → 입력 WS 스와이프로 화면이 바뀜 → kill·삭제.
  - Android: 시험용 AVD `krill-conf-avd-*`를 만들어 켜기 → 터널 adb `host:devices` → scrcpy H.264 키프레임 수신 → 제어 탭 → 종료·삭제.
  - 정리 스크립트는 지우기 전에 대상을 출력하고, 이름이 시험 접두어로 시작할 때만 지운다.
- **가짜 API e2e:** 기기 고르기, 기기 탭 크기, 가짜 JPEG·H.264 프레임 그리기, 클릭 → 터치 메시지, 느린 화면에서 프레임 버림.
- **실제 e2e(맥북):** 시험 시뮬레이터를 krill 탭으로 열어 탭 → 화면 변화. 폰 크기(390×844)에서도 같은 확인.
- **원격:** 맥미니 시뮬레이터를 맥북 krill에서 열어 fps·지연을 잰다. 결과 문서에 남긴다.

## 10. 빌더에게 맡기는 것
- adb 클라이언트를 직접 둘지 Tango ADB(`@yume-chan/adb`) 같은 라이브러리를 쓸지.
- 영상 프레임의 krill WS 바이너리 형식 세부, 화면 세션 유휴 시간 상수.
- 기기 테두리 그림, 도구 줄 아이콘, 시안에 없는 화면 문구(한국어·영어).
- serve-sim 입력 WS의 정확한 메시지 형식(탐사의 `0x03` + JSON을 출발점으로 orca 코드에서 확정).
