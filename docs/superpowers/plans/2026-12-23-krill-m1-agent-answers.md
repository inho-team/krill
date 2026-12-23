# krill M1(에이전트에게 답하기) 구현 계획

**Goal:** 맥 창과 폰에서 에이전트의 질문에 답하고, 일하는 중에 보낸 말을 대기열에서 다룬다.

**Architecture:** `orca-client`가 질문과 대기열을 krill 형식으로 번역한다. 서버는 기존 `agent.*` WebSocket에 메시지를 더한다. 화면은 질문 카드와 대기열 카드를 그린다.

**Tech Stack:** TypeScript, zod, React 19, vitest, Testing Library, Playwright

**Spec:** [일 끝내기 설계](../specs/2026-12-23-krill-finish-work-design.md) 1, 2, 7절

## 시작 조건

- [x] 로드맵 M0의 `feat/engine-icons`가 `main`에 병합됐다. 이 계획이 고치는 `Composer.tsx`, `AgentItems.tsx`, `AgentPane.tsx`, `store.ts`, `ws.ts`, `agent-session.ts`를 그 브랜치도 고친다.
- [x] `origin/main`에서 새 브랜치와 별도 워크트리를 만들었다.

## 지킬 것

- orca 형식은 `packages/orca-client` 밖으로 내보내지 않는다.
- 문구는 `ko.ts`와 `en.ts`에 모두 둔다. 코드 주석은 한국어로 쓴다.
- 커밋 전에 `pnpm check`를 통과한다. 커밋 형식은 `영역(범위): 한국어 요약`이다.
- 실제 세션 시험은 시험용 워크트리에서만 한다.

## 먼저 볼 위험

1. 폰과 맥에서 동시에 답함: 한쪽만 받아들여지고 다른 쪽은 그 답을 보여야 한다. → Task 2, 3
2. 한글 조합 중 Enter: 답이 보내지지 않아야 한다. → Task 3
3. 답을 보낸 직후 연결이 끊김: 답한 것으로 표시하거나 다시 보내지 않아야 한다. → Task 3
4. 대기열 칸이 없는 프레임: 카드가 사라지지 않아야 한다. → Task 4

## 순서와 PR

| PR | Task | 의존 |
| --- | --- | --- |
| M1-1 질문에 답하기 | 1, 2, 3 | M0 |
| M1-2 대기열 | 4, 5 | M1-1(같은 파일을 고친다) |
| 확인과 기록 | 6 | M1-1, M1-2 |

---

> 구현하며 달라진 점과 확인하지 못한 것은 [결과 문서](../../analysis/43-m1-agent-answers.md)에 있다.

### Task 1: 질문 번역과 응답 호출

**Files:** Modify `packages/protocol/src/agent.ts`, `packages/orca-client/src/{agent-items,agent-session,index}.ts`, `packages/orca-client/test/{agent-items,agent-session}.test.ts` · Create `packages/orca-client/conformance/question.conformance.test.ts`

**Interfaces (Produces):**

```ts
// protocol: AgentQuestion, AgentAnswer, AgentItem.ask는 설계 2.1절의 모양 그대로
export const AgentAnswer = z
  .object({
    questionId: z.string().min(1).max(1024),
    optionIds: z.array(z.string().min(1).max(1024)).max(64),
    other: z.string().max(64 * 1024).optional(),
  })
  .strict()

// orca-client
export async function respondQuestion(
  conn: OrcaConnection,
  sessionId: string,
  fence: number,
  a: { itemId: string; revision: number; answers: AgentAnswer[] },
  how: { structured: boolean },   // 기기에 agent-session.question-answers.v1이 있는가
): Promise<void>
export class AnswerUnsupported extends Error {}
```

