# herdr·herdr-core 분석

- herdr 기준 커밋: `fc0f99a5c54e40e60270c4f91c20ebaef03bb924`
- herdr-core 기준 커밋: `87897769d249586853732804463d7932d8b5fcde`
- 참고: herdr-app `11ca88ff7f968cf7bb6503b9707893ebb7b53bef`
- 참고: 로컬 ghostty 클론 `2b913a8b7ff2c81b557519511e8b2549bc4b0092`

herdr-core의 `vendor/ghostty` 서브모듈(고정 커밋 `1e5cdb865807abc990181efb8ebfa9122955cce2`)은 체크아웃돼 있지 않다. 그래서 OSC 7501 파서는 로컬 ghostty 클론에서 확인했다. 본문의 `path:line`은 각 저장소 루트 기준 경로다.

## 5줄 요약

1. 두 저장소 모두 Apache-2.0이다. herdr(Herdr 1)는 TUI 멀티플렉서다. 서버가 워크스페이스·탭·pane과 렌더링을 모두 맡는다. herdr-core(`hc`)는 그 뒤를 잇는 "그리지 않는 터미널 런타임"이고, herdr-app(gpui 데스크톱)이 여기에 클라이언트로 붙는다.
2. herdr-core는 프로세스를 셋으로 나눈다. holder 프로세스가 PTY를 소유하고 원시 출력 tail 1MB를 보관한다. core 데몬은 libghostty-vt로 화면 상태와 스크롤백(기본 5MB)을 유지한다. viewer는 원시 바이트 스트림을 받아 스스로 파싱한다.
3. 프로토콜은 JSON-RPC 2.0 한 줄 모드와 `[channel u32][kind u8][len u32]` 프레임 모드 두 가지다. credit 기반 흐름 제어, "leader viewer가 grid 크기를 정하는" 크기 모델, OpenRPC 스키마 자동 생성을 갖췄다. krill의 데몬–클라이언트 경계와 거의 그대로 맞는다.
4. 에이전트 상태를 정하는 방식이 둘이 정반대다. herdr 1은 에이전트 22종의 화면 정규식 manifest와 hook 통합을 쓰고, herdr-core는 OSC 7501(Program Status Protocol)로 프로그램이 직접 보고한 값만 받는다. 원격은 SSH stdio 터널과 iroh(QUIC, E2EE, PQ 하이브리드) 네트워크 두 가지다.
5. krill은 herdr-core의 구조(holder 분리, 프레임·credit·leader 크기 모델, OSC 7501, 상태 저장 방식)를 참고하거나 일부를 옮겨 쓸 만하다. herdr 1의 서버 측 렌더링과 TUI 결합은 피하는 게 좋다. 메모리 실측값은 없다. 저장소에 측정 자료가 없고 바이너리도 설치돼 있지 않기 때문이다.

---

## 1. 저장소 정체, 관계, 구성

### 1.1 herdr (Herdr 1)
- 단일 크레이트 `herdr` 0.9.5와 `crates/ghostty-vt`로 이뤄진다. 설명은 "terminal workspace manager for AI coding agents"다(`herdr/Cargo.toml:1-10`, `:23-25`). Rust 약 30만 5천 줄이다. 그중 `src/client` 6.7만 줄, `src/app` 3.9만 줄, `src/server` 3만 줄이다.
- 주요 의존성: ratatui·crossterm(TUI), 직접 vendoring하고 패치한 portable-pty(`Cargo.toml:39`, `:58`), interprocess(로컬 소켓), bincode(내부 와이어), tokio. Linux에서는 zbus(logind 종료 지연)도 쓴다(`Cargo.toml:62-65`).
- **프로세스 모델**: 백그라운드 서버와 thin client(TUI) 구조다.
  - 서버는 "virtual ratatui Buffer"에 그려서 클라이언트에 프레임을 보낸다(`src/server/headless.rs:1-15`).
  - 클라이언트는 받은 프레임을 diff해 실제 터미널에 blit한다(`src/client/mod.rs:1-13`, `src/protocol/render_ansi.rs:1-15`).
  - 소켓은 둘이다. JSON API용 `herdr.sock`와 바이너리 프로토콜용 `herdr-client.sock`이다(`src/server/headless.rs:5-6`).
