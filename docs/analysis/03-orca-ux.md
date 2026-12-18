# orca UI/UX 분석

기준 커밋: `stablyai/orca@2bff2a6317e7cfbd7edc011fe96d4649975b696e`

## 요약 (5줄)

1. orca 데스크톱은 shell 구조다. 왼쪽부터 **앱 레일, 워크스페이스(워크트리) 사이드바, 둥근 "셸 카드" 안의 탭 그룹·분할 pane, 오른쪽 사이드바, 하단 상태 막대** 순으로 놓인다. 모든 pane은 하나의 hairline 카드로 통일돼 있다.
2. UX의 중심은 세 가지다. **에이전트 상태 글리프**(working, needs-you, done/unread 등 10가지), **Chat UI를 살아 있는 터미널 위에 덮는 cover 방식**, **⌘K "Search everything" 팔레트**다.
3. 리뷰 흐름은 diff 줄에 "AI용 메모"를 달아 실행 중인 에이전트로 보내는 구조다. 브라우저 요소 주석과 CI 실패 "Fix"도 같은 "에이전트에게 보내기" 메뉴 패턴을 쓴다.
4. 디자인 시스템은 **흑백 위주의 조용한 톤**이다(shadcn new-york-v4, Tailwind v4, Radix, lucide, Geist, sonner). 색은 상태 표시에만 쓰고, 토큰은 light/dark 쌍으로 정의한다. Chat UI에는 lint로 강제하는 별도 타입 스케일이 있다.
5. 모바일(Expo RN)은 홈 탭, 호스트별 세션, Chat/터미널 전환으로 구성된다. 터미널은 xterm WebView다. 크기는 "가장 최근에 조작한 폰" 기준으로 맞추고, 데스크톱에는 **Take back / Restore** 배너가 뜬다. 폰 설정에서 "떠날 때 폰 크기 유지 / 1·5·30분 뒤 복원"을 고른다.

분석 기준은 `stablyai/orca` 커밋 `2bff2a6317e7cfbd7edc011fe96d4649975b696e`이다. 아래 경로는 저장소 루트 기준이고, `R/`은 `src/renderer/src/`를 줄여 쓴 것이다. 일부 항목(네이티브 채팅, 리뷰·브라우저·설정, 모바일)은 하위 조사 결과를 옮겼고, 그중 핵심 몇 곳만 직접 원문을 대조했다.

---

## 1. 데스크톱 화면 목록

### 1.1 창 레이아웃

**shell 골격** (`R/app-shell/AppWorkspaceShell.tsx:180-335`)
- 셸은 titlebar, `AppShellLeftColumn`(레일 + 사이드바), 콘텐츠 열(`TerminalWorkbenchContainer` + `ActivePage`), `RightSidebar`, 떠 있는 터미널 토글로 구성된다.
- 각 영역은 `RecoverableRenderErrorBoundary`로 따로 감싼다. 오류 문구 예: "The workspace shell hit an error… Retry the shell"(`:170-178`), "Terminal, browser, or editor rendering failed in this workspace. Retry to remount it."(`:269-276`). 화면이 통째로 죽지 않고 영역별로 복구된다.

**셸 카드 개념** (`docs/STYLEGUIDE.md` "Groups, pill tabs, and pane cards")
- 레일·헤더·사이드바·상태 막대는 같은 `--shell-frame` 색을 공유한다. 워크스페이스는 그 위에 둥근 hairline 카드로 떠 있다(`R/assets/main.css:309-314`).
- 주요 치수:

| 항목 | 값 |
| --- | --- |
| 헤더 높이 | 36px |
| 탭 행 | 32px |
| pill 높이 | 26px |
| pane 헤더 | 24px |
| 카드 간격 | 6px |
| 분할선 잡는 영역 | 7px |
| 분할선 hover 지연 | 200ms |

  (`main.css:295-308`)

**페이지 전환**
- `activeView`는 settings, skills, artifacts, tasks, automations, activity, space, mobile, plugins 중 하나다(`AppWorkspaceShell.tsx:107-123`).
- 레일 목적지는 `tasks, automations, artifacts, skills, plugins, mobile`이다(`R/components/app-rail/app-rail-layout.ts:42-49`). 레일 페이지를 열면 워크스페이스 목록이 접힌다(`:54-59`).
- Settings·Activity·Space에서는 사이드바를 숨긴다(`:61-62`).
- 워크스페이스가 없으면 `Landing`(`AppWorkspaceShell.tsx:123`), 생성 중이면 `PendingCreationSurface`(`:100`)를 보여 준다.

