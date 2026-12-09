# 명령 팔레트 · Go to 피커 (D2)

- 근거: `screens.md` D2 행, `journey.mmd`(D1 → 행 클릭 / 응답 필요 묶음 이동 버튼 / 이동 피커 D2 → 포커스), `system/graph.draft.json`(v6 후보, `command-palette` · `goto-picker`; (iteration 3) v5 → v6 반영), `copy/strings.json`(`d2.*`), `research/cluster-a-desktop.md` §7(이하 A §7).
- 축척: 1글자 ≈ 12px 가로, ~1280px 창, macOS. 샘플 항목은 예시다. 문구는 `copy/strings.json` 키가 있으면 그 문구를 쓰고 키를 적는다.
- (iteration 2) **앱 단축키는 하나다: ⌘⇧P(macOS) / Ctrl+Shift+P(Windows)가 터미널에서 이 팔레트를 연다**(`layout_platforms.rules`, herdr-app `app.palette` 기본 키와 같음). 팔레트 맨 위에는 고정 명령 "이동…"·"사이드바로"·"탭 행으로"·"패널로"가 있고 **(iteration 3) 열 때 선택은 첫 고정 명령 "이동…"에서 시작한다**. 뒤 셋은 키보드 사용자가 터미널에서 크롬 세 구역으로 나가는 탈출구다(WCAG 2.1.2). 그 밖의 열기 경로는 보이는 UI다: 팔레트 = 사이드바 검색 필드 "검색 또는 실행"(D1 Q), 이동 창 = 팔레트 명령 "이동…" 또는 사이드바 상단 "이동…" 아이콘 버튼(D1 R).
- 포커스는 이 문서가 정하지 않는다. D1 3절 "포커스 이동 규칙"(graph `components_states.rules`) 하나를 따른다. 이 문서 5절은 그 규칙을 가리킬 뿐이다.
- 두 화면은 D1 위에 뜨는 팝오버다. 같은 `command-palette` / `goto-picker` 크롬(폭 `size.palette` 620)을 쓴다.
- 기호 규칙(iteration 2): `!`는 응답 필요에만, `●`는 끝남에만. 닫기는 `×`.

## 1. 기본 상태: 명령 팔레트, 빈 입력(최근) — 상태 ①

```
 +------------------------+--------------------------------------------------------------------------+
 | (D1 사이드바)          | (D1 탭 행)                                                                |
 |                        |            위에서 60px                                                    |
 |                        |      +----------------------------------------------------+             |
 |                        |      | [A 🔍] 명령 입력…                       [B ×]      |  입력 36    |
 |                        |      |----------------------------------------------------|             |
 |                        |      | [P]▌이동…                                  (선택)  |  고정 1: 열 때 선택
 |                        |      |     사이드바로                                     |  고정 2 → ① 검색 필드
 |                        |      |     탭 행으로                                      |  고정 3 → ② 활성 탭
 |                        |      |     패널로                                         |  고정 4 → ③ 첫 목록 행
 |                        |      |----------------------------------------------------|             |
 |                        |      | [C] 최근                                           |  그룹 26    |
 |                        |      |  [D] 새 탭 열기                                   |  행 32      |
 |                        |      |      사이드바 접기                                |             |
 |                        |      | 탭                                                 |             |
 |                        |      |      탭: claude · krill                            |             |
 |                        |      | 에이전트                                           |             |
 |                        |      |      다음 응답 필요 에이전트로                       |             |
 |                        |      | 창 / 앱 …                                          |             |
 |                        |      +----------------------------------------------------+             |
 |                        |             폭 620  (한 번에 10행 = 320px 보임, 나머지 스크롤)             |
 +------------------------+--------------------------------------------------------------------------+
```

열기: 터미널에서 ⌘⇧P / Ctrl+Shift+P, 또는 사이드바 검색 필드 "검색 또는 실행". 이 키 표기는 팔레트 행에도 머리에도 그리지 않는다. 행 오른쪽 단축키 열은 없다(다른 단축키가 후속 과제라서). 행은 이름만 보이고, 검색 중에는 그룹명이 오른쪽에 온다.