- **마이그레이션 중**: AGENTS.md는 "server-owned runtime protocol with the TUI as one client"로 옮겨 가는 중이라고 적고, 새 기능을 서버 사실과 TUI 표현 상태로 나누라고 한다(`herdr/AGENTS.md`의 "Runtime/client boundary guardrail" 절). 그 결과 "client-owned shell" 엔드포인트가 생겼다. 세대(generation) 1 계약과 `shell.surface.v1` 같은 codec 이름을 쓴다(`src/protocol/endpoint.rs:14-33`). 바이너리 내부 프로토콜은 `PROTOCOL_VERSION = 22`이고 프레임 상한은 2MB다(`src/protocol/wire.rs:20-24`).
- **세션 모델**: session(이름 붙은 서버 네임스페이스) > workspace > tab > pane(실제 터미널, 분할 레이아웃 트리)이다(`docs/next/website/src/content/docs/concepts.mdx`, `src/workspace.rs:176-207`).
- **영속성**: 레이아웃은 `~/.config/herdr/session.json`에 저장한다. pane 화면 기록 `session-history.json`은 기본으로 꺼져 있다(`src/persist.rs:1-5`, `session-state.mdx`). 레이아웃 스냅숏은 최대 48개, 15분 간격으로 남긴다(`session-state.mdx`). 서버를 재시작하면 프로세스는 사라지고 레이아웃만 돌아온다.

### 1.2 herdr-core (`hc`)
- 가상 workspace이고 크레이트는 `herdr-core`(바이너리)와 `ghostty-vt`(FFI 바인딩) 둘이다(`herdr-core/Cargo.toml`, `crates/herdr-core/Cargo.toml`). 약 6만 4천 줄이며 그중 상당 부분이 테스트다.
- 정체성 규칙은 AGENTS.md에 있다.
  - "Core is a runtime, not a multiplexer. If a feature only makes sense with a layout or a workspace to return to, it does not belong here."(`herdr-core/AGENTS.md:24-25`)
  - "Fresh code. Do not copy from Herdr 1"(`:29`)
  - "Status comes only from OSC 7501. No screen detection, no agent registry"(`:34`)
  - "Lean, KISS"(`:42`)
- **프로세스 모델은 3단**이다.
  1. **holder**: "owns every PTY, is every program's parent, always reads output. … No parsing, no policy. It keeps a ~1 MB tail per terminal so a core that crashed can rebuild screens, and restarts a crashed core itself."(`crates/herdr-core/src/holder.rs:1-4`, `TAIL_BYTES = 1 << 20` `:17`). holder는 빌드마다 하나씩 뜬다. 새 빌드가 뜨면 이전 holder는 DRAIN 상태가 되고, 마지막 터미널이 끝나면 종료한다(`holder_proto.rs:22-23`, `runtime/holders.rs:5-27`).
  2. **core 데몬**: 세션마다 하나다. `core.lock` 파일 잠금으로 보장하고 Unix 소켓(Windows는 named pipe)을 연다(`server.rs:1-2`, `:63-67`). tokio는 **`new_current_thread`** 런타임이다(`server.rs:88`). 라이브 터미널마다 libghostty-vt 화면을 하나씩 가진다(`runtime.rs:1-2`, `State.screens` `:57`).
  3. **viewer/클라이언트**: CLI(`hc attach`), herdr-app, 직접 만든 앱이 여기에 해당한다. herdr-app은 `hc connect` 하위 프로세스의 stdio로 프레임 모드를 쓴다(`herdr-app/src/hc.rs:1-2`). 사용하는 메서드는 `terminal.*`, `doc.get/set`, `events.subscribe`뿐이다(`herdr-app/src/hc.rs:241`).
- **core ↔ holder 와이어**: `[kind u8][terminal u32 LE][len u32 LE][payload]` 형식이다. 제어 메시지는 JSON, 터미널 바이트는 원시 바이트로 보낸다. 메시지는 SPAWN·INPUT·RESIZE·SIGNAL·FOREGROUND·DRAIN 등이 있다(`holder_proto.rs:1-32`).
- **데이터 모델**: workspace도 layout도 없다. 평평한 terminal 레코드(id `t7`, 이름, label, parent/children, keep, status)만 있다(`terminals.rs:1-2`). 레이아웃 같은 클라이언트 상태는 불투명 JSON "documents"(`doc.get/set`, 낙관적 버전, 문서당 1MiB, `docs.json`)로 맡긴다(`schema/README.md`의 "Documents" 절). herdr-app은 레이아웃을 `"herdr-app"`이라는 이름의 문서로 저장한다(`herdr-app/src/mirror_sync.rs:77`, `:95`).
- **API**: OpenRPC 기준 메서드 49개다(`schema/hc.openrpc.json`). 종류는 hello, server.\*, network.\*, terminal.run/list/get/kill/rm/keep/label/read/attach/send/wait/keys/interrupt/put\*, stream.open, machine.exec/add/…, file.read/write/edit, doc.\*, events.subscribe다. 스키마는 Rust 타입에서 생성하고, `released.openrpc.json`과 비교해 하위 호환을 깨는 변경이 들어오면 테스트가 실패한다(`schema/README.md:1-20`).
- **영속성**(`docs/security.md`의 "State and endpoints" 절):
  - `~/.local/state/herdr-core/<session>/` 아래 `terminals.json`(레지스트리, 원자적 쓰기, 변경 후 2초 내 저장 `runtime.rs:204`)
  - `screens/<id>.snap`(ghostty 스냅숏 인코딩, `runtime.rs:286-295`, `:408-409`)
  - `docs.json`, `peers.json`, 로그
  - 상태 파일은 암호화하지 않는다.