### 1.2 왼쪽: 워크스페이스 사이드바

**목록**
- 그룹 기준은 `'none' | 'workspace-status' | 'repo' | 'pr-status'`다(`src/shared/sidebar-list/row-types.ts:13`).
- Sort by, Project order, Group by, Filters, Card style 메뉴가 있다(`R/components/sidebar/worktree-list/controls/workspace-options-menu-items.tsx:76-214`). 카드 스타일은 `classic | v1 | v2`다(`R/store/appearance/worktree-card-style.ts:6`).
- 워크스페이스 상태 기본값은 Todo / In progress / In review / Done이다(`src/shared/workspace/status/workspace-status-defaults.ts:10-20`). 이 상태로 칸반 보드를 연다(`R/components/sidebar/workspace-board/surface/WorkspaceKanbanSheet.tsx` 등).

**워크스페이스 카드** (`R/components/sidebar/workspace-card/`)
- 제목 줄에 상태 글리프, 읽지 않음 표시, 에이전트 로고 스택이 있다(`activity/worktree-card-line-agents.tsx:24`).
- 하위 에이전트와 자식 워크스페이스는 접힌다. 접힌 자식의 가장 급한 상태는 부모에 올려 보여 준다(`surface/worktree-card-title-status.tsx:106-108`).
- 읽지 않은 카드는 제목이 굵어진다(`:103`).
- 카드에 hover하면 PR, 이슈(Jira 등), 포트, 메모 상세가 나온다(`details/WorktreeCardHoverContent.tsx`, `review/`, `metadata/WorktreeMetaDialog.tsx`).
- Claude 프롬프트 캐시가 만료되기 전에 이어 가라고 알리는 카운트다운이 있다(`activity/CacheTimer.tsx:53`).

### 1.3 가운데: 탭과 pane

**탭 막대** (`R/components/tab-bar/`)
- 탭은 pill 형태이고 밑줄이 없다. 초점이 없는 그룹은 active pill을 옅게 하고 strip 동작 버튼을 60% 불투명도로 낮춘다(`main.css:302`, STYLEGUIDE).
- 기능: 탭 hover 카드(`strip/TabHoverCard.tsx`), 이름 변경(`strip/TabRenameInput.tsx`), 넘침 스크롤 표시, 가상화한 strip(`strip/WindowedTabStrip.tsx`).
- `+` 생성 메뉴는 아이콘 한 줄이고 ←/→로 이동한다. 톱니바퀴에서 순서·숨김·단축키를 정한다(`tab-bar/create-menu/TabBarCreateRow.tsx:43-47`).

**분할과 drag-drop**
- `TabGroupSplitLayout`과 `TabGroupSplitNodeTree`로 트리 분할을 한다.
- 탭을 pane 위로 끌면 가장자리 10%는 분할, 가운데는 병합이 된다. 가로 분할을 우선한다(`R/components/tab-group/drag/tab-drop-zone.ts:8-35`). 창 밖으로 끌어 다른 창에 놓을 수도 있다(`tab-window-drop.ts`).

**분할 빈 pane landing**
- 새로 분할한 빈 pane에는 Terminal / Browser / Markdown / Mobile emulator / 에이전트 선택 / 파일 검색이 뜬다(`R/components/tab-group/landing/SplitPaneLanding.tsx:135-289`).

**pane 종류**: 터미널(xterm WebGL), 네이티브 채팅, 브라우저, 에디터(Monaco), diff, 에뮬레이터, 봇 룸. 모두 같은 `PaneCard`를 쓴다(STYLEGUIDE "Pane cards").

**떠 있는 터미널 패널**: ⌘⌥A로 토글하고 최대화·최소화할 수 있다(`src/shared/keybindings/definitions-core-1.ts:280-286`, `R/components/floating-terminal/`).

### 1.4 오른쪽 사이드바

**탭 구성** (`R/components/right-sidebar/activity-bar/right-sidebar-default-activity-items.ts:40-145`)
- Explorer(⌘⇧E), Agents(세션 기록), Source Control(⌘⇧G), Checks, Ports(원격일 때만), 폴더 워크스페이스 전용 탭.
- 검색은 별도 탭이 아니라 Explorer 안의 검색 pane이다(⌘⇧F).

