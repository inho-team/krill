# 데스크톱 메인 창 (D1)

- 근거: `screens.md` D1 행, `journey.mmd` Desktop, `system/graph.draft.json`(v6 후보, 비권위, 투영 바인딩 없음; (iteration 3) v5 → v6 반영), `copy/strings.json`, `research/cluster-a-desktop.md`(이하 A §n).
- 표기: 토큰은 `foundations` id, 컴포넌트는 `components_states` id, 글꼴은 `typography_assets.roles` id. 영어 문구는 첫 사용 때 괄호로 병기. UI 문구는 `copy/strings.json` 키가 있으면 그 문구를 쓰고 키를 적는다.
- 축척: 1글자 ≈ 12px 가로(한글 폭은 근사). 1280px 창, macOS. 샘플 이름·시간은 예시.
- (iteration 2) **앱 단축키는 하나뿐이다: ⌘⇧P(macOS) / Ctrl+Shift+P(Windows)로 터미널에서 명령 팔레트를 연다**(`layout_platforms.rules`). 나머지 전역 단축키는 후속 과제다. 모든 동작은 보이는 UI로도 닿는다: 팔레트 = 사이드바 검색 필드 "검색 또는 실행", 이동 창 = 팔레트의 "이동…" + 사이드바 상단 아이콘 버튼, 다음 응답 필요 = 응답 필요 묶음 제목의 이동 버튼. 포커스가 어디서 시작하고 어디로 가는지는 3절 "포커스 이동 규칙" 하나가 정한다(`components_states.rules`). 이 문서의 다른 곳은 그 규칙을 다시 쓰지 않고 가리키기만 한다.
- 기호 규칙(iteration 2, `components_states.rules`): `!`는 응답 필요에만, 7px 채운 점 `●`는 끝남에만 쓴다. 오류는 ✕가 든 원(이하 ✕원), 경고는 삼각형(△), 정보는 i. 닫기는 `×`(원 없음).
- (iteration 3) graph v6 반영 요약: (1) 포커스 구역 순서가 **사이드바 → 탭 행 → 오른쪽 패널 → 페인**(페인이 마지막)으로 바뀌고 구역 진입 위치(검색 필드 / 활성 탭 / 첫 목록 행 또는 토글 / 포커스 페인 터미널)가 정해졌다(3절을 규칙 문구 그대로 다시 썼다). (2) 팔레트 고정 명령이 ‘이동…’ · ‘사이드바로’ · ‘탭 행으로’ · ‘패널로’ 넷이고 열 때 선택은 ‘이동…’이다(D2). (3) 페인 띠 두 번째 버튼은 `d1.strip.restore_all` ‘이 컴퓨터 전부 데스크톱 크기로’(이 컴퓨터에서 폰 크기로 남은 페인 전부, 설명 `d1.strip.restore_all_desc`). (4) 토스트 hover는 바탕을 그대로 두고 테두리만 `color.border.control`. (5) 대기(idle) 표시가 hover·선택 바탕 위에서는 `color.text.muted`로 그려진다(아래 ② 그림). (6) (최종 정합) 패널 토글을 누르면 포커스는 토글에 남고, 닫힌 패널에서 ‘패널로’(`d2.cmd.goto_panel`)는 마지막으로 연 패널(처음이면 파일)을 열고 첫 목록 행에 선다(3절).

## 1. 기본 상태: 사이드바 펼침, Agents 4묶음, 포커스 페인 (macOS ~1280px)

```
 0                        268                                                                      1280
 +------------------------+----------------------------------------------------------------------------+
 | (o)(o)(o) [A]     [B]  | ②▶[C1 claude !][C2 codex ⠋ x][C3 shell] [D +]            [파일][변경 사항]  |  46
 | 46px 끌기 영역         +----------------------------------------------------------------------------+
 | ①▶[Q 🔍 검색 또는 실행] |  시트: radius 11, 오른쪽·아래 여백 8                                          |
 | [R ⇄] 이동…            |                                                                            |
 +------------------------+ +--------------------------------------------------------------------------+|
 | Spaces            [+]  | | [F] claude · ~/krill · main           [G 응답 필요]   (hover ⊟ ⊞ ⤢ ✕)   ||  32
 | [E] ■ krill   ↑2       | |--------------------------------------------------------------------------||
 |     ■ melody  feat/ui  | |  $ claude                                                                ||
 |     ■ docs             | |  ? 이 마이그레이션을 적용할까요? (y/n)                                     ||
 | Agents 7          [I]  | |  ④▶ █       [H 포커스 페인: accent 1px 테두리]                         ||
 | [J] 고정  1            | |                                                                          ||
 |  claude 리팩터    2m   | |                                                                          ||
 | [K] 응답 필요 2 [K2 ↓]  | |                                                                          ||
 |  claude 마이그… 2m [응답 필요]                                                                         ||
 |  codex  테스트  <1m [응답 필요]                                                                        ||
 | [L] 끝남  1            | |                                                                          ||
 |  gemini 문서   12m ●   | |                                                                          ||
 | [M] 작업 중  2         | |                                                                          ||
 |  claude 빌드    5m ⠋   | |                                                                          ||
 |  codex  린트    1h ⠋   | +--------------------------------------------------------------------------+|
 | [N] 대기  1  ▸ 접힘    |                                                                            |
 +------------------------+                                                                            |
 | [O] 이 컴퓨터 ▾  [P ⚙] |                                                                            |  32
 +------------------------+----------------------------------------------------------------------------+
```

(iteration 3) 구역 표지(3절): `①▶` 사이드바 진입 위치 = 검색 필드(Q) · `②▶` 탭 행 진입 위치 = 활성 탭(C1) · ③ 오른쪽 패널은 이 그림에서 닫혀 있다(D3; 진입 위치 = 첫 목록 행, 닫혀 있으면 토글) · `④▶` 페인 진입 위치 = 포커스 페인의 터미널(H). 구역 순서는 ① → ② → ③ → ④(마지막).

(iteration 2) 탭 C1의 `!`는 그 탭 페인의 에이전트가 응답 필요라는 뜻이다(예전 그림의 `●`는 끝남 기호라 응답 필요 탭에 쓰면 틀려서 고쳤다). 고정 묶음 안 `claude 리팩터`의 마크는 이 그림에서 생략했다.

