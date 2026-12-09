## cluster B — 모바일 화면 근거 (orca 소스 + herdr 공개 페이지)

- 기준: `orca` = `~/orca/external/orca` @ `4eaacae04356849f4e104fa013bbd31551631ed6`. 인용 형식 `orca:path#Lx-Ly`.
- 앞서 정리된 근거 재사용: `docs/analysis/01-herdr.md` "### 모바일", `docs/analysis/02-orca.md` "모바일 런타임과 Flutter 후보", "앱 화면".
- herdr 웹: https://herdr.dev/mobile/ 접근 성공(2026-12-09). herdr 모바일 소스는 공개되지 않았다(01-herdr "모바일").
- UI 문자열은 소스의 영어 기본값이다(`mobile/locales/en.json`에는 iOS 권한 문구만 있고 화면 문구는 `t(key, 'default')` 기본값에 있다).

### M1 — 세션 목록

**orca Agents 탭**
- **묶음:** 기본 묶음은 `status`이고 `workspace`/`project`/`agent`/`desktop`도 고를 수 있다. `showWorkers: true`, `unreadOnly: false`가 기본값이다 (`orca:mobile/src/agents/agent-list-model.ts#L18-L38`). 섹션 순서 규칙은 "Groups with something that needs the user lead, then the most recently active."이다 (`#L77`).
- **상태 그룹:** `'needs-you' | 'failed' | 'working' | 'done' | 'idle'` (`orca:mobile/src/agents/agent-list-rows.ts#L20-L35`).
- **섹션 제목:** `Needs you`, `Failed`, `Working`, `Done`. 데스크톱 단위 섹션은 `Offline`, `Offline · seen {{ago}} ago`, `Seen {{ago}} ago`로 표시하고, 오른쪽에 `Clear`를 둔다 (`orca:mobile/src/home/tabs/MobileHomeAgentsTab.tsx#L297-L328`).
- **idle 접기:** idle 행은 목록 끝의 한 줄 `{{count}} idle`로 접힌다 (`orca:mobile/src/agents/MobileAgentListRows.tsx#L136`, `agent-list-model.ts#L49`).
- **행 구성** (`orca:mobile/src/agents/MobileAgentListRows.tsx#L282-L360`):
  - 왼쪽: 상태 글리프.
  - 1행: 제목(안 읽음이면 굵게)과 오른쪽의 시간.
  - 2행: 상태 단어와 미리보기. 실패는 빨강, needs-you는 강조색이다.
  - 3행: 에이전트 아이콘, 위치(place), 안 읽음 종 `Bell`(amber), `{{count}} workers` 펼침 버튼.
  - 하위 worker는 `depth`만큼 들여쓴다.
- **제목·미리보기 규칙:**
  - 제목은 "what the conversation is called, else its task, else what it was asked"이다 (`orca:mobile/src/agents/agent-list-row-text.ts#L9`).
  - needs-you와 working은 도구 미리보기를 먼저 보여 주고, 그 밖의 상태는 마지막 메시지를 먼저 보여 준다 (`#L36-L56`).
- **스와이프와 길게 누르기** (`orca:mobile/src/agents/MobileAgentListRows.tsx#L222-L250`, `#L283-L285`):
  - 오른쪽 스와이프(leading): `Read`/`Unread` 전환(파란 배경).
  - 왼쪽 스와이프(trailing): `Clear`("Clear from list", 회색). 끝난(clearable) 행에만 있다.
  - 길게 누르기(400ms): 행 액션 시트를 연다.
- **오프라인 행:** 연 수 없고 "`{{desktop}} is offline` / `Reconnect it to open this agent.`"를 보여 준다 (`#L213-L214`).
- **목록 메뉴와 빈 상태** (`orca:mobile/src/home/tabs/MobileHomeAgentsTab.tsx#L107-L160`):
  - 메뉴: `Mark all read`, `Clear finished`.
  - 빈 상태:
    - `No agents running`, `Pair a computer to see its agents here.`
    - `No computer connected`, `Agents show up here once a computer connects.`
    - `Loading agents…`
    - `No agents match “{{query}}”`
- **상태 글리프** (`orca:mobile/src/agents/presentation/AgentStateDot.tsx#L11-L27`, `#L80-L146`):
  - working: 회전하는 링 `WorkingRing`. Reduce Motion이면 멈춘다.
  - blocked/waiting/permission: `MessageCircleQuestion` 아이콘(`agentQuestion` 색).
  - done: `agentDone` 점.
  - idle: `rgba(115,115,115,0.4)` 점.
  - failed: `#ef4444`.
  - unverifiable: 점선 amber 링.
  - 크기: 10pt.
- **상태 문구:** `Working`, `Blocked`, `Waiting for input`, `Done`, `Idle`, `Needs attention`(permission), `Failed`, `Interrupted` (`orca:mobile/src/worktree/agent-lineage/agent-row-display.ts#L41-L66`).

