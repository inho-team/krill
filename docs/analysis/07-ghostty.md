# ghostty 분석: libghostty-vt와 krill 터미널 엔진

기준 커밋: `ghostty-org/ghostty@2b913a8b7ff2c81b557519511e8b2549bc4b0092`

커밋 날짜는 2026-12-18이다. 경로는 모두 `docs/references/ghostty/` 기준이다. 앱 버전은 `1.4.1-dev`(`build.zig.zon:3`), libghostty-vt는 `1.1.1-dev`(`build.zig:16`)이다. 태그는 `vt-1.0.0`(2026-11-06)부터 `vt-1.1.0`(2026-12-10)까지 있다. 라이선스는 MIT다(`LICENSE:1`).

## 요약

1. ghostty는 Zig 코어 하나 위에 macOS용 Swift/AppKit 앱과 Linux/FreeBSD용 GTK 앱을 얹은 구조다. 외부에 쓰라고 내놓은 라이브러리는 **libghostty-vt** 하나이고, C ABI가 1.x 안정 약속을 받았다(현재 1.1.0).
2. libghostty-vt는 PTY와 렌더러 없이 "바이트를 넣으면 화면 상태가 나오는" 엔진이다. 스크롤백 바이트 상한, 유휴 시 LZ4 압축, 터미널별 메모리 사용량 조회, 스냅샷 인코드·디코드, render state(변경분 추적)를 C API로 준다. 상주 데몬에 잘 맞는 구성이다.
3. Metal/OpenGL 렌더러와 폰트 스택은 내부 전용 API(`ghostty.h`, "libghostty-internal")에만 묶여 있다. 이 API는 PTY를 스스로 띄우는 구조라서, PTY를 데몬이 갖는 krill과 맞지 않는다.
4. macOS·iOS·Windows는 미리 빌드된 파일이 있다. Android도 저장소 CI가 빌드한다. Rust에서는 C 헤더를 FFI로 묶어 쓰면 되지만, 빌드에 Zig 0.17이 필요하고 krill에 `unsafe` FFI 크레이트가 하나 생긴다.
5. krill에 권하는 방향은 "데몬의 화면 상태 엔진으로 libghostty-vt를 쓰고, 렌더러는 쓰지 않고 설계만 참고"다. 다만 Zig 툴체인 의존, 스냅샷 형식 비보장, unsafe 허용 범위는 사용자 결정이 필요하다.

---

## 1. 아키텍처

### 1.1 코어와 apprt

- **코어(Zig):** `src/terminal`(VT 엔진), `src/termio`(PTY와 IO 스레드), `src/renderer`(Metal/OpenGL), `src/font`, `src/config`, `src/input`으로 나뉜다.
- **apprt:** Zig 쪽 런타임은 `none`과 `gtk` 두 가지뿐이다. Linux·FreeBSD 기본값은 GTK다. 나머지 OS는 `none`이라 실행 파일 없이 라이브러리만 만들고, macOS 앱은 Xcode가 이 라이브러리를 링크해 만든다(`src/apprt/runtime.zig:5-24`).
- **Windows 데스크톱 앱 런타임은 이 저장소에 없다.** Windows 지원은 libghostty-vt에만 있다.
- **스레드:** 터미널마다 읽기·쓰기·렌더 스레드를 따로 둔다(`README.md:113-117`).

### 1.2 두 종류의 C API

| API | 헤더 | 대상 | 안정성 |
|---|---|---|---|
| libghostty-internal | `include/ghostty.h` | macOS 앱 전용. 문서가 거의 없고 Metal 전용 함수가 있음 | 비공개 계약. "not designed for external use"(`include/ghostty.h:1-11`) |
| **libghostty-vt** | `include/ghostty/vt.h`, `include/ghostty/vt/*.h`(헤더 약 30개) | 외부 임베더 | "The C ABI is stable from 1.0"(`include/ghostty/vt.h:10`) |

