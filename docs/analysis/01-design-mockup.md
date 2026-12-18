# krill 디자인 목업 명세

출처: Drive 「krill ADE 레이아웃 개선」(krill.html, 2026-12-14)

이 문서는 사용자가 만든 krill UI 목업을 구현과 검수의 기준으로 옮긴 명세입니다. 이전 네이티브(gpui) 구현이 목업과 달라졌으므로, 다음 구현은 이 문서의 수치·색·문구·상태를 그대로 따릅니다. 수치는 목업 HTML의 인라인 스타일과 CSS 변수에서 그대로 옮겼습니다. 소스에 없고 화면이나 맥락에서 짐작한 내용에는 "(추정)"을 붙였습니다.

## 요약

1. 목업은 화면 29개입니다. 데스크톱 12개(1440×900), 모바일 16개(390×844), 로고 시트 1개입니다. 데스크톱 화면은 모두 같은 컴포넌트(`Main`) 하나를 초기 상태만 바꿔 그렸고, 모바일 화면도 컴포넌트(`Mobile`) 하나를 같은 방식으로 그렸습니다. 그래서 화면 사이의 공통 크롬은 수치까지 똑같습니다.
2. 데스크톱 골격은 위 헤더 48px, 왼쪽 패널 260px(Agents·Spaces 탭), 가운데 작업 영역(탭 행 40px), 오른쪽 패널 340px(Tickets·Files·Git 탭), 아래 상태 표시줄 30px입니다. 모바일 골격은 큰 제목 헤더와 떠 있는 알약형 하단 탭 3개(Teams·Tickets·Spaces)이고, 세션 화면은 뒤로 가기 헤더와 가로 탭 줄을 씁니다.
3. 제품 개념은 "에이전트 팀"입니다. 한국어 이름을 가진 팀원(서하, 태오, 하린, 민재, 도윤, 지안)이 팀(Release, Platform, Docs)에 속하고, 각자 엔진(Claude Code·Codex·Gemini CLI)과 상태(Needs you·In progress·Done·Idle)를 가집니다. 일은 티켓(`KRL-xx`)으로 주고받고, 팀·에이전트마다 노드형 워크플로우가 있습니다.
4. 색은 CSS 변수 36개(다크·라이트 두 벌)와 하드코딩 색 몇 개로 이뤄집니다. 강조색 기본값은 `#E8B86B`(호박색)이고, 라이트 모드에서도 바뀌지 않습니다. 글꼴은 Inter + Noto Sans KR(UI), JetBrains Mono(코드)입니다.
5. 화면에 보이는 UI 문구는 거의 모두 영어이고 팀원 이름만 한국어입니다. 문구를 한국어로 바꿀지, 웹 글꼴을 그대로 쓸지 등 목업만으로 정할 수 없는 항목은 7.2절에 미결정 질문으로 모았습니다.

---

## 1. 출처와 읽는 법

### 1.1 화면 목록

목업의 각 화면은 같은 컴포넌트에 서로 다른 초기 속성(prop)을 넘겨 그린 것입니다. 구현에서는 이 속성을 "그 화면에 들어가는 상태"로 읽으면 됩니다.

| ID | 제목 | 크기 | 컴포넌트·초기 속성 |
|---|---|---|---|
| `ce2d926c` | 데스크톱 · 터미널 | 1440×900 | `Main` 기본값(`initialTab="term"`, 오른쪽 Tickets) |
| `dfa57a3b` | 데스크톱 · 에이전트 | 1440×900 | `initial-tab="chat"` |
| `e592074b` | 데스크톱 · 브라우저 | 1440×900 | `initial-tab="browser"` |
| `ec1dd073` | 데스크톱 · Git 패널 | 1440×900 | `initial-tab="term"`, `initial-rtab="git"` |
| `cf1d2519` | 데스크톱 · + 새 탭 메뉴 | 1440×900 | `initial-menu=true`, `initial-tab="term"` |
| `124a1d0a` | 데스크톱 · 팀원(봇) 설정 | 1440×900 | `initial-bot=true`(서하) |
| `444687ac` | 데스크톱 · 칸반 보드 | 1440×900 | `initial-kanban=true` |
| `7416a9cc` | 데스크톱 · 라이트 모드 | 1440×900 | `initial-theme="light"` |
| `ad0fbf1d` | 데스크톱 · 설정 | 1440×900 | `initial-settings=true`(Connected AI 탭) |
| `ac391614` | 데스크톱 · 새 팀 | 1440×900 | `initial-team-new=true` |
| `82a60330` | 데스크톱 · 팀 워크플로우 | 1440×900 | `initial-wf="team"`(Release) |
| `e9b8c9f4` | 데스크톱 · 에이전트 워크플로우 | 1440×900 | `initial-wf="agent"`(서하) |
| `9a2f3c60` | 모바일 · 팀 | 390×844 | `Mobile` 기본값(`screen="agents"`) |
| `4edadf07` | 모바일 · 세션 터미널 | 390×844 | `screen="term"` |
| `f3ee5817` | 모바일 · 세션 에이전트 | 390×844 | `screen="chat"` |
| `44c230af` | 모바일 · 세션 브라우저 | 390×844 | `screen="browser"` |
| `2789fd62` | 모바일 · 티켓 | 390×844 | `screen="tickets"` |
| `61bba142` | 모바일 · 스페이스 | 390×844 | `screen="spaces"` |
| `8de3a719` | 모바일 · 변경 사항 | 390×844 | `screen="git"` |
| `72c075a8` | 모바일 · + 새 탭 시트 | 390×844 | `screen="term"`, `sheet=true` |
| `1345f409` | 모바일 · 팀원 설정 | 390×844 | `bot-edit=true`(서하) |
| `99fbb3f5` | 모바일 · 칸반 보드 | 390×844 | `screen="tickets"`, `kanban=true` |
| `f7b04e16` | 모바일 · 라이트 모드 | 390×844 | `theme="light"`(팀 화면) |
| `1261ec55` | 모바일 · 라이트 세션 | 390×844 | `theme="light"`, `screen="chat"` |
| `f5eae59e` | 모바일 · 설정 | 390×844 | `settings=true` |
| `1c815543` | 모바일 · 새 팀 | 390×844 | `team-new=true` |
| `3870d656` | 모바일 · 팀 워크플로우 | 390×844 | `wf="team"` |
| `c5f57014` | 모바일 · 에이전트 워크플로우 | 390×844 | `wf="agent"` |
| `b7f637b2` | 로고 | 1440×640 | 독립 시트 |

두 컴포넌트에는 `accent` 속성도 있습니다. 기본값은 `#E8B86B`이고, 선택지는 `#E8B86B`, `#8FB4FF`, `#7FD1A0`, `#C9A2F2`입니다. 목업의 모든 화면은 기본값으로 그려졌습니다.

### 1.2 이 문서의 표기

- `var(--x)`는 2장의 색 토큰입니다. 다크·라이트 값은 2.1절 표를 봅니다.
- `accent`는 강조색 속성(기본 `#E8B86B`)입니다.
- 크기는 CSS px입니다. "h36"은 높이 36px, "r8"은 모서리 반경 8px, "p 12 14"는 padding(위아래 12, 좌우 14)입니다. "12/600"은 글자 크기 12px, 굵기 600입니다.
- 문구는 목업 원문을 바꾸지 않고 따옴표나 코드 서식으로 옮겼습니다. 가운뎃점(`·`), 말줄임표(`…`), 화살표(`→`, `↑`, `↓`)도 원문 그대로입니다.
- 목업에 들어 있던 실제 계정·호스트명·내부 IP는 개인 정보라 `<host>`, `<account>`, `100.x.x.x` 같은 자리표시자로 바꿨습니다. 구현에서는 데몬이 주는 실제 값을 씁니다.

---

## 2. 개요

### 2.1 정보 구조

```
데스크톱
┌ 헤더 48 ─ 로고·krill ─────────────────────── Needs you 2 · ⚙ ┐
├ 왼쪽 260 ──────┬ 가운데(나머지) ─────────────┬ 오른쪽 340 ─────┤
│ Agents | Spaces│ 탭 행 40: 탭들 + ＋ … ⧉ ⋯   │ Tickets|Files|Git│
│  팀 > 팀원      │ 탭 내용: 터미널/에이전트/브라우저│  목록·패널       │
├────────────────┴─────────────────────────────┴─────────────────┤
└ 상태 표시줄 30 ─ 버전 · 사용량 C/X/G · ↻ ──── ☕ · 서버 · 터미널 · 데몬 ┘

모바일
탭 화면: 큰 제목(Teams/Tickets/Spaces/Changes) + Git·⚙·🔍 → 본문 → 떠 있는 하단 탭(Teams·Tickets·Spaces)
세션 화면: ‹ 이름/경로 ⋮ → 가로 탭 줄 + ＋ → 터미널/에이전트/브라우저
전체 화면 오버레이: 설정, 칸반, 워크플로우 / 아래 시트: 새 탭, 팀원 설정, 새 팀
```

| 영역 | 데스크톱 | 모바일 |
|---|---|---|
| 팀·팀원 목록 | 왼쪽 패널 Agents 탭 | 하단 탭 Teams |
| 스페이스(저장소·워크트리) | 왼쪽 패널 Spaces 탭 | 하단 탭 Spaces |
| 세션 탭(터미널·에이전트·브라우저) | 가운데 탭 행 | 세션 화면의 가로 탭 줄 |
| 티켓 | 오른쪽 패널 Tickets 탭, 칸반 대화상자 | 하단 탭 Tickets, 칸반 전체 화면 |
| 파일 | 오른쪽 패널 Files 탭 | 없음 |
| Git | 오른쪽 패널 Git 탭 | 헤더 Git 아이콘 → Changes 화면 |
| 사용량 | 상태 표시줄 C/X/G 칩, 설정 Connected AI | 팀 화면 위 사용량 카드, 설정 |
| 설정 | 헤더 ⚙ → 대화상자(4개 섹션) | 헤더 ⚙ → 전체 화면 |
| 워크플로우 | 팀·팀원 행의 워크플로우 버튼 → 전체 화면 노드 편집기 | 팀 머리의 "Workflow" → 단계 목록 |

### 2.2 목업이 전제하는 개념

| 개념 | 목업에서 보이는 모습 |
|---|---|
| 팀(Team) | `Release`(3명), `Platform`(2명), `Docs`(1명). 접고 펼 수 있고 팀마다 워크플로우가 있습니다. 새 팀에는 색(보라·파랑·초록·주황)과 한 글자 아이콘이 있습니다. |
| 팀원(Member, 봇) | 한국어 이름, 이름 첫 글자 아바타, 역할, 엔진, 상태, 한 줄 메시지, 맡은 티켓을 가집니다. 한 사람이 여러 팀에 속할 수 있고 팀장은 ★로 표시합니다("A member can be on several teams. The star marks the team lead."). |
| 엔진 | `Claude Code`(C, Anthropic), `Codex`(X, OpenAI), `Gemini CLI`(G, Google). 정사각형 글자 표식으로 구분합니다. |
| 상태 | `Needs you`(빨강), `In progress`(호박), `Done`(파랑), `Idle`(회색), `Abort`(회색, 화면에는 나오지 않음). |
| Needs you | 사람의 확인·승인이 필요한 상태입니다. 헤더 알약 "Needs you 2", 탭의 빨간 점, 빨간 메시지, 칸반 필터, 워크플로우 Human check 노드로 이어집니다. |
| 티켓 | `KRL-37`~`KRL-46`. 제목, 키, 태그(GUI·Editor·Windows·Wiki·Release), 담당자를 가집니다. 열은 To do·In progress·Review·Done입니다. |
| 스페이스 | 저장소 하나(`krill`, `inho-team/krill`)와 그 아래 워크트리 트리입니다. 워크트리마다 담당 팀원 아바타가 붙습니다. |
| 세션 탭 | 터미널(`zsh · st`, `cargo build`), 에이전트(`서하`, `도윤`), 브라우저(`localhost:5173`). 에이전트 탭은 상태 점을 가집니다. |
| 워크플로우 | Trigger·Agent·Flow·Human·Action 노드로 된 그래프입니다. 변수(`$vars.*`, `$team.*`, `$env.*`, `$trigger.*`, `$node[...]`)를 `{{ }}`로 끼워 씁니다. 실행 기록("Recent runs")이 있습니다. |
| 사용량 미터 C/X/G | 엔진별 첫 번째 한도의 %입니다(C 62%, X 28%, G 34%). 80% 이상이면 빨강, 60% 이상이면 강조색, 그 밑은 초록입니다(막대 기준). |
| caffeinate | 상태 표시줄의 컵 아이콘 토글입니다. 켜져 있으면 강조색입니다(기본 켜짐). |
| 원격 데몬 | 상태 표시줄 "3"(플러그 아이콘), 설정 "Daemons · remote". 이 컴퓨터 + 원격 3대입니다. |
| 폰 크기 세션 | 모바일 터미널 첫 줄 "Phone size · restores 5 min after you leave", 데스크톱 설정 "Restore phone-size sessions". |

### 2.3 목업 데이터

여러 화면이 같은 데이터를 씁니다. 화면을 맞춰 볼 때 아래 값을 기준으로 삼습니다.

**팀원**

| 팀 | 이름 | 첫 글자 | 아바타색 | 역할 | 엔진 | 상태 | 메시지 | 티켓 |
|---|---|---|---|---|---|---|---|---|
| Release | 서하 | 서 | `#D0694A` | Release manager | claude | work | `Writing 0.3.1 release notes…` | KRL-40 |
| Release | 태오 | 태 | `#4B76D1` | Build engineer | claude | done | `Fixed recursive MSVC runtime DLL search` | KRL-37 |
| Release | 하린 | 하 | `#348F63` | QA | gemini | idle | `Waiting for the next ticket` | KRL-38 |
| Platform | 민재 | 민 | `#8455C9` | Backend developer | claude | work | `Cleaning up crate dependencies` | KRL-42 |
| Platform | 도윤 | 도 | `#5B6675` | Windows engineer | codex | need | `Needs permission for a hands-on check` | KRL-44 |
| Docs | 지안 | 지 | `#B8507A` | Docs reviewer | claude | need | `Which of the 3 wiki branches should I merge into?` | KRL-46 |

서하는 "현재 선택된 팀원"이라 행 배경이 `var(--hover)`입니다.

**티켓**

| 키 | 제목 | 태그 | 담당 | 칸반 열 | 비고 |
|---|---|---|---|---|---|
| KRL-40 | Record 0.3.1 release notes and Mac mini · file server install results | Release | 서하(C) | In progress | |
| KRL-42 | Clean up crate dependencies | GUI | 민재(C) | In progress | 오른쪽 목록에는 없음 |
| KRL-44 | Hands-on Windows check for orchestration tier slots | Windows | 도윤(X) | In progress | `Needs you` |
| KRL-41 | Verify open hands-on items in GUI plans 1·3–7 | GUI | Unassigned | To do | |
| KRL-45 | Editor plan 5 — hands-on check of repo search · replace | Editor | Unassigned | To do | 모바일 목록에는 없음 |
| KRL-46 | Review and tidy wiki branches · bundles | Wiki | 지안(C) | To do | `Needs you` |
| KRL-43 | Review desktop 3b results | GUI | 하린(G) | Review | `PR #52` |
| KRL-37 | Find MSVC runtime DLLs recursively | Windows | 태오(C) | Done | |
| KRL-38 | Record desktop 3b results | GUI | 하린(G) | Done | 칸반에만 있음 |

**세션 탭**(데스크톱 순서. 모바일에는 5번이 없습니다)

| # | 종류 | 이름 | 점 |
|---|---|---|---|
| 1 | term | `zsh · st` | 없음 |
| 2 | chat | `서하` | work(강조색) |
| 3 | browser | `localhost:5173` | 없음 |
| 4 | chat | `도윤` | need(`#F2685E`) |
| 5 | term | `cargo build` | 없음 |

---

## 3. 디자인 토큰

### 3.1 색 토큰

두 컴포넌트가 같은 표를 씁니다. 루트 요소에 `.kr` 클래스를, 라이트 모드면 `.kr.light`를 붙입니다. 역할 열은 목업에서 그 토큰이 실제로 쓰인 곳입니다.

