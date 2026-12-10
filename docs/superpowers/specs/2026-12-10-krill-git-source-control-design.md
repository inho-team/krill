# krill git 소스 컨트롤 설계

## 목적

데스크톱 앱, 폰, `krill` CLI에서 worktree의 git 현황을 보고 커밋, 푸시, GitHub PR, cherry-pick, checkout, revert까지 끝낸다(사용자 요청). 지금 데몬에는 읽기 전용 `git.status`·`git.diff`만 있어서([GUI 설계 D3](2026-12-09-krill-gui-design.md)) 조작은 터미널에서 git을 직접 쳐야 한다. 폰과 원격 GUI에는 저장소가 없으므로 조작도 데몬이 맡는다.

## 목표와 비목표

**목표(사용자 요청 범위)**

- 현황: 브랜치·ahead/behind·변경 파일(있음), 진행 중인 cherry-pick·revert와 충돌 파일, 커밋 기록, 커밋 하나의 내용, 브랜치 목록.
- 커밋: 파일 단위 stage·unstage 뒤 커밋.
- 푸시: 현재 브랜치를 upstream에, upstream이 없으면 `origin`에 같은 이름으로 올리고 upstream을 건다.
- PR: 현재 브랜치의 GitHub PR 조회와 생성.
- checkout: 기존 브랜치로 전환, 원격 브랜치를 추적하는 로컬 브랜치 만들기, 새 브랜치 만들기.
- cherry-pick·revert: 커밋 여러 개, 충돌 시 계속·건너뛰기·중단.

**비목표**

- GitLab MR(사용자 결정: 지금은 GitHub만). 이후 넣을 때 같은 `pr` RPC에 forge 판별만 더한다.
- pull, merge, rebase, PR CI 결과 알림, hunk 단위 stage(요청 범위 밖, 내 판단).
- 되돌리기 어려운 조작: 변경 버리기(discard), reset, force push, 브랜치 삭제(worktree 삭제 경로에는 이미 있음). 원격 기기에서 한 번 눌러 작업을 날리는 경로를 만들지 않는다(내 판단).

**이번 범위**

이번 작업은 데몬, 프로토콜, `krill git` CLI까지다. 데스크톱·폰 화면은 GUI 계획(`2026-12-09-krill-gui-5-desktop.md`, `-6-mobile.md`)을 맡은 세션이 이 RPC 위에 붙인다. 앱 코드(`app/`)는 그 세션이 고치고 있어 같은 파일을 동시에 건드리지 않으려는 것이다(내 판단). 끝나면 그 세션에 RPC 목록과 이벤트를 넘긴다.

**실패로 보는 것**

- 상주 프로세스나 파일 감시자가 생긴다(CLAUDE.md 메모리 규칙).
- 오래 걸리는 커밋 훅이나 푸시가 그 연결의 다른 요청(터미널 조회 등)을 막는다.
- git이 편집기나 자격 증명 입력을 기다리며 멈춘다.

## 방식

| 안 | 내용 | 판단 |
| --- | --- | --- |
| **1. 작업별 RPC + `krill git` CLI (선택)** | 작업마다 RPC와 구조화된 결과 타입. 데몬이 시스템 `git`·`gh`를 실행 | 사용자 선택. 기존 `git.status`·worktree RPC와 같은 결이고, 충돌·거절 같은 상태를 데몬이 한 번 해석해 세 클라이언트가 공유한다 |
| 2. 허용 목록 `git.exec` 하나 | 정한 하위 명령만 실행하고 출력 텍스트를 돌려줌 | 코드는 적지만 앱마다 git 출력을 파싱해야 하고, 원격에서 넘어오는 인자 경계가 넓다 |
| 3. 클라이언트가 git 실행 | — | 폰·원격 GUI에는 저장소가 없어 불가 |

## 동작

### 실행 원칙

- 모든 git 호출은 기존 `krill_core::git`의 `command`·`capture` 경로(출력 상한, 시간 제한, `GIT_TERMINAL_PROMPT=0`, `LC_ALL=C`, `git_path`)를 쓴다. 여기에 `GIT_EDITOR=true`, `GIT_SEQUENCE_EDITOR=true`를 더해 편집기를 열지 않는다. 커밋·revert 메시지는 인자로 넘기거나 `--no-edit`로 기본값을 쓴다.
- 자격 증명은 사용자의 git 설정(credential helper, ssh-agent)을 그대로 쓴다. 입력을 요구하면 git이 실패하고 그 오류를 그대로 돌려준다. 데몬은 토큰을 보관하지 않는다.
- 쓰기 작업은 저장소(공통 git 디렉터리, `rev-parse --git-common-dir`)마다 하나씩만 돈다. 같은 저장소의 worktree들은 ref와 `packed-refs`를 같이 쓰기 때문이다. 이미 돌고 있으면 `git_busy` 오류를 낸다. 읽기는 막지 않는다. 그래서 10분짜리 커밋 훅이 도는 동안 같은 저장소의 다른 worktree에서 stage하면 `git_busy`가 난다(내 판단, 단순함을 택함).
- 재전송: 쓰기 RPC는 선택 필드 `request_id`를 받는다. 데몬은 저장소마다 최근 32개의 `request_id → 결과`를 메모리에 두고, 같은 id가 다시 오면 실행하지 않고 저장한 결과를 돌려준다. 불안정한 원격 연결에서 폰이 cherry-pick을 다시 보내 커밋이 두 번 생기는 일을 막는다(내 판단). 기존 `term.run_idempotent`의 디스크 저장까지는 하지 않는다. 데몬이 재시작되면 잊는다.
- 쓰기 작업이 끝나면 `git_changed {root}` 이벤트를 내서 다른 기기의 Changes 패널이 다시 읽게 한다. 감시자는 두지 않는다.
- 입력 검증: 파일 경로는 기존 `relative_file` 규칙(루트 안 상대 경로), 브랜치 이름은 `git check-ref-format --branch`, 커밋은 `rev-parse --verify <rev>^{commit}`으로 확인하고 모든 인자 앞에 `--end-of-options` 또는 `--`를 둔다.

