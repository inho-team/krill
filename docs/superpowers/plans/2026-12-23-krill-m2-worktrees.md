# krill M2(워크트리 만들기와 지우기) 구현 계획

**Goal:** 맥 창과 폰에서 워크트리를 만들고 지운다. 확인하지 않은 변경은 잃지 않는다.

**Architecture:** `orca-client`에 삭제와 기준 브랜치 조회를 더한다. 서버의 `WorktreeService`가 삭제 전 상태를 모으고, 지울 때 다시 확인한다. 화면은 REST로 부르고 목록은 기존 `tree.changed`로 갱신한다.

**Tech Stack:** TypeScript, zod, Hono, React 19, vitest, Testing Library, Playwright

**Spec:** [일 끝내기 설계](../specs/2026-12-23-krill-finish-work-design.md) 1, 3, 7절

## 시작 조건

- [x] 로드맵 M0의 `feat/engine-icons`가 `main`에 병합됐다. 그 브랜치가 `SpacesTree.tsx`를 고친다.
- [ ] 폰에서 강제 삭제할 때 추가 잠금을 요구하는 것을 사용자가 확인했다(로드맵 8절).
- [x] `origin/main`에서 새 브랜치와 별도 워크트리를 만들었다.

## 지킬 것

- 삭제 시험은 `krill-conformance` 저장소의 시험 워크트리에서만 한다. `isScratchWorktree`를 통과한 대상만 지우고, 지우기 전에 이름을 출력한다.
- 서버는 `allowUnverifiedPtyStop`과 `allowFailedArchiveHook`을 보내지 않는다.
- 문구는 `ko.ts`와 `en.ts`에 모두 둔다. 커밋 전에 `pnpm check`를 통과한다.

## 먼저 볼 위험

1. 확인 창을 연 뒤 에이전트가 파일을 고침: 서버가 새 상태를 보이고 지우지 않아야 한다. → Task 2
2. 상태 일부를 읽지 못함: 안전한 것으로 여기지 않아야 한다. → Task 2
3. 만드는 중 연결이 끊김: 같은 이름의 워크트리가 두 개 생기지 않아야 한다. → Task 1, 3
4. 본 워크트리: 어떤 경로로도 지울 수 없어야 한다. → Task 2
5. 지운 워크트리의 탭이 열려 있음: 오류를 되풀이하지 않고 닫혀야 한다. → Task 4

## 순서와 PR

| PR | Task | 의존 |
| --- | --- | --- |
| M2-1 만들기 | 1(만들기 부분), 3 | M0 |
| M2-2 지우기 | 1(지우기 부분), 2, 4 | M2-1 |
| 확인과 기록 | 5 | M2-1, M2-2 |

---

> 구현하며 달라진 점과 확인하지 못한 것은 [결과 문서](../../analysis/44-m2-worktrees.md)에 있다.

### Task 1: 연결기

**Files:** Create `packages/orca-client/src/worktree-remove.ts`, `packages/orca-client/src/repo-refs.ts`, `packages/orca-client/test/{worktree-remove,repo-refs}.test.ts`, `packages/orca-client/conformance/worktree.conformance.test.ts` · Modify `packages/orca-client/src/index.ts`

**Interfaces (Produces):**

```ts
export async function removeWorktree(
  conn: OrcaConnection,
  a: { worktreeId: string; deleteBranch: boolean; force: boolean },
): Promise<{ state: 'removed' | 'removing'; branch: 'deleted' | 'kept' | 'unknown'; warning?: string }>

/** 그 폴더에만 있는 git 무시 파일. */
export async function atRiskFiles(
  conn: OrcaConnection, worktreeId: string,
): Promise<{ count: number; samples: string[]; complete: boolean }>

export async function defaultBaseRef(conn: OrcaConnection, repoId: string): Promise<string | null>
export async function searchBaseRefs(conn: OrcaConnection, repoId: string, query: string): Promise<string[]>
```

- [x] **Step 1: 실제 형식 확인.** 적합성 시험을 먼저 쓰고 시험 워크트리에서 아래를 본다. 결과를 이 계획에 적는다
  - 변경이 없는 워크트리를 `force` 없이 지우면 `removed: true`인가
  - 커밋하지 않은 파일이 있을 때 `force` 없이 지우면 어떤 코드와 글로 거절되는가
  - 터미널이 열려 있을 때 어떻게 답하는가
  - `git.atRiskLocalFiles`가 1.4.318과 연결한 다른 버전에 있는가
  - `repo.searchRefs`의 응답 모양과 원격 브랜치 표기