**동작**
- activity bar는 위쪽이나 옆에 둘 수 있다(`RightSidebar.tsx:93,347,381`).
- 탭은 dnd-kit으로 재정렬하고, 넘치면 More 메뉴로 들어간다.
- Checks 아이콘이 CI 상태를 반영한다(`activity-bar-item-names.ts:20-50`).
- 처음 열 때 불러오고, 닫아도 마운트를 유지한다(`AppWorkspaceShell.tsx:160-166`).

### 1.5 하단 상태 막대 (`R/components/status-bar/StatusBarSurface.tsx:107-173`)

- **왼쪽**: 플러그인 항목, 사용량 영역(에이전트 한도·계정).
- **오른쪽**: caffeinate, git blame, 펫, 리소스 사용량, 포트, 원격 호스트, 떠 있는 터미널 토글(새 활동이 있으면 amber 점), attention pill, 표시 항목 메뉴.
- 우클릭하면 표시할 항목을 고른다. 공간이 부족하면 줄어든 뒤 가로 스크롤로 넘어간다(`:109-113`).

### 1.6 주요 뷰 (하위 조사 결과, 핵심만 대조)

**네이티브 Chat UI** (`R/components/native-chat/`)
- 가운데 한 열 transcript다. 사용자 메시지만 말풍선(최대 80% 폭)이고, 에이전트 답은 말풍선 없는 전체 폭 산문이다(`messages/rows/NativeChatUserBubble.tsx:13-15`).
- 연속된 도구 호출은 한 문장으로 접는다. 진행 중에는 "Reading 3 files", 끝나면 "Edited 2 files"처럼 시제를 바꾼다(`tools/runs/native-chat-tool-run-label.ts:38-87`, 직접 확인).
- diff 카드와 턴 끝 "N changed files" 묶음이 있다.
- 승인 카드는 composer 위 dock에 쌓인다. 오래된 것부터 놓이고 초점을 뺏지 않는다(`worker-approvals/NativeChatWorkerApprovals.tsx:66-67`).
- 상태 줄은 Thinking / Working… / "Rate limited · retrying in 12s (2/5)" 같은 문구를 쓴다(`messages/reasoning/NativeChatTurnActivityLine.tsx:30-97`).

**Composer**
- 왼쪽 그룹: Attach, Permissions, Plan, Goal. 오른쪽 그룹: 모델 선택, 컨텍스트 사용량 링. 공간이 부족하면 `…` 메뉴로 넘어간다(`composer/controls/NativeChatComposerToolbar.tsx:189-214`).
- 기본 버튼 하나가 상태에 따라 Send / Stop / Steer가 된다. ⌘를 누르고 있으면 Queue / Steer / "Interrupt & send" 중 무엇이 될지 미리 보여 준다(`NativeChatComposerActions.tsx:48-61`).
- `/`는 명령·스킬, `@`는 파일·채팅 언급이다.
- 대기열은 일시정지·편집·재시도를 지원한다(`queue/`).

**Chat ↔ 터미널 전환**
- 채팅은 살아 있는 터미널 위의 cover다. cover가 초점과 붙여넣기를 맡고, 가려진 동안 WebGL atlas 자원을 줄인다(`R/components/terminal-pane/chat/NativeChatPaneCover.tsx:9-20`, 직접 확인).
- 단축키 ⌘⇧J로 전환한다. 메뉴 문구는 "Continue in terminal" / "Continue in chat"이다.
- 터미널 입력 줄에 쓰던 글은 채팅 초안으로 옮겨 온다(`terminal-pane/chat/terminal-composer-draft-read.ts:26`).

**Source control·리뷰**: Staged / Changes / Conflicts, 목록·트리 전환, Monaco DiffEditor, inline·side-by-side, 여러 파일을 묶은 combined diff, 커밋·PR composer. 자세한 흐름은 §2.5.

**브라우저 pane**: 주소창(기록 자동완성·"switch to tab"), DevTools dock, "Annotate, grab or draw" 도구(`R/components/browser-pane/assemble-chrome/toolbar/browser-annotate-tool-button.tsx:106-204`).

**Settings** (`R/components/settings/navigation/settings-pages.ts:18-190`)
- 그룹: General·Plugins / Agents(8개) / Connections / Workspace / App / Usage(고정).
- 사이드바 검색은 오타를 허용한다(`search/settings-search.ts:22-28`).
- 단축키 편집기는 녹화 방식이고, Modified / Unassigned / Conflicts 필터와 `~/.orca/keybindings.json` 직접 편집을 지원한다(`shortcuts/ShortcutsPane.tsx:192-205`).

**명령 팔레트**: §2.1.

