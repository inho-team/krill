# krill Rust 데스크톱 디자인 적용 계획(D0–D7)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사용자가 보낸 디자인 시안 「krill ADE 레이아웃 개선」(2026-12-14 메일, Drive HTML)대로 Rust 데스크톱(`krill-desktop`)의 화면을 만든다.

**Architecture:**
- 지금 로드맵(R1 3c·3d → R2)의 순서와 범위를 유지하고, 각 단계를 시안의 모양으로 만든다.
- 데몬에 없는 기능(팀, 성격, 워크플로, 티켓 라벨, 엔진 넘김)은 D7로 묶어 R2 뒤 새 단계로 둔다.
- 색·간격 토큰은 `krill-desktop`의 `theme` 모듈 하나에 둔다. 화면 모듈은 토큰 이름만 쓴다.

**Spec:**
- 시안 원본은 저장소에 넣지 않는다(원본 스크린샷 금지 규칙). 아래 "시안 요약"이 기준이다.
- 3c·3d 동작은 [3단계 설계](../specs/2026-12-13-krill-desktop-workspace-design.md)를 따르고, 이 문서의 "바뀐 결정"이 그 위에 덮인다.

## 사용자 결정 (2026-12-14)

| 항목 | 결정 |
| --- | --- |
| D7(데몬에 없는 새 기능) | R2 뒤 새 단계로 넣는다 |
| Agents 탭 그룹 | D7(팀) 전까지 space별로 묶는다 |
| UI 언어 | 한국어를 기본으로 하고 영어도 지원한다 |
| 글꼴 | 글꼴 파일을 넣지 않고 시스템 글꼴을 쓴다 |
| 3c 에이전트 묶음 | 설계의 상태별 묶음 대신 시안의 그룹별 묶음으로 바꾼다. 상태는 줄의 배지로 보인다 |
| R2 순서 | Chat → Git → Tickets·Files → 설정 → 편집기·검색 → 위키·Inbox → 브라우저 |

- R2 순서에서 편집기·검색·위키·Inbox의 자리는 질문에 없던 항목이다. 브라우저를 마지막에 두는 결정에 맞춰 그 앞에 놓았다.

## 시안 요약

시안에는 화면 두 개(「krill 워크스페이스」, 「krill 데스크톱 — Agent」)가 들어 있다. 두 번째 화면은 첫 화면에 클릭 동작과 아래 화면들을 더한 것이다.

- **셸:**
  - 상단 바: 로고, 「Needs you N」 배지, 설정 버튼.
  - 왼쪽 사이드바: Agents·Spaces 탭.
  - 가운데: 종류가 섞인 탭 줄(터미널, 에이전트, 브라우저, 작업)과 분할.
  - 오른쪽 패널: Tickets·Files·Git.
  - 하단 상태바: 버전, 엔진별 사용량, caffeinate·터미널·서버 개수.
- **Agents 탭:** 그룹 머리(이름, 개수), 줄마다 아바타 머리글자, 이름, 상태 배지(In progress, Done, Idle, Needs you), 엔진 글자(C/X/G), 현재 작업 한 줄.
- **Spaces 탭:** 저장소 → 기본 브랜치 → 워크트리 트리, 브랜치별 담당 에이전트 아바타, merged 표시.
- **Chat 탭:** 사용자 말풍선, 도구 호출 카드, 입력창(첨부, 권한, 모델·추론 강도, 마이크, 중지).
- **Git 패널:** 브랜치 선택, Pull·Push, Fetch·Stash·Pop stash·Merge·Rebase, 커밋 그래프, 커밋별 동작, 스테이징, 커밋 메시지, Commit·Commit & push·Create PR.
- **Tickets:** 상태별 목록과 칸반 보드. 카드에 `KRL-40` 번호, 라벨, 담당.
- **멤버 설정·팀·워크플로:** 성격·작업 스타일, 엔진, 지시문, 팀 만들기, 노드 그래프 워크플로 편집기와 실행 기록.
- **설정:** General(테마, 강조색, 언어, 터미널 글꼴, 폰 크기 복원), Connected AI(엔진 계정, 사용량, 넘김 규칙), Daemons·remote, Notifications.

