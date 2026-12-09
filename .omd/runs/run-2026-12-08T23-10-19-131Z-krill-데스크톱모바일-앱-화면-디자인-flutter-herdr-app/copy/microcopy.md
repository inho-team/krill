# krill 마이크로카피 (ko / en)

- 권위: `system/graph.draft.json`의 `content_locales`(비권위 초안, 소유자 재승인 대기). 문구 값은 `copy/strings.json`과 같다. 이 표가 사람이 읽는 판이고, 코드는 strings.json을 쓴다.
- 목소리: 짧고 직접적 / 상태와 다음 행동을 말한다 / 탓하지 않는다 / 한국어는 ~해요체. 금지 문구 목록은 계약에 없다. 그래서 사과("죄송"), 감탄("앗", "Oops"), 느낌표, 이모지, 홍보 문구를 쓰지 않는다.
- (iteration 1) 느낌표 예외는 하나뿐이다. 상태 기호 `!`(`common.status.blocked_compact`)는 문장 부호가 아니라 응답 필요를 뜻하는 기호라서 허용한다(결정 `blocked-glyph`). 읽는 이름은 `common.status.blocked_compact_a11y` = 응답 필요 / Needs you. 문구 안에서는 계속 느낌표를 쓰지 않는다.
- (iteration 1) 단축키는 이번 범위 밖이다(결정 `shortcuts`). `{shortcut}`·`{key}` 자리표시와 단축키 표기 문구를 모두 뺐다. 대신 보이는 컨트롤의 문구를 썼다.
- (iteration 2) 단축키 표기는 딱 한 곳에만 허용한다. 터미널 탈출용 팔레트 키 ⌘⇧P(macOS) / Ctrl+Shift+P(Windows)이고, 문구는 `d2.escape_hint.mac` / `d2.escape_hint.win`뿐이다(그래프 `layout_platforms.rules`). 다른 문구에는 단축키를 쓰지 않는다. 플랫폼은 런타임이 골라 하나만 보여 준다.
- (iteration 2) 오류·경고 아이콘의 읽는 이름은 `common.glyph.error` / `common.glyph.warning`이다. 아이콘에는 `!`를 쓰지 않는다(`!`는 응답 필요 전용). 아이콘 이름과 옆 문구는 이어서 읽히므로 문구에 "오류"를 또 쓰지 않는다. 아이콘이 장식이 아닌 오류·경고 행(토스트, 팔레트·피커 결과 없음, 폴더 없음, 연결 끊김 줄, 머신 오류, 복원 실패)에 쓴다.
- 낱말: 응답 필요/Needs you, 끝남/Done, 작업 중/Working, 대기/Idle, space, 폰 크기/Phone size, 데스크톱 크기로/Restore desktop size, 복원/Restore(떠날 때 정책 행에서만), 되찾기/Take back. 제품 이름은 소문자 `krill`.
- (iteration 1) 영어 "Restore"만 단독으로 쓰지 않는다. Windows 캡션 "Restore down"(`d1.win.restore_down`)과 헷갈리기 때문이다. 크기를 되돌리는 버튼은 "Restore desktop size"로 쓰고, "폰 크기"가 무엇인지는 `policy.explain`이 풀어 준다.
- (iteration 3) 사용자에게 보이는 문구에 "띠 / strip"을 쓰지 않는다. 폰 사용자는 그 낱말이 가리키는 데스크톱 쪽 UI를 본 적이 없다. 화면에 보이는 대로 "터미널 위쪽의 되돌리는 버튼"처럼 쓴다. 키 이름의 `strip`과 이 문서의 "띠" 표제는 내부 식별자일 뿐 사용자 문구가 아니다.
- (iteration 3) 복원 범위는 라벨에 넣는다. 한 페인은 "데스크톱 크기로", 이 컴퓨터의 모든 폰 크기 페인은 "이 컴퓨터 전부 데스크톱 크기로". 영어 "Restore all on this computer"는 "Restore"만 단독으로 쓴 것이 아니라 옆 버튼 "Restore desktop size"와 짝이고, 범위 설명(`d1.strip.restore_all_desc`)이 "desktop size"를 풀어 쓴다.
- (iteration 3) 제목은 질문처럼 읽히지 않게 쓴다. "앱을 떠날 때"는 "묻는 시점"처럼 읽혀서 "앱을 떠난 뒤 / After you leave the app"으로 바꿨다. 실제로는 묻지 않고 정한 값을 쓴다.
- 언어 선택: OS 언어가 한국어면 ko, 그 밖에는 en.
- 표기: `{x}`는 런타임 값. 영어 복수형은 ICU `plural`(한국어는 복수 구분 없음). 경과 시간 표시 `<1m / Nm / Nh / Nd`는 그래프가 정한 고정 형식이라 번역하지 않는다. 스크린 리더용 읽기 형태만 `common.time.*`에 둔다.
- 상태 표시(알약 `!`, 스피너, 점, 빈 원)는 모양이 같고, 읽는 이름은 `common.status.*`를 쓴다. 아이콘만 있는 버튼은 아래 표의 "접근성 이름"이 툴팁이자 레이블이다.
- 다른 화면 키를 다시 쓰는 곳은 "재사용"으로 적었다. 새 문구를 만들지 않았다.

## 0. 공통

| key | ko | en | where / when |
| --- | --- | --- | --- |
| common.status.blocked | 응답 필요 | Needs you | 상태 알약, 묶음 제목, 접근성 이름 |
| common.status.blocked_compact | ! | ! | compact 마크(레일, 모바일 목록). 느낌표 금지의 유일한 예외(iteration 1) |
| common.status.blocked_compact_a11y | 응답 필요 | Needs you | `!` 마크의 접근성 이름(iteration 1 추가) |
| common.status.done | 끝남 | Done | 묶음 제목, 접근성 이름 |
| common.status.working | 작업 중 | Working | 묶음 제목, 접근성 이름 |
| common.status.idle | 대기 | Idle | 묶음 제목, 접근성 이름 |
| common.status.pinned | 고정 | Pinned | 고정 묶음 제목 |
| common.status.unread | 안 읽음 | Unread | done 점의 접근성 이름 |
| common.glyph.error | 오류 | Error | 오류 아이콘(✕가 든 원)의 접근성 이름(iteration 2 추가) |
| common.glyph.warning | 경고 | Warning | 경고 아이콘(삼각형)의 접근성 이름(iteration 2 추가) |
| common.time.spoken_now | 방금 | just now | 경과 `<1m`의 읽기 |
| common.time.spoken_min | {n}분 전 | {n} min ago | 경과 `Nm`의 읽기 |
| common.time.spoken_hour | {n}시간 전 | {n} h ago | 경과 `Nh`의 읽기 |
| common.time.spoken_day | {n}일 전 | {n} d ago | 경과 `Nd`의 읽기 |
| common.back | 뒤로 | Back | 아이콘 버튼 접근성 이름(M2~M4 헤더) |
| common.more | 더보기 | More | ⋯ 버튼 접근성 이름(M2, M3) |
| common.close | 닫기 | Close | 시트·작성 상자 닫기 |
| common.retry | 다시 시도 | Try again | 전송 실패, 카드 오류, M5 실패 |
| common.expand | 펼치기 | Expand | 도구 행·묶음 접근성 동작 |
| common.collapse | 접기 | Collapse | 같은 곳 |
| common.expanded | 펼쳐짐 | Expanded | 접을 수 있는 항목의 상태 읽기 |
| common.collapsed | 접힘 | Collapsed | 같은 곳 |
| common.selected | 선택됨 | Selected | 라디오 행 상태 읽기(색 말고 글로도 전달) |
| common.send_failed | 보내지 못했어요 | Couldn't send | M2 전송 실패 배너 제목, 질문 카드 오류 |
| conn.connecting | 연결 중… | Connecting… | `connection-line`(M1~M3) |
| conn.disconnected | 연결이 끊겼어요 | Disconnected | `connection-line` |
| conn.reconnecting | 재연결 중… | Reconnecting… | `connection-line` |
| conn.reconnect | 재연결 | Reconnect | `connection-line` 버튼(끊김일 때만) |
| conn.live.disconnected | 연결이 끊겼어요 | Disconnected | 안내 방송(polite). 짧게 회복되는 끊김은 방송하지 않음 |
| conn.live.restored | 다시 연결됐어요 | Reconnected | 안내 방송(polite) |