**알림**
- sonner 토스트는 오른쪽 아래, 상태 막대 위에 뜬다(`R/App.tsx:213-216`, `ui/sonner.tsx:65-122`).
- 별도 알림 카드 스택(360px)이 있다. 높이를 공개해 토스트가 그 위에 쌓인다(`R/components/notifications/NotificationCardStack.tsx:8-75`).

**온보딩**
- 순서: agent_surface → agent → theme → integrations → windows_terminal → notifications. 마지막 단계만 빼고 "Set up later"가 있다(`R/components/onboarding/use-onboarding-flow-types.ts:13-24`, `OnboardingFlow.tsx:52`).
- 그 밖에 Getting started 체크리스트, spotlight 투어, 기능 팁 모달이 있다.

---

## 2. 상호작용 패턴과 편의 기능

### 2.1 키보드와 팔레트

**설계 방식**
- 모든 단축키는 `id`, `title`, `group`, `scope`, `searchKeywords`, `defaultBindings`(플랫폼별), `conflictGroup`을 가진 정의 목록에 있다(`src/shared/keybindings/definitions-core-1..4.ts`).
- 플랫폼마다 안전하지 않은 기본값을 일부러 비워 두고, 그 이유를 주석으로 남긴다. 예: Windows Ctrl+Alt는 AltGr과 겹치고, Linux Ctrl+Alt+T는 데스크톱 터미널 단축키라서 쓰지 않는다(`definitions-core-2.ts:91-96`).
- 한영 입력 소스 전환 단축키도 있다(`definitions-core-4.ts:163`).

**주요 기본값**

| 분류 | 단축키 |
| --- | --- |
| 전역 | ⌘K Search everything (구 ⌘J, `definitions.ts:57-61`), ⌘P Go to File, ⌘N 새 워크스페이스, ⌘1..9 워크스페이스 선택, ⌘⇧↑/↓ 이전·다음 워크트리, ⌘B·⌘L 좌·우 사이드바, ⌘E 받아쓰기 (`definitions-core-1.ts`) |
| 탭 | ⌘T 터미널, ⌘⌥T 에이전트(mac), ⌘⇧B 브라우저, ⌘W 닫기, ⌘⇧T 닫은 탭 다시 열기, Ctrl+Tab 최근 탭 전환 overlay (`definitions-core-2.ts:83-254`, `tab-bar/recent-switcher/RecentTabSwitcherOverlay.tsx`) |
| pane | ⌘D 오른쪽 분할, ⌘⇧D 아래 분할, ⌘[ / ⌘] pane 이동, ⌘⇧Enter pane 확대 (`definitions-core-4.ts:13-150`) |
| 리뷰 | ⌘⇧A 리뷰 메모 추가, F7 / ⇧F7 다음·이전 변경 (`definitions-core-3.ts:120-139`) |

**팔레트** (`R/components/worktree-jump/`, `R/components/cmd-j/`)
- 결과 범위: 워크트리, 열린 탭, 다른 창의 탭, 최근 탭, 작업(Tasks), 설정 항목, 빠른 동작(PR 열기, git graph, 새 브라우저 탭, 워크스페이스 삭제, quick command 추가 등, `cmd-j/quick-actions.ts:91-255`).
- 필터 칩(`PaletteFilterChips.tsx`)과 "워크트리 만들기" 행(`PaletteCreateWorktreeRow.tsx`)이 있다.
- 하단 힌트는 Enter Open / Esc Close / Move다(`worktree-jump-palette-surface.tsx:315-327`).
- 빈 상태 문구: "No other worktrees to switch to", "No results match the active filter"(`results/worktree-jump-palette-empty-state.ts:27-48`).
- 공용 `ui/command.tsx`(cmdk)는 vim 키를 지원한다(`ui/command-vim-keys.ts`).

### 2.2 워크트리 생성 흐름

- 폼은 Project → Name + base ref → Agent(선택) → Advanced → Footer 순서다(`R/components/new-workspace/composer/NewWorkspaceComposerCard.tsx:284-344`).
- 이름 칸 하나에 이름, `#1234`, 브랜치, GitHub·GitLab·Linear·Jira URL을 모두 넣을 수 있다(`name-field/smart-workspace-name-field-copy.ts:25-40`).
- 숨은 옵션에 기본값이 아닌 값이 들어오면 Advanced를 자동으로 펼친다. 사용자가 못 본 값이 제출되지 않게 하려는 것이다(`NewWorkspaceComposerAdvancedSection.tsx:136`).
- setup 스크립트는 "Run setup now?" / "Skip for now"로 묻는다(`setup/workspace-setup-composer-copy.ts:14-16`, 직접 확인). `orca.yaml` hook에는 신뢰 확인 대화상자가 뜬다.
- **생성을 기다리지 않는다.** 만드는 중에도 채팅 pane이 바로 열리고 첫 메시지를 받는다. 그 뒤 메시지는 대기열에 들어간다(`R/components/worktree-creation/PendingNativeChatCreation.tsx:68,131`).
- 진행 단계는 체크리스트로 보여 준다. 순서는 Prepare → Fetch base → Create worktree → Set up → Start agent이고, 단계마다 진행률과 경과 시간을 표시한다. 실패하면 Retry / Dismiss가 나온다(`WorktreeSetupSteps.tsx:12-124`).