### 영역 범례

| 표식 | 영역 | 컴포넌트 / 토큰 | 메모 |
| --- | --- | --- | --- |
| 팝오버 | 전체 | `command-palette`: 폭 `size.palette`(620), 바탕 `color.surface.popover`, 안쪽 여백 18·간격 10(A §7, 토큰 없음 → Q2), 위에서 60px | 창 위에 떠 있음. 뒤 배경 블러·흐림 금지(`experience.avoid`) |
| A | 입력창 | 높이 36, `radius.tab`(9), 1px `color.accent.base` 테두리, 바탕 `color.surface.sheet`, 글꼴 12.8(역할 id 없음 → Q3) | 아이콘은 검색 돋보기 하나. placeholder `d2.palette.placeholder` "명령 입력…". 읽기 이름 `d2.palette.input_a11y` "명령 검색". 입력창 안에 포커스 |
| B | **닫기 컨트롤** (iteration 2) | `command-palette` anatomy "입력 36px(아이콘 · 입력 · 닫기)": `icon-button` `×`, 이름 `common.close` "닫기", 대상 24px 이상 | **Esc 키 이름 칩을 대신한다.** 누르면 닫히고 포커스는 연 곳으로 돌아간다(D1 3절). Esc 키도 팝오버 안에서는 닫는다(`command-palette.semantics`). 키 이름은 화면에 그리지 않는다 |
| P | **고정 명령 넷** (iteration 3) | `command-palette` anatomy "맨 위 고정 명령(‘이동…’ · ‘사이드바로’ · ‘탭 행으로’ · ‘패널로’)", 행 `size.row.menu`(32), `radius.row`(7) | 입력 바로 아래, 그룹 제목 "최근"보다 **위**에 고정. 순서와 카피 키: ‘이동…’(`d2.cmd.goto`) · ‘사이드바로’(`d2.cmd.goto_sidebar`) · ‘탭 행으로’(`d2.cmd.goto_tabbar`) · ‘패널로’(`d2.cmd.goto_panel`, (최종 정합) 키 있음). **열 때 선택 = 첫 고정 명령 ‘이동…’**(`color.overlay.selected`, 그림의 ▌) — 그래서 열자마자 Enter는 Go to 피커를 연다(§4). 뒤 셋은 실행하면 D1 3절 규칙대로 그 구역의 진입 위치로 간다: ‘사이드바로’ → 검색 필드, ‘탭 행으로’ → 활성 탭, ‘패널로’ → 첫 목록 행((최종 정합) 패널이 닫혀 있으면 마지막으로 연 패널, 처음이면 파일을 열고 첫 목록 행). 그룹 제목 문구 유무는 unresolved(Q11). 구분선은 `color.border.default`의 장식 구분선으로 그렸다 |
| C | 그룹 제목 | 높이 26, 글자 11.5 `typography_assets.roles.ui-meta`, `color.text.muted` | 그룹: 최근(`d2.group.recent`) / 탭 / 페인 / space / 에이전트 / 창 / 앱(`d2.group.*`). 근거 A §7엔 레이아웃·터미널·mod 그룹도 있으나 screens.md D2 목록에 없어 제외 |
| D | 행 | `size.row.menu`(32), 좌우 여백 6 / 안쪽 10(A §7), `radius.row`(7), 글자 12.8 | 선택된 행 `color.overlay.selected`. 한 번에 10행 보임 |
| 일치 글자 | 검색어 하이라이트 | `color.accent.base` + semibold | accent는 일치 글자·선택·포커스에만(`foundations.rules`) |

고정 명령 넷은 입력 칸이 비어 있을 때 맨 위에 있다(4행 × 32 = 128px, 열 때 보이는 10행 중 4행을 쓴다). 검색어를 쓸 때 계속 맨 위에 남는지(일치하지 않아도 남는지)는 graph에 없어 unresolved(Q11).

## 2. 검색 중 — 상태 ②