## 1. D1 데스크톱 메인 창

### 1-1. 창·사이드바·탭 행

| key | ko | en | where / when |
| --- | --- | --- | --- |
| d1.win.minimize | 최소화 | Minimize | Windows 캡션 버튼(접근성 이름) |
| d1.win.maximize | 최대화 | Maximize | 같은 곳 |
| d1.win.restore_down | 이전 크기로 | Restore down | 최대화 상태의 캡션 버튼 |
| d1.win.close | 창 닫기 | Close window | 같은 곳. 탭 닫기와 구분 |
| d1.sidebar.collapse | 사이드바 접기 | Collapse sidebar | 위쪽 아이콘 버튼 |
| d1.sidebar.expand | 사이드바 펼치기 | Expand sidebar | 레일 아래 `»`, Windows 레일 위 버튼 |
| d1.sidebar.search_placeholder | 검색 또는 실행 | Search or run | 사이드바 검색칸(macOS·Windows 공통). 누르면 팔레트가 열려요(iteration 1 변경) |
| d1.sidebar.goto_a11y | 이동… | Go to… | 사이드바 위 아이콘 버튼의 접근성 이름·툴팁. 이동 피커를 열어요(iteration 1 추가) |
| d1.spaces.header | space | Spaces | 목록 머리글 |
| d1.spaces.new | 새 space | New space | `+` 버튼 이름. 팔레트·이동 목록 행에서 재사용 |
| d1.space.git_ahead | 원격보다 {n}개 앞서요 | {n} ahead | git 꼬리 `↑N`의 읽기 |
| d1.space.git_behind | 원격보다 {n}개 뒤처져요 | {n} behind | git 꼬리 `↓N`의 읽기 |
| d1.machine.this | 이 컴퓨터 | This computer | 푸터 머신 선택 |
| d1.machine.add | 컴퓨터 추가 | Add machine | 머신 메뉴 |
| d1.machine.manage | 컴퓨터 관리 | Manage machines | 머신 메뉴 |
| d1.machine.error_a11y | {machine}, 연결이 끊겼어요 | {machine}, disconnected | 끊긴 머신의 오류 상태 읽기 |
| d1.settings | 설정 | Settings | 푸터 아이콘 버튼 |
| d1.tab.new | 새 탭 | New tab | `+` 버튼 이름 |
| d1.tab.close | 탭 닫기 | Close tab | 활성 탭의 닫기 |
| d1.tab.default_name | 터미널 | Terminal | 이름이 없는 탭의 기본 이름 |
| d1.panel.files | 파일 | Files | 패널 토글(좁으면 아이콘만, 이름은 유지) |
| d1.panel.changes | 변경 사항 | Changes | 패널 토글 |

### 1-2. 에이전트 목록

| key | ko | en | where / when |
| --- | --- | --- | --- |
| d1.agents.header | 에이전트 | Agents | 목록 머리글(+ 개수) |
| d1.agents.sort | 에이전트 정렬 | Sort agents | 정렬 아이콘 버튼 이름 |
| d1.agents.sort_priority | 우선순위 | Priority | 정렬 메뉴(기본) |
| d1.agents.sort_grouped | space별 | Grouped by space | 정렬 메뉴 |
| d1.agents.goto_blocked | 응답 필요 에이전트로 이동 | Go to next agent that needs you | 응답 필요 묶음 제목의 이동 버튼 이름·툴팁. `d2.cmd.next_blocked`와 같은 뜻(iteration 1 추가) |
| d1.agents.need_you_count | {n}개 응답 필요 | {n} needs you / need you | space별일 때만 머리글에 덧붙임 |
| d1.agents.section_a11y | {status}, {n}개 | {status}, {n} | 묶음 제목 읽기. 이어서 `common.expanded/collapsed` |
| d1.agents.empty | 에이전트가 상태를 보고하면 여기에 나타나요 | Agents show up here once they report their status. | 빈 상태 |
| d1.agents.empty_tooltip | 오래된 버전이나 tmux 안의 에이전트는 보고하지 않을 수 있어요 | Older versions and agents inside tmux may not report it. | 빈 상태 툴팁(선택) |
| d1.agent.row_a11y | {title}, {status}, {elapsed} | 같음 | 행 읽기. `{elapsed}`는 `common.time.*` |
| d1.agent.pin | 고정 | Pin | 행에 마우스를 올릴 때 나오는 고정 아이콘 이름 |
| d1.rail.cell_a11y | {name}, {status} | 같음 | 레일 셀 읽기. 예: "krill, 응답 필요" |

묶음 제목은 `common.status.pinned / blocked / done / working / idle`을 쓴다(재사용).

### 1-3. 탭·페인

| key | ko | en | where / when |
| --- | --- | --- | --- |
| d1.pane.split_right | 오른쪽으로 분할 | Split right | 페인 헤더 hover 아이콘 |
| d1.pane.split_down | 아래로 분할 | Split down | 같은 곳 |
| d1.pane.zoom | 페인 확대 | Zoom pane | 같은 곳 |
| d1.pane.unzoom | 확대 해제 | Unzoom pane | 확대된 페인 |
| d1.pane.close | 페인 닫기 | Close pane | 같은 곳 |
| d1.pane.zoomed_chip | 확대됨 · 페인 {n}개 | Zoomed · {n} panes | 확대 상태 칩 |

### 1-4. 페인 띠(폰 연동)