- [x] **Step 1: 실패하는 시험**
  - `묶음 질문을 옮긴다`: 질문 두 개, `multiSelect`, `header`, 선택지의 `description`과 `preview`가 남는다
  - `단일 질문의 id는 freeTextQuestionId이고, 없으면 q1이다`
  - `freeTextQuestionId가 있을 때만 free가 있다`
  - `resolution.state`의 `pending`, `resolved`, `cancelled`를 옮긴다
  - `모르는 resolution.state는 메서드 이름을 담은 오류다`
  - `questions가 배열이 아니면 오류다`
  - `respondQuestion`은 method `agentSession.respondToQuestion`, 지문 method `agentSession.respondTo:question`, 칸 `itemId`, `expectedRevision`, `answers`로 보낸다
  - `structured가 false이고 선택지 하나면 optionId로 보낸다`
  - `structured가 false이고 여러 답이거나 직접 쓴 답이면 요청하지 않고 AnswerUnsupported다`

```ts
test('단일 질문의 id는 freeTextQuestionId이고, 없으면 q1이다', () => {
  const item = (extra: object) =>
    mapAgentItem({
      itemId: 'i', revision: 1,
      body: { kind: 'question', question: '무엇?', options: [], resolution: { state: 'pending' }, ...extra },
    })
  expect(item({}).ask!.questions[0]!.id).toBe('q1')
  expect(item({ freeTextQuestionId: 'f' }).ask!.questions[0]!.id).toBe('f')
})
```

- [x] **Step 2:** `pnpm --filter @krill/orca-client test agent-items agent-session` 실행. 새 시험만 실패하는지 본다
- [x] **Step 3: 구현.** 기존 `mutate`를 쓴다. `text`는 지금처럼 남겨 CLI와 목록이 그대로 동작하게 한다
- [x] **Step 4: 적합성 시험.** 시험 워크트리에서 Claude 세션에 "AskUserQuestion으로 A와 B 중 하나를 물어보라"고 보내고, 온 질문에 답해 다음 답변까지 확인한다. 질문이 오지 않으면 건너뛰지 말고 실패로 둔다. Codex 세션으로도 돌려 결과를 따로 적는다
- [x] **Step 5:** `pnpm check`, 커밋 `feat(orca-client): 에이전트 질문의 선택지를 읽고 답을 보내기`

### Task 2: 서버 메시지

**Files:** Modify `packages/protocol/src/agent.ts`, `packages/server/src/{ws,orca-deps}.ts`, `packages/server/test/{ws-agent.test.ts,fake-orca.ts}`

**Interfaces (Produces):**

```ts
// 화면 → 서버
z.object({
  v: z.literal(1), type: z.literal('agent.answer'), reqId: z.string(), ...S,
  itemId: z.string(), revision: z.number().int(),
  answers: z.array(AgentAnswer).min(1).max(4),
}).strict()
// 서버 → 화면. 실패는 기존 오류 메시지를 같은 reqId로 보낸다
| { v: 1; type: 'agent.answered'; reqId: string }
```

- [x] **Step 1: 실패하는 시험**
  - `agent.answer는 relay의 fence로 respondQuestion을 부른다`
  - `기기 capability에 따라 structured를 정한다`
  - `orca가 거절하면 같은 reqId로 오류를 받는다`
  - `연결이 끊긴 요청을 다시 보내지 않는다`: 가짜 orca의 호출 수가 1이다
- [x] **Step 2:** `pnpm --filter @krill/server test ws-agent` 실행. 새 시험만 실패하는지 본다
- [x] **Step 3: 구현.** `ws.ts`의 `agent.approve` 옆에 둔다. capability는 `opts.hosts.capabilities(a.hostId)`로 읽는다
- [x] **Step 4:** 같은 시험 통과
- [x] **Step 5:** `pnpm check`, 커밋 `feat(server): 화면의 답을 기기에 전하기`

### Task 3: 질문 카드