- 내부 API의 플랫폼 태그는 `MACOS`와 `IOS`뿐이고, 표면에는 `nsview`나 `uiview`를 넘긴다(`include/ghostty.h:86-89`, `:505-516`).
- 표면 설정에 `command`, `working_directory`, `env_vars`가 들어 있다(`include/ghostty.h:524-537`). termio 백엔드도 `exec` 하나뿐이다(`src/termio/backend.zig:14-19`). **즉 내부 표면은 PTY를 스스로 띄운다.**

### 1.3 libghostty-vt 안정성

- **ABI 규칙:** 1.x 안에서는 추가만 허용한다. 새 함수, 새 타입, 새 enum 값, sized struct 끝에 붙는 필드만 늘 수 있다(`dist/doxygen/pages/stability.md:12-25`).
- **CI 검증:** ABI 골든 비교(`zig build test-lib-vt-abi`)와 Linux 심볼 버전(`GHOSTTY_VT_1.0`)으로 지킨다(`PACKAGING-LIBGHOSTTY.md` "Versioning and ABI" 절).
- **퍼징:** AFL++를 24시간 돌린다고 적혀 있다(`stability.md:3-9`).
- **예외:** 스냅샷 바이트 형식은 ABI 약속 밖이다. 형식 버전 1도 "work in progress"다(`stability.md:27-30`, `dist/doxygen/pages/guides/snapshots.md:16-18`).
- **문서끼리 충돌:** `README.md:158-160`에는 아직 "API signatures are still in flux"라고 남아 있다. 1.0 이후 문서와 어긋나므로 README가 갱신되지 않은 것으로 보인다(추정).

### 1.4 빌드 요건과 플랫폼

- **툴체인:** Zig 0.17.x가 필요하고, major·minor가 정확히 맞아야 한다(`build.zig.zon:6`, `PACKAGING-LIBGHOSTTY.md` "Zig Version" 절).
- **git 체크아웃에서 빌드:** `-Demit-lib-vt`를 줘야 한다. 이 옵션이 없으면 앱을 빌드한다.
- **링크되는 외부 코드:** simdutf와 highway(SIMD), uucode(유니코드 표), wuffs(PNG 디코드 추정), translate_c다. 라이선스는 모두 MIT, Apache-2.0, BSD-3, Unicode-3.0 계열이다(`deps/libghostty-vt-third-party.json`). libc 외의 런타임 의존은 없다(`dist/doxygen/pages/main.md:16-18`).
- **미리 빌드된 배포물:**
  - XCFramework: macOS arm64/x86_64, iOS, iOS 시뮬레이터 (`dist/doxygen/pages/getting-started/installing.md:44,66`)
  - Windows x86_64/aarch64 `windows-gnu` zip (`installing.md:42`)
  - wasm
- **Android:** 미리 빌드된 배포물은 없다. 대신 NDK r29로 aarch64·x86_64·arm 세 타깃을 CI에서 빌드하고(`.github/workflows/test.yml:1430-1442`), Android 15+의 16KB 페이지를 지원한다(`src/build/GhosttyLibVt.zig:315-319`).
- **iOS:** CI 타깃에 있다(`test.yml:1336-1341`).
- **Windows MSVC DLL:** 빌드 경로가 있다(`GhosttyLibVt.zig:309-312`). 다만 DLL 이름에 major 버전이 없어서 나란히 설치할 수 없다.
- **선택 기능:** `-Dvt-features`로 search, snapshot, kitty_graphics 등을 뺄 수 있다. 함수 심볼은 그대로 남고, 빠진 기능은 `GHOSTTY_UNSUPPORTED`를 돌려준다(`dist/doxygen/pages/features.md:1-30`).

### 1.5 Rust에서 쓰기