| 토큰 | 다크 | 라이트 | 역할 |
|---|---|---|---|
| `--engc` | `#E39A6B` | `#B4592C` | Claude 엔진 표식 글자색 |
| `--bg` | `#0E0F12` | `#FAFAF8` | 앱 바탕, 가운데 작업 영역, 활성 탭 배경, 입력란 배경, 칸반 열 |
| `--panel` | `#121419` | `#F3F3F0` | 헤더, 좌우 패널, 탭 행, 상태 표시줄, 칸반·설정 대화상자, 워크플로우 상단·좌우 패널 |
| `--surface` | `#15171C` | `#FFFFFF` | 카드, 컴포저, 도구 호출 카드, 브라우저 주소창, 워크플로우 노드, 세그먼트 바탕 |
| `--hover` | `#1C1F26` | `#E9E9E5` | `.row` hover, 선택된 팀원·워크트리 행, 정지 버튼, 원격 ref 칩 |
| `--active` | `#1F2330` | `#E4E8F3` | 선택된 세그먼트·설정 메뉴·필터 알약, 사용자 말풍선, 선택된 칩·카드, caffeinate 켜짐, 선택된 커밋 |
| `--line` | `#23262D` | `#E2E2DE` | 기본 경계선·구분선, 진행 막대 바탕 |
| `--line2` | `#2A2E36` | `#D5D5D0` | 버튼·입력란 테두리, 메뉴 구분선, 점선 버튼, 트리 가이드 세로선, 캔버스 점 |
| `--line3` | `#2E323B` | `#CFCFC9` | 메뉴·대화상자·시트 테두리, 정지 버튼 테두리, 원격 ref 테두리 |
| `--line4` | `#3A3F49` | `#BDBDB6` | 트리 가이드 글자(`├ └ │`), 워크플로우 연결선·포트, 시트 손잡이 |
| `--text` | `#E6E8EC` | `#17181B` | 기본 글자 |
| `--text2` | `#D4D7DD` | `#2A2C31` | 터미널 출력, 에이전트 답변, 커서 블록 |
| `--text3` | `#C9CDD4` | `#3A3D44` | 보조 제목, 아이콘 버튼, 팀 이름, 라벨 |
| `--text4` | `#A9AFBA` | `#565B64` | 팀원 메시지(보통), 꺼진 칩, 보조 버튼 글자 |
| `--muted` | `#8A909C` | `#6A6F79` | 개수, 메타, 비활성 탭, 플레이스홀더 성격 글자 |
| `--muted2` | `#6B717C` | `#8D9199` | Idle 점, 병합된 브랜치, To do 열 점 |
| `--muted3` | `#5E636D` | `#A3A6AC` | 비활성 탭의 닫기 ×(가장 흐림) |
| `--green` | `#7FD1A0` | `#1E8049` | Done(도구), Connected·Running, 추가(A), 브랜치 아이콘, Trigger |
| `--blue` | `#8FB4FF` | `#2D5BC9` | Done 상태, 링크, GUI 태그, 터미널 단축키 글자, Action |
| `--purple` | `#C9A2F2` | `#7442B8` | Review 열, Wiki 태그, 변수, Flow, 팀 아이콘 |
| `--hash` | `#E8C468` | `#956800` | 커밋 해시, `In progress` 배지 글자, 수정(M) |
| `--ref` | `#F08C7E` | `#B4432F` | 터미널 로그의 ref 괄호 |
| `--redtext` | `#F59A92` | `#B3261E` | Needs you 글자, 경고 메시지, 위험 동작 |
| `--redbg` | `#2A1A1A` | `#FBE8E6` | Needs you 배지·알약 배경, Human 아이콘 바탕 |
| `--redrow` | `#1A1516` | `#FDF1F0` | 빨간 행 배경(목업 화면에는 쓰이지 않음) |
| `--redline` | `#5A2E2B` | `#F0C2BD` | 위험 버튼·Not pushed 칩 테두리 |
| `--tagblue` | `#1E2638` | `#E5ECFB` | GUI 태그, Done 배지, Gemini 표식 바탕, Action 아이콘 바탕 |
| `--taggreen` | `#22302A` | `#E2F3E8` | Editor 태그, Trigger 아이콘 바탕 |
| `--tagamber` | `#2D2418` | `#F9EDD8` | Windows 태그, In progress 배지, Claude 표식 바탕, tag ref 칩 |
| `--tagpurple` | `#2A2236` | `#EFE6F9` | Wiki 태그, Flow 아이콘 바탕, 변수 칩, 새 팀 아이콘 |
| `--taggray` | `#2A2A2A` | `#ECECE8` | Release 태그, Idle 배지, Codex 표식 바탕, 미배정 표식, 노드 종류 알약 |
| `--amberline` | `#4A3A22` | `#E8CF9F` | 모바일 권한 요청 카드 테두리, tag ref 칩 테두리 |
| `--amberbg` | `#2A2318` | `#F9EDD8` | 데스크톱 에이전트 답변 아바타 바탕 |
| `--amberrow` | `#1F1A12` | `#FDF7EC` | 모바일 권한 요청 카드 배경 |
| `--menu` | `#1A1D23` | `#FFFFFF` | 팝오버 메뉴, 대화상자(팀원 설정·새 팀), 아래 시트, 모바일 하단 탭 |

**변수가 아닌 고정 색**(라이트 모드에서도 그대로입니다)

| 값 | 쓰임 |
|---|---|
| `accent` `#E8B86B` | 활성 탭 윗줄·밑줄, 주 버튼 배경, work 점, 선택 테두리, 하단 탭 활성 글자, caffeinate 켜짐, 슬라이더, Git 배지 바탕 |
| `#F2685E` | need 점(탭·메뉴·티켓 담당자), "Needs you" 알약의 점, 80% 이상 사용량, 워크플로우 실패 연결선·라벨, Human 팔레트 색 |
| `#1A1408` | 강조색 버튼과 Git 배지 위 글자 |
| `#FFFFFF` | 아바타 글자 |
| `#E8B86B` | Windows 태그 글자, tag ref 칩 글자, Git 그래프 4번 레인(강조색과 같은 값이지만 별도 하드코딩) |
| `#8FB4FF`, `#7FD1A0`, `#C9A2F2` | Git 그래프 1~3번 레인 선(SVG에 하드코딩) |
| `#F07454` | 로고 새우색, 설정 강조색 견본 2번, 새 팀 색 견본 4번 |
| `#B9D0FF` | 링크 hover(`a:hover`) |
| `#F4F4F2`, `#1B1C1F`, `#55595F`, `#E4E4E0` | 브라우저 탭 안의 예시 웹 페이지(배경·제목·본문·자리표시 블록) |
| 팀원 아바타색 | 2.3절 표 |

**그림자와 가림막**

| 대상 | 값 |
|---|---|
| 새 탭 메뉴(데스크톱) | `0 12px 32px rgba(0,0,0,.5)` |
| 그 밖의 팝오버(브랜치 메뉴, 실행 중 서버, 엔진 목록) | `0 12px 32px rgba(0,0,0,.35)` |
| 대화상자(팀원 설정, 칸반, 설정, 새 팀) | `0 24px 60px rgba(0,0,0,.45)` |
| 컴포저 | `0 1px 0 rgba(0,0,0,.08)` |
| 워크플로우 노드 | 기본 `0 1px 2px rgba(0,0,0,.15)`, 선택 `0 0 0 3px rgba(232,184,107,.25)` |
| 모바일 하단 탭 | `0 10px 28px rgba(0,0,0,.28)` |
| 가림막(scrim) | 데스크톱 `rgba(0,0,0,.5)`, 모바일 시트 `rgba(0,0,0,.55)` |

### 3.2 글꼴

| 항목 | 값 |
|---|---|
| UI 글꼴 | `Inter, 'Noto Sans KR', system-ui, sans-serif` |
| 코드 글꼴(`.mono`) | `'JetBrains Mono', ui-monospace, monospace` |
| 불러오는 굵기 | Inter 400·500·600, Noto Sans KR 400·500·600, JetBrains Mono 400·500(Google Fonts) |
| 기본 크기 | 데스크톱 13px, 모바일 14px. 줄 높이는 지정하지 않은 곳에서 브라우저 기본(`normal`) |
| 섹션 라벨(`.lbl`) | 11px / 600 / `letter-spacing: .06em` / `var(--muted)`. 데스크톱만 `text-transform: uppercase`(모바일은 대소문자 그대로) |

쓰인 글자 크기와 굵기는 다음과 같습니다.

| 크기 | 데스크톱 주요 쓰임 | 모바일 주요 쓰임 |
|---|---|---|
| 8.5·9·9.5 | 사용량 칩 표식, 팀원 행 엔진 표식, 모델 버튼 표식 | Git 배지 숫자, 모델 버튼 표식 |
| 10·10.5 | 노드 실행 배지, 변수 형식, 상태 배지, 커밋 메타 | 엔진 표식, 실행 배지 |
| 11·11.5 | 개수, 메타, 라벨, 단축키, Git 동작 칩 | 하단 탭 라벨, 커밋 메타, 단계 메모 |
| 12·12.5 | 본문 보조, 탭 이름, 목록 항목, 입력란 | 터미널, 메타, 보조 설명 |
| 13·13.5 | 기본 본문, 팀원 이름, 메뉴 항목, 설정 행 제목 | 메시지, 탭 이름, 버튼 |
| 14·14.5 | 컴포저 입력, 로고 글자, 엔진 이름 | 기본 본문, 티켓 제목, 단계 제목 |
| 15·16·17 | 대화상자 제목(16), 설정 제목(17), 워크플로우 소유자(15) | 팀원 이름(15), 세션 제목(16), 시트 제목(17) |
| 18·20·22 | 새 팀 아이콘(18), 팀원 아바타 큰 것(20), 브라우저 예시 제목(22) | 칸반·설정 제목(20), 탭 화면 큰 제목(22) |

굵기는 400·500·600을 기본으로 씁니다. 700은 엔진 표식, Git 배지, 새 팀 아이콘, 워크플로우 단계 글리프에만 씁니다. 헤더의 "krill"은 `<strong>`이라 브라우저 기본 굵기(700)입니다. 700은 불러오지 않는 굵기라 브라우저가 600 글꼴로 합성하거나 대체합니다(7.2절 Q7).

줄 높이: 1.4(티켓 제목), 1.45(카드 제목), 1.5(컴포저·입력), 1.55(모바일 채팅), 1.6(에이전트 답변), 1.7(터미널), 고정 15px·16px·17px(배지).

### 3.3 간격·크기

목업은 4px 격자를 엄격히 따르지 않습니다. 2, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 24px가 섞여 있으니 화면별 수치를 그대로 씁니다. 자주 나오는 값은 다음과 같습니다.

| 구분 | 값 |
|---|---|
| 데스크톱 행 높이 | 헤더 48, 탭 행·패널 탭 40, 상태 표시줄 30, 메뉴 항목 34, 워크트리 행 28, 커밋 행 32, 노드 64 |
| 데스크톱 버튼 | 아이콘 버튼 22·24·26·28·32 정사각, 작은 버튼 h26·h28·h30, 대화상자 버튼 h36 |
| 모바일 터치 대상 | 44×44 이상(뒤로·더보기·편집·검색·단축키). 큰 버튼 h46·h48, 하단 탭 항목 h52 |
| 아바타 | 데스크톱 팀원 30, 워크트리 담당 18, 노드 32, 새 팀 칩 26, 팀원 설정 52 / 모바일 팀원 40, 워크트리 22, 단계 36, 새 팀 칩 28, 시트 44 |
| 엔진 표식(정사각) | 14(상태 표시줄), 15(데스크톱 팀원 행), 16(모델 버튼), 17(모바일 팀원 행·사용량 카드), 18(메뉴·칸반), 20(모바일 시트·칸반), 22(엔진 목록), 28(엔진 선택), 30(모바일 엔진), 32(모바일 설정), 36(데스크톱 설정) |

### 3.4 모서리 반경

| 반경 | 쓰임 |
|---|---|
| 2·3 | 팔레트 색 사각(2), 진행 막대(3), 시트 손잡이(2) |
| 4 | 상태 배지, 태그, 엔진 표식(14~17), ref 칩, 실행 배지 |
| 5 | 탭 닫기 버튼, 엔진 표식(18~20), 저장소 글자 상자 |
| 6 | 데스크톱 작은 버튼·아이콘 버튼, 세그먼트 안 버튼, 커밋 행, 엔진 표식(22), 팀 아이콘(워크플로우) |
| 7·8 | `.row`(8), 입력란·select, 브라우저 주소창, 세그먼트 바깥, 엔진 표식(28·30·32는 7·8) |
| 9·10 | 메뉴·팝오버(10), 모바일 입력·버튼(10), 데스크톱 설정 엔진 표식(9), 칸반 카드(10) |
| 12 | 카드, 칸반 열, 노드, 모바일 팀원 행·카드·점선 버튼 |
| 14 | 대화상자, 모바일 카드(설정·스페이스), 모바일 칸반 열·채팅 말풍선 |
| 18 | 컴포저, 모바일 시트 위쪽(`18px 18px 0 0`) |
| 999 | 알약(Needs you, 필터, 특성 칩, 팀원 칩, 노드 실행 배지, 하단 탭) |
| 50% | 아바타, 점, 정지 버튼 |

### 3.5 테두리

- 경계선은 모두 1px 실선입니다. 영역 구분은 `var(--line)`, 컨트롤 테두리는 `var(--line2)`, 떠 있는 표면은 `var(--line3)`입니다.
- 점선(`1px dashed var(--line2)`)은 "추가" 버튼에만 씁니다. 예: `+ Add card`, `+ New team`, `+ Add member`, `+ Add custom`, `+ Connect AI`, `+ Add variable`, `+ Add step`, `+ New worktree`, `+ New member`.
- 선택 카드(새 팀의 워크플로우 카드, 워크플로우 노드)는 1.5px 테두리를 씁니다.
- 탭 표시: 가운데 탭은 위쪽 2px(`border-top`), 패널 탭과 모바일 탭은 아래쪽 2px(`border-bottom`)입니다. 비활성일 때도 2px 투명 테두리를 두어 높이가 흔들리지 않습니다.

### 3.6 아이콘

모든 아이콘은 `viewBox="0 0 24 24"` 인라인 SVG입니다. 대부분 `fill="none" stroke="currentColor"` 선 아이콘이고, 둥근 끝(`stroke-linecap="round"`)을 씁니다. 모양은 Lucide 계열과 비슷하지만 경로를 직접 그렸습니다(추정). 아래 경로를 그대로 옮기면 같은 모양이 나옵니다.

| 이름(용도) | 크기·선 굵기 | 경로 |
|---|---|---|
| 설정 톱니 | 16/2(데스크톱), 19/2(모바일) | `<circle cx=12 cy=12 r=3>` + 표준 톱니 경로(`M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8…`) |
| 새 팀(사람+) | 15/2 | `circle 9,8 r3.5` + `M2.5 20a6.5 6.5 0 0 1 13 0M19 8v6M16 11h6` |
| 접기 화살표 ⌄ | 10/3, 12/2.4, 14/2.4 | `m6 9 6 6 6-6` |
| 펼치기 화살표 › | 10/3 | `m9 6 6 6-6 6` |
| 뒤로 ‹ | 18/2, 20/2 | `M15 5l-7 7 7 7` |
| 워크플로우 | 14/2(데스크톱), 17/2(모바일), `stroke-linejoin=round` | `rect 2,3 7×6 rx1.5` + `rect 15,3 7×6 rx1.5` + `rect 8.5,15 7×6 rx1.5` + `M9 6h6M18.5 9v3H12v3` |
| 연필(팀원 설정) | 13/2, 16/2 | `M4 20h4L19 9l-4-4L4 16z` |
| 터미널 탭 | 15/2, 16/2, 17/2 | `rect 3,4 18×16 rx2.5` + `m7 9 3 3-3 3M12.5 15H17` |
| 에이전트(봇) 탭 | 15/2, 16/2, 17/2, 하단 탭 22/1.8 | `rect 4,7 16×12 rx3` + `M12 7V4M9 12h.01M15 12h.01M9.5 15.5h5` |
| 브라우저(지구) | 15/2, 16/2, 17/2 | `circle 12,12 r9` + `M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3` |
| 닫기 × | 12/2.4, 14/2.4, 18/2.2 | `M6 6l12 12M18 6 6 18` |
| 더하기 + | 14~18 / 2~2.2 | `M12 5v14M5 12h14` |
| 오른쪽 분할 | 16/2 | `rect 3,4 18×16 rx2` + `M12 4v16` |
| 가로 점 3개 ⋯ | 16, 채움 | `circle 5/12/19,12 r1.6` |
| 세로 점 3개 ⋮(모바일) | 18, 채움 | `circle 12,5/12/19 r1.7` |
| 권한(방패+체크) | 17/2 | `M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6z` + `m9 12 2 2 4-4` |
| 컨텍스트 링 | 20, 선 2.6 | 바탕 원 `r8.5 stroke var(--line2)` + 진행 원 `stroke var(--text3) dasharray "20.3 53.4" rotate(-90)` (38%) |
| 마이크 | 17/2 | `rect 9,3 6×11 rx3` + `M5 11a7 7 0 0 0 14 0M12 18v3` |
| 정지 ■ | 12, 채움 | `rect 5,5 14×14 rx2.5`(서버 정지는 rx2) |
| 칸반 | 15/2 | `rect 3,4 5×16` + `rect 10,4 5×11` + `rect 17,4 4×7`, 모두 rx1.5 |
| Git 브랜치 | 13/2.2, 20/2, 하단 탭 22/1.8 | `circle 6,6`·`6,18`·`18,9` r2.5 + `M6 8.5v7M18 11.5c0 3-4 3-10 5` |
| 기본 브랜치(main) | 13/2.2(선 색 `accent`), 15/2.2 | `circle 6,6`·`6,18` r2.5 + `M6 8.5v7` |
| 워크트리 | 13/2, 15/2 | `circle 6,6`·`18,12` r2.5 + `M6 8.5c0 3 3 3.5 9.5 3.5` |
| 새로고침 | 13/2 | `M20 11a8 8 0 0 0-14.8-4M4 4v4h4M4 13a8 8 0 0 0 14.8 4M20 20v-4h-4` |
| caffeinate(컵) | 16/2 | `M4 9h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM16 11h1.5a2.5 2.5 0 0 1 0 5H16M8 3c-.6.8-.6 1.7 0 2.5M12 3c-.6.8-.6 1.7 0 2.5` |
| 실행 중 서버 | 16/2 | `rect 3,6 18×12 rx2` + `M7 10h.01M7 14h.01M11 10h6M11 14h6` |
| 열린 터미널 | 16/2 | `m5 7 5 5-5 5M12 17h7` |
| 원격 데몬(플러그) | 16/2 | `M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4` |
| 바깥 열기 | 14/2 | `M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5` |
| 자동 작성(마술봉) | 13/2 | `m4 20 11-11M14 4v3M12.5 5.5h3M19 9v3M17.5 10.5h3M9 3v2M8 4h2` |
| 재생 ▶ | 12, 채움 | `M7 4v16l13-8z` |
| Trigger(번개) | 16, 채움 | `M13 2 4 14h7l-1 8 9-12h-7z` |
| Flow(갈래) | 16/2.2 | `M6 3v6a4 4 0 0 0 4 4h4a4 4 0 0 1 4 4v4M18 3v6a4 4 0 0 1-4 4` |
| Human(사람) | 16/2.2 | `circle 12,8 r4` + `M4 21a8 8 0 0 1 16 0` |
| Action(화살표) | 16/2.2 | `M5 12h14M13 6l6 6-6 6` |
| 검색(모바일) | 20/2 | `circle 11,11 r7` + `m20 20-3.5-3.5` |
| 티켓(모바일 하단 탭) | 22/1.8 | `rect 4,4 16×16 rx3` + `m8 9 1.5 1.5L12 8M8 15h8` |

글자 아이콘도 씁니다. `←` `↻`(브라우저), `↓ Pull` `↑ Push`, `▾`(All branches), `☁`(원격 ref), `⌂`(태그 ref), `✓`(선택·완료), `★`(팀장), `▸` `·`(파일 트리).

### 3.7 움직임

목업에 있는 전환은 하나뿐입니다. 팀·스페이스 접기 화살표가 `transform: rotate(0deg ↔ -90deg)`로 `.15s` 동안 돕니다. hover 배경(`.row:hover`), 메뉴 열기, 시트 올리기에는 전환이 정의돼 있지 않습니다. 시트를 아래에서 밀어 올리는 동작은 모바일 관례상 필요해 보이지만 목업에는 없습니다(7.2절 Q13).

### 3.8 스크롤바

`.kr`과 그 자손은 스크롤바를 모두 숨깁니다(`scrollbar-width: none`, WebKit 스크롤바 `display:none`). 스크롤은 되지만 막대는 보이지 않습니다.

### 3.9 로고

로고 시트(`b7f637b2`, 1440×640, 바탕 `#E9E9E5`, 4열 격자, 간격 20, 패딩 40)에 파일 4개가 있습니다.