**Files:** Create `apps/web/src/agent/QuestionCard.tsx`, `apps/web/test/question-card.test.tsx` · Modify `apps/web/src/agent/{AgentItems,AgentPane}.tsx`, `apps/web/src/api/{store,mock-chat}.ts`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/e2e/agent-mock.spec.ts`

**Interfaces (Produces):**

```ts
export function QuestionCard(p: {
  item: AgentItem
  ask: NonNullable<AgentItem['ask']>
  mobile: boolean
  offline: boolean
  onAnswer(itemId: string, revision: number, answers: AgentAnswer[]): Promise<void>
}): ReactNode
// store
answer(tabId: string, itemId: string, revision: number, answers: AgentAnswer[]): Promise<void>
```

| 문구 | 한국어 | 영어 |
| --- | --- | --- |
| 보내기 | 답 보내기 | Send answer |
| 직접 쓰기 | 직접 쓰기 | Type your own |
| 여러 개 | 여러 개 고를 수 있어요 | Choose any that apply |
| 취소됨 | 답하기 전에 끝난 질문이에요 | This question closed before it was answered |
| 결과 모름 | 답이 전달됐는지 알 수 없어요. 대화를 확인해 주세요 | We can't tell if your answer arrived. Check the chat |
| 오래된 기기 | 이 기기의 orca를 업데이트해야 답할 수 있어요 | Update orca on this device to answer |

- [x] **Step 1: 실패하는 시험**
  - `하나만 고르는 단일 질문은 누르면 바로 한 번 보낸다`: 두 번 눌러도 호출은 1회다
  - `묶음 질문은 모두 답해야 보내기가 켜진다`, `skippable은 비워도 된다`
  - `여러 개를 고르고 직접 쓴 답을 함께 보낸다`
  - `조합 중 Enter로 보내지 않는다`
  - `보낸 뒤에도 resolved가 오기 전에는 답한 것으로 보이지 않는다`
  - `실패하면 고른 답이 남고 다시 보낼 수 있다`
  - `revision이 바뀌면 새 질문으로 그린다`
  - `resolved면 고른 선택지의 이름을 보인다`, `cancelled면 단추가 없다`
  - `연결이 끊기면 단추가 꺼진다`
- [x] **Step 2:** `pnpm --filter @krill/web test question-card` 실행. 모듈이 없어 실패하는지 본다
- [x] **Step 3: 구현.** 선택지는 실제 `radio`와 `checkbox`로 만든다. 모양은 `ApprovalCard`의 색과 여백을 쓴다. `preview`는 고정폭 글로만 보이고 HTML로 해석하지 않는다. 폰의 선택지는 44px 이상으로 세로로 놓는다
- [x] **Step 4:** 모의 자료에 단일, 묶음, 직접 쓰기 질문을 넣고 390과 1440 폭의 화면 시험을 더한다. `pnpm --filter @krill/web e2e agent-mock.spec.ts` 통과
- [x] **Step 5:** `pnpm check`, 커밋 `feat(web): 에이전트의 질문에 답하기`

### Task 4: 대기열 번역과 서버

**Files:** Create `packages/orca-client/src/agent-queue.ts`, `packages/orca-client/test/agent-queue.test.ts`, `packages/orca-client/conformance/queue.conformance.test.ts` · Modify `packages/protocol/src/agent.ts`, `packages/orca-client/src/{agent-session,index}.ts`, `packages/server/src/{agent-relay,ws,orca-deps}.ts`, `packages/server/test/{agent-relay,ws-agent}.test.ts`

**Interfaces (Produces):**

```ts
export type AgentQueue = { messages: QueuedMessage[]; paused: boolean }   // QueuedMessage는 설계 2.2절
/** 프레임에 칸이 없으면 undefined(바뀌지 않음). null과 []는 빈 대기열이다. */
export function parseQueue(frame: Record<string, unknown>): AgentQueue | undefined

// sendAgentMessage의 마지막 인자
how?: { queue: boolean }   // true면 delivery: 'queue-if-active'