- [x] **Step 2: 실패하는 시험**
  - `removed: true만 removed로 옮기고, removing: true는 removing이다`
  - `둘 다 아니면 worktree.rm 이름을 담은 오류다`
  - `branchDeleteOutcome을 옮긴다`: `deleted`는 `deleted`, 칸이 없으면 `unknown`, 나머지는 `kept`
  - `waitForBackgroundRemoval을 보내고 allowUnverifiedPtyStop은 보내지 않는다`
  - `보낸 뒤 연결이 끊기면 SendOutcomeUnknown이다`
  - `defaultBaseRef가 null이면 null을 준다`
- [x] **Step 3: 구현.** `worktree-create.ts`처럼 `callOrcaRaw`, `transportError`, `expectShape`를 쓴다
- [x] **Step 4:** `pnpm --filter @krill/orca-client test worktree-remove repo-refs`와 적합성 시험 통과. 남은 시험 워크트리가 없는지 확인한다
- [x] **Step 5:** `pnpm check`, 커밋 `feat(orca-client): 워크트리 지우기와 기준 브랜치 조회`

### Task 2: 삭제 전 확인과 서버 경로

**Files:** Create `packages/protocol/src/worktree.ts`, `packages/server/src/{worktree-service,worktree-routes}.ts`, `packages/server/test/worktree-routes.test.ts` · Modify `packages/protocol/src/index.ts`, `packages/server/src/{http,external,orca-deps,hosts-service}.ts`, `packages/server/test/fake-orca.ts`

**Interfaces (Produces):** 요청과 응답은 설계 3.1절과 3.2절의 모양 그대로다.

```ts
export class WorktreeService {
  refs(hostId: string, repoId: string, query?: string): Promise<{ defaultRef: string | null; refs: string[] }>
  create(hostId: string, a: CreateWorktree): Promise<CreatedWorktree>
  checkRemoval(hostId: string, worktreeId: string): Promise<RemovalCheck>
  remove(hostId: string, a: RemoveWorktree): Promise<RemovedWorktree>
}
/** 잃을 것이 있거나 확인하지 못한 것이 있으면 참. 화면과 서버가 함께 쓴다(protocol에 둔다). */
export function needsForce(c: RemovalCheck): boolean
```

- [x] **Step 1: 실패하는 시험**
  - `변경, 푸시 안 한 커밋, 그 폴더에만 있는 파일이 없으면 force가 필요 없다`
  - `업스트림이 없거나 localOnly가 null이거나 complete가 false면 force가 필요하다`
  - `확인한 뒤 파일이 바뀌면 409와 새 상태를 주고 worktree.rm을 부르지 않는다`
  - `같은 개수로 다른 파일이 바뀌어도 409다`
  - `이미 바뀐 파일의 내용이 다시 바뀌어도 409다`
  - `force가 필요한데 없으면 400이고 부르지 않는다`
  - `본 워크트리와 목록에 없는 워크트리는 거절한다`
  - `외부 포트에서 force면 잠금이 풀려 있어야 한다. force가 아니면 잠금을 요구하지 않는다`
  - `결과를 모르면 504를 주고 다시 부르지 않는다`
  - `만들기 요청의 replay를 그대로 넘긴다`
  - `만들거나 지운 뒤 tree.changed를 보낸다`
- [x] **Step 2:** `pnpm --filter @krill/server test worktree-routes` 실행. 새 시험만 실패하는지 본다
- [x] **Step 3: 구현.** `token`은 HEAD, 브랜치, 정렬한 변경 목록, 변경 파일의 내용, 무시 파일 목록, 세션과 터미널 id를 SHA-256으로 묶는다. 비밀 값이 아니므로 서명하지 않는다. 내용이 커서 모두 읽지 못한 파일은 "확인하지 못함"으로 두고 `force`를 요구한다. 추가 잠금은 `admin-lock.ts`의 기존 검사를 쓴다
- [x] **Step 4:** 같은 시험과 `admin-lock` 시험 통과
- [x] **Step 5:** `pnpm check`, 커밋 `feat(server): 상태를 다시 확인하고 워크트리 지우기`

다시 확인한 뒤 orca가 지우기까지의 짧은 틈은 남는다. `force`가 없으면 Git이 변경을 다시 확인하는지 Task 1에서 본다. `force`를 쓸 때 남는 틈은 결과 문서에 한계로 적는다.

### Task 3: 만들기 화면

**Files:** Create `apps/web/src/worktree/NewWorktreeDialog.tsx`, `apps/web/test/new-worktree.test.tsx` · Modify `apps/web/src/chrome/SpacesTree.tsx`, `apps/web/src/mobile/SpacesScreen.tsx`, `apps/web/src/api/{client,store,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`

M2-1은 Task 2의 `refs`와 `create` 경로를 이 PR에서 먼저 만든다.