| 표식 | 영역 | 컴포넌트 / 토큰 | 메모 |
| --- | --- | --- | --- |
| 창 틀 | 사이드바·탭 행·푸터 | `color.surface.chrome` | 터미널 graphite에서 파생 |
| 사이드바 | 폭 | `size.sidebar` 268(44~480, 160 미만이면 레일 표현) | A §0 |
| (o)(o)(o) | 신호등 | `layout_platforms.platforms.macos`: 앱이 제목 표시줄을 그림, [12,16] | |
| A | 위 영역 | `size.bar.top` 46 끌기 영역 | 신호등이 있으면 검색 필드는 Spaces 위로(A §3) |
| Q | 검색 필드 "검색 또는 실행" (`d1.sidebar.search_placeholder`) | `search-field`(graph `components_states`): `size.control` 28, `radius.row`, 테두리 `color.border.control`(chrome 위 4.34:1, `foundations.contrast_pairs` 선언됨), 바탕 `color.surface.chrome`, 글자 `color.text.muted`, 키보드 포커스 `color.focus.ring` 2px, 아이콘 15 | **팔레트의 보이는 진입점**. (iteration 3) **구역 ① 사이드바의 진입 위치**(규칙: 구역에 들어가면 사이드바는 검색 필드). 누르거나 Enter를 누르면 D2 팔레트가 열리고 입력에 포커스. 읽기 이름 "검색 또는 실행". 레일일 때는 아이콘 버튼 하나로 접힘 |
| R | 이동 버튼 "이동…" (`d1.sidebar.goto_a11y`) | `icon-button` 28(`size.control`) | **Go to 피커(D2)의 보이는 진입점**. 검색 필드 바로 아래(레일에서도 아이콘으로 남음). 같은 피커를 팔레트 명령 "이동…"(`d2.cmd.goto`)으로도 연다 |
| B | 접기 | `icon-button` "사이드바 접기"(`d1.sidebar.collapse`), 26px/아이콘 15 | 크기가 `size.control` 28과 다름 Q3 |
| C1~C3 | 탭 | `tab`: `size.tab` 35(행 아래쪽에 붙음), `radius.tab` 9, `ui-label` | 활성 탭 = `color.surface.sheet`로 시트와 이어짐, 비활성 `color.text.muted`. (iteration 3) **구역 ② 탭 행의 진입 위치 = 활성 탭**. 아이콘 14 → 이름(max 170) → `status-mark`(6px; 응답 필요는 `!`, 끝남만 `●`) → 닫기(활성만) |
| D | 새 탭 | `icon-button` 28 "새 탭"(`d1.tab.new`) | 메뉴 Q6 |
| 파일/변경 사항 | 토글 | `panel-toggle` | D3 참조. 좁으면 아이콘만. (iteration 3) 그림 위치는 탭 행이다. (최종 정합) 구역 진입 위치 문구는 "패널은 첫 목록 행(닫혀 있으면 토글)"이고, **토글을 누르면 포커스는 토글에 남는다**(규칙). 닫힌 패널에서 ‘패널로’를 실행하면 마지막으로 연 패널(처음이면 파일)이 열리고 첫 목록 행에 선다(규칙, 3절) |
| 시트 | | `color.surface.sheet`, `radius.sheet` 11, `space.sheet.inset` 8 | 터미널 `terminal` 역할, `color.text.terminal`. (iteration 3) **구역 ④ 페인(마지막)의 진입 위치 = 포커스 페인의 터미널** |
| E | space 행 | `space-row`: `size.row.list` 30, `radius.row`, `space.row.x`, 색칩 9, git 꼬리 `ui-meta` | 활성 `color.overlay.selected`+`color.text.primary`, 비활성 `color.text.muted`. 펼친 목록에 상태 롤업 없음 |
| F | 페인 헤더 | `pane`, `size.row.menu` 32, `ui-label` | 아이콘 14 → 이름 → `~/cwd · branch`(`color.text.muted`) → `status-mark` |
| G | 응답 필요 배지 | `status-mark` full | 아래 표 |
| H | 포커스 페인 | `pane` focused, `color.accent.base` 1px(두께는 A §2, 토큰 없음) | 비포커스 15% 흐림(토큰 없음 Q2) |
| I | 정렬 | `icon-button`(`d1.agents.sort`), 메뉴 "우선순위" / "space별"(`d1.agents.sort_priority` / `d1.agents.sort_grouped`) | 기본 우선순위. space별일 때만 머리글에 "N개 응답 필요"(`d1.agents.need_you_count`) |
| J~N | 묶음 제목 | `agent-section-header`, `ui-meta`. 색 `color.status.blocked` / `color.status.done` / `color.status.working`, 대기 `color.text.muted` | 고정 → 응답 필요 → 끝남 → 작업 중 → 대기. 대기는 기본 접힘 |
| K2 | 응답 필요 에이전트로 이동 버튼 | `agent-section-header` anatomy "다음 응답 필요로 이동 버튼(응답 필요 묶음에만)", 아이콘 버튼 크기 `size.control` 28, 아이콘 ↓, 이름·툴팁 "응답 필요 에이전트로 이동"(`d1.agents.goto_blocked`) | 응답 필요 묶음 제목 오른쪽 끝, 묶음에만 있다. 누르면 맨 위 응답 필요 에이전트의 탭·페인으로 포커스를 옮긴다(보이는 경로). 접기 화살표와 별도 버튼이라 접어도 보인다. 응답 필요가 0이면 묶음 자체가 없으므로 버튼도 없다 |
| 에이전트 행 | | `agent-row`: `size.row.list` 30, `space.row.x` 8, `space.row.gap` 7, `radius.row` | 앱 아이콘 15 → 제목(max 200, idle이면 muted) → `· detail` → 경과 시간(`<1m`/`Nm`/`Nh`/`Nd`, muted, 고정폭 숫자, hover 시 고정 아이콘) → `status-mark`. (iteration 3) 대기(idle) 행이 hover(`color.overlay.hover`)·선택(`color.overlay.selected`) 바탕 위에 놓이면 idle 마크를 `color.status.idle`이 아니라 `color.text.muted`로 그린다(② 그림, `components_states.rules`) |
| O | 머신 | `machine-switcher` "이 컴퓨터"(`d1.machine.this`) | 푸터 `size.row.menu` 32, 위 1px `color.border.default` |
| P | 설정 | `icon-button` "설정"(`d1.settings`) | |

