# pitter Design System

<!-- design-md:section experience -->
## 1. 경험

<!-- design-md:claim scope kind=product-surface lang=ko -->
### Scope

여러 컴퓨터에서 AI 에이전트를 돌리는 개발자가 폰에서 Bot의 일을 보고, 답하고, 컴퓨터를 조작하는 앱
<!-- design-md:claim-end -->

<!-- design-md:claim primary-tasks kind=user-outcomes count=4 lang=ko -->
### Primary tasks

- 누가 막혀 있는지 보고 그 자리에서 답한다

- Bot에게 일을 맡기고 이어서 말한다

- 워크트리의 터미널, 파일, 변경을 다룬다

- 컴퓨터 화면을 앞에 앉은 것처럼 조작한다
<!-- design-md:claim-end -->

### Design direction

- The light theme head is the logo orange with navy text (default skin). The dark theme head is navy

- 밝기 차이로 나눈 층

- 촘촘하지만 누르기 쉬운 목록

- Color is only for actions, status, and the head of tab screens

- The layout follows Slack mobile. A rounded body panel overlaps the head color, and lists sit on white (bg.canvas in the dark theme)

- Home shows, in order: horizontal cards, the waiting banner, channels, direct messages, worktrees

### Principles

- 답을 기다리는 일이 가장 먼저 눈에 띈다

- 워크트리를 한 번 고르면 모든 칸이 따라온다

- 자주 쓰는 조작은 화면 아래쪽에 둔다

- 끊겨도 마지막으로 본 내용과 쓰던 글을 남긴다

- 되돌릴 수 없는 일은 대상의 이름을 보이고 확인받는다

### Avoid

- 상태 색을 장식이나 강조로 쓰기

- 색만으로 상태를 알리기

- 상태가 바뀔 때 목록의 순서를 바꾸기

- 제스처로만 되는 일

- 아직 동작하지 않는 기능을 켜진 단추로 보이기

- Linear의 로고, 그림, 문구 쓰기

<!-- design-md:section foundations -->
## 2. 기반

<!-- design-md:claim foundations kind=rules-or-constraints lang=ko -->
### Semantic tokens