```
 |      +----------------------------------------------------+
 |      | [🔍] 탭▌                                      [×]  |
 |      |----------------------------------------------------|
 |      |  이동…                                             |   고정 명령 4행
 |      |  사이드바로                                        |   (검색 중에도 남는다는 건 가정)
 |      |  탭 행으로                                         |
 |      |  패널로                                            |
 |      |----------------------------------------------------|
 |      |  [탭] 새 탭 열기                    탭             |   일치 글자 accent
 |      |  [탭] 탭: claude · krill            탭             |
 |      |  [탭] 탭 닫기                       탭             |
 |      +----------------------------------------------------+
```

- 점수 순 퍼지 검색. 그룹 제목 대신 행 오른쪽에 그룹명. 일치한 글자만 `color.accent.base`, 나머지 `color.text.primary`.
- ↑/↓ 선택 이동, Enter 실행(팝오버 안 키). 닫기는 `×` 또는 Esc.
- 입력 중 입력 테두리는 계속 accent. 행이 10개 넘으면 스크롤, 선택 행은 항상 보이게.
- 결과 개수는 라이브로 알린다: `d2.live.results` "결과 {n}개".
- 위 그림에서 고정 명령을 검색 중에도 남겼는지는 Q11의 열린 부분이라 그림의 가정이다. 검색 중 첫 선택 행이 고정 명령인지 검색 결과인지도 graph에 없다(열 때만 ‘이동…’에서 시작한다고 정해졌다).

## 3. 결과 없음 — 상태 ③ (빈 결과, (iteration 3) `command-palette` error는 not-applicable)

```
 |      +----------------------------------------------------+
 |      | [🔍] zzzz▌                                    [×]  |
 |      |----------------------------------------------------|
 |      |  일치하는 명령이 없어요. 탭, space, 에이전트는       |
 |      |  이동…에서 찾아요.                                 |
 |      +----------------------------------------------------+
```

- 문구 `d2.empty.palette`: "일치하는 명령이 없어요. 탭, space, 에이전트는 이동…에서 찾아요."(No matching command. Find tabs, spaces and agents in Go to…). 13px, `color.text.muted`. (예전 문구 "일치하는 항목이 없어요. 장소는 이동 창에 있어요."는 폐기.) 라이브 안내 `d2.live.none` "일치하는 항목이 없어요".
- "이동…"은 Go to 피커를 가리키며 사이드바 상단 "이동…" 버튼(D1 R)이 항상 보인다.
- **오류 아이콘(✕원)·오류 색은 그리지 않는다.** (iteration 3) graph v5부터 `command-palette` `error`는 `not-applicable`("결과 없음은 빈 결과 문구로 보여 주며 오류 상태가 아니다")이고 `semantics`도 "오류가 아닌 빈 결과 문구"라고 쓴다. 이 그림이 그 선언과 같다(예전 "graph는 error로 선언"이라는 문장은 낡아 삭제). `color.status.blocked`도 쓰지 않는다. 입력 아래 문구는 보조 글자 `color.text.muted` 하나다(Q12 해소).
- 이동 창으로 건너가는 링크 제공 여부는 Q4.

## 4. Go to 피커 — 기본(응답 필요 맨 위)

```
 |      +----------------------------------------------------+
 |      | [A] 이동…                                  [B ×]   |  제목 15/600
 |      | [C 🔍] 탭, space, 에이전트로 이동…▌                 |  입력 36
 |      |----------------------------------------------------|
 |      | [D] ▣K krill                                       |  space 머리글(글자 마크 18)
 |      |   [E] ! 마이그레이션            응답 필요   claude |  응답 필요가 맨 위
 |      |   [E] ! 테스트 수정             응답 필요   codex  |
 |      |   ● 문서 정리                   끝남       gemini |
 |      |   ⠋ 빌드                                    claude |
 |      | ▣M melody                                          |
 |      |   ○ 셸                                             |
 |      | [F] + 새 탭                                        |
 |      | [F] + 새 space                                     |
 |      | [G] 조용한 space 2개 더 보기 ▾                      |
 |      +----------------------------------------------------+
```