### 2.3 에이전트 실행

- 에이전트 선택기는 왼쪽 에이전트 레일과 오른쪽 모델 검색으로 나뉜다. effort 단계(Fast, Ultracode 포함), 열 위치(Chat 또는 Terminal), 미설치 에이전트 설치 안내, 로딩 skeleton과 Retry가 있다(`R/components/agent/AgentPickerAgentRail.tsx:146`, `AgentLaunchEffortColumn.tsx:40`, `AgentLaunchOpenIn.tsx:19`).
- `+` 메뉴에서 띄우면 채팅 composer가 곧 실행 프롬프트가 된다(`AgentLaunchPromptComposer.tsx:43`).

### 2.4 상태 표시와 주의 끌기

**10가지 상태 글리프** (`src/shared/agent-status/presentation/agent-list-status.ts:2-14`, `R/components/agent/status/AgentStateDot.tsx:123-210`)
- 상태는 working, monitoring, blocked, waiting, interrupted, failed, done, idle, unverifiable, unconfirmed다.
- 표시: working은 회전 호, % 진행률은 채워지는 링, done+unread는 emerald 체크, done+read는 흐린 체크, 증거 없음은 점선 amber 링, needs-you는 물음표 하나, failed는 빨간 점.
- 글리프 결정 함수를 공유 파일 하나에 둬서 사이드바·대시보드·메모 표시가 어긋나지 않는다(`src/shared/agent-row-dot-state.ts:10-40`).
- 읽지 않음은 **파란** 모서리 점이다. 노랑·주황이 이미 working, checks pending, needs-you에 쓰이기 때문이다(`R/components/sidebar/workspace-card/surface/WorktreeCardStatusSlot.tsx:71-74`).

**주의 정책** (`R/attention/agent-attention-policy.ts:64-121`, `on-screen-attention-scan.ts:71`)
- 음소거한 워크스페이스는 알림을 보내지 않는다.
- 이미 보고 있는 화면은 unread 표시를 붙이지 않는다.
- unread 기록을 먼저 쓰고 알림을 보낸다.
- 창에 초점이 있는 동안 화면에 보인 항목은 자동으로 읽음 처리한다.

### 2.5 리뷰·diff 흐름

1. **메모 달기**: gutter를 hover하면 `+`가 따라다니고, 드래그로 범위를 고른다. 메모 카드는 "Lines N-M" 표시와 "Add note for the AI" placeholder를 쓴다(`R/components/diff-comments/DiffCommentDraftCard.tsx:88-273`).
2. **메모 모음**: Notes 선반에 모인다. 빈 상태 문구는 "Hover over a line in the diff view and click the + to add a note."다.
3. **보내기**: 보내기 버튼 문구는 폭에 따라 "Send N notes to an agent" → "Send N" → 아이콘으로 줄어든다(`editor/review-note-delivery/SendNotesButton.tsx:31-58`). 메뉴는 실행 중인 에이전트 목록과 "New agent"로 나뉘고, 사라진 대상은 이유와 함께 비활성화한다(`ReviewNotesSendMenuContent.tsx:255-303`).
4. **커밋·push**: 기본 버튼이 상황에 맞게 바뀐다(Commit, Push, Sync, Publish Branch, Create PR…). 비활성일 때는 이유를 적는다(`source-control-primary-action.ts:95-133`, `source-control-dropdown-items.ts:64-95`). AI 커밋 메시지·PR 제목 생성, stacked PR, draft PR을 지원한다.
5. **CI**: triage 띠에 "N failing checks · Fix"와 충돌 시 "Resolve"가 뜬다(`checks-panel/presentation/triage-strip.tsx:115-301`). "Fix Broken Checks With AI"는 프롬프트를 확인하는 대화상자를 거친다.
6. **브라우저 주석도 같은 패턴**이다. 요소를 고르고, Change/Question 중 의도를 정하고, "Describe what the agent should change here..."를 적어 같은 보내기 메뉴로 보낸다.