### 1.3 관계
herdr-core 문서는 herdr 1을 "Herdr 1"이라 부르며 코드 복사를 금지한다. 차세대 구성은 herdr-core(런타임)와 herdr-app(GUI)이다(추정: herdr 1 TUI는 유지보수 단계로 보인다). herdr 1 엔드포인트에 "Cloud" 연결 종류가 있어서 둘이 iroh 네트워크로 연결되는 것으로 보이지만(`src/protocol/endpoint.rs:1-9`) 연결 경로는 확인하지 않았다.

---

## 2. 터미널 구현

### 2.1 PTY
- **herdr 1**: 패치한 portable-pty를 쓴다. Windows ConPTY DLL 로딩 문제를 고쳤다(`vendor/portable-pty.patches.md`). Unix에서는 pane마다 poll 기반 actor 스레드 `herdr-pty-<pane>`과 wake pipe를 둔다(`src/pty/actor/unix.rs:433-436`).
- **herdr-core**: 외부 PTY 크레이트 없이 `platform/unix.rs`(openpty, 프로세스 그룹, termios)와 `platform/windows_pty.rs`(ConPTY, job object)를 직접 구현했다(`platform/unix.rs:1`, `platform/windows_pty.rs:1`). holder는 터미널마다 **OS 스레드 3개**를 둔다. 입력 writer(`holder.rs:394-401`, 이유는 "a program that stops reading blocks only itself" `:25-26`), pump(reader), reap(waiter)이다(`holder.rs:421-423`).

### 2.2 VT 파서와 화면 상태
- 두 저장소 모두 **libghostty-vt**(Zig, Ghostty, MIT)를 정적 링크한다.
  - herdr 1은 배포용 tarball을 vendoring하고 로컬 패치를 붙였다. 예: modifyOtherKeys 조회(`vendor/libghostty-vt.patches.md`, base `44f2a44d…`).
  - herdr-core는 upstream master를 서브모듈로 두고 빌드 때 Zig 0.16으로 컴파일한다(`crates/ghostty-vt/build.rs:1-70`, `-Doptimize=ReleaseFast -Dcpu=baseline`).
- herdr-core 바인딩은 필요한 호출만 감싼다(`crates/ghostty-vt/src/lib.rs:1`).
  - 쓰는 호출: `ghostty_terminal_new/vt_write/resize/snapshot_encode/decoder`, key·mouse encoder(`lib.rs:191-275`)
  - 쿼리 응답, XTVERSION, 크기 보고, 색 테마, **OSC 7501 콜백**(`OPT_PROGRAM_STATUS = 46` `:44`, `on_program_status` `:336-349`)
  - 스크롤백 상한은 바이트 단위다(`OPT_SCROLLBACK_MAX_BYTES` `:51`, `:417`).
- **relay**(`relay.rs:1-8`): 모든 바이트는 core 화면을 거친다. viewer에게도 모든 바이트를 보내되, core가 이미 답한 쿼리는 뺀다(두 번 답하지 않게). kitty 그래픽은 반대로 처리해서 viewer가 답한다.
- 결과적으로 **화면 파싱이 두 번 일어난다.** core가 한 번 파싱하고(read, wait, 첫 페인트, 상태용), viewer(herdr-app의 `ghostty-sys`)가 원시 바이트로 다시 파싱해 그린다(추정: herdr-app 쪽은 의존성과 hc.rs 구조로만 확인했다).

### 2.3 스크롤백·기록
- herdr-core: `history_mb` 기본 5MB/터미널(`config.rs:75-77`)과 holder tail 1MB/터미널을 따로 가진다.
- `stitch.rs`는 전체 화면 앱(alt screen)의 기록을 스크롤하며 페이지를 이어 붙여 읽는다(`stitch.rs:1-2`). 에이전트 TUI의 기록을 텍스트로 꺼내는 데 쓰인다.
- herdr 1: `scrollback_limit_bytes` 기본 10,000,000(`src/config.rs:76`, `src/config/model.rs:1054-1056`).