- [x] **Step 1: 실패하는 시험**
  - `기준 브랜치를 기본값으로 채운다`, `기본값이 없으면 고를 때까지 만들기가 꺼진다`
  - `빈 이름, 공백, -로 시작하는 이름은 보내지 않는다`
  - `만드는 중에는 한 번만 보낸다`
  - `결과를 모르면 같은 requestId와 replay로 확인하는 단추가 보인다`
  - `만들면 그 워크트리를 고르고 새 에이전트 탭을 연다`
  - `준비 스크립트를 건너뛰었거나 기준이 바뀌었으면 알린다`
  - `연결이 끊긴 기기의 저장소에는 단추가 꺼진다`
- [x] **Step 2:** `pnpm --filter @krill/web test new-worktree` 실행. 모듈이 없어 실패하는지 본다
- [x] **Step 3: 구현.** 맥은 저장소 줄의 `+`, 폰은 저장소 줄의 44px 단추로 연다. 틀은 `team/DialogFrame.tsx`를 쓴다. 3초를 넘기면 걸린 시간을 보인다
- [x] **Step 4:** 390, 820, 1440 폭의 화면 시험을 더해 통과
- [x] **Step 5:** `pnpm check`, 커밋 `feat(web): 화면에서 워크트리 만들기`

### Task 4: 지우기 화면

**Files:** Create `apps/web/src/worktree/RemoveWorktreeDialog.tsx`, `apps/web/test/remove-worktree.test.tsx` · Modify `apps/web/src/chrome/SpacesTree.tsx`, `apps/web/src/mobile/SpacesScreen.tsx`, `apps/web/src/api/{client,store,mock}.ts`, `apps/web/src/i18n/{ko,en}.ts`

| 상황 | 한국어 | 영어 |
| --- | --- | --- |
| 변경 있음 | 커밋하지 않은 파일 {n}개가 사라져요 | {n} uncommitted files will be lost |
| 푸시 안 함 | 푸시하지 않은 커밋이 {n}개 있어요 | {n} commits haven't been pushed |
| 업스트림 없음 | 원격에 올린 적이 없는 브랜치예요 | This branch has never been pushed |
| 폴더에만 있는 파일 | 이 폴더에만 있는 파일 {n}개가 사라져요 | {n} files that exist only here will be lost |
| 확인 못 함 | 사라질 파일을 모두 확인하지 못했어요 | We couldn't check every file that may be lost |
| 상태 바뀜 | 그 사이 내용이 바뀌었어요. 다시 확인해 주세요 | Something changed. Please review it again |
| 지우는 중 | orca가 지우는 중이에요 | orca is still deleting it |

- [x] **Step 1: 실패하는 시험**
  - `본 워크트리에는 지우기가 없다`
  - `잃을 것이 없으면 한 번 확인하고 지운다`
  - `잃을 것이 있으면 이름을 정확히 입력해야 지울 수 있다`
  - `409를 받으면 새 상태를 보이고 입력한 이름을 비운다`
  - `브랜치도 지우기는 꺼진 채로 시작한다`
  - `removing이면 지웠다고 하지 않는다`
  - `지운 뒤 그 워크트리의 탭을 닫고 고른 대상을 비운다`
  - `지우기를 거절당하면 탭이 그대로 남는다`
- [x] **Step 2:** `pnpm --filter @krill/web test remove-worktree` 실행. 모듈이 없어 실패하는지 본다
- [x] **Step 3: 구현.** 맥은 워크트리 줄의 오른쪽 클릭 메뉴, 폰은 길게 누르기(`theme/long-press.ts`)로 연다. 폰에서 `force`면 `UnlockSheet`를 먼저 띄운다. 초점은 `취소`에서 시작한다
- [x] **Step 4:** 390, 820, 1440 폭의 화면 시험을 더해 통과
- [x] **Step 5:** `pnpm check`, 커밋 `feat(web): 잃을 것을 확인하고 워크트리 지우기`

### Task 5: 설치본 확인과 기록

**Files:** Create `docs/analysis/44-m2-worktrees.md` · Modify `docs/analysis/README.md`, 로드맵 9절

- [x] macOS와 Windows 기기에서 적합성 시험을 돌린다. Windows는 열린 터미널 때문에 폴더가 잠기는 경우를 따로 본다
- [ ] 설치본에서 `krill-conformance` 저장소에 워크트리를 만들고, 에이전트에게 파일 하나를 만들게 한 뒤 지운다
- [x] 확인 창을 연 채 다른 터미널에서 파일을 바꾼다. 지우지 않고 새 상태를 보이는지 확인한다
- [ ] iOS 시뮬레이터에서 강제 삭제가 추가 잠금을 요구하는지 확인한다
- [ ] 지운 뒤 orca 앱의 목록과 디스크에서도 사라졌는지 확인한다
- [ ] 결과와 한계를 기록하고 사용자에게 써 보기를 요청한다