| key | ko | en | where / when |
| --- | --- | --- | --- |
| d1.strip.driving_title | 폰이 조작 중이에요 · 데스크톱 입력은 멈췄어요 | Your phone is in control · Desktop typing is paused | 띠 `phone-driving` |
| d1.strip.take_back | 되찾기 | Take back | 띠 버튼 |
| d1.strip.take_back_loading | 되찾는 중… | Taking back… | 진행 중. 버튼 폭 유지, 중복 실행 막음 |
| d1.strip.take_back_done | 되찾았어요 | Taken back | 안내 방송(polite). 띠는 사라짐 |
| d1.strip.sized_title | 폰 크기로 맞춰져 있어요 | Still sized for your phone | 띠 `phone-sized`. 접을 수 없음 |
| d1.strip.restore | 데스크톱 크기로 | Restore desktop size | 이 페인만(iteration 1 변경: "복원/Restore"에서) |
| d1.strip.restore_desc | 이 페인만 데스크톱 크기로 되돌려요 | Restores only this pane to desktop size. | `d1.strip.restore`의 접근성 설명. 범위를 두 버튼 사이에서 대비시킴(iteration 3 추가) |
| d1.strip.restore_all | 이 컴퓨터 전부 데스크톱 크기로 | Restore all on this computer | 둘째 버튼. 이 컴퓨터에서 폰 크기로 남은 모든 페인(iteration 3 변경: "모두 데스크톱 크기로 / Restore all to desktop size"에서 범위를 라벨에 넣음). 한국어는 공백 포함 17자라 CTA 8자 기준을 넘는다. 그래프 `phone-size-strip`이 정한 라벨이라 예외 |
| d1.strip.restore_all_desc | 이 컴퓨터에서 폰 크기로 남은 페인을 모두 데스크톱 크기로 되돌려요 | Restores every phone-sized pane on this computer to desktop size. | `d1.strip.restore_all`의 접근성 설명(iteration 3 추가) |
| d1.strip.restore_loading | 되돌리는 중… | Restoring… | 이 페인만 되돌리는 동안. 진행 중(iteration 1 변경) |
| d1.strip.restore_done | 되돌렸어요 | Desktop size restored | 이 페인만. 안내 방송(polite). 띠는 사라짐(iteration 1 변경) |
| d1.strip.restore_all_loading | 모두 되돌리는 중… | Restoring all… | `restore_all` 버튼 진행 중. 버튼 폭 유지, 중복 실행 막음(iteration 3 추가) |
| d1.strip.restore_all_done | 이 컴퓨터의 페인을 모두 되돌렸어요 | All panes on this computer restored to desktop size | 안내 방송(polite). 띠는 사라짐. 범위를 문구에 넣어 한 페인만 되돌린 `restore_done`과 구분(iteration 3 추가) |
| d1.strip.live_driving | 폰이 이 페인을 조작 중이에요. 데스크톱 입력은 멈췄어요. | Your phone took control of this pane. Desktop typing is paused. | 띠가 나타날 때 안내 방송(assertive) |
| d1.strip.live_sized | 이 페인은 폰 크기로 맞춰져 있어요. 데스크톱 크기로 되돌릴 수 있어요. | This pane is still sized for your phone. You can restore the desktop size. | 띠가 나타날 때 안내 방송(assertive). iteration 1 변경 |

데스크톱 띠의 되찾기·되돌리기는 로컬 동작이라 그래프가 오류 상태를 두지 않는다. 그래서 데스크톱 쪽 실패 문구는 없다. 폰에서 되돌리는 동작의 실패 문구는 `m1.row.restore_failed`.

### 1-5. 연결·빈 상태·토스트

| key | ko | en | where / when |
| --- | --- | --- | --- |
| d1.reconnect.badge | 재연결 중… | Reconnecting… | 터미널 오른쪽 아래 배지. 레이아웃 유지 |
| d1.reconnect.live_lost | 연결이 끊겼어요. 다시 연결하는 중이에요. | Connection lost. Reconnecting. | 안내 방송(polite). 복구 때는 `conn.live.restored` |
| d1.empty_space.title | 열린 space가 없어요 | No space open | 작업 열 가운데 |
| d1.empty_space.body | space는 폴더와 그 안의 터미널, 에이전트를 한데 묶어요 | A space keeps a folder, its terminals, and its agents together. | 제목 아래 한 줄 설명. iteration 1: `hint_plain`에서 이름 변경, 항상 보임. (iteration 3) 이 문장이 "새 space 만들기" 버튼의 한 줄 설명이다. 근거가 있는 설명이라 문구는 그대로 두고, 버튼을 누른 뒤 무슨 일이 일어나는지는 쓰지 않는다(그 화면은 정의가 없다) |
| d1.empty_space.action | 새 space 만들기 | New space | 주 버튼(iteration 1 추가). 사이드바 `+`(`d1.spaces.new`)와 같은 동작. (iteration 3) 접근성 설명은 `d1.empty_space.body`를 가리킨다(새 문구 없음) |
| d1.toast.blocked_title | 응답 필요 · {agent} | Needs you · {agent} | blocked 토스트 제목. 본문은 `{space} · {미리보기}` 데이터. 상태 낱말 그대로(iteration 2 변경: "응답을 기다려요 · {agent}"에서) |
| d1.toast.blocked_hint | 누르면 해당 에이전트로 가요 | Opens that agent | 토스트 접근성 힌트 |
| d1.toast.blocked_a11y | 응답 필요: {agent}, {space} | Needs you: {agent}, {space} | 안내 방송(polite). 포커스를 옮기지 않음. 낱말을 `common.status.blocked`와 같게 맞춤(iteration 2 변경) |
| d1.toast.dismiss | 알림 닫기 | Dismiss notification | 토스트 × 버튼 이름 |

## 2. D2 명령 팔레트 · 이동