// 화면 → 서버: agent.queue
{ op: 'send' | 'remove'; messageId: string } | { op: 'edit'; messageId: string; text: string } | { op: 'resume' }
// 서버 → 화면: agent.snapshot과 agent.items에 queue?: AgentQueue
```

- [x] **Step 1: 실제 형식 확인.** 적합성 시험을 먼저 쓴다. 오래 도는 일을 시킨 뒤 `delivery: 'queue-if-active'`로 보내고, 카드가 온 것, 고친 것, 뺀 것, 일이 끝난 뒤 전달된 것을 확인한다. 결과를 이 계획에 적는다. 아래를 함께 확인한다
  - krill이 밝히는 client capability만으로 `queuedMessages`가 오는가
  - 정지했을 때 `queuePause`가 어떻게 오는가
  - `delivery`가 있을 때 응답 `value`가 어떻게 다른가
- [x] **Step 2: 실패하는 시험**
  - `칸이 없으면 undefined, null이면 빈 대기열이다`
  - `held는 카드의 paused나 pausedReason이 있을 때 참이다`
  - `기기에 queued-messages.v2가 있을 때만 delivery를 붙인다`
  - `relay는 칸이 없는 프레임에서 대기열을 유지하고, 새로 붙은 화면에 지금 대기열을 보낸다`
  - `빼기 응답이 dispatched면 뺐다고 하지 않는다`
- [x] **Step 3: 구현.** 고치기는 카드 본문의 지문을 `expectedBodyFingerprint`로 보낸다. 지문 함수는 orca 번들에서 내보내고 `NOTICE.md`에 적는다
- [x] **Step 4:** `pnpm --filter @krill/orca-client test agent-queue`, `pnpm --filter @krill/server test agent-relay ws-agent` 통과
- [x] **Step 5:** `pnpm check`, 커밋 `feat(agent): 일하는 중에 보낸 말을 대기열에 두기`

`/clear`와 `krill` 명령으로 보내는 메시지는 지금 동작을 유지한다. 대기열은 화면에서 보낸 말에만 쓴다.

### Task 5: 대기열 카드

**Files:** Create `apps/web/src/agent/QueueList.tsx`, `apps/web/test/queue-list.test.tsx` · Modify `apps/web/src/agent/{AgentPane,Composer}.tsx`, `apps/web/src/api/{store,mock-chat}.ts`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/e2e/agent-mock.spec.ts`

- [x] **Step 1: 실패하는 시험**
  - `카드가 보낸 순서대로 입력창 위에 보인다`
  - `빼기는 목록에서 사라질 때까지 기다린다`
  - `고치기를 취소하면 원래 글이 남는다`
  - `그 사이 전달된 카드를 고치면 쓴 글을 입력창으로 옮긴다`
  - `멈춘 대기열에 이어 보내기가 보인다`
  - `일하는 중에도 글이 있으면 보내기 단추가 정지 단추와 함께 보인다`
- [x] **Step 2:** `pnpm --filter @krill/web test queue-list` 실행. 모듈이 없어 실패하는지 본다
- [x] **Step 3: 구현.** 카드가 셋을 넘으면 접고 개수를 보인다. 폰의 카드 동작은 메뉴 하나로 모은다
- [x] **Step 4:** `pnpm --filter @krill/web e2e agent-mock.spec.ts composer-mock.spec.ts` 통과. `composer-mock.spec.ts`는 M0에서 들어온다
- [x] **Step 5:** `pnpm check`, 커밋 `feat(web): 대기 중인 메시지를 고치고 빼기`

### Task 6: 설치본 확인과 기록

**Files:** Create `docs/analysis/43-m1-agent-answers.md` · Modify `docs/analysis/README.md`, 로드맵 9절

- [ ] macOS와 Windows 기기에서 질문과 대기열 적합성 시험을 돌린다. 파일서버에서 Claude나 Codex 로그인이 안 돼 있으면 미확인으로 적는다
- [ ] 설치본에서 실제 Claude 세션의 질문에 맥 창으로 한 번, iOS 시뮬레이터로 한 번, Android 에뮬레이터로 한 번 답한다
- [x] 같은 질문을 두 화면에 띄우고 한쪽에서 답한다. 다른 쪽이 그 답을 보이는지 확인한다
- [x] 답을 보내는 순간 네트워크를 끊고, 다시 붙은 뒤 상태가 맞는지 확인한다
- [x] 일하는 중에 두 개를 보내 하나를 고치고 하나를 뺀다. 고친 것만 전달되는지 확인한다
- [ ] 결과와 한계를 기록하고 사용자에게 써 보기를 요청한다
