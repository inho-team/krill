# orca 분석 (v1.4.295)

## 요약

- 메모리 부담의 기본 층은 Electron이다. 앱 번들 경로 35개 프로세스의 footprint 소계 중앙값은 3,030.20 MB이고, 이 중 Electron main 980.00 MB, Chromium GPU 880.00 MB, renderer 493.00 MB, utility 3개 422.00 MB가 크다([메모리 측정](#앱-번들-경로의-프로세스별-중앙값)).
- 보조 프로세스는 플러그인 호스트 49.00 MB, AI Vault 세션 스캐너 110.00 MB, `orca-sidecar` 31.00 MB, 메뉴 막대 13.00 MB, `orca-provider-exec` 24개 합 28.36 MB(모두 footprint)로 단일 크기는 작다.
- 독립 PTY 데몬은 현재 세대 1개가 footprint 51.00 MB인데, 이전 프로토콜 5세대가 계속 떠 있어 합계 466.00 MB를 쓴다. 정리되지 않은 이전 세대의 비용이 현재 세대의 약 9배다([PTY 데몬 표](#독립-pty-데몬과-보조-실행-파일)).
- 전체 사용량은 에이전트 프로세스 트리가 좌우한다. 진단 중앙값에서 전체 15,516.23 MB 중 에이전트 프로세스 트리가 11,915.44 MB, 앱이 2,808.99 MB, 터미널 트리가 791.62 MB였다([진단과의 차이](#orca-자체-진단과의-차이)).
- 기능별 메모리는 대부분 공유 프로세스 안에 있어 단독 수치를 측정하지 못했다. 각 기능의 `### 메모리 기여`에는 해당 표의 값을 인용하고 분리 불가 여부를 적었다.
- 상시 상주 기능: git 로직, bot 컨트롤러, CLI의 RPC 서버, orchestration runtime, agent usage 한도 서비스, caffeinate 서비스는 Electron main(서버면 `orcad`)에 상주한다.
- 요청 때 뜨는 기능: CLI 프로세스(호출 때만), computer use(첫 요청 때 생성, 측정 시점에는 미실행), `agent-browser` 세션(첫 명령 때 생성, 유휴 10분 뒤 만료), agent usage 분석 store(유휴 2분 뒤 해제), cli update 탐침과 installer(일시 프로세스).
- 난이도 상: browser(Chromium 패널·프로필·확장을 OS webview로 재현), bot(기억·백그라운드 실행·커넥터 범위), orchestration(TUI 깨우기와 재시작 시 멱등성), computer use(앱별 접근성·비공개 API·권한).
- 난이도 중: git(동시성 제한·forge 다중 지원·diff UI), cli(명령 표면과 출력 계약), browser use(외부 바이너리 연결, 패널 탭 공유 시 browser에 종속), agent usage(공급자별 인증과 중복 집계), cli update(에이전트별 예외).
- 난이도 하: caffeinate(OS API 한두 개와 에이전트 상태 기반 lease 로직).

## 구조 개요

### 데스크톱과 보조 프로세스

Electron main은 앱 창과 런타임 RPC 서버를 띄운다. UI는 React renderer에서 실행되고, 메인 창은 preload와 샌드박스를 설정한다. preload를 거치는 Electron IPC와 외부 클라이언트가 쓰는 런타임 RPC가 함께 존재한다. Chromium GPU와 utility는 별도의 Helper 프로세스로 관찰됐다. 인자에 타입이 나온 utility 세 개의 세부 역할은 확인하지 못했다. [메인 창](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/window/createMainWindow.ts#L128-L168) [React 진입점](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/main.tsx#L6-L25) [main IPC 등록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/main-process-ipc-bootstrap.ts#L15-L36) [런타임 초기화](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/runtime-startup/main-process-runtime-launch.ts#L59-L99)

- 플러그인 호스트와 AI Vault 세션 스캐너는 각각 Node 자식 프로세스로 분리한다. 파일 감시는 Rust로 작성한 `orca-sidecar`가 맡고, 변경 이벤트를 묶어 줄바꿈으로 구분한 JSON을 표준 입출력으로 전달한다. macOS 메뉴 막대도 Swift 실행 파일로 분리한다. [플러그인 시작](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/plugins/workers/parent-process/plugin-host-process.ts#L35-L69) [스캐너 시작](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ai-vault/scan-service/session-scanner-service-spawn.ts#L73-L101) [파일 감시](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/orca-sidecar/README.md#L3-L13) [메뉴 막대 리소스](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/config/scripts/native-build/macos/build-menu-bar-macos.mjs#L1-L42)
- `agent-browser`는 브라우저 명령을 수행하는 별도 실행 파일이다. 데스크톱 브리지는 `execFile`로 실행하고 JSON 응답을 읽는다. `Orca Computer Use.app`은 macOS 네이티브 접근성 기능을 제공하는 별도 앱 번들이다. Orca는 필요할 때 로컬 소켓을 열고 네이티브 제공자에 요청한다. [브라우저 명령 실행](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-bridge-raw-process.ts#L14-L84) [보조 앱 패키징](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/config/electron-builder.config.cjs#L927-L935) [네이티브 소켓 시작](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/macos-native/macos-native-provider-client.ts#L172-L217)
- `orca-provider-exec`은 에이전트 제공자 실행에 쓰이는 네이티브 보조 프로세스다. 이 실행 파일은 명령을 시작하고 소유자 감시와 종료 처리를 지원한다. 메모리 표의 개수는 제공자 세션 개수와 별개다. [실행 경로](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/provider-exec/provider-exec.c#L1942-L2018) [감시 준비](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/provider-exec/provider-exec.c#L2155-L2190)

### `orcad`와 PTY 데몬

`orcad`는 Electron 창 없이 프로필 상태, 터미널 복구, 에이전트 실행 환경과 RPC를 초기화하는 헤드리스 런타임 호스트다. TypeScript 서버를 Node용으로 번들한다. `orca serve`가 시작할 런타임은 설치와 실행 환경에 따라 달라진다. 예를 들어 패키징된 macOS에서는 페어링된 클라이언트의 앱 업데이트를 지원하기 위해 Electron serve 경로를 유지한다. 이 때문에 모바일의 상대는 실행 환경에 따라 데스크톱 main의 RPC 서버 또는 `orcad`의 RPC 서버가 된다. [독립 호스트 진입점](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/orcad/host-runtime/orcad-entry.ts#L12-L28) [프로필 초기화](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/backend/core-runtime-activation.ts#L119-L126) [터미널 복구와 RPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/backend/core-runtime-activation.ts#L264-L292) [Node 번들 설정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/config/scripts/orcad-distribution/server-bundle/build-orcad.mjs#L232-L267) [serve 선택](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/runtime/serve/startup/serve-orcad-launch.ts#L30-L74)

독립 PTY 데몬은 터미널을 소유한다. macOS의 서명된 launchd 헬퍼 경로는 앱 업데이트를 거쳐도 터미널 서비스를 유지하도록 설계됐다. 데몬은 별도로 소켓을 게시하고 접속을 받는다. 로컬 RPC 소켓과 원격 WebSocket은 런타임 RPC 계층에서 관리한다. Rust ADE에서도 GUI 재시작과 PTY 수명을 분리하고, 모바일 소켓이 끊겼을 때 연결에 딸린 구독만 정리하는 계약을 우선 정의할 수 있다. [PTY 데몬 시작](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/daemon-entry.ts#L180-L205) [launchd 헬퍼](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/executable-host/macos/macos-daemon-launchd.ts#L131-L153) [소켓 소유권](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/AGENTS.md#L3-L19) [로컬 및 원격 RPC 전송](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-lifecycle.ts#L80-L148) [연결 종료 시 구독 정리](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-lifecycle.ts#L305-L324)

### 원격 접속과 relay

- **직결.** 데스크톱은 기본적으로 loopback에 바인딩한다. 네트워크 페어링을 선택하면 QR에 주소를 싣기 전에 LAN 접근을 연다. 모바일의 직결 클라이언트는 호스트 주소로 WebSocket을 열고, 페어링으로 받은 호스트 공개키를 기준으로 상위 계층의 종단 간 암호화(E2EE) 세션을 맺는다. 데스크톱의 관리형 원격 호스트에는 SSH 터널을 검증해 연결하는 경로도 있다. [기본 바인딩](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/runtime-startup/main-process-runtime-launch.ts#L60-L92) [LAN 페어링](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-mobile-pairing.ts#L50-L69) [SSH 터널의 연결 대상](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ssh/runtime-access/runtime-ssh-access-verification.ts#L6-L22) [직결 클라이언트](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/rpc/direct-rpc-connect.ts#L14-L29) [WebSocket과 인증](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/rpc/rpc-client-socket-session.ts#L181-L230) [SSH 런타임 접근](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ssh/runtime-access/runtime-ssh-access.ts#L119-L190)
- **Relay 접속.** 호스트는 relay에 제어 WebSocket을 열고 등록한다. 휴대전화가 relay에 연결하면 relay는 초대 또는 재접속 자격 증명을 검사하고, 등록된 호스트에 `conn-open`을 보낸다. 호스트는 별도 데이터 WebSocket을 열고 연결 티켓과 세대 번호로 대기 중인 연결에 합류한다. relay는 두 데이터 소켓을 연결해 프레임을 중계한다. 모바일 RPC와 터미널 데이터는 휴대전화와 호스트 사이에서 E2EE로 전달된다. 호스트 제어 채널과 휴대전화별 데이터 채널을 분리했으므로, 제어 채널 관리와 개별 스트림의 흐름 제어를 독립적으로 다룰 수 있다. [호스트 제어 연결](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/mobile-cloud-relay/control-channel/relay-control-client.ts#L58-L74) [휴대전화 자격 증명 검사](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/apps/relay/src/connections/host-session-registry.ts#L1040-L1087) [conn-open 전송](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/apps/relay/src/connections/host-session-registry.ts#L1017-L1040) [호스트의 데이터 소켓 개설](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/transports/relay-transport.ts#L178-L220) [호스트 데이터 접속](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/transports/relay-data-socket-opener.ts#L118-L144) [소켓 연결](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/apps/relay/src/connections/host-session-registry.ts#L1242-L1274) [릴레이 세션의 암호화 RPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/relay/mobile-relay-rpc-session.ts#L249-L300)
- **클라우드 쪽 역할.** 소스에는 라우팅을 담당하는 edge Worker와 relay 서버가 있다. edge 구현에서도 호스트 제어 소켓과 양측 데이터 소켓을 별도 객체에서 다룬다. relay 서버는 세대별 제어 연결을 관리하고, 전달 큐의 상한과 느린 소켓 처리 기준을 적용한다. 브리지 구성 요소는 클라우드 서비스에 있으며, 아래 표의 로컬 앱 메모리에는 해당 서버 비용이 포함되지 않는다. [edge 라우팅](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/apps/relay-edge/src/index.ts#L1-L20) [relay 연결 세대와 복구](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/apps/relay/src/connections/host-session-registry.ts#L2442-L2464) [프레임 큐 상한](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/apps/relay/src/connections/splice-forwarder.ts#L190-L226)

### 모바일 런타임과 Flutter 후보

Orca의 iOS·Android 클라이언트는 Expo와 React Native로 구성된다. 웹 클라이언트도 빌드에 포함할 수 있으며, WebSocket 리스너의 HTTP 경로에서 정적 파일을 제공한다. 모바일에서 필요한 계약은 다음과 같다. [모바일 의존성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/package.json#L28-L79) [웹 클라이언트 제공](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/transports/websocket/ws-transport.ts#L223-L238)

1. **페어링과 자격 증명.** 네이티브 앱은 QR의 직결 주소와 relay 초대가 모두 있으면 두 경로에서 호스트 상태 RPC를 시도해 먼저 성공한 경로를 채택한다. 동시에 성공하면 직결을 우선한다. QR로 받은 페어링 티켓으로 인증한 소켓에서 티켓을 장기 장치 토큰으로 교환할 수 있다. Relay를 쓸 때는 호스트에 재접속 자격 증명을 등록하고 설치 상태와 주소를 확인한 뒤 저장한다. 기기 키 인증을 지원하는 호스트에는 Ed25519 장치 키 인증을 사용할 수 있다. 네이티브 앱은 페어링 비밀을 SecureStore에 둔다. 직접 만들 ADE는 호스트 신원 확인, 기기별 등록과 해지, 재접속 자격 증명, 보안 저장소를 서버와 앱 양쪽의 계약으로 정해야 한다. [직결 및 relay 후보](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/pairing/pre-profile-pairing-coordinator.ts#L183-L243) [직결 우선 규칙](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/pairing/pairing-candidate-race.ts#L42-L79) [티켓 교환](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-pairing-ticket-exchange.ts#L8-L20) [relay 설치 확인](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/pairing/pre-profile-pairing-coordinator.ts#L261-L314) [장치 키 인증](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/rpc/rpc-client-socket-session.ts#L197-L230) [네이티브 보안 저장소](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/host-credentials/pairing-keychain.ts#L1-L27)
2. **전송과 메시지.** 직결과 relay 모두 WebSocket 위에서 인증된 세션으로 JSON RPC와 바이너리 프레임을 운반한다. 요청은 ID와 메서드로 식별하고, 스트리밍 메서드는 한 요청에 여러 응답을 낼 수 있다. E2EE v2는 Curve25519로 공유 비밀을 만들고 HKDF로 세션 키를 파생한다. 프레임은 기본적으로 NaCl secretbox로 인증·암호화하며, 양쪽이 지원하면 AES-256-GCM을 협상할 수 있다. 프레이밍은 방향, 페이로드 종류와 카운터를 확인한다. 호스트는 인증된 권한과 모바일 메서드 허용 목록을 적용한다. Flutter 구현에서는 Dart가 요청 추적, 구독, 재접속, 바이너리 분기를 맡도록 설계할 수 있다. Orca 호환성이 요구될 때는 암호화 프레임과 세션 협상까지 동일해야 한다. [직결 송신](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/rpc/rpc-client-socket-session.ts#L59-L105) [RPC 디스패치](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-websocket-dispatch.ts#L98-L137) [클라이언트 키 합의](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/remote-runtime/e2ee/paired-e2ee-v2-client-session.ts#L81-L118) [암호화 프레이밍](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/remote-runtime/e2ee/mobile-e2ee-v2-framing.ts#L55-L121) [모바일 허용 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-mobile-method-allowlist.ts#L1-L4)
3. **터미널 동기화와 렌더링.** 모바일 `terminal.subscribe`에는 바이너리 스트림이 필요하다. 프레임의 스트림 ID와 시퀀스로 스냅샷 청크와 후속 출력을 연결하고, 입력·창 크기·출력 ACK도 전송한다. 스냅샷은 화면과 스크롤백을 다시 그리는 데 쓰이며, 클라이언트는 이후 출력부터 적용한다. 휴대전화는 네이티브 UI 안의 WebView에 이미 확보한 데이터를 넘기고 xterm.js로 렌더링한다. Flutter에서도 같은 역할 분리를 채택할 수 있다. iOS·Android에서 조합 중인 한글 입력, 키보드 표시와 회전에 따른 resize, 앱 복귀 뒤 스냅샷 복구를 구현으로 검증해야 한다. [모바일 구독 요구](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/terminal/terminal-subscribe-method.ts#L15-L42) [프레임 규약](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/terminal/stream/terminal-stream-protocol.ts#L9-L105) [스냅샷 적용과 이어받기](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/terminal/session/streaming/terminal-stream-resume.ts#L83-L142) [WebView 메시지 브리지](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/terminal/webview/TerminalWebView.tsx#L19-L99) [터미널 엔진](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/terminal/document/document-host-seams.ts#L83-L105)
4. **에이전트 스트리밍.** 구조화된 채팅은 `agentSession.subscribe`로 읽는다. 호스트는 초기 스냅샷과 진행 중인 이벤트를 내보내고, 지원하는 클라이언트에는 커서로 이어받기와 텍스트 덧붙이기를 제공한다. 목록용 상태는 `agentSession.subscribeStatus`로 별도 구독한다. PTY에서 동작하는 에이전트는 터미널 구독으로 출력과 입력을 처리할 수 있다. Rust 서버와 Flutter 앱 사이에서는 대화 메시지 ID와 재생 커서, 실행 상태, 입력 요청을 명시적인 데이터로 다룰 수 있다. [대화 구독과 커서](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/structured-sessions/subscriptions/structured-agent-session-subscribe-method.ts#L24-L102) [목록 상태 구독](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/structured-sessions/subscriptions/structured-agent-session-status-stream.ts#L1-L17) [모바일 대화 구독](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/session/native-chat/agent-session/mobile-structured-transcript-subscription.ts#L13-L35)
5. **백그라운드와 푸시.** 앱은 백그라운드로 들어갈 때 relay 연결을 잠시 유지할 수 있지만 유예 기간이 끝나면 중단한다. 다시 활성화되면 재연결과 직결 경로 탐색을 재개한다. 앱은 `notifications.registerPush`로 호스트에 장치의 APNs 또는 FCM 토큰을 등록한다. 푸시 게이트웨이는 토큰 유형에 맞는 제공자에 알림을 보낸다. ADE 서버에는 연결 중단과 별개로 작업을 이어가는 세션 수명, 재구독에 쓸 상태, 푸시 등록과 발송이 필요하다. 모바일에는 권한과 기기 토큰 갱신, 알림에서 해당 세션 열기, 복귀 시 재동기화가 필요하다. [복귀 처리](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/relay/mobile-relay-background-grace.ts#L83-L114) [백그라운드 후 중단](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/transport/relay/mobile-relay-background-grace.ts#L174-L208) [토큰 등록 RPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/notifications/push-registration/mobile-push-registration-operations.ts#L16-L36) [네이티브 푸시 토큰](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/notifications/push-registration/push-token.ts#L7-L48) [APNs 및 FCM 발송](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/apps/push/src/delivery/push-dispatcher.ts#L19-L36)

Orca는 모바일 UI, 터미널 엔진, 호스트 런타임을 분리할 수 있다는 구현 사례다. Flutter를 1순위로 둘 근거는 Dart로 구성한 화면과 상태 관리 위에 이 계약을 유지하고, 터미널에는 WebView 기반 xterm.js를 재사용할 수 있다는 설계에 있다. Flutter 확정 전에는 두 운영체제에서 동일한 시나리오를 검증한다. 같은 호스트에 등록한 뒤 긴 터미널 출력을 수신하면서 입력·resize를 보내고, 백그라운드에서 푸시를 받은 다음 복귀해 터미널과 대화를 복구하는 시나리오다.

#### 앱 화면 (앱 관찰, Android 0.0.71)

Play 설치본 0.0.71을 페어링 없이 열어 본 결과다. 분석 기준 소스의 모바일 버전은 0.0.73이라 문구가 조금 다를 수 있다. 데모 모드는 없고, 페어링 뒤 화면은 [모바일 문서](https://orca.dev/docs/mobile)와 그 [포스터 이미지](https://media.orca.dev/docs/posters/orca-mobile.jpg)로 보완했다(공식 사이트 기준). 포스터는 통계 카드·Desktops·Resume·Account usage·Quick actions로 된 이전 홈 화면이라 0.0.71의 탭 구성과 다르다.

- **첫 화면과 탭:** 첫 화면은 "Connect your desktop" 3단계 안내(데스크톱 Settings → Mobile에서 QR 생성, 스캔, 연결)다. 페어링은 QR 스캔과 코드 붙여넣기를 모두 지원한다. 하단 탭은 Feed·Bots·Agents·Usage·Automations 다섯 개이고, 페어링 전에는 모두 빈 상태다.
- **터미널 크기:** 폰에서 터미널을 쓰는 동안 데스크톱 터미널은 폰 크기로 줄어든다. Terminal 설정의 "When you leave the app"은 앱을 떠난 뒤의 처리를 고르는 항목으로, 선택지는 `Phone size`(폰 크기를 계속 유지)와 `After 1 minute`·`After 5 minutes`·`After 30 minutes`(그 시간이 지나면 데스크톱 크기로 복원)다([선택지 autoRestoreFitOptions](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/app/terminal-settings.tsx#L43-L56)). 이 값은 페어링한 컴퓨터(host)마다 따로 저장한다([host별 값 읽기·저장](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/app/terminal-settings.tsx#L142-L194), [host별 행](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/app/terminal-settings.tsx#L243-L266)). 설정 화면 설명은 "Phone size keeps CLI tools from redrawing."이다. 폰 세션이 끝났는데 폰 크기가 남아 있으면 데스크톱 터미널에 "Still sized for your phone" 배너와 Restore·Restore all 버튼이 떠서 직접 되돌릴 수 있다([데스크톱 배너](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx#L93-L109)). 글꼴 크기는 핀치로 바꾸고 그 기기에만 적용된다.
- **Chat UI:** Claude·Codex 등 지원 에이전트 세션을 원시 CLI 대신 채팅 화면으로 여는 기기 기본값이 있고, 기본은 Off다. 세션 탭을 길게 눌러 그 탭만 바꿀 수 있다([모바일 문서](https://orca.dev/docs/mobile), 공식 사이트 기준).
- **음성·알림·진단:** 전사 위치는 Automatic·이 폰(약 65 MB 언어 모델)·컴퓨터 중에서 고른다. 알림은 "자리 비움일 때만(3분 무입력 또는 잠금)", "에이전트가 나를 필요로 할 때만", "보고 있는 workspace 생략"을 고를 수 있고, 7일 동안 앱을 쓰지 않으면 멈춘다. Troubleshooting에는 포트 6768 방화벽, 서로 다른 Wi-Fi, Tailscale 호스트 연결 불가 같은 항목이 있다.
- **herdr와의 차이:** herdr는 폰이 데스크톱 터미널 크기를 바꾸지 않는다고 밝히지만, orca는 폰 크기로 줄이고 떠날 때의 정책을 설정으로 둔다. herdr는 터미널 화면만 쓰는 반면 orca는 Chat UI를 함께 둔다([01-herdr 모바일](01-herdr.md#모바일)).

## 메모리 측정

### 측정 조건

- 2026년 12월 8일 22:14:04, 22:15:04, 22:16:04 KST에 1분 간격으로 측정했다. 대상은 macOS 27.2.1(26B131), Mac15,7, 메모리 36 GiB에서 실행 중인 Orca v1.4.295다.
- 이 작업을 수행하는 워커를 포함해 기존 에이전트 세션이 Orca 안에서 실행 중이었다. 세 번 모두 진단에 워크트리 17개, 터미널 세션 항목 10개와 채팅 항목 11개가 잡혔다. 측정 후 CLI에서 확인한 로컬 목록에는 워크트리 106개가 등록되어 있었고 이 중 라이브 터미널이 있는 워크트리는 8개였다. 터미널 목록에는 78개, 워크트리별 열린 에이전트 목록에는 85개 항목이 있었다. 목록에는 유휴 에이전트도 포함될 수 있으며, 측정 시점별 실제 실행 중인 에이전트 수는 확인하지 못했다.
- `ps -axo pid=,ppid=,rss=,comm=`에서 최초 측정은 실행 경로가 `/Applications/Orca.app/`으로 시작하는 프로세스를 골랐다. 인자는 `--type=` 값과 `*-entry.js` 파일명만 사용했다. 각 PID의 RSS와 `footprint <pid>`의 `phys_footprint`를 읽었다. 세 번 모두 35개 프로세스의 두 값을 얻었다.
- 표의 MB는 1,048,576바이트다. 각 회차의 종류별 합계와 개수를 구한 뒤 열마다 중앙값을 택했다. 소계와 합계 행에는 해당 범위의 회차별 합계에서 얻은 중앙값을 적었으므로 종류별 중앙값을 더한 값과 차이가 있다. `footprint`가 표시한 단위와 반올림 정밀도를 사용했다.

### 앱 번들 경로의 프로세스별 중앙값

| 프로세스 종류 | 개수 | RSS 합(MB) | footprint 합(MB) | 대응 소스 |
| --- | ---: | ---: | ---: | --- |
| Electron main | 1 | 1,037.14 | 980.00 | [런타임 초기화](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/runtime-startup/main-process-runtime-launch.ts#L59-L94) |
| Electron renderer | 1 | 701.62 | 493.00 | [창과 preload](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/window/createMainWindow.ts#L128-L168) |
| Chromium GPU | 1 | 119.61 | 880.00 | [Electron 프로세스 집계](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/memory/app-memory-buckets.ts#L21-L45) |
| Chromium utility | 3 | 670.41 | 422.00 | [Electron 프로세스 집계](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/memory/app-memory-buckets.ts#L21-L45) |
| 플러그인 호스트 | 1 | 108.91 | 49.00 | [플러그인 프로세스 시작](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/plugins/workers/parent-process/plugin-host-process.ts#L35-L69) |
| AI Vault 세션 스캐너 | 1 | 184.84 | 110.00 | [스캐너 프로세스 시작](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ai-vault/scan-service/session-scanner-service-spawn.ts#L73-L101) |
| 파일 감시 `orca-sidecar` | 1 | 11.72 | 31.00 | [Rust 파일 감시](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/orca-sidecar/README.md#L3-L13) |
| macOS 메뉴 막대 | 1 | 66.14 | 13.00 | [메뉴 막대 소스](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/menu-bar-macos/main.swift#L1-L20) |
| `orca-provider-exec` | 24 | 15.56 | 28.36 | [제공자 실행과 감시](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/provider-exec/provider-exec.c#L2155-L2190) |
| Chromium Crashpad | 1 | 7.67 | 2.88 | [Crashpad 설정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/crash-reporting/capture/crashpad-capture.ts#L38-L56) |
| **앱 번들 경로 소계** | **35** | **2,907.27** | **3,030.20** | **회차별 전체 합의 중앙값** |

### 독립 PTY 데몬과 보조 실행 파일

같은 Mac에서 22:20:20, 22:21:20, 22:22:20 KST에 다시 1분 간격으로 세 차례 측정했다. 세 번 모두 `orca terminal-daemon status --environment local --json`의 `daemon.pid`를 현재 데몬으로 확인했다. 이 PID를 `launchctl list`의 `com.stablyai.orca.terminal.<프로필>.v<프로토콜>` 작업 및 `Orca Agents` 실행 파일과 대조했다. 다른 세대는 launchd 작업과 실행 파일을 대조해 찾았다. 모든 데몬에서 허용된 인자 중 `daemon-entry.js`로 PTY 데몬임을 확인했다. 현재 데스크톱의 데몬은 프로토콜 v72였고, 관찰한 다섯 이전 세대는 v62·v63·v67·v68·v69였다. [Orca Agents 실행 파일](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/executable-host/macos/macos-daemon-bundle.ts#L12-L41) [launchd 레이블](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/executable-host/macos/macos-daemon-job-label.ts#L5-L14) [PTY 데몬 상태 RPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/terminal/terminal-daemon.ts#L24-L36) [PTY 데몬 프로토콜](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/protocol/daemon-protocol-version.ts#L33-L38)

| 프로세스 종류 | 개수 | RSS 합(MB) | footprint 합(MB) | 대응 소스 |
| --- | ---: | ---: | ---: | --- |
| 현재 데스크톱의 독립 PTY 데몬 (v72) | 1 | 81.45 | 51.00 | [PTY 데몬 상태 RPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/terminal/terminal-daemon.ts#L24-L36) |
| 이전 프로토콜의 독립 PTY 데몬 | 5 | 353.17 | 466.00 | [launchd 레이블](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/daemon/executable-host/macos/macos-daemon-job-label.ts#L5-L14) |
| **독립 PTY 데몬 합계** | **6** | **434.91** | **517.00** | **회차별 합계의 중앙값** |
| `agent-browser` 실행 파일 | 11 | 21.86 | 28.55 | [agent-browser 실행 파일](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-binary.ts#L13-L33) |
| 헤드리스 서버 `orcad` | 0 | — | — | [orcad 실행 파일명](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/remote-runtime/orcad-distribution/orcad-standalone-executable.ts#L1-L8) |
| `Orca Computer Use.app` | 0 | — | — | [Computer Use 실행 파일](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/macos-native/macos-native-provider-paths.ts#L26-L33) |

확인 범위에서 로컬 `orcad`는 측정 시점에 실행 중이 아니었다. 세 차례의 실행 파일 목록에 `orcad`가 없었고, 보강 확인에서 기본 및 확인 가능한 앱 데이터 경로의 `orcad.lock`에는 데스크톱 역할만 확인했다. 사용자 지정 데이터 경로를 사용하는 Node 배포와 원격 호스트는 확인 범위 밖이다. `orca-computer-use-macos`도 세 차례의 실행 파일 목록에 없었다. `agent-browser` 행은 실행 파일명 기준 관측치이며, 별도 확인에서 해당 프로세스는 작업 세션의 자식으로 관찰됐다. 최초 앱 표와 후속 표는 측정 시각이 다르므로 두 소계를 더해 앱의 전체 메모리로 쓰지 않는다. [orcad 데이터 경로](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/orcad/host-runtime/orcad-app-paths.ts#L16-L23) [orcad 잠금 레코드](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/orcad/instance-lock/orcad-instance-lock.ts#L53-L72) [Computer Use 실행 파일](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/macos-native/macos-native-provider-paths.ts#L26-L33)

### Orca 자체 진단과의 차이

최초 세 시점의 `orca diagnostics memory --json`에서 `processMemoryMetric`은 모두 `footprint`였다. 진단의 `app.memory` 중앙값은 **2,782.39 MB**, `totalMemory` 중앙값은 **15,458.12 MB**였다. 같은 회차에서 각각 전체에서 앱을 빼면 앱 외 사용량의 중앙값은 **12,652.92 MB**였다. 직접 측정한 앱 번들 경로의 footprint 중앙값은 **3,030.20 MB**였다. 진단의 앱 집계는 Electron 프로세스 지표에 현재 PTY 데몬 한 개를 더하며, 파일 경로로 고른 표와 프로세스 범위가 다르다. macOS에서 진단은 PID별 footprint를 읽고 값이 빠진 PID에는 RSS를 유지한다. [진단 RPC 호출](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/diagnostics/diagnostics.ts#L7-L13) [Electron 및 PTY 데몬 소계](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/memory/electron-app-metrics.ts#L25-L62) [macOS footprint 헬퍼](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/memory/darwin-process-footprint.ts#L5-L14) [PID별 footprint 반영](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/memory/process-index.ts#L30-L58)

보강 측정의 세 차례 진단에서 전체 중앙값은 **15,516.23 MB**였다. 범주별 중앙값은 앱 **2,808.99 MB**, 에이전트 프로세스 트리 **11,915.44 MB**, 셸과 그 하위 작업을 포함한 터미널 트리 **791.62 MB**였다. 내장 브라우저 렌더러 항목은 세 차례 모두 없었다. 터미널 트리 값은 매 회차 전체에서 앱·에이전트·내장 브라우저 값을 뺀 뒤 중앙값을 구했다. 진단은 PTY 트리를 먼저 집계하고, 아직 계산에 포함되지 않은 프로세스를 에이전트 트리에 넣는다. PTY 안에서 실행된 에이전트는 터미널 트리에 포함될 수 있다. 이 분류에서 에이전트 프로세스 트리가 전체의 대부분을 차지했다. 이 범주별 수치는 데몬을 다시 잰 시점의 진단에 해당한다. [작업 프로세스의 중복 제거](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/memory/collector.ts#L99-L119) [진단 전체 합계](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/memory/collector.ts#L250-L274) [진단 응답 필드](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/diagnostics/process-stats-types.ts#L92-L112)

## 기능: git

### 동작
- 저장소별로 worktree를 만들고, 목록을 보고, 지운다. 작업 하나가 worktree 하나에 대응한다. 생성 시 대상 ref의 `orca.yaml` setup hook을 읽는다([setup hooks](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/workspace-hooks/create-source-setup-hooks.ts#L46-L55)).
- Source Control 패널에서 status, diff, history, blame, commit, branch, merge·rebase 중단과 계속, cherry-pick, revert를 한다([IPC 채널](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ipc/filesystem/filesystem.ts#L42-L71)).
- diff는 Monaco diff editor로 본다([DiffViewer](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/editor/diff/monaco-view/DiffViewer.tsx#L419-L425)). diff 줄에 단 메모는 `File / Line / User comment` 형식의 텍스트로 만들어 에이전트에게 보낸다([형식](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/file-review/diff-comments-format.ts#L7-L22), [전송 메뉴](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/editor/diff/review/DiffNotesSendMenu.tsx#L78-L100)).
- PR/MR 조회와 생성은 GitLab, GitHub, Bitbucket, Azure DevOps, Gitea를 지원한다([provider 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/source-control/forge-provider.ts#L307-L312)).
- GitHub PR의 CI 최종 결과를 해당 PR을 다룬 채팅에 알린다([PRWatchService](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/github/pr-watch/pr-watch-service.ts#L3-L5)).
- 모바일 앱에서도 status 조회와 stage 같은 조작을 한다([status query](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/source-control/changes/mobile-git-status-query.ts#L79), [stage](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/source-control/changes/MobileSourceControlFileRows.tsx#L171)).

### 구현 구조
- git 라이브러리 바인딩 대신 시스템 `git` CLI를 자식 프로세스로 실행하고 출력을 파싱한다. 모든 버퍼형 호출은 `gitExecFileAsync`를 거친다([git-exec-file](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/command-runner/git-exec-file.ts#L234-L253)).
- 호출은 admission scheduler의 슬롯을 받아야 실행된다([획득](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/command-runner/git-exec-file.ts#L93-L102)). 일반·네트워크·checkout을 합쳐 runtime당 git 루트 프로세스는 최대 13개다([상한](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/git/admission/git-admission-state.ts#L15-L17)). worktree 삭제는 별도로 동시 2개다([삭제 제한](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/worktrees/removal/worktree-delete-limit.ts#L1-L2)).
- status는 `git status --porcelain=v2 --branch` 스트림을 파싱한다([STATUS_ARGS](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/source-control/status/status-porcelain-stream.ts#L15-L17)). 실행 전에 index lock 해제를 기다리고 충돌 상태를 확인한다([runGetStatus](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/source-control/status/status-read.ts#L136-L152)).
- worktree는 `git worktree add`로 만들고([worktree-add](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/worktrees/creation/worktree-add.ts#L241-L258)), `git worktree list --porcelain -z`로 읽는다. 구버전 git에는 `-z` 없는 fallback이 있다([list reader](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/worktrees/catalog/worktree-list-reader.ts#L213-L232)).
- diff의 blob 읽기는 장수명 `git cat-file --batch` 프로세스 풀을 쓴다([명령](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/source-control/diffs/git-cat-file-batch-pool.ts#L160), [풀 상한 6](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/source-control/diffs/git-cat-file-batch-pool.ts#L28), [유휴 종료](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/source-control/diffs/git-cat-file-batch-worker.ts#L22-L23)).
- 호스팅 서비스 중 GitHub와 GitLab은 `gh`·`glab` CLI를 실행한다([gh](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/command-runner/hosted-cli/gh-exec-file.ts#L117-L124), [glab](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/command-runner/hosted-cli/glab-exec-file.ts#L50-L57)). `gh`에는 rate limit 차단기와 재시도가 붙어 있다([차단기](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/command-runner/hosted-cli/gh-exec-file.ts#L125-L128)).
- PR 상태 갱신은 활성 브랜치 60초, PR 없는 브랜치 15분 간격이며 활성 브랜치는 8개로 제한한다([pacing](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/source-control/hosted-review-refresh-pacing.ts#L3-L16)).
- 변경 감지는 파일 watcher가 맡는다. git common dir도 watcher 프로세스에 구독한다([primary watch](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ipc/worktrees/git/worktree-git-common-primary-watch.ts#L153-L165)). watcher는 기본으로 Rust 바이너리 `orca-sidecar watch`를 띄우고([기본 활성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ipc/filesystem/watcher-process/child-lifecycle/rust-sidecar-discovery.ts#L33-L38), [spawn](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ipc/filesystem/watcher-process/child-lifecycle/parcel-watcher-child-launch.ts#L74-L80)), 대체 경로는 `@parcel/watcher`를 실은 Node 자식 프로세스다([entry](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ipc/filesystem/watcher-process/parcel-watcher-process-entry.ts#L1-L6)).
- renderer는 변경 신호를 125ms debounce, 최소 3초 간격으로 반영하고 60초 안전 polling을 둔다([주기](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/right-sidebar/source-control/sync/use-worktree-git-status-observation.ts#L42-L51)).

### 메모리 기여
- git 로직, 캐시, scheduler는 Electron main(headless에서는 serve 프로세스)에 상주한다 (추정: 위 모듈이 main의 IPC handler에서 직접 호출되는 구조에 근거).
- `git`, `gh`, `glab`은 호출 때만 뜨는 단명 프로세스다. `cat-file --batch`는 diff 사용 중에만 유지된다([유휴 종료](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/git/source-control/diffs/git-cat-file-batch-worker.ts#L22-L23)).
- watcher 자식은 감시 대상이 있는 동안 상주하며 정상 root들은 프로세스 하나를 공유한다([공유 child](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ipc/filesystem/watcher-process/parcel-watcher-process.ts#L14-L21)).
- diff 화면의 Monaco model은 renderer 메모리를 쓴다.
- 측정값: 기능 단독 수치는 측정하지 못했다. 상주 로직은 [메모리 측정](#메모리-측정)의 Electron main(footprint 980.00 MB, RSS 1,037.14 MB) 안에 있고 diff 화면은 renderer(footprint 493.00 MB, RSS 701.62 MB)에 포함되어 프로세스 안에서 기능별로 나눌 수 없다. 파일 감시 `orca-sidecar` 1개는 footprint 31.00 MB, RSS 11.72 MB이며 git 전용이 아니라 파일 감시 전체의 값이다.

### Rust 대안
- macOS: 시스템 `git` CLI를 `tokio::process`로 실행하는 방식을 그대로 옮긴다. 읽기 hot path만 필요하면 `gix`나 `git2`를 검토한다. 파일 감시는 `notify`(FSEvents)이며 orca의 sidecar가 이미 `notify` 8을 쓴다([Cargo.toml](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/orca-sidecar/Cargo.toml#L16-L17)).
- Windows: 동일하게 Git for Windows의 `git.exe`를 `tokio::process`로 실행하고(`CREATE_NO_WINDOW`), 감시는 `notify`(`ReadDirectoryChangesW`)를 쓴다. 긴 경로와 파일 잠금 때문에 삭제 재시도가 필요하다.
- 위치: git·worktree·watcher·PR polling은 데몬에 두고 GUI와 모바일은 status·diff hunk를 RPC로 받아 그린다. GitHub는 `gh` 실행으로 시작하고, 필요하면 `octocrab`으로 바꾼다.

### 난이도
**중** — CLI 호출은 단순하지만 동시성 제한, index lock, worktree 생성·삭제의 예외 처리, 여러 forge 지원과 diff 뷰어 UI의 분량이 크다.

## 기능: browser

### 동작
- worktree 화면 안에 실제 Chromium 탭을 연다. 데스크톱에서는 Electron `<webview>` 게스트다([webview 생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/browser-pane/host-guest/lifecycle/browser-page-webview.ts#L52-L56)).
- 프로필(partition)별로 쿠키와 저장소를 분리하고, 다른 브라우저(Chrome, Edge, Arc, Brave, Safari 등)의 쿠키를 가져온다([Chromium 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cookies/sources/browser-cookie-source-profiles.ts#L40-L49), [Safari 감지](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cookies/sources/browser-cookie-detection.ts#L14-L36)).
- 확장 프로그램을 설정에서 켜고 끈다([지원 스위치](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/extensions/browser-extension-support.ts#L3-L13)). 요소 선택(grab), 다운로드, 권한 요청, 암호, passkey 처리가 있다([grab controller](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/element-grab/browser-grab-session-controller.ts#L5-L25)).
- 오래 안 본 숨김 탭은 Memory Saver가 해제한다. 기본 4시간, 1~168시간이다([설정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/browser/guest-lifecycle/browser-memory-saver.ts#L1-L9)). 메모리 압박 시에는 10분 숨김부터 대상이 될 수 있다([urgent](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/guest-lifecycle/browser-page-urgent-discard.ts#L6)).
- 원격 서버(headless)의 탭은 화면 스트림으로 보고 조작한다. 모바일도 같은 `browser.screencast`를 구독한다([모바일 구독](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/browser/screencast/use-mobile-browser-stream.ts#L232)).
- SSH 원격 workspace의 탭은 네트워크를 원격 host 경유로 보낼 수 있다([SSH route](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/network/execution-routes/ssh-browser-network-execution-route.ts#L55-L68)).

### 구현 구조
- 렌더링 엔진은 Electron에 내장된 Chromium이다. 데스크톱 webview와 headless offscreen 페이지가 같은 `BrowserManager`를 공유하고 생성·해제만 backend가 다르다([BrowserBackend](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/browser-backend.ts#L1-L22)).
- webview는 DOM 위치를 옮기면 게스트가 파괴되므로 worktree 수준에 렌더하고 CSS 위치만 바꾼다([overlay](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/browser-pane/assemble-chrome/BrowserPaneOverlayLayer.tsx#L26)).
- headless(`serve`)는 숨긴 `BrowserWindow`를 `offscreen: true`로 만들고 `stopPainting()`을 호출한다. 애니메이션 프레임이 main에 전달되면 탭당 수백 MB가 든다는 주석이 있다([offscreen 창](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/backends/offscreen-browser-backend.ts#L93-L114)). 표시 장치를 쓸 수 있을 때만 활성화한다([조건](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/runtime-startup/launch-serve-mode.ts#L74-L83)).
- 스트림은 CDP `Page.startScreencast`와 `capturePage`·`Page.captureScreenshot`을 함께 쓴다([startScreencast](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cdp/screencast/browser-screencast-lane.ts#L76-L83), [capturePage](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cdp/screencast/browser-screencast-offscreen-capture.ts#L264-L271)).
- 시청자가 여럿이면 가장 낮은 품질·해상도 예산에 맞춘다([frame budget](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cdp/screencast/browser-screencast-frame-budget.ts#L3-L19)). RPC는 binary 전송을 쓰는 streaming method다([browser.screencast](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/browser/browser-screencast.ts#L34-L50)).

### 메모리 기여
- 탭마다 Chromium renderer 프로세스(게스트)가 생기고 GPU·network 프로세스를 공유한다 (추정: Chromium 프로세스 모델).
- 열린 탭은 숨겨도 Memory Saver가 해제하기 전까지 상주한다([정책](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/browser/guest-lifecycle/browser-memory-saver.ts#L25-L31)). 입력 중인 폼, PDF, iframe 등이 있는 페이지는 해제하지 않는다([보존 조건](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/backends/offscreen-page-idle-freeing.ts#L23-L25)).
- 탭 관리(`BrowserManager`)와 확장·쿠키 로직은 Electron main에 상주한다([singleton](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/guest-lifecycle/manager/browser-manager.ts#L63)).
- 측정값: 기능 단독 수치는 측정하지 못했다. 관련 프로세스는 [메모리 측정](#메모리-측정)의 Electron main(footprint 980.00 MB), 공유 Chromium GPU(footprint 880.00 MB, RSS 119.61 MB)이며 공유 프로세스라 탭 비용을 분리할 수 없다. 진단의 내장 브라우저 렌더러 항목은 측정한 세 차례 모두 없었으므로 탭 렌더러 값은 얻지 못했다.

### Rust 대안
- macOS: `wry`(WKWebView)로 패널을 만든다. 가볍지만 CDP와 Chrome 확장이 없다. 자동화까지 필요하면 설치된 Chrome/Chromium을 별도 프로세스로 띄우고 `chromiumoxide`로 CDP 연결한다.
- Windows: `wry`(WebView2)를 쓴다. WebView2는 Chromium이라 `CallDevToolsProtocolMethod`로 CDP 호출이 가능하다. 바인딩은 `webview2-com`이다.
- 위치: 로컬 열람 패널은 GUI에 둔다. 서버 상시 실행용 페이지는 데몬이 headless Chrome을 필요할 때만 띄우고, 모바일은 CDP screencast JPEG 프레임과 입력 이벤트로 본다. 쿠키 가져오기·확장·암호·passkey는 1차 범위에서 뺀다.

### 난이도
**상** — Electron이 공짜로 주던 Chromium 패널, 프로필, 확장, 쿠키 가져오기를 OS webview로 재현해야 하고 macOS WKWebView와 Windows WebView2의 동작이 갈린다.

## 기능: bot

### 동작

정정: 여기의 bot은 외부 서비스의 챗봇이 아니라, Orca 안에 상주하는 "이름·성격·기억을 가진 에이전트"다. Slack·Linear·GitHub 연동은 이 bot에 일을 가져다주는 선택 기능이다.

- bot마다 홈 폴더가 있다(기본 `~/.orca/bots/<name>`). `SOUL.md`(역할), `MEMORY.md`와 `memory/`(기억), 자동 생성되는 `AGENTS.md`·`CLAUDE.md`·`bot.json`이 들어간다([홈 파일 구성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-home.ts#L155-L198), [루트 경로](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-home.ts#L96-L115)).
- 에이전트는 Claude, Codex, Antigravity 등 네이티브 채팅을 지원하는 CLI 중에서 고른다([BOT_AGENTS](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/bots/bot-record-schemas.ts#L25-L40)).
- 사용자는 bot과 채팅하고, bot은 Items(할 일·질문 목록), 워커 위임, 예약 자동화, Look around(주기적 자체 점검), 기억 정리(Tidy-up), 그룹 대화를 수행한다. Look around는 설정한 시간 간격으로 돌고, 호스트가 자는 동안 놓친 회차는 같은 날 깨어난 뒤 따라잡는다([Look around 일정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-look-around-schedule.ts#L23-L40)).
- 커넥터를 연결하면 Slack·Linear·GitHub에서 온 요청이 bot의 일이 된다. 호스팅 커넥터 서비스는 Orca가 운영하며 저장소에 없다([cloud README](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/cloud/README.md#L31-L34)).
- 설정의 Enable bots로 전체를 끌 수 있고 기본값은 켜짐이다([isBotsEnabled](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/bots-switch.ts#L17-L21)).
- 그 밖에 링크 공유, 팀원 공유, bot별 MCP 도구와 OAuth 로그인이 있다. 모바일 앱에는 Items·Chats·Files 탭과 bot 설정 화면이 있다([MobileBotPanel](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/bots/MobileBotPanel.tsx#L1-L4)).

### 구현 구조

- 위치: bot 로직은 `OrcaRuntimeService`에 붙어 있다([BotController 조립](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orca-runtime-bots.ts#L65-L111)). 데스크톱에서는 Electron main이([main의 runtime 생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/runtime-startup/main-process-runtime-service.ts#L77)), 헤드리스에서는 orcad가([backend runtime 생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/backend/core-runtime-activation.ts#L187)) 이 runtime을 만든다.
- 규모: `src/main/bots` 최상위의 테스트 제외 파일만 300개 안팎이며, `connector-cloud`, `automations`가 별도로 있다. Orca에서 가장 큰 하위 시스템 중 하나다.
- 지시 주입: 세션 시작 때 홈 폴더를 읽어 preamble을 만들고, 에이전트에 무엇을 전달했는지 turn context에 기록한다([botSessionInstructions](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-session-instructions.ts#L31-L63)). bot은 `orca bot ...` CLI로 runtime을 다시 호출한다.
- 저장: Items와 work 기록은 프로필 폴더의 `bot-items.sqlite`([items 파일](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-items-input.ts#L241-L243)), `bot-work.sqlite`([work 파일](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-work-ops.ts#L27-L29))다. SQL은 `orca-bots-db` worker thread 하나를 거치며, 60초 유휴 시 내려간다([DB worker](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/db-worker/bots-db-worker-client.ts#L23-L34)).
- 예약 실행: `AutomationService`의 60초 tick이 기한이 된 자동화를 실행하고([start](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/automations/automation-service.ts#L113-L131)), Look around도 같은 tick에 얹힌다([onTick 결합](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-look-around-runtime.ts#L133)). 백그라운드 실행은 호스트가 완전히 깨어 있을 때만 시작한다([wake 판정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/bot-background-run-power.ts#L21-L36)).
- 커넥터: 호스트가 `https://connector.orca.dev`로 아웃바운드 연결해([기본 origin](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/connector-cloud/connector-origin.ts#L5-L9)) hello → poll(보류형) → ack → event 순으로 주고받는다([ConnectorPollClient](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/connector-cloud/connector-poll-client.ts#L41-L60), [poll 제한 70초](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/connectors/connector-client-limits.ts#L1-L3)). 클라우드가 제안하면 wake 소켓을 추가로 연다([wake channel](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/connector-cloud/connector-wake-polls.ts#L24-L37)). orcad도 자체 계정으로 커넥터를 설치한다([orcad 커넥터](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/orcad/orcad-connector.ts#L7-L20)).
- 도구 중계: bot의 HTTP 도구 호출은 `127.0.0.1` 릴레이가 받아 저장된 헤더·토큰을 붙여 전달한다([BotToolRelay](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/tool-relay/bot-tool-relay.ts#L1-L3)). 앱보다 오래 사는 에이전트를 위해 PTY 데몬이 앞단(front)을 잡아 둔다([daemon front](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/tool-relay/bot-tool-relay-fronts.ts#L1-L4)).
- 링크 공유는 데스크톱의 Orca Cloud 클라이언트가 필요하고 헤드리스 runtime에는 없다([setBotShareClient](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orca-runtime-bots.ts#L124-L128)).
- 외부 의존: 에이전트 CLI, SQLite(`node:sqlite`), Node `http`, Orca 계정과 비공개 커넥터 서비스.

### 메모리 기여

- bot 컨트롤러, 커넥터 poll, 스케줄러, 도구 릴레이는 데스크톱에서는 Electron main, 서버에서는 orcad에 상주한다. 별도 프로세스는 아니다.
- 상시 비용은 60초 tick([tick](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/automations/automation-service.ts#L118-L122))과, 연결이 필요할 때만 만드는 커넥터 클라이언트다([조건부 생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/connector-cloud/connector-cloud.ts#L271-L297)). 도구 릴레이는 첫 grant 때 listen을 시작한다([grant](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/tool-relay/bot-tool-relay.ts#L63-L81)).
- bots DB worker는 첫 사용 때 뜨고 유휴 시 내려간다([유휴 해제](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/bots/db-worker/bots-db-worker-client.ts#L1-L2)).
- 실제 메모리의 대부분은 bot 채팅·백그라운드 실행 때 뜨는 에이전트 CLI 프로세스일 것이다(추정). bot 채팅 UI는 renderer에 얹힌다(추정).

- 측정값: 기능 단독 수치는 측정하지 못했다. 상주 로직은 [메모리 측정](#메모리-측정)의 Electron main(footprint 980.00 MB, RSS 1,037.14 MB) 안에 있어 분리할 수 없다. bot이 띄우는 에이전트 CLI는 진단의 에이전트 프로세스 트리(중앙값 11,915.44 MB)에 합산되며 bot 몫은 구분되지 않는다. 서버 쪽 `orcad`는 측정 시점에 실행 중이 아니었다.

### Rust 대안

- macOS: 데몬에 `tokio` 스케줄러(`cron` 크레이트), `rusqlite`, `reqwest`(커넥터·OAuth), `axum`(루프백 도구 릴레이), `security-framework`(Keychain에 토큰 보관), IOKit `IOPMAssertionCreateWithName`·`IORegisterForSystemPower`(절전 억제·감지)를 쓴다.
- Windows: 같은 `tokio`·`rusqlite`·`reqwest`·`axum` 구성에 `windows` 크레이트의 `CredWriteW`/`CredReadW`(또는 `keyring`), `SetThreadExecutionState`, `PowerRegisterSuspendResumeNotification`을 쓴다.
- 위치: 홈 폴더·스케줄러·저장소·커넥터는 전부 데몬에 두고 GUI는 목록·채팅·Items만 그린다. 모바일 앱은 같은 RPC로 bot 목록, 채팅, Items 답변을 보고 "답이 필요함"은 푸시로 받는다.

단일 사용자라면 팀 공유, 링크 공유, 그룹 원격 참여를 빼고 "홈 폴더 + preamble + 예약 실행 + Items" 순으로 옮기는 편이 현실적이다. Orca 커넥터 서비스는 재사용할 수 있다고 가정하지 말고, Slack Socket Mode나 GitHub polling처럼 데몬이 직접 붙는 방식으로 대체해야 한다.

### 난이도

**상** — 로컬 핵심은 중간 수준이지만, 기억 관리·백그라운드 실행·Items·커넥터(비공개 클라우드)까지의 범위와 경계 사례가 매우 크다.

## 기능: cli

### 동작

- `orca <명령>`으로 실행 중인 Orca를 조작한다. 워크트리·터미널·내장 브라우저·orchestration·automation·bot·외부 연동(Linear, Jira, Google 등) 명령이 있고, 명령 정의는 [영역별 spec 파일](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/specs/index.ts#L2-L9)로 나뉘며, 실행할 때는 [선택된 handler 묶음만 로드](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/dispatch/dispatch.ts#L15-L42)한다.
- `--json` 출력을 지원하고, `--environment`/`--pairing-code`로 [원격 서버를 대상으로 지정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/cli-main.ts#L151-L168)할 수 있다.
- 설정에서 "CLI 등록"을 하면 일반 셸에서 쓸 수 있다. macOS는 [`/usr/local/bin/orca`, 그 디렉터리가 없으면 `~/.local/bin/orca`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/cli/installation/cli-install-location.ts#L91-L95)에 symlink를 만들고, 권한이 필요하면 [`osascript` 관리자 프롬프트](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/cli/installation/cli-privileged-processes.ts#L7-L17)를 쓴다. Windows는 번들 실행 파일의 디렉터리를 [사용자 PATH에 추가](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/cli/cli-installer.ts#L141-L150)한다.
- Orca가 띄운 터미널·에이전트 세션에서는 등록하지 않아도 [번들 `bin`이 PATH 앞에 붙어](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/cli/launchers/orca-cli-child-path.ts#L67-L77) `orca`가 동작한다.
- 앱의 CLI이지만 `serve`(헤드리스 서버)와 `mcp stdio-bridge` 같은 [장시간 실행 하위 명령](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/index.ts#L15-L21)도 같은 진입점을 쓴다.

### 구현 구조

- CLI는 TypeScript이며 별도 네이티브 바이너리가 아니다. macOS [번들 launcher](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/resources/darwin/bin/orca#L95-L103)는 `Orca Agents` helper의 Node로, 불가하면 `ELECTRON_RUN_AS_NODE=1`의 Electron으로 `out/cli/index.js`를 실행한다. `open`/`serve`/`profile` 등은 [처음부터 Electron](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/resources/darwin/bin/orca#L50-L56)으로 실행한다.
- Windows는 [Rust launcher](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/windows-cli-launcher/src/main.rs#L1-L14) `orca.exe`가 Electron을 Node 모드로 실행한다. `orca.cmd`만 두면 `cmd.exe`가 인자의 개행을 훼손하기 때문이며, `orchestration send/reply`는 [`orca.cmd`가 거부](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/resources/win32/bin/orca.cmd#L11-L21)한다.
- 로컬 통신: 앱(또는 서버)이 userData의 [`orca-runtime.json`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts#L42-L46)에 endpoint와 token을 게시한다. endpoint는 [Unix socket 또는 Windows named pipe](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-socket-metadata.ts#L64-L76)다.
- 프로토콜은 [NDJSON, 프레임 1MB, socket 권한 0600](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/transports/unix-socket-transport.ts#L1-L2)이고, 요청마다 [`authToken`, `method`, `params`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/runtime/connection/transport.ts#L242-L246)를 보낸다. 서버는 프로세스마다 [새 token](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-state.ts#L87)을 만들어 [일치할 때만 owner 권한](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-request-admission.ts#L169-L175)을 준다.
- 원격이면 같은 [`RuntimeClient.call`이 WebSocket 전송으로 분기](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/runtime/client.ts#L150-L188)한다. 파라미터 스키마는 `src/shared/rpc-contract`(zod)를 CLI·앱·모바일이 공유한다 (추정: 모든 method가 공유하는지는 전수 확인하지 않았다).
- 클라이언트는 재시작 대기, mutation 재시도용 request id, method별 timeout 같은 [복구 로직](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/runtime/client.ts#L101-L128)을 갖는다.
- AppImage 추출, WSL 등록(`src/main/cli/appimage`, `src/main/cli/wsl`)은 Linux·WSL용이라 이식 범위(macOS/Windows)에서 상당 부분 뺄 수 있다.

### 메모리 기여

- RPC 서버는 Electron main(헤드리스면 서버 런타임 프로세스)에 [상시 상주](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/transports/unix-socket-transport.ts#L55-L73)한다. 연결 수는 [상한](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/transports/unix-socket-transport.ts#L11-L12)이 있다.
- CLI 프로세스는 호출할 때만 뜨는 Node(또는 Electron-as-Node) 프로세스다. 호출마다 JS 런타임 기동 비용이 들고, `terminal wait`나 대기형 `orchestration check`는 [대기 시간만큼 남는다](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/runtime/client.ts#L213-L220). 에이전트 여러 개가 동시에 대기하면 그 수만큼 프로세스가 늘어난다.
- `mcp stdio-bridge`는 무거운 명령 모듈을 [import하지 않도록 분리](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/cli-main.ts#L1-L2)되어 있다.
- 측정값: 기능 단독 수치는 측정하지 못했다. RPC 서버는 [메모리 측정](#메모리-측정)의 Electron main(footprint 980.00 MB, RSS 1,037.14 MB) 안에 있다. CLI 프로세스는 호출 때만 떠서 측정 표에 해당 행이 없다.

### Rust 대안

- macOS: `clap`으로 데몬과 같은 workspace의 단일 바이너리 CLI를 만들고 `tokio::net::UnixStream` + `serde_json` NDJSON으로 통신한다. 등록은 `std::os::unix::fs::symlink`, 권한 상승만 `osascript`를 호출한다.
- Windows: `tokio::net::windows::named_pipe`로 통신하고, PATH 등록은 `winreg`로 `HKCU\Environment`를 고친 뒤 `windows` 크레이트의 `SendMessageTimeoutW`로 `WM_SETTINGCHANGE`를 알린다. 별도 launcher와 `.cmd` 우회는 필요 없다.
- 위치: CLI는 데몬의 클라이언트다. RPC 타입은 공용 크레이트로 두어 데몬·GUI가 공유하고, Flutter 앱은 CLI 없이 같은 API를 원격 전송(WebSocket 등)으로 호출한다.

이점은 Node 기동이 사라지는 것이다. 비용은 명령 수가 많다는 점이라, 에이전트가 실제로 쓰는 터미널·워크트리·orchestration 명령부터 옮기는 편이 낫다.

### 난이도

**중** — 전송과 등록은 단순하지만 명령 표면이 넓고, 에이전트가 의존하는 출력 형식·오류 복구 계약을 맞춰야 한다.

## 기능: orchestration

### 동작

- 코디네이터 에이전트가 `orca orchestration worker-start`로 다른 에이전트를 워커로 띄우고 자기 턴을 끝내면, 결과가 왔을 때 Orca가 깨운다([가이드 레시피](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/skill-guides/orchestration.md#L38-L60)). 같은 워크스페이스, 자식 worktree, 페어링된 다른 서버에 배치할 수 있다([배치 옵션](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/skill-guides/orchestration.md#L63-L76)).
- 단위는 Run(네임스페이스와 수신함), Task(의존성 DAG), Dispatch(시도 1회)다. Run은 스스로 스케줄하지 않는다([run-create](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/specs/orchestration.ts#L12-L21)).
- 워커는 `ask`(질문 후 대기), `escalation`(막힘), `worker_done`(완료 1회)을 보낸다([preamble 명령](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts#L136-L153)).
- 메시지 확인은 `check`이며 `--wait`로 블로킹 대기한다([check](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/specs/orchestration.ts#L54-L67)). decision gate, task DAG 자동 실행(`orchestration.run`), 워커 dock·승인 표시도 있다.
- 번들 skill은 얇은 stub이고, 실제 지침은 실행 중인 CLI의 `skills get orchestration`이 버전에 맞춰 출력한다([SKILL stub](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/skills/orchestration/SKILL.md#L50-L60)).

### 구현 구조

- 흐름: 에이전트 셸 → `orca` CLI 명령 핸들러([핸들러 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/orchestration/orchestration-handlers.ts#L19-L34)) → runtime RPC → `orchestration.db`. runtime은 Electron main 또는 orcad다.
- 저장: 프로필의 `orchestration.db`([경로](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/orchestration-db-file.ts#L3-L6)) 하나다. `messages`([messages](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/schema/create-core-tables-sql.ts#L23-L49)), `tasks`([tasks](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/schema/create-graph-tables-sql.ts#L152-L172)), `dispatch_contexts`, `decision_gates`([gates](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/schema/create-graph-tables-sql.ts#L240-L252)), 원격 federation 테이블을 두며, 스키마 마이그레이션이 v55까지 쌓여 있다.
- 워커 투입: DAG 코디네이터는 Dispatch 행을 만든 뒤 Task·Dispatch ID가 담긴 preamble을 조립해 터미널에 넣는다([dispatchTaskToWorker](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/coordinator/dispatch/coordinator-task-dispatch.ts#L94-L116)). 기준 브랜치가 너무 뒤처지면 투입을 거부한다([stale base 거부](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/coordinator/dispatch/coordinator-task-dispatch.ts#L77-L92)).
- DAG 루프: 2초 간격(기본)으로 메시지 처리 → gate 재차단 → ready task 투입 → 수렴 검사를 반복하고, 동시 실행 기본값은 4다([기본값](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/coordinator/coordinator.ts#L35-L36), [tick](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/coordinator/coordinator.ts#L163-L169)). Task 자동 분해는 구현되어 있지 않아 미리 만들어야 한다([decompose](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/coordinator/coordinator.ts#L150-L158)).
- 깨우기: 수신자가 터미널이면 PTY에 "메일을 읽으라"는 pointer 입력을 쓰고 전달 결과를 확정한다([pointer 쓰기](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/mailbox/terminal-pointer/mailbox-pointer-pty-write.ts#L14-L28)). 구조화 채팅 세션이면 `queue`/`now` 방식의 턴 전송을 쓴다([send-agent-turn](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/turn-delivery/send-agent-turn.ts#L21-L47)). 블로킹 `check --wait`는 메모리 내 waiter가 푼다([waiters](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/mailbox/runtime-message-waiters.ts#L40-L54)).
- 가장 까다로운 부분은 "누가 보냈는가"와 "정확히 한 번"이다. pane key·process incarnation·capability hash를 Dispatch에 기록하고([identity 열](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/schema/create-graph-tables-sql.ts#L178-L194)), 재시도는 `mutation_receipts`로 멱등 처리한다([receipts](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/schema/create-core-tables-sql.ts#L106-L110)). OS·에이전트별 예외(Windows sandbox, Antigravity)도 preamble에 들어간다([sandbox 예외](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/workers/launch/worker-dispatch-preamble.ts#L61-L80)).
- 외부 의존: `node:sqlite`([sync-database](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/sqlite/sync-database.ts#L1-L8)), PTY 계층, git, 에이전트 CLI. 별도 네이티브 바이너리는 확인되지 않았다.

### 메모리 기여

- runtime 프로세스(Electron main/orcad)에 상주한다. DB는 처음 필요할 때 연다([lazy open](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/runtime-orchestration-database-access.ts#L71-L85)).
- SQLite page cache 상한이 32 MiB이고([PRAGMA](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/orchestration-db.ts#L91-L103)), 쓰기가 5분 없으면 줄인다([idle shrink](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/orchestration-db.ts#L43-L44)). 이 값은 설정 상한이며 측정치가 아니다.
- 읽기 전용 `orca-orchestration-reader` thread는 60초 유휴 시 내려간다([reader](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/reader-worker/orchestration-reader-client.ts#L33-L45)). WAL checkpoint thread도 필요할 때만 뜨고 조용해지면 종료한다([checkpoint thread](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/orchestration/db/maintenance/orchestration-checkpoint-thread.ts#L27-L33)).
- 가장 큰 비용은 워커마다 뜨는 에이전트 CLI 프로세스일 것이다(추정). CLI 호출은 매번 짧게 실행되는 별도 프로세스다(추정).

- 측정값: 기능 단독 수치는 측정하지 못했다. runtime은 [메모리 측정](#메모리-측정)의 Electron main(footprint 980.00 MB) 안에 있어 분리할 수 없다. 위 32 MiB는 설정 상한이며 측정치가 아니다. 워커의 에이전트 CLI는 진단의 에이전트 프로세스 트리(중앙값 11,915.44 MB)에 합산되며 이 기능의 몫은 구분되지 않는다.

### Rust 대안

- macOS: `rusqlite`(WAL), `tokio`의 `Notify`·`mpsc`로 waiter와 스케줄러, `portable-pty`로 pointer 입력, CLI는 `clap` + `tokio::net::UnixListener` 소켓 RPC.
- Windows: 같은 구성에 PTY는 `portable-pty`의 ConPTY, 로컬 RPC는 `tokio::net::windows::named_pipe`를 쓴다.
- 위치: DB·코디네이터·메일 전달은 전부 데몬에 둔다. GUI는 워커 트리와 승인 표시만 그리고, 모바일 앱은 진행 상태 조회와 질문·gate 응답, 푸시 알림을 담당한다.

이식할 때는 Orca의 레거시 계약과 마이그레이션을 버리고 `runs/tasks/dispatches/messages/gates` 스키마와 `worker-start`·`send`·`check`·`ask` 네 명령부터 만들면 된다. 에이전트 상태(유휴·작업 중·승인 대기) 감지가 선행 조건이다. 이게 없으면 pointer 입력이 작업 중인 TUI를 깨뜨린다. 페어링 서버 간 federation은 후순위로 둔다.

### 난이도

**상** — 메시지·DAG 자체는 단순하지만, TUI에 안전하게 깨우기를 넣는 것과 재시작·재시도에서의 신원·멱등성 보장이 어렵다.

## 기능: browser use

### 동작
- 에이전트는 `orca snapshot`, `orca goto`, `orca screenshot` 같은 CLI로 Orca 내장 브라우저 탭을 조작한다([snapshot usage](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/specs/browser-basic.ts#L33), [goto usage](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/specs/browser-basic.ts#L100), [CLI → RPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/browser/browser-nav.ts#L38-L54)).
- 접근성 트리 snapshot과 `@eN` ref로 요소를 지정한다([snapshot engine](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cdp/snapshots/snapshot-engine.ts#L26-L46)).
- 에이전트가 조작하는 위치에 agent cursor를 표시한다([pointer](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/session-lifecycle/agent-browser-bridge-lifecycle.ts#L141-L146)).
- Settings > Browser의 Agent Browser Use(기본 켜짐)나 팀 정책으로 끌 수 있다([설정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/browser/browser-use-settings.ts#L1-L4), [차단](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/browser-team-policy.ts#L96-L105)).

### 구현 구조
- 흐름: `orca` CLI → runtime RPC `browser.*`([RPC method](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/browser/browser-core.ts#L41-L53)) → main의 `AgentBrowserBridge`([생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/main-process-ready-runtime.ts#L183-L189)) → `agent-browser` 바이너리 → 탭별 CDP proxy → `webContents.debugger`.
- `agent-browser`는 번들된 네이티브 바이너리를 먼저 찾고, 개발 환경의 npm 의존성, PATH 순으로 대체한다([resolve](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-binary.ts#L12-L33)). 설치본의 `/Applications/Orca.app/Contents/Resources/agent-browser-darwin-arm64`가 그 바이너리다. 패키징 시 npm `agent-browser`(`~0.43.0`)의 플랫폼 바이너리를 Resources에 복사한다([package.json](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/package.json#L326), [builder](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/config/electron-builder.config.cjs#L928-L929)).
- 탭마다 `127.0.0.1`의 HTTP+WebSocket CDP proxy를 열고 Electron debugger를 attach한다([CdpWsProxy](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cdp/transport/cdp-ws-proxy.ts#L83-L105), [attach](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cdp/debugger/cdp-debugger-lifecycle.ts#L43-L46)). Origin 헤더 거부와 token 경로로 보호한다([guard](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/cdp/transport/cdp-loopback-request-guard.ts#L4-L30)).
- 명령마다 `execFile`로 바이너리를 실행한다([execFile](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-bridge-raw-process.ts#L23-L34)). `--session`으로 탭을 구분하고 endpoint는 `AGENT_BROWSER_CDP` 환경 변수로 넘겨 바이너리가 Chrome을 따로 띄우지 않게 한다([인자](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-bridge-execution.ts#L170-L182)).
- 사용자 값이 전역 옵션으로 해석되지 않도록 `batch --json` stdin으로 전달한다([batch](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/protocol/agent-browser-batch-command.ts#L1-L8)).
- 사용자의 개인 agent-browser 설정은 격리하고 dialog 자동 수락을 끈다([env](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-process-environment.ts#L35-L47)).
- Resources의 `skills/agent-browser`, `skill-data`는 바이너리가 버전에 맞는 안내를 찾도록 함께 싣는 것이다([builder 주석](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/config/electron-builder.config.cjs#L170-L173)). Orca 에이전트용 진입점은 `orca-cli` skill이다([skill 설명](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/skills/orca-cli/SKILL.md#L4-L11)).

### 메모리 기여
- bridge와 CDP proxy는 Electron main에 있고, 세션은 첫 명령 때 만들어진다([session 생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/session-lifecycle/agent-browser-bridge-lifecycle.ts#L138-L159)).
- `agent-browser`는 탭(session)별 daemon을 남기며 유휴 10분 뒤 만료된다([idle timeout](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/helper-process/agent-browser-process-environment.ts#L9-L10)). 고아 세션 정리 루틴이 있다([sweep](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/browser/agent-browser/session-lifecycle/agent-browser-orphan-sweep.ts#L31-L37)).
- 대상 페이지의 Chromium renderer가 필요하므로 browser 기능의 탭 비용이 함께 든다.
- 측정값: [메모리 측정](#메모리-측정)의 `agent-browser` 실행 파일은 11개, RSS 합 21.86 MB, footprint 합 28.55 MB다(실행 파일명 기준 관측치). bridge와 CDP proxy는 Electron main(footprint 980.00 MB)에 있어 분리할 수 없고, 대상 페이지의 renderer 비용은 별도로 측정하지 못했다.

### Rust 대안
- macOS: `agent-browser`(Rust CLI, Apache-2.0: `npm view agent-browser@0.43.0 license`로 확인)를 데몬이 그대로 실행하고 `--session`과 CDP endpoint로 Chrome/Chromium에 붙인다. 직접 구현하면 `chromiumoxide`로 `Accessibility.getFullAXTree`, `Input.*`, `Page.captureScreenshot`을 호출한다. WKWebView에는 CDP가 없어 GUI 패널을 직접 조작할 수 없다.
- Windows: 같은 `agent-browser` Windows 바이너리나 `chromiumoxide`를 쓴다. 대상은 설치된 Chrome/Edge이며, GUI의 WebView2에 붙일 때는 `--remote-debugging-port` 인자를 `CoreWebView2EnvironmentOptions.AdditionalBrowserArguments` 또는 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` 환경 변수로 넘긴다.
- 위치: 데몬에 둔다. 에이전트는 데몬 CLI를 호출하고 headless Chrome은 세션이 있을 때만 띄워 유휴 종료한다. 모바일은 같은 페이지를 screencast로 지켜보고 on/off를 설정한다.

### 난이도
**중** — 외부 바이너리와 별도 Chrome을 쓰면 연결 코드는 작지만, 사용자가 보는 패널과 같은 탭을 조작하려면 browser의 엔진 선택에 묶여 어려워진다.

## 기능: computer use

### 동작
- 에이전트가 `orca computer` 명령으로 로컬 데스크톱 앱 창을 조작한다. 접근성 트리와 스크린샷을 읽고 클릭·타이핑·키 입력·스크롤·드래그를 보낸다. 가능한 플랫폼에서는 창을 앞으로 가져오지 않고 사용자의 키보드·포인터도 뺏지 않는다([스킬 설명](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/skills/orca-computer-use/SKILL.md#L3-L10)).
- 사용자 앱의 GUI를 다루는 기능이며 내장 브라우저 자동화와는 별개다([스킬 범위](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/skills/orca-computer-use/SKILL.md#L9-L10)).
- RPC는 앱 목록·실행, 창 목록, 상태 조회, 각 입력 동작과 macOS 권한 설정·상태 조회를 제공한다([RPC 정의](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/computer/computer.ts#L43-L100)).
- 비밀번호 관리자 류 앱은 조작을 거부한다([Windows 차단 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-windows/runtime.ps1#L675-L682), [macOS 거부 처리](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift#L856-L864)). macOS는 화면이 잠기면 `handshake`·`listApps` 외 요청을 거부한다([잠금 검사](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift#L5401-L5403)).
- 팀 정책으로 끌 수 있다([정책 검사](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/computer-team-policy.ts#L5-L11)).

### 구현 구조
- 흐름: CLI → 런타임 RPC → Node 사이드카(`computer-sidecar.js`) → 플랫폼 provider.
- 호스트 프로세스는 사이드카를 `fork`하고 Node IPC로 통신한다([fork](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/sidecar-transport/sidecar-client.ts#L222-L233)). 사이드카가 메서드를 provider에 분배한다([dispatch](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/computer-sidecar.ts#L46-L90)).
- provider는 macOS면 네이티브 helper, 그 밖에는 desktop script 방식이다([선택](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/computer-provider-lifecycle.ts#L30-L49)).
- macOS 구현: `Orca Computer Use.app`의 Swift 실행 파일을 detached로 띄우고([spawn](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/macos-native/macos-native-provider-transport.ts#L142-L155)), 0700 임시 디렉터리의 Unix socket과 일회용 토큰으로 접속한다([socket 준비](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/macos-native/macos-native-provider-transport.ts#L101-L108)). 프로토콜은 줄 단위 JSON이다([요청 전송](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/macos-native/macos-native-provider-client.ts#L103-L122)). release 서명 helper는 상대 프로세스의 서명 team을 검증한다([peer 검증](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift#L5236-L5241)).
- macOS helper는 접근성 API(AX)로 트리를 읽고, Electron·Chromium 앱에는 `AXManualAccessibility`를 켠다([AX 활성화](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift#L1685-L1688)).
- 스크린샷은 macOS 14 이상에서 ScreenCaptureKit을 쓰고 실패하면 `CGWindowListCreateImage`로 넘어간다([캡처](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-macos/Sources/OrcaComputerUseMacOS/main.swift#L3512-L3522)).
- 백그라운드 입력은 `CGEvent.postToPid`와([전달](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/BackgroundInputTransport.swift#L309-L311)) `dlopen`으로 찾는 SkyLight 비공개 심볼을 함께 쓴다([private symbol](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-macos/Sources/OrcaComputerUseMacOSCore/BackgroundInputTransport.swift#L407-L438)).
- Windows 구현: 2,800줄대 PowerShell `runtime.ps1`이 UI Automation 패턴([패턴 클릭](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-windows/runtime.ps1#L1922-L1932)), `SendInput`([유니코드 입력](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-windows/runtime.ps1#L316-L338)), `PrintWindow`([창 렌더](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-windows/runtime.ps1#L430-L432))를 쓴다. 렌더가 비면 화면 복사로 대체한다([fallback](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-windows/runtime.ps1#L1650-L1658)). `-Serve` 모드에서 stdin/stdout NDJSON으로 요청을 받는다([serve loop](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/native/computer-use-windows/runtime.ps1#L2802-L2812)).
- 사이드카는 직전 트리를 보관해 변화분만 돌려준다. 기준선은 최대 32개, 2분이다([tree diff](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/computer-snapshot-tree-diff.ts#L8-L14)).
- 번들에는 `/Applications/Orca.app/Contents/Resources/Orca Computer Use.app`이 들어 있다(소스는 `native/computer-use-macos`).

### 메모리 기여
- 상시 상주가 아니다. 사이드카는 첫 요청 때 만들어진다([지연 생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/sidecar-transport/sidecar-client.ts#L111-L117)). 사이드카 클라이언트에서 유휴 종료 타이머는 찾지 못했으므로 한 번 뜨면 호스트 종료나 오류 때까지 남는 것으로 보인다(추정).
- macOS helper는 별도 바이너리이며 첫 provider 호출 때 뜬다([시작](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/macos-native/macos-native-provider-client.ts#L103-L109)). 종료 요청이나 연결 해제 때 회수한다([shutdown](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/macos-native/macos-native-provider-client.ts#L74-L96)).
- Windows PowerShell 프로세스는 재사용되며 120초 유휴 시 내려간다([유휴 한도](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/desktop-script/runtime-host/desktop-script-runtime-host.ts#L20-L21), [재사용 이유](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/computer/desktop-script/runtime-host/desktop-script-runtime-host.ts#L47-L48)).
- 스크린샷과 접근성 트리는 helper·사이드카·호스트를 거치며 일시적으로 버퍼를 차지한다(추정).
- 측정값: `Orca Computer Use.app`은 [메모리 측정](#메모리-측정)의 보조 실행 파일 표에서 0개였고 `orca-computer-use-macos`도 세 차례의 실행 파일 목록에 없었다. 즉 측정 시점에는 이 기능이 떠 있지 않아 실행 중 값은 얻지 못했다.

### Rust 대안
- macOS: `accessibility-sys` 또는 `objc2-application-services`(AXUIElement), `objc2-core-graphics`(`CGEventPostToPid`), `screencapturekit`(`SCScreenshotManager`), `libloading`(SkyLight 비공개 심볼)
- Windows: `windows` 크레이트(`IUIAutomation`, `SendInput`, `PostMessageW`, `PrintWindow`, Windows.Graphics.Capture) 또는 `uiautomation`
- 위치: 데몬이 RPC와 정책을 맡고, 입력·캡처는 대상 데스크톱의 로그인 세션에서 도는 별도 helper 프로세스에 둔다(macOS TCC 권한과 Windows 세션 0 격리 때문). 모바일 앱은 직접 조작하지 않고 활성 상태·마지막 스크린샷·중단 버튼 정도만 보인다.
- Node 사이드카 단계는 없앨 수 있다. 기존 Swift helper를 JSON socket 프로토콜 그대로 재사용하면 초기 비용이 크게 줄어든다. 화면 없는 Linux 서버에서 데몬만 돌리면 이 기능은 비활성이다.

### 난이도
**상** — 앱마다 다른 접근성 동작, 백그라운드 입력용 비공개 API, 권한·서명 처리를 플랫폼별로 따로 만들어야 한다(Swift helper 재사용 시 macOS는 중).

## 기능: agent usage

### 동작
- 두 가지 표시가 있다. 하나는 상태 표시줄의 구독 한도 칩이다. 공급자별 사용률과 초기화 시각을 보이고, 상세 팝업·새로고침·계정 전환을 제공한다([상태 표시줄 영역](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/status-bar/StatusBarUsageArea.tsx#L39-L50), [한도 창 자료형](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/agent-usage/rate-limits/rate-limit-types.ts#L4-L13)).
- 다른 하나는 통계 화면의 토큰·비용 분석이다. Claude, Codex, OpenCode, Muse의 로컬 기록을 일별·세션별·분류별로 집계한다([usage service](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/backend/usage-service.ts#L89-L100)).
- 한도 조회 대상은 Claude, Codex, Gemini, OpenCode Go, Kimi, MiniMax, Grok, Antigravity, Cursor, Copilot, ZCode, Muse, DeepSeek이다([공급자 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/service/service-polling.ts#L74-L88)).
- 페어링한 모바일 앱에서도 계정과 한도를 실시간으로 본다([구독 RPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/accounts/account-subscription-method.ts#L14-L19)).

### 구현 구조
- 한도(`rate-limits`)와 분석(`*-usage`)은 서로 다른 경로다.
- 한도 폴링: 기본 15분, 최소 30초([간격](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/service/service-types.ts#L103-L108)). 페어링 클라이언트가 보고 있거나 데스크톱 창이 포커스일 때만 폴링한다([조건](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/service/service-polling.ts#L57-L70)).
- Claude: Keychain([서비스 이름](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/claude-accounts/runtime-auth/keychain.ts#L38-L45)) 또는 `.credentials.json`([파일 경로](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/providers/claude/claude-oauth-credentials.ts#L137-L141))의 OAuth 토큰으로 `api.anthropic.com/api/oauth/usage`를 호출한다([endpoint](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/providers/claude/claude-oauth-usage-request.ts#L24-L25)).
- Claude 실시간값: 관리 `statusLine` 스크립트가 `rate_limits`를 로컬로 POST해 endpoint 429를 피한다([설계 이유](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/agent-usage/rate-limits/claude-statusline-rate-limits.ts#L1-L6), [스크립트](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/claude/hooks/statusline-script.ts#L31-L34)).
- Codex: 짧게 `codex app-server`를 띄워([probe spawn](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/providers/codex/codex-fetcher.ts#L141-L147)) JSON-RPC `account/rateLimits/read`를 보낸다([요청](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/providers/codex/codex-rpc-rate-limit-probe.ts#L209-L209)). `chatgpt.com/backend-api/wham/usage` HTTP 경로도 있다([backend client](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/providers/codex/codex-backend-usage-client.ts#L23-L23)).
- 분석: `~/.claude/projects`와 `transcripts`의 JSONL을 재귀 탐색하고([탐색](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/claude-usage/transcript-file-discovery.ts#L45-L50)), OpenCode는 SQLite를 읽기 전용으로 연다([DB 열기](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/opencode-usage/scanner.ts#L74-L77)).
- 파싱은 worker thread에서 한다. worker가 없어도 main에서 대신 파싱하지 않는다([client](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/usage/scan-worker/usage-scan-worker-client.ts#L37-L51)). 결과는 캐시에 저장하고 필요할 때만 읽는다([지연 로드](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/usage/provider-lifecycle/usage-provider-store-lifecycle.ts#L48-L54)).
- 모바일: `accounts.subscribe`가 최초 snapshot 뒤 변화분을 보낸다([delta 전송](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/accounts/account-subscription-method.ts#L72-L82)). 휴대폰은 저장 시 사용량 숫자를 제거한다([저장 규칙](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/mobile/src/accounts/accounts-snapshot-stream.ts#L34-L52)).
- 외부 의존은 각 에이전트 CLI·인증 파일과 공급자의 HTTP endpoint다. 일부는 공개 API가 아니어서 형식이 바뀔 수 있다(추정).

### 메모리 기여
- 한도 서비스는 데스크톱에서는 Electron main에, 서버에서는 `orcad`에 상주한다([서버 쪽 생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/orcad/account-launch/orcad-account-services.ts#L65-L71)). 보관 자료는 공급자별 snapshot이라 작을 것이다(추정).
- 분석 store는 데스크톱의 별도 utility process(`backend-entry.js`)에 있다([fork](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/backend-desktop/backend-supervisor.ts#L202-L209)). 쓰지 않으면 2분 뒤 내린다([유휴 한도](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/backend-desktop/backend-desktop-capabilities.ts#L95-L95), [회수](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/backend-desktop/backend-supervisor.ts#L131-L143)).
- 스캔 worker thread는 60초 유휴 시 해제한다([teardown](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/usage/scan-worker/usage-scan-worker-client.ts#L25-L27)). 첫 전체 스캔은 기록이 많을수록 일시 사용량이 커진다(추정).
- Codex 한도 조회 때마다 `codex app-server` 자식 프로세스가 잠깐 뜬다([probe](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/rate-limits/providers/codex/codex-fetcher.ts#L138-L161)).
- 측정값: 기능 단독 수치는 측정하지 못했다. 한도 서비스는 [메모리 측정](#메모리-측정)의 Electron main(footprint 980.00 MB) 안에 있다. 분석 store가 있는 utility process는 3개의 합이 footprint 422.00 MB, RSS 670.41 MB이지만 세 utility의 세부 역할은 확인하지 못해 이 기능의 몫은 알 수 없다.

### Rust 대안
- macOS: `reqwest`, `serde_json`, `security-framework`(Keychain), `rusqlite`, `tokio::process`(`codex app-server`)
- Windows: `reqwest`, `serde_json`, `.credentials.json` 읽기와 필요 시 `keyring`(Credential Manager), `rusqlite`, `tokio::process`
- 위치: 데몬에 둔다. 인증 파일과 transcript가 에이전트가 도는 머신에 있기 때문이다. GUI와 모바일 앱은 같은 snapshot·delta 스트림을 구독해 한도 막대와 일별 합계를 보인다.
- 메모리를 줄이려면 JSONL을 줄 단위 스트리밍으로 읽고 파일별 offset과 일별 합계만 SQLite에 남긴다. 처음에는 Claude·Codex만 옮기면 범위가 크게 준다.

### 난이도
**중** — HTTP와 파일 파싱 자체는 단순하지만 인증 위치, 계정 전환, 비공개 응답 형식, 중복 집계 방지를 공급자마다 맞춰야 한다.

## 기능: cli update

### 동작

정정: `cli update`는 orca CLI 자체의 업데이트가 아니다. `orca` CLI에는 자신을 갱신하는 명령이 없고 앱에 번들되어 앱 업데이트로 함께 바뀐다 (추정: specs의 `update` 계열 명령을 검색한 결과다). 해당 기능은 사용자가 설치한 **에이전트 CLI의 업데이트 확인·실행**이다.

참고: 원격 서버의 Orca 버전은 별도 명령으로 관리한다. [`orca environment update`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/specs/managed-server.ts#L18-L30)는 관리 서버를 현재 빌드 버전으로 올리고(실행 중인 터미널이 있으면 `--force` 없이는 미룬다), [`orca environment rollback`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/cli/specs/managed-server.ts#L31-L38)은 되돌린다. 데몬을 자기 서버에서 돌릴 Rust ADE에도 같은 기능이 필요하다.

- 대상은 [Claude, Codex, Grok, OpenCode, Copilot 등 19종](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/agent-launch/installation/agent-cli-update.ts#L6-L27)이다.
- 앱 시작 [15초 뒤 로컬을 확인](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/agent-cli-update/use-local-agent-cli-update-check.ts#L5-L24)하고, 다른 host는 그곳에서 채팅을 시작할 때 확인한다. 설정으로 끌 수 있다.
- 설치·최신 버전과 실행할 명령을 보여 주고, 최신 CLI가 있어야 쓸 수 있는 [새 모델 목록](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/agent-launch/installation/agent-cli-update.ts#L45-L55)도 알려 준다.
- 실행 불가한 설치(Homebrew, WinGet, 구버전 등)는 [사용자가 직접 칠 명령이나 URL](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-update-agents.ts#L38-L57)을 안내한다. 실패하면 updater 출력을 보여 준다.
- 모바일에서도 [확인과 실행](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/server/runtime-rpc-mobile-host-update-methods.ts#L3-L6)이 된다.
- 이와 별개로, CLI가 없는 host를 위해 Orca가 받아 두는 [관리 사본 9종](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/managed-agent-cli/managed-agent-cli-registry.ts#L28-L40)은 묻지 않고 갱신된다. 사용자의 설치가 항상 우선한다.

### 구현 구조

- renderer·모바일 → RPC [`agentCliUpdate.check`/`run`/`subscribe`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/host-management/agent-cli-update.ts#L15-L38) → host의 `src/main/agent-cli-update`. `run`은 `host-admin` 권한이다.
- 탐지: 에이전트 실행 환경의 PATH에서 [실제 CLI를 찾고](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-own-install.ts#L44-L68) realpath로 설치 방식을 판별한다. Orca 관리 사본(`agent-runtimes`)은 제외한다.
- 버전: `--version`은 [파일이 바뀌었을 때 등에만, 동시 3개](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-update-service.ts#L45-L51) 실행한다.
- 최신 릴리스: npm registry, GitHub releases, ACP registry, agy manifest, Claude 채널을 [최대 1시간에 한 번](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-latest-release.ts#L37-L59) 조회한다. 모델 요구 버전 표는 [orca 저장소의 JSON](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-model-requirements.ts#L13-L15)을 읽는다.
- 실행: 에이전트별 [update 정의](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-update-agents.ts#L78-L96)대로 그 CLI의 자체 updater를 띄운다. [무출력 3분, 최대 10분, 출력 64KB](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-updater-process.ts#L5-L11) 제한이 있다. 프로세스 실행은 내부 패키지 `@orca/process-host`다.
- 동시성: 같은 에이전트의 [확인과 업데이트는 겹치지 않고](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-update-gate.ts#L19-L52), 성공 여부는 종료 코드보다 [업데이트 후 다시 읽은 버전](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-update-service.ts#L276-L284)으로 판단한다.
- 관리 사본: 시작 [2분 뒤와 실제 사용 시점](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/runtime/rpc/methods/host-management/managed-runtime-install.ts#L258-L268)에 확인하고, [staging에서 검증한 뒤 rename으로 게시](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/node-runtime/managed-runtime-release-install.ts#L1)한다.
- 앱 자체 업데이트는 별개다. `src/main/updater`가 [`electron-updater`](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/updater/electron-updater-loader.ts#L5-L8)를 쓰고 main 프로세스 [타이머로 주기 확인](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/updater/lifecycle/updater-scheduling.ts#L39-L45)한다.

### 메모리 기여

- 로직과 캐시(버전·릴리스 Map)는 host의 Electron main(서버면 서버 런타임)에 있으며 크기가 작다. UI 상태는 renderer store에 있다.
- 상주 프로세스는 없다. 순간 부하는 `--version` 탐침(CLI 런타임 전체가 뜨므로 [동시 3개로 제한](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-update-service.ts#L47-L48))과 업데이트 때의 npm 등 installer(동시 [3개](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/agent-launch/installation/agent-cli-update-runs.ts#L14-L15))다.
- 메모리보다 디스크가 크다. 관리 사본은 이전 릴리스를 다음 시작까지 남겨 [Linux 기준 약 1.7GB](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/node-runtime/managed-runtime-auto-updater.ts#L18-L20)가 추가될 수 있다고 주석에 적혀 있다.
- 측정값: 기능 단독 수치는 측정하지 못했다. 로직과 캐시는 [메모리 측정](#메모리-측정)의 Electron main(footprint 980.00 MB) 안에 있어 분리할 수 없다. `--version` 탐침과 installer는 일시 프로세스라 측정 표에 해당 행이 없다.

### Rust 대안

- macOS: `tokio::process`로 자체 updater 실행, `which`로 탐색, `std::fs::canonicalize`로 설치 방식 판별, `reqwest` + `serde_json`으로 릴리스 조회, `semver`로 비교한다. GUI 프로세스 환경이 아닌 로그인 셸의 PATH를 읽어 와야 한다.
- Windows: 같은 크레이트를 쓰되 `.cmd` shim 판별, Codex용 [System32 우선 PATH](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/agent-cli-update/agent-cli-updater-environment.ts#L7-L11) 보정, `windows` 크레이트의 Job Object로 timeout 시 프로세스 트리 종료를 처리한다.
- 위치: 확인·실행·캐시는 CLI가 설치된 host의 데몬에 둔다. GUI와 모바일 앱은 목록, Update 버튼, 실패 로그를 보여 주고 완료 이벤트를 구독한다.

처음에는 사용자가 쓰는 Claude·Codex·Antigravity만 지원하고 관리 사본 다운로드는 빼는 것을 권한다. 데몬·앱 자체 업데이트는 별도 과제로, macOS는 Sparkle 연동, Windows는 `velopack` 같은 도구를 검토한다.

### 난이도

**중** — 흐름은 단순하지만 에이전트·설치 방식별 예외가 많고 외부 CLI 변화에 계속 맞춰야 한다 (관리 사본까지 옮기면 상).

## 기능: caffeinate

### 동작
- 상태 표시줄의 커피 아이콘에서 `On`(항상 깨어 있음), `Agent`(에이전트 작업 중에만), `Off`를 고른다([메뉴](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/status-bar/CaffeinateStatusSegment.tsx#L149-L182)). 내부 값은 `on`/`auto`/`off`다([mode](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/shared/app-lifecycle/computer-awake-mode.ts#L1-L8)).
- 아이콘은 실제로 절전 방지를 잡고 있는지에 따라 밝기가 달라진다([아이콘](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/status-bar/CaffeinateStatusSegment.tsx#L128-L129)).
- macOS에서는 덮개를 연 상태의 유휴 절전만 막고, 덮개를 닫으면 잠든다. Windows의 덮개 동작은 OS 전원 설정을 따른다([설명 문구](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/settings/agents/behavior/agent-awake-copy.ts#L32-L43)).
- 페어링한 웹 클라이언트와 팀 정책으로 차단된 경우에는 아이콘을 숨긴다([숨김 조건](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/renderer/src/components/status-bar/CaffeinateStatusSegment.tsx#L98-L100)).

### 구현 구조
- 전부 Electron main의 `AgentAwakeService`다. 설정 모드와 팀 정책을 반영해 `on`이거나 `auto`이면서 작업 중인 에이전트가 있을 때 잡는다([결정](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/agent-awake-service.ts#L201-L222)).
- 작업 상태는 agent hook server의 pane 행에서 받는다([binding](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/agent-awake-hook-status-binding.ts#L17-L43)). 이번 실행에서 관찰한 `working`만 유효하고 2시간 갱신이 없으면 만료한다([lease](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/agent-awake-status-lease.ts#L62-L69), [만료값](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/agent-awake-status-lease.ts#L3-L3)).
- macOS 구현: `/usr/bin/caffeinate -i -s -w <Orca pid>`를 자식으로 띄운다([spawn](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/macos-system-sleep-assertion.ts#L74-L77)). 실패하면 Electron `powerSaveBlocker`의 `prevent-display-sleep`으로 대체한다([분기](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/agent-awake-service.ts#L206-L216), [blocker](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/agent-awake-service.ts#L242-L251)).
- Windows 구현: `powerSaveBlocker`만 쓴다. Linux는 여기에 `systemd-inhibit`로 덮개 스위치까지 막는다([inhibit](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/linux-lid-sleep-assertion.ts#L79-L93)).
- Windows의 WSL 호스트 에이전트는 별도 stream으로 합산한다([wiring](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/main-process-observers.ts#L103-L118)).
- 상태 변화는 IPC `agentAwake:changed`로 renderer에 보낸다([IPC](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/ipc/settings/settings.ts#L28-L37)).
- 별도로 bot의 백그라운드 실행은 `prevent-app-suspension`을 잡는다([hold](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/main-process-observers.ts#L60-L63)). `orcad`처럼 데스크톱이 아닌 호스트에는 이 hold가 없다([주석](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/background-run-awake-hold.ts#L1-L3)).

### 메모리 기여
- 서비스는 Electron main에 앱 수명 동안 상주하지만 상태 map과 타이머 정도다([생성](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/startup/main-process-observers.ts#L89-L99)).
- macOS의 `caffeinate`와 Linux의 `systemd-inhibit` 자식 프로세스는 절전 방지 중에만 있다([시작·해제](https://github.com/stablyai/orca/blob/4eaacae04356849f4e104fa013bbd31551631ed6/src/main/power/agent-awake-service.ts#L206-L220)).
- 측정값: 기능 단독 수치는 측정하지 못했다. 서비스는 [메모리 측정](#메모리-측정)의 Electron main(footprint 980.00 MB) 안에 있어 분리할 수 없다. `caffeinate`·`systemd-inhibit` 자식 프로세스는 측정 대상 경로(앱 번들) 밖이라 측정하지 않았다.

### Rust 대안
- macOS: `objc2-io-kit` 또는 직접 FFI로 `IOPMAssertionCreateWithName`(`PreventUserIdleSystemSleep`). 가장 단순하게는 `caffeinate -i -s -w <pid>` spawn. `keepawake` 크레이트도 후보다.
- Windows: `windows` 크레이트의 `PowerCreateRequest`/`PowerSetRequest`(`PowerRequestSystemRequired`) 또는 `SetThreadExecutionState`
- 위치: 데몬에 둔다. 에이전트가 도는 머신을 깨워야 하고 데몬은 에이전트 상태를 직접 안다. GUI와 모바일 앱은 모드 전환과 활성 여부를 RPC로 표시한다.
- 원본은 데스크톱 앱에만 있으므로 데몬 단독 실행과 원격 전환은 새로 얻는 기능이다. 이미 잠든 머신은 폰에서 깨울 수 없다. 화면까지 켜 둘 필요는 없으므로 시스템 절전만 막는 편이 낫다.

### 난이도
**하** — OS API 한두 개와 에이전트 상태 기반 lease 로직이 전부다.
