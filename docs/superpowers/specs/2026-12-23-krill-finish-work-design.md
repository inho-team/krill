# krill 일 끝내기 설계(M1–M5)

- 날짜: 2026-12-23
- 상태: 초안(사용자 승인 전). M3–M5의 세부는 앞 묶음을 써 본 뒤 계획할 때 다시 확인한다
- 상위 문서: [장기 로드맵](2026-12-23-krill-roadmap.md)
- 근거: orca 참고 소스 `2bff2a6317e7`. 아래 `O/`는 그 저장소의 `src/`다. 응답 형식은 소스에서 읽은 것이며 실제 호출로는 확인하지 않았다

## 1. 공통 구조

```text
화면(apps/web) ──REST·WS(krill 형식)──► 서버(packages/server) ──► orca-client ──RPC──► orca
```

| 종류 | 통로 | 이유 |
| --- | --- | --- |
| 대화(답, 대기열) | 기존 WebSocket `agent.*` | 세션 fence를 `AgentRelay`가 들고 있다 |
| Git, 파일, PR | 기존 REST `/api/v1/hosts/:id/...` | 요청과 응답이 하나씩 짝을 이룬다 |
| 워크트리 | 새 REST `/api/v1/hosts/:id/worktrees` | 위와 같다. 목록 갱신은 기존 `tree.changed`를 쓴다 |

워크트리 id에는 `::`, `/`, 공백이 섞여 있다. 경로에 넣지 않고 쿼리나 본문으로 보낸다(`git-routes.ts`의 기존 규칙).

외부 포트(폰)는 같은 경로를 쓴다. 추가 잠금이 필요한 요청은 서버가 판단한다.

### 1.1 쓰기 요청의 결과

| 결과 | 화면 |
| --- | --- |
| 성공 | 새 상태를 다시 읽어 보인다 |
| orca가 거절 | 이유를 보이고 입력한 내용을 남긴다 |
| 보낸 뒤 연결이 끊김 | "됐는지 알 수 없어요"라고 알리고 상태를 다시 읽는다. 자동으로 다시 보내지 않는다 |

## 2. M1: 에이전트에게 답하기

### 2.1 질문

지금은 `mapAgentItem`이 질문의 글만 남기고 선택지를 버린다(`packages/orca-client/src/agent-items.ts`의 `case 'question'`).

orca의 질문 항목(`O/shared/agent-session/journal/agent-session-journal-types.ts`)은 두 모양이다.

- `questions`가 있으면 질문이 최대 4개인 묶음이다.
- 없으면 항목 자체가 질문 하나다. 질문 id는 `freeTextQuestionId`이고, 그것도 없으면 `q1`이다.

`orca-client`가 두 모양을 하나로 맞춘다.

```ts
export type AgentQuestion = {
  id: string
  header?: string
  text: string
  options: { id: string; label: string; description?: string; preview?: string }[]
  multi: boolean
  /** 있으면 직접 쓴 답도 받는다. */
  free?: { multiline: boolean; allowEmpty: boolean; initial?: string; placeholder?: string }
  skippable: boolean
}
export type AgentAnswer = { questionId: string; optionIds: string[]; other?: string }

// AgentItem에 더하는 칸
ask?: {
  questions: AgentQuestion[]
  state: 'pending' | 'resolved' | 'cancelled'
  answers?: AgentAnswer[]
}
```

**보내기.** `agentSession.respondToQuestion`에 `itemId`, `expectedRevision`, `answers`를 보낸다. 지문의 method는 `agentSession.respondTo:question`이다. 승인과 같은 규칙이다.

**오래된 기기.** `agent-session.question-answers.v1`이 없는 기기는 `answers`를 거절한다. 이때는 선택지 하나를 고른 단일 질문만 `optionId`로 보낸다. 나머지는 "이 기기의 orca를 업데이트해야 답할 수 있어요"라고 알린다. 옛 묶음 표기는 옮겨 만들지 않는다.

**화면 규칙**