### 2.6 오류·빈 상태 원칙 (`docs/STYLEGUIDE.md` UX rules, `docs/styleguide/ux-rules.md`)

- **문구가 과장하지 않는다.** 실제 결과가 없으면 "skipped", "verified" 같은 결과 동사를 쓰지 않는다.
- **피드백을 걸리는 시간에 맞춘다.**

| 걸리는 시간 | 피드백 |
| --- | --- |
| 0–100ms | 없음 |
| 100ms–1s | disabled만 |
| 1–3s | disabled + spinner 또는 문구 교체 |
| 3s 이상 | 단계 표시·진행률 |

  disabled는 즉시 걸고, 보이는 로딩은 약 200ms 늦게 띄운다. 로컬 사용자는 아무것도 못 보고, SSH 사용자만 피드백을 받는다.
- **물러나는 버튼은 조용하게 둔다.** Cancel, Dismiss는 색·단축키 칩·애니메이션 없는 ghost 버튼이다.
- **데이터가 없으면 그것을 얻는 동작을 바로 보여 준다.** 일시적인 결과는 토스트로, 사용자가 읽고 재시도해야 하는 오류는 inline으로 남긴다.
- 토스트가 모달 뒤에 깔려도 누르면 앞으로 나온다. 이때 모달의 입력 내용은 유지된다.

---

## 3. 디자인 시스템

**정체성**
- "monochrome and quiet": 크롬은 중립 회색이 맡고, 색은 상태(선택 링, destructive, git 표시)에만 쓴다. orca는 Monaco·xterm을 담는 틀이므로 자기 UI는 뒤로 물러나야 한다는 논리다(`docs/STYLEGUIDE.md:5`).

**스택**
- shadcn `new-york-v4`, baseColor neutral, CSS 변수 방식(`components.json`).
- Tailwind 4, `radix-ui`, `lucide-react`, `cmdk`, `sonner`, `@dnd-kit`, `zustand`, `monaco-editor`, `@xterm/*` 6.1 beta(webgl, ligatures, image), 채팅 diff용 `@pierre/diffs`(`package.json:259-398`).
- 원시 컴포넌트는 `R/components/ui/`에 있다(button, command, dialog, security-surface, ShortcutKeyCombo, DelayedLoadingStatus 등).

**색 토큰** (`R/assets/main.css`)

| 토큰 | light | dark |
| --- | --- | --- |
| background | `#fff` (`:340`) | `#0a0a0a` (`:545`) |
| foreground | `#0a0a0a` | `#f0f0f0` |
| primary | `#171717` | `#e5e5e5` |
| muted·accent | `#f5f5f5` | `#262626` / `#404040` |
| border | `#e5e5e5` | `rgb(255 255 255 / .07)` |
| sidebar | `#fafafa` | `#171717` |

- git 표시는 VS Code 계열 색이다(`:719-765`).
- 보안 대화상자용 `--orca-security-*`는 따로 고정해서 플러그인 테마가 덮어쓰지 못한다(`:321-338`).
- 틴트가 필요하면 새 hex를 만들지 말고 `color-mix(in srgb, var(--token) N%, var(--background))`를 쓴다.

**타이포**
- sans는 Geist(Inter·시스템 sans 금지), mono는 SF Mono / Cascadia, 끝에 Malgun Gothic을 포함한다(`main.css:315-319`).
- 크기: 본문 14, 조밀한 행 13, 보조 12, 메타 11(`text-2xs`), 10(`text-3xs`)(`main.css:42-53`).
- Settings는 행 높이 44px 이상, 본문 열 최대 720px다.
- Chat UI는 13/12/11/10과 code 12 다섯 단계만 허용한다. 글자 크기 설정이 바뀌면 전체가 같이 커진다. ast-grep lint로 강제한다(`docs/styleguide/native-chat.md:7-20`).

**radius·elevation**
- radius: `--radius: 0.625rem`에서 sm 0.6배, md 0.8배, xl 1.4배로 파생한다(`main.css:250-256`). 버튼·입력은 md, 카드는 xl, 배지는 full이다.
- elevation은 hairline, shadow-xs, floating 세 단계만 둔다.

