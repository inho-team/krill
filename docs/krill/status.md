# krill 개발 상태

## 2026-12-10 Git 소스 컨트롤

[설계](../superpowers/specs/2026-12-10-krill-git-source-control-design.md)·[계획](../superpowers/plans/2026-12-10-krill-git-source-control.md)대로 데몬 RPC와 `krill git` CLI를 추가했다. GitHub만 지원하고 GUI 연동은 이후 GUI 작업에서 한다.

- RPC: `git.log`, `git.show_commit`, `git.branches`, `git.stage`, `git.unstage`, `git.commit`, `git.push`, `git.checkout`, `git.cherry_pick`, `git.revert`, `git.sequence`, `git.pr`, `git.pr_create`, `git.job`. 이벤트는 `git_changed`, `git_job`.
- `git.status`에 진행 중인 작업(`operation`)과 충돌 파일(`conflicts`)을 추가했다.
- 쓰기는 저장소마다 하나씩 실행하고(`git_busy`), 같은 `request_id`로 다시 보내면 첫 결과를 돌려준다. commit·push·PR 생성은 백그라운드 작업이다.
- 편집기의 `git.show`(커밋 시점 파일 내용)와 이름이 겹쳐 커밋 상세 RPC는 `git.show_commit`으로 정했다. CLI 명령은 `krill git show`다.

미룬 작은 문제: 작업 패닉 시 잠금이 남음, 30초 시간 초과가 `git_failed`로 보고됨, 끊긴 checkout의 `index.lock` 안내 없음, 이미 적용된 커밋의 cherry-pick이 파일 없는 충돌로 보고됨, `--path`를 준 stage 경로가 현재 디렉터리 기준임, `gh auth status`의 모든 실패를 로그인 문제로 안내함.

검증: 병합 뒤 `scripts/check-rust.sh` 통과(테스트 1056개 통과, 실패 0, ignored 5), `cargo build --release --locked` 통과. macOS에서 실행했으며 Windows는 CI에서 확인한다.

## 2026-12-10 편집기 계획 1

### 독립 리뷰 후속

대형 응답이 전송 중이면 연결의 요청 처리가 응답 대기열이 줄어들 때까지 기다린다. 리소스 편집은 마지막 경로의 심볼릭 링크 자체를 처리하며 대소문자만 바뀌는 이름과 열린 문서 경로도 갱신한다. `fs.project_dir`는 등록 루트 안에서 정규화한 프로젝트 폴더를 반환한다.

Git hunk 되돌리기는 실행 전에 미저장 여부를 확인하고 실행 뒤 열린 문서에 디스크 변경을 알린다. 복구 만료 검사는 데몬 시작 시와 5분마다 파일 수정 시각으로 처리한다. 복구한 문서는 저장하거나 되돌릴 때까지 복구 기록을 보관하고, 연결 종료 때 기록하지 못한 버퍼는 정리 주기에 저장을 다시 시도한다.