| 파일 | 설명(원문) | 색 | viewBox |
|---|---|---|---|
| `krill-logo.svg` | 밝은 배경용 · 투명 배경 | 새우 `#F07454`, 글자 `#111A2B` | 1463×446 |
| `krill-logo-dark.svg` | 어두운 배경용 · 투명 배경 | 새우 `#F07454`, 글자 `#F3F4F6` | 1463×446 |
| `krill-mark.svg` | 심볼만 · 투명 배경 · 앱 헤더에 사용 | `#F07454` | 868×507 |
| `krill-app-icon.svg` | 앱 아이콘 · 1024×1024 | 바탕 `#111827`(rx 228), 새우 `#F07454` | 1024×1024 |

앱 헤더에는 `krill-mark.svg`를 데스크톱 34×20, 모바일 36×21(`object-fit: contain`)로 넣습니다. 설정 대화상자 메뉴 위에는 30×18로 넣습니다.

---

## 4. 화면별 명세: 데스크톱

### 4.0 데스크톱 공통 크롬

12개 데스크톱 화면이 모두 이 크롬 위에 그려집니다. 4.1절부터는 이 크롬과 다른 점만 적습니다.

#### 4.0.1 전체 배치

| 영역 | 크기·배치 |
|---|---|
| 루트 | `min-height: 100vh`, 세로 flex, 바탕 `var(--bg)`, 글꼴 13px |
| 헤더 | h48, 아래 경계선 `var(--line)`, 바탕 `var(--panel)` |
| 본문 | 가로 flex, `flex-wrap: wrap`, `min-height: 820px` |
| 왼쪽 패널 | `flex: 1 1 260px`, `max-height: 820px`, 세로 스크롤, 오른쪽 경계선, 바탕 `var(--panel)` |
| 가운데 | `flex: 999 1 560px`, `min-width: 0`, 바탕 `var(--bg)` |
| 오른쪽 패널 | `flex: 1 1 340px`, `max-height: 820px`, 세로 스크롤, 왼쪽 경계선, 바탕 `var(--panel)` |
| 상태 표시줄 | h30, 위 경계선, 바탕 `var(--panel)` |

1440px 폭에서는 왼쪽 260, 가운데 840, 오른쪽 340이 됩니다(화면에서 x=0–260, 261–1099, 1100–1440). 세 영역의 기본 폭 합은 1160px입니다. 창이 이보다 좁으면 `flex-wrap` 때문에 오른쪽 패널이 다음 줄로 내려갑니다(목업 동작. 실제 의도는 7.2절 Q14).

#### 4.0.2 헤더(h48)

- 안쪽: `padding: 0 16px`, 간격 12.
- 왼쪽 브랜드 블록: 폭 236, 간격 8. 로고 마크 34×20 + "krill"(14px, `<strong>`).
- 가운데: 빈 공간(`flex: 1`). 목업에는 검색이나 명령 팔레트가 없습니다.
- "Needs you 2" 알약: `padding: 4px 10px`, r999, 바탕 `var(--redbg)`, 글자 `var(--redtext)` 12/500, 간격 6, 앞에 6px 점 `#F2685E`. 목업에서는 누를 수 없습니다(7.2절 Q9).
- 설정 버튼: 32×32, r8, 테두리 `var(--line2)`, 아이콘 16 `var(--text3)`, `aria-label="Settings"`. 누르면 설정 대화상자의 **General** 탭이 열립니다.

#### 4.0.3 왼쪽 패널

**패널 탭 행**(h40, `padding: 0 8px 0 10px`, 간격 2, 아래 경계선)

| 요소 | 명세 |
|---|---|
| 탭 | `Agents` `6`, `Spaces` `2`. 버튼 `padding: 0 8px`, 12.5/600, 간격 6, 아래 2px 줄(활성 `accent`, 비활성 투명). 글자 활성 `var(--text)`, 비활성 `var(--muted)`. 개수 11/500 `var(--muted)` |
| Agents일 때 오른쪽 버튼 | "New team"(사람+ 아이콘 15, 24×24 r6 `var(--muted)`), "Add member"(`+` 글자 16px, 24×24 r6). 간격 2 |
| Spaces일 때 오른쪽 버튼 | "Add space"(`+` 16px, 24×24 r6) |

**Agents 탭 본문**(`padding: 4px 10px 8px`, 세로 스크롤)

팀 머리 행:

| 요소 | 명세 |
|---|---|
| 접기 버튼 | `padding: 8px 6px 4px 18px`, 간격 6, 왼쪽 정렬 |
| 화살표 | ⌄ 10px, 선 3, `var(--muted)`, 접히면 `rotate(-90deg)`, `transition: transform .15s` |
| 팀 이름 | 12/600 `var(--text3)` |
| 인원 | 11px `var(--muted)` |
| 팀 워크플로우 버튼 | 26×26, `margin-top: 6px`, r6, 워크플로우 아이콘 14 `var(--muted)`, `title="Team workflow"`, `aria-label="{팀} workflow"` |

팀원 목록은 `margin-left: 22px; padding-left: 4px; border-left: 1px solid var(--line2)`로 세로 가이드선을 그립니다.

팀원 행(`.row`, r8, hover `var(--hover)`, 선택 행도 `var(--hover)`):

| 요소 | 명세 |
|---|---|
| 본문 버튼 | `padding: 7px 4px 7px 8px`, 간격 10, 위 정렬 |
| 아바타 | 30×30 원, 팀원색, 흰 글자 13/600, 이름 첫 글자 |
| 1행 | 이름 13/600(줄바꿈 없음) → 상태 배지(`margin-left: auto`, `padding: 1px 6px`, r4, 10.5/600, 줄 높이 15) → 엔진 표식(15×15 r4, 9/700). 간격 6 |
| 2행 | 메시지 12px, 한 줄 말줄임. 색은 need면 `var(--redtext)`, 아니면 `var(--text4)` |
| 워크플로우 버튼 | 26×26, `margin-top: 8px`, r6, 아이콘 14, `title="Agent workflow"` → 에이전트 워크플로우 |
| 설정 버튼 | 26×26, `margin: 8px 4px 0 0`, r6, 연필 13, `title="Member settings"` → 팀원 설정 대화상자 |

상태 배지 색:

| 상태 | 문구 | 배경 | 글자 | 점(티켓 등) |
|---|---|---|---|---|
| need | `Needs you` | `var(--redbg)` | `var(--redtext)` | `#F2685E` |
| work | `In progress` | `var(--tagamber)` | `var(--hash)` | `accent` |
| done | `Done` | `var(--tagblue)` | `var(--blue)` | `var(--blue)` |
| idle | `Idle` | `var(--taggray)` | `var(--text4)` | `var(--muted2)` |
| abort | `Abort` | `var(--taggray)` | `var(--muted)` | `var(--muted2)` |

엔진 표식 색:

| 엔진 | 글자 | 배경 | 글자색 | 보조 문구 | 모델 ID(목업) |
|---|---|---|---|---|---|
| Claude Code | `C` | `var(--tagamber)` | `var(--engc)` | Anthropic | `claude-opus` |
| Codex | `X` | `var(--taggray)` | `var(--text)` | OpenAI | `gpt-codex` |
| Gemini CLI | `G` | `var(--tagblue)` | `var(--blue)` | Google | `gemini-pro` |

> 목업 렌더링에서 260px 패널 안의 1행(이름+배지+표식)이 두 버튼(26+26)과 겹칩니다. 서하·민재·지안 행에서 엔진 표식 `C`가 워크플로우 아이콘에 가려집니다. 의도한 배치가 아니라 공간 부족으로 보입니다(7.2절 Q2).

**Spaces 탭 본문**(목업의 어느 화면에도 열린 상태로 나오지 않습니다. 소스 기준)

- 본문 `padding: 8px 10px`, 간격 2.
- 저장소 행(`.row`, `padding: 5px 8px`, 간격 8): 화살표 ⌄ 10 → 20×20 r5 `var(--line)` 바탕 글자 상자 `K`(11/600) → `krill`(600) → 오른쪽 `inho-team/krill`(mono 11 `var(--muted)`).
- 워크트리 행(h28, `padding: 0 8px 0 14px`, 간격 6):

| 순서 | 가이드 | 아이콘 | 이름 | 담당 | 메타 | 상태 |
|---|---|---|---|---|---|---|
| 1 | 없음 | 기본 브랜치(선 `accent`) | `main`(600, `var(--text)`) | 없음 | `default · v0.3.1` | |
| 2 | `├ ` | 워크트리 | `docs/release-0.3.1-result` | 서 | | 선택(`var(--hover)`) |
| 3 | `├ ` | 워크트리 | `feat/krill-desktop-workspace` | 민 | | |
| 4 | `│ └ ` | 워크트리 | `feat/desktop-tabs` | 도 | | |
| 5 | `└ ` | 워크트리 | `chore/release-0.3.1`(`var(--muted2)`) | 없음 | `merged` | |

가이드는 mono 12 `var(--line4)`, `white-space: pre`. 이름은 mono 12, 말줄임, 보통 `var(--text3)`. 담당 아바타는 18 원(10/600). 메타는 11px `var(--muted)`.

- 접힌 두 번째 저장소: › 화살표, `S` 상자, `st`, 오른쪽 `master · 2 trees`(mono 11).

#### 4.0.4 가운데 탭 행(h40)

- 탭 행: 바탕 `var(--panel)`, 아래 경계선 `var(--line)`.
- 탭: `padding: 0 6px 0 12px`, `max-width: 200px`, 오른쪽 경계선 `var(--line)`, 위 2px 줄, 간격 2.

| 상태 | 위 줄 | 배경 | 글자 | 닫기 × |
|---|---|---|---|---|
| 활성 | `accent` | `var(--bg)` | `var(--text)` | `var(--text3)` |
| 비활성 | 투명 | 투명 | `var(--muted)` | `var(--muted3)` |

- 탭 안 고르기 버튼: 간격 8, 12.5px. 종류 아이콘 15 → 이름(말줄임) → 상태 점 6px(work=`accent`, need=`#F2685E`).
- 닫기 버튼: 22×22, r5, × 12(선 2.4). 모든 탭에 늘 보입니다(hover 때만 보이는 방식 아님). `aria-label="Close {이름} tab"`.
- 활성 탭은 위쪽에 강조색 줄이 있고 배경이 본문색(`var(--bg)`)입니다. 탭 행의 아래 경계선은 활성 탭 밑에서도 끊기지 않습니다(소스 기준).
- 탭 폭은 내용에 맞춥니다. 1440 화면에서 `zsh · st` 약 120, `서하` 약 115, `localhost:5173` 약 161, `도윤` 약 115, `cargo build` 약 143px입니다(렌더링 실측).
- 탭 오른쪽 `+` 버튼: 28×28 r6, + 16 `var(--text3)`, 메뉴가 열리면 바탕 `var(--line)`. `title="New tab (⌘T)"`.
- 오른쪽 끝(`padding: 0 8px`, 간격 2): "Split right"(분할 아이콘 16), "More tabs"(⋯ 16). 둘 다 28×28 r6 `var(--muted)`.
- 탭이 하나도 없으면 가운데에 "No open tabs"와 `+ Open new tab` 버튼(h34, `padding: 0 14px`, r8, 테두리 `var(--line2)`)을 둡니다.
- 탭을 닫으면 닫은 탭이 활성일 때 마지막 탭이 활성이 됩니다.

#### 4.0.5 오른쪽 패널

**패널 탭 행**(h40, `padding: 0 8px 0 10px`, 간격 2, `role="tablist"`)

| 탭 | 배지 | 배지 색 |
|---|---|---|
| `Tickets` | `7` | `var(--muted)` |
| `Files` | 없음 | |
| `Git` | `2 · ↑1` | `var(--redtext)` |

탭 모양은 왼쪽 패널 탭과 같습니다. 탭에 따라 오른쪽 버튼이 바뀝니다.

| 탭 | 오른쪽 요소 |
|---|---|
| Tickets | 칸반 버튼(28×26 r6, 테두리 `var(--line2)`, 칸반 아이콘 15 `var(--text3)`, `title="Kanban board"`) + 새 티켓 버튼(같은 크기, + 15) |
| Files | 새 파일 버튼(24×24 r6, + 14 `var(--muted)`) |
| Git | 현재 브랜치 `release-0.3.1-result`(mono 11 `var(--green)`, 최대 150px 말줄임) |

**Tickets 탭 본문**(`padding: 6px 12px 8px`)

- 그룹 머리: `padding: 8px 4px 4px`, 11/600 `var(--muted)`, 개수는 굵기 400. 순서는 `In progress 2`, `To do 3`, `Done 1`.
- 티켓 항목(`.row`, `padding: 8px`, 세로 간격 5):
  - 제목 12.5px, 줄 높이 1.4, `var(--text)`. 두 줄까지 감깁니다.
  - 메타 11px `var(--muted)`, 간격 8: 키(mono) → 태그 알약(`padding: 1px 6px`, r4) → 오른쪽 담당(6px 점 + 이름, 간격 4).

| 그룹 | 키 | 태그 | 담당(점) |
|---|---|---|---|
| In progress | KRL-40 | Release | 서하(`accent`) |
| In progress | KRL-44 | Windows | 도윤(`#F2685E`) |
| To do | KRL-41 | GUI | Unassigned(`var(--muted2)`) |
| To do | KRL-46 | Wiki | 지안(`#F2685E`) |
| To do | KRL-45 | Editor | Unassigned(`var(--muted2)`) |
| Done | KRL-37 | Windows | 태오(`var(--blue)`) |

태그 색:

| 태그 | 배경 | 글자 |
|---|---|---|
| GUI | `var(--tagblue)` | `var(--blue)` |
| Editor | `var(--taggreen)` | `var(--green)` |
| Windows | `var(--tagamber)` | `#E8B86B` |
| Wiki | `var(--tagpurple)` | `var(--purple)` |
| Release | `var(--taggray)` | `var(--text3)` |

**Files 탭 본문**(어느 화면에도 열린 상태로 나오지 않습니다. 소스 기준)

mono 12, `padding: 8px 10px`. 행(`.row`)은 `padding: 3px 8px 3px {8 + 깊이×14}px`, 간격 6. 폴더는 `▸` + `var(--text3)`, 파일은 `·` + `var(--text4)`. 아이콘 글자는 `var(--muted)`. 오른쪽 상태 글자는 `M`이면 `var(--hash)`, `A`면 `var(--green)`.

```
▸ crates
  ▸ krill-core
  ▸ krill-daemon
  ▸ krill-ide
▸ docs
  ▸ release
    · 0.3.1.md          M
  ▸ install
    · mac-mini.md       A
· Cargo.toml
```

**Git 탭 본문**은 4.4절에 적습니다.

#### 4.0.6 상태 표시줄(h30)

- `padding: 0 10px 0 14px`, 간격 16, 11px `var(--muted)`.
- 왼쪽부터:
  1. `krill v0.3.1`(mono).
  2. 사용량 칩 3개(간격 10). 칩은 h26 버튼, 간격 4: 엔진 표식 14×14 r4(8.5/700) + 숫자 12/600 + `%` 10/500(`margin-left: 1px`). 숫자 색은 80% 이상이면 `#F2685E`, 아니면 `var(--text)`. 값은 `C 62%`, `X 28%`, `G 34%`. 누르면 설정의 Connected AI가 열립니다. 툴팁 예: `Claude Code · 5-hour limit 62% · Resets in 1h 12m · Weekly limit 41%`.
  3. 새로고침 버튼(22×22 r6, 아이콘 13, `title="Refresh usage · updated 1m ago"`).
- 오른쪽(`margin-left: auto`, 간격 2). 버튼은 모두 h26, `padding: 0 7px`, r6, 아이콘 16, 숫자 12px, 글자 `var(--text3)`:

| 버튼 | 숫자 | 동작·툴팁 |
|---|---|---|
| caffeinate(컵) | 없음 | 토글. 켜짐: 글자 `accent`, 바탕 `var(--active)`, `caffeinate on · preventing sleep`. 꺼짐: `var(--muted)`, 투명, `caffeinate off`. 기본 켜짐 |
| 실행 중 서버 | `2` | 팝오버 토글(열리면 바탕 `var(--active)`). `2 running servers` |
| 열린 터미널 | `5` | `5 open terminals` |
| 원격 데몬(플러그) | `3` | 설정의 Daemons · remote. `3 remote daemons connected` |

**실행 중 서버 팝오버**(목업 화면에는 열린 상태가 없습니다): `right: 60px; bottom: 34px`, 폭 300, `padding: 6px`, r10, 바탕 `var(--menu)`, 테두리 `var(--line3)`, 그림자 .35. 머리 `.lbl` "Running servers". 행 h40(`.row`, 간격 8): 7px 초록 점 → 주소(mono 12) / 설명(11px `var(--muted)`) → "Open in browser tab"(바깥 열기 14) → "Stop server"(■ 12). 26×26 버튼.

| 주소 | 설명 |
|---|---|
| `localhost:5173` | `vite · desktop app preview · 서하` |
| `localhost:8080` | `krill-ide dev server · 민재` |

#### 4.0.7 공통 대화상자 틀

| 항목 | 팀원 설정·새 팀 | 칸반·설정 |
|---|---|---|
| 가림막 | `inset: 0`, `rgba(0,0,0,.5)`, 패딩 24 | 같은 색, 패딩 32 |
| 상자 | r14, 바탕 `var(--menu)`, 테두리 `var(--line3)`, 그림자 `0 24px 60px rgba(0,0,0,.45)` | r14, 바탕 `var(--panel)`, 나머지 같음 |
| 머리 | `padding: 16px 20px`, 아래 경계선, 제목 16/600, 닫기 32×32 r8 × 14 `var(--muted)` | 칸반 `14px 20px`, 설정 `16px 24px`(제목 17/600) |
| 바닥 | `padding: 14px 20px`, 위 경계선, 오른쪽 정렬, 간격 8 | 없음 |
| z-index | 팀원 설정 40, 새 팀 42 | 칸반 40, 설정 45, 워크플로우 46 |

버튼 모양:

| 종류 | 명세 |
|---|---|
| 주 버튼(Save, Create team, Commit 등) | 바탕 `accent`, 글자 `#1A1408` 600, 테두리 없음 |
| 보조 버튼(Cancel 등) | 투명, 테두리 1px `var(--line2)`, 글자 `var(--text)` |
| 위험 동작(Reset…) | 테두리 `var(--redline)`, 글자 `var(--redtext)` |

#### 4.0.8 공통 팝오버 메뉴

바탕 `var(--menu)`, 테두리 `var(--line3)`, r10, `padding: 6px`. 머리는 `.lbl`, 구분선은 높이 1px `var(--line2)`, `margin: 6px 4px`. 항목은 `.row`(r8, hover `var(--hover)`).