| 표식 | 영역 | 컴포넌트 / 토큰 | 메모 |
| --- | --- | --- | --- |
| A | 제목 | `d2.goto.title` "이동…", `typography_assets.roles` 중 15/600 역할 없음 → Q3 | + 닫기 `×`(B, 이름 `common.close`). Esc 칩은 없다(iteration 2) |
| C | 입력 | 높이 36, 검색 아이콘 15, placeholder `d2.goto.placeholder` "탭, space, 에이전트로 이동…", 읽기 이름 `d2.goto.input_a11y` "이동할 곳 검색" | |
| D | space 머리글 | 18px 글자 마크(첫 글자), space 색칩 색은 `space-row` 팔레트 | 마크 색은 space 6색(토큰 없음 → Q5) |
| E | 탭 행 | `goto-picker` 행: `size.row.menu`(32) `status-mark` → 이름 → "응답 필요"/"끝남"(글자 11) → 에이전트 이름(글자 11, `color.text.muted`). 읽기 이름 `d2.goto.row_a11y` "{name}, {status}, {agent}" | 응답 필요 = `!` + 글자 `color.status.blocked`((최종 정합) 단 **선택 행에서는 모든 글자를 `color.text.primary`로 그리고 응답 필요는 `!` 표시와 글자로 나타낸다**(`components_states.rules`), blocked 글자는 선택 바탕 popover 위 3.89:1이라 쓰지 않는다), 끝남 = `●`(`color.status.done`), 작업 중 = 스피너, 대기 = 빈 원. **(iteration 2) `!`와 `●`는 각각 응답 필요·끝남 전용**이며 피커 행에서 서로 바꿔 쓰지 않는다. 피커는 `color.surface.popover` 위라 응답 필요 알약 바탕(`color.status.blocked-chip`)을 쓰지 않고 상태색 글자+아이콘으로 그린다(popover 위 5.12:1, 바탕 합성 시 4.12:1 실패 → `foundations.rules`) |
| F | 만들기 | "+ 새 탭"(`d1.tab.new`), "+ 새 space"(`d1.spaces.new`) | 선언은 research만 근거. "+ 새 space"의 결과는 D1 Q17과 같은 미결정 |
| G | 접힌 항목 | `d2.goto.quiet_more` "조용한 space {n}개 더 보기" | space 접기 기준 Q6 |

(iteration 3) **선택·hover 행 위의 대기(idle) 마크**: 선택 행은 `color.overlay.selected`, hover는 선택 이동과 같다(`command-palette` / `goto-picker` hover not-applicable). 대기 행이 선택되면 빈 원 `○`를 `color.status.idle`이 아니라 `color.text.muted`로 그린다(`components_states.rules`). (최종 정합) 이 면의 실제 값: 선택 바탕 위 `color.text.muted`는 popover 3.98:1(raised면 3.59:1)으로 비텍스트 3:1 이상이고, 규칙 문구의 "4.78:1 이상"은 sheet 값이라 popover에는 맞지 않는다. 마크가 아닌 글자의 대비는 아래 Q13.

```
 |      |   ○ 셸                                             |   기본 바탕(popover): ○ = color.status.idle (2.77:1, 알려진 열린 문제 Q14)
 |      | ▌ ○ 셸                                             |   선택(overlay.selected): ○ = color.text.muted
```

정렬: space별로 묶고, 응답 필요가 있는 탭이 **전체 맨 위**(`goto-picker.semantics`, `experience.principles`). 응답 필요 행은 소속 space 머리글 아래 그대로 있으되 space 그룹 순서도 응답 필요 space가 앞선다(그룹 순서 상세 Q6).

### Go to 피커 상태

| 상태 | 처리 |
| --- | --- |
| ① 빈 입력 | 위 그림. (iteration 3) 첫 선택 행 = 맨 위 응답 필요 탭. 응답 필요 → 끝남 → 작업 중 → 대기 순 |
| ② 검색 중 | 일치 글자 `color.accent.base`, 일치하는 탭만, 응답 필요가 있으면 여전히 위. space 머리글은 일치 항목이 있는 것만. 결과 수 `d2.live.results` |
| ③ 결과 없음 | `d2.goto.empty` "일치하는 탭, space, 에이전트가 없어요". (예전에 팔레트 문구를 그대로 가져와 "장소는 이동 창에 있어요"가 피커 안에서 자기 자신을 가리키던 문제는 문구를 분리해 해소.) 오류 기호는 ③ 팔레트와 같은 이유로 그리지 않았다 |
| Loading | `command-palette`/`goto-picker` loading `not-applicable`(graph: 즉시 반응하는 로컬 동작) |
| Success | `not-applicable`(graph: 결과가 화면 이동으로 바로 보임) |
| Skeleton | 선언 없음. 그리지 않음(unresolved) |
| Empty(space·탭이 하나도 없음) | 선언 없음 = unresolved(Q7). 만들기 행(+ 새 탭 / + 새 space)만 보이는 것이 자연스러우나 임의로 채우지 않음 |