### 빠른 작업과 오래 걸리는 작업

데몬은 연결마다 요청을 하나씩 처리한다(`server/connection.rs`의 `rpc-worker` 스레드 하나). 앞서 대화에서는 "요청 안에서 끝내되 시간 제한"을 제안했지만, 이 구조에서는 몇 분 걸리는 커밋 훅이나 푸시가 그 연결의 터미널 요청까지 막는다. 그래서 둘로 나눈다(내 판단, 대화 뒤 바꾼 부분).

- **즉시 응답(시간 제한 30초, 기존 `TIMEOUT`):** status, diff, log, show, branches, stage, unstage, checkout, cherry-pick, revert, 계속·건너뛰기·중단, PR 조회.
- **작업으로 실행:** commit(훅 때문에 길어질 수 있음, 제한 10분), push(제한 3분), PR 생성(제한 2분). RPC는 바로 `{job}`을 돌려주고, 끝나면 `git_job {job, root, outcome}` 이벤트를 낸다. 결과는 `git.job` RPC로도 다시 읽을 수 있게 최근 16개를 메모리에 둔다. 에이전트 CLI 업데이트(`agent_update.rs`)와 같은 모양이다.

cherry-pick·revert도 훅을 돌릴 수 있지만 보통 짧으므로 즉시 응답으로 두고, 30초를 넘으면 git 프로세스를 끝내고 `timeout`을 돌려준다. 저장소에는 cherry-pick 진행 상태가 남으므로 사용자가 중단·계속으로 수습한다.

### 진행 중인 작업이 있을 때

`operation`이 있는 동안 허용하는 것(내 판단):

| 상태 | 허용 | 거부(`operation_in_progress`) |
| --- | --- | --- |
| cherry-pick·revert 진행 중 | status·diff·log·show·branches, stage·unstage, `git.sequence` | commit(계속은 sequence로), checkout, push, 새 cherry-pick·revert, PR 생성 |
| merge·rebase 진행 중(터미널에서 시작) | 읽기, stage·unstage | 그 밖의 쓰기 전부. 끝내기는 터미널에서 한다. 앱은 상태와 충돌 파일만 보여 준다 |

### 작업별 동작