### 4.1 데스크톱 · 터미널 (`ce2d926c`)

공통 크롬 + 가운데 첫 탭 `zsh · st` 활성 + 오른쪽 Tickets.

가운데 본문은 세로 경계선으로 나뉜 두 칸입니다(`flex: 1`씩, 각 420px). 두 칸 모두 mono 12.5px, 줄 높이 1.7, `padding: 16px 20px`입니다.

**왼쪽 칸(git log 출력)**: 오른쪽 경계선 `var(--line)`. 줄마다 한 줄 말줄임이고, 해시는 `var(--hash)`, ref는 `var(--ref)`, 메시지는 `var(--text2)`입니다.

```
4d8675b7 (HEAD → docs/release-0.3.1-result) docs(krill): record 0.3.1 release and Mac mini install results
83fb63d2 (main) Merge pull request #50 feat/krill-desktop-workspace
e3fa6b8d (tag: v0.3.1) Merge pull request #49 chore/release-0.3.1
f4ba8ff6 test(desktop): use Windows absolute paths in space path test
7f8ec9a3 fix(release): ship the non-Spectre MSVC runtime
051488c1 fix(release): remove duplicate windows-app job
c1d53561 fix(release): find MSVC runtime DLLs recursively
0725f616 chore(release): bump to 0.3.1 and bundle runtime in Windows zip
2c705e2e fix(desktop): rename input selects the full name
099319ab fix(desktop): keep the closing notice while a tab closes
```

그 아래 `margin-top: 8px`, `var(--muted)`로 프롬프트 `<user>@<host> st % `와 커서 블록(8×15, `var(--text2)`, 세로 가운데)을 둡니다.

**오른쪽 칸(다른 터미널)**: 글자 `var(--text3)`.

```
— Terminal 9 · claude                         ← var(--muted)
As of 2026-12-13, version 0.3.1.
Plans in main:                                ← margin-top 8, 글자 accent
- Phase 1 daemon · holder · CLI, agent tools
- GUI plans 1·3–7 (some hands-on checks open)
- Editor plans 1–4, LSP, krill-editor
- Orchestration tier slots · contracts · delegation
- App Inbox approvals, Android notifications
```

탭 하나 안에 두 터미널이 나란히 있는 모습입니다. 분할 칸 사이에는 세로 경계선만 있고 칸 머리(제목 줄)는 없습니다(7.2절 Q5).

### 4.2 데스크톱 · 에이전트 (`dfa57a3b`)

공통 크롬 + `서하` 탭 활성. 가운데는 대화 목록과 컴포저로 나뉩니다.

**대화 목록**: `max-width: 760px`, 가운데 정렬, `padding: 24px`, 간격 16, 세로 스크롤.

| 요소 | 명세 |
|---|---|
| 사용자 말풍선 | 오른쪽 정렬, 최대 75%, `padding: 10px 14px`, r12, 바탕 `var(--active)`. 문구 `Summarize the 0.3.1 release notes and list the plans that landed in main` |
| 답변 아바타 | 24×24 r6, 바탕 `var(--amberbg)`, 글자 `accent` 11/700 `C`(엔진 표식. 팀원 아바타가 아님, 7.2절 Q6) |
| 답변 본문 | 간격 8, 줄 높이 1.6, `var(--text2)` |
| 답변 1 | `Summarized from tag v0.3.1 (e3fa6b8d). Four crates and nine plans are in main.` |
| 도구 카드 | 테두리 `var(--line2)`, r8, `padding: 10px 12px`, 간격 10, 바탕 `var(--surface)`. `Tool`(mono 11 `var(--muted)`) → `git log v0.3.0..v0.3.1`(mono 12) → 오른쪽 `Done`(11px `var(--green)`) |
| 답변 2 | `Items still needing hands-on checks are filed as KRL-41 and KRL-44 on the right.` |

**컴포저**: 바깥 `padding: 12px 24px 20px`, `max-width: 760px`. 상자는 테두리 `var(--line2)`, r18, `padding: 12px 10px 10px 16px`, 바탕 `var(--surface)`, 그림자 `0 1px 0 rgba(0,0,0,.08)`, 세로 간격 8.

| 요소 | 명세 |
|---|---|
| 입력란 | textarea 2줄, 14px, 줄 높이 1.5, 테두리·바탕 없음. 플레이스홀더 `Ask 서하 anything, @ or /` |
| 도구 줄 | 간격 2 |
| 첨부 | 36×36 r10, + 18 `var(--text4)`, `aria-label="Attach files · images"` |
| 권한 | 36×36 r10, 방패 17 `var(--text4)`, `title="Permissions · ask before edits"` |
| (빈 공간) | `flex: 1` |
| 모델 버튼 | h36, `padding: 0 10px`, r10, 간격 6, 13px: 표식 16×16 r4(9.5/700 `C`, `var(--tagamber)`/`var(--engc)`) → `Opus 5.5`(600) → `Medium`(`var(--muted)`) → ⌄ 12 |
| 컨텍스트 링 | 36×36 칸에 20px 링, 38%. `title="38% of context used"` |
| 음성 | 36×36 r10, 마이크 17 `var(--muted)` |
| 정지 | 36×36 원, `margin-left: 4px`, 바탕 `var(--hover)`, 테두리 `var(--line3)`, ■ 12 `var(--text)`. `aria-label="Stop 서하"`, `title="Stop work"` |

화면상 컴포저 상자는 x 324–1035, y 740–848입니다.

### 4.3 데스크톱 · 브라우저 (`e592074b`)

공통 크롬 + `localhost:5173` 탭 활성. 가운데는 `padding: 12px`입니다.

| 요소 | 명세 |
|---|---|
| 주소 줄 | `padding: 6px 10px`, 테두리 `var(--line2)`, r8, 바탕 `var(--surface)`, 간격 8. `←`(Back) `↻`(Reload) `var(--muted)` → 주소 `http://localhost:5173/wiki`(mono 12 `var(--text4)`) |
| 페이지 영역 | `margin-top: 10px`, r8, 바탕 `#F4F4F2`, 글자 `#1B1C1F`, `padding: 32px`, 간격 12, 남은 높이를 채움 |
| 페이지 제목 | `krill wiki` 22/600 |
| 페이지 본문 | `Preview apps, docs and PRs in a browser tab while agents drive it with browser use.`(`#55595F`) |
| 자리표시 블록 | h120, r8, `#E4E4E0` |

목업의 페이지 영역은 실제 웹 페이지 자리를 보여 주는 예시입니다. 페이지 영역 색은 라이트 모드에서도 바뀌지 않습니다.

### 4.4 데스크톱 · Git 패널 (`ec1dd073`)

공통 크롬 + 가운데 터미널 + 오른쪽 **Git** 탭. 패널 본문은 `padding: 10px 12px`, 세로 간격 8이고, 패널 높이(820)를 넘으면 세로 스크롤합니다(화면 아래쪽 Commit 버튼 줄이 잘려 보이는 것은 스크롤 위치 때문입니다).

**① 브랜치·Pull·Push 줄**(간격 8)

| 요소 | 명세 |
|---|---|
| 브랜치 버튼 | `flex: 1`, h28, `padding: 0 8px`, r6, 테두리 `var(--line2)`, 간격 6, 12px. 브랜치 아이콘 13 `var(--green)` → `docs/release-0.3.1-result`(mono, 말줄임) → ⌄ 10. `title="Check out branch"` |
| Pull | h28, `padding: 0 10px`, r6, 테두리, 12px `var(--text3)`, `↓ Pull 0` |
| Push | h28, `padding: 0 10px`, r6, 바탕 `accent`, 글자 `#1A1408` 600 12px, `↑ Push 1` |

브랜치 메뉴(목업 화면에는 열린 상태가 없음): 버튼 아래 `top: 32px`, 좌우 꽉 채움, z 25, 공통 팝오버 틀(그림자 .35). 머리 `Check out branch`. 항목 h30, `padding: 0 8px`, 간격 8, 12px: 현재 표시 `✓`(폭 12 `var(--green)`) → 이름(mono 말줄임) → 메타(11px `var(--muted)`). 구분선 뒤 `+ New branch`(`padding-left: 28px`, `var(--text3)`).

| 브랜치 | 메타 |
|---|---|
| `docs/release-0.3.1-result` ✓ | `Local · ↑1` |
| `main` | `Local` |
| `feat/krill-desktop-workspace` | `Local` |
| `chore/release-0.3.1` | `merged` |
| `origin/feat/desktop-tabs` | `Remote` |

**② 동작 칩 줄**: 줄바꿈 허용, 간격 4. 칩은 h26, `padding: 0 8px`, r6, 테두리 `var(--line2)`, 11.5px `var(--text3)`. `Fetch` `Stash` `Pop stash` `Merge…` `Rebase…`. 누르면 아래에 `✓ {결과}`(11.5px `var(--green)`) 한 줄이 나타납니다(예: `Fetched from origin · no new commits`).

**③ 커밋 그래프 머리**: `Commit graph`(12/600) + `All branches ▾`(mono 11 `var(--muted)`).

**④ 커밋 그래프**: 왼쪽 SVG 56×320 + 오른쪽 커밋 행(간격 4).

- 레인 x 좌표와 색: 8 = `#8FB4FF`(main), 21 = `#7FD1A0`(현재 브랜치), 34 = `#C9A2F2`, 47 = `#E8B86B`. 선 굵기 2.
- 행 간격 32px, 첫 점 y=16.
- 점: 보통 커밋은 r4 채움. 현재 브랜치 끝(y16)은 r4.5 고리(채움 `var(--panel)`). main 위 두 커밋(y80·112)은 r5.5 고리 + r2.5 가운데 점.
- 커밋 행: h32, `padding: 0 6px`, r6, 세로 간격 2. 메시지 12px 말줄임(첫 행 `var(--text)`, 나머지 `var(--text3)`). 메타 10.5px `var(--muted)`: 해시(mono) → ref 칩 → 오른쪽 시간.
- 선택 행 바탕은 `var(--active)`입니다. 기본 선택은 5번째(`f4ba8ff`). 다시 누르면 선택이 풀립니다.

| # | 해시 | 메시지 | ref | 시간 |
|---|---|---|---|---|
| 1 | a1b2c3d | docs(krill): tidy release notes table | head `HEAD → release-0.3.1-result`(초록), `Not pushed` | now |
| 2 | 4d8675b | docs(krill): record 0.3.1 release and Mac mini install results | remote `☁ origin/release-0.3.1-result` | 12 min |
| 3 | 83fb63d | Merge PR #50 feat/krill-desktop-workspace | local `main`(파랑), remote `☁ origin/main` | 1 hour |
| 4 | e3fa6b8 | Merge PR #49 chore/release-0.3.1 | tag `⌂ v0.3.1` | 2 hours |
| 5 | f4ba8ff | test(desktop): use Windows absolute paths in space path test | local `feat/krill-desktop-workspace`(보라) | 2 hours |
| 6 | 7f8ec9a | fix(release): use non-Spectre MSVC runtime | local `chore/release-0.3.1`(`#E8B86B`) | 3 hours |
| 7 | 051488c | fix(release): remove duplicate windows-app job | | 3 hours |
| 8 | c1d5356 | fix(release): find MSVC runtime DLLs recursively | | 4 hours |
| 9 | 2c705e2 | fix(desktop): rename input selects the full name | | 5 hours |
| 10 | 4e06a30 | docs(krill): record desktop 3a final review fixes | | Yesterday |

ref 칩 공통: mono, `padding: 0 5px`, r4, 줄 높이 15, 테두리 1px, 최대 폭 150 말줄임.

| 종류 | 배경 | 글자 | 테두리 | 접두 |
|---|---|---|---|---|
| head | 레인 색 | `var(--bg)` | 레인 색 | 없음 |
| local | 투명 | 레인 색 | 레인 색 | 없음 |
| remote | `var(--hover)` | `var(--text4)` | `var(--line3)` | `☁ ` |
| tag | `var(--tagamber)` | `#E8B86B` | `var(--amberline)` | `⌂ ` |
| unpushed | 투명 | `var(--redtext)` | `var(--redline)` | 문구 `Not pushed` |

head·local 칩의 레인 색은 `var(--blue)`, `var(--green)`, `var(--purple)`, `#E8B86B` 순이고, SVG 선은 하드코딩 hex입니다. 라이트 모드에서는 칩과 선의 색이 서로 달라집니다(7.2절 Q11).

**⑤ 선택 커밋 카드**: r8, 테두리 `var(--line2)`, 바탕 `var(--surface)`, `padding: 8px`, 간격 8.

- 1행(11.5px): 해시(mono `var(--hash)`) + 메시지(`var(--text3)`, 말줄임). 선택이 없으면 `Click a commit to check out, cherry-pick or rebase`.
- 동작 칩(h26, `padding: 0 8px`, r6, 11.5px, 테두리 `var(--line2)`, 글자 `var(--text3)`):

| 칩 | 툴팁 |
|---|---|
| `Check out` | Check out this commit (detached HEAD) |
| `Cherry-pick` | Bring this commit onto {브랜치 끝 이름} |
| `Rebase here` | Rebase this branch onto this commit |
| `Revert` | Create revert commit |
| `Create branch` | New branch from this commit |
| `Tag` | Add tag |
| `Reset…` | soft · mixed · hard(위험 색) |

**⑥ 변경·커밋 영역**

| 요소 | 명세 |
|---|---|
| 요약 줄 | 11px `var(--muted)`: `2 changes · 2 staged` + 오른쪽 `Unstage all` |
| 파일 행 | mono 12, h22, 간격 6: 체크박스(체크됨) → 상태 글자 → 경로. `M docs/release/0.3.1.md`(M `var(--hash)`), `A docs/install/mac-mini.md`(A `var(--green)`) |
| 라벨 | `Commit message` 11px `var(--muted)` |
| 커밋 메시지 | input h30, `padding: 0 10px`, r6, 테두리 `var(--line2)`, 바탕 `var(--bg)`, 12px. 값 `docs(krill): record 0.3.1 release and Mac mini install results` |
| 설명 | textarea 2줄, `padding: 6px 10px`, r6, 12px, 줄 높이 1.5, 세로 크기 조절. 플레이스홀더 `Description (optional)` |
| Amend | 체크박스 + `Amend last commit`(11.5px `var(--text4)`) |
| 버튼 줄(간격 6) | `Commit`(flex 1, h30, 주 버튼 12/600) · `Commit & push`(h30, `padding: 0 10px`, 테두리) · `Create PR`(h30, `padding: 0 12px`, 테두리) |

> 렌더링에서 오른쪽 탭 행이 좁아 `Git` 배지 `2 · ↑1`이 두 줄로 감기고, 브랜치 이름 `release-0.3.1-resul…`이 패널 밖으로 넘칩니다(7.2절 Q3).

### 4.5 데스크톱 · + 새 탭 메뉴 (`cf1d2519`)

공통 크롬(터미널 탭 활성) + `+` 버튼 아래 메뉴가 열린 상태입니다. `+` 버튼 바탕은 `var(--line)`입니다.

- 위치: `+` 버튼 기준 `top: 38px; left: 6px`, z 20, 폭 280, 공통 팝오버 틀, 그림자 `0 12px 32px rgba(0,0,0,.5)`.
- 머리: `.lbl`, `padding: 8px 10px 4px`(대문자로 표시: OPEN NEW 등).
- 항목: h34, `padding: 0 10px`, 간격 10, 13px `var(--text)`. 아이콘 칸 폭 18(가운데 정렬) → 이름(말줄임) → 오른쪽 힌트(mono 11 `var(--muted)`).

| 묶음 | 항목 | 아이콘 | 힌트 | 고르면 |
|---|---|---|---|---|
| `Open new` | `Terminal` | 터미널 16(`var(--text4)`) | `` ⌃` `` | 터미널 탭 `zsh · st` 추가 |
| | `Browser` | 지구 16 | `⌘⇧B` | 브라우저 탭 `New tab` 추가 |
| (구분선) | | | | |
| `Start agent` | `Claude Code` | 엔진 표식 18×18 r5(10/700) `C` | | 에이전트 탭 `claude`(work 점) |
| | `Codex` | `X` | | `codex` |
| | `Gemini CLI` | `G` | | `gemini` |
| (구분선) | | | | |
| `Attach to a running agent` | `지안 · Docs` | 8px 점 `#F2685E` | `Needs you` | 에이전트 탭 `지안`(need 점) |
| | `민재 · Platform` | 8px 점 `accent` | `In progress` | 에이전트 탭 `민재`(work 점) |

새 탭은 끝에 붙고 바로 활성이 되며, 메뉴는 닫힙니다.

### 4.6 데스크톱 · 팀원(봇) 설정 (`124a1d0a`)

공통 크롬 위에 팀원 설정 대화상자가 뜹니다(공통 대화상자 틀, 최대 폭 540).

- 제목: `서하 · Member settings`. 새 팀원이면 `New member`.
- 본문: `padding: 18px 20px`, 세로 간격 16.

**① 이름 줄**(간격 12, 아래 정렬)

| 요소 | 명세 |
|---|---|
| 아바타 | 52 원, 팀원색, 20/600(새 팀원이면 `?`, 바탕 `var(--muted2)`) |
| Name | 라벨 12/600 `var(--text3)`. input h38, `padding: 0 12px`, r8, 테두리 `var(--line2)`, 바탕 `var(--bg)`, 14px. 플레이스홀더 `e.g. 서하` |
| Teams | 폭 150. 라벨 `Teams`. select h38: `Release`, `Platform`, `Docs`, `+ New team` |

**② Personality · working style**: 라벨 12/600 `var(--text3)`. 상자는 `padding: 12px`, r10, 테두리 `var(--line)`, 바탕 `var(--bg)`, 간격 10.

- 3열 격자(간격 10). 각 칸: 라벨 11px `var(--muted)` + 세그먼트(`padding: 2px`, r8, 바탕 `var(--surface)`, 테두리 `var(--line2)`). 세그먼트 버튼은 `flex: 1`, h26, r6, 12px. 선택은 바탕 `var(--active)`, 글자 `var(--text)` 600, 비선택은 `var(--text4)`.

| 라벨 | 선택 | 비선택 |
|---|---|---|
| `Tone` | `Polite` | `Casual` |
| `Reporting` | `Brief` | `Detailed` |
| `When stuck` | `Ask first` | `Autonomous` |

- `Work style` 슬라이더: `Careful` ─ range(0–100, 값 35, `accent-color: accent`) ─ `Bold refactors`. 12px `var(--text4)`.
- `Traits` 칩(h28, `padding: 0 12px`, r999, 12.5px, 간격 6, 줄바꿈 허용):