## 5. 키보드와 포커스

- 포커스의 모든 규칙(어디서 시작하고, 닫으면 어디로 돌아가고, 착지하면 어디로 가는지)은 D1 3절 "포커스 이동 규칙" 하나다. 이 절은 팝오버 안의 것만 적는다.
- 열기: 터미널에서 ⌘⇧P / Ctrl+Shift+P(팔레트). 그 밖에는 보이는 UI: 팔레트 = 사이드바 검색 필드 "검색 또는 실행"(D1 Q; 레일에서는 아이콘 버튼) 클릭/Enter. Go to = 팔레트 명령 "이동…" 또는 사이드바 상단 "이동…" 아이콘 버튼(D1 R) 클릭/Enter.
- 팝오버 안: 입력(열리자마자 포커스) → ↑/↓로 목록 행 이동(Tab 대신 화살표) → Enter 실행 → 닫기 `×` 또는 Esc. `color.focus.ring` 2px는 키보드로 이동한 행·닫기 `×`에 표시(`command-palette` focus-visible).
- (iteration 3) 팔레트를 열면 선택은 첫 고정 명령 "이동…"에서 시작한다(`command-palette` semantics). 고정 명령 "사이드바로"·"탭 행으로"·"패널로"를 실행하면 포커스가 그 구역의 진입 위치에 선다(규칙): 사이드바 → 검색 필드, 탭 행 → 활성 탭, 패널 → 첫 목록 행. (최종 정합) 패널이 닫혀 있으면 "패널로"가 마지막으로 연 패널(처음이면 파일)을 열고 첫 목록 행에 선다. 진입 위치는 D1 3절 규칙이 정한 것이며 이 문서가 다시 정하지 않는다. ↑/↓로 "이동…" → "사이드바로" → "탭 행으로" → "패널로" 순이다.
- 닫은 뒤: 연 곳으로 돌아간다(규칙). 이동을 실행했으면 그 에이전트 페인 터미널(규칙의 "착지").
- 마우스: 행 hover는 선택 이동과 같다(`command-palette` hover not-applicable).
- 접근성: 입력은 combobox, 목록은 listbox 패턴, 선택 행이 활성 descendant. 응답 필요 행은 "이름, 응답 필요, 에이전트"로 낭독. 대비는 `foundations.contrast_pairs`에 선언돼 있다: `color.text.primary` / `color.text.muted` vs `color.surface.popover`(인덱스 11, 12), `color.status.blocked` vs popover(16), `color.border.control` vs popover(20), `color.accent.base` vs popover(15).

## 6. Wow path: 보이는 버튼으로 응답 필요 → 포커스된 페인

```
[사이드바 "이동…" 버튼 클릭/Enter]  ->  Go to 피커 열림, 입력에 포커스, 첫 선택 행 = 맨 위 [응답 필요] 탭
[Enter]         ->  해당 탭 활성 + 페인 accent 1px 테두리 + 터미널이 입력 받음
[응답 입력]     ->  행 상태 마크가 응답 필요 -> 작업 중 스피너
```

