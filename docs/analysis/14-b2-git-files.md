# B2 Git·Files 패널 점검 결과

- 날짜: 2026-12-19
- 계획: [2026-12-19-krill-b2-git-files.md](../superpowers/plans/2026-12-19-krill-b2-git-files.md)
- 브랜치: `b2-git-files`

## 만든 것

- **Git 패널**(시안 4.4절): 브랜치 버튼·메뉴(현재 ✓, `Local · ↑n`, `Remote`, `+ New branch`), `↓ Pull n`·`↑ Push n`, Fetch 칩과 `✓ 결과` 줄, 커밋 그래프(레인 4개, 병합 고리, head·local·remote·tag·Not pushed 칩), 선택 커밋 카드(Check out·Cherry-pick·Rebase here·Revert·Create branch), 변경 목록(체크박스로 stage·unstage, `Unstage all`), 커밋 메시지·설명, Commit·Commit & push.
- **오른쪽 탭 배지**: Git 탭에 `변경 수 · ↑ahead`(`var(--redtext)`), 탭 오른쪽에 현재 브랜치(mono 11 green, 최대 150px).
- **Files 패널**(4.0.5절): 폴더 먼저·이름순, `.git` 숨김, 폴더를 펼 때 읽기, 변경 파일 상태 글자(M·A).
- **파일·diff 탭**: 가운데 새 탭 종류 `file`. 파일은 읽기 전용 내용(큰 파일은 앞부분 안내), 변경 파일은 줄 단위 diff(바이너리·너무 큰 파일 안내). 같은 파일은 탭 하나.
- **모바일 Changes**(5.7절): Spaces 머리 Git 버튼(배지) → Changes 화면(그래프 행 h36, 파일 카드 `+n`, 커밋 메시지, Commit). 고른 워크트리가 없으면 워크트리 목록에서 고른다.
- **서버 REST**: `GET /api/v1/hosts/:id/git/{status,history,branches,diff}`, `POST …/git/action`, `GET …/files/{list,read}`. 워크트리 id는 `::`·`/`·공백이 섞여 쿼리로 받는다. 폰(기기 쿠키)도 git 동작을 쓸 수 있다(기기 추가·삭제만 막는다).
- **orca 감싸기**: `orcaGit`·`orcaFiles`(`packages/orca-client`). 모르는 상태 값·응답 모양은 메서드 이름을 담은 오류. `git.history`의 작성자 이름·이메일은 krill 형식에 넣지 않는다.

## orca에 없어 비활성으로 둔 것

| 시안 요소 | 이유 |
| --- | --- |
| Stash, Pop stash, Merge…, Rebase…(칩), Tag, Reset…, Amend last commit | orca RPC가 없다(`git.*` 목록 기준). 툴팁 `Not available in orca yet` |
| Create PR | 실제 원격에 PR을 만드는 바깥 작업. `hostedReview.create`로 다음 묶음에서 |
| Files 새 파일 버튼 | `files.createFile`·`files.write`가 `expectedExecutionHostId` 없이 "Remote file changes require a newer Orca client"로 거절 |

## 시험

| 시험 | 결과 |
| --- | --- |
| `pnpm check`(타입·lint·형식·단위) | 통과(orca-client 58, server 73, web 92 등) |
| 적합성 `KRILL_CONFORMANCE_HOST=<기기> pnpm --filter @krill/orca-client conformance git` | 맥북·맥미니·파일서버(Windows) 통과. 한글·공백·`#` 경로, stage·unstage·commit·history·branches·createBranch·switch 거절·revert |
| e2e `KRILL_E2E_HOST=<기기> [KRILL_E2E_WINDOWS=1] pnpm --filter @krill/web e2e git` | 세 기기 통과(파일 만들기 → 체크로 stage → 커밋 → 그래프 첫 행 → Files에서 열기) |
| e2e mock `pnpm --filter @krill/web e2e` | 8 통과(git-mock: 브랜치 h28, 커밋 행 h32·모바일 h36, ref 칩 문구, mono 글꼴) |

## 시안 대조

Playwright로 mock 화면(1440×900, 390×844)을 찍어 4.4·5.7절과 비교했다(캡처는 커밋하지 않음). 고친 것:

- `.kr button { font: inherit }`가 `.mono`보다 앞서 mono 버튼(파일 행 등)이 비례 글꼴로 보였다 → `.kr .mono`로 올렸다.
- 모바일 커밋 행이 비활성 버튼이라 흐렸다 → 고를 수 없는 행은 `div`.
- `1 hours` → `1 hour`.

남은 차이: 그래프 레인 색은 레인 순서대로(맨 위 커밋이 레인 0 파랑), 시안은 main을 레인 0, 현재 브랜치를 레인 1로 둔다. head 칩은 시안처럼 초록이다.

## 결정

- 상태는 화면 폴링(5초, 고른 워크트리, 보일 때)과 동작 직후 다시 읽기. 서버 푸시는 쓰지 않는다.
- 모바일 Commit은 체크박스가 없어 보이는 변경을 모두 올린 뒤 커밋한다.
- Create branch 칩은 이름을 묻지 않고 `branch-<짧은 해시>`로 만든다.
- `All branches ▾`는 표시만 한다(항상 모든 브랜치).

## 최종 리뷰 반영

Opus 리뷰(Critical 0, Important 6)를 고쳤다. 각 항목은 실패하는 시험을 먼저 쓰고 고쳤다.

- 워크트리를 바꾸면 Git 패널·모바일 Changes의 커밋 메시지·결과 줄을 새로 시작한다(다른 워크트리에 앞 메시지로 커밋하던 문제).
- 같은 워크트리에서 늦게 온 폴링 답이 동작 뒤 상태를 덮지 않는다. 앞 폴링이 안 끝났거나 창이 가려져 있으면 건너뛴다.
- 폴링 오류는 같은 오류가 이어지는 동안 한 번만 알린다.
- 폴링은 `git.status` 하나만 읽고, 커밋 목록·브랜치는 브랜치·HEAD·ahead·behind·진행 작업이 바뀌었거나 동작을 한 뒤에만 다시 읽는다.
- Files 트리는 워크트리마다 새로 만들고, 변경 목록이 바뀌면 루트와 펼친 폴더를 다시 읽는다.
- 풀지 않은 충돌(`conflictStatus: unresolved`)이 있으면 Commit을 막고 안내한다. 충돌·빈 커밋 결과는 경고 색 `!`로 보인다.
- 바이너리 파일을 열면 orca `binary_file` 거절 대신 안내 문구를 보인다.
- React StrictMode 이중 effect 때문에 처음부터 워크트리가 있는 화면(모바일 Changes)이 상태를 못 읽던 문제를 고쳤다.

미룬 작은 항목: Not pushed 칩 기준(맨 위 ahead개), diff 재계산 memo, `landed-with-warning` 문구, Commit & push의 push만 실패한 경우 표시, history `limit` 검사, 일부만 stage한 파일 중복 집계.