### 디자인 토큰

| 이름 | 값 | 이름 | 값 |
| --- | --- | --- | --- |
| bg | `#0E0F12` | text | `#E6E8EC` |
| panel | `#121419` | text2 | `#D4D7DD` |
| surface | `#15171C` | text3 | `#C9CDD4` |
| hover | `#1C1F26` | text4 | `#A9AFBA` |
| active | `#1F2330` | muted | `#8A909C` |
| line | `#23262D` | muted2 | `#6B717C` |
| line2 | `#2A2E36` | muted3 | `#5E636D` |
| line3 | `#2E323B` | green | `#7FD1A0` |
| line4 | `#3A3F49` | blue | `#8FB4FF` |
| menu | `#1A1D23` | purple | `#C9A2F2` |
| amber(hash) | `#E8C468` | ref | `#F08C7E` |
| redtext | `#F59A92` | redbg | `#2A1A1A` |
| tagblue | `#1E2638` | taggreen | `#22302A` |
| tagamber | `#2D2418` | tagpurple | `#2A2236` |
| amberbg | `#2A2318` | amberline | `#4A3A22` |
| engine(Claude) | `#E39A6B` | | |

- 시안 글꼴은 Inter·Noto Sans KR(본문)과 JetBrains Mono(터미널)이다. 결정에 따라 시스템 글꼴을 쓴다.

## 데몬 지원 대조

| 시안 요소 | 데몬·프로토콜 | 단계 |
| --- | --- | --- |
| 공간·탭·분할, 에이전트 상태 | `layout`, `AgentState`, `Watch` | D0·D1 |
| 워크트리 트리 | `repo.list`, `worktree.list` | D1 |
| 기계 전환, 폰 크기 | `machines`, `term.size.*` | D2 |
| Chat | 모바일 Chat의 대화 기록 | D3(착수 전 재사용 범위 확인) |
| Git 패널 | git source control RPC | D4(그래프·Cherry-pick·Reset 지원 여부 착수 전 확인) |
| Tickets 목록 | `bots.ticket_*` | D4 |
| 사용량, 알림 | `usage.*`, 푸시 설정 | D5 |
| 브라우저 탭 | browser use만 있음 | D6(wry 패널) |
| 티켓 번호·라벨, 팀, 성격, 워크플로, 엔진 넘김 | 없음 | D7 |

## 단계

| 단계 | 로드맵 | 내용 | 완료 기준 |
| --- | --- | --- | --- |
| **D0** 토큰과 셸 | R1(3c 앞) | `theme` 모듈, 상단 바, 하단 상태바, 탭 줄 모양(종류 아이콘·선택 표시), 사이드바·칸 색 교체 | 지금 기능이 그대로 동작하고 시안의 색·배치로 보인다. 메모리가 늘지 않는다 |
| **D1** 사이드바 | R1 3c | Agents 탭(space별 그룹), Spaces 탭(워크트리 트리), 팔레트·이동·토스트 | 3c 설계의 시험 + 바뀐 묶음 시험 |
| **D2** 설정 창과 기계 | R1 3d | 설정 창 뼈대, Daemons·remote(기계 전환), General(폰 크기 복원), 폰 크기 띠, 끊김 표시, 메모리 재측정 | 3d 설계의 완료 기준 |
| **D3** Chat 탭 | R2 1 | 에이전트 터미널을 Chat으로 보이고 원시 터미널로 바꿀 수 있음 | 모바일 Chat과 같은 기록을 보인다 |
| **D4** 오른쪽 패널 | R2 2–3 | Git 패널, Tickets 목록, Files | 패널 접기, 각 RPC 동작 시험 |
| **D5** 설정 나머지와 상태바 | R2 4 | Connected AI(사용량), Notifications, 상태바 사용량·caffeinate·서버, 한국어·영어 전환 | 설정 저장·적용 시험 |
| **D6** 브라우저 탭 | R2 마지막 | wry 패널, 탭 수명주기 | 탭 열기·닫기·다시 붙기 |
| **D7** 팀·워크플로 | R2 뒤 새 단계 | 티켓 번호·라벨과 칸반, 팀·멤버 성격·아바타, 엔진 넘김, 워크플로 노드 편집기·실행 | 단계 착수 전 별도 설계와 사용자 승인 |