### 2.4 클라이언트가 끊겨도 세션이 사는 이유
- herdr 1: PTY를 서버 프로세스가 갖고 있어서 detach해도 계속 돈다. 업데이트 때는 `--handoff`로 PTY fd를 SCM_RIGHTS에 64개씩 묶어 새 서버로 넘긴다(`src/server/handoff.rs:20-29`). 이 방식은 Unix 전용이다.
- herdr-core: 계층이 하나 더 있다. core가 재시작·업데이트·크래시돼도 **holder가 PTY를 계속 쥐고 있다.** 새 core는 시작할 때 살아 있는 holder 소켓을 모두 찾아 adopt하고(`runtime/holders.rs:36-60`), holder tail로 화면을 다시 만든다. holder 자체가 죽은 경우(재부팅 등)에는 `--keep` 터미널이 새 셸로 복구된다. 원래 명령은 다시 실행하지 않는다. 백오프는 1.5·3·6·12·30·60초다(`schema/README.md`의 "Events" 절). `restore_screen = true`이면 이전 화면을 구분선 위에 보여 준다(`README.md`).

### 2.5 크기 조절과 다중 클라이언트
- herdr 1: 클라이언트마다 다른 탭을 볼 수 있다. 같은 탭을 보면 "the last one to focus, select, or interact with it controls that tab's pane sizes"(`concepts.mdx`의 "Client and server" 절).
- **herdr-core leader 모델**(`schema/README.md`의 "Attach streams"·"Ordered size control" 절, `viewers.rs:460-500`):
  - 터미널마다 grid는 하나다. attach, 타이핑, RESIZE, focus 획득이 control을 가져간다.
  - leader가 떠나도 크기는 그대로 남고 control은 비어 있게 된다.
  - observer는 입력도 크기 조절도 못 한다.
  - `resumed: true`로 붙으면 조용히 합류해서 control을 빼앗지 않는다.
  - `SIZE_CONTROL` 프레임(kind 7)은 바이트 스트림 안의 정확한 위치에 크기 변경을 알린다. 그래서 viewer와 core가 같은 grid로 reflow할 수 있다.
  - FACTS의 `size`는 control을 가져가지 않고 "선호 크기"만 갱신한다.
  - 자동 쿼리 응답은 `AUTOMATIC_INPUT`(kind 6)으로 보낸다. 이 응답은 control을 가져가지 않고 "사람 활동"으로도 세지 않는다.
- 흐름 제어: 초기 credit 256KiB, 4MiB 넘게 뒤처지면 backlog 대신 다시 페인트한다. 느린 스트림이 channel 0을 막지 않는다(`wire.rs:28-33`).
- **krill과의 대응**: krill에서 확정한 "모바일이 데스크톱 터미널을 폰 크기로 줄이고, 떠날 때 유지 또는 N분 뒤 복원, 데스크톱 Restore" 동작은 이 leader 모델과 맞는다. 폰이 attach해 control을 가져가면 grid가 줄고, 데스크톱은 SIZE_CONTROL을 받는다. Restore는 데스크톱이 RESIZE로 control을 되찾는 것이다. "N분 뒤 복원"은 krill이 정책으로 직접 추가해야 한다(추정).

---

## 3. 에이전트 통합

### 3.1 herdr 1: 다중 소스로 추론
- 상태 값은 `Idle/Working/Blocked/Unknown`이고 UI에서 `done`(완료됐지만 아직 안 본 상태)을 더한다(`src/detect/mod.rs:9-20`, `concepts.mdx`).
- 소스는 세 가지다. 포그라운드 프로세스, 화면 manifest, 통합(hook)이다. OSC 7501 보고(`ProgramStatus`, `detect/mod.rs:22-27`)도 받아서 우선순위로 중재한다.
- **화면 manifest**: 에이전트 22종(claude, codex, gemini, cursor, opencode, …)의 TOML 규칙이다(`src/detect/manifests/`). 예를 들어 Claude는 OSC 제목의 브라유 스피너와 하단 12줄의 "esc to interrupt" 정규식으로 판단한다(`src/detect/manifests/claude.toml:1-40`). 규칙은 `herdr.dev/agent-detection/index.toml` 카탈로그에서 원격으로 업데이트한다(`src/detect/manifest_update.rs:16`). AGENTS.md 자체가 에이전트 UI가 바뀔 때마다 manifest를 고쳐야 하는 유지보수 부담을 보여 준다(`herdr/AGENTS.md`의 "Agent Detection Updates" 절).
- **통합 설치**: 각 에이전트 설정에 hook 스크립트를 설치한다(`src/integration/assets/claude/herdr-agent-state.sh`). 예를 들어 Claude `SessionStart` hook이 `herdr pane report-agent-session --agent-session-id`로 세션 id와 transcript 경로를 보고한다. 이 값은 재시작 뒤 에이전트를 resume하는 데 쓰인다(`src/agent_resume.rs`).
- **알림**: 내장 mp3 소리(`src/sound.rs:1-3`), 클라이언트 토스트(`src/server/notifications.rs`), 바깥 터미널(Ghostty, iTerm2, kitty, WezTerm)로 보내는 OSC 알림(`src/terminal_notify.rs:11-32`), Windows 토스트(`Cargo.toml`의 windows `UI_Notifications`)를 쓴다.
- 플러그인은 manifest와 임의 argv 명령으로 구성되고 전체 CLI가 곧 API다(`plugins.mdx`).