- 단일 질문이고 하나만 고르며 직접 쓰는 칸이 없으면 선택지를 누르는 즉시 보낸다.
- 그 밖에는 `답 보내기` 단추를 둔다. `skippable`이 아닌 질문에 모두 답해야 켜진다.
- 보내는 동안 단추를 끈다. 구독으로 `resolved`가 오면 고른 답을 보인다. 응답만 보고 답한 것으로 표시하지 않는다.
- 다른 화면에서 먼저 답했으면 그 답을 보인다. `revision`이 달라 거절되면 새 상태로 다시 그린다.
- 직접 쓰는 칸에서 한글 조합 중의 Enter는 무시한다. 답은 UTF-8로 64KB까지다.
- 폰의 선택지는 높이 44px 이상으로 세로로 놓는다.

### 2.2 대기열

지금 krill은 `delivery` 없이 보내므로 기기가 메시지를 바로 받는다. `agent-session.queued-messages.v2`가 있는 기기에서는 `delivery: 'queue-if-active'`로 보내 하던 일이 끝난 뒤 전달하게 할 수 있다.

```ts
export type QueuedMessage = {
  id: string
  text: string
  /** 첨부 이름. 참조 자체는 서버만 안다. */
  files?: string[]
  /** 내용의 지문. 고칠 때 함께 보내 그 사이의 변경을 덮어쓰지 않는다. */
  version: string
  state: 'waiting' | 'returned'
  held: boolean
  editable: boolean
}
```

- 일하는 중에 보내는 기본 동작은 **대기열**로 한다. 카드의 `지금 보내기`가 `agentSession.queuedMessageSend`를 부른다.
- 대기 중인 카드는 입력창 위에 보인다. 카드마다 `고치기`, `지금 보내기`, `빼기`를 둔다.
- 고치기는 `agentSession.queuedMessageUpdate`를 쓰고 `expectedBodyFingerprint`로 그 사이의 변경을 막는다. 지문 계산은 orca 번들의 함수를 쓴다. `agent-session.queued-message-edit.v1`이 없으면 단추를 숨긴다.
- `queuedMessages`는 전체 목록으로 온다. 칸이 없으면 바뀌지 않은 것이고, `null`이나 빈 배열이면 비운다.
- 정지하면 대기열도 멈출 수 있다(`queuePause`). `agentSession.queuedMessagesResume`을 부르는 `이어 보내기`를 보인다.
- 카드가 이미 전달돼 빼지 못했으면 그대로 알린다. 뺐다고 표시하지 않는다.

기능이 없는 기기는 지금처럼 바로 보낸다.

## 3. M2: 워크트리

### 3.1 만들기

`createWorktree`는 이미 있다(`packages/orca-client/src/worktree-create.ts`). 화면과 REST를 붙인다.

```ts
// POST /api/v1/hosts/:id/worktrees
{ requestId: string; repoId: string; name: string; baseBranch: string; replay?: boolean }
// 201
{ worktreeId: string; branch: string; setupSkipped: boolean; baseChanged: boolean }
```

- 저장소 줄의 `+`로 연다. 칸은 이름과 기준 브랜치다.
- 기준의 기본값은 `repo.baseRefDefault`의 `defaultBaseRef`다. `null`이면 사용자가 고를 때까지 만들기를 끈다. 목록은 `repo.searchRefs`로 찾는다.
- `requestId`는 화면이 만든다. 응답을 잃으면 같은 id와 `replay: true`로 확인만 한다. orca는 이 기록을 20분 동안 갖고 있다.
- 만든 뒤 그 워크트리를 고르고 새 에이전트 탭을 연다. 첫 메시지는 사용자가 보낸다.
- 준비 스크립트를 건너뛰었거나 기준이 바뀌었으면 알린다.

### 3.2 지우기

지우기는 두 단계다. 서버가 먼저 상태를 읽어 보여 주고, 확인한 상태와 같을 때만 지운다.