- 단계마다 PR 하나를 만든다. `scripts/check-rust.sh`, `cargo build --release`, 격리 데몬 화면 확인, 4분할 메모리 측정을 통과한 뒤 `docs/krill/status.md`에 기록한다.
- 편집기·검색·위키·Inbox(R2)는 D5와 D6 사이에 둔다. 시안에 화면이 없으므로 시안의 토큰과 셸 안에서 만든다.
- D3 이후 각 단계는 착수할 때 이 문서처럼 Task를 나눈 계획을 따로 쓴다.

## Global Constraints

- **계층:** `krill-desktop`은 `krill-client`, `krill-protocol`만 쓴다. D0–D6은 데몬 프로토콜을 바꾸지 않는다. 바꿔야 하면 먼저 사용자에게 알린다.
- **새 의존성 없음:** D0–D5는 새 크레이트를 넣지 않는다. D6의 wry는 착수할 때 이유를 설명하고 승인받는다.
- **글꼴:** 글꼴 파일을 넣지 않는다. 본문은 gpui 기본(시스템) 글꼴, 터미널은 지금 쓰는 고정폭 글꼴을 유지한다.
- **문자열:** D0–D4의 새 UI 문자열은 한국어로 쓴다. 영어 전환(D5)이 들어올 때 한곳으로 모은다.
- **동작 없는 UI 금지:** 아직 기능이 없는 버튼·패널은 그리지 않는다. 예: 설정 버튼은 D2, 오른쪽 패널은 D4, 상태바 사용량은 D5에서 넣는다.
- **격리 실행:** 앱 확인은 `KRILL_HOME`·`KRILL_SESSION`·`HOME`·`KRILL_BOTS_DIR`·`KRILL_WIKI_DIR`·`KRILL_HOSTS_DIR`을 `/tmp` 아래로 둔 격리 데몬으로 한다.

## D0 Tasks

### Task 1: `theme` 모듈

**Files:**
- Create: `crates/krill-desktop/src/theme.rs`
- Modify: `crates/krill-desktop/src/lib.rs`

- [ ] 위 토큰 표를 `pub const NAME: u32` 상수로 옮긴다. 각 상수에 쓰임을 한 줄 문서 주석으로 단다.
- [ ] 상태 색(작업 중, 막힘, 완료, 유휴, 종료)을 시안 배지 색에 맞춰 `theme`에 둔다. 배지는 글자색과 옅은 배경 한 쌍이다.
- [ ] 시험: 토큰 값이 시안 표와 같은지 확인하는 단위 시험.

### Task 2: 화면 모듈의 색을 토큰으로 바꾸기

**Files:**
- Modify: `sidebar.rs`, `tab_row.rs`, `pane.rs`, `text_field.rs`, `sheet.rs`, `workspace.rs`, `workspace/new_space.rs`, `terminal_view.rs`, `grid/color.rs`

- [ ] 모듈마다 있던 색 상수를 지우고 `theme` 토큰을 쓴다.
- [ ] 배경은 다음과 같이 맞춘다.
  - 앱 배경과 터미널 기본 배경: `bg`.
  - 사이드바와 탭 줄: `panel`.
  - 선택: `active`, 마우스 올림: `hover`, 경계: `line`.
- [ ] 터미널 기본 글자색은 `text`로 바꾼다. ANSI 16색은 바꾸지 않는다.
- [ ] 시험: 기존 시험이 모두 통과한다. 색 상수가 `theme` 밖에 남지 않았는지 grep으로 확인한다.

