## cluster A — herdr-app 데스크톱 메인 창 UI 세부 (v0.1.20, `4db83ff8e282aa4fb2fbfb35b7b3b9b302dd525e`)

모든 인용은 herdr-app 저장소 기준 상대 경로다. 숫자 단위는 논리 px(앱 zoom 배율 적용 전)다.

### 0. 기존 요약 확인과 정정
- 사이드바 268px·46px 상단·spaces/agents 각 `weight: 1`(min 90)·32px 푸터 확인: `defaults/layouts/main.json#L218-L295`.
- **정정:** rail 폭은 44px 고정이 아니다. macOS는 76, 그 외는 44다(신호등 버튼 자리): `defaults/mods/sheet-side/sidebar.js#L6`. 160px 미만이면 "narrow"(rail 표현): `defaults/mods/sheet-side/sidebar.js#L5`. 레이아웃의 min/max는 44/480: `defaults/layouts/main.json#L224-L225`.
- 사이드바 버튼의 동작 옵션은 `rail`(기본)과 `hide` 두 가지다: `defaults/layouts/main.json#L157-L172`. hide 모드에서는 왼쪽 8px 여백 노드가 대신 보인다: `defaults/mods/sheet-side/sidebar.js#L10-L14`, `defaults/layouts/main.json#L318-L326`.
- titlebar는 `none`(앱이 직접 그림), 신호등 위치는 `[12,16]`, 터미널 패딩은 `[6,18]`: `defaults/layouts/main.json#L207-L216`.

### 1. 탭 바 (`sheet-tabs`)
- 탭 행 블록 높이는 46px이고 창 드래그 영역이다: `defaults/layouts/main.json#L302-L312`. 탭 자체 높이 `TAB_HEIGHT = 35`이며 행 아래쪽에 붙는다(`items_end`): `defaults/mods/sheet-tabs/main.js#L9`, `#L266-L269`.
- 탭 아이템 구성: 프로그램 아이콘 14px(비활성 opacity 0.6) → 이름(max_w 170, truncate) → 줌 아이콘 12px(accent) → 상태(working=12px 스피너 900ms 회전, blocked/done=6px 점) → 닫기 12px(**활성 탭에만**): `defaults/mods/sheet-tabs/main.js#L211-L231`.
- 탭 스타일: px 13, gap 7, 위쪽 모서리 9px 둥금, 글자 12.5. 활성 탭은 `background` 색(=시트 색), `font_medium`, `foreground`. 비활성 탭은 `muted`, hover 시 `hover` 배경: `defaults/mods/sheet-tabs/main.js#L209-L215`.
- 활성 탭 양옆에 9px "foot" SVG를 달아 시트와 이어 보이게 한다(px 9 여백): `defaults/mods/sheet-tabs/main.js#L203`, `#L232-L238`. 단일 전체화면 프로그램이 배경을 칠하면 활성 탭도 그 색을 따른다: `#L197-L202`.
- 탭 이름 규칙: 사용자가 붙인 이름 우선. 아니면 에이전트의 live title, 없으면 프로그램 이름, 그것도 없으면 "Terminal": `defaults/mods/sheet-tabs/main.js#L13-L22`. 더블클릭은 이름 바꾸기, 우클릭은 메뉴(popup 200px), 드래그는 순서 변경: `#L216-L222`.
- 새 탭 버튼: 28px, 6px 둥금, plus 15px, 툴팁 "New tab". 누르면 `new-menu` popup(250×512)을 연다: `defaults/mods/sheet-tabs/main.js#L194-L196`, `#L271-L272`.
- 새 탭 메뉴: 행 높이 31, "Terminal" → 소제목 "Start an agent" → 에이전트 목록 → 구분선 → "New space", "New worktree…", "Open worktree…": `defaults/mods/new-menu/main.js#L78-L81`, `#L98-L107`.
- 오른쪽 끝에 패널 토글 "Files"와 "Changes"가 있다(높이 28, px 9, 7px 둥금, 아이콘 14px + 라벨 12.5, 켜지면 `selected` 배경). 폭이 부족하면 아이콘만 남기고, 더 부족하면 숨긴다: `defaults/mods/sheet-tabs/main.js#L186-L190`, `#L242-L249`, `#L274-L276`.
- Windows·Linux 캡션 버튼(최소화/최대화/닫기)도 탭 행 오른쪽 끝에 그린다(Windows 28px 사각, 그 외 22px 원형): `defaults/mods/sheet-tabs/main.js#L250-L251`, `#L277-L280`.
- 사이드바가 숨겨지면 탭 행 왼쪽에 "Show sidebar" 버튼(28px)이 생긴다: `defaults/mods/sheet-tabs/main.js#L261-L265`.
- 휠·트랙패드로 탭 전환(한 노치에 한 탭): `defaults/mods/sheet-tabs/main.js#L109-L126`.