- 이 저장소에는 Rust 바인딩이나 예제가 없다. 예제는 C, C++, Swift, Zig, wasm만 있다(`example/`).
- 순수 C ABI이고 핸들 방식이라, bindgen이나 손으로 쓴 `extern "C"`로 묶을 수 있다(추정).
- **스레드 모델:** 라이브러리는 스레드를 만들지 않는다. 한 핸들에 대한 호출은 thread-safe가 아니고, 서로 다른 핸들끼리는 동시에 써도 된다(`dist/doxygen/pages/conventions.md:79-95`). Rust로 옮기면 핸들 타입을 `Send`이되 `!Sync`로 두는 모델과 맞는다(추정).
- **할당자:** 사용자 할당자를 넣을 수 있고, 할당 실패 시 패닉 없이 `GHOSTTY_OUT_OF_MEMORY`를 돌려준다(`dist/doxygen/pages/memory.md:1-12`). Rust 전역 할당자나 메모리 계측 할당자를 넣기 쉽다.
- **메모리 해제 주의:** 라이브러리가 할당한 버퍼는 반드시 `ghostty_free()`로 풀어야 한다. Windows에서는 Zig libc와 MSVC CRT가 힙을 따로 쓰기 때문이다(`memory.md` "Allocating and Freeing Buffers" 절). 미리 빌드된 Windows 파일이 `windows-gnu`라서 MSVC 타깃 Rust와 정적 링크할 때 CRT 충돌을 확인해야 한다(추정).
- **플랫폼별 평가:**

| 플랫폼 | 평가 |
|---|---|
| macOS | XCFramework나 직접 빌드로 정적 링크 가능 |
| Windows | DLL 동적 링크가 가장 안전 (추정) |
| iOS | XCFramework에 정적 라이브러리 포함 |
| Android | `cargo-ndk` 빌드 흐름에 Zig 빌드 단계를 끼워야 함 (추정) |

---

## 2. 터미널 에뮬레이션

### 2.1 VT 파서

- vt100.net의 DEC ANSI 파서 상태 기계를 그대로 구현했다(`src/terminal/Parser.zig:1-4`).
- 상태 표는 컴파일 타임에 만든다(`parse_table.zig`).
- 스트림 처리에서는 SIMD로 "다음 제어 시퀀스까지 UTF-8 일괄 디코드"를 한다(`src/terminal/stream.zig:915`). SIMD를 끄면 "much slower"라고 적혀 있다(`PACKAGING-LIBGHOSTTY.md` `-Dsimd` 항목).
- 호환성 기준은 표준 → xterm → 다른 인기 터미널 순서다(`README.md:90-96`).

### 2.2 페이지 메모리 모델

- **페이지:** 화면은 `PageList`, 즉 페이지들의 이중 연결 리스트다(`src/terminal/PageList.zig:1-3`). 페이지는 연속된 메모리 블록 하나로 된 자기완결 단위라서 직렬화와 복사가 쉽다. 렌더러는 보이는 페이지만 복사하고, 먼 스크롤백은 따로 저장하는 것을 염두에 둔 설계다(`src/terminal/page.zig:147-161`).
- **할당:** 페이지 메모리는 Zig 할당자를 거치지 않고 OS에서 직접 받는다. POSIX는 `mmap(PRIVATE|ANONYMOUS)`, Windows는 `VirtualAlloc`을 쓰고, OS가 0으로 채운 메모리를 보장한다(`page.zig:30-66`).
- **풀과 미리 확보:** 표준 크기 페이지는 풀로 재사용한다(`page.zig:2164-2174`). 페이지 4개를 미리 잡아 두지만, demand paging이 되는 OS에서는 주소 공간만 쓴다(`PageList.zig:35-38`).
- **표준 용량:** 215×215 셀, 스타일 128개, grapheme 8KB다(`page.zig:2169-2174`).
- **셀과 행:** `Cell`은 `packed struct(u64)`, 즉 **8바이트**다. 코드포인트(u21), 스타일 ID, wide 여부, 하이퍼링크 플래그, OSC 133 의미 정보를 담는다(`page.zig:2550-2600`). `Row`도 u64다(`page.zig:2346`).
- **분리 저장:** 스타일, grapheme, 하이퍼링크는 페이지 안의 별도 테이블에 ID로 둔다. grapheme은 코드포인트 4개 단위 청크로 저장한다(`page.zig:84-118`).