| 칩 | 상태 | 모양 |
|---|---|---|
| `Thorough` | 켜짐 | 테두리 1px `accent`, 바탕 `var(--active)` |
| `Test first` | 켜짐 | 같음 |
| `Keeps docs updated` | 꺼짐 | 테두리 `var(--line2)`, 글자 `var(--text4)` |
| `Small commits` | 꺼짐 | 같음 |
| `+ Add custom` | 추가 | 점선 `var(--line2)`, 글자 `var(--muted)` |

**③ Agent engine**: 선택 버튼 h44, `padding: 0 12px 0 8px`, r8, 테두리 `var(--line2)`, 바탕 `var(--bg)`, 간격 10. 표식 28×28 r7(13/700) → `Claude Code`(13/600) → `Anthropic`(12px `var(--muted)`) → 오른쪽 `claude-opus`(mono 11 `var(--muted)`) → ⌄ 12.

펼친 목록(목업 화면에는 없음): `top: 48px`, 좌우 꽉, 최대 높이 260, 공통 팝오버(그림자 .35), `role="listbox"`. 항목 h40, `padding: 0 8px`, 간격 10: 표식 22×22 r6(11/700) → 이름 13/600 → 보조 12px → 모델 mono 11 → `✓`(폭 14 `var(--green)`). 선택 항목 바탕 `var(--active)`. 구분선 뒤 `+ Connect another engine`(h34, `padding-left: 40px`, 12.5px `var(--text3)`) → 설정 Connected AI.

**④ Instructions**: 라벨 옆 오른쪽에 `Auto-write` 버튼(h26, `padding: 0 10px`, r6, 테두리, 간격 6, 12px `var(--text3)`, 마술봉 13, `title="Draft instructions from name, team, role and personality"`). 한 번 쓰면 문구가 `Rewrite`로 바뀝니다. textarea 5줄, `padding: 10px 12px`, r8, 13px, 줄 높이 1.5, 세로 크기 조절.

- 기본 값: `You are 서하 on Release. Write release notes in docs/release and turn anything that needs hands-on checks into tickets.`
- `Auto-write` 결과 틀:

```
You are {이름}, the {역할} on {팀}.
- {역할별 의무}
- Check carefully and keep reports short.
- If you get stuck or go out of scope, stop and ask first.
- When done, write the result and what is left on the ticket.
```

역할별 의무 문구(원문): Release manager `Write release notes in docs/release and keep tags and changelogs aligned with main.` / Build engineer `When build or CI breaks, find the cause first and note repro steps in the fix commit.` / QA `List hands-on checks for each change and file tickets for anything unverified.` / Backend developer `Respect crate boundaries; when a public API changes, update tests and docs too.` / Windows engineer `Suspect Windows path and runtime differences first, and ask for permission when a hands-on check is needed.` / Docs reviewer `Find duplicates and forks in the wiki and docs, and ask before deciding how to merge them.` / 그 밖 `Stay within the ticket scope and record results on the ticket when done.`

**⑤ 바닥**: 왼쪽 `Edit workflow`(h36, `padding: 0 12px`, r8, 테두리, 간격 6, 13px, 워크플로우 아이콘 14, `margin-right: auto`) → 이 팀원의 에이전트 워크플로우로 이동. 오른쪽 `Cancel`(h36, `padding: 0 16px`) · `Save`(h36, `padding: 0 18px`, 주 버튼).

> 데이터에는 역할(`Release manager` 등)이 있고 역할 칩 목록도 계산되지만, 대화상자에는 역할 입력이 없습니다(7.2절 Q8).

### 4.7 데스크톱 · 칸반 보드 (`444687ac`)

공통 크롬 위에 칸반 대화상자(최대 1180×780, 가림막 패딩 32, 바탕 `var(--panel)`, `overflow: hidden`)가 뜹니다. 오른쪽 패널 Tickets의 칸반 버튼으로 엽니다.

**머리**(`padding: 14px 20px`, 간격 10, 아래 경계선): `Ticket board`(16/600) → 세로 구분선(1×18 `var(--line2)`, `margin: 0 4px`) → 필터 알약(h28, `padding: 0 10px`, r999, 12px): `All`(바탕 `var(--active)`), `Needs you`(테두리 `var(--line2)`, 글자 `var(--text4)`) → 빈 공간 → 새 티켓(32×32 r8 테두리, + 15) → 닫기(32×32, × 14 `var(--muted)`).

**열 격자**: `grid-template-columns: repeat(4, minmax(240px, 1fr))`, 간격 14, `padding: 16px 20px`, 넘치면 스크롤.

| 열 | 점 색 | 개수 |
|---|---|---|
| `To do` | `var(--muted2)` | 3 |
| `In progress` | `accent` | 3 |
| `Review` | `var(--purple)` | 1 |
| `Done` | `var(--blue)` | 2 |

- 열: `padding: 10px`, r12, 바탕 `var(--bg)`, 테두리 `var(--line)`, 세로 간격 8. 머리는 `padding: 2px 4px 4px`, 간격 8: 8px 점 → 이름 13/600 → 개수 12px `var(--muted)`.
- 카드: `padding: 12px`, r10, 바탕 `var(--surface)`, 테두리 `var(--line)`, 간격 10.
  - 제목 13px, 줄 높이 1.45.
  - 메타 11px `var(--muted)`, 간격 6: 키(mono) → 추가 문구(`var(--redtext)`: `Needs you` 또는 `PR #52`).
  - 바닥: `padding-top: 8px`, 위 경계선 `var(--line)`, 12px `var(--text4)`, 간격 6: 엔진 표식 18×18 r5(10/700) → 담당 이름. 미배정은 표식 `–`(`var(--taggray)`/`var(--muted)`) + `Unassigned`.
- 열 끝 `+ Add card`(h32, r8, 점선, 12px `var(--muted)`).

카드 순서는 2.3절 티켓 표의 칸반 열 순서와 같습니다. 데스크톱 칸반 카드에는 태그 알약이 없습니다(모바일 칸반에는 있음, 5.10절).

### 4.8 데스크톱 · 라이트 모드 (`7416a9cc`)

배치는 4.1절과 같고 루트에 `.light`만 붙습니다. 달라지는 점은 6.2절에 모았습니다.

### 4.9 데스크톱 · 설정 (`ad0fbf1d`)

설정 대화상자(최대 1040×760, 가림막 패딩 32, 바탕 `var(--panel)`, 가로 flex, `overflow: hidden`)입니다. 이 화면은 **Connected AI** 탭으로 열린 상태입니다.

**왼쪽 메뉴**(폭 220, 오른쪽 경계선, `padding: 18px 10px`, 간격 2)

- 위: 로고 마크 30×18 + `Settings`(16/600). `padding: 0 10px 14px`, 간격 8.
- 항목: h34, `padding: 0 12px`, r8, 13px, 왼쪽 정렬. 선택: 바탕 `var(--active)`, 글자 `var(--text)` 600. 비선택: 투명, `var(--text4)` 400.
  - `General`, `Connected AI`, `Daemons · remote`, `Notifications`
- 아래 끝: `krill v0.3.1 · daemon connected`(mono 11 `var(--muted)`, `padding: 0 12px`).

**오른쪽**: 머리(`padding: 16px 24px`, 아래 경계선): 섹션 제목 17/600 + 닫기 32×32. 본문 `padding: 20px 24px`, 간격 14, 스크롤.

**Connected AI**(엔진마다 카드 하나)

카드: r12, 테두리 `var(--line)`, 바탕 `var(--surface)`, `padding: 16px`, 간격 12.

| 요소 | 명세 |
|---|---|
| 표식 | 36×36 r9, 16/700 |
| 이름 줄 | 엔진 이름 14.5/600 + `Connected`(12px `var(--green)`, 6px 초록 점, 간격 5) |
| 둘째 줄 | `{계정} · {요금제}` 12px `var(--muted)` |
| 오른쪽 | `Default model` 라벨(12px `var(--text4)`) + select(h30 r6 12px) · `Disconnect`(h30, `padding: 0 12px`, r6, 테두리 12px) |
| 막대 2개 | 2열 격자, 간격 14. 라벨 12px `var(--text3)` + 오른쪽 %(mono 500, 막대 색). 막대 h6 r3 바탕 `var(--line)`, 채움은 막대 색. 아래 리셋 문구 11px `var(--muted)` |
| 맨 아래 | `Members on this engine` 12px `var(--muted)` + 이름들 `var(--text3)` |

막대 색: 80% 이상 `#F2685E`, 60% 이상 `accent`, 그 밑 `var(--green)`.

| 엔진 | 요금제 | 기본 모델 | 막대 1 | 막대 2 | 팀원 |
|---|---|---|---|---|---|
| Claude Code | `Max plan` | `claude-opus` | `5-hour limit` 62% · `Resets in 1h 12m` | `Weekly limit` 41% · `Resets Thu 09:00` | `서하 · 태오 · 민재 · 지안` |
| Codex | `Pro` | `gpt-codex` | `5-hour limit` 28% · `Resets in 3h` | `Weekly limit` 55% · `Resets Fri 00:00` | `도윤` |
| Gemini CLI | `Free tier` | `gemini-pro` | `Requests today` 34% · `Resets at midnight` | `Requests / min` 12% · `Plenty left` | `하린` |

카드 아래 체크박스 상자(`padding: 14px 16px`, r12, 테두리 `var(--line)`, 바탕 없음, 간격 10, 13px):
- [x] `Notify at 80% of a limit`
- [x] `When a limit is hit, hand off to another engine in the same team`
- [ ] `Stop assigning new work when 50% of the weekly limit is left`

마지막에 `+ Connect AI`(h44, r10, 점선, `var(--text4)`).

**General**(카드 하나, 행마다 `padding: 14px 16px` + 아래 경계선)

| 행 | 제목(13.5/500) | 설명(12px muted) | 컨트롤 |
|---|---|---|---|
| 1 | `Theme` | `Follow the system or pick one` | 세그먼트(`padding: 3px`, r8, 바탕 `var(--bg)`, 테두리): `Dark` `Light` `System`. 버튼 h28, `padding: 0 12px`, r6, 12px. 선택 바탕 `var(--active)`. `System`은 `var(--text4)`이고 동작이 없음 |
| 2 | `Accent color` | | 22px 원 4개(간격 8): `#E8B86B`(선택: `outline: 2px solid var(--text)`, `outline-offset: 2px`), `#F07454`, `#8FB4FF`, `#7FD1A0` |
| 3 | `Language` | | select h32 r6: `English`, `한국어` |
| 4 | `Terminal font` | | select: `JetBrains Mono · 13`, `D2Coding · 13` |
| 5 | `Restore phone-size sessions` | `Return to desktop size after leaving a session on the phone` | select: `After 5 min`, `Immediately` |

**Daemons · remote**(카드 하나)

| 행 | 이름 | 보조(mono 12 muted) | 상태(12px green + 점) |
|---|---|---|---|
| 1 | `This computer` | `<host> · krill-daemon 0.3.1` | `Running` |
| 2 | `st` | `100.x.x.x:7741 · Mac mini` | `Connected · 12ms` |
| 3 | `macmini-2` | `100.x.x.x:7741 · Mac mini` | `Connected · 14ms` |
| 4 | `fileserver` | `100.x.x.x:7741 · file server` | `Connected · 21ms` |
| 5 | 버튼 `+ Connect remote computer`, `Show pairing QR`(h32, `padding: 0 12px`, r6, 테두리, 12.5px) | | |

**Notifications**(카드 하나, `padding: 16px`, 간격 12, 13px)
- [x] `Notify my phone when a member needs me`
- [x] `Notify when work finishes`
- [x] `Inbox approvals (wiki bundles · bot memory · orchestration decisions)`
- [ ] `Notify on push · PR`
- [ ] `Do not disturb from 11 PM to 8 AM`

열리는 탭: 헤더 ⚙ → General, 상태 표시줄 사용량 칩·엔진 목록의 `+ Connect another engine` → Connected AI, 상태 표시줄 플러그 → Daemons · remote.

### 4.10 데스크톱 · 새 팀 (`ac391614`)

공통 대화상자 틀(최대 폭 600, 최대 높이 100%, 넘치면 스크롤). 왼쪽 패널의 "New team" 버튼으로 엽니다.

| 요소 | 명세 |
|---|---|
| 제목 | `New team` |
| 팀 아이콘 | 44×44 r12, 바탕 `var(--tagpurple)`, 글자 `var(--purple)` 18/700 `Q` |
| Team name | 라벨 12/600 `var(--text3)`. input h38 r8 14px, 값 `QA` |
| 색 견본 | 22×22 r6 4개(간격 6, 아래 패딩 7): `var(--purple)`(선택, 바깥선 2px `var(--text)` 간격 2), `var(--blue)`, `var(--green)`, `#F07454` |
| What the team owns | textarea 2줄, `padding: 10px 12px`, r8, 13px, 줄 높이 1.5. 값 `Owns hands-on checks before release, regression tests and bug repros. Picks up tickets labeled QA.` |
| Members | 칩(h34, `padding: 0 12px 0 4px`, r999, 간격 7, 12.5px): 아바타 26(11/600) + 이름 + 메모(10.5px `var(--muted)`). 선택은 테두리 `accent`, 바탕 `var(--active)`, 글자 `var(--text)`. 비선택은 테두리 `var(--line2)`, 글자 `var(--text4)` |
| 팀원 칩 순서 | `하린`(선택, `★ Lead`), `도윤`(선택), `태오`, `지안`, `서하`, `민재`, 그리고 `+ New member`(점선) |
| 도움말 | `A member can be on several teams. The star marks the team lead.`(11.5px `var(--muted)`) |
| Default space | select h36 r8: `krill · main`, `st · master` |
| Tickets to pick up | select: `Label QA · GUI`, `Only assigned to them` |
| Team workflow | 3열 카드(간격 8). 카드 `padding: 12px`, r10, 테두리 1.5px, 간격 4: 이름 13/600 + 설명 11.5px `var(--muted)` 줄 높이 1.4. 선택은 테두리 `accent` + 바탕 `var(--active)`, 비선택은 `var(--line2)` + `var(--surface)` |

| 워크플로우 카드 | 설명 | 선택 |
|---|---|---|
| `Release pipeline` | `Assign → parallel build · QA → approve → tag` | |
| `Review loop` | `Work → self-check → review → apply` | ✓ |
| `Blank workflow` | `Start from a single trigger` | |

바닥 버튼: `Cancel` · `Create and edit workflow`(h36, `padding: 0 14px`, 테두리) · `Create team`(주 버튼). `Create and edit workflow`는 대화상자를 닫고 팀 워크플로우 편집기(소유자 `QA`)를 엽니다.

팀원 칩을 누르면 선택이 켜지고 꺼집니다. 팀장 지정 방법은 목업에 없습니다(7.2절 Q10).

### 4.11 데스크톱 · 팀 워크플로우 (`82a60330`)

워크플로우 편집기는 앱 전체를 덮는 전체 화면 오버레이입니다(`inset: 0`, z 46, 바탕 `var(--bg)`). 헤더·패널·상태 표시줄이 모두 가려집니다.

**상단 막대**(h52, `padding: 0 14px`, 간격 10, 아래 경계선, 바탕 `var(--panel)`)

| 요소 | 명세 |
|---|---|
| 닫기 | 32×32 r8, ‹ 18 `var(--text3)`, `aria-label="Close workflow"` |
| 범위 세그먼트 | `padding: 3px`, r8, 바탕 `var(--bg)`, 테두리 `var(--line2)`. 버튼 h28, `padding: 0 12px`, r6, 12px: `Teams` / `Agent`. 선택 바탕 `var(--active)` |
| 소유자 | 24×24 아이콘(팀: r6, 바탕 `var(--purple)`, 팀 첫 글자 `R` / 에이전트: 원, 팀원색, 이름 첫 글자) 11/600 + 이름 15/600 + `/`(`var(--muted)`) |
| 워크플로우 이름 | 드롭다운 버튼 h30, `padding: 0 10px`, r8, 테두리, 13px, 간격 6 + ⌄ 12. 팀은 `Release pipeline`, 에이전트는 `Personal routine` |
| 오른쪽 | `On` 체크박스(12.5px `var(--text3)`, 체크됨) · `Test run`(h32, `padding: 0 12px`, r8, 테두리, 12.5px, ▶ 12) · `Save`(h32, `padding: 0 14px`, 주 버튼 12.5px) |

**왼쪽 팔레트**(폭 210, 오른쪽 경계선, 바탕 `var(--panel)`, `padding: 8px`)

- 위 세그먼트(`margin-bottom: 8px`): `Nodes` / `Variables`. 버튼 `flex: 1`, h28, r6, 12/600. 선택은 바탕 `var(--active)` 글자 `var(--text)`, 비선택은 `var(--muted)`.
- Nodes 탭: 검색 input(h32 r8 12.5px, 플레이스홀더 `Find node`) → 묶음 머리 `.lbl`(`padding: 12px 6px 4px`) → 항목(`.row`, h32, `padding: 0 8px`, 간격 8, 12.5px `var(--text3)`, `cursor: grab`, 끌기 가능): 8×8 r2 색 사각 + 이름.

| 묶음 | 색 | 항목 |
|---|---|---|
| `Trigger` | `var(--green)` | Ticket created · status changed / PR opened · review / Schedule (cron) / Webhook / Manual run |
| `Agent` | `accent` | Assign to member / Request review / Lead distributes |
| `Flow` | `var(--purple)` | Condition (IF) / Parallel / Loop / Wait |
| `Human` | `#F2685E` | Human check (Needs you) / Ask with options |
| `Action` | `var(--blue)` | Git commit · push / Create PR / Change ticket status / Shell command / Phone alert / HTTP request |

- Variables 탭(목업 화면에는 없음): 묶음 `.lbl`(`padding: 10px 6px 4px`) → 항목(`.row`, `padding: 6px 8px`, 끌기, `title="Drag into a field"`): 1행 이름(mono 11.5 `var(--purple)`) + 오른쪽 형식 알약(10px, `padding: 0 5px`, r4, `var(--taggray)`/`var(--text4)`), 2행 값(mono 11 `var(--muted)`). 끝에 `+ Add variable`(h32, r8, 점선).

| 묶음 | 이름 | 값 | 형식 |
|---|---|---|---|
| Workflow | `$vars.release_version` | 0.3.2 | text |
| | `$vars.last_tag` | v0.3.1 | text |
| | `$vars.max_steps` | 5 | number |
| | `$vars.reviewer` | 지안 | agent |
| Team · global | `$team.repo` | inho-team/krill | text |
| | `$team.lead` | 서하 | agent |
| | `$env.GITHUB_TOKEN` | •••••••• | secret |
| From steps | `$trigger.ticket` | KRL-40 · release | object |
| | `$vars.notes` | output of 서하 | text |
| | `$vars.build.artifacts` | output of 태오 | list |