### 2. 시트·Pane·Files/Changes 패널
- 시트는 `background` 색, 11px 둥금, 오른쪽 8px·아래쪽 8px 여백: `defaults/layouts/main.json#L327-L339`, `#L420-L437`.
- pane 기본값: gap 1, 포커스 테두리 1px `accent`, 비포커스 veil 0.15, pane 헤더 32px: `defaults/layouts/main.json#L346-L367`.
- pane 헤더(`sheet-pane`): px 14, gap 8, 글자 12.5. 아이콘 14 → 이름(`font_medium`, max_w 260) → [Zoomed · N panes 칩 20px, 글자 11] → `~/cwd · branch`(dim) → 상태(스피너 12, "Needs you" 칩 18px 글자 10.5 semibold `blocked`+알파 26, done 7px 점). hover하면 split-right·split-down·zoom·close 아이콘(14px)이 보인다: `defaults/mods/sheet-pane/main.js#L66-L92`.
- Files/Changes 패널: 기본 **숨김**, 폭 368(min 280, max 900), 둘 중 하나를 보여주는 stack(기본 `files`): `defaults/layouts/main.json#L371-L413`. 열림 상태는 space마다 저장된다: `defaults/mods/sheet-tabs/main.js#L44-L63`, `#L130-L150`.
- 패널 빈 상태 문구: Files는 "Loading files…" / "No files" / "No folder"(`defaults/mods/files/main.js#L284`), Changes는 "Loading changes…" / "No uncommitted changes" / "No folder"(`defaults/mods/changes/main.js#L322`).

### 3. 사이드바 상단·푸터
- 상단(expanded, macOS 신호등 있음): 오른쪽에 접기 버튼(26px, 7px 둥금, 아이콘 15)만 둔다. 검색 필드는 spaces 목록 맨 위로 내려간다: `defaults/mods/sheet-side/main.js#L50-L53`, `#L102`, `#L116`.
- 상단(신호등 없음): 검색 필드 "Search or run"(높이 28, 앱 로고 16px, 글자 12.5, 단축키 힌트 11, 사이드바 폭 210 이상일 때만 표시) + 접기 버튼: `defaults/mods/sheet-side/main.js#L29-L37`, `#L53`. 누르면 `app.palette`가 열린다.
- 상단(rail): macOS에서 titlebar가 `none`이면 비운다. 그 외에는 가운데에 펼치기 버튼을 둔다: `defaults/mods/sheet-side/main.js#L44-L48`. rail의 agents 목록 아래에는 "»" 펼치기 버튼(높이 28)이 있다: `#L143-L145`.
- 푸터(expanded): 위쪽 1px `border` 구분선. 왼쪽은 머신 선택(높이 28, monitor/server 아이콘 15 + "This computer" 또는 머신 이름 + chevron 13, 글자 12.5 `muted`), 오른쪽은 Settings 버튼(26px)이다. 앱 업데이트가 준비되면 Settings에 5px `accent` 점이 붙는다: `defaults/mods/sheet-side/main.js#L71-L88`. 머신 메뉴는 popup 220×320이다(`#L74-L75`). 메뉴 항목은 머신 목록, "Add machine", "Manage machines"(`defaults/mods/sheet-side/menus.js#L99-L107`).
- 푸터(rail): 머신 아이콘과 Settings 아이콘 두 개만 둔다(각 폭 22): `defaults/mods/sheet-side/main.js#L78-L80`.