- **color.dark.accent.fill**: `#f07454` — 어두운 테마. 화면에서 가장 중요한 단추 하나의 바탕
- **color.dark.accent.on**: `#111827` — 어두운 테마. 강조 단추 위의 글자
- **color.dark.accent.text**: `#ffcfae` — 어두운 테마. 고른 탭, 링크, 커서, 포커스 테두리
- **color.dark.badge.done**: `#1e7446` — Dark theme. Done badge fill
- **color.dark.badge.fill**: `#c9382c` — Dark theme. Fill of the waiting count and the needs-answer badge
- **color.dark.badge.on**: `#ffffff` — Dark theme. Digits and symbols on a badge
- **color.dark.badge.work**: `#2d5bc9` — Dark theme. Working badge fill
- **color.dark.bg.canvas**: `#111827` — 어두운 테마. 화면 바탕
- **color.dark.bg.card**: `#1c2639` — 어두운 테마. 카드와 시트
- **color.dark.bg.control**: `#29354b` — 어두운 테마. 단추, 고른 줄, 누른 상태
- **color.dark.bg.deep**: `#0d1320` — 어두운 테마. 넓은 화면의 대화와 메뉴. 폰은 bg.canvas를 쓴다
- **color.dark.bg.raised**: `#172033` — 어두운 테마. 머리, 하단 탭, 입력 줄
- **color.dark.brand.bar**: `#f07454` — Dark theme. Desktop top bar
- **color.dark.brand.ink**: `#20191a` — Dark theme. Text in the desktop left list
- **color.dark.brand.muted**: `#512718` — Dark theme. Group names and secondary text in the desktop left list
- **color.dark.brand.on**: `#111827` — Dark theme. Text on the desktop top bar and selected rows
- **color.dark.brand.selected**: `#ffceb9` — Dark theme. Pressed or selected row in the desktop left list
- **color.dark.brand.side**: `#ff9979` — Dark theme. Desktop left list background
- **color.dark.code.call**: `#8fb4ff` — 어두운 테마. 함수
- **color.dark.code.comment**: `#8d939d` — 어두운 테마. 주석
- **color.dark.code.keyword**: `#c9a2f2` — 어두운 테마. 예약어
- **color.dark.code.number**: `#e8c468` — 어두운 테마. 숫자와 상수
- **color.dark.code.string**: `#7fd1a0` — 어두운 테마. 문자열
- **color.dark.danger.fill**: `#c9382c` — 어두운 테마. 되돌릴 수 없는 일의 확인 단추
- **color.dark.danger.on**: `#ffffff` — 어두운 테마. 위험 단추 위의 글자
- **color.dark.diff.add.bg**: `#10271a` — 어두운 테마. 더한 줄
- **color.dark.diff.del.bg**: `#331715` — 어두운 테마. 지운 줄
- **color.dark.head.bar**: `#1f2a40` — Dark theme. Head of phone tab screens and the rail on wide screens
- **color.dark.head.field**: `#333d51` — Dark theme. Search field in the head and the selected tab on the rail
- **color.dark.head.muted**: `#b9c1cf` — Dark theme. Search text in the head
- **color.dark.head.on**: `#fff8ef` — Dark theme. Title and icons on the head
- **color.dark.line.control**: `#77839a` — 어두운 테마. 입력칸과 외곽선 단추의 테두리
- **color.dark.line.subtle**: `#2a3549` — 어두운 테마. 장식용 구분선
- **color.dark.status.done**: `#7fd1a0` — 어두운 테마. 끝남, 연결됨, 성공
- **color.dark.status.idle**: `#a3abba` — 어두운 테마. 대기, 확인 중
- **color.dark.status.need**: `#ff9a90` — 어두운 테마. 답 필요, 오류
- **color.dark.status.need-bg**: `#2c1614` — 어두운 테마. 답 필요 줄의 바탕
- **color.dark.status.need-line**: `#5b3a38` — Dark theme. Border of the waiting banner
- **color.dark.status.need-soft**: `#2a2029` — Dark theme. Background of the waiting banner and called names
- **color.dark.status.work**: `#8fb4ff` — 어두운 테마. 진행 중
- **color.dark.text.body**: `#d8dbe2` — 어두운 테마. 본문
- **color.dark.text.muted**: `#a3abba` — 어두운 테마. 시각, 위치, 도움말
- **color.dark.text.strong**: `#fff8ef` — 어두운 테마. 제목과 이름
- **color.light.accent.fill**: `#f07454` — 밝은 테마. 화면에서 가장 중요한 단추 하나의 바탕
- **color.light.accent.on**: `#111827` — 밝은 테마. 강조 단추 위의 글자
- **color.light.accent.text**: `#9c4a16` — 밝은 테마. 고른 탭, 링크, 커서, 포커스 테두리
- **color.light.badge.done**: `#1e7446` — Light theme. Done badge fill
- **color.light.badge.fill**: `#b3261e` — Light theme. Fill of the waiting count and the needs-answer badge
- **color.light.badge.on**: `#ffffff` — Light theme. Digits and symbols on a badge
- **color.light.badge.work**: `#2d5bc9` — Light theme. Working badge fill
- **color.light.bg.canvas**: `#ffffff` — 밝은 테마. 화면 바탕
- **color.light.bg.card**: `#ffffff` — 밝은 테마. 카드와 시트
- **color.light.bg.control**: `#eef0f3` — 밝은 테마. 단추, 고른 줄, 누른 상태
- **color.light.bg.deep**: `#ffffff` — 밝은 테마. 넓은 화면의 대화와 메뉴. 폰은 bg.canvas를 쓴다
- **color.light.bg.raised**: `#ffffff` — 밝은 테마. 머리, 하단 탭, 입력 줄
- **color.light.brand.bar**: `#f07454` — Light theme. Desktop top bar
- **color.light.brand.ink**: `#20191a` — Light theme. Text in the desktop left list
- **color.light.brand.muted**: `#512718` — Light theme. Group names and secondary text in the desktop left list
- **color.light.brand.on**: `#111827` — Light theme. Text on the desktop top bar and selected rows
- **color.light.brand.selected**: `#ffceb9` — Light theme. Pressed or selected row in the desktop left list
- **color.light.brand.side**: `#ff9979` — Light theme. Desktop left list background
- **color.light.code.call**: `#2d5bc9` — 밝은 테마. 함수
- **color.light.code.comment**: `#5c626b` — 밝은 테마. 주석
- **color.light.code.keyword**: `#7442b8` — 밝은 테마. 예약어
- **color.light.code.number**: `#7a5200` — 밝은 테마. 숫자와 상수
- **color.light.code.string**: `#1a6b40` — 밝은 테마. 문자열
- **color.light.danger.fill**: `#b3261e` — 밝은 테마. 되돌릴 수 없는 일의 확인 단추
- **color.light.danger.on**: `#ffffff` — 밝은 테마. 위험 단추 위의 글자
- **color.light.diff.add.bg**: `#e3f5ea` — 밝은 테마. 더한 줄
- **color.light.diff.del.bg**: `#fdeae8` — 밝은 테마. 지운 줄
- **color.light.head.bar**: `#f07454` — Light theme. Head of phone tab screens and the rail on wide screens
- **color.light.head.field**: `#f59e87` — Light theme. Search field in the head and the selected tab on the rail
- **color.light.head.muted**: `#3a2220` — Light theme. Search text in the head
- **color.light.head.on**: `#111827` — Light theme. Title and icons on the head
- **color.light.line.control**: `#808691` — 밝은 테마. 입력칸과 외곽선 단추의 테두리
- **color.light.line.subtle**: `#e2e5e9` — 밝은 테마. 장식용 구분선
- **color.light.status.done**: `#1e7446` — 밝은 테마. 끝남, 연결됨, 성공
- **color.light.status.idle**: `#5c6372` — 밝은 테마. 대기, 확인 중
- **color.light.status.need**: `#b3261e` — 밝은 테마. 답 필요, 오류
- **color.light.status.need-bg**: `#fdeae8` — 밝은 테마. 답 필요 줄의 바탕
- **color.light.status.need-line**: `#f6cdbf` — Light theme. Border of the waiting banner
- **color.light.status.need-soft**: `#fff3ee` — Light theme. Background of the waiting banner and called names
- **color.light.status.work**: `#2d5bc9` — 밝은 테마. 진행 중
- **color.light.text.body**: `#333b4a` — 밝은 테마. 본문
- **color.light.text.muted**: `#5c6372` — 밝은 테마. 시각, 위치, 도움말
- **color.light.text.strong**: `#111827` — 밝은 테마. 제목과 이름
- **elevation.popover**: `0 8px 24px rgba(0,0,0,0.32)` — 태블릿의 창과 끌고 있는 카드
- **elevation.sheet**: `0 -8px 32px rgba(0,0,0,0.40)` — 시트. 뒤 화면은 검정 50퍼센트로 덮는다
- **haptic.error**: `notification-error` — 보내기 실패, PIN 틀림
- **haptic.grab**: `impact-light` — 길게 누르기, 카드 집기, 시트 높이 바뀜
- **haptic.select**: `selection` — 탭, 선택지, 키 줄의 ctrl·alt
- **haptic.success**: `notification-success` — 답 전달, 저장, 커밋과 push 완료
- **haptic.warning**: `notification-warning` — 전체 허용, 삭제, 화면 켜기의 확인
- **motion.change**: `200ms` — 줄 펼치기, 탭 바꾸기
- **motion.easing**: `[0.2,0,0,1]` — 들어오고 펼칠 때
- **motion.press**: `120ms` — 누름과 고름
- **motion.reduced**: `100ms` — 움직임 줄이기를 켰을 때의 페이드
- **motion.sheet**: `280ms` — 시트와 화면 이동
- **radius.card**: `12px` — 카드. px는 iOS의 pt, Android의 dp로 읽는다
- **radius.control**: `8px` — 단추, 입력칸. px는 iOS의 pt, Android의 dp로 읽는다
- **radius.panel**: `18px` — Top corners of the body panel over the head and of the channel composer. px means pt on iOS and dp on Android
- **radius.pill**: `999px` — 상태 표시, 둥근 입력칸, 얼굴 그림. px는 iOS의 pt, Android의 dp로 읽는다
- **radius.sheet**: `16px` — 시트의 위쪽 모서리. px는 iOS의 pt, Android의 dp로 읽는다
- **radius.tile**: `14px` — Horizontal cards, waiting banner, search field. px means pt on iOS and dp on Android
- **size.avatar**: `40px` — Bot 얼굴 그림. px는 iOS의 pt, Android의 dp로 읽는다
- **size.edge**: `20px` — 터미널과 컴퓨터 화면에서 비우는 왼쪽 가장자리. px는 iOS의 pt, Android의 dp로 읽는다
- **size.fab**: `56px` — Floating button. px means pt on iOS and dp on Android
- **size.icon**: `24px` — 아이콘. px는 iOS의 pt, Android의 dp로 읽는다
- **size.list**: `320px` — 세 칸 배치의 목록 너비. px는 iOS의 pt, Android의 dp로 읽는다
- **size.rail**: `76px` — 넓은 화면의 왼쪽 레일 너비. 왼쪽 안전 영역은 따로 더한다. px는 iOS의 pt, Android의 dp로 읽는다
- **size.row.bot**: `84px` — Bot 줄의 최소 높이. 글자가 커지면 늘어난다. px는 iOS의 pt, Android의 dp로 읽는다
- **size.tabbar**: `56px` — 하단 탭 높이. 안전 영역은 따로 더한다. px는 iOS의 pt, Android의 dp로 읽는다
- **size.touch**: `48px` — 누르는 자리의 최소 크기. px는 iOS의 pt, Android의 dp로 읽는다
- **space.1**: `4px` — 아이콘과 글자 사이. px는 iOS의 pt, Android의 dp로 읽는다
- **space.2**: `8px` — 한 묶음 안. px는 iOS의 pt, Android의 dp로 읽는다
- **space.3**: `12px` — 줄 안의 위아래. px는 iOS의 pt, Android의 dp로 읽는다
- **space.4**: `16px` — 화면 좌우 여백과 묶음 사이. px는 iOS의 pt, Android의 dp로 읽는다
- **space.6**: `24px` — 큰 묶음 사이. px는 iOS의 pt, Android의 dp로 읽는다
- **space.8**: `32px` — 빈 화면의 여백. px는 iOS의 pt, Android의 dp로 읽는다