**캔버스**: 바탕 `var(--bg)` + 점 격자 `radial-gradient(var(--line2) 1px, transparent 1px)`, 간격 20px. 바깥 `padding: 24px`, 무대 830×600(절대 좌표).

노드(200×64, r12, 바탕 `var(--surface)`, 테두리 1.5px, `padding: 0 12px`, 간격 10):

| 상태 | 테두리 | 그림자 |
|---|---|---|
| 기본 | `var(--line2)` | `0 1px 2px rgba(0,0,0,.15)` |
| 선택 | `accent` | `0 0 0 3px rgba(232,184,107,.25)` |

- 포트: 8×8 원, 바탕 `var(--surface)`, 테두리 1.5px `var(--line4)`. 왼쪽 `left: -5px; top: 27px`(Trigger는 숨김), 오른쪽 `right: -5px; top: 27px`.
- 아이콘: Agent는 32 원 아바타(13/600). 나머지는 32×32 r8 상자, 아이콘 16:

| 종류 | 바탕 | 글자 | 아이콘 | 종류 라벨 |
|---|---|---|---|---|
| trig | `var(--taggreen)` | `var(--green)` | 번개(채움) | `Trigger` |
| logic | `var(--tagpurple)` | `var(--purple)` | 갈래 | `Flow` |
| human | `var(--redbg)` | `var(--redtext)` | 사람 | `Human check` |
| act | `var(--tagblue)` | `var(--blue)` | 화살표 | `Action` |
| agent | 팀원색 | `#FFFFFF` | 첫 글자 | `Agent` |

- 글: 제목 12.5/600 말줄임, 보조 11px `var(--muted)` 말줄임.
- 실행 배지: 노드 오른쪽 위 밖(`right: 8px; top: -9px`), `padding: 0 6px`, 줄 높이 17, r999, 10/600. `Done`은 `var(--tagblue)`/`var(--blue)`, `In progress`는 `var(--tagamber)`/`var(--hash)`.
- 연결선: 2px `var(--line4)` 곡선(세로 이동은 중간 y에서 꺾는 3차 베지어), 도착점에 r3.5 점. 되돌림·실패선은 `stroke-dasharray: 5 5`, `#F2685E`.
- 연결선 라벨: 알약(`padding: 2px 8px`, r999, 11px, 바탕 `var(--panel)`, 테두리 `var(--line2)`).

**팀 워크플로우 노드**(좌표는 무대 기준 왼쪽 위)

| ID | x,y | 종류 | 제목 | 보조 | 담당 | 실행 |
|---|---|---|---|---|---|---|
| n1 | 24,60 | trig | Ticket status changed | Label release · moved to In progress | | Done |
| n2 | 314,60 | agent | Assign to 서하 | Draft release notes | 서하 | In progress(선택) |
| n3 | 604,60 | logic | Parallel | 2 branches · join when both finish | | |
| n4 | 314,210 | agent | Assign to 태오 | Build · package Windows zip | 태오 | |
| n5 | 604,210 | agent | Assign to 하린 | Run the QA checklist hands-on | 하린 | |
| n6 | 459,360 | human | Human check | Needs you · approve release | | |
| n7 | 314,510 | act | Open PR and tag | chore/release → main · v0.3.2 | | |
| n8 | 604,510 | act | Notify phone | Send release summary | | |

연결: n1→n2, n2→n3, n3→n4, n3→n5, n4→n6, n5→n6, n6→n7(라벨 `Approve`, 초록, 위치 500,452), n7→n8, n6→n2 점선 빨강(라벨 `Back on reject`, 빨강, 위치 196,236. 선은 n6 왼쪽에서 x=272까지 간 뒤 위로 올라가 n2 왼쪽으로 들어감).

**바닥 실행 기록 줄**(h40, `padding: 0 16px`, 간격 16, 위 경계선, 바탕 `var(--panel)`, 12px `var(--muted)`): `Recent runs`(600 `var(--text3)`) + 항목(간격 6: 번호 mono + 배지(`padding: 0 6px`, 줄 높이 17, r4, 10.5/600) + 메타).

| 번호 | 배지 | 메타 |
|---|---|---|
| `#12` | `In progress`(`var(--tagamber)`/`var(--hash)`) | `서하 step · 4 min` |
| `#11` | `Done`(`var(--tagblue)`/`var(--blue)`) | `Yesterday · 18 min` |
| `#10` | `Needs you`(`var(--redbg)`/`var(--redtext)`) | `Awaiting approval 2h` |

**오른쪽 속성 패널**(폭 300, 왼쪽 경계선, 바탕 `var(--panel)`, `padding: 16px`, 간격 14, 스크롤)

- 머리: 노드 제목 14/600 + 오른쪽 종류 알약(11px, `padding: 1px 8px`, r999, `var(--taggray)`/`var(--text4)`).
- 필드 라벨: 11.5/600 `var(--text4)`. 입력류: h32, `padding: 0 10px`, r8, 테두리 `var(--line2)`, 바탕 `var(--bg)`, 12.5px.

Agent 노드일 때(이 화면은 n2 선택):

| 필드 | 내용 |
|---|---|
| `Agent` | 세그먼트 `Specific agent`(선택) / `By role` / `Auto`(h26 12px). Specific이면 select(`서하`, 태오, 하린, 민재, 도윤, 지안). By role이면 select(`Release manager · any free`, `QA · least busy`, `Build engineer · any free`). Auto면 안내 `The team lead picks someone at run time, based on load and skills.` |
| `Model` | select: `Inherit from agent`, `Claude · Opus 5.5`(n2 선택), `Claude · Sonnet 5.5`, `Claude · Haiku 5.5`, `Codex · gpt-5-codex`, `Gemini · 2.5 Pro`. 아래 세그먼트 `Low effort` / `Medium`(선택) / `High` |
| `Instructions` | textarea 5줄(12.5px, 줄 높이 1.55). n2 값: `Read the commits and PRs from {{ $vars.last_tag }} to main and write release notes for v{{ $vars.release_version }} in docs/release.` 아래 변수 칩(h22, `padding: 0 7px`, r6, mono 10.5, `var(--tagpurple)`/`var(--purple)`, `title="Insert variable"`): `{{ $vars.release_version }}`, `{{ $trigger.ticket.title }}`, `{{ $team.repo }}`, `{{ $vars.notes }}` |
| `Inputs` | 행: 키(mono 11.5 폭 70 `var(--text3)`) + 값 상자(mono 11 `var(--purple)`, `padding: 6px 8px`, r6, 바탕 `var(--bg)`, 테두리 `var(--line)`, 말줄임). n2: `ticket` = `{{ $trigger.ticket }}`, `range` = `{{ $vars.last_tag }}..main`. 아래 `+ Add input`(12px muted) |
| `Save output as` / `Run only if` | 2열. mono 상자(`padding: 7px 8px`, r8). n2: `$vars.notes`(`var(--purple)`), `{{ $trigger.ticket.label }} == "release"`(11px `var(--text3)`, 말줄임) |
| `Tools` | 체크박스 12.5px `var(--text3)`, 간격 10×14: [x] `Edit files` [x] `Shell` [ ] `Browser` [ ] `Git push` |
| `Timeout` / `On failure` | 2열 select: `30 min`·`2 hours` / `Retry twice`·`Human check`·`Another agent`·`Stop` |

다른 종류 노드를 고르면 패널 내용이 바뀝니다(소스 기준).

| 종류 | 필드 |
|---|---|
| Trigger | `Event` select(현재 제목, `When a PR opens`, `Daily 09:00`, `Webhook`, `Manual run`), `Condition` mono 상자 |
| Flow | `Rule` mono 상자(여러 줄, 줄 높이 1.6) |
| Human | `Who` select(`Me`), `Notifications` 문구 `Phone push + app Inbox · shown as Needs you`, `What to show` mono 상자 |
| Action | `Settings` mono 상자(여러 줄) |

노드별 조건·설정 값은 다음과 같습니다(mono 상자 내용).

| 노드 | 값 |
|---|---|
| n1 | `label == "release" && status → In progress` |
| n3 | `branches: [build, QA]` / `join: all` |
| n6 | `Release notes summary · build results · QA table` |
| n7 | `git.pr(base=main)` / `git.tag("v" + release.version)` |
| n8 | `notify(phone, "v0.3.2 is out")` |
| n4 | 지시문 `Build macOS and Windows for v{{ $vars.release_version }} and confirm the zip bundles the MSVC runtime.`, 입력 `version`, 출력 `$vars.build`, 조건 `always`, 모델 `Claude · Sonnet 5.5` |
| n5 | 지시문 `Run the open items in gui-acceptance.md against {{ $vars.build.artifacts }} and record results as a table.`, 입력 `notes`·`build`, 출력 `$vars.qa`, 모델 `Gemini · 2.5 Pro` |

### 4.12 데스크톱 · 에이전트 워크플로우 (`e9b8c9f4`)

4.11절과 같은 편집기입니다. 범위 세그먼트는 `Agent`, 소유자는 서하(원 아바타 `#D0694A`), 이름은 `Personal routine`, 선택 노드는 a3입니다.

| ID | x,y | 종류 | 제목 | 보조 | 담당 | 실행 |
|---|---|---|---|---|---|---|
| a1 | 24,60 | trig | When assigned a ticket | When assigned to 서하 | | Done |
| a2 | 314,60 | act | Gather context | Wiki · related PRs · past releases | | Done |
| a3 | 604,60 | agent | Plan | Leaves a to-do list on the ticket | 서하 | In progress(선택) |
| a4 | 604,210 | agent | Work | Edits and commands in its sandbox | 서하 | |
| a5 | 314,210 | logic | Self-check | Build · lint · retry twice on failure | | |
| a7 | 314,360 | agent | Request review | Hand to 지안 | 지안 | |
| a8 | 604,360 | act | Ticket Done · report | Summary to ticket and phone | | |
| a9 | 24,360 | human | Human check | Needs you · shows why it is stuck | | |

연결: a1→a2, a2→a3, a3→a4, a4→a5(직선 `M604 242H514`, 오른쪽에서 왼쪽), a5→a7(라벨 `Pass`, 초록, 420,304), a7→a8, a5→a9 점선 빨강(라벨 `Failed twice`, 빨강, 176,300).

a3 속성: 모델 `Inherit from agent`, 지시문 `Turn {{ $trigger.ticket.title }} and {{ $node["Gather context"].output }} into a to-do list. Suggest splitting past {{ $vars.max_steps }} items.`, 입력 `ticket` = `{{ $trigger.ticket }}`, `context` = `{{ $node["Gather context"].output }}`, 출력 `$vars.plan`, 조건 `always`.

그 밖 노드 값: a2 `wiki.search(ticket.title)` / `git.log(--since=2w)` / `pr.list(label=ticket.label)`. a5 `cargo build && cargo clippy` / `fail → back to Work (max 2)`. a8 `ticket.status = Done` / `notify(phone, summary)`. a9 `Last 40 lines of the failure log + what was tried`. a4 지시문 `Work through {{ $vars.plan.steps }} one by one. One commit per step.`, 출력 `$vars.diff`. a7 지시문 `Review only the changed docs in {{ $vars.diff }} and leave fixes as comments.`, 조건 `{{ $vars.diff.files }}.length > 0`, 모델 `Claude · Haiku 5.5`.

바닥 실행 기록 줄은 팀 워크플로우와 같은 값을 씁니다(7.2절 Q12).

열리는 경로: 팀원 행의 워크플로우 버튼, 팀원 설정의 `Edit workflow`, 상단 범위 세그먼트의 `Agent`.

---

## 5. 화면별 명세: 모바일

### 5.0 모바일 공통 크롬

- 루트: 390×844 고정, 세로 flex, `overflow: hidden`, 바탕 `var(--bg)`, 14px.
- 상태 표시줄(시계·배터리)이나 홈 인디케이터 같은 기기 안전 영역은 그리지 않았습니다(7.2절 Q15).
- `.lbl`은 데스크톱과 같지만 대문자 변환이 없습니다(`Open new`, `In progress · 2`처럼 원문 대소문자).
- hover 상태는 없습니다. 모든 버튼은 44px 이상 터치 대상을 씁니다.

#### 5.0.1 탭 화면(Teams·Tickets·Spaces·Changes)

**머리**(`padding: 20px 20px 12px`, 간격 8)

| 요소 | 명세 |
|---|---|
| 로고 | Teams 화면에서만 로고 마크 36×21 |
| 제목 | 22/600: `Teams`, `Tickets`, `Spaces`, `Changes` |
| Git 버튼 | 44×44, 브랜치 아이콘 20. 아이콘 색 `var(--text3)`(Changes 화면에서는 `accent`). 배지: `top: 7px; right: 6px`, 최소 폭 15, h15, `padding: 0 3px`, r999, 바탕 `accent`, 글자 `#1A1408` 9.5/700 `2`. `aria-label="Git · 2 changes"` |
| 설정 | 44×44, 톱니 19 `var(--text3)` |
| 검색 | 44×44, 돋보기 20 `var(--text4)`. 동작 없음 |

**본문**: 세로 스크롤, 아래 패딩 96(하단 탭에 가리지 않도록).

**하단 탭**(떠 있는 알약)

| 항목 | 명세 |
|---|---|
| 위치 | `position: absolute; left: 16px; right: 16px; bottom: 16px`, z 10 |
| 틀 | `padding: 6px`, 간격 4, r999, 테두리 `var(--line2)`, 바탕 `var(--menu)`, 그림자 `0 10px 28px rgba(0,0,0,.28)` |
| 항목 | `flex: 1`, h52, r999, 세로 배치 간격 3, 11px. 아이콘 22(선 1.8) + 라벨 |
| 활성 | 글자·아이콘 `accent`, 바탕 `var(--active)` |
| 비활성 | `var(--muted)`, 투명 |
| 항목 목록 | `Teams`(봇 아이콘), `Tickets`(체크 상자 아이콘), `Spaces`(브랜치 아이콘) |

화면에서 하단 탭 틀은 y 762–828입니다. Changes 화면에서는 하단 탭의 어느 항목도 활성이 아닙니다.

#### 5.0.2 세션 화면(터미널·에이전트·브라우저)

세션 화면에는 하단 탭이 없습니다. 머리는 두 줄입니다(바탕 `var(--panel)`, 아래 경계선).

| 줄 | 명세 |
|---|---|
| 1줄 | `padding: 12px 8px 4px`, 간격 4. 뒤로(44×44, ‹ 20) → 제목(16/600 말줄임, 현재 탭 이름) / 부제(mono 11 `var(--muted)` 말줄임, `krill / docs/release-0.3.1-result`) → 더보기(44×44, ⋮ 18 `var(--text4)`) |
| 2줄(탭 줄) | h44. 왼쪽 가로 스크롤 영역(`padding-left: 8px`) + 오른쪽 `+`(폭 48, 왼쪽 경계선 `var(--line)`, + 18 `var(--text)`) |
| 탭 | `padding: 0 12px`, 간격 7, 최대 폭 150, 13px, 아래 2px 줄(활성 `accent`). 글자 활성 `var(--text)`, 비활성 `var(--muted)`. 아이콘 15 + 이름(말줄임) + 6px 상태 점 |

모바일 세션 탭은 `zsh · st`, `서하`(work 점), `localhost:5173`, `도윤`(need 점) 4개입니다. 탭 줄이 넘치므로 4번째 탭은 잘려 보입니다. 뒤로 가기는 Teams 화면으로 돌아갑니다.

### 5.1 모바일 · 팀 (`9a2f3c60`)

본문 `padding: 0 12px 12px`.

**사용량 카드**: 버튼, 폭 `calc(100% - 16px)`, `margin: 0 8px 4px`, h44, `padding: 0 14px`, r12, 테두리 `var(--line)`, 바탕 `var(--surface)`, 간격 16. 누르면 설정이 열립니다.
- 엔진마다: 표식 17×17 r4(10/700) + 숫자 14/600 + `%` 11/500. `C 62%`, `X 28%`, `G 34%`. 숫자 색은 늘 `var(--text)`입니다(데스크톱과 달리 80% 빨강 규칙 없음).
- 오른쪽(간격 10, `var(--muted)`): caffeinate 컵 16(`accent`) + 플러그 16 + `3`(12.5px).

**팀 머리**(`padding: 14px 8px 6px`, 간격 8): 팀 이름 13/600 `var(--text3)` + 인원 12px `var(--muted)` + 오른쪽 `Workflow` 버튼(h32, `padding: 0 10px`, r8, 간격 6, 12px `var(--text4)`, 워크플로우 아이콘 17). 접기 기능은 없습니다.

**팀원 행**(r12, 선택 행 바탕 `var(--hover)`)

| 요소 | 명세 |
|---|---|
| 본문 버튼 | `padding: 10px 4px 10px 8px`, 간격 12, 가운데 정렬 |
| 아바타 | 40 원, 16/600 |
| 1행 | 이름 15/600 → 상태 배지(`margin-left: auto`, `padding: 1px 7px`, r4, 11/600, 줄 높이 16) → 엔진 표식 17×17 r4(10/700). 간격 7 |
| 2행 | 메시지 13px 말줄임(need면 `var(--redtext)`) |
| 편집 | 44×44, 연필 16 `var(--muted)` → 팀원 설정 시트 |

모바일 팀원 행에는 데스크톱의 팀원별 워크플로우 버튼이 없습니다.

**아래 버튼 줄**(`margin: 12px 8px 0`, 간격 8): `+ New team`, `+ Add member`. 각각 `flex: 1`, h46, r12, 점선, 글자 `var(--text4)`.

팀원 행을 누르면 세션 화면으로 갑니다(목업에서는 누른 팀원과 관계없이 현재 탭으로 감, 7.2절 Q16).

### 5.2 모바일 · 세션 터미널 (`4edadf07`)

세션 머리(제목 `zsh · st`) + 터미널 본문 + 단축키 줄.

**터미널 본문**: mono 12px, 줄 높이 1.7, `padding: 14px`, `var(--text3)`.

```
Phone size · restores 5 min after you leave   ← var(--muted), margin-bottom 6
4d8675b7 docs(krill): record 0.3.1 release results
83fb63d2 Merge PR #50 desktop-workspace
e3fa6b8d Merge PR #49 (tag: v0.3.1)
f4ba8ff6 test(desktop): Windows absolute paths
7f8ec9a3 fix(release): swap MSVC runtime
051488c1 fix(release): drop duplicate job
c1d53561 fix(release): recursive DLL search
0725f616 chore(release): bump to 0.3.1
2c705e2e fix(desktop): select full name
st % ▮                                         ← margin-top 8, muted, 커서 7×14
```