**테마**
- System / Light / Dark를 고르고, "Match terminal" 옵션과 테마 브라우저가 있다.
- 플러그인 테마는 `base`를 정하고 `--background`·`--foreground` 두 값만 필수다. 나머지는 파생된다(`docs/reference/plugin-themes.md:9-25`). 터미널 테마와 아이콘 테마는 별도로 기여한다.
- forced-colors와 reduce-motion을 지원한다(`R/hooks/theme/`).
- 아이콘은 lucide만 쓰고 기본 `size-4`, 로딩은 `Loader2 animate-spin`이다.
- i18n은 10개 언어이고 ko를 포함한다(`R/i18n/locales/`).

---

## 4. 모바일 앱 UI (하위 조사 결과, 데스크톱 배너는 직접 확인)

**스택**
- Expo Router, react-native-reanimated, gesture-handler.
- 서드파티 UI 키트 없이 자체 컴포넌트를 쓴다(`mobile/src/ui/components/`). 아이콘은 `lucide-react-native`와 hugeicons다.
- 토큰은 데스크톱 `main.css`를 그대로 옮겼다(`mobile/src/theme/mobile-theme.ts:3-80`). 타입 스케일은 chatBody 17/24, rowTitle 16/21, code 15/21이다(`:259-334`).

**내비게이션**
- 루트 Stack에 pair·settings 계열 화면이 있다(`mobile/app/_layout.tsx:255-298`).
- 홈 탭은 `feed, bots, agents, usage, automations, activity`다. feed는 항상 첫째이고 나머지 순서는 사용자가 바꾼다(`mobile/src/home/tabs/home-tabs.ts:6-9`).
- 호스트별 경로는 `/h/[hostId]/session/[worktreeId]`, files, review, pr, source-control, new-workspace 등이다.

**에이전트 Chat**
- 세션 탭마다 `'terminal' | 'chat'` 중 하나이고 기본값은 terminal이다. 액션 시트의 "Switch to chat/terminal"로 바꾼다(`mobile/src/session/use-mobile-session-view-mode.ts:92,215`).
- 도구 행은 16px 글리프에 spinner / ✓ / ✕ 배지를 붙이고, 누르면 상세 시트가 열린다(`MobileNativeChatEventRow.tsx:25-32`).
- 승인 프롬프트는 composer 위 strip에 뜬다.
- composer는 첨부, 받아쓰기, 스킬, 대기열, steer를 지원한다.

**폰 터미널**
- xterm.js를 WebView 안에서 돌린다(`mobile/src/terminal/webview/TerminalWebView.tsx`).
- 키 막대: Esc, Tab, ⇧Tab, 방향키, latch 방식 Ctrl·Alt, Ctrl+C/D/Z/R 등 dock 키가 있다.
- 에이전트 smart key로 Stop / Yes / Always / No / Rewind / Queue가 있다(`MobileSessionSmartKeys.tsx:25-55`).
- 키 행 구성은 설정에서 바꾼다.

**폰 크기 맞춤과 복원**
- 데스크톱 쪽은 가장 최근에 조작한 폰의 viewport로 PTY 크기를 맞추고 `wasResizedToPhone`을 기록한다(`src/main/runtime/terminal/layout/mobile-terminal-activity.ts:84-106`, 직접 확인).
- 폰 쪽 표시 모드는 `auto | phone | desktop`이고, "Desktop width" 스위치가 있다.
- 폰 설정 "When you leave the app"에서 Phone size(유지) / 1분 / 5분 / 30분 뒤 복원을 고른다. 컴퓨터마다 따로 저장되고 기본값은 유지(`null`)다(`mobile/app/terminal-settings.tsx:33-53`, `src/shared/settings/default-global-settings.ts:285`).
- 마지막 폰이 구독을 끊을 때 타이머가 시작된다. 배너 깜빡임을 막는 유예가 250ms 있다.

**데스크톱 배너** (`R/components/terminal-pane/mobile-driver/MobileDriverOverlay.tsx:93-146`, 직접 확인)

| 상황 | 문구 | 버튼 | 비고 |
| --- | --- | --- | --- |
| 폰이 조작 중 | "Your phone is in control" | Take back / Take back all | 칩으로 접을 수 있음 |
| 폰이 떠났지만 크기 유지 중 | "Still sized for your phone" | Restore / Restore all | 접을 수 없음 |
| 다른 창이 크기를 잡고 있음 | "Sized for another window" | Fit here | `RemoteViewportHeldChip.tsx` |

- 코드 주석이 `docs/mobile-presence-lock.md`를 언급하지만 이 커밋에는 그 파일이 없다.