### Skins

A skin sets the top bar and left navigation colors together with the accent color. The accent is not chosen separately. The phone uses only the head.* tokens: in the light theme head.bar equals brand.bar (gray for the white skin, to separate it from the body), and in the dark theme it is lowered to avoid glare. Body, settings, and conversation backgrounds and text follow the white or dark theme. Status symbols in the navigation area use the skin's text color when their contrast is too low.

| ID | 이름 | English |
| --- | --- | --- |
| pitter | 주황 | Orange |
| navy | 남색 | Navy |
| purple | 보라색 | Purple |
| white | 흰색 | White |
| black | 검정색 | Black |
| blue | 파랑색 | Blue |

| Token | pitter | navy | purple | white | black | blue |
| --- | --- | --- | --- | --- | --- | --- |
| color.dark.accent.fill | `#f07454` | `#f07454` | `#b98ad6` | `#f07454` | `#f07454` | `#6fa0f2` |
| color.dark.accent.on | `#111827` | `#111827` | `#111827` | `#111827` | `#111827` | `#111827` |
| color.dark.accent.text | `#ffcfae` | `#ffcfae` | `#e4c8ee` | `#ffcfae` | `#ffcfae` | `#b9d3ff` |
| color.dark.brand.bar | `#f07454` | `#111827` | `#39164b` | `#ffffff` | `#000000` | `#1047ac` |
| color.dark.brand.side | `#ff9979` | `#1b2840` | `#4a205e` | `#ffffff` | `#101010` | `#1756ba` |
| color.dark.brand.selected | `#ffceb9` | `#394f73` | `#744192` | `#e1e5ec` | `#3a3a3a` | `#326dd0` |
| color.dark.brand.on | `#111827` | `#ffffff` | `#ffffff` | `#111827` | `#ffffff` | `#ffffff` |
| color.dark.brand.ink | `#20191a` | `#f5f8ff` | `#fcf5ff` | `#171b24` | `#f5f5f5` | `#ffffff` |
| color.dark.brand.muted | `#512718` | `#c0cbdf` | `#e4c8ee` | `#515968` | `#c2c2c2` | `#e0edff` |
| color.dark.head.bar | `#1f2a40` | `#1b2840` | `#321c40` | `#2a2f3a` | `#000000` | `#17305e` |
| color.dark.head.field | `#333d51` | `#303b51` | `#443051` | `#3d424c` | `#212121` | `#2c436c` |
| color.dark.head.on | `#fff8ef` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` |
| color.dark.head.muted | `#b9c1cf` | `#b9c1cf` | `#d6c3e0` | `#c2c5cc` | `#c2c2c2` | `#bccbe8` |

| Token | pitter | navy | purple | white | black | blue |
| --- | --- | --- | --- | --- | --- | --- |
| color.light.accent.fill | `#f07454` | `#f07454` | `#744192` | `#f07454` | `#f07454` | `#1756ba` |
| color.light.accent.on | `#111827` | `#111827` | `#ffffff` | `#111827` | `#111827` | `#ffffff` |
| color.light.accent.text | `#9c4a16` | `#9c4a16` | `#744192` | `#9c4a16` | `#9c4a16` | `#1756ba` |
| color.light.brand.bar | `#f07454` | `#111827` | `#39164b` | `#ffffff` | `#000000` | `#1047ac` |
| color.light.brand.side | `#ff9979` | `#1b2840` | `#4a205e` | `#ffffff` | `#101010` | `#1756ba` |
| color.light.brand.selected | `#ffceb9` | `#394f73` | `#744192` | `#e1e5ec` | `#3a3a3a` | `#326dd0` |
| color.light.brand.on | `#111827` | `#ffffff` | `#ffffff` | `#111827` | `#ffffff` | `#ffffff` |
| color.light.brand.ink | `#20191a` | `#f5f8ff` | `#fcf5ff` | `#171b24` | `#f5f5f5` | `#ffffff` |
| color.light.brand.muted | `#512718` | `#c0cbdf` | `#e4c8ee` | `#515968` | `#c2c2c2` | `#e0edff` |
| color.light.head.bar | `#f07454` | `#111827` | `#39164b` | `#eef0f3` | `#000000` | `#1047ac` |
| color.light.head.field | `#f59e87` | `#303643` | `#533462` | `#ffffff` | `#212121` | `#2f5fb7` |
| color.light.head.on | `#111827` | `#ffffff` | `#ffffff` | `#111827` | `#ffffff` | `#ffffff` |
| color.light.head.muted | `#3a2220` | `#c0cbdf` | `#e4c8ee` | `#515968` | `#c2c2c2` | `#e0edff` |

### Contrast pairs