해시는 `var(--hash)`, 메시지는 `var(--text2)`입니다. 모바일 로그는 줄을 자르지 않고 메시지를 짧게 바꾼 버전입니다(데스크톱처럼 ref 색 구분이 없습니다).

**단축키 줄**: `padding: 6px 8px 12px`, 위 경계선, 바탕 `var(--panel)`, 양끝 정렬. 키는 최소 폭 44, h44, r8, mono 13 `var(--blue)`: `esc` `ctrl` `alt` `tab` `↑` `↓` `⏎`.

### 5.3 모바일 · 세션 에이전트 (`f3ee5817`)

세션 머리(제목 `서하`). 본문 `padding: 16px`, 간격 14, 14px, 줄 높이 1.55.

| 요소 | 명세 |
|---|---|
| 사용자 말풍선 | 오른쪽, 최대 82%, `padding: 10px 14px`, r14, 바탕 `var(--active)`. `Summarize the 0.3.1 release notes and list the plans in main` |
| 답변 | 아바타 없음, `var(--text2)`, 간격 8. `Summarized from tag v0.3.1. Four crates and nine plans are in main.` |
| 도구 카드 | 테두리 `var(--line2)`, r10, `padding: 10px 12px`, 바탕 `var(--surface)`: `git log v0.3.0..v0.3.1`(mono 12) + 오른쪽 `Done`(12px green). `Tool` 라벨 없음 |
| 답변 | `Open hands-on checks are filed as KRL-41 and KRL-44.` |
| 권한 요청 카드 | `padding: 12px`, r12, 테두리 `var(--amberline)`, 바탕 `var(--amberrow)`, 간격 10. 문구 `Edit permission request · docs/release/0.3.1.md`(13px, 경로만 mono). 버튼 줄(간격 8): `Allow`(flex 1, h44, r10, 주 버튼) · `Deny`(flex 1, h44, r10, 테두리) |

**컴포저**: 바깥 `padding: 10px 12px 16px`, 위 경계선. 상자는 r18, `padding: 12px 8px 8px 14px`, 나머지는 데스크톱과 같습니다.
- 입력란 15px, 플레이스홀더 `Ask 서하, @ or /`.
- 버튼 높이 40. 첨부·권한·음성은 36×40, 모델 버튼은 `padding: 0 6px` 간격 5, 컨텍스트 링 칸은 28×40, 정지는 40 원.

권한 요청 카드는 모바일에만 있습니다. 데스크톱 에이전트 화면에는 같은 카드가 없습니다(7.2절 Q6).

### 5.4 모바일 · 세션 브라우저 (`44c230af`)

세션 머리(제목 `localhost:5173`). 본문 `padding: 10px 12px 16px`, 간격 10.

| 요소 | 명세 |
|---|---|
| 주소 | mono 12 `var(--text4)`, `padding: 10px 12px`, r10, 테두리 `var(--line2)`, 바탕 `var(--surface)`. `localhost:5173/wiki`. 뒤로·새로고침 버튼 없음 |
| 페이지 | r12, 바탕 `#F4F4F2`, 글자 `#1B1C1F`, `padding: 22px`, 간격 12, 남은 높이 채움 |
| 페이지 제목 | `krill wiki` 20/600 |
| 페이지 본문 | `Watch the page an agent is driving, right on your phone.`(14px 줄 높이 1.5 `#55595F`) |
| 자리표시 | 블록 h140 r8 `#E4E4E0`, 막대 h14 r4 폭 70%·55% |
| 아래 표시 | 6px `accent` 점 + `서하 is driving`(12px `var(--muted)`) |

### 5.5 모바일 · 티켓 (`2789fd62`)

탭 화면, 제목 `Tickets`, 하단 탭 `Tickets` 활성. 본문 `padding: 0 12px 12px`.

- 필터 칩(`padding: 0 8px 8px`, 간격 6): 칩 `padding: 6px 12px`, r999, 13px. `All`(바탕 `var(--active)`), `My agents`, `Unassigned`(테두리 `var(--line2)`, 글자 `var(--text4)`).
- 그룹 머리: `.lbl`, `padding: 14px 8px 6px`, 문구 `{그룹} · {개수}`.
- 카드: `padding: 12px`, `margin-bottom: 6px`, r12, 바탕 `var(--surface)`, 테두리 `var(--line)`, 간격 8. 제목 14px 줄 높이 1.45. 메타 12px `var(--muted)`, 간격 8: 키(mono) → 태그(`padding: 1px 7px` r4) → 오른쪽 6px 점 + 담당(간격 5).

| 그룹 | 티켓 |
|---|---|
| `In progress · 2` | KRL-40(Release, 서하), KRL-44(Windows, 도윤) |
| `To do · 2` | KRL-41(GUI, Unassigned), KRL-46(Wiki, 지안) |
| `Done · 1` | KRL-37(Windows, 태오) |

모바일 목록에는 KRL-45가 없습니다(데스크톱 To do는 3개). 칸반을 여는 버튼도 이 화면에 없습니다(7.2절 Q4).

### 5.6 모바일 · 스페이스 (`61bba142`)

탭 화면, 제목 `Spaces`. 본문 `padding: 0 20px 12px`, 간격 14.

**저장소 카드**(r14, 바탕 `var(--surface)`, 테두리 `var(--line)`, `overflow: hidden`)
- 머리(`padding: 14px`, 간격 10): 28×28 r7 `var(--line)` 상자 `K`(600) → `krill`(15/600) → 오른쪽 `100.x.x.x`(mono 12 `var(--muted)`).
- 워크트리 행(h46, `padding: 0 14px`, 위 경계선, 간격 8): 가이드(mono 13 `var(--line4)`) → 아이콘 15 → 이름(mono 12.5) → 담당 아바타 22(11/600) → 메타 12px `var(--muted)`. 행 내용과 선택 행은 데스크톱 Spaces와 같습니다(4.0.3절 표).

**두 번째 카드**(`padding: 14px`, r14, 간격 10, 글자 `var(--text4)`): 28×28 상자 `0` + `0d2e4584-3195-45`(mono 13). 데스크톱 Spaces의 두 번째 저장소는 `st`입니다(7.2절 Q4).

**`+ New worktree`**: h48, r12, 점선, `var(--text4)`.

모바일 저장소 머리에는 GitHub 경로(`inho-team/krill`) 대신 데몬 주소가 보입니다.

### 5.7 모바일 · 변경 사항 (`8de3a719`)

탭 화면, 제목 `Changes`, Git 아이콘이 `accent`. 본문 `padding: 0 20px 12px`, 간격 10.

| 요소 | 명세 |
|---|---|
| 머리 줄 | `Commit graph`(12/600) + `All branches ▾`(mono 11 muted) + 빈 공간 + `↓ Pull 0`(h36, `padding: 0 10px`, r6, 테두리, 12px `var(--text3)`) + `↑ Push 1`(h36 주 버튼 12px) |
| 그래프 | SVG 56×360, 행 간격 36, 첫 점 y=18. 레인과 색은 데스크톱과 같음 |
| 커밋 행 | h36, 간격 2. 메시지 13.5px 말줄임, 메타 11px. 선택 상태·동작 칩 없음 |
| 변경 라벨 | `.lbl` `2 changes` |
| 파일 카드 | r12, 바탕 `var(--surface)`, 테두리. 행 `padding: 12px 14px`, mono 12.5, 간격 10: `M docs/release/0.3.1.md` 오른쪽 `+42`(green), `A docs/install/mac-mini.md` 오른쪽 `+88`(green). 둘째 행 위 경계선. 체크박스 없음 |
| 커밋 메시지 | `.lbl` `Commit message` + input h44, `padding: 0 12px`, r10, 테두리 `var(--line2)`, 바탕 `var(--surface)`, 14px. 값 `docs(krill): record 0.3.1 release results` |
| 버튼 | `Commit`(flex 1, h46, r10, 주 버튼) · `Create PR`(h46, `padding: 0 16px`, r10, 테두리) |

커밋 목록은 데스크톱 4.4절 표와 같습니다. 모바일에는 브랜치 전환, Fetch 등 동작 칩, 설명, Amend, Commit & push가 없습니다.

### 5.8 모바일 · + 새 탭 시트 (`72c075a8`)

세션 터미널 화면 위에 아래 시트가 올라온 상태입니다.

- 가림막: `inset: 0`, `rgba(0,0,0,.55)`, z 30. 위쪽 빈 영역을 누르면 닫힙니다.
- 시트: r `18px 18px 0 0`, 바탕 `var(--menu)`, 위 경계선 `var(--line3)`, `padding: 8px 12px 20px`.
- 손잡이: 36×4 r2 `var(--line4)`, 가운데, 아래 여백 8.
- 제목: `New tab` 16/600, `padding: 4px 8px 6px`.
- 묶음 머리: `.lbl`, `padding: 10px 8px 4px`(대소문자 그대로).
- 항목: h48, `padding: 0 8px`, 간격 12, 15px, r10. 아이콘 타일 32×32 r8 바탕 `var(--line)`(아이콘 17 `var(--text3)` / 엔진 표식 20×20 r5 11/700 / 점 9px) → 이름 → 오른쪽 힌트 12px `var(--muted)`.