- **status 확장:** `GitStatus`에 `operation: Option<GitOperation>`(`cherry_pick`, `revert`, `merge`, `rebase`)과 `conflicts: Vec<String>`을 더한다. `.git` 안의 `CHERRY_PICK_HEAD`·`REVERT_HEAD`·`MERGE_HEAD`·`rebase-merge`/`rebase-apply`로 판별한다(worktree면 `rev-parse --git-dir` 기준). merge·rebase는 만들지 않지만 터미널에서 시작된 상태를 보여 줘야 앱이 엉뚱한 버튼을 내지 않는다.
- **log:** `git log --format=<NUL 구분>`으로 `{hash, short, subject, author, time, parents}`. 기본 50개, 최대 200개, `skip`으로 페이지. 시작점은 기본 HEAD, 다른 브랜치나 ref도 받는다.
- **show:** 커밋 하나의 메타데이터와 패치. 패치는 기존 diff와 같은 응답 크기 예산으로 자른다.
- **branches:** 로컬 브랜치(upstream, ahead/behind, 다른 worktree에서 체크아웃 중이면 그 경로), `origin`의 원격 브랜치, 현재 브랜치. fetch는 하지 않는다.
- **stage·unstage:** 파일 목록을 받아 `git add -- <files>`, `git restore --staged -- <files>`. 빈 저장소(HEAD 없음)의 unstage는 `git rm --cached`.
- **commit:** `{message, amend: false}`만. 스테이지가 비었으면 즉시 `nothing_to_commit` 오류(작업을 만들지 않음). 결과는 새 커밋 해시와 요약.
- **push:** 현재 브랜치만. upstream이 있으면 거기로, 없으면 `git push --set-upstream origin <branch>`. detached HEAD는 거부. 결과는 원격·브랜치·이전과 새 해시(`--porcelain` 출력 해석), 거절이면 `rejected` 사유(non-fast-forward 등).
- **checkout:** `git switch`를 쓴다. `{branch}`는 기존 로컬 브랜치 전환이고, 로컬에 없고 `origin/<branch>`가 있으면 추적 브랜치를 만든다(git 기본 동작). `{branch, create: true, start?}`는 새 브랜치. 작업 중 변경이 덮어써지거나 다른 worktree가 쓰는 브랜치면 git 오류를 그대로 돌려준다.
- **cherry-pick·revert:** 커밋 목록을 받아 `git cherry-pick <commits>`, `git revert --no-edit <commits>`. 결과는 `done {head}` 또는 `conflict {files, current}`. 진행 중인 작업이 있으면 시작을 거부한다.
- **sequence:** `{action: continue|skip|abort}`. 진행 중인 cherry-pick·revert를 판별해 `git cherry-pick --continue` 등을 실행하고 같은 결과 타입을 돌려준다. continue는 충돌 파일이 stage되지 않았으면 git 오류를 돌려준다.
- **PR 조회:** `gh pr view <branch> --json number,url,state,title,isDraft,baseRefName,headRefName`. PR이 없으면 `null`.
- **PR 생성:** `{title, body, base?, draft}`. 현재 브랜치에 upstream이 없거나 로컬이 앞서 있으면 `branch_not_pushed` 오류(먼저 push). `gh pr create --head <branch> --title --body [--base] [--draft]`. 결과는 번호와 URL.
- **PR 대상 저장소:** 현재 브랜치의 upstream remote URL로 정한다. 호스트가 `github.com`이 아니면 `unsupported_forge`(GitHub Enterprise는 나중). `gh`에는 그 remote의 `owner/repo`를 `--repo`로 넘겨 gh 기본 저장소 추측에 기대지 않는다. head는 같은 저장소의 브랜치만 다루고, fork에서 원본으로 보내는 PR(`owner:branch`)은 이번 범위 밖이다(내 판단). PR 조회도 같은 저장소를 쓴다.
- **gh:** `PATH`와 로그인 셸 경로(`agent_cli::login_path`와 같은 방식)에서 찾는다. 없으면 `gh_unavailable`, `gh auth status`가 실패하면 `gh_auth`.

### CLI

`krill git <하위 명령>`을 둔다. 대상 worktree는 `--path`(기본 현재 디렉터리).

```
krill git status | log [ref] [-n N] | show <commit> | branches
krill git stage <files..> | unstage <files..>
krill git commit -m <message>
krill git push
krill git checkout <branch> [-b [--from <start>]]
krill git cherry-pick <commits..> | revert <commits..>
krill git continue | skip | abort
krill git pr [create --title T [--body B] [--base B] [--draft]]
```

작업형 명령(commit, push, pr create)은 RPC로 받은 job을 이벤트로 기다렸다가 결과를 출력한다. `--json`은 결과 타입을 그대로 낸다.

## 와이어

- 메서드: `git.log`, `git.show_commit`(파일 내용을 돌려주는 편집기의 `git.show`와 구분), `git.branches`, `git.stage`, `git.unstage`, `git.commit`, `git.push`, `git.checkout`, `git.cherry_pick`, `git.revert`, `git.sequence`, `git.pr`, `git.pr_create`, `git.job`. 모두 `path`(worktree 안의 디렉터리)를 받는다.
- 이벤트: `git_changed {root}`, `git_job {job, root, kind, outcome}`.
- 오류 코드: `git_busy`, `nothing_to_commit`, `branch_not_pushed`, `operation_in_progress`, `gh_unavailable`, `gh_auth`, `unsupported_forge`. 그 밖의 git 실패는 기존 `git_failed`에 git의 오류 줄.
- 프로토콜 버전은 2 그대로 둔다. 메서드·이벤트·`GitStatus` 선택 필드 추가뿐이고, 앱과 데몬은 같은 저장소에서 함께 배포한다(내 판단).
- 원격 기기 권한은 기존 RPC와 같다. 페어링한 기기는 전부 부를 수 있다.

## 메모리

- 상주하는 것: 루트별 쓰기 잠금 표와 최근 job 16개 결과뿐이다. git·gh는 호출 때만 뜬다.
- 출력은 기존 상한(stdout 1 MiB, stderr 64 KiB)과 응답 크기 예산을 따른다.

## 빌더에게 남긴 것

- 크레이트 안 모듈 배치(`krill_core::git` 아래 하위 모듈 분할), RPC 핸들러 분할(함수 80줄 제한).
- `git_job` 결과 타입의 세부 필드와 CLI 출력 문구.
- 테스트 저장소 구성(로컬 bare 저장소를 origin으로 두는 통합 테스트, gh는 가짜 실행 파일).
- Windows에서 `gh.exe` 탐색과 경로 처리.