- color.dark.text.strong on color.dark.bg.canvas: minimum 4.5:1
- color.dark.text.strong on color.dark.bg.raised: minimum 4.5:1
- color.dark.text.strong on color.dark.bg.card: minimum 4.5:1
- color.dark.text.strong on color.dark.bg.control: minimum 4.5:1
- color.dark.text.body on color.dark.bg.canvas: minimum 4.5:1
- color.dark.text.body on color.dark.bg.raised: minimum 4.5:1
- color.dark.text.body on color.dark.bg.card: minimum 4.5:1
- color.dark.text.body on color.dark.bg.control: minimum 4.5:1
- color.dark.text.muted on color.dark.bg.canvas: minimum 4.5:1
- color.dark.text.muted on color.dark.bg.raised: minimum 4.5:1
- color.dark.text.muted on color.dark.bg.card: minimum 4.5:1
- color.dark.text.muted on color.dark.bg.control: minimum 4.5:1
- color.dark.accent.text on color.dark.bg.canvas: minimum 4.5:1
- color.dark.accent.text on color.dark.bg.raised: minimum 4.5:1
- color.dark.accent.text on color.dark.bg.card: minimum 4.5:1
- color.dark.accent.text on color.dark.bg.control: minimum 4.5:1
- color.dark.status.need on color.dark.bg.canvas: minimum 4.5:1
- color.dark.status.need on color.dark.bg.raised: minimum 4.5:1
- color.dark.status.need on color.dark.bg.card: minimum 4.5:1
- color.dark.status.need on color.dark.bg.control: minimum 4.5:1
- color.dark.status.work on color.dark.bg.canvas: minimum 4.5:1
- color.dark.status.work on color.dark.bg.raised: minimum 4.5:1
- color.dark.status.work on color.dark.bg.card: minimum 4.5:1
- color.dark.status.work on color.dark.bg.control: minimum 4.5:1
- color.dark.status.done on color.dark.bg.canvas: minimum 4.5:1
- color.dark.status.done on color.dark.bg.raised: minimum 4.5:1
- color.dark.status.done on color.dark.bg.card: minimum 4.5:1
- color.dark.status.done on color.dark.bg.control: minimum 4.5:1
- color.dark.status.idle on color.dark.bg.canvas: minimum 4.5:1
- color.dark.status.idle on color.dark.bg.raised: minimum 4.5:1
- color.dark.status.idle on color.dark.bg.card: minimum 4.5:1
- color.dark.status.idle on color.dark.bg.control: minimum 4.5:1
- color.dark.status.need on color.dark.status.need-bg: minimum 4.5:1
- color.dark.text.strong on color.dark.status.need-bg: minimum 4.5:1
- color.dark.text.muted on color.dark.status.need-bg: minimum 4.5:1
- color.dark.accent.on on color.dark.accent.fill: minimum 4.5:1
- color.dark.danger.on on color.dark.danger.fill: minimum 4.5:1
- color.dark.brand.on on color.dark.brand.bar: minimum 4.5:1
- color.dark.brand.on on color.dark.brand.selected: minimum 4.5:1
- color.dark.brand.ink on color.dark.brand.side: minimum 4.5:1
- color.dark.brand.muted on color.dark.brand.side: minimum 4.5:1
- color.dark.code.keyword on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.keyword on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.keyword on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.code.string on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.string on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.string on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.code.number on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.number on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.number on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.code.call on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.call on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.call on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.code.comment on color.dark.bg.canvas: minimum 4.5:1
- color.dark.code.comment on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.code.comment on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.text.body on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.text.body on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.text.muted on color.dark.diff.add.bg: minimum 4.5:1
- color.dark.text.muted on color.dark.diff.del.bg: minimum 4.5:1
- color.dark.line.control on color.dark.bg.canvas: minimum 3:1
- color.dark.line.control on color.dark.bg.raised: minimum 3:1
- color.dark.line.control on color.dark.bg.card: minimum 3:1
- color.light.text.strong on color.light.bg.canvas: minimum 4.5:1
- color.light.text.strong on color.light.bg.raised: minimum 4.5:1
- color.light.text.strong on color.light.bg.card: minimum 4.5:1
- color.light.text.strong on color.light.bg.control: minimum 4.5:1
- color.light.text.body on color.light.bg.canvas: minimum 4.5:1
- color.light.text.body on color.light.bg.raised: minimum 4.5:1
- color.light.text.body on color.light.bg.card: minimum 4.5:1
- color.light.text.body on color.light.bg.control: minimum 4.5:1
- color.light.text.muted on color.light.bg.canvas: minimum 4.5:1
- color.light.text.muted on color.light.bg.raised: minimum 4.5:1
- color.light.text.muted on color.light.bg.card: minimum 4.5:1
- color.light.text.muted on color.light.bg.control: minimum 4.5:1
- color.light.accent.text on color.light.bg.canvas: minimum 4.5:1
- color.light.accent.text on color.light.bg.raised: minimum 4.5:1
- color.light.accent.text on color.light.bg.card: minimum 4.5:1
- color.light.accent.text on color.light.bg.control: minimum 4.5:1
- color.light.status.need on color.light.bg.canvas: minimum 4.5:1
- color.light.status.need on color.light.bg.raised: minimum 4.5:1
- color.light.status.need on color.light.bg.card: minimum 4.5:1
- color.light.status.need on color.light.bg.control: minimum 4.5:1
- color.light.status.work on color.light.bg.canvas: minimum 4.5:1
- color.light.status.work on color.light.bg.raised: minimum 4.5:1
- color.light.status.work on color.light.bg.card: minimum 4.5:1
- color.light.status.work on color.light.bg.control: minimum 4.5:1
- color.light.status.done on color.light.bg.canvas: minimum 4.5:1
- color.light.status.done on color.light.bg.raised: minimum 4.5:1
- color.light.status.done on color.light.bg.card: minimum 4.5:1
- color.light.status.done on color.light.bg.control: minimum 4.5:1
- color.light.status.idle on color.light.bg.canvas: minimum 4.5:1
- color.light.status.idle on color.light.bg.raised: minimum 4.5:1
- color.light.status.idle on color.light.bg.card: minimum 4.5:1
- color.light.status.idle on color.light.bg.control: minimum 4.5:1
- color.light.status.need on color.light.status.need-bg: minimum 4.5:1
- color.light.text.strong on color.light.status.need-bg: minimum 4.5:1
- color.light.text.muted on color.light.status.need-bg: minimum 4.5:1
- color.light.accent.on on color.light.accent.fill: minimum 4.5:1
- color.light.danger.on on color.light.danger.fill: minimum 4.5:1
- color.light.brand.on on color.light.brand.bar: minimum 4.5:1
- color.light.brand.on on color.light.brand.selected: minimum 4.5:1
- color.light.brand.ink on color.light.brand.side: minimum 4.5:1
- color.light.brand.muted on color.light.brand.side: minimum 4.5:1
- color.light.code.keyword on color.light.bg.canvas: minimum 4.5:1
- color.light.code.keyword on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.keyword on color.light.diff.del.bg: minimum 4.5:1
- color.light.code.string on color.light.bg.canvas: minimum 4.5:1
- color.light.code.string on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.string on color.light.diff.del.bg: minimum 4.5:1
- color.light.code.number on color.light.bg.canvas: minimum 4.5:1
- color.light.code.number on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.number on color.light.diff.del.bg: minimum 4.5:1
- color.light.code.call on color.light.bg.canvas: minimum 4.5:1
- color.light.code.call on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.call on color.light.diff.del.bg: minimum 4.5:1
- color.light.code.comment on color.light.bg.canvas: minimum 4.5:1
- color.light.code.comment on color.light.diff.add.bg: minimum 4.5:1
- color.light.code.comment on color.light.diff.del.bg: minimum 4.5:1
- color.light.text.body on color.light.diff.add.bg: minimum 4.5:1
- color.light.text.body on color.light.diff.del.bg: minimum 4.5:1
- color.light.text.muted on color.light.diff.add.bg: minimum 4.5:1
- color.light.text.muted on color.light.diff.del.bg: minimum 4.5:1
- color.light.line.control on color.light.bg.canvas: minimum 3:1
- color.light.line.control on color.light.bg.raised: minimum 3:1
- color.light.line.control on color.light.bg.card: minimum 3:1
- color.dark.head.on on color.dark.head.bar: minimum 4.5:1
- color.dark.head.on on color.dark.head.field: minimum 4.5:1
- color.dark.head.muted on color.dark.head.field: minimum 4.5:1
- color.dark.text.strong on color.dark.status.need-soft: minimum 4.5:1
- color.dark.text.muted on color.dark.status.need-soft: minimum 4.5:1
- color.dark.accent.text on color.dark.status.need-soft: minimum 4.5:1
- color.dark.badge.on on color.dark.badge.fill: minimum 4.5:1
- color.dark.badge.on on color.dark.badge.work: minimum 4.5:1
- color.dark.badge.on on color.dark.badge.done: minimum 4.5:1
- color.dark.badge.fill on color.dark.bg.canvas: minimum 3:1
- color.light.head.on on color.light.head.bar: minimum 4.5:1
- color.light.head.on on color.light.head.field: minimum 4.5:1
- color.light.head.muted on color.light.head.field: minimum 4.5:1
- color.light.text.strong on color.light.status.need-soft: minimum 4.5:1
- color.light.text.muted on color.light.status.need-soft: minimum 4.5:1
- color.light.accent.text on color.light.status.need-soft: minimum 4.5:1
- color.light.badge.on on color.light.badge.fill: minimum 4.5:1
- color.light.badge.on on color.light.badge.work: minimum 4.5:1
- color.light.badge.on on color.light.badge.done: minimum 4.5:1
- color.light.badge.fill on color.light.bg.canvas: minimum 3:1

