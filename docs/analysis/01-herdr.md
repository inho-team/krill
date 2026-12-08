# herdr 분석

기준 소스는 세 저장소다. 터미널 안에서 도는 TUI는 `herdrdev/herdr` 태그 v0.9.5(해시 `2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01`), 데스크톱 앱은 `herdrdev/herdr-app` 태그 v0.1.20(해시 `4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e`), 앱이 쓰는 데몬은 `herdrdev/herdr-core` 태그 v0.1.23(해시 `d21484342a1431b018f41e753b328ad049983649`)이다. 로컬 사본은 `~/orca/external/` 아래 같은 이름 폴더에 있다. 이 문서는 두 가지를 본다. 하나는 내 ADE의 시각 디자인 기준으로 삼을 herdr 데스크톱 앱의 미감이고, 다른 하나는 Rust 데몬·데스크톱 GUI를 만들 때 참고할 herdr의 구현이다. herdr의 설정 자유도는 다루지 않는다.

## 개요

herdr에는 프로그램이 두 갈래 있다.

- **herdr TUI**는 "AI 코딩 에이전트용 터미널 워크스페이스 매니저"다([Cargo.toml 설명](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L1-L11)). Electron 없이 Rust 바이너리 하나로 동작하고, 사용자가 이미 쓰는 터미널 안에서 돈다([README](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/README.md#L29-L38)). 화면은 `ratatui`로 그리고, 키보드와 마우스를 모두 1급 입력으로 다룬다([개념 문서 Mouse UI](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/concepts.mdx#L26-L35)).
- **Herdr 데스크톱 앱(herdr-app)**은 "터미널과 코딩 에이전트를 위한 데스크톱 앱"이다. 작업을 space로 묶고, 어떤 에이전트가 나를 기다리는지 보여 주며, 창을 닫아도 터미널이 계속 돈다([herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L1-L3)). 터미널은 별도 데몬인 herdr-core(`hc`)가 돌리고, 앱은 화면만 맡는다([herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L59-L62)). 사용자가 깔끔하다고 본 디자인은 이 앱이다.

화면 단위는 두 프로그램 모두 space(워크스페이스) → 탭 → 페인(실제 터미널)이다([herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L40-L45), [TUI 개념 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/concepts.mdx#L8-L24)).

> 참고: herdr.dev 첫 화면은 데스크톱 앱과 iPhone·iPad·Android 앱을 함께 소개하고, 기존 TUI를 "Herdr TUI"라고 부르며 두 프로그램은 에이전트를 공유하지 않는다고 설명한다(추정, 사이트 기준). 모바일 앱 소스는 아래 [모바일](#모바일) 항목에서 다룬다.

## 시각 디자인

이 절은 데스크톱 앱을 기준으로 쓰고, TUI는 차이만 짧게 비교한다.

### 볼 수 있는 이미지

| 이미지 | 무엇을 보여 주나(추정, 이미지 관찰) |
| --- | --- |
| [herdr.dev OG 이미지](https://herdr.dev/assets/og-herdr.png) | 데스크톱 앱. Spaces·Agents 2단 사이드바, 탭 바, 터미널 페인 |
| [모바일 Inbox](https://herdr.dev/mobile/inbox.webp) | 모바일 앱의 에이전트 목록. Needs you / Done / Working / Idle 섹션 |
| [모바일 터미널](https://herdr.dev/mobile/terminal.webp) | 모바일에서 연 터미널과 하단 `esc ctrl alt tab` 보조 키 바 |
| [TUI 스크린숏 `assets/screenshot.png`](https://raw.githubusercontent.com/herdrdev/herdr/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/assets/screenshot.png) | v0.9.5 TUI. 왼쪽 사이드바, 오른쪽 분할 페인 2개, 포커스 페인만 파란 테두리 |
| [README 데모 영상](https://github.com/user-attachments/assets/043ec09f-4bdd-41d5-aee0-8fda6b83e267) | TUI 동작 영상 |

### 화면 구성 (앱)

- **창의 틀은 JSON 레이아웃, 그 안의 부품은 mod다.** 레이아웃 파일(`layouts/<name>.json`)이 고정된 기본 요소(row·column·block·stack)로 창을 나누고, 터미널이 아닌 눈에 보이는 부분은 모두 mod가 그린다([window.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/window.rs#L1-L5)). mod는 패널·메뉴·대화상자를 그리는 작은 JavaScript 프로그램이고, 기본 레이아웃으로 Herdr, Terminals, Herdr 98이 있다([herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L73-L78)).
- **기본 레이아웃은 사이드바 + 작업 영역 2단이다.** 사이드바는 폭 268px이고 44px 레일까지 접힌다. 위에서부터 창 끌기 영역(46px), spaces와 agents를 같은 비율로 나눈 목록, 32px 푸터 순이다. 두 목록 사이 구분선은 1px `border` 색이고 마우스를 올리면 `accent`로 바뀐다([main.json 사이드바](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/layouts/main.json#L217-L296)). 오른쪽 작업 열은 탭 바, 페인 영역, 파일·변경 사항 패널로 이루어진다([main.json 작업 열](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/layouts/main.json#L297-L439)).
- **창 제목 표시줄은 앱이 직접 그린다.** 레이아웃이 `titlebar: none`과 신호등 버튼 위치, 터미널 안쪽 여백 `[6, 18]`을 정한다([main.json](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/layouts/main.json#L206-L216)). macOS·Windows에서는 시스템 제목 표시줄을 투명하게 두고 앱이 그린다([open_main](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/main.rs#L259-L285)).
- **페인 간격은 기본으로 꺼져 있고, 켜면 카드처럼 바뀐다.** `pane_gaps`를 4·8·12로 켜면 페인마다 1px 테두리와 반지름 11px 모서리가 생기고, 바깥은 `chrome` 색이 된다([main.json pane_gaps](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/layouts/main.json#L1-L70)). space 표시는 색 또는 글자 중에서 고른다([main.json space_marks](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/layouts/main.json#L173-L188)).

TUI와 비교하면 다음과 같다. TUI 사이드바는 26칸(18~36칸 조절)이고 오른쪽 끝에 `│` 한 줄을 그린다([UiConfig 기본값](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/config/model.rs#L1198-L1235), [render_sidebar_background](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/client/shell/render.rs#L16-L29)). spaces·agents 2단 구조는 같다([sidebar_section_heights](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/ui/sidebar.rs#L30-L66)). 페인 테두리는 직각 단선이고 포커스 페인만 `accent`다([라인 렌더](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/ui/panes.rs#L590-L605)). 터미널 폭이 64칸 이하이면 사이드바와 탭 바를 없앤 모바일 레이아웃으로 바뀐다([레이아웃 분기](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/client/shell/config.rs#L393-L398)).

### 에이전트 상태 표시

앱이 보여 주는 상태는 working, blocked, done, idle 네 가지다. `done`은 "끝났는데 아직 보지 않음"이고, 본 뒤에는 idle이 된다([Model::status](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/model.rs#L597-L606), [herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L47-L53)). 상태 낱말은 프로그램이 core에 보고한 것이고, 앱은 seen 규칙만 더한다. working이나 blocked였다가 끝났을 때 사용자가 보고 있지 않았으면 done이 된다([set_word](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/model.rs#L530-L549)). 알림 규칙도 같다. blocked로 바뀌면 항상 알리고, 끝남은 사용자가 보고 있지 않을 때만 알린다([Model::alert](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/model.rs#L551-L563)).

| 상태 | 앱 표시 | 앱 색(기본 graphite) | TUI 표시·색 |
| --- | --- | --- | --- |
| blocked | "Needs you" 알약 배지. 상태색 15% 바탕에 상태색 글자, 10.5px semibold, 반지름 5 | `#f0705f` | `●` 빨강 `#f38ba8` |
| done | 7px 채운 점 | `#76a8ff` | `●` 청록 `#94e2d5` |
| working | 12px 스피너, 900ms에 한 바퀴 | `#e5c07b` | `●` 노랑 `#f9e2af` |
| idle | 7px 빈 원(테두리 1.5px) | 배경과 글자색을 38% 섞은 회색 | `○` 초록 `#a6e3a1` |

근거: 앱 [mark()](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L60-L68), [상태색 기본값](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L25-L30), [idle 색 계산](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L348-L352). TUI [status_icon·status_color](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/client/shell.rs#L178-L237), [Catppuccin 팔레트](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/app/state.rs#L76-L100).

- **앱은 색과 모양을 함께 바꾼다.** TUI 기본 스타일은 활성 상태 세 가지가 모두 같은 `●`이고 색만 다르다. 앱은 가장 급한 blocked를 글자 배지로, 진행 중인 working을 움직이는 스피너로 바꿔 색을 못 보는 상황에서도 구분된다.
- **정렬과 묶음은 같은 우선순위를 쓴다.** blocked 4 > done 3 > working 2 > idle 1이고, 상태별 묶음 제목은 "Needs you", "Done", "Working", "Idle"이다([agents.js](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L5-L7), [Model 우선순위](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/model.rs#L98-L105)). 묶음 제목은 11.5px medium에 상태색 글자를 쓰고 개수를 흐린 색으로 붙인다([묶음 제목](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L312-L326)). TUI도 같은 순서로 롤업한다([status_priority](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/client/shell.rs#L203-L212)).
- **에이전트 한 행은 30px이다.** 반지름 7, 좌우 여백 8, 간격 7로 앱 아이콘(15px)·제목·흐린 보조 정보·경과 시간(11.5px)·상태 표시를 한 줄에 놓는다. 포커스 행은 `selected` 배경, 마우스를 올린 행은 `hover` 배경이다([에이전트 행](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L193-L232)). TUI는 한 항목을 두 줄로 그린다([AgentsSidebarConfig 기본값](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/config/sidebar.rs#L440-L456)).

### 색·글꼴·밀도

- **테마는 터미널 팔레트 하나에서 나머지 색을 계산한다.** 테마는 팔레트(배경·글자·선택·ANSI 16색)와 선택적인 색 덮어쓰기로 이루어지고, 창 틀 색은 팔레트에서 파생한다. 그래서 어떤 테마든 일관되고, 덮어쓰기는 바꿀 것만 적으면 된다([settings.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L1-L6)).
- **창 틀은 터미널 배경에서 한 걸음씩 떨어진다.** 다크 테마에서 `chrome`(사이드바·바)은 배경을 검정 쪽으로 32%, `canvas`는 16% 섞는다. `hover`·`selected`·`border`는 흰색에 알파 5~9%를 준 반투명 색이라 어느 배경에서도 같은 느낌이 난다. `accent`는 ANSI 파랑이다([resolve()](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L300-L364)).
- **내장 테마는 넷이다.** 다크 graphite·ink·moss와 라이트 paper이고, 기본은 다크 graphite, 라이트 paper다([PRESETS](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L80-L84)). graphite 배경은 `#17191d`, 글자는 `#d2d4d9`다([GRAPHITE](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L32-L42)). 테마 파일로는 atom-one-dark와 win98을 함께 준다([THEMES](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L96-L101)).
- **글꼴은 앱에 넣어 둔다.** UI 글꼴은 Geist 13px, 터미널 글꼴은 JetBrains Mono 14px·굵기 500(굵게 700)이다([Settings 기본값](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L564-L577), [DEFAULT_FONT](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L1027)). Geist·Geist Mono·JetBrains Mono·Nerd Font 기호 글꼴을 바이너리에 넣어 어디서나 같은 모양을 낸다([BUNDLED_FONTS](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L1010-L1018)).
- **TUI와 비교.** TUI는 19개 의미 토큰의 `Palette`를 쓰고 기본은 Catppuccin Mocha다([Palette](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/app/state.rs#L28-L74)). 사용자 터미널의 고정폭 글꼴을 그대로 쓰며, 강조는 포커스 행의 배경과 굵게 정도로 한다([render_workspace_rows](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/client/shell/sidebar.rs#L736-L787)). 글자 모양으로는 굵기(BOLD)와 흐림(DIM)만 쓰는 것으로 보인다(추정).
- **밀도는 둘 다 높다.** 앱은 30px 행, 11.5px 경과 시간, 흐린 색 위계로 정보를 나누고, 장식은 둥근 모서리와 반투명 배경 정도다. TUI는 항목 간격 0, 한 항목 2줄이다([sidebar.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/config/sidebar.rs#L11-L13)).

테마 코드 위치: 앱은 [`src/settings.rs`](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L17-L101)(팔레트·프리셋)와 [`defaults/themes/`](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/themes/atom-one-dark.json#L1-L10)(테마 파일), TUI는 [`src/app/state.rs`](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/app/state.rs#L527-L551)(내장 테마 18종)와 [`src/config/theme.rs`](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/config/theme.rs#L59-L126)(토큰 덮어쓰기)다.

### 키보드 상호작용

- **prefix 키가 없다.** 앱은 tmux식 prefix 없이 바로 누르는 단축키를 쓴다. 평범한 Ctrl+글자는 언제나 터미널 안 프로그램에 넘기고, 앱 단축키는 Windows·Linux에서 Ctrl+Shift, macOS에서 Cmd 조합으로 둔다([keys.rs DEFAULTS](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/keys.rs#L27-L33)). TUI는 반대로 prefix 모드에 들어간 뒤 다음 키를 누르는 방식이다([TUI 키 설정](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/config/model.rs#L337-L344)).
- **키 설정은 JSON 한 파일이고 바로 다시 읽힌다.** `~/.config/herdr-app/keys.json`에 `global`, `terminal`, `layout:<이름>`, `mod:<이름>` 구역별로 키와 동작을 적는다. 동작은 명령(`pane.split:right`), 인자를 가진 객체, 포커스된 터미널에 글자를 보내는 `send:<text>`, mod 명령, 그리고 그 구역에서 단축키를 끄고 키를 프로그램에 넘기는 `terminal` 중 하나다([keys.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/keys.rs#L1-L17)). 키 설정이 꼬였을 때 기본 레이아웃과 키로 되돌리는 예약 키 `ctrl-alt-shift-escape`가 있다([ESCAPE_HATCH](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/keys.rs#L24-L25)).
- **명령 팔레트와 picker가 따로 있다.** 명령 팔레트는 할 수 있는 모든 동작을 이름과 단축키로 보여 주고 퍼지 검색한다. space와 tab 같은 장소 이동은 picker가 맡는다. 팔레트는 Enter로 실행, ↑/↓로 이동, Esc로 닫는다([palette main.js 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/frame/palette/main.js#L1-L6)).

기본 단축키 중 주요한 것은 다음과 같다(Windows·Linux는 [keys.json](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/keys.json#L1-L74), macOS는 [keys.macos.json](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/keys.macos.json#L1-L75)).

| 동작 | Windows·Linux | macOS |
| --- | --- | --- |
| 명령 팔레트 / picker | `ctrl-shift-p` / `ctrl-shift-k` | `cmd-shift-p` / `cmd-p` |
| 새 탭 / 새 space | `ctrl-shift-t` / `ctrl-shift-n` | `cmd-t` / `cmd-n` |
| 페인 분할(오른쪽·아래) | `ctrl-shift-o` / `ctrl-shift-e` | `cmd-d` / `cmd-shift-d` |
| 페인 포커스 이동 | `alt-h/j/k/l`, `alt-left/right` | `cmd-alt-<방향키>` |
| 페인 확대 | `ctrl-shift-z` | `cmd-shift-enter` |
| 탭 선택 / 다음·이전 탭 | `ctrl-1`~`9` / `ctrl-tab`, `ctrl-shift-tab` | `cmd-1`~`9` / `cmd-shift-]`, `cmd-shift-[` |
| space 선택 | `alt-1`~`9` | `ctrl-1`~`9` |
| 다음·이전 에이전트 | `alt-down` / `alt-up` | `cmd-]` / `cmd-[` |
| 사이드바 접기 | `ctrl-shift-b` | `cmd-b` |
| 키 도움말 | `ctrl-shift-/` | `cmd-/` |

다음·이전 에이전트 이동 키가 따로 있어서, 사이드바를 보지 않고도 에이전트 사이를 오갈 수 있다. 이 이동이 상태 우선순위(Needs you 먼저)를 따르는지는 확인하지 못했다(추정).

## 데스크톱 앱 구조 (herdr-app)

```
herdr-app (GPUI 창, mods = JS)
  ├─ 자식 프로세스 `hc connect` ── stdin/stdout 프레임 ──┐
  └─ herdr-app.sock (herdr-app do/ls/status 제어)       │
                                                herdr-core 데몬 (세션당 하나, 로컬 소켓)
                                                  ├─ holder 프로세스: PTY 소유, 출력 꼬리 보관
                                                  ├─ ghostty-vt 화면, OSC 7501 상태
                                                  ├─ 레이아웃 문서(spaces·tabs·splits) 보관
                                                  └─ 원격 머신마다 `ssh <host> hc connect` 연결
```

### GUI 프레임워크와 렌더링

- **GUI는 GPUI다.** Zed 편집기의 GPU UI 프레임워크를 `gpui-pre` 0.3.14로 고정해 쓴다([Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L18-L23), [gpui-pre 설명](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/vendor/gpui-pre/Cargo.toml#L24)). 플랫폼 계층은 `gpui-pre-macos`, `gpui-pre-windows`, `gpui-pre-linux`(Vulkan 필요)이고([Cargo.toml 플랫폼 의존성](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L57-L73), [README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L13)), 모두 vendor 사본에 "HERDR:" 표시 패치를 얹었다. 예를 들어 macOS에서는 쉬는 창이 vsync마다 깨지 않게 고쳤다([patch 목록](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L78-L99)).
- **시작 시 글꼴과 mod를 올리고 창 하나를 연다.** 번들 글꼴 등록 → mod 초기화 → core 연결 성공 시 메인 창, 실패 시 설치·설정 창 순이다([main.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/main.rs#L204-L256)).
- **터미널은 libghostty-vt로 해석하고 GPUI로 직접 칠한다.** 페인 하나가 core 터미널 하나를 보여 준다. core에서 바이트를 받아 libghostty-vt에 넣고, 프레임을 읽어 GPUI로 그리며, 키와 마우스 입력도 libghostty-vt로 인코딩해 돌려보낸다([terminal.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/terminal.rs#L1-L2), [vt.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/vt.rs#L1-L2)). 그리기는 셀 배경을 `paint_quad`로 칠하고 글자를 `shape_line`으로 모양 잡는 방식이며, 셀 경계를 장치 픽셀에 맞춰 이음매가 생기지 않게 한다([paint_grid](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/terminal.rs#L2758-L2820), [shape_line 호출](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/terminal.rs#L3034-L3035)). C 바인딩은 워크스페이스 crate `ghostty-sys`이며, vendor/ghostty를 Zig로 빌드하고 헤더에서 바인딩을 만든다([ghostty-sys Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/crates/ghostty-sys/Cargo.toml#L1-L8), [build.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/crates/ghostty-sys/build.rs#L1)).
- **터미널 밖의 UI는 JavaScript mod가 그린다.** mod는 `~/.config/herdr-app/mods` 아래 JavaScript 폴더이고, 앱이 `herdr-shell` 런타임으로 실시간 실행한다([mods.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/mods.rs#L1-L2)). `herdr-shell`은 QuickJS(JIT) 기반이며, 호스트(Rust)는 렌더링·레이아웃·텍스트 편집·시스템 기능을, 스크립트는 구성과 표현을 맡는다([herdr-shell lib.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/crates/herdr-shell/src/lib.rs#L1-L9), [herdr-shell features](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/crates/herdr-shell/Cargo.toml#L14-L27)). mod 코드는 `gpui-kit`·`gpui-base`·`herdr` 모듈을 가져와 GPUI 스타일 체인 API로 요소를 만든다(예: `h_flex().h(30).px(8).gap(7).rounded(7)`)([import](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L1-L3), [에이전트 행](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L199)).

### herdr-core와의 경계

core는 아무것도 그리지 않는다. 셸, 에이전트, 직접 만든 앱 어디서든 쓴다([herdr-core README](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/README.md#L1-L6)). 앱은 core를 Cargo 의존성으로 품지 않고, 설치된 `hc`를 찾아 쓰거나 core 자체 릴리스를 설치한다([core_bin.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/core_bin.rs#L1-L8)). 앱 설치 스크립트도 core가 없을 때만 따로 설치한다([install.sh](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/distribution/install.sh#L1-L10)).

| 어디에 | 무엇 | 근거 |
| --- | --- | --- |
| core | 데몬. 세션당 하나, 잠금 파일로 보호, 로컬 소켓(Windows는 named pipe) | [server.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/server.rs#L1-L2) |
| core | holder 프로세스가 모든 PTY를 소유하고 출력을 항상 읽는다. 터미널마다 약 1MB 꼬리를 보관해 core가 죽어도 화면을 다시 만들고, 죽은 core를 다시 띄운다 | [holder.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/holder.rs#L1-L4) |
| core | 터미널 기록(id·이름·라벨·수명)을 JSON으로 저장 | [terminals.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/terminals.rs#L1-L2) |
| core | 상태는 프로그램이 OSC 7501로 보고한 그대로 저장. 화면 글자를 보고 추측하지 않음 | [status.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/status.rs#L1-L3), [README](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/README.md#L151-L157) |
| core | 머신별 spaces·tabs·splits 레이아웃 문서(`doc.get`/`doc.set`) | [hc.rs USES](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L236-L239), [mirror.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/mirror.rs#L1-L42) |
| app | 레이아웃 JSON, mod, 테마, 글꼴, 키 설정 | [window.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/window.rs#L1-L5) |
| app | 화면마다 다른 포커스·줌(같은 머신에 붙은 화면끼리 구조와 터미널은 공유) | [herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L64-L71) |
| app | seen/done 규칙과 알림, 상태 롤업 | [model.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/model.rs#L1-L4) |

TUI와 비교하면, TUI는 서버가 화면(ratatui 버퍼)까지 그려 클라이언트에 보내는 쪽에서 출발했다([headless.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/headless.rs#L1-L15)). 앱은 처음부터 "core는 실행, 앱은 배치"로 나눴다. core는 상태를 감지하지 않고 프로그램의 보고만 받는다는 점도 TUI의 화면 매니페스트 감지와 다르다.

### 앱이 세션·데몬에 붙는 방식

1. **`hc connect`를 자식 프로세스로 띄운다.** 앱은 소켓에 직접 붙지 않고, `hc connect`의 stdin/stdout으로 `hello` 요청(`framed: true`)을 보낸다. 이 명령이 필요하면 core를 시작한다([Core::connect](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L357-L373)). 같은 프로토콜이 stdin/stdout으로 흐르므로 `ssh box hc connect`가 곧 원격 core다([API 문서](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/schema/README.md#L21-L29)).
2. **프레임 하나에 채널을 실어 다중화한다.** 프레임은 `[channel u32 LE][kind u8][len u32 LE][payload]`다. 채널 0은 JSON-RPC, 터미널 스트림은 각자 채널을 쓴다([hc.rs 머리 주석](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L1-L2), [encode·read_frame](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L318-L335), [wire.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/wire.rs#L1-L2)). 종류는 DATA·CREDIT·CLOSE·RESIZE·FOCUS·FACTS·AUTOMATIC_INPUT이다([hc.rs 상수](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L14-L22)). CREDIT은 "받는 쪽이 이만큼 소비했다"는 흐름 제어 신호다([wire.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/wire.rs#L10-L13)).
3. **연결할 때 호환성을 검사한다.** core의 `hello`에서 API 세대(generation), 버전, 메서드 목록을 받는다. 세대가 더 높으면 앱을, 버전이 최소 버전보다 낮거나 필요한 메서드가 없으면 core를 업데이트하라고 안내한다([check](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L236-L298)). 최소 버전은 `distribution/core-version` 파일 하나로 관리한다([core-version](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/distribution/core-version#L1)).
4. **터미널은 attach 스트림으로 받는다.** attach는 UI 스레드 밖에서 하고, core는 붙을 때 화면과 기록 전체를 다시 그려 준다([connect](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/terminal.rs#L449-L470)). 연결이 끊기면 `Stream::Lost`가 오는데, core는 다시 뜨고 프로그램은 살아 있으므로 나중에 다시 붙는다([Stream](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L24-L31)).
5. **원격 머신은 core끼리 잇는다.** 로컬 core가 추가된 머신마다 프레임 연결 하나를 열어 두고 `machine/…` 이름의 호출을 그쪽으로 보낸다([remote.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/remote.rs#L1-L4)). 그래서 앱은 로컬 core 하나에만 붙고, 원격 터미널은 `vps/t7` 같은 주소로 보인다([herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L55-L57)).
6. **앱 자신도 제어 소켓을 연다.** `herdr-app do <command>`, `ls`, `status`가 `herdr-app.sock`으로 한 줄 JSON을 주고받아 열린 창을 조작한다([control.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/control.rs#L1-L3)).

### 모바일

iPhone·iPad·Android 앱은 무료이고 소스는 공개되지 않았다. herdrdev 조직의 공개 저장소 5개(herdr, herdr-app, herdr-core, herdr-layout-examples, herdr-nix)에는 모바일 코드가 없다. 앱 ID는 iPhone `dev.herdr.herdr`, Google Play `dev.herdr.app`이며, 오픈소스 여부를 묻는 이슈에는 아직 관리자 답이 없다([herdr-app#1223](https://github.com/herdrdev/herdr-app/issues/1223), 이슈 기준). Android APK(1.0.3)를 열어 보면 UI는 Kotlin과 Jetpack Compose이고, 핵심 로직은 Rust 공유 라이브러리 `libherdr_kit.so`에 있으며 UniFFI 0.32로 Kotlin에 연결된다(APK 확인, Android 1.0.3). iOS도 같은 코어를 쓰는지는 확인하지 못했다.

- **연결:** "폰은 각 머신의 herdr-core와 SSH로 직접 말하고, Herdr 계정도 중간 서버도 없다." Herdr TUI는 자체 서버를 쓰므로 지원하지 않는다. space는 그 머신에서 Herdr 데스크톱 앱도 돌 때만 보인다([모바일 페이지](https://herdr.dev/mobile/), 공식 사이트 기준). 개인정보 페이지도 로그인·분석이 없고 터미널은 폰과 머신 사이로만 오간다고 밝힌다([개인정보 페이지](https://herdr.dev/privacy/), 공식 사이트 기준). core README는 `hc connect`가 SSH를 거쳐서도 프로토콜을 나른다고 적는다([herdr-core README](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/README.md#L159-L163)). 그래서 앱이 `ssh <host> hc connect`를 열고 프레임 프로토콜로 말한다고 본다(추정).
- **앱 내부 구성(APK 확인, Android 1.0.3):** SSH는 `russh` 0.64와 `ssh-key`로 하고, `ml-kem` 등 키 교환 crate가 함께 들어 있다. 받아쓰기는 `sherpa-onnx`와 `onnxruntime`으로 기기 안에서 돌며, 이 둘이 네이티브 라이브러리 용량 약 40 MB 중 26 MB를 차지한다. 코어 모듈 경로에는 `attach`, `herd`, `nav`, `protocol`, `screen`, `ssh`, `stt`, `demo`가 보인다. 테마 16종(iTerm2 Color Schemes)과 모노 글꼴 5종(JetBrains Mono, Geist Mono, IBM Plex Mono, Fira Code, Nerd Font Symbols)이 들어 있고, 실행 전에 Google Play 라이선스 확인(pairip)을 거친다.
- **머신 찾기:** 한 머신이 붙으면 SSH 설정의 호스트와 Tailscale 기기를 후보로 보여 준다. 집 밖에서는 Tailscale이나 VPN을 쓰고, Tailscale SSH는 키 없이 된다([모바일 페이지](https://herdr.dev/mobile/), 공식 사이트 기준). 키 인증이 되는데도 비밀번호를 묻는 문제, iOS 앱에 Tailscale 내장 요청이 이슈로 올라와 있다([#864](https://github.com/herdrdev/herdr-app/issues/864), [#1760](https://github.com/herdrdev/herdr-app/issues/1760), 이슈 기준).
- **Inbox:** 모든 머신의 에이전트를 "나에게 필요한 것" 순으로 정렬한다. 안 읽음은 파란 점이고, 오른쪽으로 밀면 고정·읽음, 왼쪽으로 밀면 Esc를 보낸다. 배너 알림은 앱이 열려 있을 때만 뜬다([모바일 페이지](https://herdr.dev/mobile/), 공식 사이트 기준). 상태 자체는 core가 OSC 7501 보고로 갖고 있는 값이다([status.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/status.rs#L1-L3)).
- **터미널:** 실제 터미널에 Esc·Ctrl·Tab·화살표 키 바(바꿀 수 있음)를 두고, 작성 상자는 한 번의 붙여넣기 뒤 Enter로 보낸다. 받아쓰기는 폰에 내려받은 음성 모델로 돈다. iPad와 폴더블에서는 사이드바와 터미널을 나란히 보여 주고, 데모 모드가 있다([모바일 페이지](https://herdr.dev/mobile/), 공식 사이트 기준).
- **화면 구성(데모 관찰, Android 1.0.9):** 하단 탭은 Inbox와 Spaces 둘이다. Inbox는 Pinned·Needs you·Done·Working·Idle 순으로 묶고, 행마다 프로젝트 이니셜 아바타·작업 제목·머신·상태·경과 시간을 보여 준다. 오른쪽으로 밀면 Pin, 왼쪽으로 밀면 Esc다. 터미널 헤더를 가로로 밀면 같은 탭의 다음 터미널로 넘어가고, 탭 개요는 pane 배치를 실시간 축소판으로 그린다. 키 바는 6키씩 3페이지(18키)이고 Enter·키보드·작성 버튼은 고정이다. 머신 추가는 주소·사용자·포트 세 칸이다. 받아쓰기는 Google 엔진 외에 Parakeet·Whisper 모델(153 MB~988 MB)을 내려받아 쓸 수 있다. 외관은 System·Dark·Light이고 터미널 테마도 함께 바뀐다(라이트 Catppuccin Latte, 다크 Ghostty Default). 알림 설정은 "Soon"으로 비활성이다.
- **터미널 크기:** 사이트는 "폰에서 보는 것은 컴퓨터의 크기를 바꾸지 않는다"고 한다([모바일 페이지](https://herdr.dev/mobile/), 공식 사이트 기준). 한편 데스크톱과 폰이 같은 터미널 크기를 두고 다툰다는 이슈가 열려 있다([herdr-app#1852](https://github.com/herdrdev/herdr-app/issues/1852), [herdr-core#69](https://github.com/herdrdev/herdr-core/issues/69), 이슈 기준).
- **운영 문제(이슈 기준):** 백그라운드에서 실시간 스트리밍을 계속해 배터리가 빨리 닳는다([#1127](https://github.com/herdrdev/herdr-app/issues/1127)). iOS 최소 버전은 26이다([herdr-core#238](https://github.com/herdrdev/herdr-core/issues/238)).
- **내 ADE에 주는 시사점:** 데몬 + 테일넷 위 모바일 앱 구성이라면 처음부터 백그라운드 진입 시 스트리밍 중지(상태 이벤트만 유지)와 보는 쪽(viewer)마다 터미널 크기를 다루는 규칙을 설계에 넣는다. 모바일 UI는 Flutter 대신 "Rust 코어 + UniFFI + 플랫폼 네이티브 UI"로 갈 수도 있고, herdr가 이 방식이 실제 제품으로 동작하는 사례다(04-gui-frameworks에서 비교).

### 주요 crate (herdr-app·herdr-core)

| crate | 용도 | 근거 |
| --- | --- | --- |
| `gpui-pre` 0.3.14 (+ `-platform`/`-macos`/`-windows`/`-linux`) | GPU UI 프레임워크(Zed 계열). vendor 패치본 | [Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L18-L23), [patch](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L78-L99) |
| `gpui-base` (vendor `gpui-kit`) | mod가 쓰는 기본 컴포넌트(`h_flex` 등) | [Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L23) |
| `herdr-shell` 0.7.1 (워크스페이스 crate) | JavaScript mod 런타임(QuickJS JIT) | [herdr-shell Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/crates/herdr-shell/Cargo.toml#L1-L27) |
| `ghostty-sys` (워크스페이스 crate) | libghostty-vt C 바인딩 | [Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L19), [ghostty-sys Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/crates/ghostty-sys/Cargo.toml#L4) |
| `notify`, `async-channel` | 설정·키·테마·레이아웃·mod 파일 변경 감시(OS 감시자 하나), 스레드 간 채널 | [Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L24-L39), [files.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/files.rs#L1-L5) |
| `objc2` (macOS), `uds_windows` (Windows) | Dock 등 AppKit 호출, Windows에서 제어 소켓 | [Cargo.toml](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/Cargo.toml#L63-L73) |
| core: `tokio`, `ghostty-vt`, `clap`, `schemars` | 데몬 비동기 런타임, 화면 해석, CLI, OpenRPC 스키마 | [herdr-core Cargo.toml](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/Cargo.toml#L12-L20) |

## 데몬과 클라이언트 구조

여기서부터 [주요 crate](#주요-crate)까지는 TUI(v0.9.5)의 구조다.

```
herdr (CLI)
  ├─ 서버 없음 → herdr server 데몬 기동(setsid, stdio=/dev/null)
  └─ herdr client ── herdr-client.sock (bincode 바이너리) ──┐
스크립트·에이전트·CLI ── herdr.sock (NDJSON API) ───────────┤
                                                      herdr server
                                                      ├─ AppState(순수 데이터)
                                                      ├─ 페인마다 PTY I/O 스레드
                                                      ├─ 페인마다 감지 tokio 태스크
                                                      └─ session.json 저장
```

실행 흐름은 다음과 같다. 사용자가 `herdr`를 실행하면 클라이언트 소켓에 서버가 떠 있는지 확인하고, 없으면 같은 바이너리를 `herdr server`로 백그라운드 데몬으로 띄워 최대 15초 기다린 뒤 붙는다([autodetect.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/autodetect.rs#L1-L26)). `herdr server`와 숨은 `herdr client` 하위 명령이 각각 진입점이다([main.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/main.rs#L569-L578)). `ctrl+b q`로 클라이언트만 떼고, `herdr`를 다시 실행하면 다시 붙는다([README](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/README.md#L50-L56)).

- **서버가 런타임을 모두 소유한다.** 서버는 raw 모드나 stdin 없이 돌고, 소켓 두 개(`herdr.sock` JSON API, `herdr-client.sock` 바이너리 프로토콜)를 연다. 메모리 안의 ratatui 버퍼에 그린 뒤 붙은 클라이언트에 프레임을 보내고, 클라이언트가 떨어져도 계속 돈다([headless.rs 머리 주석](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/headless.rs#L1-L15)).
- **데몬은 같은 바이너리를 다시 실행해 만든다.** `current_exe()`에 `server` 인자를 붙이고 stdio를 `/dev/null`로 돌리며, 플랫폼별로 분리(setsid 등)한다([spawn_server_daemon](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/autodetect.rs#L194-L251)). 소켓 연결이 되는지로 서버가 살아 있는지 판단하고, 죽은 소켓 파일은 `ConnectionRefused`로 가려낸다([is_server_listening](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/autodetect.rs#L36-L80)).
- **클라이언트는 얇다.** 터미널 크기를 보내고, 받은 프레임을 이전 프레임과 비교해 그리며, 입력과 리사이즈를 서버로 보낸다([client/mod.rs 머리 주석](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/client/mod.rs#L1-L13)).
- **"client-owned shell" 방향으로 옮겨 가는 중이다.** 사이드바 같은 화면 틀(shell)은 클라이언트가 서버의 스냅샷(`ClientShellSnapshot`)을 받아 직접 그리고, 페인 화면(surface)만 서버가 보낸다. 이 경로는 별도의 안정 계약(endpoint generation 1, `shell.snapshot.v1`·`shell.surface.v1` 등)으로 관리하며, 새 필드는 optional이어야 한다([endpoint.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/protocol/endpoint.rs#L1-L33)). 프로젝트 규칙도 "공유 런타임 사실은 서버·JSON API에, 사이드바 배치·색·선택 같은 표현 상태는 클라이언트에" 두라고 한다([herdr AGENTS.md](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/AGENTS.md#L66-L80)).
- **여러 클라이언트가 동시에 붙을 수 있다.** 클라이언트마다 다른 워크스페이스·탭을 볼 수 있고, 같은 탭을 보면 마지막으로 조작한 클라이언트가 페인 크기를 정한다([개념 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/concepts.mdx#L67-L81)).
- **원격은 SSH 위의 얇은 클라이언트다.** `--remote <target>`은 SSH 명령의 stdio로 원격 서버에 붙는다([remote/attach.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/remote/attach.rs#L1)). 원격용 렌더 방식으로 의미 프레임(`SemanticFrame`) 대신 이미 diff한 ANSI 바이트(`TerminalAnsi`)를 고를 수 있다([RenderEncoding](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/protocol/wire.rs#L41-L48)).
- **설계 원칙.** `AppState`는 PTY·async 없이 테스트할 수 있는 순수 데이터이고, render는 `&AppState`만 받아 그리기만 한다([herdr AGENTS.md](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/AGENTS.md#L30-L34)).

## PTY와 세션 영속

### PTY

- **PTY 생성은 `portable-pty`로 한다.** `openpty` 후 slave에서 명령을 띄우고, master fd를 `CLOEXEC`로 복제해 넘긴다([backend/unix.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/pty/backend/unix.rs#L12-L42)). `portable-pty`는 0.9.0으로 고정하고 vendor 패치본을 쓴다([Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L56-L57)).
- **페인마다 I/O 액터 스레드 하나를 둔다.** fd를 non-blocking으로 바꾸고 wake pipe를 만든 뒤 `herdr-pty-<id>` 이름의 OS 스레드에서 poll 루프를 돈다. 쓰기는 큐에 쌓고, 핸들에서 wake로 깨운다([PtyIoActor::spawn](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/pty/actor/unix.rs#L379-L439), [상수와 상태](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/pty/actor/unix.rs#L15-L27)).
- **터미널 에뮬레이션은 vendored `libghostty-vt`다.** 워크스페이스 crate `ghostty-vt`가 이를 바인딩한다([ghostty-vt Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/crates/ghostty-vt/Cargo.toml#L1-L8)). 데스크톱 앱과 core도 같은 libghostty-vt를 쓴다.

### 세션 영속 (detach/reattach와 재시작)

| 상황 | 프로세스 | 레이아웃 | 최근 화면 | 에이전트 대화 |
| --- | --- | --- | --- | --- |
| detach 후 reattach | 계속 돎 | 그대로 | 살아 있는 터미널에서 | 이어짐 |
| 서버 재시작 | 사라짐 | `session.json`에서 복원 | pane history를 켰을 때만 | 네이티브 세션 복원 지원 에이전트만 |
| `update --handoff` | 가능하면 유지 | 그대로 | 성공 시 그대로 | 성공 시 이어짐 |

근거: [session-state 문서 표](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/session-state.mdx#L8-L15).

- **detach/reattach는 "서버가 죽지 않는다"로 끝난다.** 프로세스가 서버 안에서 계속 돌기 때문에 별도 직렬화가 필요 없다. 가장 강한 영속 경로다([session-state 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/session-state.mdx#L17-L27)).
- **재시작 대비 스냅샷은 레이아웃만 담는다.** `SessionSnapshot`(버전 3)은 워크스페이스·탭·레이아웃·포커스·사이드바 폭을 담고([snapshot.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/persist/snapshot.rs#L11-L97)), 페인마다 cwd와 에이전트 세션 정보를 `PaneSnapshot`에 담는다([PaneSnapshot](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/persist/snapshot.rs#L99-L114)). 이를 `session.json`에 저장하고, 화면 기록은 `session-history.json`에 따로 둔다([persist.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/persist.rs#L1-L5)). 저장은 autosave·페인 종료·셧다운이 `SessionWriter` 하나를 함께 쓴다([writer.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/persist/writer.rs#L8-L20)).
- **복구용 사본을 둔다.** 읽기에 실패한 `session.json` 원본을 `session-backups/`에 보존하고, `session-snapshots/`에 레이아웃 스냅샷을 최대 48개, 15분에 한 번까지 남긴다([session-state 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/session-state.mdx#L39-L56)).
- **pane history는 기본으로 꺼져 있다.** 출력에 비밀값이 섞일 수 있어서다. 켜더라도 저장한 레이아웃과 정확히 같을 때만 다시 그린다([session-state 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/session-state.mdx#L58-L71)).
- **라이브 handoff는 fd 전달이다.** 업데이트할 때 기존 서버가 PTY master fd들을 `SCM_RIGHTS`로 새 서버에 64개씩 나눠 넘긴다([handoff.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/handoff.rs#L19-L29)). 앱 쪽 core는 PTY를 holder 프로세스에 따로 두어 core를 바꿔도 터미널이 그대로 남는다([holder.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/holder.rs#L1-L4)).
- **세션은 이름으로 나눈다.** `herdr session attach <name>`은 소켓·페인·저장 상태가 완전히 분리된 네임스페이스를 연다([session.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/session.rs#L10-L16), [개념 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/concepts.mdx#L53-L65)).

## 소켓 API

소켓은 용도가 다른 두 개다.

| 소켓 | 형식 | 용도 |
| --- | --- | --- |
| `herdr.sock` | 줄 단위 JSON(NDJSON), Unix 소켓 / Windows named pipe | 스크립트·에이전트·CLI의 공개 제어 API |
| `herdr-client.sock` | `[u32 LE 길이][bincode]` 프레임 | TUI 클라이언트 전용 비공개 프로토콜 |

- **공개 API는 NDJSON 요청/응답이다.** 한 줄에 요청 하나(`{"id","method","params"}`)를 보내고 같은 `id`로 응답을 받는다([socket-api 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx#L608-L630)). 서버는 첫 줄을 읽어 `Request`로 파싱하고, 실패해도 가능하면 `id`를 살려 오류를 돌려준다([handle_connection_with_stop](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/api/server.rs#L328-L380)). 소켓 권한은 `0o600`이다([api/server.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/api/server.rs#L29-L35)).
- **메서드는 `점.구분` 이름의 serde enum 하나다.** `ping`, `server.stop`, `workspace.create`, `pane.report_agent` 같은 이름을 `Method` enum의 `#[serde(rename)]`으로 정의한다([schema.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/api/schema.rs#L47-L77)). `schemars`로 JSON Schema를 만들어 `herdr api schema --json`으로 내보낸다([socket-api 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx#L20-L34)).
- **할 수 있는 일.** 워크스페이스·탭·페인 생성·조회·포커스·분할·읽기·입력, 에이전트 prompt·wait, 에이전트 상태 보고, 이벤트 구독, 서버 정지·설정 재적재([socket-api 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx#L36-L47)).
- **이벤트 구독은 연결을 열어 둔다.** `events.subscribe`의 첫 응답이 수락이고, 이후 줄마다 이벤트를 밀어 준다. 이벤트 기록은 영속하지 않으며, 구독자가 뒤처지면 `events_lost`를 보내고 연결을 닫는다([socket-api 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx#L773-L800)).
- **소켓 경로.** 기본은 `~/.config/herdr/herdr.sock`이고 이름 있는 세션은 `sessions/<name>/herdr.sock`이다. 우선순위는 `--session` → `HERDR_SOCKET_PATH` → `HERDR_SESSION` → 기본값이다([socket-api 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx#L632-L650)). 클라이언트 소켓은 API 소켓 이름에 `-client`를 붙여 만든다([socket_paths.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/socket_paths.rs#L14-L58)).
- **비공개 바이너리 프로토콜.** 길이 접두사 + bincode이고, 기본 최대 프레임은 2MB이며 버전(`PROTOCOL_VERSION = 22`)으로 호환성을 확인한다([wire.rs 상수](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/protocol/wire.rs#L15-L35), [write_message·read_message](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/protocol/wire.rs#L1646-L1700)). 클라이언트→서버는 `TerminalHello`·`Input`·`Resize` 등, 서버→클라이언트는 `Welcome`·`Terminal`·`ServerShutdown`·`Notify` 등이다([ClientMessage](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/protocol/wire.rs#L464-L500), [ServerMessage](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/protocol/wire.rs#L1384-L1420)).

앱 쪽 core는 공개 소켓 하나로 두 역할을 한다. 줄 단위 JSON-RPC(plain mode)로 시작하고, `hello`에 `{"framed": true}`를 보내면 같은 연결이 프레임 모드로 바뀌어 터미널 스트림을 싣는다([API 문서](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/schema/README.md#L21-L45), [프레임 종류 표](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/schema/README.md#L47-L62)).

## 에이전트 상태 감지

TUI는 상태 신호 세 가지를 조합한다. 포그라운드 프로세스, 화면 매니페스트, 선택적 통합(훅)이다([개념 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/concepts.mdx#L37-L39)). 앱 쪽 core는 이와 달리 프로그램이 OSC 7501로 보고한 상태만 쓴다([herdr-core README](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/README.md#L151-L157)).

1. **어떤 에이전트인지: 프로세스 이름.** 페인 셸의 포그라운드 프로세스 그룹을 보고 프로세스 이름으로 에이전트 종류(Claude, Codex, Gemini, Cursor 등 24종)를 식별한다([Agent enum](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/detect/mod.rs#L41-L96), [identify_agent_process_in_job](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/detect/mod.rs#L243-L289)). OS별 프로세스 조회는 `platform` 모듈이 맡는다([foreground_job](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/detect/mod.rs#L352-L379)).
2. **무슨 상태인지: 화면 매니페스트.** 에이전트마다 TOML 매니페스트가 있다. 각 규칙은 `state`, `priority`, `region`(예: `bottom_non_empty_lines(12)`, `osc_title`), 정규식·포함 문자열·`any`/`not` 조건으로 이루어진다. Claude는 OSC 타이틀의 스피너 글자나 하단의 `esc to interrupt` 줄로 working을 판정한다([claude.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/detect/manifests/claude.toml#L1-L33)). 맞은 규칙 가운데 priority가 가장 높은 것을 고른다([evaluate_loaded_manifest](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/detect/manifest.rs#L431-L470)). 입력은 화면 텍스트와 OSC 타이틀·진행률이다([detect_agent_with_osc](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/detect/mod.rs#L304-L328)).
3. **에이전트가 직접 알림: 통합.** 훅이나 플러그인이 `pane.report_agent`로 `working`/`blocked` 등을 보고한다([socket-api 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx#L656-L677)). pi·opencode·kimi 등 일부 공식 통합은 상태 전체에 대한 권한을 갖는다([full_lifecycle_hook_authority](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/detect/mod.rs#L330-L350)).

구현 방식은 다음과 같다.

- **페인마다 tokio 감지 태스크가 주기적으로 돈다.** 미식별 500ms, 식별 후 300ms 간격이다([pane.rs 감지 태스크](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/pane.rs#L2844-L2898)). 프로세스 재확인은 식별 후 5초 간격이고, 시작 직후 8초 동안은 더 자주 본다([상수](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/pane.rs#L413-L420)).
- **working의 주 근거는 PTY 출력 활동이다.** 화면에 working 표시가 보이는지는 진단용 보조 정보다([AgentDetection](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/detect/mod.rs#L22-L39)).
- **감지는 파서·뷰포트와 분리한다.** 감지기는 화면 스냅샷만 읽는다. 사용자가 스크롤할 수 있는 뷰포트가 아니라 버퍼 하단을 보며, 규칙은 실제 화면 증거로 AND/OR 조건을 짜서 만든다([herdr AGENTS.md](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/AGENTS.md#L34-L35)).

## 주요 crate

TUI(v0.9.5)의 crate다. 앱·core의 crate는 [위 표](#주요-crate-herdr-appherdr-core)에 있다.

| crate | 용도 | 근거 |
| --- | --- | --- |
| `ratatui` 0.30 | TUI 렌더링. 서버는 메모리 버퍼에, 클라이언트는 터미널에 그림 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L41) |
| `crossterm` 0.29 | 터미널 raw 모드·입력·마우스 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L34) |
| `portable-pty` 0.9.0 (vendor 패치) | PTY 생성과 자식 프로세스 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L39), [patch](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L56-L57) |
| `ghostty-vt` (워크스페이스 crate) | vendored `libghostty-vt` 바인딩, 터미널 에뮬레이션 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L28) |
| `interprocess` 2.4 | Unix 소켓·Windows named pipe를 감싼 로컬 소켓 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L36) |
| `tokio` 1 | 비동기 런타임(감지 태스크, 채널, 신호) | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L48) |
| `bincode` 2 | 클라이언트 바이너리 프로토콜 직렬화 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L30) |
| `serde_json`, `schemars` | NDJSON API와 JSON Schema 생성 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L45-L54) |
| `regex`, `toml` | 감지 매니페스트 규칙, 설정 파일 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L42-L49) |
| `zbus` (Linux) | logind 종료 지연으로 셧다운 전 저장 | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L59-L62) |
| `windows`, `windows-sys` (Windows) | 알림, 콘솔, Job Object 등 OS API | [Cargo.toml](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/Cargo.toml#L64-L70) |

## 내 ADE에 가져올 것

### 미감

| 항목 | 내 ADE에서의 형태 | 근거 |
| --- | --- | --- |
| 사이드바 2단(spaces 위, agents 아래) | 왼쪽 268px 사이드바를 프로젝트 목록과 전체 에이전트 목록으로 나누고, 44px 레일로 접을 수 있게 함 | [main.json 사이드바](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/layouts/main.json#L217-L296) |
| 상태는 색과 모양을 함께 | blocked는 "Needs you" 배지, working은 스피너, done은 채운 점, idle은 빈 원 | [mark()](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L60-L68) |
| done = "끝났고 아직 안 봄" | 상태 모델에 seen 플래그를 두고, 보면 지움. 보고 있지 않을 때 끝난 것만 알림 | [set_word·alert](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/model.rs#L530-L563) |
| 상태 우선순위 롤업 | 묶음·정렬 모두 blocked > done > working > idle, 묶음 제목은 "Needs you / Done / Working / Idle" | [agents.js](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L5-L7) |
| 팔레트 하나에서 파생하는 테마 | 터미널 팔레트만 정하면 chrome·hover·border를 계산. 데스크톱·모바일이 같은 계산식을 공유 | [resolve()](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L300-L364) |
| 반투명 상호작용 색 | hover·selected·border를 흰색(라이트는 검정) 알파로 두어 어느 배경에서도 같은 무게 | [resolve()](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L311-L325) |
| 글꼴 번들 | UI는 Geist 13px, 터미널은 JetBrains Mono 14px. 바이너리에 넣어 플랫폼마다 같게 | [BUNDLED_FONTS](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/settings.rs#L1010-L1018) |
| 30px 행과 흐린 위계 | 행 높이 30, 반지름 7, 경과 시간 11.5px 흐린 색, 포커스 행만 배경 | [에이전트 행](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/defaults/mods/sheet-side/agents.js#L193-L232) |
| 모바일 Inbox(상태별 섹션) | 폰 앱 첫 화면을 Needs you / Done / Working / Idle 섹션 목록으로 구성 | [모바일 페이지](https://herdr.dev/mobile/) (공식 사이트 기준), 섹션 구분은 [Inbox 이미지](https://herdr.dev/mobile/inbox.webp)와 데모 모드에서 확인(데모 관찰, Android 1.0.9) |
| 모바일 조작 조합 | 상태별 Inbox, 두 방향 스와이프(Pin·Esc), 페이지로 넘기는 키 바와 고정 Enter·작성 버튼, pane 지도 축소판을 모바일 기준안으로 삼음 | 데모 관찰, Android 1.0.9 |

### 참고할 구현 패턴

| 패턴 | 내 ADE에서의 형태 | 근거 |
| --- | --- | --- |
| 데몬은 그리지 않고 GUI는 데몬을 품지 않음 | 데몬 바이너리와 데스크톱·모바일 앱을 따로 배포하고, 앱은 설치된 데몬을 찾거나 설치를 돕기만 함 | [herdr-core README](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/README.md#L1-L6), [core_bin.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/core_bin.rs#L1-L8) |
| stdin/stdout 프레임 연결 | 앱이 `ade connect`를 자식으로 띄워 붙으면 로컬·SSH·WSL이 같은 코드 경로가 됨 | [Core::connect](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L357-L373), [API 문서](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/schema/README.md#L21-L29) |
| 채널 다중화 + 크레딧 흐름 제어 | 한 연결에 채널 0 JSON-RPC와 터미널 스트림들을 싣고, 느린 클라이언트는 CREDIT으로 조절 | [hc.rs 상수](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L14-L22), [wire.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/wire.rs#L1-L13) |
| 세대 + 최소 버전 + 메서드 목록 검사 | 모바일·데스크톱이 연결 시 `hello`로 호환성을 판단하고 어느 쪽을 업데이트할지 안내 | [check](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/hc.rs#L236-L298) |
| PTY 소유 프로세스 분리 | PTY를 별도 holder 프로세스에 두어 데몬이 죽거나 업데이트돼도 터미널이 살아 있음 | [holder.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/holder.rs#L1-L4) |
| 구조는 데몬, 포커스는 화면 | space·tab·split 배치는 데몬에 문서로 두고 여러 화면이 공유, 포커스·줌은 화면마다 | [mirror.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/src/mirror.rs#L1-L42), [herdr-app README](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/README.md#L64-L71) |
| 상태는 프로그램이 보고 | OSC 7501 같은 명시적 보고를 1순위로, 화면 추측은 보조로 | [status.rs](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/crates/herdr-core/src/status.rs#L1-L3) |
| UI 부품을 스크립트로 | 사이드바·패널을 스크립트로 그리면 앱 재빌드 없이 디자인을 바꿀 수 있음. 비용은 JS 런타임 | [herdr-shell lib.rs](https://github.com/herdrdev/herdr-app/blob/4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e/crates/herdr-shell/src/lib.rs#L1-L9) |
| 런타임 사실과 화면 상태의 경계 | 에이전트 상태·메타데이터는 데몬 API로만, 색·선택·배치는 각 클라이언트(데스크톱·모바일)에 | [herdr AGENTS.md](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/AGENTS.md#L66-L80) |
| serde enum 메서드 + 스키마 | 메서드를 `점.구분` 이름으로 정의하고 스키마(OpenRPC/JSON Schema)를 만들어 모바일 클라이언트 코드 생성에 씀 | [schema.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/api/schema.rs#L47-L77), [API 문서](https://github.com/herdrdev/herdr-core/blob/d21484342a1431b018f41e753b328ad049983649/schema/README.md#L1-L19) |
| 영속은 "데몬 생존" + 레이아웃 스냅샷 | 1차 영속은 데몬이 살아 있는 것. 재시작 대비로 레이아웃·cwd·에이전트 세션 참조만 JSON으로 저장 | [session-state 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/session-state.mdx#L8-L15), [스냅샷 내용](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/session-state.mdx#L56), [PaneSnapshot](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/persist/snapshot.rs#L99-L114) |
| 상태 변화 이벤트 구독 | 모바일 푸시와 알림을 상태 변화 구독 스트림 위에 만듦 | [socket-api 문서](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/docs/next/website/src/content/docs/socket-api.mdx#L773-L800) |
| 로컬 소켓 권한 0600 | 데몬 소켓을 소유자 전용으로 두고, 원격은 별도 인증 계층으로 | [socket_paths.rs](https://github.com/herdrdev/herdr/blob/2ecf19a92fc3a7fff75b6ce3655ef04f4625ec01/src/server/socket_paths.rs#L11-L12) |
