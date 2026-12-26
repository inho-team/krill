# krill M1 (answering agents) implementation plan

**Goal:** Answer an agent's questions from the Mac window and the phone, and handle messages sent during work in a queue.

**Architecture:** `orca-client` translates questions and queues into krill formats. The server adds messages to the existing `agent.*` WebSocket. The screen draws question cards and queue cards.

**Tech Stack:** TypeScript, zod, React 19, vitest, Testing Library, Playwright

**Spec:** [finish-work design](../specs/2026-12-23-krill-finish-work-design.md) sections 1, 2, 7

## Start conditions

- [x] `feat/engine-icons` of roadmap M0 has been merged into `main`. That branch also changes `Composer.tsx`, `AgentItems.tsx`, `AgentPane.tsx`, `store.ts`, `ws.ts` and `agent-session.ts`, which this plan changes.
- [x] A new branch and a separate worktree were made from `origin/main`.

## Rules to keep

- orca formats do not leave `packages/orca-client`.
- Texts go in both `ko.ts` and `en.ts`. Code comments are written in Korean.
- `pnpm check` passes before committing. The commit format is `area(scope): Korean summary`.
- Tests with real sessions are done only in test worktrees.

## Risks to look at first

1. Answering on the phone and the Mac at the same time: only one side must be accepted and the other must show that answer. → Tasks 2, 3
2. Enter during Hangul composition: the answer must not be sent. → Task 3
3. The connection drops right after sending an answer: it must not be marked as answered or sent again. → Task 3
4. A frame without the queue field: cards must not disappear. → Task 4

## Order and PRs

| PR | Task | Depends on |
| --- | --- | --- |
| M1-1 Answering questions | 1, 2, 3 | M0 |
| M1-2 Queue | 4, 5 | M1-1 (changes the same files) |
| Check and record | 6 | M1-1, M1-2 |

---

> What changed while implementing and what could not be checked are in the [result document](../../analysis/43-m1-agent-answers.md).

### Task 1: Translating questions and the answer call

**Files:** Modify `packages/protocol/src/agent.ts`, `packages/orca-client/src/{agent-items,agent-session,index}.ts`, `packages/orca-client/test/{agent-items,agent-session}.test.ts` · Create `packages/orca-client/conformance/question.conformance.test.ts`

**Interfaces (Produces):**

```ts
// protocol: AgentQuestion, AgentAnswer and AgentItem.ask have exactly the shape of design section 2.1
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
  how: { structured: boolean },   // whether the device has agent-session.question-answers.v1
): Promise<void>
export class AnswerUnsupported extends Error {}
```

- [x] **Step 1: Failing tests**
  - `carries over grouped questions`: two questions, `multiSelect`, `header`, and `description` and `preview` of the options remain
  - `the id of a single question is freeTextQuestionId, and q1 if there is none`
  - `free exists only when there is freeTextQuestionId`
  - carries over `pending`, `resolved` and `cancelled` of `resolution.state`
  - `an unknown resolution.state is an error holding the method name`
  - `it is an error if questions is not an array`
  - `respondQuestion` sends with method `agentSession.respondToQuestion`, fingerprint method `agentSession.respondTo:question` and the fields `itemId`, `expectedRevision` and `answers`
  - `with structured false and one option, sends it as optionId`
  - `with structured false and several answers or a typed answer, makes no request and is AnswerUnsupported`

```ts
test('the id of a single question is freeTextQuestionId, and q1 if there is none', () => {
  const item = (extra: object) =>
    mapAgentItem({
      itemId: 'i', revision: 1,
      body: { kind: 'question', question: 'What?', options: [], resolution: { state: 'pending' }, ...extra },
    })
  expect(item({}).ask!.questions[0]!.id).toBe('q1')
  expect(item({ freeTextQuestionId: 'f' }).ask!.questions[0]!.id).toBe('f')
})
```