### Reduced motion

Required.

### Foundation rules

- Use the accent color only for the single most important button on a screen, links, the cursor, and focus. In Activity, use it for one allow button per item. Mark the selected tab with a filled icon and bold text.

- 스킨은 Skins 표의 토큰만 바꾼다. 상태 색은 바뀌지 않는다. Contrast pairs의 기준은 모든 스킨의 두 테마에서 지킨다.

- 코랄 `#f07454`는 답 필요의 붉은색과 가깝다. 단추의 바탕(accent.fill)에만 쓰고, 글자·선·점에는 accent.text를 쓴다.

- 상태는 늘 모양과 글자를 함께 쓴다. 강조색이 파랑이나 보라인 스킨에서도 구분할 수 있어야 한다.

- Separate layers by background brightness rather than shadow. Use shadows only for sheets, floating windows, and floating buttons.

- 구분선은 장식이다. 입력칸처럼 경계를 알아야 하는 곳에는 line.control을 쓴다.

- 움직임 줄이기를 켜면 이동과 펼치기를 motion.reduced의 페이드로 바꾸고 도는 고리를 멈춘다.

- 햅틱은 화면에 보이는 결과와 함께만 쓴다. 진행 중인 출력에는 울리지 않는다.
<!-- design-md:claim-end -->

<!-- design-md:section typography-assets -->
## 3. 타이포그래피와 에셋

### Type roles

| Role | Usage | Family | Size | Weight | Line height |
|---|---|---|---|---|---|
| screen-title | 화면 제목. iOS Title 2, Android headlineSmall에 맞춘다 | iOS: SF Pro와 Apple SD Gothic Neo. Android: Roboto와 기기의 한글 글꼴 | 22px | 600 | 1.27 |
| section | 팀 이름과 묶음 제목. iOS Subheadline, Android titleSmall | iOS: SF Pro와 Apple SD Gothic Neo. Android: Roboto와 기기의 한글 글꼴 | 14px | 600 | 1.43 |
| row-title | Bot 이름과 목록 이름. iOS Body, Android titleMedium | iOS: SF Pro와 Apple SD Gothic Neo. Android: Roboto와 기기의 한글 글꼴 | 16px | 600 | 1.375 |
| body | 대화와 본문. iOS Body, Android bodyLarge | iOS: SF Pro와 Apple SD Gothic Neo. Android: Roboto와 기기의 한글 글꼴 | 16px | 400 | 1.5 |
| support | 마지막 말과 설명. iOS Subheadline, Android bodyMedium | iOS: SF Pro와 Apple SD Gothic Neo. Android: Roboto와 기기의 한글 글꼴 | 14px | 400 | 1.43 |
| caption | 시각, 상태, 탭 이름. 가장 작은 글자다. iOS Caption 1, Android labelMedium | iOS: SF Pro와 Apple SD Gothic Neo. Android: Roboto와 기기의 한글 글꼴 | 12px | 500 | 1.33 |
| code | 코드와 비교 | JetBrains Mono. 한글은 기기의 시스템 글꼴 | 13px | 400 | 1.54 |
| terminal | 터미널. 사용자가 12·13·14를 고른다 | JetBrains Mono. 한글은 기기의 시스템 글꼴 | 13px | 400 | 1.38 |
| head-title | Tab screen title | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 22px | 800 | 1.27 |
| group | Home group names and the waiting banner title | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 15px | 700 | 1.33 |
| list | Names in the Home list | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 17px | 400 | 1.41 |
| list-strong | Names of Home rows that need an answer | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 17px | 700 | 1.41 |
| name | Speaker in a conversation and the conversation title | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 16px | 700 | 1.375 |
| preview | Last message in the DM list | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 15px | 400 | 1.4 |
| meta | Time and secondary text in a conversation | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 13px | 400 | 1.38 |
| badge | Waiting count and activity kind | iOS: SF Pro and Apple SD Gothic Neo. Android: Roboto and the device's Hangul font | 13px | 700 | 1.38 |
| location | 컴퓨터와 워크트리 이름 | JetBrains Mono. 한글은 기기의 시스템 글꼴 | 12px | 400 | 1.33 |

