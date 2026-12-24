# krill M3(검토와 PR) 구현 계획

**Goal:** 바뀐 코드를 맥 창과 폰에서 검토하고, 메모로 다시 고치게 하고, PR을 만들어 CI까지 확인한다.

**Architecture:** `orca-client`가 비교, 버리기, PR, 검사 응답을 krill 형식으로 옮긴다. 줄 메모는 krill 서버의 SQLite에 둔다. 화면은 REST로 부른다. 맥의 Git 패널과 폰의 변경 화면이 같은 부품을 쓴다.

**Spec:** [일 끝내기 설계](../specs/2026-12-23-krill-finish-work-design.md) 1, 4, 7절

## 시작 조건

- [x] M1과 M2가 `main`에 병합됐다.
- [x] PR과 CI를 시험할 비공개 GitHub 저장소를 만드는 것을 사용자가 허락했다(2026-12-24). 이름은 `pitter-conformance`다.
- [ ] PR은 GitHub만 지원하는 것을 사용자가 확인했다(로드맵 8절). 권고대로 진행한다.

## 소스를 읽고 설계에서 고친 것

| 설계 | 고친 것 | 이유 |
| --- | --- | --- |
| `git.bulkDiscard`에 두 목록을 함께 넘긴다 | 두 번 부른다. 스테이지하지 않은 것 먼저, 그다음 스테이지한 것 | orca는 `stagedPaths`가 있으면 `filePaths`를 무시한다. 스테이지한 것을 먼저 버리면, 작업 중 변경이 남은 파일은 스테이지에서 내리기만 한다 |
| 스테이지한 파일의 경로만 넘긴다 | 이름을 바꾼 파일은 옛 경로도 넘긴다 | orca가 이름 바꾸기를 지우기와 더하기로 나눠 본다 |
| PR 제목과 본문을 응답의 `title`, `body`로 채운다 | Pitter가 커밋에서 채운다 | 형식에는 칸이 있지만 orca가 채우지 않는다 |
| 메모를 달 때의 `headOid`를 둔다 | 두지 않는다 | 줄이 바뀌었는지는 `excerpt`로 확인한다. 쓰는 곳이 없다 |

## 지킬 것

- 시험은 시험 저장소와 시험 워크트리에서만 한다. GitHub에는 `pitter-conformance`에만 올린다.
- PR 만들기와 검사 다시 실행은 자동으로 다시 보내지 않는다.
- 문구는 `ko.ts`와 `en.ts`에 모두 둔다. 커밋 전에 `pnpm check`를 통과한다.

## 먼저 볼 위험

1. 확인 창을 연 사이 에이전트가 파일을 고침: 본 상태와 다르면 버리지 않아야 한다. → Task 3
2. 스테이지한 변경만 버렸는데 작업 중 변경까지 사라짐 → Task 3
3. 메모를 보냈는지 모름: 보낸 것으로 바꾸지 않아야 한다. → Task 2
4. PR을 만들었는지 모름: 두 번 만들지 않아야 한다. → Task 4
5. CI 출력에 든 글이 에이전트에게 지시로 들어감 → Task 4
6. 수천 줄 파일의 비교에 화면이 멈춤 → Task 1

## 순서와 PR

| PR | Task | 의존 |
| --- | --- | --- |
| M3-1 브랜치 비교 | 1 | |
| M3-2 줄 메모 | 2 | M3-1(같은 비교 화면을 고친다) |
| M3-3 변경 버리기 | 3 | M3-1 |
| M3-4 PR과 CI | 4 | M3-2(보내기 창을 쓴다) |
| 확인과 기록 | 5 | 모두 |

---

### Task 1: 브랜치 비교와 비교 화면

**Files:** Modify `packages/protocol/src/git.ts`, `packages/orca-client/src/git.ts`, `packages/server/src/git-routes.ts`, `apps/web/src/api/{client,store,mock-git}.ts`, `apps/web/src/git/{FileView,GitPanel}.tsx`, `apps/web/src/mobile/ChangesScreen.tsx` · Create `apps/web/src/git/{diff.ts,DiffView.tsx,BranchCompare.tsx}`

```ts
export type GitCompare =
  | { state: 'ready'; base: string; mergeBase: string; head: string; files: GitCompareFile[] }
  | { state: 'blocked'; base: string | null; reason: GitCompareBlock; message?: string }
// GET /git/compare?worktree&base        base가 없으면 저장소의 기본 기준
// GET /git/compare/diff?worktree&path&oldPath&mergeBase&head
```

- [x] 비교 시험: 파일 목록, 준비되지 않은 상태의 이유, 모르는 상태는 오류
- [x] 비교 알고리즘: 양쪽 줄 번호, 큰 파일에서도 바뀐 곳만, 파일 끝 줄바꿈만 다른 경우를 알림
- [x] 바뀐 곳 주변 세 줄만 보이고 접힌 곳을 펼친다
- [x] 커밋하지 않은 변경이 있으면 개수를 함께 보인다
- [x] 390, 820, 1440 폭 화면 시험, 적합성 `git`

### Task 2: 줄 메모와 에이전트에게 보내기

**Files:** Create `packages/protocol/src/review.ts`, `packages/server/src/{review-notes,review-routes}.ts`, `apps/web/src/git/{notes.ts,NoteEditor.tsx,SendToAgent.tsx}`

- [x] 서버: 만들기, 고치기, 지우기, 보냄으로 바꾸기. 워크트리를 지우면 함께 지운다
- [x] 바뀌면 `notes.changed`를 알려 다른 화면이 다시 읽는다
- [x] 줄 번호를 눌러 고르고, 다른 번호를 눌러 범위를 넓힌다
- [x] 보낼 글을 미리 보이고 고칠 수 있게 한다. 기기가 받은 뒤에만 `sent`로 바꾼다
- [x] 코드가 `excerpt`와 다르면 "줄이 바뀌었어요"를 보인다

### Task 3: 변경 버리기

- [x] 확인한 때의 상태와 파일 내용을 서버가 다시 견주고, 다르면 아무것도 버리지 않고 새 목록을 준다
- [x] 확인 창에 파일 이름을 모두 적고, 추적하지 않는 파일은 따로 적는다
- [x] 충돌 중인 파일은 고를 수 없다
- [x] 적합성: 네 가지(작업 중, 스테이지, 둘 다, 새 파일)와 이름 바꾸기

### Task 4: PR과 CI

- [ ] 적합성 `review`: 막힌 이유, 만들기, 이미 있음, 검사 목록과 자세히, 실패한 것만 다시 실행
- [ ] 막힌 이유마다 다음 동작을 보인다(설계 4.4절 표)
- [ ] 만들기 전에 대상 저장소와 기준 브랜치를 보인다
- [ ] 결과를 모르면 다시 만들지 않고 브랜치의 PR을 찾는다
- [ ] 보이는 동안만 60초마다 읽고, 모두 끝나면 멈춘다
- [ ] CI 출력은 자료로 구분해 보내기 창에 넣는다

### Task 5: 확인과 기록

- [ ] 시험 저장소에서 메모로 고친 변경을 PR로 올리고, 실패한 CI를 에이전트에게 맡긴다
- [ ] macOS와 Windows 적합성, Android 에뮬레이터, iOS는 런타임이 있으면 확인
- [ ] `docs/analysis/45-m3-review-pr.md`, 색인, 로드맵 9절