### 4. Spaces 목록
- 머리글 "Spaces": 높이 30, 글자 11.5 `font_medium` `dim`, 오른쪽에 "New space" + 버튼: `defaults/mods/sheet-side/main.js#L66-L69`, `#L117-L119`. 목록 글자 기본값은 13: `#L112`.
- space 행: 높이 30(worktree 행 28), px 8, 7px 둥금, gap 9. 활성 행은 `selected` 배경과 `foreground` 이름, 비활성 행은 `muted` 이름. 마크 → 이름(min 48, truncate) → 오른쪽 정렬 git 꼬리: `defaults/mods/sheet-side/spaces.js#L526-L581`.
- 마크 `color` 모드(기본): 9px 사각(3px 둥금) 색칩, 이모지 이름이면 13px 이모지. `letter` 모드: 18px 사각(5px 둥금)에 첫 글자 10.5 bold 흰색: `defaults/mods/sheet-side/spaces.js#L576-L578`, `#L78-L82`.
- 색 팔레트는 6개다. 순서대로 ansi6 Cyan, ansi3 Yellow, ansi4 Blue, ansi5 Magenta, ansi2 Green, ansi1 Red이고 기본값은 Cyan이다. letter 모드에서는 진한 고정색(`#1b8a7e`, `#c8653a`, `#3f74d9`, `#7461e0`, `#2f8f55`, `#c24f84`)을 쓴다: `defaults/mods/sheet-side/spaces.js#L62-L72`. 새 space에는 가장 적게 쓰인 색을 자동 배정한다: `#L620-L630`.
- worktree 행: 22px 들여쓰기 + branch 아이콘 13: `defaults/mods/sheet-side/spaces.js#L575`.
- git 꼬리(글자 11.5 `dim`): `repo · branch`(max_w 110) `↑N ↓N`. 이름과 같은 값, master, main은 생략한다: `defaults/mods/sheet-side/spaces.js#L497-L524`.
- **상태 롤업:** 펼친 목록에는 없다. 주석에 "Agent state lives in the agents list, not here"라고 적혀 있다: `defaults/mods/sheet-side/spaces.js#L1-L4`. rail(compact)에서만 셀 오른쪽에 10px 글리프를 단다. blocked/done이면 "●", 그 외는 "·"이고 색은 상태 토큰이다: `#L92-L99`, `#L585-L604`. rail 셀은 32×26, 6px 둥금, 색칩 12px(비활성 opacity 0.75): `#L33`, `#L588-L602`.
- 머신 그룹 헤더(원격 머신이 하나라도 있을 때): 높이 26, 글자 11, 아이콘 13 + 이름 + 상태 + "+" + 6px 연결 점(ansi2/dim) + 접기 chevron. 빈 그룹에는 "New space there", 로딩 중이면 "Loading…": `defaults/mods/sheet-side/spaces.js#L428-L478`.
- 드래그 순서 변경: 놓을 위치에 2px `accent` 선, 끄는 행은 opacity 0.5: `defaults/mods/sheet-side/spaces.js#L538-L545`.
- 우클릭 메뉴(행 31, 글자 12.8): Rename / New worktree / Open worktree / (Remove worktree) / Color(33px 스와치 줄) / Close: `defaults/mods/sheet-side/menus.js#L125-L129`, `#L142`, `#L165`, `#L179`.