### Assets

| Asset | Kind | Source status | License status | Source | Notes |
|---|---|---|---|---|---|
| system-ui-fonts | font | official | not-required | iOS와 Android가 제공하는 시스템 글꼴 | 앱 파일에 넣지 않고 시스템 이름으로 부른다 |
| jetbrains-mono | font | licensed-sourced | verified | @fontsource/jetbrains-mono | SIL Open Font License 1.1. 400과 500만 넣는다 |

### Rules

- Interface text uses the system font. Hangul uses weights 400, 500, and 600. Use 700 only for group names, speakers, rows that need an answer, and the selected tab, and 800 only for tab screen titles.

- 글자는 시스템 글자 크기를 따른다. 정해 둔 높이로 자르지 않고 줄을 늘린다.

- 글자 크기가 200퍼센트가 되면 Bot 줄의 상태와 시각을 이름 아래로 내린다.

- 탭 이름은 줄바꿈하지 않는다. 큰 글자에서는 길게 눌러 크게 본다.

- 코드와 터미널은 시스템 글자 크기와 따로 조절한다. 화면 안에 크기 단추를 둔다.

- 12px보다 작은 글자를 쓰지 않는다.

- 영어 대문자만으로 된 라벨을 쓰지 않는다.

<!-- design-md:section components-states -->
## 4. 컴포넌트와 상태

### Component: bot-row

**Semantics:** Bot 한 명의 이름, 상태, 마지막 말, 위치를 읽고 대화를 연다

- Anatomy: 얼굴 그림과 엔진, 이름과 팀장 별, 상태 표시, 시각, 마지막 말, 컴퓨터와 워크트리, 펼친 질문과 답 단추
- Variants: 보통, 답 필요로 펼침, 대기, 연결 끊김
- States: default, hover, focus-visible, disabled, loading, error, success, pressed, selected
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.body, color.light.text.body, color.dark.text.muted, color.light.text.muted, color.dark.status.need, color.light.status.need, color.dark.status.need-bg, color.light.status.need-bg, color.dark.status.work, color.light.status.work, color.dark.status.done, color.light.status.done, color.dark.status.idle, color.light.status.idle, size.row.bot, size.avatar

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: channel-row

**Semantics:** 첫 화면 목록에서 채널, Bot, 워크트리 하나를 고른다

- Anatomy: leading mark (icon or face with status), name with role, last message or question, waiting count
- Variants: 채널, 다이렉트 메시지, 워크트리
- States: default, hover, focus-visible, pressed, selected
- Token references: color.dark.bg.canvas, color.light.bg.canvas, color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, color.dark.text.body, color.light.text.body, color.dark.text.muted, color.light.text.muted, color.dark.badge.fill, color.light.badge.fill, color.dark.badge.on, color.light.badge.on, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 열 수 없는 줄은 목록에 두지 않는다 |
| loading | not-applicable | 목록 단위로 불러온다 |
| error | not-applicable | 오류는 연결 띠에 보인다 |
| success | not-applicable | 이동에는 성공 표시가 필요 없다 |

### Component: activity-row

**Semantics:** Shows what needs an answer and where it came from, and takes the answer in place

- Anatomy: kind icon and name (question, command approval, waiting), computer and worktree, time, red dot, face, name, question or command, answer buttons
- Variants: question, command approval, workflow choice in a channel, answered in the terminal
- States: default, hover, focus-visible, pressed, disabled, loading, error
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.badge.fill, color.light.badge.fill, color.dark.accent.fill, color.light.accent.fill, color.dark.line.subtle, color.light.line.subtle, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | The row disappears once the answer is delivered |

### Component: face-badge

**Semantics:** Shows the status of a Bot on its face

- Anatomy: circle at the bottom right of the face, a different symbol per status, ring in the background color
- Variants: needs answer (exclamation mark), working (open ring), done (check), idle (empty circle), checking (question mark)
- States: default
- Token references: color.dark.badge.fill, color.light.badge.fill, color.dark.badge.work, color.light.badge.work, color.dark.badge.done, color.light.badge.done, color.dark.badge.on, color.light.badge.on, color.dark.text.muted, color.light.text.muted

- Interaction kind: static

### Component: message-row

**Semantics:** 채널에 올라온 말 하나와 그 말로 시작된 일을 읽는다

- Anatomy: date divider, face, name, time, body, assigned Bot and progress, workflow choice, link to the conversation, repliers' faces with the count and last time
- Variants: 내 말, Bot의 말, 스레드의 첫 말
- States: default, hover, focus-visible, pressed
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.body, color.light.text.body, color.dark.text.muted, color.light.text.muted, color.dark.accent.text, color.light.accent.text, color.dark.status.need, color.light.status.need, color.dark.status.work, color.light.status.work, size.avatar, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 읽는 줄이다. 누르는 것은 안의 단추다 |
| loading | not-applicable | 진행은 상태 표시로 보인다 |
| error | applicable |  |
| success | not-applicable | 끝난 일은 답글로 보인다 |

### Component: status-label

**Semantics:** 상태를 모양과 글자로 알린다

- Anatomy: 모양, 글자
- Variants: 답 필요: 채운 원과 느낌표, 진행 중: 도는 고리, 끝남: 체크, 대기: 빈 원, 확인 중: 물음표
- States: default
- Token references: color.dark.status.need, color.light.status.need, color.dark.status.work, color.light.status.work, color.dark.status.done, color.light.status.done, color.dark.status.idle, color.light.status.idle

- Interaction kind: non-interactive
- Interaction reason: 누르는 부품이 아니다. 감싼 줄이 누름을 맡는다

### Component: primary-button