Windows Rust CI에 실제 파일 감시를 사용하는 상위 폴더 이름 변경 시험을 추가했다. [검증용 초안 PR](https://github.com/inho-team/krill/pull/1)

`doc.save { expect_missing: true }`는 디스크에서 삭제된 파일을 미저장 버퍼의 내용으로 다시 만든다. 경로에 파일이 생기면 충돌을 반환한다. 복구 기록으로 다시 연 문서에도 동일하게 적용한다.

### 작업 3–14

[편집기 계획 1](../superpowers/plans/2026-12-09-krill-editor-1-daemon-files.md)의 작업 3–14를 `dev-inho/krill-ed-daemon`에 구현했다. 클라이언트는 데몬의 파일·설정 RPC, 공유 문서 버퍼와 편집 임대, 24시간 복구, 여러 파일 편집, 열린 문서 감시, 검색 스트리밍과 Git 파일 단위 RPC를 사용할 수 있다.

| 작업 | 변경 | 커밋 |
| --- | --- | --- |
| 3 | 코어 파일 읽기·쓰기, 프로젝트 폴더, 실행 템플릿 | `b4d227c` |
| 4 | 코어 Git blame, 파일 이력, blob 조회, hunk | `4311b70` |
| 5 | 연결 ID, 이벤트 우편함, 큰 응답 | `1e9b7bf` |
| 6 | 프로젝트 경로 검증과 파일·설정 RPC | `c1fc8c5` |
| 7 | 열린 문서 버퍼와 편집 임대 | `45be175` |
| 8 | 미저장 문서 24시간 복구 | `23c6829` |
| 9 | 여러 파일의 텍스트 묶음과 되돌리기 | `94c7249` |
| 10 | 파일 생성·이동·삭제와 열린 문서 이동 | `c249faa` |
| 11 라이선스 | 승인된 CC0-1.0 허용 변경 | `9d17426` |
| 11 | 열린 문서 감시와 외부 변경 반영 | `8894db8` |
| 12 | gitignore 기반 코어 검색 | `c8bf1f6` |
| 13 | 검색 스트리밍, 취소, 파일 목록 RPC | `be37658` |
| 14 | Git blame·파일 이력·blob·hunk RPC | `b406634` |

### 검증

각 작업의 구현 전 새 테스트가 실패하는 것을 확인했다. 각 커밋 전 `CARGO_BUILD_JOBS=4 scripts/check-rust.sh`를 통과했고 최종 실행에서 테스트 841개 통과, 실패 0개, 기존 잠금 테스트 보조 함수 1개 제외를 확인했다. 아키텍처, 포맷, Clippy, rustdoc, `cargo deny check`와 `CARGO_BUILD_JOBS=4 cargo build --release --locked`도 통과했다. macOS에서 실행했으며 Windows 검증은 CI에서 수행해야 한다.

| 검토 항목 | 통과한 테스트 |
| --- | --- |
| 한글과 이모지의 UTF-16 위치 및 서러게이트 보정 | `applies_utf16_ranges_with_hangul_and_emoji`, `position_inside_surrogate_pair_snaps_before` |
| 프로젝트 밖 경로 접근 차단 | `symlink_escape_is_forbidden` |
| 큰 응답과 3 MiB 파일 읽기 | `text_reply_above_one_mib_is_admitted`, `fs_read_three_megabytes` |
| 연결 종료 후 임대 해제와 미저장 버퍼 유지 | `disconnect_keeps_buffer_and_frees_lease` |
| 원자 저장 추적과 자체 저장 이벤트 억제 | `atomic_rename_by_agent_is_seen`, `own_save_does_not_raise_disk_event` |
| 열린 문서 이동과 묶음 적용 실패 시 원상 복구 | `rename_moves_open_doc_buffer_and_lease`, `failed_step_leaves_everything` |
| 마지막 경로 해제 후 감시 스레드 종료 | `watch_thread_exits_when_last_path_is_unwatched` |
| 데몬 전체 검색 한도와 연결 종료 후 취소 | `fifth_search_is_too_many`, `disconnect_cancels_searches` |
| 20,000개 경로의 파일 목록을 1 MiB 응답 예산에서 절단 | `search_files_truncates_by_budget` |
| hunk 복원 시 미저장 문서 보호와 깨끗한 버퍼 갱신 | `revert_hunk_on_dirty_open_doc_is_edit_conflict`, `revert_hunk_reloads_clean_open_doc` |

검색 상한 10,000개와 배치 상한 200개를 테스트했다. macOS 릴리스 빌드에서 50,000줄, 1,299,988바이트짜리 UTF-8 파일의 코어 로드를 21회 반복 측정했다. 편집 가능 상태로 열린 21회의 중앙값은 2.22 ms, 최댓값은 6.97 ms였다.

### 계획 대비 변경

- 승인된 CC0-1.0 허용 변경은 `deny.toml` 단독 커밋으로 반영했다. `notify 9.0.0`의 필수 전이 의존성 `xxhash-rust`가 BSL-1.0이라 승인된 `notify =8.2.2`를 고정했다.
- macOS 26.5.2에서 `notify`의 FSEvents 백엔드가 교체와 후속 쓰기를 누락하는 현상을 재현했다. `notify`의 kqueue 백엔드는 비재귀 감시를 요청해도 주변 경로를 재귀 등록할 수 있어 승인된 `kqueue =1.2.1`의 안전 API로 열린 파일과 바로 위 부모를 감시한다. 그 외 플랫폼의 감시는 `notify`로 동작한다. [notify #937](https://github.com/notify-rs/notify/issues/937), [notify #993](https://github.com/notify-rs/notify/issues/993)
- 모듈 등록과 소켓 작성 경로를 추가해 대형 응답이 실제 전송될 수 있게 했다. 파일 적용은 쓰기 준비와 복구 기록을 사용하며, 문서 감시는 교체된 심볼릭 링크의 범위를 다시 검증한 뒤 읽는다. 큰 `doc.lease`·`doc.revert` 응답을 재요청하면 현재 문서를 읽어 응답하며 변경을 다시 적용하지 않는다. 검색 시작 응답은 첫 검색 이벤트보다 먼저 대기열에 넣는다.