| key | ko | en | where / when |
| --- | --- | --- | --- |
| d2.palette.placeholder | 명령 입력… | Type a command… | 팔레트 입력칸 |
| d2.palette.input_a11y | 명령 검색 | Search commands | 입력칸 접근성 이름 |
| d2.palette.close | 팔레트 닫기 | Close palette | 입력칸 오른쪽 닫기 버튼의 이름·툴팁. `common.close`만으로는 무엇을 닫는지 모호해서 따로 둠(iteration 2 추가) |
| d2.escape_hint.mac | 터미널에서 나오려면 ⌘⇧P를 눌러요 | To leave a terminal, press ⌘⇧P | macOS. 팔레트 푸터와 터미널 페인의 빈 상태·첫 실행 팁에서 같은 문구를 씀. 단축키가 나오는 유일한 문구(iteration 2 추가) |
| d2.escape_hint.win | 터미널에서 나오려면 Ctrl+Shift+P를 눌러요 | To leave a terminal, press Ctrl+Shift+P | Windows. 위와 같은 자리(iteration 2 추가) |
| d2.group.recent | 최근 | Recent | 그룹 제목 |
| d2.group.tab | 탭 | Tab | 그룹 제목 |
| d2.group.pane | 페인 | Pane | 그룹 제목 |
| d2.group.space | space | Space | 그룹 제목 |
| d2.group.agent | 에이전트 | Agent | 그룹 제목 |
| d2.group.window | 창 | Window | 그룹 제목 |
| d2.group.app | 앱 | App | 그룹 제목 |
| d2.cmd.new_tab | 새 탭 열기 | New tab | 예시 명령 행 |
| d2.cmd.goto | 이동… | Go to… | 예시 명령 행 |
| d2.cmd.goto_sidebar | 사이드바로 | Go to sidebar | 팔레트 맨 위 고정 명령. 포커스를 사이드바로 옮김. 행에는 단축키를 쓰지 않음(iteration 2 추가) |
| d2.cmd.goto_tabbar | 탭 행으로 | Go to tab bar | 팔레트 맨 위 고정 명령. 포커스를 탭 행으로 옮김(iteration 2 추가) |
| d2.cmd.goto_panel | 패널로 | Go to panel | 팔레트 맨 위 고정 명령. 포커스를 오른쪽 패널로 옮김(닫혀 있으면 토글). 순서는 이동… → 사이드바로 → 탭 행으로 → 패널로. 열 때 선택은 `이동…`에서 시작(iteration 3 추가) |
| d2.cmd.tab_item | 탭: {name} | Tab: {name} | 탭 항목 행 |
| d2.cmd.next_blocked | 다음 응답 필요 에이전트로 | Jump to next agent that needs you | 예시 명령 행 |
| d2.empty.palette | 일치하는 명령이 없어요. 탭, space, 에이전트는 이동…에서 찾아요. | No matching command. Find tabs, spaces and agents in Go to… | 팔레트 결과 없음(오류 색 없음) |
| d2.live.results | 결과 {n}개 | {n} result(s) | 검색할 때 안내 방송(polite) |
| d2.live.none | 일치하는 항목이 없어요 | No matches | 결과가 0개일 때 안내 방송 |
| d2.goto.title | 이동… | Go to… | 피커 제목 |
| d2.goto.placeholder | 탭, space, 에이전트로 이동… | Go to a tab, space or agent… | 피커 입력칸 |
| d2.goto.input_a11y | 이동할 곳 검색 | Search destinations | 입력칸 접근성 이름 |
| d2.goto.quiet_more | 조용한 space {n}개 더 보기 | Show {n} quiet spaces | 접힌 항목. "조용함"의 정의는 열린 질문 |
| d2.goto.row_a11y | {name}, {status}, {agent} | 같음 | 행 읽기. 예: "마이그레이션, 응답 필요, claude" |
| d2.goto.empty | 일치하는 탭, space, 에이전트가 없어요 | No tab, space or agent matches | 피커 결과 없음 |

재사용: 행 옆 상태 글자는 `common.status.blocked / done`. 새 탭·새 space 행은 `d1.tab.new`, `d1.spaces.new`. 사이드바 접기·탭 닫기 명령은 `d1.sidebar.collapse`, `d1.tab.close`. 명령 행에는 단축키 표기를 쓰지 않는다. (iteration 1) 입력칸 오른쪽 `Esc` 칩(`d2.esc`)은 키 이름 표기라 뺐다. (iteration 2) 닫기 버튼은 `d2.palette.close`로 정했다. 단축키 문구는 `d2.escape_hint.*` 하나뿐이다.

## 3. D3 파일 · 변경 사항 패널

| key | ko | en | where / when |
| --- | --- | --- | --- |
| d3.panel.close | 패널 닫기 | Close panel | 패널 머리 × 버튼 |
| d3.panel.resize | 패널 크기 조절 | Resize panel | 손잡이 접근성 이름 |
| d3.panel.changes_title | 변경 사항 {n} | Changes {n} | 변경 목록 머리. 파일 머리는 `d1.panel.files` |
| d3.panel.no_folder_sub | 폴더 없음 | No folder | 폴더 없음일 때 머리 보조 |
| d3.loading.files | 파일을 불러오는 중… | Loading files… | 로딩. 스피너·skeleton 없음 |
| d3.loading.changes | 변경 사항을 불러오는 중… | Loading changes… | 로딩 |
| d3.empty.files | 파일이 없어요 | No files | 빈 폴더 |
| d3.empty.changes | 커밋하지 않은 변경이 없어요 | No uncommitted changes | 변경 없음 |
| d3.error.no_folder | 폴더가 없어요 | No folder | 폴더 없음(오류 색 없음) |
| d3.tree.expand | 폴더 펼치기 | Expand folder | 트리 접근성 동작 |
| d3.tree.collapse | 폴더 접기 | Collapse folder | 트리 접근성 동작 |
| d3.change.status_m | 수정됨 | Modified | 상태 글자 `M`의 읽기 |
| d3.change.status_a | 추가됨 | Added | 상태 글자 `A`의 읽기 |
| d3.change.status_d | 삭제됨 | Deleted | 상태 글자 `D`의 읽기 |
| d3.change.added | {n}줄 추가 | {n} line(s) added | `+N`의 읽기 |
| d3.change.removed | {n}줄 삭제 | {n} line(s) removed | `−N`의 읽기 |

패널 토글 이름은 `d1.panel.files`, `d1.panel.changes`. 폴더 없음·로드 실패의 복구 행동은 정해지지 않아 쓰지 않았다.

## 4. M1 모바일 세션 목록