**herdr Inbox** (https://herdr.dev/mobile/)
- 정렬과 안 읽음: "sorted by what it needs from you: needs you, done, working, idle." / "A blue dot means you haven't read it yet."
- 스와이프: "Swipe right to pin an agent or mark it read, left to send it Esc."
- 데모 관찰: Pinned·Needs you·Done·Working·Idle 묶음이 있다. 행은 이니셜 아바타·제목·머신·상태·경과 시간으로 구성된다(01-herdr "모바일", Android 1.0.9).
- **krill 상태와의 대응:** krill의 done("끝났지만 아직 안 봄")은 orca에서 상태 `done`과 별도 `unread`(Bell)의 조합으로 표현된다. herdr에서는 파란 점과 Done 묶음의 조합이다. 위 소스들의 관찰이며 krill 매핑은 결정되지 않았다.

### M2 — Chat UI

- **진입과 전환:**
  - 세션 탭 액션 시트에 `Switch to terminal` / `Switch to chat`(아이콘 `SquareTerminal`/`MessageSquare`)이 있다. 지원되는 탭에서만 나온다 (`orca:mobile/src/session/native-chat/conversation/mobile-native-chat-toggle-action.ts#L11-L38`, `orca:mobile/src/terminal/session/tab-actions/mobile-terminal-action-sheet-actions.ts#L32`).
  - 기기 기본값은 Off이고, 탭을 길게 눌러 그 탭만 바꾼다(02-orca "앱 화면", [orca 모바일 문서](https://orca.dev/docs/mobile)).
- **메시지 구성:**
  - 사용자 메시지만 말풍선이다(`userBubble`: `maxWidth: '88%'`, `chatUserSurface` 배경, `radii.surface`).
  - 에이전트 답은 말풍선 없는 본문(`agentMessage`)이고, 아래에 시간·Copy·⋯ 메타가 붙는다.
  - reasoning은 접을 수 있는 헤드라인(32pt 토글)이다.
  - 근거: `orca:mobile/src/session/native-chat/transcript/messages/mobile-native-chat-message-styles.ts#L32-L113`.
  - 도구 호출·이벤트는 아이콘과 한 줄짜리 `MobileNativeChatEventRow`로 표시한다(위 파일, `MobileNativeChatAwaitingInputRow.tsx#L108-L122`).
- **턴 상태 문구** (`orca:mobile/src/session/native-chat/transcript/messages/native-chat-turn-status-copy.ts#L73-L129`):
  - 진행: `Thinking`, `Working…`, `Working for {{value0}}`, `Waiting for {{agent}}…`, `Compacting context…`.
  - 종료: `Worked for …`, `Interrupted after …`, `Failed after …`, `Stopping…`.
  - 재시도: `Rate limited · retrying`, `Server busy · retrying`.
- **입력 대기와 권한 요청:**
  - 대화 기록 줄: 대기 중에는 `Awaiting user input:` + 질문, 답한 뒤에는 `Asked:`, 카드를 접으면 `Waiting for your answer`가 표시된다. `accessibilityLiveRegion="polite"`를 쓴다 (`orca:mobile/src/session/native-chat/transcript/messages/MobileNativeChatAwaitingInputRow.tsx#L39-L71`, `native-chat-ask-row-copy.ts#L3-L10`).
  - 권한 카드는 하단 슬롯에 뜬다. 요청은 코드 스타일로, 답은 한 그룹의 행으로 보여 준다(거절은 destructive 색). `Reason: `, `Needs access to: `, `Details`/`Hide details`를 쓴다. 선택지가 없으면 `Answer in terminal`을 보여 준다 (`orca:mobile/src/session/native-chat/input/prompts/MobileNativeChatPermission.tsx#L44-L45`, `#L140-L168`, `#L242-L259`, `#L338`).
  - 카드 하단의 `Not now`는 카드를 접고(에이전트에는 아무것도 쓰지 않음), 접을 수 없는 카드는 `Stop`으로 턴을 끝낸다. 여러 에이전트가 물으면 `{{name}} asks`와 `{{position}} of {{total}}`을 보여 준다 (`orca:mobile/src/session/native-chat/input/prompts/MobileNativeChatPromptCardTitle.tsx#L42-L111`).
  - 접힌 카드는 큐 위 한 줄 strip(`Expand: <title>`)으로 남는다 (`MobileNativeChatPromptStrip.tsx#L13-L38`).
- **컴포저:**
  - 자리표시자는 `Ask anything`이다. 터미널 준비 전에는 `Waiting for terminal…`, 정지 중에는 `Queue a message to run after the stop` / `Send a message to run after the stop`이다 (`orca:mobile/src/session/native-chat/composer/field/use-mobile-native-chat-input-lease.ts#L95-L110`).
  - 첨부·받아쓰기 mic·모델 pill·모드 칩(`+` 뒤)이 있다 (`composer/field/MobileNativeChatComposerModeRow.tsx#L15`, `composer/attachments/`, `composer/dictation/`).
  - 오프라인에서도 입력은 받고 Send는 큐에 넣는다 (`use-mobile-native-chat-input-lease.ts#L100`, `input/queued-messages/MobileNativeChatOfflineQueue`).
- **잠금 사유:** `'disconnected' | 'unreachable' | 'waiting'`(`mobile-native-chat-view-props.ts#L26`). 컴포저 위 한 줄에 `CloudOff` 아이콘과 문구, `Reconnect` pill을 보여 준다 (`composer/field/MobileNativeChatInputLockStatus.tsx#L10-L45`).
- **기타:**
  - 플로팅 `Scroll to latest` (`lower-region/MobileNativeChatFloatingControls.tsx#L15-L58`).
  - 대화 기록 핀치 줌 (`transcript/viewport/mobile-native-chat-pinch-zoom`).
  - 빈 상태: 에이전트 마크, 제목, 동작 1개 (`transcript/viewport/MobileNativeChatEmptyStateView.tsx#L9-L17`).
  - 전송 실패 배너 `MobileNativeChatSendErrorBanner`.

### M3 — 원시 터미널

- **툴바(phone):**
  - "The phone terminal's one control: a pill of keys and actions in the user's order, with the mic and keyboard pinned at its end. Typing goes straight into the terminal; there is no visible field." (`orca:mobile/src/terminal/session/accessory-keys/MobileTerminalToolbar.tsx#L68-L71`)
  - 기본 항목은 `ctrl, escape, tab, dpad, shortcuts, paste, history`이다. Ctrl/Alt는 sticky다: "tap arms the next key, double tap locks, long press opens the shortcuts". 사용자 정의 키(`custom:`)도 쓸 수 있다 (`orca:mobile/src/terminal/key-input/terminal-toolbar-items.ts#L3-L21`).
  - 라벨: `D-pad`, `Shortcuts`, `Paste from clipboard`, `History`. latch 상태는 `For the next key`/`Locked`로 표시한다 (`MobileTerminalToolbar.tsx#L179-L182`, `#L238-L246`).
  - 변형: tablet은 `row`(입력 위 스크롤 키 줄과 ⋯), phone은 `phoneBar`, ⋯ 안은 `sheet`다 (`orca:mobile/src/terminal/session/accessory-keys/MobileSessionAccessoryKeys.tsx#L54-L60`).
- **Shortcuts 패널:**
  - 이름 붙은 Ctrl 조합은 `Interrupt`(C), `Clear screen`(L), `Search history`(R), `End input`(D), `Suspend`(Z), `Delete word`(W)다.
  - 에이전트 키·사용자 키·첨부도 이 패널에 있다. 고정 높이 안에서 스크롤하고 키보드를 유지한다.
  - "Desktop width lives in the terminal's ⋯ menu."
  - 근거: `orca:mobile/src/terminal/session/accessory-keys/MobileTerminalPhoneDockKeys.tsx#L55-L59`, `#L173-L178`.
- **에이전트 상태별 smart key:**
  - 상태: `'working' | 'permission' | 'question' | 'idle'`, 대상: claude/codex/opencode (`orca:src/shared/terminal/input/agent-smart-keys.ts#L17-L19`).
  - 단어: `Stop`, `Send now`, `Yes`, `Always`, `No`, `Cancel`, `Answer`, `Skip`, `Confirm`, `Rewind`, `Queue`, `Edit` 등 (`MobileSessionSmartKeys.tsx#L22-L53`).
  - 툴바에서 사용자 항목 뒤에 붙는다 (`MobileTerminalToolbar.tsx#L103`).
- **글꼴 핀치:** 기준 13pt, 최소 8pt다. 핀치는 1pt 이상 움직여야 반영되고 정수 pt로 맞춘다. 설정 footer는 "Pinch in a terminal to change the size."다 (`orca:mobile/src/terminal/preferences/terminal-text-scales.ts#L1-L31`, `.../settings/TerminalFontSettings.tsx#L92`). 이 기기에만 적용된다(02-orca "앱 화면").
- **폰/데스크톱 크기 전환:** 탭 액션 시트의 `Switch to desktop` / `Switch to phone`(`Monitor`/`Smartphone`). 같은 시트에 `Rename`, `Clear terminal`도 있다 (`orca:mobile/src/terminal/session/tab-actions/mobile-terminal-action-sheet-actions.ts#L30-L62`).
- **herdr:**
  - "The key bar has Esc, Ctrl, Tab and the arrows, and you can change what's on it."
  - compose: "write, paste text or a screenshot, attach photos, or dictate … goes to the agent as one paste, then Enter." (https://herdr.dev/mobile/)
  - 데모 관찰: 6키 × 3페이지, Enter·키보드·작성 버튼 고정, 헤더를 가로로 밀어 다음 터미널로 이동(01-herdr "모바일").

### 앱을 떠날 때와 데스크톱 Restore

- **모바일 설정** (`orca:mobile/app/terminal-settings.tsx#L36-L56`, `#L244-L256`):
  - 섹션 `When you leave the app`.
  - 선택지: `Phone size` / `After 1 minute` / `After 5 minutes` / `After 30 minutes`.
  - footer: "Phone size keeps CLI tools from redrawing."
  - 빈 상태: `No computers paired yet.`
  - 값은 host마다 하나이고, 연결이 없으면 `Offline`이다 (`#L118`, `#L142-L194`).
- **데스크톱 오버레이:** `orca:src/renderer/src/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx`
  - 폰이 조작 중일 때: `Your phone is in control` / `Desktop typing is paused. Output keeps streaming.` 버튼은 `Take back`, `Take back all`이고 `Minimize`로 접을 수 있다 (`#L132-L155`, `#L190-L192`).
  - 접힌 칩: 오른쪽 위 둥근 칩에 `Smartphone` 아이콘, `Phone driving`, `Take back`을 둔다 (`#L305-L325`).
  - 폰 세션이 끝났는데 폰 크기가 남았을 때: `Still sized for your phone` / `Your phone session ended. Restore to fit this window.` 버튼은 `Restore`, `Restore all`이다. 이 상태는 접을 수 없고 Restore 전까지 눈에 띄게 남는다 (`#L24`, `#L93-L117`).
  - 레이아웃: 터미널 pane 중앙 카드(`max-w-sm`, `rounded-lg`, `shadow-floating`), `aria-live="assertive"`. 조작 중에는 아이콘 옆 점이 깜빡인다(`animate-pulse`, reduce-motion이면 끔) (`#L216-L232`).
- **herdr:** "Watching from the phone never resizes anything on your computer."(https://herdr.dev/mobile/). 크기 다툼 이슈가 열려 있다(01-herdr "모바일" #1852, herdr-core#69). Restore UI는 not found.

### 공통 상태 (연결·빈 화면·재연결)

- **세션 본문 상태** (`orca:mobile/src/session/MobileSessionContentState.tsx#L16-L117`):
  - 연결: `Connecting to {{host}}…` / `Connecting…`.
  - 지연: `Tabs are taking longer than expected` + `Retry`.
  - 로딩: `Loading tabs`.
  - 빈 상태: `No tabs open` / `Start an agent or a terminal.` + `New tab`.
  - 캐시 표시: `Tabs as of {{time}}`.
- **헤더 상태 줄:** `Connecting`, `Securing`, `Connected`, `Disconnected`, `Reconnecting`, `Pairing invalid` (`orca:mobile/src/transport/connection/mobile-session-connection-copy.ts#L4-L17`).
  - 짧게 저절로 회복되는 끊김은 Connected로 표시한다("calmed").
  - 오류는 즉시 표시한다.
  - 재다이얼로 고칠 수 있는 장애에만 retry를 붙인다 (`orca:mobile/src/session/session-connection-verdict.ts#L37-L90`).
- **헤더 배지:** `Items, {{count}} need you` (`orca:mobile/src/session/MobileSessionHeader.tsx#L169-L172`).
- **채팅의 host 장애 문구** (`orca:mobile/src/session/native-chat/status/mobile-native-chat-host-outage.ts#L45-L92`):
  - `{{host}} is offline`
  - `{{hostName}} is reconnecting…`
  - `{{host}} is offline · as of {{time}}`
  - `{{hostName}} is stopped. Start it on your computer.`
  - `{{hostName}} isn't available from your phone. …`
- **홈 빈 상태:** `Connect your computer` (`orca:mobile/src/home/MobileHomeEmptyState.tsx#L36`).
- **백그라운드:** relay는 유예 기간 뒤 중단하고, 복귀하면 재연결한다(02-orca "모바일 런타임" 5). herdr의 배너 알림은 앱이 열려 있을 때만 뜬다(https://herdr.dev/mobile/).

### not found

- herdr Inbox 행의 정확한 시각 사양과 상태 색(소스 비공개, 페이지 문구만 있음).
- orca 채팅에서 "done 미확인"을 따로 보여 주는 표시(목록의 Bell/unread만 확인).
- orca 모바일에서 앱을 떠날 때 매번 묻는 프롬프트. 확인된 것은 설정의 host별 고정값뿐이다. krill이 정한 "떠날 때 선택"과 같은 즉시 선택 UI는 orca 소스에서 not found.