### Task 3: 상단 바

**Files:**
- Create: `crates/krill-desktop/src/top_bar.rs`
- Modify: `workspace.rs`

- [ ] macOS 제목 표시줄 자리(높이 40)를 상단 바로 바꾼다. 신호등 단추 오른쪽에 「krill」 로고 글자를 둔다. Windows는 시스템 제목 표시줄 아래에 같은 바를 둔다.
- [ ] 오른쪽에 「확인 필요 N」 배지를 둔다. N은 상태가 막힘(`AgentState::Blocked`, 권한 요청 포함)인 에이전트 터미널 수다. 0이면 배지를 숨긴다.
- [ ] 배지를 누르면 가장 최근에 막힌 에이전트의 탭으로 간다(3c "막힌 곳으로 이동"과 같은 함수). 최근 여부는 `TrackedTerm.status_changed_at_ms`(클라이언트가 본 상태 변경 시각)로 보고, 같거나 없으면 `TermInfo.status_seq`가 큰 쪽으로 본다.
- [ ] 끌면 창이 움직이고 두 번 누르면 확대되는 기존 동작을 지킨다.
- [ ] 시험: 막힘 개수 계산과 "가장 최근 막힘" 선택을 순수 함수로 두고 단위 시험한다.

### Task 4: 하단 상태바

**Files:**
- Create: `crates/krill-desktop/src/status_bar.rs`
- Modify: `workspace.rs`

- [ ] 높이 30의 바를 맨 아래에 둔다. 왼쪽에 `krill v{CARGO_PKG_VERSION}`, 오른쪽에 터미널 개수와 연결 상태(연결됨, 다시 연결 중)를 둔다.
- [ ] 사용량·caffeinate·서버 개수는 D5에서 넣는다.
- [ ] 시험: 상태 문구를 만드는 순수 함수 단위 시험.

### Task 5: 탭 줄 모양

**Files:**
- Modify: `tab_row.rs`

- [ ] 탭 높이 40, 선택된 탭은 위쪽 2px `amber` 선과 `bg` 배경으로 보인다. 나머지 탭은 `panel` 배경이다.
- [ ] 탭 앞 아이콘을 종류로 나눈다. 에이전트 터미널(`term.agent`가 있음)과 셸 터미널을 다른 글리프로 보인다. 브라우저·작업 종류는 데이터가 생길 때 넣는다.
- [ ] 상태 점 색은 Task 1의 상태 색을 쓴다.
- [ ] 시험: 탭 종류를 고르는 함수 단위 시험.

### Task 6: 확인, 기록, PR

- [ ] `scripts/check-rust.sh`, `cargo build --release -p krill-desktop`.
- [ ] 격리 데몬에서 Release 앱을 띄워 셸 2개·에이전트 1개(훅으로 막힘 보고)를 만들고 화면을 확인한다. 상단 배지 개수, 배지 누름 이동, 상태바, 탭 아이콘을 본다.
- [ ] 4분할 `footprint`를 D0 전(3b)과 비교한다.
- [ ] `docs/krill/status.md`에 결과를 적고 PR을 만든다.

## Review Focus

- 색 상수가 `theme` 밖에 남지 않았는가.
- 상단 바가 창 이동·확대와 신호등 단추 자리를 깨지 않는가.
- 막힘 배지가 첫 스냅샷 전에 잘못된 값을 보이지 않는가.

## D1 Tasks

D1(3c)은 두 PR로 나눈다.
- **D1a:** 사이드바 Agents·Spaces 탭, 워크트리 전환, 탭 밖 에이전트 열기.
- **D1b:** 명령 팔레트, 이동(Go to), 토스트, 접힌 사이드바(레일)와 폭 조절.