| key | ko | en | where / when |
| --- | --- | --- | --- |
| m1.title | 에이전트 | Agents | 화면 제목 |
| m1.sort_a11y | 정렬 | Sort | 전환 컨트롤 그룹 이름 |
| m1.sort_priority | 우선순위 | Priority | 전환 항목(기본) |
| m1.sort_grouped | space별 | By space | 전환 항목 |
| m1.idle_collapsed | 대기 {n}개 | {n} idle | 접힌 대기 줄. 이어서 `common.collapsed` |
| m1.row_a11y | {title}, {status}, {elapsed}, {space}, {machine} | 같음 | 행 읽기. 안 읽음이면 앞에 `common.status.unread` |
| m1.swipe.pin | 고정 | Pin | 오른쪽 밀기 |
| m1.swipe.read | 읽음 | Read | 오른쪽 밀기(안 읽음 점이 있을 때) |
| m1.swipe.esc | Esc 보내기 | Send Esc | 왼쪽 밀기. 응답 필요·작업 중 행만 |
| m1.action.read_a11y | 읽음으로 표시 | Mark as read | 스크린 리더 사용자 지정 동작 |
| m1.row.sized | 데스크톱이 폰 크기 | Desktop at phone size | 행 표시. 이 세션의 데스크톱 터미널이 폰 크기로 맞춰져 있을 때(iteration 1 추가) |
| m1.row.restore | 데스크톱 크기로 | Restore desktop size | 행 동작. 폰에서 되돌려요(iteration 1 추가) |
| m1.row.restore_loading | 되돌리는 중… | Restoring… | 진행 중. 버튼 폭 유지, 중복 실행 막음(iteration 1 추가) |
| m1.row.restore_done | 데스크톱 크기로 돌아왔어요 | Desktop size restored | 안내 방송(polite). 행 표시는 사라짐(iteration 1 추가) |
| m1.row.restore_failed | 데스크톱 크기로 되돌리지 못했어요 | Couldn't restore desktop size | 실패 제목. 버튼은 `common.retry`. 원인 문구는 쓰지 않음. 앞 아이콘은 `!`가 아니라 오류 아이콘(iteration 1 추가, iteration 2 설명 변경) |
| m1.row.restore_failed_a11y | 오류: 데스크톱 크기로 되돌리지 못했어요 | Error: Couldn't restore desktop size | 실패 행 읽기. 앞머리는 `common.glyph.error`와 같은 낱말(iteration 2 추가) |
| m1.loading | 에이전트를 불러오는 중… | Loading agents… | 로딩(위에 `conn.connecting`) |
| m1.empty.no_computer.title | 연결된 컴퓨터가 없어요 | No computer connected | (a) 연결된 컴퓨터가 없을 때 빈 목록 제목(iteration 3 추가) |
| m1.empty.no_computer.body | 컴퓨터를 연결하면 그 컴퓨터의 에이전트가 여기에 나타나요 | Connect a computer and its agents show up here. | (a) 보조 한 문장. 아래 주 버튼은 `m5.connect`("컴퓨터 연결")를 재사용해 M5로 감(iteration 3 추가) |
| m1.empty.title | 실행 중인 에이전트가 없어요 | No agents running | (b) 컴퓨터는 연결됐는데 에이전트가 없을 때 빈 목록 제목 |
| m1.empty.body | 컴퓨터의 space에서 에이전트를 시작하면 여기에 나타나요 | Start an agent in a space on your computer and it shows up here. | (b) 보조 한 문장. 할 일(컴퓨터에서 에이전트를 시작)과 데스크톱 space가 이 목록과 이어진다는 말을 한 문장에 담음. 빈 상태 한 문장 규칙 유지(iteration 3 변경: "에이전트가 시작되면 여기에 나타나요 / Agents show up here once they start."에서) |
| m1.offline.title | {machine} 오프라인 | {machine} is offline | 오프라인 머신 행(눌러도 열리지 않음) |
| m1.offline.body | 다시 연결하면 열 수 있어요 | Reconnect it to open this agent. | 같은 행 |
| m1.live.needs_you | 응답 필요: {agent} | {agent} needs you | 새로 blocked가 될 때 안내 방송(polite) |

재사용: 묶음 제목과 상태 읽기는 `common.status.*`, 연결 줄은 `conn.*`. 접근성 동작 "고정"은 `m1.swipe.pin`, "Esc 보내기"는 `m1.swipe.esc`.

## 5. M2 모바일 Chat UI

| key | ko | en | where / when |
| --- | --- | --- | --- |
| m2.menu.terminal | 터미널로 전환 | Switch to terminal | ⋯ 메뉴 |
| m2.menu.rename | 이름 바꾸기 | Rename | ⋯ 메뉴. 이름 입력 창 문구는 열린 질문 |
| m2.user_a11y | 내 메시지 | Your message | 말풍선 읽기 앞머리 |
| m2.agent_a11y | 에이전트 답 | Agent reply | 본문 읽기 앞머리 |
| m2.turn.working | 작업 중… {time} | Working… {time} | 작업 중 턴 상태 줄. 예: "작업 중… 3m" |
| m2.turn.done | {time} 작업함 | Worked for {time} | 끝남 턴 상태 줄 |
| m2.turn.waiting | 질문 대기 중: {question} | Waiting for your answer: {question} | 대화 안 대기 줄(안내 방송 polite) |
| m2.turn.waiting_collapsed | 답변을 기다려요 | Waiting for your answer | 카드를 접은 뒤 남는 줄 |
| m2.scroll_latest | 최신으로 이동 | Scroll to latest | 위로 스크롤 중에 뜨는 버튼 |
| m2.card.title | {agent}가 물어요 | {agent} asks | 질문·권한 카드 제목 |
| m2.card.command_label | 실행할 명령 | Command to run | 카드 안 명령 블록 위 라벨(iteration 2 추가) |
| m2.card.command_a11y | 실행할 명령: {command} | Command to run: {command} | 명령 블록 읽기. `{command}`는 잘리지 않은 전체 명령(iteration 2 추가). (iteration 3) 질문 카드의 착지 포커스는 이 명령 블록이다. 이 문구가 화면 리더가 가장 먼저 읽는 말이므로 앞에 "명령 블록", "카드" 같은 역할 낱말이나 제목을 붙이지 않고 "실행할 명령: …"으로 시작한다. 같은 말을 두 번 읽지 않도록 위 `command_label`은 시각 라벨로만 두고 접근성 트리에서는 숨긴다 |
| m2.card.opt_yes | 예 | Yes | 권한 요청의 기본 선택지. 에이전트가 준 선택지가 있으면 그것을 씀 |
| m2.card.opt_yes_hint | 이번 한 번만 실행해요 | Runs it this once | `예`의 접근성 힌트. 기본 선택지일 때만(iteration 2 추가) |
| m2.card.opt_always | 이 명령은 항상 허용 | Always allow this command | 같은 곳. 범위(이 명령)를 라벨에 넣어 `예`와 구분. 기본 선택지일 때만, 마지막 선택지(iteration 2 변경: "항상 허용/Always"에서) |
| m2.card.opt_always_hint | 다음부터 묻지 않고 실행해요 | Runs it without asking from now on | `항상 허용`의 접근성 힌트. 기본 선택지일 때만(iteration 2 추가) |
| m2.card.opt_no | 아니요 | No | 같은 곳 |
| m2.card.later | 나중에 | Not now | 카드만 접음 |
| m2.card.later_hint | 카드만 접어요. 에이전트에는 아무것도 보내지 않아요. | Collapses the card. Nothing is sent to the agent. | 접근성 힌트 |
| m2.card.stop | 멈추기 | Stop | 이번 턴 끝내기 |
| m2.card.stop_hint | 이번 작업을 끝내요 | Ends this turn | 접근성 힌트 |
| m2.card.terminal | 터미널에서 답하기 | Answer in terminal | M3로 전환. 선택지가 없을 때도 이 버튼 |
| m2.card.terminal_hint | 터미널 보기로 바꿔서 답해요 | Switches to the terminal to answer | 접근성 힌트 |
| m2.card.loading | 보내는 중… | Sending… | 선택지를 누른 뒤. 카드 안 입력 모두 막음 |
| m2.card.live_arrived | 답이 필요해요: {agent} | Needs your answer: {agent} | 카드가 열릴 때 안내 방송(polite) |
| m2.card.live_sent | 답을 보냈어요 | Answer sent | 카드가 닫힐 때 안내 방송(polite) |
| m2.composer.placeholder | 답장 입력… | Reply… | 답장 칸 |
| m2.composer.send | 보내기 | Send | 보내기 버튼. 비면 비활성 |
| m2.composer.queued | 대기 중 | Queued | 연결이 끊긴 동안 보낸 말풍선 꼬리표 |
| m2.composer.queued_note | 연결되면 보내요 | Sends when you're back online | 꼬리표 접근성 설명 |
| m2.send_error.body | 입력한 내용은 그대로 있어요 | Your text is still here. | 전송 실패 배너 보조. 제목 `common.send_failed`, 버튼 `common.retry`(안내 방송 assertive) |
| m2.empty.title | 아직 대화가 없어요 | No messages yet | 빈 대화 제목. 동작 1개는 열린 질문 |