`status-mark`(슬롯 14, 색 없이도 구분): blocked = "응답 필요"(Needs you) 알약 18px(compact는 `!`, `!`는 응답 필요 전용 상태 기호이자 문구 느낌표 금지의 유일한 예외, graph `status-mark`; `color.status.blocked` + `color.status.blocked-chip`, `radius.chip`, `ui-chip`), working = 12px 스피너(`color.status.working`, `motion.spinner.period` 900ms), done = 7px 채운 점 `●`(`color.status.done`, **`●`는 끝남 전용**), idle = 7px 빈 원 1.5px(`color.status.idle`; **(iteration 3) hover·선택 바탕 위에서는 `color.text.muted`**, chrome 위 선택·hover 5.29 / 5.85:1이고 `color.status.idle`을 그대로 쓰면 선택 바탕 위 2.5~2.8:1로 비텍스트 3:1에 미달). (최종 정합) 규칙 문구의 "4.78:1 이상"은 sheet 선택 바탕 값 하나이고 하한이 아니다. 실제 `color.text.muted` 값: chrome 선택 5.29 / hover 5.85, sheet 선택 4.78 / hover 5.32, popover 선택 3.98 / hover 4.44, raised 선택 3.59:1(글자가 아닌 마크라 모두 3:1 이상). popover 기본 바탕 위 `color.status.idle` 마크 2.77:1은 규칙이 덮지 않는 알려진 열린 문제다(D2 Q14). 오류·경고·정보는 `status-mark`가 아니라 피드백 아이콘(✕원 / △ / i)이다.

## 2. 상태별 델타

델타에 없는 영역은 기본 상태와 같다.

### ① 레일

**macOS, `size.rail.macos` 76px** (신호등 자리만 위에 비움, A §3)

```
 +--------------+------------------------------------------------------------+
 | (o)(o)(o)    | [C1][C2][C3] [+]                    [파일][변경 사항]       |
 |  [🔍] [⇄]    +------------------------------------------------------------+
 |  [■ !]       |  (시트)  space 글리프: 응답 필요 "!"                         |
 |  [■ ●]       |                           끝남 "●" / 그 외 글리프 없음      |
 |  [■  ]       |                                                            |
 |  -------     |                                                            |
 |  [cl !]      |                                                            |
 |  [cx !]      |                                                            |
 |  [ge ●]      |                                                            |
 |  [cl ⠋]      |                                                            |
 |  [»]         |                                                            |
 |  [🖥] [⚙]   |                                                            |
 +--------------+------------------------------------------------------------+
```

**Windows, `size.rail.windows` 44px + 캡션 버튼**

```
 +------+--------------------------------------------------------------------+
 | [»]  | [C1][C2][C3] [+]        [파일][변경 사항]  [ _ ][ □ ][ x ]          |
 | [🔍] |                                              28px 사각 캡션 버튼    |
 | [⇄]  +--------------------------------------------------------------------+
 | [■ !]|  (시트)                                                             |
 | [■ ●]|                                                                    |
 | [■  ]|                                                                    |
 | ---- |                                                                    |
 | [! ] |                                                                    |
 | [● ] |                                                                    |
 | [⠋ ] |                                                                    |
 | [🖥] |                                                                    |
 | [⚙] |                                                                    |
 +------+--------------------------------------------------------------------+
```

- space 셀 32×26(`radius` 6), 색칩 12(비활성 opacity 0.75), 오른쪽 10px 글리프(`space-row` rail, 상태 토큰 색). **모양으로 구분(색 단독 금지):** 그 space 안 에이전트 중 가장 높은 상태 기준(롤업 blocked > done)으로 응답 필요 = `!`(`color.status.blocked`), 끝남 = `●`(`color.status.done`), working·idle·에이전트 없음 = 글리프 없음. 읽기 이름은 `{space 이름}, {상태}` 하나(`d1.rail.cell_a11y`; 예: "krill, 응답 필요", "melody, 끝남"; 글리프가 없으면 이름만), 글리프는 별도로 읽지 않는다. 에이전트 셀 36×26: 아이콘 15(없으면 순번) + `status-mark` compact. 레일 치수는 A §4·§5 근거, 토큰 없음 Q3.
- 레일에서도 팔레트·이동 진입이 남는다: 위쪽 `[🔍]` "검색 또는 실행"(→ D2 팔레트), `[⇄]` "이동…"(→ Go to 피커). `icon-button` 28.
- 맨 아래 "»" 펼치기(`d1.sidebar.expand`, 높이 28) → 268px 복귀. 푸터는 머신·설정 아이콘 둘(각 대상 24×24 이상, 데스크톱 포인터 최소 24px). 모든 셀에 이름(접근성 레이블): "{이름}, 응답 필요".
- Windows: 신호등이 없어 레일 위 가운데에 펼치기 버튼. 캡션 버튼(`d1.win.minimize` / `d1.win.maximize` / `d1.win.close`)은 탭 행 오른쪽 끝 28px 사각(`layout_platforms.platforms.windows`), 포인터 대상 24px 이상. 펼친 사이드바 위쪽은 검색 필드 "검색 또는 실행" + 접기 버튼. 누르면 D2 팔레트.
- 레일에서의 포커스: 구역 순서와 규칙은 3절이 그대로 적용된다(레일의 셀들이 사이드바 구역의 목록 항목이다).

### ② Agents 4묶음 모두 있음
기본 상태가 이 상태다. 대기 ▸를 펼치면 제목 `color.text.muted` + 7px 빈 원. 묶음 안 순서 Q5.

(iteration 3) 대기(idle) 행의 마크 색은 행 바탕에 따라 바뀐다(`components_states.rules`). 대기 ▸를 펼친 모습:

```
 | [N] 대기  3  ▾         |
 |  shell 정리     1h ○   |   기본 바탕(chrome):     ○ = color.status.idle   (chrome 위 3.49:1)
 |  shell 점검     2h ○   |   hover (overlay.hover):   ○ = color.text.muted  (chrome 위 5.85:1)
 | ▌shell 메모     1d ○   |   선택 (overlay.selected): ○ = color.text.muted  (chrome 위 5.29:1)
```
세 행의 `○`는 모양이 같고(7px 빈 원, 1.5px) 색만 다르다. 마크 색이 바뀌어도 행 제목(idle이면 `color.text.muted`)·경과 시간 색은 그대로다. 같은 규칙이 Go to 피커 행(D2)·세션 행 눌림(M1)에도 적용된다. 수치는 a11y iter2 C4 재계산값이며 `foundations.contrast_pairs`에 선언된 쌍은 아니다(선언 누락, 값 문제 아님).

### ③ Agents 빈 상태

```
 | Agents 0          [I]  |
 |  에이전트가 상태를      |
 |  보고하면 여기에        |
 |  나타나요              |
```
문구 `d1.agents.empty` "에이전트가 상태를 보고하면 여기에 나타나요", 12px/line-height 18, `color.text.muted`(역할 id 없음 Q8). 선택 툴팁 `d1.agents.empty_tooltip`: "오래된 버전이나 tmux 안의 에이전트는 보고하지 않을 수 있어요". 묶음 제목·정렬 버튼 표시 Q5.

### ④ 빈 space

```
 | Spaces            [+]  |        열린 space가 없어요
 | (비어 있음)            |   space는 폴더와 그 안의 터미널, 에이전트를 한데 묶어요
 |                        |          [ 새 space 만들기 ]
```
작업 열 가운데 정렬(최대 폭 420). 제목 `d1.empty_space.title` "열린 space가 없어요" `ui-title`, 힌트 `d1.empty_space.body` 13px `color.text.muted`: "space는 폴더와 그 안의 터미널, 에이전트를 한데 묶어요". 힌트 아래에 기존 `primary-button` `d1.empty_space.action` "새 space 만들기"가 유일한 다음 행동(첫 실행). 사이드바 "새 space +"(`d1.spaces.new`)도 계속 활성이고 같은 동작이다.

**(iteration 2) 이 버튼을 누른 결과는 그리지 않는다.** 폴더 선택 창이 열리는지, 이름을 묻는지, 사이드바에 언제 생기는지, 첫 탭(터미널)이 열리는지 모두 graph·`screens.md`·`journey.mmd` 어디에도 없다. `journey.mmd`는 이 버튼 뒤를 "D1"로만 그린다. 추정하지 않고 Q17로 올린다.

### ⑤ 페인 띠: 폰이 조작 중 (`phone-size-strip` phone-driving)

```
 | claude · ~/krill · main                                      [응답 필요] |  헤더 32
 | [📱] 폰이 조작 중이에요 · 데스크톱 입력은 멈췄어요             [되찾기]    |  띠
 |  $ claude   (내용은 그대로 보임)                                          |
```
`color.surface.raised` 바탕, 아래 `color.border.default` 1px, 높이 `size.row.menu`(확정 Q9). 제목 `d1.strip.driving_title` "폰이 조작 중이에요 · 데스크톱 입력은 멈췄어요", 버튼 `d1.strip.take_back` "되찾기". 버튼: default / focus-visible(`color.focus.ring` 2px) / loading("되찾는 중…" `d1.strip.take_back_loading`, 중복 실행 막음) / success("되찾았어요" `d1.strip.take_back_done`, 띠가 사라짐). 터미널 내용을 가리지 않는다(가운데 카드 대신 띠). 이 페인만 입력이 멈춘다. 라이브 안내 `d1.strip.live_driving`.
- 포커스: 에이전트로 착지하면 3절 규칙대로 **그 페인 터미널**에 포커스가 간다(되찾기 버튼이 아니다). 입력이 멈춘 페인이어도 규칙은 같다. 띠가 사라지면(되찾기 성공) 같은 페인 터미널로 간다(3절).

### ⑥ 페인 띠: 폰 크기로 맞춰져 있음 (phone-sized)

```
 | [📱] 폰 크기로 맞춰져 있어요     [데스크톱 크기로] [이 컴퓨터 전부 데스크톱 크기로] |
 |                                 둘째 버튼 설명(d1.strip.restore_all_desc): 이 컴퓨터에서 폰 크기로 남은 페인을 모두 데스크톱 크기로 되돌려요 |
```
(iteration 3) 제목 `d1.strip.sized_title` "폰 크기로 맞춰져 있어요", 첫 버튼 `d1.strip.restore` "데스크톱 크기로"(이 페인만), **둘째 버튼 `d1.strip.restore_all` = "이 컴퓨터 전부 데스크톱 크기로"**(graph v6 `phone-size-strip` semantics). **범위 문장(scope text)은 graph 문구 그대로 "이 컴퓨터에서 폰 크기로 남은 페인 전부"**: 현재 space·열린 창·선택한 페인이 아니라 이 컴퓨터(`d1.machine.this`)에 폰 크기로 남아 있는 페인 모두다. 이 범위 문장(`d1.strip.restore_all_desc`)은 graph anatomy의 "설명" 자리이며, 띠 높이 32에 한 줄로 들어가지 않으므로 둘째 버튼의 툴팁·읽기 설명으로 그렸다(보이는 글자인지 툴팁인지는 unresolved, Q19). (최종 정합) 카피: `d1.strip.restore_all` = "이 컴퓨터 전부 데스크톱 크기로"(Restore all on this computer), 범위 문장은 `d1.strip.restore_all_desc` = "이 컴퓨터에서 폰 크기로 남은 페인을 모두 데스크톱 크기로 되돌려요", 첫 버튼 설명은 `d1.strip.restore_desc` = "이 페인만 데스크톱 크기로 되돌려요"다(`copy/strings.json` 최종). 둘째 버튼을 누른 뒤 진행·완료는 `d1.strip.restore_all_loading` "모두 되돌리는 중…" / `d1.strip.restore_all_done` "이 컴퓨터의 페인을 모두 되돌렸어요". (iteration 2 이전 "복원" / "모두 복원"은 단독 "Restore"를 쓰지 않는다는 문구 규칙에 어긋나 바꿨다.) **접을 수 없음**(닫기 없음). 첫 버튼의 복원 중은 "되돌리는 중…"(`d1.strip.restore_loading`), 끝나면 "되돌렸어요"(`d1.strip.restore_done`)를 알리고 띠가 사라진다. 라이브 안내 `d1.strip.live_sized`. 폰 조작 중 → 끝남은 같은 자리에서 교체(`journey.mmd` D7 → D8). 좁아진 터미널의 시트 안 정렬 Q10. 두 버튼 문구가 길어(둘째는 더 길어졌다) 좁은 창에서의 줄바꿈은 정해지지 않았다(Q19).
- 포커스: 띠가 사라지면 같은 페인 터미널로 간다(3절). (iteration 3) 둘째 버튼으로 다른 페인의 띠까지 사라질 때 포커스를 옮기는지는 규칙에 문구가 없다 → Q21.