3c 설계에서 바뀐 점(사용자 결정에 따른 구현자 판단):
- **고정 토글:** 상태별 묶음을 그룹별 묶음으로 바꾸면서 "고정" 묶음이 없어져 고정 토글도 뺀다.
- **두 번째 줄:** 에이전트 줄의 두 번째 줄은 상태가 바뀐 뒤 지난 시간과 폴더다. 시안의 "현재 작업 한 줄"은 데몬에 데이터가 없어 D3(Chat) 이후에 다시 본다.

### Task D1a-1: 에이전트 목록 모델(`agents.rs`)

- [ ] **에이전트 판단:** 실행 중이고 `agent`나 `status`가 있는 터미널을 에이전트로 본다.
- [ ] **그룹:** 에이전트를 놓인 공간별로 묶는다. 탭에 없으면 `cwd`가 들어 있는 가장 긴 공간 경로로 묶고, 그것도 없으면 "배치 안 됨" 그룹에 넣는다.
- [ ] **정렬:** 그룹은 레이아웃 순서이고 "배치 안 됨"은 맨 뒤다. 그룹 안은 막힘 → 완료 → 작업 중 → 유휴 순, 같으면 id 순이다.
- [ ] **경과 시간:** `<1m`, `Nm`, `Nh`, `Nd`로 보인다.
- [ ] **아바타:** 머리글자와 id로 고른 색을 쓴다. 엔진 글자는 Claude `C`, Codex `X`다.
- [ ] **시험:** 위 규칙마다 단위 시험을 둔다.

### Task D1a-2: 워크트리 모델(`worktrees.rs`)

- [ ] **저장소 찾기:** 공간 경로를 포함하는 등록 저장소를 찾는다(경로 구성요소 단위 비교).
- [ ] **전환 대상:** 고른 워크트리의 대상 공간을 정한다.
  1. `Space.worktree`가 그 id인 공간.
  2. 없으면 경로가 같은 공간.
  3. 둘 다 없으면 새 공간(경로, 표시 이름 또는 이름, worktree id).
- [ ] **시험:** 설계의 세 경우(처음 → 새 공간, 다시 → 같은 공간, 경로만 같은 공간 재사용).

### Task D1a-3: 사이드바 다시 그리기

- [ ] **머리:** 「에이전트 N」·「공간 N」 탭과 `+`(새 공간)를 둔다. 고른 탭은 이 클라이언트에만 기억한다.
- [ ] **에이전트 탭:**
  - 그룹 머리에 이름과 개수를 보이고, 눌러 접는다.
  - 줄은 아바타, 이름, 상태 배지(작업 중·확인 필요·완료·유휴), 엔진 글자, 경과 시간·폴더를 보인다.
- [ ] **공간 탭:**
  - 공간 줄(머리글자, 이름, 브랜치)을 보인다.
  - 고른 공간이 등록 저장소 안이면 그 아래에 워크트리 줄(표시 이름, 브랜치, 상태, 맡은 공간이 있으면 표시)을 보인다.
  - 맨 아래에 터미널 목록을 그대로 둔다.
- [ ] **저장소·워크트리 읽기:** 연결될 때와 공간 탭을 열 때 백그라운드로 읽는다. 실패하면 목록을 비우고 오류 줄을 보인다.

### Task D1a-4: 이동 동작

- [ ] **에이전트 줄 누름:** 그 터미널의 탭으로 간다. 어디에도 없으면 현재 공간에 그 터미널을 담은 새 탭을 만들고 그리로 간다. 상단 배지도 같은 함수를 쓴다.
- [ ] **워크트리 줄 누름:** Task D1a-2의 대상 공간을 고르거나 새로 만든다.

### Task D1a-5: 확인·기록·PR

- [ ] `scripts/check-rust.sh`, Release 빌드를 돌린다.
- [ ] 격리 데몬에서 저장소·워크트리를 등록하고 확인한다.
  - 워크트리 전환 세 경우.
  - 에이전트 그룹·배지.
  - 탭 밖 에이전트 열기.
- [ ] 4분할 메모리를 다시 잰다.
- [ ] `status.md`에 기록하고 PR을 연다.