### 2.3 스크롤백과 메모리 예산

- **상한:** 라이브러리 기본 상한은 10,000바이트로, 실제로는 1페이지다. 앱 기본값은 50MB이고 터미널마다 따로 적용된다(`src/config/Config.zig:1366-1394`). 바이트 상한과 줄 수 상한을 함께 쓸 수 있고, 먼저 닿는 쪽이 적용된다. 페이지 하나는 "약 400KB"이고, 지울 때는 페이지 단위로 지운다(`dist/doxygen/pages/guides/scrollback.md:15-46`).
- **메모리 조회:** `GHOSTTY_TERMINAL_DATA_MEMORY_USAGE`가 화면별 resident 바이트와 virtual 바이트, 이미지 사용량을 돌려준다. 문서는 많은 터미널을 둔 앱이 예산 안에서 "가장 많이 쓰는 터미널을 압축하거나 닫는" 용도라고 설명한다(`scrollback.md:136-170`).
- **압축:** 오래된 페이지를 LZ4로 압축하고, `madvise` 계열로 물리 메모리만 OS에 돌려준다. 주소 범위는 남긴다(`src/terminal/compress.zig:1-11`, `src/terminal/mem.zig:1-40`). 타이머나 백그라운드 스레드는 없다. 호출하는 쪽이 activity 토큰과 유휴 타이머로 `ghostty_terminal_compress(INCREMENTAL)`를 조금씩 부른다(`scrollback.md:173-220`). 앱은 기본으로 켠다(`Config.zig:1436`).
- **macOS 주의:** 압축으로 풀린 메모리를 OS가 게으르게 회수하므로, RSS가 resident 수치보다 높게 보일 수 있다(`scrollback.md:163-165`).
- **규모 주장:** "10,000 active terminals … on a 4 core 8 GB Linux machine"(`dist/doxygen/pages/main.md:13-15`). 이 저장소 안에서 재현할 근거는 없고 프로젝트 자체 주장이다.

### 2.4 리사이즈와 reflow

- `PageList.resize`는 `reflow` 옵션으로 줄 재배치(`resizeCols`, `reflowRow`)와 비-reflow 경로를 나눈다(`PageList.zig:1323-1345`, `:1417`, `:1752`, `:3068`).
- **비용 주의:** 리사이즈하면 압축된 페이지를 **모두 해제(압축 해제)**한다. 화면 밖 페이지의 reflow를 미루는 일은 TODO로 남아 있다(`PageList.zig:1326-1330`). 폰 크기와 데스크톱 크기 사이를 자주 오가면 스크롤백 전체를 풀었다가 다시 압축하는 비용이 든다.
- **스크롤백 끌어오기:** 기본 동작은 리사이즈 때 스크롤백 줄을 활성 영역으로 끌어올린다. Windows ConPTY에서는 `GHOSTTY_TERMINAL_OPT_RESIZE_PULL_SCROLLBACK=false`를 쓰라고 안내한다(`scrollback.md:110-134`).

### 2.5 유니코드와 grapheme

- 유니코드 속성은 uucode 기반 LUT로 찾는다(`src/unicode/`).
- 폭 계산은 기본이 `unicode` 방식이고, `legacy`(wcswidth 계열)를 고를 수 있다. 프로그램이 mode 2027을 켜면 unicode 방식을 강제한다(`Config.zig:490-515`).

### 2.6 Kitty 프로토콜