폰 쪽 결과와 짝: M3 정책이 "폰 크기 유지"이면 이 띠가 **사용자가 복원할 때까지** 남는다. "N분 뒤 복원"(기본 5분)이면 폰을 떠난 N분 뒤 데몬이 복원하고 띠가 스스로 사라진다. 폰에서 M1 행 길게 누르기 / M2·M3 ⋯ "데스크톱 크기로"로 복원해도 같은 복원이므로 이 띠가 사라진다(M1 `mobile-session-row` 표시와 같은 데몬 상태). 데몬 API 요구: 세션별 size-owner 상태 + 복원 RPC(`M1-session-list.md`·`M3-terminal.md` 기록). (iteration 3) 둘째 버튼의 범위는 정해졌다: 이 컴퓨터에서 폰 크기로 남은 페인 전부(위 문구). 복원 뒤 몇 개가 되돌아갔는지 보여 주는 방법은 정해지지 않았다(Q19). 폰의 M1 "데스크톱이 폰 크기" 줄도 같은 데몬 상태라 같이 사라진다.

### ⑦ 데몬 연결 끊김

```
 |  $ claude   (레이아웃·내용 유지)                                          |
 |                                                  [ 재연결 중… ]          |
```
페인마다 오른쪽 아래 `reconnect-badge`(`d1.reconnect.badge`): `color.surface.raised` 바탕, `color.text.muted` "재연결 중…", 비대화형. 전역 배너 없음(A §9), 레이아웃 유지, 1초 간격 자동 재연결(A §6). 라이브 안내 `d1.reconnect.live_lost`. 끊김 중 사이드바 상태 마크 표시 Q11. 이 배지는 오류 아이콘 없이 글자만이다(graph `reconnect-badge`는 muted 글자).

### ⑧ 토스트 (응답 필요 알림)

```
                                   +------------------------------------+
                                   | [!] 응답 필요 · claude          [×] |  340
                                   |     누르면 해당 에이전트로 가요      |
                                   +------------------------------------+   16px 안쪽, 8px 간격
```

(iteration 3) hover: **바탕은 그대로(`color.surface.popover`), 테두리만 `color.border.control`로 바뀐다**(굵은 선으로 표시). 바탕 합성 없음.

```
   기본                                        hover
   +------------------------------------+      +====================================+
   | [!] 응답 필요 · claude          [×] |      | [!] 응답 필요 · claude          [×] |
   |     누르면 해당 에이전트로 가요      |      |     누르면 해당 에이전트로 가요      |
   +------------------------------------+      +====================================+
   border.default 1px                           border.control 1px (popover 위 3.44:1)
```
`toast` blocked: `size.toast` 340, `color.surface.popover`, `color.border.default` 1px, 반지름 8·그림자 lg(토큰 없음 Q12). **(iteration 2) 점이 아니라 `status-mark` 응답 필요 모양(`!`)을 쓴다**(graph `toast` anatomy "status-mark(응답 필요)"; 점 `●`는 끝남 전용). 이 면은 `color.surface.popover`라 알약 바탕(`color.status.blocked-chip`)은 쓰지 않고 `color.status.blocked` 글자·`!`만 쓴다(`foundations.rules`, popover 위 5.12:1). 제목 `d1.toast.blocked_title` "응답 필요 · {agent}" 13/600, 본문 `d1.toast.blocked_hint` "누르면 해당 에이전트로 가요" 12 `color.text.muted`, 닫기 `×`(이름 `d1.toast.dismiss` "알림 닫기"). 접근성 낭독 `d1.toast.blocked_a11y` "응답 필요: {agent}, {space}". `motion.toast.duration` 5000ms(오류·경고 8000ms). **(iteration 3) hover = 바탕은 그대로 두고 테두리만 `color.border.control`**(graph v6 `toast` semantics; `token_refs`에 `color.border.control` 추가). 예전의 `color.overlay.hover` 바탕은 쓰지 않는다 — popover 위에 합성하면 보조 글자 `color.text.muted`가 4.44:1로 4.5:1에 미달했다(a11y iter2 C4). 이제 보조 글자는 popover 위 5.25:1 그대로이고, 테두리 변화는 `color.border.control` vs popover 3.44:1(`foundations.contrast_pairs` 선언)이다. 포커스 `color.focus.ring` 2px. **누르면 그 에이전트의 탭·페인으로 이동하고 닫힘**(wow path 입구; OS 알림 클릭도 같음, `journey.mmd` D0). 이동한 뒤 포커스는 3절 규칙대로 그 페인 터미널이다.

토스트 변형(graph `toast` anatomy, 제목·본문은 자리표시):

```
 | [✕원] {오류 제목}              [×] |   color.feedback.error, 8초
 | [△]   {경고 제목}              [×] |   color.feedback.warning, 8초
 | [i]   {정보 제목}              [×] |   5초
```
오류 = ✕가 든 원 + `color.feedback.error`, 경고 = 삼각형 + `color.feedback.warning`, 정보 = i. **성공 변형은 아이콘·색이 선언돼 있지 않다**(성공 색 토큰이 없고 `●`는 끝남 전용이라 대신 쓰지 않는다) → unresolved. 토스트에 키보드가 닿는 길은 3절 규칙에 없다(Q14).