항목은 데스크톱 메뉴(4.5절)와 같고, 키보드 단축키 힌트(`` ⌃` ``, `⌘⇧B`)만 없습니다. 묶음 사이 구분선도 없습니다.

### 5.9 모바일 · 팀원 설정 (`1345f409`)

팀 화면 위 아래 시트(가림막 .55, z 36, 시트 틀은 5.8절과 같음, `padding: 8px 20px 20px`, 간격 14).

| 요소 | 명세 |
|---|---|
| 머리 | 아바타 44 원(바탕 `#D0694A` 고정, 18/600) + `Member settings`(17/600) / 팀 이름(12.5px muted, `Release`) |
| Name | 라벨 12/600 `var(--text3)`. input h44, `padding: 0 12px`, r10, 15px |
| Agent engine | 접이식 목록(r12, 테두리 `var(--line2)`, 바탕 `var(--bg)`, `overflow: hidden`). 머리 행 h52, `padding: 0 14px 0 10px`, 간격 10: 표식 30×30 r8(14/700) → `Claude Code` 15/600 → `Anthropic` 12.5px → 오른쪽 ⌄ 14 |
| 펼친 목록 | 행 h48, 위 경계선, 같은 배치 + 오른쪽 `✓`(green). 선택 행 바탕 `var(--active)`. 끝에 `+ Connect another engine`(h48, `padding-left: 50px`, 14px `var(--text3)`) → 설정 |
| 버튼 | `Cancel` · `Save`(각각 flex 1, h48, r12), 위 여백 4 |

모바일 팀원 설정에는 팀 선택, 성격·작업 방식, 지시문, 워크플로우 편집이 없습니다. 아바타 색이 서하 색(`#D0694A`)으로 고정돼 있습니다(7.2절 Q16).

### 5.10 모바일 · 칸반 보드 (`99fbb3f5`)

전체 화면 오버레이(z 35, 바탕 `var(--bg)`). 하단 탭이 가려집니다.

- 머리(`padding: 16px 8px 8px 20px`, 간격 6): `Ticket board`(20/600) + 닫기(44×44, × 18 `var(--text3)`). 필터 알약과 새 티켓 버튼은 없습니다.
- 열 줄: 가로 스크롤, 간격 10, `padding: 6px 20px 20px`, `scroll-snap-type: x mandatory`.
- 열: 폭 300 고정, `scroll-snap-align: start`, `padding: 10px`, r14, 바탕 `var(--panel)`, 테두리 `var(--line)`, 간격 8, 세로 스크롤. 머리: 8px 점 + 이름 14/600 + 개수 12px.
- 카드: `padding: 12px`, r12, 바탕 `var(--surface)`, 테두리, 간격 10. 제목 14px 줄 높이 1.45. 메타 12px: 키(mono) → **태그 알약**(`padding: 1px 6px` r4) → 추가 문구(`var(--redtext)`). 바닥: 위 경계선, `padding-top: 8px`, 13px `var(--text4)`: 엔진 표식 20×20 r5(11/700) + 담당.
- `+ Add card`: 최소 h44, r10, 점선, 13px.

화면에는 To do 열 전체와 In progress 열 앞부분이 보입니다. 열 바탕이 데스크톱(`var(--bg)`)과 달리 `var(--panel)`입니다.

### 5.11 모바일 · 라이트 모드 (`f7b04e16`)

5.1절 팀 화면에 `.light`를 붙인 것입니다. 6.2절을 봅니다.

### 5.12 모바일 · 라이트 세션 (`1261ec55`)

5.3절 에이전트 세션에 `.light`를 붙인 것입니다. 권한 요청 카드는 `var(--amberrow)` `#FDF7EC` 바탕, `var(--amberline)` `#E8CF9F` 테두리가 됩니다.

### 5.13 모바일 · 설정 (`f5eae59e`)

전체 화면 오버레이(z 37). 데스크톱과 달리 섹션 탭 없이 한 화면에 이어 붙였습니다.

- 머리(`padding: 12px 8px 8px`, 간격 4): 뒤로(44×44, ‹ 20) + `Settings`(20/600).
- 본문: `padding: 4px 16px 24px`, 간격 10, 스크롤.
- `.lbl` `Connected AI`(`padding: 6px 4px 0`).
- 엔진 카드(r14, 테두리 `var(--line)`, 바탕 `var(--surface)`, `padding: 14px`, 간격 10):
  - 머리(간격 10): 표식 32×32 r8(14/700) → 이름 15/600 / `{요금제} · {n} members`(12px muted) → 오른쪽 `Connected`(12px green, 6px 점).
  - 막대 2개: 1행 라벨(12.5px `var(--text3)`) + 리셋(11.5px muted, 왼쪽 여백 8) + 오른쪽 %(mono 500 막대 색). 2행 막대 h6 r3.

| 엔진 | 둘째 줄 | 막대 1 | 막대 2 |
|---|---|---|---|
| Claude Code | `Max plan · 4 members` | `5-hour limit` `in 1h 12m` 62% | `Weekly limit` `Thu 09:00` 41% |
| Codex | `Pro · 1 members` | `5-hour limit` `in 3h` 28% | `Weekly limit` `Fri 00:00` 55% |
| Gemini CLI | `Free tier · 1 members` | `Requests today` `midnight` 34% | `Requests / min` `Plenty` 12% |

- `.lbl` `General`(`padding: 10px 4px 0`) + 카드(r14):

| 행 | 명세 |
|---|---|
| `Theme` | `padding: 10px 14px`, 최소 h36. 세그먼트(`padding: 3px`, r9, 바탕 `var(--bg)`, 테두리): `Dark` `Light`(h32, `padding: 0 14px`, r7, 13px). `System` 없음 |
| `Remote daemons` | h52. 오른쪽 `st · connected`(mono 12 green) |
| `Needs-you alerts` | h52, 오른쪽 체크박스 20×20(체크됨) |
| `Alert at 80% of limit` | h52, 체크박스(체크됨) |

행 사이는 아래 경계선, 글자 14px입니다.

### 5.14 모바일 · 새 팀 (`1c815543`)

팀 화면 위 아래 시트(z 38, 시트 틀 5.8절, `padding: 8px 20px 20px`, 간격 14).

| 요소 | 명세 |
|---|---|
| 제목 | `New team` 17/600 |
| Team name | input h44 r10 15px, 값 `QA` |
| Members | 칩 h38, `padding: 0 12px 0 5px`, r999, 간격 7, 13px. 아바타 28(12/600). 선택 칩은 테두리 `accent` 바탕 `var(--active)`. 순서 `하린`(선택) `도윤`(선택) `태오` `지안` `서하` `민재`. 팀장 ★ 표시와 `+ New member` 없음 |
| Start from a workflow | 카드 세로 목록(간격 8). 카드 `padding: 10px 12px`, r10, 테두리 1.5px, 간격 2: 이름 14/600 + 설명 12px muted. `Review loop` 선택 |
| 버튼 | `Cancel` · `Create team`(각각 flex 1, h48, r12) |

데스크톱에 있는 팀 아이콘·색, "What the team owns", Default space, Tickets to pick up, `Create and edit workflow`가 모바일에는 없습니다.

### 5.15 모바일 · 팀 워크플로우 (`3870d656`)

전체 화면 오버레이(z 38). 노드 그래프 대신 세로 단계 목록으로 보여 줍니다.

**머리**(`padding: 12px 8px 4px`, 간격 4): 뒤로(44×44) → 제목 `Release pipeline`(17/600) / 부제 `Release workflow · On`(12px muted) → 오른쪽 `Test`(h36, `padding: 0 12px`, r10, 테두리, 13px).

**범위 세그먼트**(`padding: 6px 16px 10px`): 틀 `padding: 3px`, r10, 바탕 `var(--panel)`, 테두리 `var(--line2)`. 버튼 h34, `padding: 0 16px`, r8, 13px: `Teams`(선택) / `Agent`.

**단계 목록**(`padding: 4px 16px 24px`). 단계마다 가로 배치, 간격 12:
- 왼쪽 열(폭 36): 아이콘 36×36(팀원이면 원 + 팀원색 + 흰 첫 글자, 아니면 r10 + 종류 색) 13/700 → 아래 세로선(폭 2, 최소 h14, `var(--line2)`, 마지막 단계는 숨김).
- 오른쪽(`padding: 2px 0 14px`, 간격 3): 제목 14.5/600 + 실행 배지(`padding: 0 6px`, 줄 높이 17, r4, 10.5/600) / 보조 12.5px muted / 메모 알약(`margin-top: 4px`, `padding: 2px 8px`, r999, 11.5px, 테두리 `var(--line2)`, 글자 메모 색).

종류별 글리프: trig `▶`, logic `∥`, human `!`, act `→`. 색은 데스크톱 노드 아이콘과 같습니다.

| # | 종류 | 제목 | 보조 | 실행 | 메모(색) |
|---|---|---|---|---|---|
| 1 | trig | Ticket status changed | Label release · moved to In progress | Done | |
| 2 | 서하 | Assign to 서하 | Draft release notes | In progress | |
| 3 | logic | Parallel | `태오: build · Windows zip  ·  하린: QA hands-on` | | `Continue when both finish`(`var(--text4)`) |
| 4 | human | Human check | Needs you · approve release | | `Back to 서하 on reject`(`#F2685E`) |
| 5 | act | Open PR and tag | chore/release → main · v0.3.2 | | |
| 6 | act | Notify phone | Send release summary | | |

목록 끝: `+ Add step`(폭 100%, h46, r12, 점선, `var(--text4)`) + 안내 `Free-form node editing is on desktop`(12px muted, 가운데, 위 여백 10).

데스크톱의 n4(태오)·n5(하린) 두 노드가 모바일에서는 Parallel 단계의 보조 문구 하나로 합쳐집니다.

### 5.16 모바일 · 에이전트 워크플로우 (`c5f57014`)

5.15절과 같은 틀. 제목 `Personal routine`, 부제 `서하 workflow · On`, 세그먼트 `Agent` 선택.

| # | 종류 | 제목 | 보조 | 실행 | 메모 |
|---|---|---|---|---|---|
| 1 | trig | When assigned a ticket | When assigned to 서하 | Done | |
| 2 | act | Gather context | Wiki · related PRs · past releases | Done | |
| 3 | 서하 | Plan | Leaves a to-do list on the ticket | In progress | |
| 4 | 서하 | Work | Edits and commands in its sandbox | | |
| 5 | logic | Self-check | Build · lint | | `On failure back to Work · human check after 2`(`#F2685E`) |
| 6 | 지안 | Request review | Hand to 지안 | | |
| 7 | act | Ticket Done · report | Summary to ticket and phone | | |

데스크톱의 a9(Human check) 노드는 모바일에서 5번 단계의 메모로 바뀝니다.

---

## 6. 데스크톱과 모바일 대응, 라이트 모드

### 6.1 데스크톱 ↔ 모바일 대응표

| 기능 | 데스크톱 | 모바일 | 차이 |
|---|---|---|---|
| 팀·팀원 목록 | 왼쪽 패널 Agents 탭(아바타 30, 팀 접기, 트리 가이드선) | Teams 화면(아바타 40, 접기 없음) | 모바일은 팀원별 워크플로우 버튼이 없고 팀 머리에 `Workflow` 글자 버튼 |
| 사용량 | 상태 표시줄 칩(80% 이상 빨강) | Teams 화면 위 카드(색 규칙 없음) | 모바일 카드에 caffeinate·데몬 수도 함께 |
| 세션 탭 | 가운데 탭 행(위 줄 강조, 닫기 ×) | 세션 머리의 탭 줄(아래 줄 강조, 닫기 없음) | 모바일에는 탭 닫기가 없음 |
| 새 탭 | `+` 팝오버 메뉴(단축키 힌트) | 아래 시트(아이콘 타일, 힌트 없음) | 항목 구성은 같음 |
| 터미널 | 분할 두 칸, 줄 말줄임 | 한 칸, 폰 크기 안내 줄, 단축키 줄 | |
| 에이전트 | 아바타 `C`, `Tool` 라벨, 오른쪽 안내 문구 | 아바타 없음, 권한 요청 카드 | 권한 요청은 모바일에만 |
| 브라우저 | 뒤로·새로고침 + 전체 URL | URL만, "서하 is driving" | |
| 티켓 목록 | 오른쪽 패널(6개, `.row` hover) | Tickets 화면 카드(5개), 필터 칩 | 모바일은 KRL-45 없음 |
| 칸반 | 대화상자, 4열 격자, 필터 알약, 카드에 태그 없음 | 전체 화면, 열 300px 가로 스냅, 카드에 태그 | |
| 스페이스 | 왼쪽 패널 Spaces 탭(28px 행) | Spaces 화면 카드(46px 행) | 두 번째 저장소가 `st` ↔ `0d2e4584-3195-45` |
| Git | 오른쪽 패널(브랜치 메뉴, 동작 칩, 선택 커밋, Amend 등) | Changes 화면(그래프·변경·커밋만) | 모바일 Git 진입은 머리 아이콘 |
| 파일 | 오른쪽 패널 Files | 없음 | |
| 팀원 설정 | 대화상자(성격·엔진·지시문·워크플로우) | 아래 시트(이름·엔진만) | |
| 새 팀 | 대화상자(아이콘·색·소유 범위·스페이스·티켓 규칙) | 아래 시트(이름·팀원·워크플로우) | |
| 워크플로우 | 노드 편집기(팔레트·캔버스·속성) | 단계 목록 + `+ Add step` | 모바일 안내 `Free-form node editing is on desktop` |
| 설정 | 대화상자 4개 섹션 | 한 화면(Connected AI + General) | 모바일에 Language·Terminal font·Accent·Notifications 상세 없음 |
| 상태 표시줄 항목 | caffeinate, 서버 2, 터미널 5, 데몬 3 | 사용량 카드의 컵·플러그 3 | 서버·터미널 수는 모바일에 없음 |
| Needs you 총계 | 헤더 알약 `Needs you 2` | 없음 | |
| 검색 | 없음 | 머리 돋보기(동작 없음) | |

### 6.2 라이트 모드

라이트 모드는 루트에 `.light` 클래스를 붙여 3.1절 변수만 바꿉니다. 배치·크기·문구는 그대로입니다. 렌더링을 비교하면 다음이 달라 보입니다.

| 항목 | 다크 | 라이트 |
|---|---|---|
| 앱 바탕 / 패널 | `#0E0F12` / `#121419` | `#FAFAF8` / `#F3F3F0` |
| 카드·컴포저 | `#15171C` | `#FFFFFF` |
| 선택 행 | `#1C1F26` | `#E9E9E5` |
| 활성 세그먼트·말풍선 | `#1F2330`(남색 기운) | `#E4E8F3`(옅은 파랑) |
| 기본 글자 | `#E6E8EC` | `#17181B` |
| 커밋 해시·In progress 글자 | `#E8C468` | `#956800` |
| Needs you 글자 / 바탕 | `#F59A92` / `#2A1A1A` | `#B3261E` / `#FBE8E6` |
| Claude 표식 글자 | `#E39A6B` | `#B4592C` |
| 메뉴·시트·하단 탭 | `#1A1D23` | `#FFFFFF` |

바뀌지 않는 것(하드코딩)과 그 결과:

- 강조색 `#E8B86B`가 그대로입니다. 밝은 바탕 위에서 활성 탭 줄, 하단 탭 활성 글자(`Teams`), 터미널 `Plans in main:` 글자, caffeinate 아이콘의 대비가 낮아집니다.
- Windows 태그 글자 `#E8B86B`가 옅은 호박색 바탕(`#F9EDD8`) 위에 놓여 거의 읽히지 않습니다.
- need 점 `#F2685E`, 아바타색, 브라우저 예시 페이지 색, 강조 버튼 글자 `#1A1408`은 그대로입니다.
- Git 그래프 SVG 선은 다크용 hex라 라이트에서 ref 칩 색(`--blue` `#2D5BC9` 등)과 어긋납니다.
- 그림자 값은 다크와 같습니다(라이트에서 상대적으로 진해 보임).
- 로고 마크는 같은 파일을 씁니다. 로고 시트에는 라이트용 로고(글자 `#111A2B`)가 따로 있지만 헤더는 마크만 쓰므로 영향이 없습니다.
- 모바일 라이트 화면에서도 같은 규칙입니다.

---

## 7. 구현 시 주의점

### 7.1 틀리기 쉬운 것

1. **탭 모양이 두 가지입니다.** 가운데 세션 탭은 위쪽 2px 강조 줄, 활성 배경 `var(--bg)`, 오른쪽 경계선, 닫기 ×가 늘 보이는 사각 탭입니다. 패널 탭(Agents/Spaces, Tickets/Files/Git)과 모바일 탭은 아래쪽 2px 밑줄만 있는 글자 탭입니다. 둥근 모서리나 알약 탭으로 바꾸지 않습니다. 비활성 탭도 2px 투명 줄을 둬서 높이를 맞춥니다.
2. **상태 배지와 점은 색이 다릅니다.** `In progress` 배지 글자는 `var(--hash)`(`#E8C468`)이고, 같은 상태의 점은 `accent`(`#E8B86B`)입니다. `Needs you` 배지 글자는 `var(--redtext)`, 점은 `#F2685E`입니다. 하나로 합치지 않습니다.
3. **엔진 표식은 엔진마다 바탕·글자 조합이 다릅니다.** Codex `X`는 회색 바탕에 기본 글자색이라 다크에서는 흰 글자입니다. 표식 크기는 쓰이는 곳마다 14~36px로 다르니 3.3절 표를 따릅니다.
4. **말줄임 위치.** 팀원 메시지, 탭 이름, 커밋 메시지, 워크트리 이름, 노드 제목·보조, ref 칩(150px)은 한 줄 말줄임입니다. 티켓 제목과 칸반 카드 제목은 여러 줄로 감깁니다. 데스크톱 터미널 로그는 줄마다 말줄임이고, 모바일 터미널은 감기도록 짧은 문구를 씁니다.
5. **한국어 이름은 줄바꿈하지 않습니다.** 팀원 이름에는 `white-space: nowrap`이 있습니다. 아바타 글자는 이름의 첫 글자 하나(`서`, `태` …)이고 흰색입니다.
6. **글자 크기에 소수점이 있습니다.** 10.5, 11.5, 12.5, 13.5, 14.5px를 반올림하지 않습니다. 기본 크기는 데스크톱 13px, 모바일 14px로 서로 다릅니다.
7. **`.lbl` 대문자 변환은 데스크톱에만 있습니다.** 같은 문구(`Open new`)가 데스크톱에서는 `OPEN NEW`, 모바일에서는 `Open new`로 보입니다.
8. **경계선 단계.** 영역은 `--line`, 컨트롤은 `--line2`, 떠 있는 표면은 `--line3`, 트리·연결선은 `--line4`입니다. 섞으면 대비가 바뀝니다.
9. **대화상자 바탕이 두 종류입니다.** 팀원 설정·새 팀은 `var(--menu)`, 칸반·설정은 `var(--panel)`입니다. 워크플로우는 대화상자가 아니라 앱 전체를 덮는 화면입니다.
10. **주 버튼 글자는 `#1A1408`입니다.** 흰색이나 `var(--bg)`가 아닙니다.
11. **팀원 행 레이아웃.** 이름·배지·표식 한 줄 + 메시지 한 줄 + 오른쪽 26px 버튼 두 개입니다. 260px 안에서 겹치지 않게 만들어야 합니다(Q2 결정에 따름).
12. **Needs you 연결.** 헤더 개수(2)는 need 상태 팀원 수(도윤·지안)와 같습니다. 탭 점, 새 탭 메뉴의 `Attach to a running agent`, 티켓 담당 점, 칸반 `Needs you` 필터, 워크플로우 실행 `#10`이 모두 같은 상태를 다른 곳에서 보여 줍니다.
13. **사용량 색 규칙이 두 가지입니다.** 막대는 80%↑ 빨강, 60%↑ 강조색, 나머지 초록. 상태 표시줄 숫자는 80%↑만 빨강이고 나머지는 기본 글자색. 모바일 카드 숫자는 늘 기본 글자색입니다.
14. **스크롤바는 숨깁니다.** 스크롤 자체는 됩니다.
15. **데스크톱 고정 높이.** 본문 영역 820px(`min-height`, 좌우 패널 `max-height`)은 900px 창을 전제로 한 값입니다. 실제 창 높이에 맞춰 늘어나야 하는지는 Q14를 봅니다.
16. **목업 렌더링의 로고.** 앱 화면 28개 가운데 2개(`ce2d926c`, `9a2f3c60`)만 로고 이미지를 품고 있고, 나머지는 이미지 경로가 깨져 빈 상자로 보입니다. 내보내기 문제이므로 모든 화면에 `krill-mark.svg`를 넣습니다.

### 7.2 미결정 질문(사용자 확인 필요)

| # | 질문 | 근거 |
|---|---|---|
| Q1 | **UI 문구 언어.** 목업 문구는 영어이고 팀원 이름만 한국어입니다. 설정에 `Language: English / 한국어`가 있습니다. 첫 구현의 기본 언어를 영어로 둘지, 한국어 문구도 함께 만들지 정해 주세요. | 화면 전체, 4.9절 General |
| Q2 | **좁은 팀원 행.** 260px 왼쪽 패널에서 상태 배지·엔진 표식이 두 버튼(워크플로우·설정)과 겹칩니다. 버튼을 hover 때만 보일지, 패널을 넓힐지, 배지를 줄일지 정해 주세요. | 4.0.3절, 렌더링 |
| Q3 | **Git 탭 행 넘침.** Git 탭이 열리면 배지 `2 · ↑1`이 두 줄로 감기고 브랜치 이름이 340px 패널 밖으로 넘칩니다. 브랜치 이름을 탭 행에서 뺄지, 줄일지 정해 주세요. | 4.4절, 렌더링 |
| Q4 | **목업 데이터 불일치.** Tickets 배지는 7인데 오른쪽 목록은 6개, 칸반은 9개, 모바일 목록은 5개입니다. 스페이스의 두 번째 저장소는 데스크톱 `st`, 모바일 `0d2e4584-3195-45`입니다. 원격 데몬은 상태 표시줄·설정에서 3대, 모바일 설정에서 `st` 하나입니다. 모두 예시 데이터로 보고 실제 데이터를 따르면 되는지 확인해 주세요. 모바일 Tickets 화면에서 칸반을 여는 버튼 위치도 정해 주세요. | 2.3절, 5.5·5.6·5.13절 |
| Q5 | **터미널 탭 안 분할.** `zsh · st` 탭 하나 안에 두 칸(`git log`와 `Terminal 9 · claude`)이 나란히 있습니다. 탭 하나가 여러 칸을 품는 구조(칸 분할)인지, 기본 화면이 분할 상태인지 확인해 주세요. 칸 머리나 칸 크기 조절 손잡이는 목업에 없습니다. | 4.1절 |
| Q6 | **에이전트 화면 차이.** 데스크톱 답변 아바타는 팀원 아바타가 아니라 엔진 표식 `C`입니다. 권한 요청 카드(`Allow`/`Deny`)는 모바일에만 있습니다. 데스크톱에도 같은 카드를 둘지, 아바타를 팀원으로 바꿀지 정해 주세요. | 4.2·5.3절 |
| Q7 | **글꼴.** 목업은 Inter·Noto Sans KR·JetBrains Mono 웹 글꼴을 씁니다. 네이티브 앱에서 이 글꼴을 번들할지, 시스템 글꼴로 대신할지 정해 주세요. 700 굵기는 불러오지 않아 합성됩니다. 터미널 글꼴은 설정에서 `JetBrains Mono · 13` / `D2Coding · 13`을 고르게 돼 있습니다. | 3.2절, 4.9절 |
| Q8 | **팀원 역할 입력.** 데이터와 `Auto-write`는 역할(`Release manager` 등)을 쓰지만 팀원 설정 대화상자에는 역할 입력이 없습니다. 역할 칩을 추가할지 정해 주세요. 모바일 팀원 설정에는 성격·지시문도 없습니다. | 4.6·5.9절 |
| Q9 | **눌리지 않는 요소.** 헤더 `Needs you 2` 알약, 모바일 검색 버튼, 설정 `System` 테마, 데스크톱 `Split right`·`More tabs`, `+ New ticket`에는 동작이 없습니다. 각각 무엇을 여는지 정해 주세요(예: `Needs you`를 누르면 칸반 Needs you 필터) (추정). | 4.0.2절 등 |
| Q10 | **팀장 지정.** 새 팀 대화상자는 `★ Lead`를 보여 주지만 팀장을 바꾸는 방법이 없습니다. 칩을 누르면 선택만 켜고 꺼집니다. 팀장 지정 방식을 정해 주세요. 새 팀에 고른 색이 왼쪽 패널 어디에 보이는지도 목업에 없습니다(워크플로우 머리의 팀 아이콘은 보라 `R`). | 4.10·4.11절 |
| Q11 | **라이트 모드 강조색.** 강조색 `#E8B86B`, Windows 태그 글자, Git 그래프 선 색이 라이트에서도 그대로라 대비가 낮습니다. 라이트용 강조색 값을 따로 둘지 정해 주세요. | 6.2절 |
| Q12 | **실행 기록 범위.** 에이전트 워크플로우 화면도 팀 워크플로우와 같은 `Recent runs`(`#12 서하 step` 등)를 보여 줍니다. 워크플로우마다 기록이 따로인지 확인해 주세요. | 4.12절 |
| Q13 | **움직임.** 목업에는 접기 화살표 회전(.15s)만 있습니다. 메뉴·대화상자·모바일 시트의 등장 애니메이션을 넣을지, 넣지 않을지 정해 주세요. | 3.7절 |
| Q14 | **창 크기 대응.** 데스크톱은 1440×900 한 장뿐입니다. 창이 1160px보다 좁으면 목업 CSS로는 오른쪽 패널이 아래로 내려갑니다. 좁은 창에서 패널을 접을지, 최소 창 크기를 둘지, 좌우 패널 폭을 끌어서 바꿀 수 있는지 정해 주세요. 창 제목 표시줄(macOS 신호등 버튼, Windows 캡션)의 위치도 목업에 없습니다. | 4.0.1절 |
| Q15 | **모바일 안전 영역.** 모바일 목업은 기기 상태 표시줄과 홈 인디케이터를 그리지 않았습니다. 하단 탭 `bottom: 16px`을 안전 영역 위에서 잴지 정해 주세요. | 5.0절 |
| Q16 | **모바일 이동 규칙.** 팀 화면에서 팀원 행을 누르면 그 팀원의 에이전트 세션이 아니라 마지막 세션 탭(터미널)으로 갑니다. 모바일 팀원 설정 시트의 아바타 색도 서하 색으로 고정돼 있습니다. 둘 다 목업 단순화로 보고 "누른 팀원의 세션으로 이동", "팀원 색 사용"으로 구현해도 되는지 확인해 주세요(추정). | 5.1·5.9절 |
| Q17 | **강조색 선택지.** 컴포넌트 속성의 강조색 선택지는 `#E8B86B`, `#8FB4FF`, `#7FD1A0`, `#C9A2F2`인데, 설정 화면 견본은 `#E8B86B`, `#F07454`, `#8FB4FF`, `#7FD1A0`입니다. 어느 4색을 제공할지 정해 주세요. | 1.1절, 4.9절 |
| Q18 | **모델 이름.** 목업의 모델 이름(`Opus 5.5`, `Sonnet 5.5`, `Haiku 5.5`, `gpt-5-codex`, `Gemini 2.5 Pro`)과 모델 ID(`claude-opus`, `gpt-codex`, `gemini-pro`)는 예시인지, 표시 형식을 이대로 고정할지 확인해 주세요. | 4.2·4.9·4.11절 |
| Q19 | **칸반 추가 문구 색.** 칸반 카드의 `PR #52`가 `Needs you`와 같은 빨간 글자(`var(--redtext)`)입니다. PR 링크를 경고색으로 보여 주는 것이 의도인지 확인해 주세요. | 4.7절 |
| Q20 | **문법.** 모바일 설정의 `1 members`처럼 단수형 처리가 빠진 문구가 있습니다. 원문을 그대로 둘지, 단·복수를 맞출지 정해 주세요. | 5.13절 |