- **그래픽:** 이미지, 애니메이션, 유니코드 placeholder를 지원한다(`src/terminal/kitty/graphics_*.zig`).
- **그 밖의 확장:** 클립보드와 DnD 확장도 있다(`kitty/clipboard*.zig`, `kitty/dnd*.zig`).
- **키보드 인코딩:** `src/input/kitty.zig`와 `key_encode.zig`에 있고, C API는 `ghostty_key_encoder_*`다.
- **이미지 저장 상한:** 앱 기본값은 320MB다(`Config.zig:2544`). 라이브러리는 PNG 디코더를 콜백(`GHOSTTY_SYS_OPT_DECODE_PNG`)으로 넣는다(`dist/doxygen/pages/guides/images.md:52`).
- **1.1.0 추가:** win32-input-mode 키 인코딩과 mode 9001 추적이 들어갔다(`dist/doxygen/pages/release-notes.md:5-30`).

### 2.7 데몬에 직접 쓸모 있는 C API

| API | 하는 일 |
|---|---|
| `ghostty_terminal_new`, `_vt_write`, `_resize`, `_set`, `_get` (`include/ghostty/vt/terminal.h:3148-3373`) | 터미널 생성, 바이트 입력, 리사이즈, 설정 |
| effects 콜백 (`WRITE_PTY`, bell, title, OSC 52 등) | 응답은 호출자가 PTY에 써야 함 |
| render state (`include/ghostty/vt/render.h:623-1026`) | 프레임 복사본. dirty 행 반복자(`row_iterator_next_dirty`), 2단계 갱신으로 IO 스레드가 락을 잡는 시간을 줄임(`dist/doxygen/pages/guides/rendering.md:1-60`) |
| snapshot (`include/ghostty/vt/snapshot.h`) | 그리는 데 필요한 상태를 먼저 보내고 오래된 스크롤백을 나중에 보내는 순서 있는 직렬화. 히스토리가 오는 동안에도 화면을 띄우고 실시간 입력을 받을 수 있음. 복원 직후 압축 옵션 있음(`snapshots.md:1-80`) |
| formatter, search, selection, tracked grid ref | 텍스트·HTML 출력, 찾기, 선택(OSC 133 기반 명령 출력 선택 포함) |

PTY 관리는 들어 있지 않다. 문서가 PTY는 호출자 몫이라고 밝힌다(`dist/doxygen/pages/getting-started/first-terminal.md:4,36`).

---

## 3. 렌더링

- **구조:** `src/renderer/generic.zig` 위에 `Metal.zig`와 `OpenGL.zig`가 있다. Linux는 OpenGL, macOS는 Metal을 쓴다(`README.md:115`).
- **macOS·iOS 표면 연결:** `IOSurfaceLayer`를 만들어 macOS에서는 view의 `layer`로 직접 지정하고(layer-hosting view), iOS에서는 sublayer로 붙인다(`src/renderer/Metal.zig:91-113`). Swift 쪽은 `macos/Sources/Ghostty/Surface View/SurfaceView_AppKit.swift:386-395`에서 `ghostty_surface_new`를 부르며, 이 호출이 터미널 IO까지 초기화한다.
- **폰트 백엔드:** CoreText(+HarfBuzz 또는 FreeType 조합), fontconfig+FreeType, Windows용 FreeType, web canvas가 있다(`src/font/backend.zig:7-34`).
- **아틀라스:** Jylänki의 rectangle bin packing 방식이다(`src/font/Atlas.zig:1-16`).
- **GPU 메모리:** 폰트 설정이 같은 표면들은 `SharedGridSet`으로 아틀라스, 글리프 캐시, face를 함께 쓴다(`src/font/SharedGridSet.zig:1-9`). GPU 메모리를 수치로 적은 문서는 찾지 못했다.
- **libghostty-vt에는 렌더러가 없다.** render state만 주고 그리기는 호출자가 맡는다(`rendering.md:1-20`).

## 4. 앱 기능 (참고)

