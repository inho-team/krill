# herdr-app 시각 디자인 분석

기준 커밋: `herdrdev/herdr-app@11ca88ff7f968cf7bb6503b9707893ebb7b53bef`

기준 소스는 `herdrdev/herdr-app` 커밋 `11ca88ff7f968cf7bb6503b9707893ebb7b53bef`(2026-12-16, "fix: use the actual pane size when opening a terminal")입니다. 아래 경로는 모두 이 저장소 루트 기준이고.

## 요약

1. 앱 이름은 Herdr입니다. Rust와 **GPUI**(Zed의 GPU UI를 포크한 `gpui-pre 0.3.14`)로 만든 네이티브 앱이고, 터미널은 **libghostty-vt**로 해석한 뒤 GPUI로 직접 그립니다. 사이드바·탭 바·팔레트·설정 같은 화면 대부분은 **QuickJS에서 도는 JS 모드**(`defaults/`)가 `gpui-kit`·`gpui-base` 빌더로 그립니다.
2. 색은 고정 토큰표가 아닙니다. **터미널 팔레트 하나(배경, 전경, ANSI 16색)에서 UI 색을 계산합니다**(`src/settings.rs:306`). 기본 테마는 다크 `graphite`, 라이트 `paper`입니다.
3. 기본 레이아웃의 골격은 다음과 같습니다. 왼쪽 사이드바 268px(위 46·Spaces·Agents·아래 32), 오른쪽 작업 영역은 탭 행 46px 아래 **모서리 반경 11px의 "sheet"** 입니다. sheet 오른쪽과 아래에 8px 여백을 두고, 활성 탭은 sheet와 같은 색으로 **역곡선 "foot"(9px)** 를 붙여 sheet에 이어 붙습니다.
4. UI 글꼴은 Geist 13px, 터미널 글꼴은 JetBrains Mono 14px·굵기 500입니다. 아이콘은 Lucide(ISC)이고 hover·active 전환에는 애니메이션이 없습니다(스피너 900ms 회전만 있음).
5. Apache-2.0이라 코드와 레이아웃 수치는 고지 조건을 지키면 가져다 쓸 수 있습니다. 글꼴은 OFL, 아이콘은 ISC·MIT·CC0입니다. "Herdr" 이름과 로고(양 마스코트)는 상표라 쓸 수 없습니다.

---

## 1. 기술 스택과 구조

| 항목 | 사실 | 근거 |
|---|---|---|
| 언어·GUI | Rust 2024, `gpui-pre =0.3.14`. 플랫폼별 `gpui-pre-macos`·`-windows`·`-linux`·`-wgpu`를 vendor로 패치 | `Cargo.toml:21-22,45-64`, `vendor/PATCHES.md` |
| 렌더링 | GPUI GPU 렌더러. Linux는 wgpu(Vulkan 필요, README "working Vulkan driver"). macOS는 Metal, Windows는 DirectX (추정, gpui 기본 백엔드) | `README.md` Install절, `Cargo.toml:46` |
| UI 컴포넌트 | `gpui-kit`(`vendor/gpui-kit/crates/base` = `gpui-base`: h_flex, v_flex, Input, Button, ScrollHandle) | `Cargo.toml:24` |
| 모드 런타임 | `crates/herdr-shell`: gpui-kit `crates/shell`에서 갈라져 나온 QuickJS(JIT) 런타임과 GPUI 브리지. 사이드바·탭·팔레트·설정·메뉴가 전부 JS 모드 | `crates/herdr-shell/README.md`, `defaults/mods/*`, `defaults/frame/*` |
| 터미널 | `crates/ghostty-sys`가 `vendor/ghostty`(submodule)를 Zig로 빌드해 libghostty-vt 바인딩 생성. 키·마우스 인코딩도 ghostty가 맡음 | `crates/ghostty-sys/build.rs:1`, `src/terminal.rs:1-2`, `src/vt.rs:1-2` |
| 백엔드 연결 | `hc connect` 자식 프로세스의 stdin/stdout으로 framed 프로토콜. 채널 0은 JSON-RPC, 그 밖의 채널은 터미널 바이트 스트림(DATA, CREDIT, CLOSE, RESIZE, FOCUS 등, 헤더 9바이트) | `src/hc.rs:1-22,368-376` |
| 역할 분담 | "The window arranges terminals. The core runs them." 창을 닫아도 터미널은 core에서 계속 돕니다. herdr-core는 "draws nothing" | `README.md`, `../herdr-core/README.md` |
| 플랫폼 | macOS Apple Silicon(Intel은 소스 빌드), Linux x86-64·ARM64, Windows x64(WSL 연동 `src/wsl.rs`). **모바일 앱은 이 저장소에 없습니다**. "Pair your phone"은 herd 네트워크 기능입니다 | `README.md`, `defaults/frame/settings/pages/herd.js:393` |
| 첫 창 크기 | 1280×820 가운데 배치 | `src/place.rs:13,58` |

화면 구성은 "레이아웃 JSON 트리(row/column/block/stack) + 블록마다 모드 하나" 방식입니다. 기본 레이아웃은 `defaults/layouts/main.json`(이름 "Herdr")이고, 그 밖에 `terminals.json`과 `win98.json`이 있습니다.

## 2. 디자인 토큰

### 2.1 색: 터미널 팔레트에서 계산