- 첫 선택 행이 가장 위의 응답 필요 탭이어야 "열고 Enter 한 번"이 성립한다. 응답 필요가 없으면 첫 선택은 끝남 → 작업 중 순.
- 피커를 거치지 않는 지름길은 D1 응답 필요 묶음 제목의 "응답 필요 에이전트로 이동" 버튼(`agent-section-header`)이다. 같은 위치로 간다(`journey.mmd` D1 → D2).
- (iteration 3) 터미널에서 키보드만으로 시작하는 길: ⌘⇧P / Ctrl+Shift+P → (선택이 "이동…"에서 시작하므로) Enter → Go to 피커의 첫 선택 행 = 맨 위 응답 필요 탭 → Enter. 키 3개, 클릭 0회. 다른 길: "사이드바로"는 검색 필드에 선 뒤 ↑/↓로 K2에 닿는 것이라 Q18에 걸려 키 수를 확정하지 않는다.

## 열린 질문

- Q1. (iteration 2) 앱 단축키는 ⌘⇧P / Ctrl+Shift+P 하나만 확정. 다른 전역 단축키와 팔레트 행 단축키 열은 후속 과제. graph `command-palette` anatomy에는 단축키가 이미 없다(해소).
- Q2. 팝오버 안쪽 여백 18, 행 좌우 6/10, 그룹 제목 높이 26에 대응하는 토큰이 없다.
- Q3. 12.8px(입력·행), 15px(피커 제목), 11px 글꼴 역할 id가 `typography_assets.roles`에 없다. 한글 글꼴 `hangul-ui` unresolved.
- Q4. Go to 피커의 "결과 없음"에서 두 창 사이 전환 방법(링크 제공 여부).
- Q5. space 글자 마크 18px의 색 토큰(space 6색 팔레트)이 `foundations`에 없다.
- Q6. "조용한 space N개"의 기준(조용함 정의)과 space 그룹 순서.
- Q7. 팔레트 최근 항목이 없을 때, 탭·space가 하나도 없을 때의 빈 상태.
- Q8. (해소) 닫은 뒤 포커스 복귀 = 연 곳으로 돌아간다(D1 3절 규칙).
- Q9. (해소) `color.text.primary`/`color.text.muted` vs `color.surface.popover` 대비 쌍은 contrast_pairs 인덱스 11, 12에 선언됐다.
- Q10. 팝오버 뒤 어둡게 하는 스크림 유무. 블러 금지만 선언돼 있어 그리지 않았다. 가로 중앙 정렬도 A §7에 명시되지 않아 중앙으로 가정했다.
- Q11. (최종 정합) 고정 명령 넷의 카피 키는 모두 `copy/strings.json`에 있다: `d2.cmd.goto`(이동…) · `d2.cmd.goto_sidebar`(사이드바로) · `d2.cmd.goto_tabbar`(탭 행으로) · `d2.cmd.goto_panel`(패널로)(예전 제안 이름 `d2.cmd.to_sidebar` / `d2.cmd.to_tabs`는 폐기). 구역 진입 위치(검색 필드 / 활성 탭 / 첫 목록 행)는 v6 규칙이 정했다(해소). 남은 것: 고정 행을 묶는 그룹 제목 유무, 검색 중에도 남는지와 검색 중 첫 선택 행, 한글 입력 조합 중 Enter 처리.
- Q12. (iteration 3 해소) `command-palette` error(결과 없음)는 graph v5부터 not-applicable이고 매니페스트도 같다. 이 문서는 ✕원·오류색을 그리지 않았다.
- Q13. (최종 정합) 선택 행 글자는 `components_states.rules`로 정해졌다: 팝오버 안 선택 행의 모든 글자는 `color.text.primary`(popover 선택 바탕 위 9.80:1)이고 응답 필요는 `!` 표시(그래픽 3:1 이상)와 글자로 나타낸다. 이로써 muted 3.98:1·blocked 글자 3.89:1(4.5:1 미달)은 쓰지 않는다. 남은 것: 이 대비 쌍이 `foundations.contrast_pairs`에 선언돼 있지 않다(값 문제 아님, 선언 누락).
- Q14. (최종 정합 신규, 알려진 열린 문제) 팝오버 기본 바탕(선택 아님)의 대기 마크 `color.status.idle`은 popover 위 2.77:1로 비텍스트 3:1에 미달한다(a11y iter3 C4). 규칙은 hover·선택 바탕만 덮는다. 이 문서는 새 토큰·색을 정하지 않고 그림에 값만 적었다.