### 5. Agents 목록
- 머리글: "Agents" + 개수(dim, opacity 0.8). space별 묶기 모드에서는 "N need(s) you"(`blocked`)를 덧붙인다. 오른쪽에 정렬 버튼(layers/clock): `defaults/mods/sheet-side/main.js#L58-L64`, `#L131-L137`. 정렬 메뉴 항목은 "Priority"와 "Grouped by space"(`defaults/mods/agents/main.js#L63-L64`)이며, `agents.sort`가 `grouped`일 때만 space별로 묶는다(기본 Priority): `defaults/mods/sheet-side/agents.js#L8`.
- 빈 상태: "Agents show up here once they report their status." (글자 12, line-height 18, `dim`). 툴팁은 "Older versions and agents inside tmux may not report it.": `defaults/mods/sheet-side/main.js#L138-L140`.
- 섹션 헤더: 높이 26, mt 4, 글자 11.5 medium, 색은 상태 토큰(Idle은 `muted`). 이어서 개수와 chevron 13이 온다. Idle 섹션은 기본으로 접혀 있다(`idle.open`). 고정한 항목은 맨 위 "Pinned" 그룹에 모인다: `defaults/mods/sheet-side/agents.js#L300-L326`, `#L83`.
- 에이전트 행: 높이 30, px 8, gap 7, 7px 둥금, 포커스된 행은 `selected` 배경. 앱 아이콘 15 → 제목(max_w 200, idle이면 `muted`) → [Priority 모드면 `· detail`(dim)] → [원격이면 머신명 10px] → [helper 접기: chevron 11 + 개수 11.5] → 경과 시간(11.5 dim; hover하면 pin 아이콘 13으로 바뀜) → 상태 마크: `defaults/mods/sheet-side/agents.js#L187-L233`. 툴팁은 `space · detail · machine`: `#L202`.
- 경과 시간 형식은 `<1m`, `Nm`, `Nh`, `Nd`이다. 기준은 상태가 마지막으로 바뀐 시각이고 30초마다 다시 그린다: `defaults/mods/sheet-side/agents.js#L45-L51`, `#L92`, `#L162-L169`.
- 상태 마크: blocked는 18px 칩(`blocked`+알파 26, 글자 10.5 semibold, "Needs you"; compact에서는 "!"), working은 12px 스피너, done은 7px 채운 점, idle은 7px 빈 원(테두리 1.5)이며 슬롯 폭은 14다: `defaults/mods/sheet-side/agents.js#L60-L68`.
- helper 하위 행: 높이 26, pl 28, 트리 선(1.5px `input`색, └/├), 아이콘 14: `defaults/mods/sheet-side/agents.js#L235-L246`.
- rail 행: 36×26 셀에 아이콘 15(없으면 순번) + compact 마크: `defaults/mods/sheet-side/agents.js#L291-L296`.

### 6. 빈 상태·연결 끊김·토스트
- 열린 space가 없을 때: 가운데 정렬(max_w 420), 제목 "No space open"(16 semibold) + 힌트 "Press {키} to create a space."(13 `muted`). 키가 없으면 "A space keeps a folder, its terminals, and its agents together.": `src/window.rs#L5126-L5142`.
- herdr-core 연결 끊김: 1초 간격으로 자동 재연결하며 pane은 그대로 둔다: `src/window.rs#L881-L905`, `#L5852-L5860`. 끊긴 동안 각 터미널 오른쪽 아래에 `[reconnecting to core…]` 배지가 뜬다(`raised` 배경, text_xs): `src/terminal.rs#L3192`, `#L3494-L3507`. 경고 토스트("Herdr will reconnect automatically. Your last layout is kept.")는 **WSL일 때만** 세 번째 실패 뒤에 띄운다: `src/window.rs#L890-L897`. 그 밖의 전역 배너는 찾지 못했다(not found).
- core 업데이트 실패 배너: 오른쪽 아래 스택, max_w 540, 글자 13, "herdr-core update failed: … · Open Updates" + × 닫기: `src/window.rs#L5477-L5489`.
- 토스트: 폭 340, 기본 높이 72(내용에 맞춤 가능). 오른쪽 아래 16px 안쪽에 8px 간격으로 쌓인다. 8px 둥금, `popover` 배경, `border`, 그림자 lg. 표시 시간은 error/warning 8초, 그 외 5초: `src/window.rs#L4268`, `#L4283-L4286`, `#L5390-L5391`, `#L5410`, `#L5495-L5505`.
- 토스트 내용: px 18, gap 12. 왼쪽은 아이콘 18 또는 8px 점(error→`blocked`, warning→`working`, success→`done`, info→`accent`), 제목은 13 semibold, 본문은 12 `muted`. 클릭하면 action을 실행하고 닫힌다: `defaults/mods/toast/main.js#L9`, `#L20-L47`.