**페어링·오류**
- 데스크톱은 앱 설치 QR → 페어링 QR(2단계), LAN/relay 선택 순서다.
- 폰은 카메라 스캔 또는 붙여넣기 → "Pair with {server}?" 화면에서 지문(fingerprint)을 확인한다(`mobile/app/pair-confirm.tsx:194-245`).
- 연결 배너는 "Waiting for host…"와 Retry를 보여 준다. 연결 로그와 문제 해결 화면이 있다.
- 지금 보고 있는 워크스페이스의 푸시는 보내지 않는다(`_layout.tsx:96-120`).

---

## 5. 결론: krill에 대한 제안

### 가져올 만한 것

1. **Chat을 터미널 위 cover로 구현한다.** PTY 하나를 진실 원천으로 두고, 채팅은 그 위에 얹는 표현 계층으로 만든다. 전환할 때 입력 초안도 옮긴다. krill의 "세션마다 원시 터미널로 전환" 결정과 맞고, 메모리를 이중으로 들이지 않는다. 가려진 터미널의 GPU 자원을 줄이는 방식도 메모리 목표에 맞는다.
2. **에이전트 상태 글리프를 한 함수로 결정하고, 색 의미를 고정한다.** 읽지 않음은 파랑, 주의는 amber로 둔다. 자식 상태를 부모로 올리는 롤업과 "보이면 읽음" 정책도 함께 가져올 만하다.
3. **Take back / Restore 배너와 "떠날 때" 선택지.** 이미 확정한 krill 결정과 같다. 단, 배너 두 상태의 비대칭(조작 중은 접을 수 있고, 크기 유지는 접을 수 없음)과 "가장 최근 조작자 기준" 규칙은 따로 기록해 둘 만하다.
4. **⌘K 팔레트 하나로 워크스페이스·탭·설정·동작을 모두 찾는다.** 단축키는 플랫폼별 기본값, 충돌 그룹, 검색 키워드를 갖춘 정의 목록으로 관리한다. 한글 IME와 AltGr을 고려한 점도 참고할 만하다.
5. **"에이전트에게 보내기" 메뉴를 공통 패턴으로 쓴다.** diff 메모, 브라우저 주석, CI Fix가 같은 메뉴(실행 중인 에이전트 / 새 에이전트)를 공유한다.
6. **생성을 기다리지 않는 워크트리 흐름.** 만드는 동안 바로 첫 프롬프트를 받고, 단계별 체크리스트와 Retry를 보여 준다.
7. **UX 규칙 문서화.** 시간대별 피드백 표, 200ms 지연 로딩(원격 데몬 구조에 특히 유효), 조용한 Cancel, 과장하지 않는 문구.
8. **토큰 운영 규칙.** light/dark 쌍, `color-mix` 틴트, elevation 세 단계, 두 토큰만으로 만드는 테마 파생. 시각 디자인은 herdr-app을 따르더라도 이 운영 규칙은 그대로 쓸 수 있다.

### 피할 것

- **기능 범위가 지나치게 넓다.** bots, 펫, 칸반, 카드 스타일 3종, 투어, 기능 팁, star nag 등 레일과 상태 막대가 과밀하다. 사용자 한 명, 메모리 우선이라는 krill 기조와 맞지 않는다.
- **같은 정보가 여러 표면에 겹쳐 있다.** 오른쪽 사이드바 Checks, 전체 PR 페이지, 카드 hover가 PR 상태를 중복해서 보여 준다.
- **설정 옵션이 지나치게 많다.** 설정 20여 페이지, 위치를 바꿀 수 있는 activity bar 등. 기본값을 강하게 정하고 옵션을 줄이는 편이 맞다(추정).
- **주석이 가리키는 설계 문서가 저장소에 없다**(`docs/mobile-presence-lock.md`). 같은 실수를 막아야 한다.

### 사용자에게 물을 것

1. 상단 탭 pill, 셸 카드, 앱 레일 구조를 krill에 그대로 둘지, herdr-app 레이아웃을 우선할지.
2. 워크스페이스 상태(Todo / In progress / In review / Done)와 칸반 보드를 MVP에 넣을지.
3. Chat UI 기능 범위: 대기열·steer, 승인 dock, 턴 diff 묶음, 하위 에이전트 시트 중 MVP에 넣을 것.
4. 리뷰 메모 → 에이전트 흐름과 브라우저 주석을 MVP에 넣을지.
5. 모바일 홈 탭 구성(feed, agents, usage 등)과 smart key 목록.
6. 다국어 지원(orca는 10개 언어)을 할지, 한국어만 할지.
