# krill 개발 상태

## 2026-12-10 편집기 계획 4 독립 리뷰 후속 수정

`dev-inho/krill-ed-desktop`에서 `origin/main`(`e507acc`)을 병합 확인한 뒤 아래 회귀 시험이 먼저 실패하는 것을 재현하고 수정했다. 경로 항목은 Files와 Changes에서 쓰는 앱의 경로 조합만 통일했다. 데몬과 앱 사이의 경로 식별 계약은 별도로 결정한다.

| 수정 | 커밋 | 회귀 시험 |
| --- | --- | --- |
| 재연결 시 확인된 텍스트 기준 재전송, 로컬 충돌 보존, 빈 임대 다시 획득 | `5bfd69d` | `reconnect_replays_on_matching_text_after_version_reset`, `reconnect_preserves_local_text_when_remote_text_differs`, `reconnect_skips_edit_already_present_on_daemon`, `reconnect_auto_leases_free_document_after_remote_update`, `released_remote_lease_keeps_take_lease_available` |
| 전송 불가·파일 크기·일반 오류 처리와 연결이 끊긴 문서 닫기 | `48805d2`, `1217b36` | `too_large_edit_resyncs_and_marks_document_read_only`, `non_transport_edit_rejections_resync_and_notify`, `close_attempts_rpc_while_offline`, `closing_after_daemon_forgot_document_succeeds`, `reconnect_arriving_during_resync_reacquires_lease`, `failed_resync_blocks_edits_until_snapshot_recovers` |
| Files와 DiffTab의 경로 조합 통일 및 Windows 공유 루트 유지 | `5ed8c65`, `c376a8f` | `files_path_matches_diff_path_for_windows_root`, `editor_path_join_preserves_network_share_root` |
| 내 임대의 미저장 문서는 마지막 탭에서만 닫기 확인, 데몬 dirty 반영 | `9810963` | `closing_file_view_preserves_shared_diff_document`, `simultaneous_closes_only_confirm_the_last_shared_view`, `dirty_document_with_remote_lease_closes_without_prompt`, `changed_event_uses_explicit_clean_state`, `legacy_changed_event_uses_snapshot_dirty_state`, `second_device_sees_live_changes` |
| 버전 불일치로 편집을 버릴 때 알림, 스냅샷으로 디스크 상태 복구 | `2a28ad1` | `version_mismatch_reports_discarded_local_edit`, `resync_recalculates_deleted_changed_and_clean_disk_state` |
| 같은 컨트롤러에서 스냅샷 교체, 겹치지 않는 실행 취소·접기와 스크롤 유지 | `7d5ad60` | `full_snapshot_keeps_controller_undo_fold_and_scroll` |
| 현재 코드 줄로 계산한 Git hunk만 되돌리기 | `6791c47` | `revert_rejects_hunk_from_before_latest_edit` |
| 접기 뒤 diff 간격과 히트 테스트에 문서 줄 좌표 사용 | `5c62b45`, `8ce3a75` | `folded_diff_gaps_follow_document_lines` |
| 공유 문서의 편집기마다 문법 강조 갱신 | `27312bf` | `syntax_update_repaints_both_views_of_shared_document` |
| 한글 조합 중 저장 안내, 조합 글자가 있는 탭 닫기 확인 | `406b91b` | `cmd_s_explains_why_composing_text_is_not_saved`, `cmd_w_confirms_when_only_marked_text_is_unsaved` |

macOS에서 `CARGO_BUILD_JOBS=4 scripts/check-rust.sh`를 통과했다. Rust 시험 1,000개 통과, 실패 0개, 기본 제외 5개를 확인했다. 아키텍처·주석 검사, Rust 포맷·Clippy·rustdoc, `cargo deny check`도 통과했다. `CARGO_BUILD_JOBS=4 cargo build --release --locked`의 빌드 경고는 0건이다. `flutter analyze --no-pub` 결과는 0건이다. 릴리스 브리지로 실행한 앱의 `flutter test --no-pub`는 164개, `re_editor` 사본의 같은 검사는 15개가 통과했다.

## 2026-12-10 편집기 계획 4