### 7. 커맨드 팔레트 / Go to 피커
- 팔레트: 위에서 60px 내려온 popup, 폭 620: `src/window.rs#L3952`. 안쪽 p 18, gap 10, `popover` 배경: `defaults/frame/palette/main.js#L418-L425`.
- 입력창: 높이 36, 9px 둥금, 1px `accent` 테두리, `background` 배경. ⌘ 아이콘(비mac은 search) 16 + 입력(12.8, placeholder "Type a command…") + "Esc"(11 dim): `defaults/frame/palette/main.js#L438-L451`, `#L280`.
- 목록: 행 32, 그룹 제목 26, 한 번에 10행(320px)까지 보인다: `defaults/frame/palette/main.js#L18-L21`. 행은 mx 6, px 10, 7px 둥금, 글자 12.8이고 선택된 행은 `selected` 배경이다. 일치하는 글자는 `accent` semibold, 검색 중에는 그룹명(11.5)과 단축키(11)를 오른쪽에 둔다: `#L354-L355`, `#L396-L415`. 그룹은 Recent / Tab / Pane / Space / Layout / Terminal / Agent / Window / Mod / App: `#L22`.
- 결과 없음: `Nothing matches "{q}". Places are in the picker.` (13 dim): `defaults/frame/palette/main.js#L470`.
- Go to 피커: 제목 "Go to…"(15 semibold) + Esc 칩, 입력 36px(search 15, placeholder "Go to a tab, space or agent…"). space 머리글에는 18px 글자 마크를 단다. 행은 32px이며 상태 글리프(○/●/·) → 이름 → "needs you"/"finished"(11) → 에이전트 이름들(11 dim)이 온다. "+ new tab", "+ new space", "earlier: N quiet spaces ▾"도 있다: `defaults/mods/picker/main.js#L48`, `#L130`, `#L165-L232`, `#L257-L262`.

### 8. 타이포그래피
- UI 기본 폰트는 Geist 13: `src/settings.rs#L576-L577`.
- mod에서 쓰는 크기: 10(원격 머신명, rail 글리프), 10.5(Needs you 칩, letter 마크), 11(머신 헤더, 단축키, 그룹 제목, Esc), 11.5(목록 머리글, 섹션 헤더, git 꼬리, 경과 시간), 12(빈 상태, 로딩, 토스트 본문), 12.5(탭, pane 헤더, 검색, 푸터, 패널 토글), 12.8(팔레트·메뉴·입력), 13(목록 기본, 토스트 제목, 결과 없음), 15(피커 제목), 16("No space open"). 인용은 위 각 절과 같다.
- 굵기: `font_medium`(활성 탭, 머리글, 섹션, pane 이름), `font_semibold`(칩, 토스트 제목, 팔레트 그룹·매치, 피커 제목), `font_bold`(letter 마크): `defaults/mods/sheet-tabs/main.js#L212`, `defaults/mods/sheet-side/main.js#L68`, `defaults/mods/sheet-side/agents.js#L62`, `defaults/mods/sheet-side/spaces.js#L79`.
- 둥금 값: 4·5·6·7·9·11. 7은 목록 행·버튼, 9는 탭 위쪽·입력창, 11은 시트·pane이다(위 인용 참조).

### 9. 찾지 못한 것 (not found)
- space 행의 펼친 상태 롤업(설계상 의도적으로 없음, §4 인용).
- WSL이 아닐 때의 core 연결 끊김 전역 배너나 토스트.
- 탭 바의 탭 개수 배지, 탭 바 안의 검색.