- **macOS 앱 기능:** Splits, QuickTerminal, Command Palette, Global Keybinds, AppleScript, App Intents, Secure Input, Settings, Update(`macos/Sources/Features/`).
- **GTK 앱:** 탭, 분할, 다중 창, systemd 연동을 지원한다(`README.md:121-138`).
- **설정:** `src/config/Config.zig` 한 파일에 11,526줄이 있다. 옵션마다 문서 주석이 붙고, 이 주석으로 도움말을 생성한다(`helpgen.zig`). 이름 변경 호환 표가 있다. 예: `scrollback-limit` → `scrollback-limit-bytes`(`Config.zig:98-100`).
- **Quick terminal:** 위치 설정이 있다(`Config.zig:2778`).
- **테마:** iTerm2 테마 묶음을 의존 패키지로 받고 MIT다(`build.zig.zon:192-201`). 설정은 `theme`(`Config.zig:601`)이다.
- **셸 통합:** bash, elvish, fish, nushell, zsh를 지원한다(`src/shell-integration/`). 기본은 셸을 자동 감지하고(`Config.zig:2966`), 기능은 cursor, sudo, title, ssh-env, ssh-terminfo, path다(`Config.zig:8972-8979`). OSC 133 프롬프트 표시가 셀 단위 `semantic_content`로 저장되어, 프롬프트 단위 스크롤과 명령 출력 선택에 쓰인다.

## 5. 메모리·성능 근거

- **설계 근거 (코드):** 8바이트 셀, 페이지 단위 mmap과 풀, 스타일·grapheme·링크 테이블 분리, 바이트 상한, 유휴 시 LZ4 압축과 decommit, 터미널별 메모리 조회 API. 2절 인용을 본다.
- **벤치마크 코드:** `src/benchmark/`에 TerminalStream, TerminalParser, TerminalResize, PageCompression, ScrollbackCompression, TerminalSnapshot 등이 있다. 측정 결과 수치는 저장소에 없다.
- **프로젝트 주장:** "Alacritty와 수 % 이내, Terminal.app·iTerm보다 100배 수준"(`README.md:102-108`), "1만 터미널을 8GB에서"(`main.md:13-15`). 둘 다 이 저장소에서 검증할 수 없는 주장이다.
- **라이선스:** 본체 MIT. 링크되는 외부 코드는 MIT, Apache-2.0, BSD-3, Unicode-3.0이다. krill의 `deny.toml` 허용 목록과 충돌할 가능성은 낮지만(추정), cargo-deny는 Zig 쪽 의존을 보지 못하므로 따로 관리해야 한다.

---

## 6. krill에 대한 결론

### 선택지 A: 데몬의 화면 상태 엔진으로 libghostty-vt (권장 후보)

- **잘 맞는 점**
  - 데몬이 PTY를 갖고 터미널마다 `GhosttyTerminal`을 하나씩 두는 구조와 맞다. 라이브러리에 스레드가 없고 핸들끼리 독립이다.
  - 상주 메모리를 직접 다룰 수 있다. 바이트 상한, 유휴 압축 타이머, `MEMORY_USAGE`를 기준으로 한 예산 정책(큰 터미널부터 압축하거나 정리)이 CLAUDE.md의 "버퍼와 캐시에 상한"과 맞다.
  - 클라이언트가 붙을 때 스냅샷의 순서 있는 복원으로 화면을 먼저 보내고 히스토리를 나중에 흘려보낼 수 있다. 그 뒤로는 render state의 dirty 행만 보내는 프로토콜을 krill이 직접 정의할 수 있다.
  - OSC 133 의미 정보는 모바일 Chat UI가 명령과 출력을 나누는 데 쓸 수 있다(추정).