- [x] **Step 2:** Run `pnpm --filter @krill/orca-client test agent-items agent-session`. See that only the new tests fail
- [x] **Step 3: Implement.** Uses the existing `mutate`. `text` stays as now so that the CLI and lists work unchanged
- [x] **Step 4: Conformance test.** In a test worktree, send a Claude session "use AskUserQuestion to ask for one of A and B", answer the question that comes and check up to the next reply. If no question comes, do not skip but leave it as a failure. Also run it with a Codex session and write the result separately
- [x] **Step 5:** `pnpm check`, commit `feat(orca-client): read the options of agent questions and send answers`

### Task 2: Server messages

**Files:** Modify `packages/protocol/src/agent.ts`, `packages/server/src/{ws,orca-deps}.ts`, `packages/server/test/{ws-agent.test.ts,fake-orca.ts}`

**Interfaces (Produces):**

```ts
// screen → server
z.object({
  v: z.literal(1), type: z.literal('agent.answer'), reqId: z.string(), ...S,
  itemId: z.string(), revision: z.number().int(),
  answers: z.array(AgentAnswer).min(1).max(4),
}).strict()
// server → screen. A failure sends the existing error message with the same reqId
| { v: 1; type: 'agent.answered'; reqId: string }
```

- [x] **Step 1: Failing tests**
  - `agent.answer calls respondQuestion with the relay's fence`
  - `decides structured by the device's capability`
  - `gets an error with the same reqId if orca refuses`
  - `does not send a request again after its connection dropped`: the fake orca is called 1 time
- [x] **Step 2:** Run `pnpm --filter @krill/server test ws-agent`. See that only the new tests fail
- [x] **Step 3: Implement.** Put it beside `agent.approve` in `ws.ts`. The capability is read with `opts.hosts.capabilities(a.hostId)`
- [x] **Step 4:** The same tests pass
- [x] **Step 5:** `pnpm check`, commit `feat(server): pass answers from the screen to the device`

### Task 3: Question card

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

| Text | Korean | English |
| --- | --- | --- |
| Send | 답 보내기 | Send answer |
| Type | 직접 쓰기 | Type your own |
| Several | 여러 개 고를 수 있어요 | Choose any that apply |
| Cancelled | 답하기 전에 끝난 질문이에요 | This question closed before it was answered |
| Result unknown | 답이 전달됐는지 알 수 없어요. 대화를 확인해 주세요 | We can't tell if your answer arrived. Check the chat |
| Old device | 이 기기의 orca를 업데이트해야 답할 수 있어요 | Update orca on this device to answer |

- [x] **Step 1: Failing tests**
  - `a single question with one choice sends once right when pressed`: pressing twice still makes 1 call
  - `grouped questions enable sending only when all are answered`, `skippable ones may stay empty`
  - `sends several choices together with a typed answer`
  - `does not send on Enter during composition`
  - `after sending, does not look answered until resolved arrives`
  - `on failure the chosen answer stays and can be sent again`
  - `draws a new question when the revision changes`
  - `shows the names of the chosen options when resolved`, `has no buttons when cancelled`
  - `buttons are disabled when disconnected`
- [x] **Step 2:** Run `pnpm --filter @krill/web test question-card`. See that it fails because the module is missing
- [x] **Step 3: Implement.** Options are real `radio` and `checkbox` elements. The look uses the colors and spacing of `ApprovalCard`. `preview` shows only as fixed-width text and is not interpreted as HTML. On the phone, options are stacked vertically at 44px or more
- [x] **Step 4:** Put single, grouped and free-text questions in the mock data and add screen tests at widths 390 and 1440. `pnpm --filter @krill/web e2e agent-mock.spec.ts` passes
- [x] **Step 5:** `pnpm check`, commit `feat(web): answer an agent's questions`

### Task 4: Translating the queue and the server

**Files:** Create `packages/orca-client/src/agent-queue.ts`, `packages/orca-client/test/agent-queue.test.ts`, `packages/orca-client/conformance/queue.conformance.test.ts` · Modify `packages/protocol/src/agent.ts`, `packages/orca-client/src/{agent-session,index}.ts`, `packages/server/src/{agent-relay,ws,orca-deps}.ts`, `packages/server/test/{agent-relay,ws-agent}.test.ts`