`crates/herdr-shell/src/default-tokens.json`(shadcn 계열의 neutral #0a0a0a 등)은 **폴백일 뿐입니다**. 실행 중에는 `src/mods.rs:1704` `apply_theme`가 앱 테마를 gpui-base 토큰 위에 덮어씁니다. krill은 이 JSON을 기준으로 삼으면 안 됩니다.

계산식(`src/settings.rs:306-345`)은 다음과 같습니다. `mix(a,b,t)`는 채널별 선형 보간입니다.

| 토큰 | 다크 테마 식 | 라이트 테마 식 |
|---|---|---|
| background / surface | 팔레트 bg | 팔레트 bg |
| foreground | `#eeeeef` | `#1b1b1e` |
| terminal_foreground | 팔레트 fg | 팔레트 fg |
| chrome(사이드바·바) | mix(bg, 검정, 0.32) | mix(bg, `#e8e8e2`, 0.6) |
| canvas(카드 뒤) | mix(bg, 검정, 0.16) | mix(bg, `#e8e8e2`, 0.2) |
| popover | mix(bg, 흰색, 0.06) | bg |
| raised | mix(bg, 흰색, 0.09) | mix(bg, 검정, 0.035) |
| hover | `#ffffff0e` | `#0000000c` |
| selected | `#ffffff17` | `#00000012` |
| border | `#ffffff18` | `#00000017` |
| input | `#ffffff24` | `#00000026` |
| muted | mix(bg, fg, 0.6) | mix(bg, fg, 0.66) |
| dim | mix(bg, fg, 0.38) | mix(bg, fg, 0.56) |
| accent | ANSI 4(파랑) | ANSI 4 |
| accent_foreground | bg | bg |
| solid / solid_foreground | fg / mix(bg, 검정, 0.28) | fg / `#ffffff` |
| ring | mix(bg, fg, 0.7) | 같음 |
| working / blocked / done | 프리셋별 지정값, 없으면 ANSI 3/1/4 | 같음 |
| idle / unknown | mix(bg, fg, 0.38) | 같음 |
| ansi0–15, selection, cursor | 팔레트 그대로 | 같음 |

위 식으로 **직접 계산한 값**(계산 근거는 `src/settings.rs:32-75`의 프리셋)입니다.

| 토큰 | graphite (다크 기본) | paper (라이트 기본) | ink | moss |
|---|---|---|---|---|
| background | `#17191d` | `#ffffff` | `#111720` | `#151c19` |
| chrome | `#101114` | `#f1f1ee` | `#0c1016` | `#0e1311` |
| canvas | `#131518` | `#fafaf9` | `#0e131b` | `#121815` |
| popover | `#25272b` | `#ffffff` | `#1f252d` | `#232a27` |
| raised | `#2c2e31` | `#f6f6f6` | `#262c34` | `#2a302e` |
| foreground | `#eeeeef` | `#1b1b1e` | `#eeeeef` | `#eeeeef` |
| muted | `#98999b` | `#69696a` | `#96989c` | `#979a99` |
| dim | `#696a6d` | `#7f7f81` | `#65696f` | `#676c6a` |
| accent | `#96b2d7` | `#1f62d0` | `#91b6ee` | `#99b9cd` |
| solid_fg | `#111215` | `#ffffff` | `#0c1117` | `#0f1412` |
| ring | `#aeaeb0` | `#5f5f62` | `#acaeb1` | `#adafaf` |
| working / blocked / done | `#e5c07b` / `#f0705f` / `#76a8ff` | `#9a6700` / `#c93c2c` / `#2f6fe4` | 다크와 같음 | 다크와 같음 |
| idle | `#696a6d` | `#a8a8aa` | `#65696f` | `#676c6a` |
| terminal fg / selection | `#d2d4d9` / `#394454` | `#25272c` / `#cfdcf5` | `#cdd6e4` / `#344861` | `#cdd7ce` / `#354a40` |

- graphite ANSI 16색(`src/settings.rs:36-40`): `#45484f #dc8c95 #a6bd91 #d8be87 #96b2d7 #b5a2ce #8cbdc3 #d2d4d9 #818793 #f0a5ad #bad5a2 #ead2a1 #b0cbef #cbb7e6 #a4d5db #f0f0f2`
- paper ANSI(`src/settings.rs:73-76`): `#25272c #c62a2a #1a7f37 #8f5d00 #1f62d0 #7a45c8 #0f6f74 #5f6068 #7b7e87 #d1242f #1f883d #9a6700 #0969da #8250df #1b7c83 #111214`
- 라이트·다크 판정은 bg 휘도 > 0.5입니다(`settings.rs` `is_light`). appearance 기본값은 system입니다(`settings.rs` `Appearance::System`).
- 반투명 틴트 관례는 `blocked + "26"`(배지 배경), `accent + "24"`, hover 시 `"38"`, `t.blocked + "45"`/`"12"`(오류 박스)입니다.
- **Space 색 팔레트**(`defaults/mods/sheet-side/spaces.js:62-69`): 순서는 ansi6 Cyan, ansi3 Yellow, ansi4 Blue, ansi5 Magenta, ansi2 Green, ansi1 Red이고, 가장 적게 쓰인 색을 새 space에 줍니다. 글자 마크용 "STRONG" 색은 `#1b8a7e #c8653a #3f74d9 #7461e0 #2f8f55 #c24f84`이고 그 위 글자는 흰색입니다.
- 설정 창은 별도 파생 팔레트를 씁니다(`defaults/frame/settings/ui.js:33-73`). rail = mix(base, 검정, 0.18)(다크), control은 tint 0.11, controlHover는 0.17, border는 0.13, subtleBorder는 0.08, switchOff는 0.2이고, 텍스트는 대비 4.5:1을 보장합니다.
- 프로그램 배경 적응: 전체 화면 프로그램이 자기 배경을 칠하면 활성 탭과 pane 헤더도 그 색을 따르고, 글자색은 흑·백 중 대비가 큰 쪽으로 바꿉니다(`sheet-tabs/main.js:24-30,265-270`, `sheet-pane/main.js:16-34`).

### 2.2 타이포그래피

| 용도 | 값 | 근거 |
|---|---|---|
| UI 글꼴 | **Geist** 13px(번들, zoom을 따라 커짐) | `settings.rs:611-612,1071-1076` |
| 터미널 글꼴 | **JetBrains Mono** 14px, 굵기 500, bold 700, 리거처 off, 줄 높이·셀 너비 ×1.0(0.8–2) | `settings.rs:601-610,1087` |
| 아이콘 글꼴 | Symbols Nerd Font(터미널 글리프) | `settings.rs:1080-1084` |
| 모노 보조 | 설정 창 버전 표기·stepper에 JetBrains Mono | `frame/settings/ui.js:4` |

실제로 쓰는 크기 사다리는 10 / 10.5 / 11 / 11.5 / 12 / 12.5 / 12.8 / 13 / 15 / 17px입니다.

- 10: 머신 라벨, rail 상태 글리프
- 10.5: "Needs you" 배지(semibold), 설정 버전
- 11: 단축키 힌트, 팔레트 그룹 제목(semibold), 머신 헤더
- 11.5: 섹션 제목(medium, dim), 경과 시간, git 꼬리
- 12.5: 탭 라벨, 검색 필드, pane 헤더, 패널 버튼
- 12.8: 팔레트·메뉴 행, 입력란
- 13: 사이드바 목록 본문, 설정 행 제목(medium)
- 15: 대화상자 제목(semibold)
- 17: 설정 창 제목(semibold)

굵기는 medium(500), semibold(600), bold(700) 세 단계입니다. 활성 탭은 font_medium입니다(`sheet-tabs/main.js:280`). 줄 높이를 명시한 곳은 15·16·17·18px뿐입니다(`sheet-side/main.js:163,176`, `settings/ui.js:93,98,132`).

### 2.3 간격·반경·테두리·그림자

- **gpui-base 토큰**(`vendor/gpui-kit/crates/base/src/theme_tokens.rs:121-158`): spacing은 xxs 2, xs 4, sm 8, md 12, lg 16, xl 24, xxl 32입니다. radius는 sm 3, md 6, lg 8, xl 12, full 9999입니다. 다만 shipped 모드는 토큰 대신 **숫자를 직접 씁니다**.
- **실사용 반경**:
  - 4: 작은 아이콘 버튼, 핀
  - 5: 배지, 글자 마크
  - 6: 탭 바 버튼, rail 셀, 설정 nav·버튼
  - **7: 목록 행 전반, 검색 필드, 사이드바 버튼**
  - 8: overlay 프레임, 카드, 대화상자 버튼
  - 9: 입력란(h36), 활성 탭 윗모서리
  - **11: sheet와 pane gap 모드**
  - 12: 플로팅 블록
  - full: 토글, 업데이트 pill
- **테두리**: 거의 1px이고 색은 `border` 토큰입니다. focus된 pane은 1px `accent`입니다(`main.json:354-357`). 입력란이 focus되면 테두리가 `accent`로 바뀝니다(`prompt/main.js:44`, 팔레트는 항상 accent `palette/main.js:446-447`).
- **그림자**: overlay(popup·dialog·window)와 toast, 업데이트 pill은 `shadow_lg()`를 씁니다(`src/window.rs:5717,5937`). 실제 값은 저장소 밖 gpui_macros에 있어서 확인하지 못했습니다(추정: Tailwind lg, 즉 0 10 15 −3과 0 4 6 −4, 검정 10%). pane frame은 `sm`·`md`·`lg`를 고를 수 있지만 기본 레이아웃은 쓰지 않습니다(`src/layout.rs:296-298`).
- **Dialog 배경막**: 검정 35%(`src/window.rs:5748`).

### 2.4 애니메이션

| 항목 | 값 | 근거 |
|---|---|---|
| working 스피너 | Lucide 계열 원호 SVG(stroke 3.2, 배경 원 opacity 0.24), 900ms에 한 바퀴 | `workspace-chrome/spinner.svg`, `agents.js:64` |
| 플로팅 drawer 열림·닫힘 | 220ms ease-out cubic `1-(1-t)^3` | `src/window/floats.rs:22,42-45` |
| 플로팅 스냅 | 360ms spring(overshoot c1=1.25) | `floats.rs:17,72-75` |
| hover 이탈 유예 | 280ms | `floats.rs:24` |
| 모드 닫기 유예 | 250ms | `src/window.rs:779` |
| toast 유지 | 기본 5000ms, error·warning은 8000ms | `src/window.rs:4573-4576` |
| hover·active 배경 | **전환 없음(즉시)**. shipped JS에 transition이나 animation 호출이 없음 | `defaults/` grep 결과 |

### 2.5 아이콘

Lucide 24×24, stroke 2, round cap/join입니다(`defaults/mods/workspace-chrome/*.svg`, `defaults/icons/LICENSES.md`). 표시 크기는 11·12·13·14·15·16px입니다. 브랜드·프로그램 아이콘은 Simple Icons(CC0)와 LobeHub(MIT)이고 `defaults/icons/*.svg`에 약 110개가 있습니다. 단색 아이콘은 `tint`로 currentColor를 따릅니다.

## 3. 레이아웃과 화면별 상세 (기본 "Herdr" 레이아웃)

### 3.1 창 골격 (`defaults/layouts/main.json`)

```
root(row, bg=chrome, titlebar=none, traffic_lights=[12,16], terminal_padding=[6,18])
├ sidebar(column) 268px (min 44, max 480, resizable=false)
│ ├ sidebar-top 46px  window_drag
│ ├ sidebar-lists(column, divider 1px border / hover·active accent)
│ │ ├ spaces  weight 1, min 90
│ │ └ agents  weight 1, min 90
│ └ sidebar-footer 32px
└ work(column)
  ├ tabs 46px  window_drag  (sheet-tabs)
  ├ work-body(row)
  │ ├ sheet-left-margin 8px (사이드바가 숨으면 표시)
  │ ├ sheet(row, bg=background, radii 11×4, outside=chrome, divider 1px border)
  │ │ ├ main(bg=border): pane gap 1, pane border 1px background, focus 1px accent,
  │ │ │   focus_lone=false, veil 0.15, lone=true, header 32px(sheet-pane, program_background)
  │ │ └ panel 368px(min 280, max 900, hidden) stack: files | changes, padding [1,0]
  │ └ sheet-right-margin 8px
  └ work-bottom 8px
```

근거는 `main.json:207-437`입니다.

- **Pane 경계**: main 블록 배경을 `border` 색으로 두고 gap을 1px로 주기 때문에, 분할선은 "pane 사이로 비쳐 보이는 1px border 색"입니다.
- **비활성 pane veil**: 비활성 pane 위에 터미널 bg를 15% 덮습니다(`layout.rs:308-311`).
- **Pane gaps 옵션**(off·4·8·12): 켜면 sheet 배경이 chrome으로 바뀝니다. pane마다 1px border와 반경 11을 주고, panel도 반경 11 카드로 떨어집니다(`main.json:5-155`).
- **터미널 여백**: 기본 레이아웃은 `[6,18]`이고, 의미는 `[x, y]`입니다(`terminal.rs:48-57`에서 p[0]이 너비 쪽). 레이아웃이 값을 주지 않으면 `[10,6]`입니다(`settings.rs:620`).
- **터미널 스크롤바**: 폭 4px, 오른쪽 여백 2px, 반경 2입니다. 색은 `muted`이고 레일은 1px `muted` 35%입니다. alt screen이거나 열이 4 이하이면 숨깁니다(`terminal.rs:3195-3212`).
- **창 타이틀바**(`src/window/titlebar.rs:1-33`):
  - macOS는 투명 타이틀바이고 신호등 버튼 위치는 레이아웃이 `[12,16]`으로 정합니다(기본은 `[12,7]`, system 모드 띠는 28px).
  - Windows는 시스템 타이틀바를 항상 숨깁니다. `system` 모드에서는 32px 띠와 46px 버튼을 쓰고, `none` 모드에서는 모드가 버튼을 그립니다.
  - Linux는 컴포지터가 장식을 맡기면 6px 가장자리로 크기를 바꿉니다.
  - 드래그는 4px 움직인 뒤 시작하고, 더블클릭하면 최대화합니다.

### 3.2 사이드바 (`defaults/mods/sheet-side/`)

- **폭 규칙**(`sidebar.js:4-6`): 기본 268px이고 160px 이상이면 펼친 상태입니다. rail 폭은 macOS 76px, 그 밖 44px입니다. 레이아웃 옵션 `sidebar_button`이 rail이면 접고, hide이면 숨긴 뒤 왼쪽 여백 8px을 표시합니다.
- **상단 46px**(`main.js:64-79`):
  - pt 11은 탭 라벨 중심(46−35/2)과 한 줄로 맞추기 위한 값입니다.
  - macOS에서는 신호등 버튼이 왼쪽을 차지하므로 오른쪽에 토글 버튼만 둡니다.
  - Windows와 Linux에서는 pl 10, pr 8, gap 3으로 **검색 필드**와 토글을 둡니다.
- **아이콘 버튼**(`main.js:49-51`): 26×26, 반경 7, 아이콘 15, 색 dim입니다. hover하면 bg hover, 글자 foreground로 바뀌고 tooltip이 있습니다.
- **검색 필드 "Search or run"**(`main.js:56-61`):
  - h28, px 9, gap 8, 반경 7, bg `hover`, 글자 dim, 12.5px입니다.
  - hover하면 bg `selected`, 글자 foreground입니다.
  - 왼쪽에 앱 아이콘 16px(반경 4), 오른쪽에 단축키 11px(폭 210 이상일 때만)을 둡니다. 클릭하면 팔레트를 엽니다.
  - macOS에서는 이 필드가 Spaces 목록 맨 위로 내려갑니다(`main.js:142`).
- **섹션 제목**(`main.js:91-94`): h30, px 8, 11.5px medium dim입니다. 오른쪽에 + 버튼(New space)이나 정렬 버튼을 둡니다. Agents 제목에는 개수(dim, opacity 0.8)를 붙이고, blocked가 있으면 "N needs you"를 blocked 색으로 붙입니다(`main.js:83-89`).
- **Space 행**(`spaces.js:527-583`):
  - h30(worktree 하위는 28), px 8, 반경 7, 내부 gap 9입니다.
  - 활성 행은 bg `selected`·글자 foreground이고, 비활성 행은 글자 `muted`이며 hover하면 bg `hover`입니다.
  - 마크는 색 점 9×9(반경 3, 15px 칸 안에 가운데 정렬)이고, 이름이 이모지로 시작하면 이모지 13px입니다. `space_marks=letter` 옵션이면 글자 사각형 18×18(반경 5, 10.5px bold)입니다.
  - 오른쪽 git 꼬리는 11.5px dim으로 `repo · branch`(최대 110px)와 ↑N ↓N을 표시하고, main·master 브랜치는 숨깁니다. 이름 최소 폭은 48px입니다(`spaces.js:36,500-524`).
  - worktree 하위 행은 pl 22에 branch 아이콘 13px을 둡니다.
  - 드래그로 순서를 바꾸는 중에는 원래 행을 opacity 0.5로 두고 2px accent 삽입선을 표시합니다(`spaces.js:541-545`).
- **머신 그룹 헤더**(`spaces.js:443-472`): h26, 11px dim, monitor·server 아이콘 13px입니다. 연결 점은 6px이고 연결되면 ansi2(초록), 아니면 dim입니다. 접기 chevron은 11px입니다. 빈 그룹에는 "New space there" 행(h28, 12px)을 둡니다.
- **Rail(접힘) 셀**: space는 32×26(반경 6)에 색 사각형 12×12(반경 4, 비활성 opacity 0.75)를 두고, 오른쪽 위에 상태 글리프(blocked·done이면 ●, 그 밖 ·)를 10px로 둡니다(`spaces.js:586-605`). agent는 36×26(반경 6)입니다(`agents.js:292-296`).
- **Agent 행**(`agents.js:199-232`):
  - h30, px 8, gap 7, 반경 7입니다. focus된 agent는 bg `selected`, hover하면 bg `hover`입니다.
  - 구성은 프로그램 아이콘 15px, 제목(idle이면 muted, 최대 200px 또는 112px), `· detail`(dim), 머신 이름 10px, helper 접기, 오른쪽 경과 시간 11.5px dim(<1m/Nm/Nh/Nd) 순입니다. hover하면 경과 시간 대신 핀 버튼 13px을 표시합니다.
  - 마지막에 상태 마크를 둡니다(`agents.js:60-67`). blocked는 "Needs you" 배지(h18, px 6, 반경 5, bg blocked 26, 10.5px semibold)이고, working은 스피너 12px, done은 점 7px(bg done), idle은 테두리 1.5px의 빈 점 7px입니다.
- **Helper 하위 행**: h26, pl 28이고 트리 선은 1.5px `input` 색에 꺾임 반경 6입니다(`agents.js:237-245`).
- **그룹 헤더**(우선순위 정렬): "Needs you / Done / Working / Idle"을 mt 4, h26, 11.5px medium, 상태 색으로 표시합니다. Idle은 기본으로 접혀 있고 "Pinned"가 맨 위에 옵니다(`agents.js:5-7,300-326`).
- **빈 상태**: "Agents show up here once they report their status."(12px, line-height 18px, dim, px 16)입니다(`main.js:176-178`).
- **하단 32px**(`main.js:96-115`): px 8, 위쪽 1px border입니다. 왼쪽은 머신 선택 버튼(h28, px 8, gap 9, 반경 7, 12.5px muted, monitor 아이콘 15, chevron 13)이고, 오른쪽은 Settings 버튼입니다. 업데이트가 있으면 오른쪽 위에 5px accent 점을 둡니다.
- **Herd 안내 카드**: mx 8, mb 7, p 8, 반경 8, bg raised, 1px border입니다(`main.js:158-166`).

### 3.3 탭 바 (`defaults/mods/sheet-tabs/main.js`)

- **탭 높이는 35px**이고 46px 행의 아래쪽에 붙습니다(`:9,362`). 행의 왼쪽 패딩은 11(macOS에서는 신호등 버튼 폭 + 64 보정, `:235-249`), 오른쪽은 12, compact일 때는 4입니다.
- **탭**(`:279-299`):
  - px 13, gap 7, 윗모서리 반경 9, 12.5px입니다.
  - 비활성 탭은 글자 muted, 아이콘 opacity 0.6이고 hover하면 bg hover입니다.
  - 활성 탭은 bg `background`(sheet와 같은 색), font_medium, 글자 foreground입니다.
  - 아이콘 14px, 라벨 최대 170px입니다. 상태 표시는 working 스피너 12, blocked·done 점 6px, zoom이면 unzoom 아이콘(accent)입니다.
  - 활성 탭에만 닫기 버튼 12px(dim, hover하면 ink 색)을 둡니다.
- **활성 탭 slot**은 px 9이고, 양옆 아래에 **9×9 역곡선 foot SVG**(`M0 9A9 9 0 0 0 9 0V9Z`)를 sheet 색으로 그립니다(`:271,300-310`, `foot-left.svg`). 이 부분이 herdr 탭의 핵심 형태입니다.
- **넘침 처리**: 양끝에 36px 폭 그라데이션 페이드(chrome 투명 → chrome)를 둡니다(`:332-333`). "‹ N" / "N ›" pill은 h22, px 7, 반경 11, 11.5px medium, bg raised입니다. pill을 누르면 숨은 탭 목록 popup(폭 220, 행 h31)을 엽니다(`:324-330,188-216`).
- **휠·트랙패드**: 한 칸마다 탭 하나를 넘깁니다. 트랙패드는 처음 20px, 이후 60px마다 한 탭이고 최소 간격은 100ms입니다(`:141-162`).
- **새 탭 +**: 28×28, 반경 6, muted입니다. 누르면 new-menu popup(250×512)을 엽니다(`:262-264,369`).
- **오른쪽 패널 토글** Files·Changes(`:336-343`): h28, px 9, gap 6, 반경 7, 12.5px입니다. 켜지면 bg selected입니다. 공간이 부족하면 아이콘만 표시합니다(Files 라벨 64, Changes 86, 아이콘 32 기준).
- **창 버튼**(Windows·Linux): Windows는 28px 사각, 그 밖은 22px 원형(bg raised)이고, compact일 때는 20px입니다(`:244-246,262,374-377`).
- **사이드바가 숨으면** 왼쪽에 "Show sidebar" 버튼(28px, 반경 6)을 둡니다(`:355-359`).

### 3.4 Pane 헤더 (`defaults/mods/sheet-pane/main.js:66-92`)

- 높이 32px(레이아웃 값, 기본은 30 `layout.rs:268`), px 14, gap 8, 12.5px, bg background입니다.
- 순서: 아이콘 14px(비focus opacity 0.6) → 이름(medium, 최대 260, focus면 foreground, 아니면 muted) → zoom pill → `~/path · branch`(dim, flex_1) → 상태 표시
- zoom pill: h20, px 7, 반경 6, bg accent 24(hover 38), 11px medium, "Zoomed · N panes"
- 상태 표시: working 스피너 12 / blocked "Needs you" 배지 / done 점 7
- **hover하면** split-right, split-down, zoom, close 버튼(각 p 3, 반경 4, 아이콘 14)을 표시합니다.
- **Pane 드래그 grip**(앱 자체 기능, `src/window/pane_drag.rs`):
  - 상단 가운데 28×18 grip(반경 4, bg background 85%)에 2px 점 2×3개를 둡니다(`:57-70`).
  - 놓을 위치는 pane 바깥 25%면 가장자리 분할, 가운데면 swap입니다(`:13-24`).
  - 대상 영역은 accent 18%에 2px accent 테두리입니다(`:158`).

### 3.5 Overlay 공통 (`src/window.rs:5695-5815`)

- **프레임**: bg popover, 1px border, **반경 8**, shadow_lg입니다. 기본 크기는 420 × 창 높이 85%입니다(`:4560`).
- **종류별 동작**:
  - Dialog: 화면 가운데, 배경막 35%
  - Popup: 포인터 위치나 상단 offset에 두고, 바깥을 클릭하면 닫음
  - Toast: 폭 340, 오른쪽 아래 inset 16, 간격 8
  - Window: 움직일 수 있음
- **명령 팔레트**(`defaults/frame/palette/main.js`, 여는 위치는 `src/window.rs:4205`):
  - popup으로 위에서 60px 내려와 폭 620, 높이 최대 85%로 엽니다. 컨테이너는 p 18, gap 10입니다.
  - 입력란은 h36, px 10, gap 10, 반경 9, 1px **accent** 테두리, bg background입니다. 왼쪽에 ⌘ 또는 검색 아이콘 16, 오른쪽에 "Esc" 11px dim을 둡니다.
  - 행은 h32, mx 6, px 10, gap 10, 반경 7, 12.8px입니다. 선택된 행은 bg selected, hover하면 bg hover입니다. 오른쪽에 그룹명 11.5과 단축키 11을 dim으로 둡니다.
  - 그룹 제목은 h26, px 14, pb 4, 11px semibold dim입니다. 한 번에 10행을 보이고(320px) 스크롤은 위치를 계산해 배치합니다(`:18-21,370-415`).
  - 결과가 없으면 `Nothing matches "…". Places are in the picker.`를 표시합니다.
- **Picker**(⌘P): popup 상단 40, 폭 640, 높이 80%이고 행 h32, 입력란 h36입니다(`mods/picker/mod.json`, `picker/main.js:202,260`).
- **컨텍스트 메뉴**: 폭 200, p 5, 12.8px입니다. 행은 h31, px 8, gap 9, 반경 7, 아이콘 14 muted, 단축키 11 dim이고, 구분선은 1px border에 mx 7, my 4입니다(`menu/main.js:175-204`). New 메뉴 행은 h31, px 9, gap 10이고 섹션 라벨은 11px dim입니다(`new-menu/main.js:78-107`).
- **Confirm·Prompt 대화상자**:
  - 컨테이너는 p 18, gap 12, 제목 15px semibold이고 오른쪽에 "Esc"를 둡니다.
  - 버튼은 h32, px 14, 반경 8입니다. 확인 버튼은 bg solid·글자 solid_foreground, 취소 버튼은 bg raised에 테두리 input이고 hover하면 opacity 0.88입니다.
  - 입력란은 h36, 반경 9이고 focus되면 테두리 accent입니다. 라벨은 11.5px dim(pt 16, pb 7)입니다(`confirm/main.js:25-50`, `prompt/main.js:34-46`).
- **Toast**: px 18, gap 12, 최소 높이 70입니다. 점 8px은 error=blocked, warning=working, success=done, info=accent 색이고, 제목 13px semibold, 본문 12px muted입니다(`toast/main.js:9,22-44`).
- **업데이트 pill**: 원형, pl 14, pr 6, 13px이고 Restart 버튼은 bg accent·semibold입니다(`window.rs:5922-5960`).
- **Peek**: dialog 80%×80%이고 위에 34px 헤더, 아래에 터미널을 둡니다(`window.rs:4635-4648`).

### 3.6 설정 창 (`defaults/frame/settings/`)

- **창**: window overlay 폭 min(창 폭−24, 920), 높이 min(740, 창 높이 86%), bg canvas입니다(`window.rs:4221-4226`, `main.js:179-180`).
- **왼쪽 nav**: 폭 188(compact 144), bg rail, 오른쪽 1px subtleBorder입니다. 브랜드 행은 h48에 아이콘 16과 "Settings" 13px semibold입니다. 항목은 h30, gap 9, px 9, 반경 6이고 아이콘 14, 13px입니다. 선택된 항목은 bg navActive·medium이고 **왼쪽에 2×16 accent 막대**(top 6, 반경 1)를 둡니다(`main.js:129-158`).
- **섹션**: Look, Keyboard(macOS만), Machines/Your herd, Alerts, Updates, Privacy(`main.js:14-19`)
- **헤더**: h48, 아래쪽 1px border, 제목 17px semibold(상세 화면은 15), 닫기 버튼 26px(반경 6)입니다(`main.js:103-123`).
- **본문**: 최대 폭 736 가운데, py 20, gap 14입니다.
- **컨트롤**(`ui.js:91-195`):
  - 그룹 제목은 12px medium dim(pb 6)이고, 카드는 반경 8, 1px subtleBorder, bg card, 행 사이 1px 구분선입니다.
  - 행은 최소 높이 44, px 14, py 9, 제목 13 medium, 설명 11.5/16px muted입니다.
  - 버튼은 h26, px 10, 반경 6, 12px medium입니다.
  - 토글은 36×20 원형, 손잡이 16, 켜지면 accent입니다.
  - segmented는 p 2, 반경 8, 항목 h24, 반경 6입니다.
  - stepper는 28px 버튼 사이에 54px 값 칸(모노 글꼴)을 둡니다.

## 4. 상호작용

- **단축키(macOS)** 전체 목록은 `defaults/keys.macos.json`에 있습니다.

| 동작 | 키 |
|---|---|
| 팔레트 | ⌘⇧P |
| picker | ⌘P |
| 설정 | ⌘, |
| 새 탭 / 탭 닫기 | ⌘T / ⌘W |
| 탭 전환 | ⌘⇧] [ , ⌃Tab |
| space 전환 | ⌘⌥] [ |
| agent 전환 | ⌘] [ |
| 새 space | ⌘N |
| 분할 | ⌘D(오른쪽), ⌘⇧D(아래) |
| pane 닫기 / zoom | ⌘⇧W / ⌘⇧Enter |
| pane 이동 / 교환 | ⌘⌥방향키 / ⌘⌥⇧방향키 |
| 사이드바 | ⌘B |
| 확대·축소 | ⌘= / ⌘− / ⌘0 |
| 탭 번호 / space 번호 | ⌘1–9 / ⌃1–9 |
| 이름 바꾸기 | F2(탭), ⇧F2(space) |
| 터미널 | ⌘F 찾기, ⌘A 전체 선택, ⌥←/→ 단어 이동 |

  Linux·Windows는 Ctrl+Shift 계열입니다(⌃⇧P, ⌃⇧K picker, ⌃⇧T, ⌃⇧O·E 분할, Alt+hjkl pane 이동, Alt+1–9 space; `defaults/keys.json`).
- **드래그**:
  - 탭은 누른 탭을 다른 탭 위에서 놓으면 `tab.move`, 더블클릭하면 이름 바꾸기, 우클릭하면 메뉴입니다(`sheet-tabs/main.js:284-290`).
  - space는 같은 머신 안에서만 순서를 바꿀 수 있습니다(`spaces.js:546-568`).
  - pane은 grip으로 끌어 가장자리 분할이나 swap을 합니다.
  - 사이드바 Spaces와 Agents 사이 구분선은 끌어서 크기를 바꿉니다(최소 24px 보장, `window.rs:5650-5657`).
- **포커스**: Esc는 터미널로 갑니다(에이전트 인터럽트용). overlay만 "Overlay" key context를 씁니다(`window.rs:5711-5712`). 팔레트와 메뉴에서는 ↑↓, PageUp·PageDown, Enter, Esc를 쓰고, 팔레트 목록은 끝에서 되감지 않습니다(`palette/main.js:427-436`). 입력을 blur하면 키보드 focus가 활성 터미널로 돌아갑니다(vendor 패치 G6). 클릭하면 대기 중인 tooltip을 취소합니다(G13).
- **전역 zoom**: 모든 px에 `settings::z()`를 곱합니다. 크기는 "unzoomed(설계값)"로 저장합니다(`window.rs:5645-5647`).
- **업데이트**: 사이드바 Settings 버튼에 5px 점, 오른쪽 아래 pill로 알립니다.

## 5. 메모리·성능과 라이선스

**메모리·성능에서 눈에 띄는 점**

- 모드마다 QuickJS JIT로 UI를 그리므로, 상주 메모리에 JS VM과 모드 코드가 더해집니다(추정).
- CHANGELOG에는 모드 메모리가 새거나 고갈되던 수정 이력이 여러 번 나옵니다(`CHANGELOG.md:121,201`). 이미지 캐시는 128MiB/유휴 128개 LRU로 묶었고 애니메이션 프레임은 지연 디코딩합니다(`vendor/PATCHES.md` G3).
- macOS에서는 유휴 창이 vsync마다 깨어나지 않도록 패치했습니다(`Cargo.toml:58`, M10·M11).
- 터미널 출력은 한 턴에 6ms 예산으로 처리합니다(`src/terminal.rs:24`).
- 저장소에 RSS 실측치는 없고, 벤치마크는 그리기 횟수와 시간을 잴 뿐입니다(`README.md`, `scripts/bench.py`).

**라이선스**

- 앱과 herdr-shell, herdr-core는 Apache-2.0입니다(`LICENSE`, `Cargo.toml:6`, `crates/herdr-shell/README.md`, `../herdr-core/Cargo.toml:7`). 고지를 유지하고 변경을 표시하면 코드와 수치를 재사용할 수 있습니다.
- 상표 이용 권한은 주지 않습니다(`LICENSE:138-141`). "Herdr" 이름, 양 로고(`assets/icons/*`, `distribution/macos/dmg/ram.svg`, `frame/welcome/herdr.png`)는 쓰면 안 됩니다.
- Geist·JetBrains Mono는 OFL 1.1, Symbols Nerd Font는 MIT입니다. Lucide는 ISC, LobeHub와 oh-my-pi는 MIT, Simple Icons는 CC0입니다(브랜드 상표는 별도). 모두 krill에 넣을 수 있지만, deny.toml 허용 목록에 OFL·ISC·CC0가 있는지 사용자 확인이 필요합니다.
- win98 테마의 글꼴과 이미지는 별도 라이선스라 제외해야 합니다(`defaults/mods/win98/fonts/LICENSE-*`).

## 6. 결론

### krill이 재현해야 할 디자인 체크리스트

1. [ ] 색은 **터미널 팔레트 하나에서 계산**합니다(`settings.rs:306` 식). 다크 기본 graphite bg `#17191d`, chrome `#101114`, popover `#25272b`, raised `#2c2e31`, fg `#eeeeef`, muted `#98999b`, dim `#696a6d`, accent `#96b2d7`입니다.
2. [ ] hover·selected·border·input은 **흰색·검정의 알파 오버레이**입니다(다크 `#ffffff0e/17/18/24`).
3. [ ] 상태 색은 working `#e5c07b`, blocked `#f0705f`, done `#76a8ff`, idle은 dim 계열입니다. 상태 마크 형태는 스피너, "Needs you" 배지, 채운 점, 빈 점입니다.
4. [ ] 창 배경은 chrome입니다. 작업 영역은 **반경 11의 sheet**(bg background)이고 오른쪽·아래 여백 8px, 사이드바가 숨으면 왼쪽에도 8px을 둡니다.
5. [ ] 사이드바 268px(펼침 기준 160 이상, rail은 macOS 76 / 그 밖 44)이고, 위 46과 아래 32 사이에 Spaces·Agents를 1:1로 나눕니다(구분선 1px).
6. [ ] 탭 행은 46px, 탭은 35px이고 아래에 붙습니다. **활성 탭은 sheet와 같은 색, 윗모서리 반경 9, 양옆 9px 역곡선 foot**을 둡니다. 비활성 탭은 배경 없이 muted 글자입니다.
7. [ ] pane 분할선은 1px border 색 gap, focus 테두리는 1px accent(분할 상태일 때만)이고, 비활성 pane은 veil 15%입니다. pane 헤더는 32px이고 hover하면 split·zoom·close 버튼을 표시합니다.
8. [ ] 목록 행은 h30(하위 26–28), px 8, 반경 7이고 selected·hover 배경 토큰을 씁니다. 아이콘 버튼은 26px, 반경 7입니다.
9. [ ] 글꼴은 UI Geist 13 기본, 터미널 JetBrains Mono 14/500입니다. 크기 사다리는 10.5 / 11 / 11.5 / 12.5 / 12.8 / 13 / 15 / 17입니다.
10. [ ] overlay는 bg popover, 1px border, 반경 8, shadow_lg입니다. dialog 배경막은 35%, 팔레트는 620폭·상단 60·입력란 h36 반경 9 accent 테두리, 메뉴 행은 h31·반경 7, toast는 340폭입니다.
11. [ ] 아이콘은 Lucide stroke 2를 11–16px로 씁니다. **hover 전환 애니메이션은 넣지 않고**, 스피너만 900ms로 돌립니다.
12. [ ] 모든 px 값에 전역 zoom을 곱합니다. 설정 창은 nav 188, 헤더 48, 카드 반경 8, 토글 36×20입니다.

### 열린 질문 (사용자 결정이 필요한 항목)

1. krill도 "터미널 팔레트에서 UI 색 계산" 방식을 그대로 쓸지, 아니면 graphite와 paper의 계산 결과만 고정 토큰으로 둘지 정해야 합니다.
2. `shadow_lg`의 정확한 값은 저장소 밖(gpui_macros)에 있습니다. krill도 gpui를 쓴다면 같은 메서드를 쓰면 되지만, 다른 프레임워크라면 실측 캡처가 필요합니다.
3. 메모리 비교의 기준점으로 herdr-app의 실제 RSS를 잴지 정해야 합니다. 저장소에는 실측치가 없습니다.
4. 모바일 UI는 herdr-app에 참고할 화면이 없습니다. 모바일 시각 기준을 무엇으로 삼을지 정해야 합니다.
5. Geist·JetBrains Mono(OFL)와 Lucide(ISC)를 번들해도 되는지 정해야 합니다. deny.toml은 코드 의존성만 보지만, 자산 라이선스 정책도 확인이 필요합니다.
6. 기본 레이아웃의 터미널 여백 `[6,18]`(가로 6, 세로 18)을 그대로 따를지 정해야 합니다. 앱 기본값은 `[10,6]`입니다.