```ts
// GET /api/v1/hosts/:id/worktrees/removal?worktree=...
export type RemovalCheck = {
  name: string
  branch: string
  changes: number          // 커밋하지 않은 파일
  unpushed: number | null  // 업스트림이 없으면 null
  localOnly: { count: number; samples: string[]; complete: boolean } | null // .env 등. 확인 못 하면 null
  sessions: number         // 열린 에이전트 세션
  terminals: number        // 열린 터미널
  token: string            // 위 상태와 HEAD를 묶은 값
}
// POST /api/v1/hosts/:id/worktrees/remove
{ worktree: string; token: string; deleteBranch: boolean; force: boolean }
```

규칙은 다음과 같다.

- **본 워크트리는 지울 수 없다.** 화면은 메뉴를 숨기고 서버도 `isMain`을 확인해 거절한다.
- 변경, 푸시하지 않은 커밋, 이 폴더에만 있는 파일, 확인하지 못한 항목이 하나라도 있으면 `force`가 필요하다. 화면은 잃을 것을 적고 워크트리 이름을 입력받는다.
- 지울 때 서버가 상태를 다시 읽는다. `token`이 다르면 409를 주고 새 상태를 보인다.
- 폰에서 `force`를 쓰려면 추가 잠금을 풀어야 한다.
- 브랜치 지우기는 기본으로 끈다.
- 터미널을 멈추지 못했다는 이유로 orca가 거절하면 그대로 보인다. `allowUnverifiedPtyStop`과 `allowFailedArchiveHook`은 보내지 않는다.
- `waitForBackgroundRemoval: true`로 결과를 기다린다. 응답의 `removed`가 `true`일 때만 지웠다고 알린다. `removing: true`면 "지우는 중"으로 둔다.
- `branchDeleteOutcome`이 `preserved`면 브랜치가 남았다고 알린다.

## 4. M3: 검토와 PR

### 4.1 브랜치 비교

- `git.branchCompare`로 기준 브랜치와 달라진 파일을 받고, 파일을 열 때 `git.branchDiff`를 부른다. `mergeBase`와 `headOid`는 비교 응답의 값을 그대로 넘긴다.
- 기준 브랜치의 기본값은 열린 PR의 대상, 그다음 `repo.baseRefDefault`다.
- `summary.status`가 `ready`가 아니면 이유를 보인다. 빈 목록으로 보이지 않는다.
- 비교에는 커밋한 내용만 들어간다. 커밋하지 않은 변경이 있으면 개수를 함께 보인다.
- 지금의 `diffLines`는 줄 번호가 없고, 큰 파일은 전체를 지우고 더한 것으로 보인다. 양쪽 줄 번호를 담고, 바뀐 곳 주변만 보이도록 바꾼다.

### 4.2 줄 메모

메모는 krill 서버의 SQLite에 둔다. 맥에서 단 메모를 폰에서 보낼 수 있어야 하기 때문이다.

```ts
export type ReviewNote = {
  id: string
  hostId: string
  worktreeId: string
  path: string
  side: 'old' | 'new'
  startLine: number
  endLine: number
  /** 메모를 달 때의 코드. 줄이 밀렸는지 확인하는 데 쓴다. */
  excerpt: string
  headOid: string | null
  text: string
  state: 'draft' | 'sent'
  createdAt: number
}
```

- 줄 번호를 누르거나 끌어 범위를 고르고 메모를 쓴다. 폰에서는 줄을 길게 누른다.
- `에이전트에게 보내기`는 그 워크트리의 열린 세션과 새 에이전트 중에서 고르게 한다. 보내는 글은 경로, 줄, 코드 조각, 메모를 담고 화면에 미리 보인다.
- 보내기가 받아들여진 뒤에만 `sent`로 바꾼다. 결과를 모르면 `draft`로 두고 알린다.
- 지금 코드와 `excerpt`가 다르면 "줄이 바뀌었어요"라고 표시한다. 줄 번호를 짐작해 옮기지 않는다.
- 워크트리를 지우면 그 메모도 지운다.