- **대가**
  1. Zig 0.17 툴체인이 빌드 의존으로 들어온다. 고정 툴체인이 Rust 하나에서 Rust+Zig로 늘고, CI 세 OS에도 필요하다.
  2. FFI 크레이트(core 계층 후보)에 `#![expect(unsafe_code)]`가 필요하다. CLAUDE.md에 따라 사용자 보고가 필요하다.
  3. 스냅샷 형식은 ABI 보장 밖이다. 데몬과 모바일 앱의 라이브러리 버전이 어긋나면 디코드가 실패할 수 있다. 와이어 형식은 krill이 직접 정의하고, 스냅샷은 데몬 재시작 복구 같은 내부 용도로 한정하는 편이 안전하다(추정).
  4. 리사이즈할 때 압축된 페이지를 모두 푼다. 폰 크기 전환이 잦으면 메모리가 일시적으로 튄다.
  5. 데몬은 "사용자 서버"에서 돈다. Linux는 검증을 미뤄 둔 상태지만, 데몬 대상 OS는 결정이 필요하다.

### 선택지 B: 클라이언트에도 libghostty-vt를 두는 방식

- 데몬이 PTY 원시 바이트와 처음 스냅샷을 보내고, 각 클라이언트(gpui 데스크톱, Flutter 뒤 Rust 로직)가 같은 엔진으로 상태를 재현한 뒤 render state로 그린다.
- **장점:** 와이어가 단순하고, iOS·Android·Windows에서 같은 동작이 나온다.
- **단점:** 클라이언트마다 엔진 메모리가 들고, 데몬과 같은 버전을 맞춰야 한다. 셀 diff 방식보다 대역폭이 클 수도 작을 수도 있다(추정).

### 선택지 C: ghostty 렌더러나 표면을 GUI에 넣는 방식 (비권장)

- `ghostty.h`는 비공개 API이고, macOS·iOS만 지원하며, 표면이 PTY를 직접 띄운다(`include/ghostty.h:1-11`, `:524-537`, `src/termio/backend.zig:14`). 데몬이 PTY를 갖는 구조와 근본적으로 충돌하고, Windows도 지원하지 않는다.
- 대신 설계는 참고할 만하다. 폰트 그리드 공유(`SharedGridSet`), `IOSurfaceLayer` 연결, dirty 행 기반 갱신을 gpui 렌더링 설계의 참고 자료로 쓸 수 있다.

### 선택지 D: 설계만 빌리고 Rust 엔진 사용

아래 내용은 모두 이번에 검증하지 않은 일반 지식이다(추정).

- **alacritty_terminal:** Apache-2.0, 순수 Rust, reflow 지원, 실사용이 많음. 스크롤백은 줄 수 상한이고 압축은 없음. 셀이 더 큼. Kitty 그래픽은 없고 Kitty 키보드는 있음.
- **wezterm-term:** MIT. 기능은 가장 풍부하고 Kitty 그래픽도 지원. 다만 crates.io 배포와 유지 상태가 불확실하고 의존성이 무거움.
- **vt100 crate:** MIT, 가볍고 단순. reflow와 최신 프로토콜 지원이 약함.

정리하면, 순수 Rust를 지키면 툴체인과 unsafe 문제는 사라진다. 대신 바이트 단위 메모리 예산, 압축, 스냅샷, 호환성 폭에서는 libghostty-vt가 앞선다(추정).

### 사용자 결정이 필요한 항목

1. Zig 툴체인을 빌드 의존으로 들일지, 아니면 미리 빌드된 파일만 쓸지. 미리 빌드된 파일만 쓰면 Android와 데몬 서버 OS는 직접 빌드해야 한다.
2. FFI 크레이트의 `unsafe` 허용과 계층 배치. core에 둘지, ide의 "터미널 화면·holder"에 둘지 정해야 한다.
3. 클라이언트 동기화 방식. 데몬 셀 diff(선택지 A)와 클라이언트 측 재현(선택지 B) 중 하나를 고른다. 모바일 메모리와 배터리에도 영향이 있다.
4. 터미널별 스크롤백 바이트 상한과 압축 유휴 시간. 메모리 목표값은 아직 결정 전이다.
5. 정말 필요하다면 libghostty-vt와 alacritty_terminal을 같은 부하로 실측 비교할지. RSS, 리사이즈 비용, 처리량을 비교하게 된다.