### 5개 상태 요약

| 상태 | 처리 |
| --- | --- |
| Empty | ③ Agents 빈 상태, ④ 빈 space |
| Loading | 선언된 로딩 화면 없음. 목록·탭은 로컬 데몬 값이라 graph가 loading `not-applicable`. 되찾기·복원 진행만 `phone-size-strip` loading. 페인 첫 연결 전 화면 unresolved(Q13) |
| Error | ⑦ `reconnect-badge`, `machine-switcher` error(`d1.machine.error_a11y`), 오류 토스트(✕원) |
| Success | `panel-toggle` 켜짐, 복원 성공(띠 사라짐), 토스트 success는 unresolved(위) |
| Skeleton | 선언 없음 = unresolved. shimmer를 그리지 않는다 |

## 3. 포커스 이동 규칙 (iteration 2, iteration 3 갱신)

아래 인용은 graph `components_states.rules`의 문구 그대로다((iteration 3) graph v6, 규칙 전문을 그대로 옮겼다). 이 문서의 다른 어떤 절도 포커스 동작을 따로 정하지 않고 이 규칙을 가리킨다. 링은 `color.focus.ring` 2px(같은 `rules`). v5 대비 바뀐 점: 구역 순서에서 **오른쪽 패널이 페인 앞**으로 왔고(페인이 마지막), 구역 진입 위치가 문구로 정해졌고, 팔레트 고정 명령에 ‘패널로’가 늘었다. (최종 정합) v5의 "패널을 켜면 포커스는 토글에 남고 닫으면 토글로 돌아온다" 중 "토글에 남는다"는 v6 규칙의 별도 문장으로 확정됐고(아래 둘째 인용), 패널을 닫은 직후 포커스가 가는 곳은 여전히 문구가 없다(Q21).

> 포커스 이동 규칙(데스크톱): 구역 순서는 사이드바 → 탭 행 → 오른쪽 패널 → 페인이고 구역 사이는 Tab·Shift+Tab, 구역 안 목록은 ↑/↓다. 터미널이 든 페인 구역은 순서의 마지막이며, 터미널 안에서는 Tab이 프로그램으로 가므로 ⌘⇧P / Ctrl+Shift+P로 팔레트를 열어 ‘사이드바로’·‘탭 행으로’·‘패널로’로 나간다. 구역에 들어가면 사이드바는 검색 필드, 탭 행은 활성 탭, 패널은 첫 목록 행(닫혀 있으면 토글), 페인은 포커스 페인의 터미널에 선다. 팔레트·이동 창·메뉴를 닫으면 연 곳으로 돌아간다. 에이전트로 착지하면 그 페인 터미널에 포커스가 간다. 페인 띠가 사라지면 같은 페인 터미널로 간다.

> 패널 토글을 누르면 포커스는 토글에 남는다. 닫힌 패널에서 ‘패널로’를 실행하면 마지막으로 연 패널(처음이면 파일)을 열고 첫 목록 행에 선다.

### 구역 지도 (iteration 3)

```
 Tab ───────────────────────────────────────────────────────────────────────────▶
 ① 사이드바          ② 탭 행             ③ 오른쪽 패널            ④ 페인 (마지막)
 ▶ 검색 필드(Q)      ▶ 활성 탭(C1)       ▶ 첫 목록 행              ▶ 포커스 페인의 터미널(H)
                                           (닫혀 있으면 토글)
 구역 안: ↑/↓        구역 안: 키 없음(Q18) 구역 안: ↑/↓             구역 안: 터미널은 키를 프로그램이 받음
 ◀─────────────────────────────────────────────────────────────── Shift+Tab

 터미널(④) 안에서는 Tab이 프로그램으로 간다. 구역으로 나가는 길은 팔레트다:
   ⌘⇧P / Ctrl+Shift+P → 팔레트(D2, 열 때 선택 = ‘이동…’) ─┬─ ‘사이드바로’ → ① 검색 필드
                                                            ├─ ‘탭 행으로’   → ② 활성 탭
                                                            └─ ‘패널로’      → ③ 첫 목록 행(닫혀 있으면 마지막 패널을 열고)
```

그림에 있는 항목이 어느 구역에 속하는지(구역 번호가 규칙의 순서이며, 이 표는 순서를 바꾸지 않는다):

| 순서 | 구역 | 구역에 든 것 | 진입 위치(규칙) | 구역 안 이동 |
| --- | --- | --- | --- | --- |
| 1 | 사이드바 | 접기(B) · 검색 또는 실행(Q) · 이동…(R) → Spaces(새 space +, space 행) → Agents(정렬 I, 묶음 제목 J~N와 K2, 에이전트 행) → 푸터(머신 O, 설정 P) | 검색 필드(Q) | ↑/↓ |
| 2 | 탭 행 | 탭 · 새 탭 + · 파일 토글 · 변경 사항 토글 · (Windows) 캡션 버튼 3개 | 활성 탭 | 규칙에 키가 없음(Q18) |
| 3 | 오른쪽 패널 | D3 목록(파일 트리 · 변경 목록) | 첫 목록 행. 패널이 닫혀 있으면 토글. (최종 정합) ‘패널로’는 닫힌 패널을 열고 첫 목록 행 | ↑/↓(목록) |
| 4 | 페인 (마지막) | 페인 헤더 아이콘 버튼(분할·확대·닫기) · 페인 띠 버튼 · 터미널 본문 | 포커스 페인의 터미널 | 규칙에 키가 없음(Q18). 터미널 본문은 키를 프로그램이 받는다 |

규칙이 각 경우에 주는 답(위 인용을 풀어 쓴 것이며 새 규칙이 아니다):