### 4.3 변경 버리기

- 파일마다, 그리고 고른 파일을 한꺼번에 버린다. `git.bulkDiscard`에 스테이지한 파일은 `stagedPaths`로도 넘긴다.
- 확인 창에 파일 이름을 적는다. 추적하지 않는 파일은 디스크에서 사라진다고 따로 적는다.
- 충돌 중인 파일은 버리기 대상에서 뺀다.

### 4.4 PR

`hostedReview.getCreationEligibility`의 `blockedReason`에 따라 다음 동작을 보인다.

| `blockedReason` | 단추 |
| --- | --- |
| `null`이고 `canCreate` | `PR 만들기` |
| `dirty` | `먼저 커밋` |
| `no_upstream`, `needs_push` | `Push하고 PR 만들기` |
| `needs_sync` | `먼저 Pull` |
| `existing_review` | `PR #n 열기` |
| `auth_required` | 꺼짐. "그 컴퓨터에서 `gh auth login`을 해 주세요" |
| 그 밖의 값 | 꺼짐. 이유를 보인다 |

- 제목과 본문은 응답의 `title`, `body`로 채우고 고칠 수 있게 한다. 초안 여부를 고른다.
- `provider`가 `github`가 아니면 단추를 끄고 이유를 보인다.
- PR 만들기는 외부에 공개되는 동작이다. 대상 저장소와 기준 브랜치를 확인 창에 보인다.
- 결과 코드가 `unknown_completion`이나 `timeout`이면 다시 만들지 않는다. `hostedReview.forBranch`로 만들어졌는지 확인한다.

### 4.5 CI

- PR이 있으면 Git 패널 위에 번호, 상태, 검사 요약을 보인다. 검사 목록은 `github.prChecks`로 읽는다.
- 패널이 보이는 동안만 60초마다 새로 읽는다. 모든 검사가 끝나면 멈춘다. 직접 새로 고칠 수 있다.
- 실패한 검사는 `github.prCheckDetails`로 요약과 주석을 보인다. `에이전트에게 맡기기`는 4.2의 보내기 창을 쓴다.
- 검사 출력은 외부에서 온 글이다. 보내는 글에서 자료라고 밝히고 구분해 넣으며, 사용자가 확인한 뒤에만 보낸다.
- `다시 실행`은 `github.rerunPRChecks`에 `failedOnly: true`로 보낸다.
- `notLatestCommitSha`가 있는 결과는 옛 커밋의 결과라고 표시한다.

## 5. M4: 고치기와 충돌

### 5.1 편집

- 읽기 화면에서 `고치기`를 눌러 편집을 시작한다. 바이너리이거나 앞부분만 읽은 파일(`truncated`)은 편집할 수 없다.
- 저장은 `files.writeIfUnchanged`만 쓴다. `expectedSignature`는 처음 읽은 글로 계산하고, 서명 함수는 orca의 `getDiskBaselineSignature`를 가져온다. `requireLosslessUtf8: true`를 붙인다.
- `files.write.disk-precondition.v1`과 `files.write.identical-noop.v1`이 모두 없는 기기에서는 편집을 끈다. 조건 없는 `files.write`로 대신하지 않는다.
- `diskConflict`가 오면 저장하지 않은 것이다. `changed`면 내 글과 디스크의 글을 나란히 보이고 `다시 불러오기`와 `내 글로 저장` 중에 고르게 한다. `내 글로 저장`도 새 서명으로 조건부 쓰기를 한다.
- 저장하지 않은 글이 있으면 탭에 점을 찍고 닫을 때 묻는다. 자동 저장은 하지 않는다.
- 편집기는 파일을 고칠 때만 동적으로 불러온다. CodeMirror 6을 권고한다.

`files.ts`의 주석에는 쓰기 RPC가 실행 호스트 id를 요구한다고 적혀 있다. 참고 소스에서는 `expectedExecutionHostId`가 선택 값이다. M4 첫 작업에서 실제로 확인하고 주석을 고친다.