**Semantics:** 화면에서 가장 중요한 한 가지 일을 한다

- Anatomy: 글자, 진행 표시
- Variants: 보통, 위험
- States: default, hover, focus-visible, disabled, loading, error, success, pressed
- Token references: color.dark.accent.fill, color.light.accent.fill, color.dark.accent.on, color.light.accent.on, color.dark.accent.text, color.light.accent.text, size.touch, radius.control

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: secondary-button

**Semantics:** 그 밖의 일을 한다

- Anatomy: 글자, 아이콘
- States: default, hover, focus-visible, disabled, loading, error, success, pressed
- Token references: color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, color.dark.line.control, color.light.line.control, size.touch, radius.control

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: answer-actions

**Semantics:** 질문이나 승인에 답한다

- Anatomy: 선택지 단추, 직접 쓰기, 보낸 결과
- Variants: 줄 안: 선택지 셋까지, 시트: 위아래로 모두
- States: default, hover, focus-visible, disabled, loading, error, success, pressed, 다른 기기에서 답함, 전달됐는지 모름
- Token references: color.dark.accent.fill, color.light.accent.fill, color.dark.accent.on, color.light.accent.on, color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, size.touch, space.2

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: composer

**Semantics:** 할 말을 쓰고 첨부, 권한, 모델을 고른다

- Anatomy: field, attachment, permission, model, voice, send or stop. Channels and DMs: resize handle, field, @ and / buttons, receiving Bot, send
- Variants: session conversation, rounded panel for channels and DMs
- States: default, hover, focus-visible, disabled, loading, error, 듣는 중, 오프라인
- Token references: color.dark.bg.card, color.light.bg.card, color.dark.line.control, color.light.line.control, color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.accent.fill, color.light.accent.fill, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | 보낸 말이 대화에 나타나는 것으로 알린다 |

### Component: tab-bar

**Semantics:** 같은 층의 화면을 오간다

- Anatomy: icon (filled when selected), name, red dot when an answer is needed (a count on the rail)
- Variants: 첫 화면의 네 칸(홈, DM, 활동, 더보기), 작업 화면의 다섯 칸, 태블릿의 왼쪽 레일
- States: default, hover, focus-visible, pressed, selected
- Token references: color.dark.bg.canvas, color.light.bg.canvas, color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.badge.fill, color.light.badge.fill, size.tabbar, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 쓸 수 없는 칸도 열고 이유를 화면에 보인다 |
| loading | not-applicable | 화면 단위로 불러오므로 이 부품만의 불러오기는 없다 |
| error | not-applicable | 오류는 연 화면에 보인다 |
| success | not-applicable | 이동에는 성공 표시가 필요 없다 |

### Component: sheet

**Semantics:** 짧은 일을 화면 위에서 끝낸다

- Anatomy: 손잡이, 제목, 닫기, 내용, 아래 단추
- Variants: 내용 맞춤, 절반, 거의 전체
- States: default, focus-visible, loading, error
- Token references: color.dark.bg.card, color.light.bg.card, color.dark.text.strong, color.light.text.strong, radius.sheet, elevation.sheet, motion.sheet

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 시트 자체에는 가리키는 상태가 없다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 열 수 없으면 여는 단추를 끈다 |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | 성공하면 닫힌다 |

### Component: file-row

**Semantics:** 폴더를 열거나 파일을 형식에 맞게 연다

- Anatomy: 형식 아이콘, 이름, 바뀜 표시, 크기, 동작 메뉴
- Variants: 폴더, 글, 글이 아닌 파일
- States: default, hover, focus-visible, disabled, loading, error, pressed, selected
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.status.done, color.light.status.done, size.touch, size.icon

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | 성공은 목록과 대화의 상태로 보인다 |

### Component: code-view

**Semantics:** 코드를 읽고 줄을 골라 복사하거나 대화로 보낸다

- Anatomy: 줄 번호, 본문, 고른 줄, 아래 도구
- Variants: 보기, 편집, 비교
- States: default, focus-visible, loading, error, success, selected, 일부만 읽음
- Token references: color.dark.bg.canvas, color.light.bg.canvas, color.dark.code.keyword, color.light.code.keyword, color.dark.code.string, color.light.code.string, color.dark.code.number, color.light.code.number, color.dark.code.call, color.light.code.call, color.dark.code.comment, color.light.code.comment, color.dark.text.muted, color.light.text.muted

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | not-applicable | 줄은 누르거나 포커스로 고른다 |
| focus-visible | applicable |  |
| disabled | not-applicable | 읽기는 막지 않는다. 편집만 단추를 끈다 |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: key-row

**Semantics:** 폰 자판에 없는 키를 보낸다

- Anatomy: 키, 도구 열기
- Variants: 터미널, 컴퓨터 화면
- States: default, hover, focus-visible, disabled, pressed, 한 번만 유지, 계속 유지
- Token references: color.dark.bg.raised, color.light.bg.raised, color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | not-applicable | 누르면 바로 보낸다 |
| error | not-applicable | 연결 오류는 화면 위쪽에 한 번 보인다 |
| success | not-applicable | 결과는 터미널이나 화면에 나타난다 |

### Component: screen-control

**Semantics:** 컴퓨터 화면을 보고 포인터와 키를 보낸다

- Anatomy: 영상, 포인터, 나가기, 도구 줄
- Variants: 포인터 방식, 직접 누르기, 보기만
- States: default, hover, focus-visible, disabled, loading, error, 다시 연결 중
- Token references: color.dark.bg.canvas, color.light.bg.canvas, color.dark.bg.raised, color.light.bg.raised, color.dark.text.strong, color.light.text.strong, size.edge, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | 연결되면 화면이 보인다 |

### Component: computer-row

**Semantics:** 컴퓨터의 연결과 일을 보고 들어간다

- Anatomy: 종류 아이콘, 이름, 연결 상태, 지연, 진행 중인 일, 화면 열기
- States: default, hover, focus-visible, disabled, loading, error, pressed, 연결 끊김
- Token references: color.dark.text.strong, color.light.text.strong, color.dark.text.muted, color.light.text.muted, color.dark.status.done, color.light.status.done, color.dark.status.need, color.light.status.need, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | not-applicable | 연결됨이 기본 상태다 |

### Component: pin-pad

**Semantics:** 관리 PIN을 쓴다