[데스크톱 편집기 계획](../superpowers/plans/2026-12-09-krill-editor-4-desktop-editor.md)의 작업 1–13을 `dev-inho/krill-ed-desktop`에 구현했다. Files·Changes·터미널 경로에서 로컬 편집기 탭을 열고 문서를 공유할 수 있다. 편집 임대, 명시적 저장과 충돌 비교, 문법 강조, 줄 메모의 에이전트 전송과 Git hunk 작업·blame·이력을 연결했다.

| 작업 | 변경 | 커밋 |
| --- | --- | --- |
| 1 | 승인한 토큰·문구·단축키 | `b80251a` |
| 2 | `re_editor` 원본 사본과 P1–P5 | `d1156c7`, `1d9b1b2` |
| 3 | 사본 좌표·가상 행·편집 묶음·단축키 P6–P11 | `8879ded` |
| 4 | 문서 동기화, 연결 복구, 임대 | `dc891df` |
| 5 | 브리지와 뷰포트 문법 강조 | `faae3a5` |
| 6 | 편집기 위젯, 찾기·접기·줄 편집과 EditorConfig | `b52fc28` |
| 7 | 탭과 Files·Changes·터미널 열기 | `1736012` |
| 8 | 줄 비교와 나란히·한 줄 diff | `340856e` |
| 9 | 저장, 충돌 비교와 닫기 확인 | `42cdc8b` |
| 10 | 줄 메모와 터미널 전송 | `0e4caa0` |
| 11 | Git 거터, hunk 되돌리기·스테이징 | `193fb67` |
| 12 | blame과 파일 이력 | `e7b0238` |
| 13 | 한글 회귀 시험과 profile 측정 도구 | `d3c172d` |

### 검증

macOS에서 `CARGO_BUILD_JOBS=4 scripts/check-rust.sh`를 통과했다. Rust 테스트 1,000개가 통과했고 기본 제외 5개는 잠금 시험 보조 함수 하나와 릴리스 전용 측정 네 개다. 아키텍처 검사, 포맷, Clippy, rustdoc, `cargo deny check`, `CARGO_BUILD_JOBS=4 cargo build --release --locked`를 통과했다. 기존 데몬 런타임 시험이 한 번 실패했으나 전체 재실행에서 통과했다. `flutter analyze` 결과는 0건이며 브리지 라이브러리를 포함한 앱 테스트 142개와 사본의 Flutter 테스트 14개가 통과했다. Cargo 의존성과 Rust `unsafe` 사용처는 추가하지 않았다. Dart 앱은 승인된 `re_editor` MIT 사본과 기존 `material_ui 1.12.0`을 쓴다.

| 검토 항목 | 통과한 테스트 |
| --- | --- |
| 다시 붙을 때 확인된 텍스트를 기준으로 미전송 편집 재전송 | `reconnect_replays_on_matching_text_after_version_reset` |
| 임대 상실·원격 변경 때 미확정 한글 폐기 | `lease_lost_while_composing_drops_marked_text` |
| 외부 변경 배너가 미저장 텍스트 보존 | `disk_change_when_dirty_shows_banner_keeps_text`, `dirty_document_displays_disk_change_banner` |
| 가상 행을 편집·저장 텍스트에서 제외하고 오른쪽 diff 편집 후 재정렬 | `gaps_are_not_text_and_not_caret_targets`, `editing_right_side_keeps_alignment_and_text` |
| 받는 창 종료·질문 대기·한도 초과 때 메모 보존 | `failed_send_keeps_drafts` |
| Git hunk 되돌리기 실행 취소와 개별 스테이징 | `revert_is_undoable_editor_edit`, `stage_sends_overlapping_hunk_only` |
| 실제 Rust 소스의 `fn` 강조 | `real_highlighter_colors_rust_fn` |