### 3.2 herdr-core: 보고된 값만 저장
- 상태는 OSC 7501 하나에서만 온다. 레코드는 `state`(idle/working/done/blocked/error/clear), `kind`(permission/question/auth), `progress`, `id`, `app`, `title`, `message`이고(`crates/ghostty-vt/src/lib.rs:289-305`) 보고받은 그대로 저장한다(`status.rs:1-3`). root가 `working`을 벗어날 때마다 `turn` 카운터가 하나 오른다. 보고하지 않는 프로그램은 상태가 없다(`README.md:151-153`).
- 프로토콜 정의는 Ghostty upstream에 있다(`ghostty/src/terminal/osc/parsers/program_status.zig:1-23`). 예: `ESC ] 7501 ; state=working:app=cargo:progress=40 ESC \`. 질의(`?`)도 지원한다.
- **에이전트끼리 협업하는 기능**:
  - `hc run --bg`, `send`, `wait`, `read`, 템플릿(역할)
  - 부모–자식 관계. 자식이 attention 상태가 되거나 끝나면 부모 에이전트 입력에 "note"를 타이핑해 넣는다(`notes.rs:1-2`).
  - 입력 큐는 send, keys, 사람 입력이 섞이지 않게 막는다(`input.rs:1-2`).
  - **draft wait**: 사람이 쓰던 입력이 있으면 최대 60초까지 보내지 않고 기다린다(`README.md`의 "Draft wait" 절).
  - 포그라운드 프로세스와 cwd를 초당 약 2회 읽는다(`foreground.rs:1-3`).
- **OSC 7577 resume**: 프로그램이 자기 resume argv를 보고한다. 보고는 환경 변수 토큰으로 HMAC 인증하고, 타임스탬프 허용 범위는 ±60초다(`resume.rs:1`, `:14`, `resume/protocol.rs` 테스트). 인증을 통과해도 보고만으로는 실행하지 않는다.
- 상태 이벤트는 `events.subscribe` 스트림으로 흐른다. seq, heartbeat 15초, 뒤처지면 `missed` 스냅숏을 준다. OS 알림은 core가 하지 않고 클라이언트가 맡는다(추정: core 소스에서 OS 알림 호출을 찾지 못했다).

---

## 4. 원격, 인증, 플랫폼, 업데이트

### 4.1 원격
- **herdr 1**: SSH 명령의 stdio로 thin client를 브리지한다(`src/remote/attach.rs:1`, `src/remote/host.rs:1`).
- **herdr-core, SSH**: `hc machine add user@host`를 하면 상대 기기에 hc를 설치하거나 복사할 수 있고, 그 뒤 `ssh … hc connect`로 같은 프레임 프로토콜을 터널링한다. 원격 터미널은 `box/t3` 주소로 로컬 목록과 이벤트에 합쳐진다(`docs/machines.md`, `remote.rs:1-4`). SSH가 인증과 암호화를 맡고 core는 별도 계층을 더하지 않는다(`docs/security.md`의 "Remote trust" 절).
- **herdr-core, network(iroh)**: "Decentralized admin-device network membership, E2EE QUIC transport, and hosted/self-hosted relay coordination."(`network.rs:1-2`)
  - ALPN은 `herdr-core/1`, `herdr-net/1`이다. QUIC TLS 키 교환은 `X25519MLKEM768`(PQ 하이브리드)로 강제한다(`network/net.rs:15-30`).
  - 멤버십은 서명된 체인이다. 연산은 genesis, add_member, revoke, set_admin, set_policy, set_expiry, set_relays이고 최대 256명이다(`network/chain.rs:11-34`).
  - 초대 코드 `herdr-invite/2:`에 admin, ttl, inbound/outbound 범위를 담는다(`cli/network.rs:20-50`).
  - 기본값은 호스팅 `cloud.herdr.dev`와 공개 relay EU·US다(`network.rs:46-47`). self-hosted relay도 고를 수 있다(`cli/network.rs:72-118`). `herdr-relay` 바이너리는 이 저장소에 없다.
  - 가입하지 않은 상태에서는 네트워크 태스크를 시작하지 않는다(`network/supervisor.rs:97-101`).

### 4.2 로컬 인증
- 별도 비밀번호는 없다. 같은 계정의 프로세스는 모두 신뢰 경계 안에 있다.
- Unix: 상태·소켓 디렉터리를 0700으로 만든다. AF_UNIX가 막힌 환경에서는 루프백 TCP로 대체하고 0600 파일에 256비트 비밀을 두고 HMAC-SHA256 상호 challenge로 인증한다(`platform/unix_tcp.rs:1-6`).
- Windows: named pipe ACL을 현재 계정과 SYSTEM으로 제한하고 integrity label을 쓴다(`docs/security.md`의 "Who can connect" 절).

### 4.3 플랫폼
- herdr-core 배포 대상은 Linux·macOS(x86_64, aarch64, Linux는 static)와 Windows x86_64다(`README.md`).
- macOS: 일회성 launchd job으로 앱 coalition에서 분리해, 앱이 꺼질 때 core가 같이 죽지 않게 한다(`platform/macos_launchd.rs:1-2`). loginwindow 종료 처리(`platform/macos_shutdown.rs:1-2`), 서명된 `Herdr Core.app` 번들(`platform/macos_bundle.rs:1`)도 있다.
- Linux: systemd user service와 linger(`platform/systemd.rs:1-4`, `docs/machines.md`)를 쓴다.
- Windows: ConPTY, job object, 포그라운드 프로세스 추정(`platform/windows_foreground.rs:1-3`)을 쓴다.
- OS별 코드는 `platform/`에만 둔다(`herdr-core/AGENTS.md`의 "Gate per OS" 규칙). krill의 "플랫폼 격리" 규칙과 같다.

### 4.4 업데이트
- **herdr 1**: `curl` 하위 프로세스로 매니페스트를 받는다. 백그라운드에서는 알림만 띄운다(`src/update.rs:1-7`). `--handoff`로 PTY fd를 넘긴다.
- **herdr-core**: `releases.herdr.dev`의 매니페스트와 SHA-256을 확인하고, curl·shasum·tar 외부 명령을 쓴다. 이유는 "no HTTP or crypto code in hc for something run this rarely"다(`releases.rs:1-4`). 업데이트하면 core만 재시작하고 holder가 터미널을 유지한다.
- 매니페스트에 별도 서명은 없다. macOS 번들은 Apple 팀 ID를 codesign으로 확인한다. Windows 서명은 조건부다(`docs/security.md`의 "Updates and signing" 절).
- 의도적인 재시작만 handoff하고 SIGTERM은 handoff하지 않는다(`restart.rs:1`).

---

## 5. 메모리·성능, 의존성, 라이선스

### 5.1 메모리 설계 근거(herdr-core)

| 항목 | 값/선택 | 근거 |
|---|---|---|
| core 비동기 런타임 | tokio current_thread | `server.rs:88` |
| 터미널당 core 화면 기록 | 기본 5MB 상한(설정 `history_mb`) | `config.rs:75-77` |
| 터미널당 holder tail | 1MB 고정 | `holder.rs:17` |
| 터미널당 holder 스레드 | 3개(input, pump, reap) | `holder.rs:394-423` |
| viewer 스트림 | credit 256KiB, 4MiB 넘으면 repaint | `wire.rs:28-30` |
| 프레임 payload 상한 | 16MiB | `wire.rs:8` |
| 원격 mirror 상한 | 터미널 1024개, 전체 4MiB | `remote.rs:704-709` |
| 이벤트 plain 큐 | 1024 | `events.rs:14` |
| CSI/문자열 파서 상한 | 64B / 512B | `relay.rs:24-25` |
| 네트워크 | 가입하지 않으면 시작 안 함 | `network/supervisor.rs:97-101` |
| release 프로필 | fat LTO, codegen-units 1, strip | `herdr-core/Cargo.toml` |

- 상주 프로세스는 기본 2개(core + holder)이고 업데이트 중에는 이전 holder가 남는다. herdr-app 같은 GUI는 별도다.
- 최악의 경우 터미널당 6MB(화면 5MB + tail 1MB) 정도의 버퍼가 잡힌다(추정: 실제 RSS는 ghostty 페이지 할당 방식에 따라 달라진다).
- 눈에 띈 비효율: `Core::settings()`가 호출될 때마다 config.toml을 디스크에서 다시 읽는다. `history_bytes()`도 이 경로를 탄다(`runtime.rs:268-276`).
- herdr 1은 "multiplicative performance paths"(바이트, 이벤트, 렌더 × pane × client) 규칙과 1 pane 대 15 pane 벤치를 의무로 둔다(`herdr/AGENTS.md`의 "Multiplicative performance paths" 절). CHANGELOG에도 메모리 절감 항목이 여러 개 있다(`herdr/CHANGELOG.md:48`, `:198`). 서버가 클라이언트별로 렌더링하므로 구조상 상주 비용이 더 크다(추정).
- **실측값 없음**: 두 저장소 어디에도 RSS 측정 자료가 없다. 분석한 기기에 hc·herdr가 설치돼 있지 않고 ghostty 서브모듈도 비어 있어서 직접 빌드하거나 측정하지 않았다.

### 5.2 의존성
- herdr-core의 Cargo.lock 패키지 수는 436개다. iroh, noq(QUIC), aws-lc-rs, rustls, hyper가 대부분을 차지한다(`crates/herdr-core/Cargo.toml:13-31`).
- herdr 1은 297개다.
- 빌드에 **Zig 0.16이 필요하다**(libghostty-vt).

### 5.3 라이선스와 재사용 가능성
- herdr, herdr-core, herdr-app 모두 **Apache-2.0**이다(`LICENSE`, `Cargo.toml` license 필드). 코드를 복사하거나 고쳐 쓸 수 있다. 조건은 LICENSE 사본 포함, NOTICE 유지, 수정 파일에 변경 표시다(Apache 2.0 제4조).
- libghostty-vt(Ghostty)는 **MIT**다(`ghostty/LICENSE`). portable-pty는 MIT다.
- herdr-core deny.toml 허용 목록은 Apache-2.0, LLVM-exception, BSD-2/3, ISC, MIT, Unicode-3.0, Unlicense, Zlib이다. 여기에 예외로 **CDLA-Permissive-2.0**(Mozilla CA 데이터, webpki-roots)을 두었다(`herdr-core/deny.toml`). krill이 iroh·rustls 계열을 들이면 이 라이선스(그리고 aws-lc 계열 라이선스)가 krill 허용 목록에 있는지 사용자에게 먼저 물어야 한다(CLAUDE.md 규칙).
- 실무상 제약: herdr-core 코드는 `expect`, `unwrap_or_else`, `unsafe impl Send`, 인덱스 접근을 쓴다(예: `runtime.rs:300`, `viewers.rs:462`, `ghostty-vt/src/lib.rs:322`). 그래서 krill lint(unwrap·expect·인덱스 금지, unsafe는 사용자에게 보고)를 그대로 통과하지 못한다. **그대로 복사하기보다 설계를 옮겨 krill 규칙에 맞게 다시 쓰는 편**이 현실적이다.

---

## 6. 결론: krill이 할 일

### 6.1 가져다 쓰거나 개작할 것
1. **holder 분리**: PTY 소유자를 데몬과 다른 작은 프로세스로 둔다. 그러면 데몬 업그레이드나 크래시에도 터미널이 산다. krill의 "이전 세대 데몬 정리"는 herdr-core의 DRAIN(이전 holder는 마지막 터미널이 끝나면 종료)과 맞물린다. 다만 holder도 상주 프로세스다. krill의 "상주 보조 프로세스 금지" 규칙과 부딪히는지 사용자가 판단해야 한다(아래 6.3).
2. **와이어 설계**: JSON-RPC 한 줄 모드와 9바이트 헤더 프레임 모드, 채널별 credit, 뒤처지면 repaint, CLOSE 사유 JSON을 쓴다. krill의 protocol 크레이트 초안으로 적합하다. "API only grows", released 스키마 비교 테스트 같은 호환성 규율도 가져올 만하다.
3. **leader 크기 모델과 SIZE_CONTROL·AUTOMATIC_INPUT**: krill에서 확정한 "폰 크기 축소와 Restore" 결정을 그대로 받친다.
4. **원시 바이트 relay**: viewer가 원시 바이트를 받아 스스로 파싱하게 한다. 데몬은 그리지 않는다는 krill 원칙과 맞다. 데몬은 read, wait, 상태 판단, 첫 페인트를 위해 화면을 가진다.
5. **libghostty-vt**: MIT이고 OSC 7501, 스냅숏 인코드·디코드, key·mouse 인코더, 바이트 상한 스크롤백을 갖췄다. 데몬과 데스크톱 클라이언트가 같은 파서를 쓸 수 있다. 단 Zig 툴체인과 FFI unsafe가 새로 생긴다.
6. **불투명 documents**(`doc.get/set` 버전 CAS): 레이아웃 같은 표현 상태를 데몬이 해석하지 않고 맡아 두는 방식이다. krill의 "공유 런타임 사실은 데몬, 표현은 클라이언트" 규칙에 맞는 저장 수단이다.
7. **에이전트 협업 장치**: 입력 큐, draft wait(사람 입력 보호), 부모 note, turn 카운터, `--keep` 복구를 krill orchestration 설계에 참고할 만하다.
8. **원격**: SSH stdio로 같은 프로토콜을 터널링하는 방식은 가장 싸고 단순하다. iroh 기반 E2EE 멤버십 체인은 krill의 "직결 + E2EE" 방향의 참고 구현이다.

### 6.2 피할 것
- herdr 1의 **서버 측 ratatui 렌더링과 클라이언트별 프레임 diff**: krill 원칙("데몬은 그리지 않는다")에 어긋나고, 상주 메모리와 CPU가 클라이언트 수만큼 늘어난다.
- herdr 1의 **화면 정규식 manifest만으로 상태를 판단하는 방식**: 에이전트 UI가 바뀔 때마다 고쳐야 하고 원격 카탈로그에 의존한다. herdr-core가 이를 일부러 버렸다는 점(`AGENTS.md:34`)이 근거다.
- 업데이트 매니페스트의 **서명 부재**(SHA-256만 확인)를 그대로 따라 하지 말 것.
- 상태 디렉터리 **평문 저장**(화면 스냅숏에 비밀이 남을 수 있음)을 그대로 따라 하지 말 것.
- iroh와 aws-lc 의존성 묶음(약 140개 추가 패키지로 추정)을 기본 빌드에 넣는 것. 쓴다면 feature로 분리하는 것을 검토한다.

### 6.3 사용자 결정이 필요한 질문
1. **holder 상주와 krill 규칙**: holder를 둘 것인가? 세션 생존성은 얻지만 상주 프로세스가 하나 늘어난다. 둔다면 "터미널이 하나도 없으면 종료"하는 조건으로 허용할지 정해야 한다.
2. **에이전트 상태 판단 방식**: OSC 7501만 쓸지, herdr 1처럼 hook과 화면 추론을 보조로 둘지 정해야 한다. Claude Code나 Codex가 OSC 7501을 기본으로 내보내는지는 확인하지 못했다(추정: hook으로 내보내게 해야 할 가능성이 높다).
3. **모바일 Chat UI의 데이터 원천**: 두 저장소 모두 구조화된 대화 데이터를 주지 않는다. 있는 것은 `terminal.read`, stitch 텍스트, herdr 1이 hook으로 받는 `transcript_path` 정도다. krill은 transcript 파일 파싱(ai 계층)이 따로 필요하다.
4. **libghostty-vt 채택**: Zig 빌드 의존성과 FFI unsafe(사용 위치 보고 의무)를 받아들일지, 순수 Rust 파서로 갈지 정해야 한다.
5. **라이선스 허용 목록 확장**: iroh·rustls 계열을 들이면 CDLA-Permissive-2.0 등 krill 허용 목록 밖의 라이선스를 받아들일지 정해야 한다.
6. **코드를 직접 옮길지**: Apache-2.0이라 법적으로는 가능하다. 다만 krill lint와 맞지 않는 부분이 많아서, 설계만 참고해 새로 쓸지 NOTICE를 달고 개작할지 정해야 한다.
7. **실측**: 결정 전에 hc를 격리 세션(`HC_SESSION`, scratch XDG)에서 빌드하거나 설치해, 터미널 1개와 15개일 때 core·holder RSS를 재 볼지 정해야 한다. 이번에는 측정하지 않았다.

## 확인한 주요 파일

경로는 이 저장소 루트 기준이다.

- `docs/references/herdr-core/AGENTS.md`, `README.md`, `schema/README.md`, `docs/security.md`, `docs/machines.md`, `deny.toml`
- `docs/references/herdr-core/crates/herdr-core/src/{holder.rs,holder_proto.rs,runtime.rs,runtime/holders.rs,server.rs,wire.rs,viewers.rs,relay.rs,config.rs,status.rs,notes.rs,input.rs,resume.rs,network.rs,network/net.rs,network/chain.rs,network/supervisor.rs,releases.rs,platform/*.rs}`
- `docs/references/herdr-core/crates/ghostty-vt/{build.rs,src/lib.rs}`
- `docs/references/herdr/{AGENTS.md,Cargo.toml,vendor/*.patches.md}`
- `docs/references/herdr/src/{server/headless.rs,client/mod.rs,protocol/wire.rs,protocol/endpoint.rs,detect/mod.rs,detect/manifests/claude.toml,integration/assets/claude/,server/handoff.rs,persist.rs,update.rs,terminal_notify.rs,pty/actor/unix.rs}`
- `docs/references/herdr/docs/next/website/src/content/docs/{concepts,session-state,plugins}.mdx`
- `docs/references/herdr-app/src/hc.rs`, `src/mirror_sync.rs`
- `docs/references/ghostty/src/terminal/osc/parsers/program_status.zig`