| 경우 | 포커스 |
| --- | --- |
| 터미널에 있고 다른 구역으로 나가려 할 때 | ⌘⇧P / Ctrl+Shift+P → 팔레트(D2) → 맨 위 고정 명령 ‘사이드바로’ · ‘탭 행으로’ · ‘패널로’ |
| 팔레트를 열었을 때 선택된 행 | 첫 고정 명령 ‘이동…’(`command-palette` semantics). Enter는 이동 창을 연다 |
| 구역에 들어갈 때 | ① 검색 필드 / ② 활성 탭 / ③ 첫 목록 행(닫혀 있으면 토글) / ④ 포커스 페인의 터미널 |
| 팔레트·이동 창·메뉴를 닫을 때 | 연 곳으로 돌아간다. 이동·구역 명령을 실행했으면 아래 "착지"·"구역에 들어갈 때" |
| 에이전트로 착지(행 클릭, K2, 이동 창, 토스트·OS 알림) | 그 페인 터미널. 폰이 조작 중이어도 같다 |
| 페인 띠가 사라질 때(되찾기·복원 성공) | 같은 페인 터미널 |
| 패널 토글을 누를 때 | (최종 정합) 포커스는 토글에 남는다(규칙) |
| 닫힌 패널에서 ‘패널로’ | (최종 정합) 마지막으로 연 패널(처음이면 파일)이 열리고 첫 목록 행에 선다(규칙) |
| 패널 머리 ✕로 닫을 때 | 규칙에 문구 없음 → Q21. 임의로 정하지 않는다 |

규칙을 따라 읽은 경로 예(새 규칙 아님):

- 터미널 → 패널 목록(패널이 열려 있을 때): ⌘⇧P, 선택이 ‘이동…’에서 시작하므로 ↓ 세 번(‘사이드바로’ → ‘탭 행으로’ → ‘패널로’) 뒤 Enter → ③ 첫 목록 행. 검색어를 쳐서 고정 명령을 고르는 길은 검색 중에도 고정 명령이 남는지(D2 Q11)에 달려 있어 확정하지 않는다.
- 패널 목록 → 터미널: ③ 다음 구역이 ④이므로 Tab 한 번이면 포커스 페인의 터미널에 선다(Shift+Tab은 ② 활성 탭).
- 패널이 닫혀 있을 때 ‘패널로’: (최종 정합) 마지막으로 연 패널(처음이면 "파일")이 열리고 첫 목록 행에 선다(규칙).
- 터미널 → 패널 목록(패널이 닫혀 있을 때)도 같은 키 수다: ⌘⇧P, ↓ 세 번, Enter.

### 접근성 위험 — (iteration 2) 해소: WCAG 2.1.2 터미널 포커스 탈출

- iteration 1에서 열려 있던 위험은 "키보드만 쓰는 사용자는 터미널에 포커스가 있을 때 터미널을 떠날 방법이 없다"(Tab·Esc 등이 프로그램에 가므로 WCAG 2.1.2 No Keyboard Trap 위험)였다.
- **이제 ⌘⇧P / Ctrl+Shift+P가 그 탈출 키다**(`layout_platforms.rules`). 터미널에서 이 키로 팔레트를 열고 ‘사이드바로’·‘탭 행으로’·‘패널로’로 크롬 세 구역에 들어간다(D2; (iteration 3) ‘패널로’가 늘어 오른쪽 패널도 키보드로 닿는다. (최종 정합) 닫힌 패널이어도 ‘패널로’가 열어 준다). 출시 차단 후보는 해소됐다.
- 다른 전역 단축키(이동·다음/이전 에이전트·새 space 등)는 여전히 후속 과제다.
- 남은 확인: 이 키가 터미널 안에서 돌아가는 프로그램의 키와 겹칠 때의 동작은 검증된 근거가 없다(Q20).

## 4. Wow path: 응답 필요 행 → 포커스된 페인

```
[창 열기 / 토스트·OS 알림 클릭]
   -> Agents 맨 위 = [응답 필요] 묶음 (고정 다음. 정렬 blocked > done > working > idle)
   -> 행 클릭 | 응답 필요 묶음 제목의 이동 버튼 K2 | 사이드바 상단 "이동…" 버튼(R) → D2 Enter
   -> 해당 탭 활성(`color.surface.sheet`) + 페인 `color.accent.base` 1px 테두리
   -> 터미널이 키 입력을 바로 받음(3절 "착지": 그 페인 터미널에 포커스)
   -> 응답 입력: status-mark [응답 필요] -> 12px 스피너(작업 중)
```

- 다음 응답 필요 이동은 K2 버튼과 응답 필요 행이 맡는다. 맨 위 응답 필요 에이전트로 가며(`references-cited.md`의 설계 결정, herdr에서 확인 안 됨), 응답 필요가 없으면 묶음과 버튼이 없다. 이전 에이전트·순환 이동은 후속.
- 끝남을 열어 결과를 보면 대기로 바뀐다(`journey.mmd` D5).
- 폰이 그 페인을 잡고 있으면 도착 즉시 ⑤ 띠가 보이고 입력이 멈춘 상태다. 포커스는 3절 규칙대로 그 페인 터미널에 있다. (iteration 3) 띠 버튼에 키보드로 닿는 길은 규칙에 없다: 페인 구역의 진입 위치가 터미널이고 터미널 안 Tab은 프로그램으로 가므로, 순서상 마지막 구역인 페인에서 띠 버튼으로 가는 키가 정해지지 않았다(Q18). 마우스·터치로는 닿는다. 팔레트에도 되찾기·복원 명령이 없다(Q14).

## 5. 접근성

- 포인터 대상 24px 이상(`layout_platforms.rules`): 행 30, 탭 35, 컨트롤 28.
- (iteration 3) 오버레이 위 대비: 토스트 hover는 테두리만 바꿔 보조 글자 muted vs popover 5.25:1 유지, 대기 마크는 hover·선택 위에서 `color.text.muted`(chrome 위 5.85 / 5.29:1, 비텍스트 3:1 이상).
- 대비: `foundations.contrast_pairs` 기준, text.primary/muted vs chrome·sheet ≥ 4.5:1, status.blocked vs chrome ≥ 4.5:1, working/done/idle ≥ 3:1, border.control vs chrome ≥ 3:1(4.34:1). `color.text.dim`은 장식에만.
- 색 단독 구분 금지, 모든 아이콘 버튼에 이름, 동작 줄이기면 스피너를 정지 3/4 링으로(`foundations.reduced_motion`).
- 레일 space 글리프는 모양으로 구분한다: 응답 필요 `!`, 끝남 `●`, 그 외 없음. 스크린 리더 이름에 상태가 들어간다(`{space 이름}, {상태}`). 레일·검색·이동·K2 버튼은 모두 이름이 있는 아이콘 버튼(`icon-button`)이다.
- 포커스 이동은 3절 하나, 터미널 포커스 탈출은 3절 "접근성 위험" 해소 항목 참조.
- 반응형: 최소 320px, 좁아지면 사이드바 → 레일, 패널 토글 → 아이콘만. 200% 확대에서 행 줄바꿈, 순서 유지.