**Interfaces (Produces):**

```ts
export type AgentQueue = { messages: QueuedMessage[]; paused: boolean }   // QueuedMessage is design section 2.2
/** undefined (not changed) if the frame has no field. null and [] are an empty queue. */
export function parseQueue(frame: Record<string, unknown>): AgentQueue | undefined

// last argument of sendAgentMessage
how?: { queue: boolean }   // delivery: 'queue-if-active' if true

// screen → server: agent.queue
{ op: 'send' | 'remove'; messageId: string } | { op: 'edit'; messageId: string; text: string } | { op: 'resume' }
// server → screen: queue?: AgentQueue in agent.snapshot and agent.items
```

- [x] **Step 1: Check the real format.** Write the conformance test first. After giving a long-running task, send with `delivery: 'queue-if-active'` and check that the card came, was edited, was removed, and was delivered after the work ended. Write the results in this plan. Check the following together
  - Whether `queuedMessages` comes with only the client capabilities krill declares
  - How `queuePause` comes when stopped
  - How the response `value` differs when there is `delivery`
- [x] **Step 2: Failing tests**
  - `undefined without the field, an empty queue for null`
  - `held is true when the card has paused or pausedReason`
  - `adds delivery only when the device has queued-messages.v2`
  - `the relay keeps the queue on frames without the field and sends the current queue to a newly attached screen`
  - `does not say removed if the answer to a removal is dispatched`
- [x] **Step 3: Implement.** Editing sends the fingerprint of the card body as `expectedBodyFingerprint`. The fingerprint function is exported from the orca bundle and written in `NOTICE.md`
- [x] **Step 4:** `pnpm --filter @krill/orca-client test agent-queue` and `pnpm --filter @krill/server test agent-relay ws-agent` pass
- [x] **Step 5:** `pnpm check`, commit `feat(agent): put messages sent during work in a queue`

Messages sent with `/clear` and the `krill` command keep their current behavior. The queue is used only for messages sent from the screen.

### Task 5: Queue cards

**Files:** Create `apps/web/src/agent/QueueList.tsx`, `apps/web/test/queue-list.test.tsx` · Modify `apps/web/src/agent/{AgentPane,Composer}.tsx`, `apps/web/src/api/{store,mock-chat}.ts`, `apps/web/src/i18n/{ko,en}.ts`, `apps/web/e2e/agent-mock.spec.ts`

- [x] **Step 1: Failing tests**
  - `cards show above the input in the order sent`
  - `removing waits until it disappears from the list`
  - `cancelling an edit leaves the original text`
  - `editing a card that was delivered in the meantime moves the typed text to the input`
  - `a stopped queue shows continue sending`
  - `with text during work, the send button shows together with the stop button`
- [x] **Step 2:** Run `pnpm --filter @krill/web test queue-list`. See that it fails because the module is missing
- [x] **Step 3: Implement.** With more than three cards, fold them and show the count. On the phone, card actions are gathered into one menu
- [x] **Step 4:** `pnpm --filter @krill/web e2e agent-mock.spec.ts composer-mock.spec.ts` passes. `composer-mock.spec.ts` comes in with M0
- [x] **Step 5:** `pnpm check`, commit `feat(web): edit and remove waiting messages`

### Task 6: Check on the installed app and record

**Files:** Create `docs/analysis/43-m1-agent-answers.md` · Modify `docs/analysis/README.md`, roadmap section 9

- [ ] Run the question and queue conformance tests on macOS and Windows devices. If Claude or Codex is not signed in on the Windows host, write it as not checked
- [ ] In the installed app, answer a real Claude session's question once in the Mac window, once in the iOS simulator and once in the Android emulator
- [x] Show the same question on two screens and answer on one. Check that the other shows that answer
- [x] Cut the network at the moment of sending an answer, and check that the state is right after reattaching
- [x] Send two during work, edit one and remove one. Check that only the edited one is delivered
- [ ] Record the results and limits and ask the user to try it