실제 편집기 위젯과 모의 macOS 입력 델타를 사용한 한글 조합 시험 7개가 통과했다. 격리된 데몬의 에이전트로 표시된 PTY는 줄 메모 두 개의 브래킷 붙여넣기 바이트를 그대로 받았다. 설치된 한글 입력기와 Claude 화면에서의 실기 확인은 별도로 남아 있다. [실기 체크리스트](install.md#실제-한글-입력-확인)

### 측정과 계획 대비 변경

Graphite 문법색 12개의 `surface.sheet` 대비는 keyword 7.56, string 8.64, comment 4.88, type 9.75, function 8.08, variable 15.46, number 8.96, operator 8.53, punctuation 11.87, constant 11.93, property 10.59, attribute 9.60이다. 모두 4.5:1 이상이라 승인 색을 유지했다. 작업 1 커밋 본문의 variable 값 15.41은 오기다.

M1에서 1만 줄 합성 diff를 7회 계산한 중앙값은 4.039 ms, 최댓값은 18.978 ms였다. macOS 26.5.2의 같은 M1에서 profile 앱을 세 번 비교했다. 이전 앱 `e507acc`와 편집기 앱은 같은 Rust 브리지와 데몬을 사용했고, 각각 임시 셸 한 개를 열었다. 5만 줄 파일은 세 번 모두 편집 가능했다.

```json
{"baseline_mib":115.893,"previous_baseline_mib":98.815,"diff10k_mib":168.159,"closed_mib":110.706,"open50k":{"first_frame_ms":686.735,"build_p95_ms":8.976,"raster_p95_ms":2.532,"editable":true},"pass":false}
{"baseline_mib":116.362,"previous_baseline_mib":99.893,"diff10k_mib":188.644,"closed_mib":110.268,"open50k":{"first_frame_ms":585.022,"build_p95_ms":14.999,"raster_p95_ms":2.767,"editable":true},"pass":false}
{"baseline_mib":101.190,"previous_baseline_mib":114.378,"diff10k_mib":187.690,"closed_mib":103.831,"open50k":{"first_frame_ms":397.781,"build_p95_ms":7.279,"raster_p95_ms":2.144,"editable":true},"pass":false}
```

1만 줄 diff에서 기준 대비 최대 86.50 MiB, 닫고 5초 뒤 최대 2.64 MiB가 늘어 각 한도 100 MiB와 10 MiB를 지켰다. 탭을 열기 전 footprint 차이는 −13.19~+17.08 MiB로 ±3 MiB 범위를 벗어났고 차이의 방향도 바뀌었다. 5만 줄 스크롤은 세 번 중 두 번 build p95 예산 8.33 ms를 초과했다. Raster p95는 세 번 모두 예산 이하였다. 계획의 MacBook M3 Pro 재측정이 남았다.

동일한 5만 줄을 `.rs`와 `.txt`로 열어 강조 경로를 두 번 비교했다. Build p95는 Rust 문법 강조를 켠 경우 7.752/8.406 ms, 일반 텍스트에서 5.084/5.522 ms였다. Dart span 캐시는 화면과 위아래 50줄만 보관하지만, 응답마다 사본의 문단 캐시 전체를 지우고 보이는 문단을 다시 배치한다. 비교 결과는 강조와 문단 재배치 경로가 프레임 비용에 관여함을 보여 준다. 파싱·span 변환·문단 재배치 각각의 비용은 분리 측정하지 않았다. 편집 가능 한도 5만 줄은 유지했다.

- OmD 컴파일러 경로를 찾을 수 없어 `DESIGN.md`와 `tokens.dart`를 직접 맞췄다. 원격 시험 브랜치 `origin/spike/editor-re-editor`가 없어 계획의 시나리오로 IME 시뮬레이터, diff와 측정 도구를 구현하고 실기 항목을 정리했다.
- 사본의 표시 줄 매핑에 상류의 구간별 줄 인덱스를 썼다. 강조 의존성을 제거하면서 사본의 찾기·접기 연산은 Flutter `compute`로 옮겼다. Myers 추적이 편집 거리 2,048을 넘으면 해당 구간을 한 번에 바뀐 것으로 표시해 메모리 사용을 제한한다. [사본 패치](../../app/third_party/re_editor/PATCHES.md)
- 삭제된 파일을 다시 만들 때 계획 1의 `doc.save`에 있는 `expect_missing`으로 다른 프로세스가 복원한 파일을 보호한다. 기존 `git.show`가 이력 비교에 쓰는 16진수 커밋의 첫 부모 표기를 처리하도록 코어 검사를 확장했다. 두 RPC의 이름과 요청 형태는 기존 계약을 사용한다.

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