### 5.2 파일 만들기, 이름 바꾸기, 지우기

- `files.createFile`, `files.rename`, `files.delete`를 파일 줄의 메뉴에 붙인다.
- 폴더를 지울 때는 이름을 적어 확인받고 `recursive: true`를 보낸다.
- 경로는 워크트리 기준 상대 경로만 받는다. 서버는 절대 경로와 `..`을 거절한다.

### 5.3 찾기

- ⌘P는 `files.searchPaths`에 `mode: 'quick-open'`을 보낸다. 한 번에 32개까지다.
- ⌘⇧F는 `files.search`를 쓴다. 대소문자, 단어, 정규식을 고른다. `truncated`면 결과가 더 있다고 알린다.
- 새 글자를 치면 이전 요청의 결과를 버린다. 결과를 누르면 그 줄로 간다.

### 5.4 충돌

- `git.status`의 `operation`과 충돌 파일로 배너를 띄운다. 지금의 "orca에서 해결하세요"를 바꾼다.
- 파일을 5.1의 편집기로 고치고 `해결함`을 누르면 `git.resolveConflict`에 `mark_resolved`를 보낸다. 한쪽이 지운 파일은 `keep_file`이나 `keep_deletion`을 고른다.
- 충돌 표시(`<<<<<<<`)가 남아 있으면 `해결함`을 누를 때 한 번 더 묻는다.
- 모두 풀면 이어 할 수 있다. merge는 `git.completeMerge`, rebase는 `git.continueRebase`, cherry-pick과 revert는 `git.sequencerContinue`다.
- `그만두기`는 `git.abortMerge`, `git.abortRebase`, `git.sequencerAbort`를 쓰고 확인을 받는다. 화면이 본 작업과 같을 때만 그만두도록 `expectedRunIdentity`를 넘긴다.
- `에이전트에게 맡기기`를 함께 둔다.

## 6. M5: 빠른 이동

- ⌘K는 연결된 모든 기기의 워크트리, 열린 탭, 에이전트 세션, 티켓, 동작을 한 목록에서 찾는다. 이미 화면이 가진 자료만 쓰고 새 요청을 보내지 않는다.
- 동작은 한 목록에 정의한다. 메뉴, ⌘K, 단축키가 같은 정의를 쓴다.

```ts
export type Command = {
  id: string
  title: MessageKey
  keywords: string[]
  keys?: { mac: string; other: string }
  enabled(s: KrillState): boolean
  run(store: KrillStore): void
}
```

- 터미널에 초점이 있을 때 Ctrl 조합은 터미널로 보낸다. 앱 단축키는 맥에서 ⌘, Windows에서 Ctrl+Shift 조합을 쓴다.
- 한글 자판에서도 동작하도록 글자가 아니라 `code`로 비교한다. 조합 중에는 처리하지 않는다.
- 폰에서는 헤더의 검색 단추로 같은 목록을 전체 화면으로 연다.
- 단축키를 바꾸는 화면은 만들지 않는다. 필요하면 나중에 정한다.

## 7. 검증

| 층 | 확인하는 것 |
| --- | --- |
| `orca-client` 단위 시험 | orca 응답 번역, 모르는 모양을 오류로 올리는지 |
| 적합성 시험 | 실제 메서드의 매개변수와 응답. 시험용 저장소만 쓴다 |
| `server` 시험 | 권한, 상태 재확인, 결과를 모를 때 다시 보내지 않는지 |
| `web` 시험 | 조합 중 입력, 중복 누름, 끊긴 동안의 단추 |
| Playwright | 390, 820, 1440 폭의 전체 흐름 |
| 설치본 | 로드맵 1절의 시나리오 |

PR 적합성 시험에는 GitHub에 올린 시험 저장소가 필요하다. 실제 저장소로 시험하지 않는다. 시험 저장소를 만드는 일은 M3 시작 전에 사용자에게 확인받는다.