## 열린 질문

- Q1. (iteration 2) 단축키는 ⌘⇧P / Ctrl+Shift+P 하나만 정해졌다. 후속에서 정할 것: 이동·다음/이전 에이전트·새 space 키, 응답 필요가 비었을 때의 순환 순서.
- Q2. 비포커스 페인 흐림 0.15, 포커스 테두리 1px 토큰.
- Q3. 레일 셀 크기·반지름 6, 접기 버튼 26px, Windows 44px 레일 안 배치 토큰.
- Q4. (해소) 사이드바 검색 필드는 "검색 또는 실행"으로 확정.
- Q5. 묶음 안 정렬(응답 필요 K2가 "맨 위"로 가는 기준 포함), 빈 Agents일 때 묶음 제목·정렬 버튼 표시.
- Q6. 새 탭 메뉴 항목의 한국어 문구와 에이전트 목록 출처.
- Q7. Windows 캡션 버튼 hover·닫기 hover 색 토큰.
- Q8. 12px 빈 상태 글자 등 `typography_assets.roles`에 없는 크기. 한글 글꼴(`hangul-ui`) unresolved.
- Q9. 페인 띠의 위치(헤더 위/아래)와 높이. 이 초안은 헤더 아래, 32.
- Q10. 폰 크기 터미널의 시트 안 정렬.
- Q11. 연결 끊김 중 사이드바 상태 마크.
- Q12. 토스트 반지름 8과 그림자 lg 토큰.
- Q13. 페인 첫 연결 전 로딩, skeleton.
- Q14. (iteration 3 갱신) 팔레트·이동 창·구역 진입·착지 포커스는 3절 규칙(v6)으로 정해졌다. 규칙이 다루지 않는 것: 토스트로 키보드가 닿는 길과 포커스 중 자동 닫힘 정지, 폰이 조작 중인 페인에서 띠 버튼(되찾기)까지 키보드로 가는 경로(진입 위치가 터미널이라 Tab 순서로는 닿지 않고, 팔레트에 복원·되찾기 명령이 없음).
- Q15. (해소) 검색 필드는 graph `search-field` 컴포넌트가 가리키고, `color.border.control` vs `color.surface.chrome` 대비 쌍도 선언됐다(4.34:1).
- Q16. K2 버튼의 아이콘 모양·접힌 묶음일 때 위치, 레일에서 응답 필요 이동의 진입점(레일에는 묶음 제목이 없어 K2가 없다. 레일의 에이전트 셀 `!`을 누르는 것이 경로).
- Q17. (iteration 2 신규) "새 space 만들기" / 사이드바 "새 space +"를 눌렀을 때의 결과(폴더를 어떻게 정하는지, 사이드바에 언제 생기는지, 첫 탭이 열리는지)는 근거가 없어 그리지 않았다. 소유자 결정 필요.
- Q18. (iteration 3 갱신) v6 규칙이 구역 진입 위치를 정해 "구역에 들어가면 어디에 서는가"는 풀렸다. 남은 것: "구역 안 목록은 ↑/↓"만 있어 탭 행(가로)과 페인 구역(헤더 버튼 · 띠 버튼)의 구역 안 이동 키가 없다(진입 위치가 터미널인 페인 구역에서 헤더·띠 버튼에 키로 닿는 방법 포함). 사이드바 안 하위 묶음(검색 → Spaces → Agents → 푸터) 사이를 ↑/↓가 이어서 가는지, 진입 위치(검색 필드) 앞의 접기 버튼(B)에 닿는 방법도 문구가 없다. 페인 헤더의 분할·확대·닫기는 hover로만 보이므로, 키보드 포커스가 올 때 보이는지(안 보이면 보이지 않는 "닫기"에서 Enter를 누를 위험)도 정해지지 않았다.
- Q19. (최종 정합) 둘째 버튼 "이 컴퓨터 전부 데스크톱 크기로"의 범위(이 컴퓨터에서 폰 크기로 남은 페인 전부)와 카피(`d1.strip.restore_all`, `d1.strip.restore_all_desc`)는 확정됐다. 남은 것: 복원 뒤 몇 개가 되돌아갔는지 확인하는 방법, 좁은 창에서 더 길어진 띠 버튼 두 개의 줄바꿈, 범위 문장이 보이는 글자인지 툴팁인지. 팔레트에 복원 명령이 없는 것도 같은 묶음이다.
- Q20. (iteration 2 신규) ⌘⇧P / Ctrl+Shift+P가 터미널 안 프로그램의 키와 겹칠 때의 우선순위는 근거가 없다(`layout_platforms`는 macOS의 평범한 Ctrl+글자만 터미널로 넘긴다고 적는다).
- Q21. (최종 정합) 토글을 누를 때 포커스(토글에 남는다)와 닫힌 패널의 ‘패널로’(마지막으로 연 패널, 처음이면 파일을 열고 첫 목록 행)는 규칙 문장으로 확정됐다. 남은 것: 패널 머리 ✕로 닫은 직후의 포커스, 닫힌 패널 구역에 Tab으로 들어올 때 "닫혀 있으면 토글"(구역 진입 문장)과 ‘패널로’의 "열고 첫 목록 행"의 관계는 규칙이 경우를 나눠 적지 않아 문구만으로 확정하지 않는다, 패널 구역 안에서 머리의 닫기·크기 조절 손잡이에 닿는 키, 둘째 띠 버튼으로 다른 페인의 띠가 사라질 때 포커스를 옮기는지. 소유자가 규칙에 문장을 더해야 한다.
- Q22. (최종 정합 해소) 팔레트 고정 명령 ‘패널로’의 카피 키는 `d2.cmd.goto_panel`("패널로" / Go to panel)이다.