재사용: 헤더 알약·마크 읽기는 `common.status.*`, 뒤로·⋯는 `common.back`, `common.more`. 도구 행 접기·펼치기는 `common.expand/collapse`. 연결 끊김 줄은 `conn.*`. 카드 오류는 `common.send_failed` + `common.retry`.

## 6. M3 모바일 터미널

### 6-1. 헤더·상태

| key | ko | en | where / when |
| --- | --- | --- | --- |
| m3.chip.keep | 폰 크기 · 떠나도 유지 | Phone size · stays when you leave | 크기 칩(정책이 "유지"일 때) |
| m3.chip.restore | 폰 크기 · 떠나면 {n}분 뒤 복원 | Phone size · restores {n} min after you leave | 크기 칩 |
| m3.chip.loading | 폰 크기로 맞추는 중… | Fitting to phone… | 화면을 열어 크기를 맞추는 동안 |
| m3.chip.a11y | {chip}. 눌러서 이 세션의 설정을 바꿔요. | {chip}. Tap to change this session's setting. | 칩 접근성 이름 |
| m3.menu.chat | 채팅으로 전환 | Switch to chat | ⋯ 메뉴 |
| m3.menu.desktop_size | 데스크톱 크기로 | Restore desktop size | ⋯ 메뉴(iteration 1: 영어를 "Switch to desktop size"에서 변경) |
| m3.preparing | 터미널 준비 중… | Waiting for terminal… | 터미널 본문 가운데 |
| m3.terminal_a11y | 터미널 출력 | Terminal output | 본문 영역 이름 |

### 6-2. 키 바·작성 상자

| key | ko | en | where / when |
| --- | --- | --- | --- |
| m3.key.esc | esc | esc | 키 캡(번역하지 않음) |
| m3.key.ctrl | ctrl | ctrl | 키 캡 |
| m3.key.alt | alt | alt | 키 캡 |
| m3.key.tab | tab | tab | 키 캡 |
| m3.key.up | 위쪽 화살표 | Up arrow | 방향키 접근성 이름 |
| m3.key.down | 아래쪽 화살표 | Down arrow | 같은 곳 |
| m3.key.left | 왼쪽 화살표 | Left arrow | 같은 곳 |
| m3.key.right | 오른쪽 화살표 | Right arrow | 같은 곳 |
| m3.key.paste | 붙여넣기 | Paste | 키 줄 |
| m3.key.compose | 작성 | Compose | 고정 버튼. 작성 상자 열기 |
| m3.key.keyboard_show | 키보드 열기 | Show keyboard | 고정 버튼(키보드가 닫혀 있을 때) |
| m3.key.keyboard_hide | 키보드 닫기 | Hide keyboard | 같은 버튼(열려 있을 때) |
| m3.key.enter | Enter | Enter | 고정 버튼 |
| m3.key.latch_next | 다음 키에만 | For the next key | ctrl·alt를 한 번 눌렀을 때 읽기 |
| m3.key.latch_locked | 고정 | Locked | ctrl·alt를 두 번 눌렀을 때 표시와 읽기 |
| m3.compose.title | 작성 | Compose | 작성 상자 제목 |
| m3.compose.placeholder | 여러 줄로 입력… | Write more than one line… | 작성 상자 입력칸 |
| m3.compose.send | 붙여넣고 Enter | Paste and Enter | 버튼. 비면 비활성 |

### 6-3. 떠날 때 정책 시트(이 세션만)

| key | ko | en | where / when |
| --- | --- | --- | --- |
| m3.policy.title | 앱을 떠난 뒤 | After you leave the app | 시트 제목(M4 그룹 제목과 같은 말). iteration 3 변경: "앱을 떠날 때 / When you leave the app"이 질문처럼 읽혀서 |
| m3.policy.change_default | 기본값 바꾸기 | Change default | 시트 맨 아래 링크. 컴퓨터별 기본값을 정하는 M4로 감(iteration 3 추가) |
| m3.policy.scope_session | 이 세션만 바꿔요 | This session only | 시트 부제 |
| policy.keep | 폰 크기 유지 | Keep phone size | 라디오 행(시트·M4 공통) |
| policy.after_1 | 1분 뒤 복원 | Restore after 1 minute | 라디오 행 |
| policy.after_5 | 5분 뒤 복원 | Restore after 5 minutes | 라디오 행. 새로 연결한 컴퓨터의 기본값(iteration 1) |
| policy.after_30 | 30분 뒤 복원 | Restore after 30 minutes | 라디오 행 |
| policy.default_tag | 기본 | Default | 새로 연결한 컴퓨터의 기본값(`policy.after_5`) 행 꼬리표(iteration 1 추가) |
| policy.keep_desc | 직접 되돌릴 때까지 데스크톱 터미널은 좁은 채로 있고, 터미널 위쪽에 되돌리는 버튼이 보여요 | The desktop terminal stays narrow until you restore it. A bar at the top of the terminal has a restore button. | `policy.keep` 행 아래 한 줄(iteration 1 추가). iteration 3 변경: 낱말 "띠 / strip"을 빼고 화면에 보이는 것(터미널 위쪽의 되돌리는 버튼)으로 풀어 씀. "until you do"의 주어가 모호해서 "until you restore it"로 고침 |
| policy.after_desc | 떠나고 {n}분 뒤에 데스크톱이 원래 크기로 돌아와요 | The desktop returns to its own size {n} minutes after you leave. | `policy.after_1/5/30` 행 아래 한 줄. `{n}`은 1·5·30. 영어는 ICU `plural`(iteration 1 추가) |
| policy.explain | 폰 크기는 데스크톱 터미널을 폰 화면에 맞춰 줄인 크기예요 | Phone size means the desktop terminal is shrunk to fit your phone's screen. | 시트·M4 그룹 아래 설명. 처음 보는 사용자용(iteration 1 추가) |
| m3.policy.live_changed | 이 세션 설정을 바꿨어요: {option} | This session: {option} | 선택하면 시트가 닫히며 안내 방송(polite) |