- Anatomy: 자리 표시, 숫자 단추, 지우기, 다음, 남은 횟수
- Variants: 풀기, 지금 PIN, 새 PIN, 새 PIN 다시
- States: default, hover, focus-visible, disabled, loading, error, success, pressed, 잠김
- Token references: color.dark.bg.control, color.light.bg.control, color.dark.text.strong, color.light.text.strong, color.dark.status.need, color.light.status.need, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | applicable |  |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Component: connection-banner

**Semantics:** 연결이 끊긴 것과 마지막으로 본 시각을 알린다

- Anatomy: 모양, 글자, 다시 시도
- Variants: 짧은 끊김, 컴퓨터 한 대만 끊김
- States: default, hover, focus-visible, loading, error, success
- Token references: color.dark.bg.card, color.light.bg.card, color.dark.text.strong, color.light.text.strong, color.dark.status.need, color.light.status.need, size.touch

- Interaction kind: interactive

#### State applicability

| State | Applicability | Reason |
|---|---|---|
| default | applicable |  |
| hover | applicable |  |
| focus-visible | applicable |  |
| disabled | not-applicable | 다시 시도는 늘 누를 수 있다 |
| loading | applicable |  |
| error | applicable |  |
| success | applicable |  |

### Rules

- 누르는 자리는 48 이상이고 서로 8 이상 떨어진다.

- 눌림은 bg.control로 바꾸고 크기는 바꾸지 않는다.

- 꺼진 단추 옆에는 끈 이유를 적는다.

- 보내는 동안 같은 단추를 다시 누를 수 없고 단추 너비를 유지한다.

- 결과를 모르는 요청은 자동으로 다시 보내지 않는다.

- 가리키는 상태는 키보드나 포인터를 붙인 태블릿에서만 보인다.

<!-- design-md:section layout-platforms -->
## 5. 레이아웃과 플랫폼

### Responsive constraints

- Minimum supported width: 320px
- Reflow target: 200% zoom

### Layout rules

- 640 이하는 하단 탭과 한 화면이다.

- A tab screen has the title, my face (Settings), the search field, and the filter button in the head, with the body panel overlapping below. The button for new work floats at the bottom right.

- 641부터 899까지는 왼쪽 레일과 한 화면이다. 레일을 누르면 열린 화면을 닫고 목록을 보인다.

- The rail uses the same line icons and names as the bottom tabs. Its background is head.bar, like the head of tab screens, and it stays when a screen is open.

- 900부터 1159까지는 레일, 목록, 작업 화면을 나란히 둔다.

- 1160 이상은 보조 칸을 더한다.

- 화면의 가장 중요한 동작은 아래쪽 40퍼센트 안에 둔다.

- 자판이 열리면 하단 탭을 숨기고 입력칸을 자판 위에 붙인다.

- 모든 제스처에는 같은 일을 하는 단추가 있다.

- 코드와 비교의 긴 줄만 옆으로 민다. 화면 전체는 옆으로 밀리지 않는다.

### Platform: ios

- 왼쪽 가장자리를 쓸어 뒤로 간다.
- 시트는 시스템 시트의 높이 단계를 쓴다.
- Dynamic Type의 접근성 크기까지 따른다.
- 홈 표시줄의 안전 영역을 하단 탭 아래에 더한다.

### Platform: android

- 시스템 뒤로 가기는 시트, 자판, 화면 순서로 닫는다.
- 글자 크기 설정은 200퍼센트까지 따른다.
- 누르면 물결 효과를 쓴다.
- 화면 끝까지 그리고 시스템 막대의 여백을 따로 더한다.

<!-- design-md:section content-locales -->
## 6. 콘텐츠와 로케일

### Voice

- 짧고 분명한 해요체

- 무엇이 됐는지와 다음에 할 일을 함께 쓴다

- 사용자를 탓하지 않는다

### Terminology

| Term | Preferred form |
|---|---|
| Bot | 사용자가 만든 구성원. 여럿을 묶은 화면 이름은 Bots |
| 끝남 | 답을 마친 상태 |
| 답 필요 | 질문이나 승인을 기다리는 상태 |
| 대기 | 시작하지 않은 상태 |
| 에이전트 | Claude Code나 Codex처럼 실제로 실행되는 엔진과 세션 |
| 진행 중 | 일하고 있는 상태 |
| 채널 | 여러 Bot과 함께 말하는 방. 이름 앞에 #을 붙인다 |
| DM | Bot 한 명과 나누는 대화. 풀어 쓸 때는 다이렉트 메시지 |
| 활동 | 답을 기다리는 질문과 승인을 모은 화면 |
| 컴퓨터 | pitter가 붙은 기기 |

### Locale: ko (supported)

- 상태 이름은 네 글자 안팎으로 쓴다.
- 조사는 이름의 받침에 맞춘다.
- 시각은 지금, 8분, 어제처럼 짧게 쓴다.

### Locale: en (supported)

- 문장처럼 첫 글자만 대문자로 쓴다.
- 글자가 30퍼센트 늘어나도 단추가 잘리지 않게 둔다.

<!-- design-md:section governance -->
## 7. 거버넌스

<!-- design-md:claim authority kind=project-system lang=ko -->
### Authority

이 문서는 명시된 범위의 프로젝트 디자인 계약이다.
<!-- design-md:claim-end -->

<!-- design-md:claim application-priority order=prompt-fact,repository-fact,system-contract,reference-inspiration lang=ko -->
### Application priority

1. 요청 범위의 명시적 사용자 지침.
2. 저장소 사실.
3. 이 시스템 계약.
4. 레퍼런스 영감.
<!-- design-md:claim-end -->

<!-- design-md:claim unknowns policy=absent-at-smallest-unresolved-boundary lang=ko -->
### Unknowns

가장 작은 미확정 값이나 그룹만 생략한다. 그럴듯한 기본값으로 대체하지 않는다.
<!-- design-md:claim-end -->

<!-- design-md:claim changes policy=review-record-validate-before-adoption lang=ko -->
### Changes

채택 전에 변경을 기록하고 검토하고 검증한다.
<!-- design-md:claim-end -->

### Project priority details

1. 사용자의 직접 지시

2. 저장소의 사실

3. 이 디자인 시스템

4. 확인한 참고 자료

### Additional change rules

- 색을 바꾸면 대비를 다시 계산한다.

- 데스크톱과 뜻이 같은 상태는 색도 함께 맞춘다.

### Decision provenance

- typography_assets.terminal_hangul_mono_family — unresolved; evidence: D2Coding 글꼴 파일이 저장소에 없다
- typography_assets.engine_mark_app_usage — unresolved; evidence: apps/web/NOTICE.md