(iteration 2) 설명은 한 군데에서만 한다. 선택지 줄(`policy.keep_desc`, `policy.after_desc`)에는 CLI 다시 그리기 얘기가 없고 데스크톱에서 일어나는 일만 적는다. "폰 크기"가 무엇인지는 `policy.explain`이 시트·M4 그룹 아래에서 한 번 풀어 준다. 겹치던 `policy.hint`("폰 크기를 유지하면 CLI 도구가 다시 그리지 않아요")는 지웠다. 전문 용어이고 선택지 줄과 같은 결과를 되풀이했기 때문이다.

(iteration 3) 선택지 줄은 사용자가 화면에서 보는 것만 쓴다. 폰 사용자는 데스크톱 화면을 본 적이 없으므로 "띠"처럼 내부 낱말을 쓰지 않고 "터미널 위쪽에 되돌리는 버튼"으로 쓴다. 시트 맨 아래 링크는 `m3.policy.change_default`.

연결 끊김 줄은 `conn.*`, 닫기는 `common.close`, 선택 상태 읽기는 `common.selected`. 이 시트는 앱이 백그라운드로 갈 때 자동으로 뜨지 않는다. 백그라운드로 갈 때는 묻지 않고 기본값을 쓴다.

## 7. M4 터미널 설정

| key | ko | en | where / when |
| --- | --- | --- | --- |
| m4.title | 터미널 설정 | Terminal settings | 화면 제목 |
| m4.group_title | 앱을 떠난 뒤 · {machine} | After you leave the app · {machine} | 컴퓨터마다 그룹 제목. 라디오 그룹 이름. `m3.policy.title`과 같은 말(iteration 3 변경) |
| m4.offline | 오프라인 | Offline | 오프라인 컴퓨터 그룹 제목 오른쪽 |
| m4.offline_note | 다음 연결 때 저장돼요 | Saved on next connection | 오프라인 그룹 설명 아래 |
| m4.text_size.title | 글자 크기 | Text size | 섹션 제목 |
| m4.text_size.value | {n}pt | {n}pt | 현재 값(읽기 전용) |
| m4.text_size.scope | 이 기기만 | This device only | 값 옆 |
| m4.text_size.hint | 터미널에서 핀치로 바꿀 수 있어요 | Pinch in a terminal to change the size. | 섹션 설명 |
| m4.empty.title | 연결된 컴퓨터가 없어요 | No computer connected | 컴퓨터 없음 제목 |
| m4.empty.body | 컴퓨터를 연결하면 여기서 정할 수 있어요 | Connect a computer to set this here. | 보조. 연결 버튼은 열린 질문 |

라디오 행과 설명은 §6-3의 `policy.*`를 쓴다. 뒤로는 `common.back`.

## 8. M5 첫 연결

| key | ko | en | where / when |
| --- | --- | --- | --- |
| m5.brand | krill | krill | 로고 마크 아래 글자. 항상 소문자 |
| m5.tagline | 폰에서 내 컴퓨터의 에이전트를 확인하고 답해요 | Check your computer's agents and answer them from your phone. | 한 줄 설명 |
| m5.prereq | 에이전트는 컴퓨터에서 코드를 짜 주는 AI 도구예요. 연결하려면 그 컴퓨터에서 krill이 먼저 실행 중이어야 해요. | Agents are AI coding tools running on your computer. krill must already be running on that computer to connect. | `m5.tagline` 아래 보조 줄. "에이전트"를 처음 보는 사람을 위한 정의와 연결 전에 할 일. 연결 방법(열어 둔 자리)은 말하지 않음(iteration 3 추가) |
| m5.connect | 컴퓨터 연결 | Connect a computer | 주 버튼. M1 (a) 빈 목록 버튼에서도 재사용 |
| m5.connecting | 연결 중… | Connecting… | 주 버튼 로딩. 라벨 폭 유지, 중복 실행 막음 |
| m5.connected | 연결됐어요 | Connected | 주 버튼 성공(잠깐) 뒤 M1로 |
| m5.failed.title | 연결하지 못했어요 | Couldn't connect | 실패 제목. 버튼은 `common.retry` |
| m5.live.connecting | 컴퓨터에 연결하는 중이에요 | Connecting to your computer | 안내 방송(polite) |

실패와 성공 방송은 `m5.failed.title`(assertive), `m5.connected`(polite)를 다시 쓴다. 로고 마크는 장식이라 읽지 않는다.

### 열어 둔 자리(문구 없음)

| key | 비어 있는 이유 |
| --- | --- |
| m5.method.slot | 전송 방식이 정해지지 않았다. 연결 방법의 제목·항목·안내 문구를 쓰지 않았다 |
| m5.failure.reason | 실패 원인은 전송 방식이 정해져야 나눌 수 있다. 원인 한 줄을 쓰지 않았다 |
| m5.connecting.cancel | 연결 중 취소가 있는지 정해지지 않았다 |

strings.json에서는 `ko`와 `en`이 `null`이고 `status: "open"`이다. 구현은 이 자리를 비워 둔다.

## 열린 질문

1. (iteration 2 해결) 단축키는 팔레트 하나만 허용된다. 닫기 버튼은 `d2.palette.close`로 썼다. 남은 질문: 터미널 페인의 빈 상태·첫 실행 팁을 언제 얼마나 보여 줄지(한 번만인지, 터미널이 비어 있을 때마다인지)는 정해지지 않았다. 팁 문구 자체는 `d2.escape_hint.*`와 같다. 나머지 단축키를 정하면 툴팁·행 문구를 새로 쓴다.
17. (iteration 2) "항상 허용"의 범위: 라벨은 "이 명령은 항상 허용"이지만 실제 범위(정확히 같은 명령인지, 같은 앞부분 명령인지, 이 세션만인지, 영구인지)가 그래프에 없다. 범위가 정해지면 `m2.card.opt_always`와 `opt_always_hint`를 그에 맞게 고친다. 라벨은 한국어 공백 포함 11자(공백 제외 8자)라 CTA 8자 기준을 공백 포함으로는 넘는다. 범위를 라벨에 넣어 구분하려는 의도라 예외로 두었다.
18. (iteration 2) `opt_yes_hint`·`opt_always_hint`는 기본 선택지일 때만 쓴다. 에이전트가 선택지를 주면 에이전트 문구를 그대로 쓰고 힌트는 붙이지 않는다. 그 선택지 중 "항상 허용"에 해당하는 것을 식별하는 방법은 없다.
19. (iteration 2) 토스트 제목을 "응답 필요 · {agent}"로 바꿔 조사 문제(열린 질문 3)가 데스크톱 토스트에서는 없다. 오류·경고 토스트의 제목·본문 문구는 이번에도 정하지 않았다(트리거와 내용이 없음).
20. (iteration 2) 팔레트의 `사이드바로`·`탭 행으로`를 실행한 뒤 포커스가 옮겨졌다는 안내 방송은 쓰지 않았다. 포커스 이동 자체가 읽히므로 필요 없다고 봤다. 필요하면 알려 달라.
21. (iteration 3) 와이어프레임·문서 맞춤: M3 시트 제목과 M4 그룹 제목이 "앱을 떠난 뒤"로 바뀌었다. M3·M4·M1(빈 목록 두 갈래)·M5(`m5.prereq` 줄)·D1 팔레트(`패널로`)·D1 띠(둘째 버튼 라벨)의 그림 문구를 새 값에 맞춰야 한다.
22. (iteration 3) `d1.strip.restore_all`(한국어 공백 포함 17자)은 그래프가 정한 라벨이라 CTA 8자 기준의 예외다. 더 짧게 줄이려면 "이 컴퓨터 전부 복원"이 있지만 "복원"은 떠날 때 정책 행에서만 쓰는 낱말이라 쓰지 않았다. 영어 "Restore all on this computer"는 옆 버튼과 짝이라는 전제로 "desktop size"를 뺐다. 단독으로 보이는 곳(툴팁 등)에서는 `d1.strip.restore_all_desc`를 함께 쓴다.
23. (iteration 3) `m5.prereq`의 "krill이 먼저 실행 중이어야 해요"는 작업 지시에 따른 전제다. 전송 방식이 정해지면(열어 둔 `m5.method.slot`) 이 전제가 맞는지, 그리고 "실행 중"이 아니라 다른 상태(예: 로그인)가 필요한지 다시 확인한다. 세 열어 둔 자리(`m5.method.slot`, `m5.failure.reason`, `m5.connecting.cancel`)는 이번에도 비워 뒀다.
24. (iteration 3) M1 (b) 빈 목록 문구(`m1.empty.body`)는 "데스크톱 space와 폰 목록의 관계"를 한 문장에 접어 넣었다(빈 상태 한 문장 규칙). 별도 한 줄이 필요하면 알려 달라. "(a) 컴퓨터 없음"과 "(b) 컴퓨터는 있음"을 가르는 조건(연결된 컴퓨터 수 0)은 구현이 판단한다. 오프라인 컴퓨터만 있을 때는 어느 쪽인지 정해지지 않았다(오프라인 행 `m1.offline.*`가 대신 보임).
25. (iteration 3) `d1.empty_space.body`가 "새 space 만들기"의 한 줄 설명이다. 이 버튼을 누른 뒤의 화면(폴더 고르기인지 이름 입력인지)과 krill이 폴더에 무엇을 하는지는 근거가 없어서 쓰지 않았다. p4가 짚은 "krill이 내 폴더에 하는 일" 한 줄은 정의가 생길 때 쓴다.
26. (iteration 3) 질문 카드에서 포커스가 명령 블록에 착지하면 `m2.card.live_arrived`(polite 방송)가 포커스 읽기와 겹친다. 이 경우 방송을 생략하자고 제안한다(목록에서 들어온 착지). 카드가 대화 중에 새로 열릴 때만 방송한다. 결정이 필요하다.
2. M5 연결 방법과 실패 원인: 전송 방식이 정해질 때까지 비워 둔다(위 세 자리). 연결 중 취소, 시간 초과도 같이 정해야 한다.
3. 조사 받침: `{agent}가 물어요`(`m2.card.title`)는 그래프 문구를 따랐다. 에이전트 이름이 받침으로 끝나면 어색하다. 이름 목록이 정해지면 "{agent}의 질문" 같은 형태로 바꿀지 정한다. 데스크톱 토스트는 조사가 필요 없게 "응답 필요 · {agent}"로 썼다(iteration 2: "응답을 기다려요 · {agent}"에서 상태 낱말로 변경).
4. D2 결과 없음 문구: 와이어프레임 원문 "장소는 이동 창에 있어요"를 "탭, space, 에이전트는 이동…에서 찾아요"로 풀었다("장소"가 번역투). 이동 피커 안에서는 이 문구를 쓰지 않고 `d2.goto.empty`를 쓴다. 동의가 필요하다.
5. "조용한 space"의 정의(`d2.goto.quiet_more`)가 없다. 정의에 따라 낱말을 바꿀 수 있다.
6. 모바일 밀기 보조 문구: 이미 고정한 세션의 "고정 해제", 읽은 세션의 "안 읽음으로", Esc 보내기 뒤의 확인·되돌리기 문구가 없다. 채택 여부가 정해지지 않아 쓰지 않았다.
7. 길게 누르기 액션 시트, ⋯ 메뉴 컴포넌트, 이름 바꾸기 입력 창, 새 탭 메뉴 항목, 우클릭 메뉴(space 이름 바꾸기, 색, 닫기 등)의 문구는 화면 정의가 없어 쓰지 않았다.
8. M2 빈 대화의 동작 1개, 접은 질문 카드를 다시 펼치는 방법의 문구가 없다. 둘 다 동작이 정해지지 않았다.
9. M3 정책이 "폰 크기 유지"일 때 칩 문구(`m3.chip.keep`)는 임시다. 기본값이 5분 뒤 복원이라 처음 보게 되는 칩은 `m3.chip.restore`("폰 크기 · 떠나면 5분 뒤 복원")이다(iteration 1). "데스크톱 크기로" 전환 뒤 칩 문구와, 그 반대 항목("폰 크기로")은 아직 정해지지 않았다.
15. (iteration 1) M1 행 표시 `m1.row.sized`가 보이는 조건(폰에서 연 세션만인지, 같은 컴퓨터의 다른 세션도인지)과, `m1.row.restore_failed`의 원인(데스크톱 오프라인 등)을 나눌지. 지금은 원인 없이 제목과 `common.retry`만 쓴다.
16. (iteration 1) `policy.default_tag`("기본")를 사용자가 값을 바꾼 뒤에도 `after_5` 행에 계속 붙일지.
10. M4: 진입점, 오프라인 컴퓨터에서 값 변경을 허용하는지, 연결 버튼(→ M5) 유무. `m4.offline_note`는 와이어프레임 문구를 그대로 썼다.
11. 질문 카드의 기본 선택지 "예 / 이 명령은 항상 허용 / 아니요"(iteration 2: 가운데 항목 변경)는 orca 에이전트 키 단어에서 가져온 임시 값이다. 실제로는 에이전트가 준 선택지를 우선한다.
12. 오류·경고 색이 없어서 오류 문구는 글자·아이콘으로만 구분한다. 문구 쪽에서는 모두 상태와 다음 행동(다시 시도)을 말하도록 맞췄다. 색 문제는 시각 설계에서 정한다.
13. 앱 언어 설정 항목: OS 언어를 따르므로 문구를 만들지 않았다. 앱 안 언어 선택이 필요하면 새로 쓴다.
14. 한국어 UI 글꼴(Pretendard)이 미결이라 글자 수 제한(말줄임 위치)은 확정하지 않았다. 긴 문구: `d1.strip.driving_title`, `d2.empty.palette`.
