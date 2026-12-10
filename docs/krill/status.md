# krill 개발 상태

## 2026-12-10 편집기 계획 2

[편집기 계획 2](../superpowers/plans/2026-12-09-krill-editor-2-lsp.md)의 작업 1–11을 `dev-inho/krill-ed-lsp`에 구현했다. 데몬은 사용자가 설치한 언어 서버를 작업 폴더와 언어별로 실행한다. 여러 연결의 요청과 문서 동기화를 한 LSP 세션으로 보내며, `lsp.status`에서 서버 이름, PID, 기능과 메모리 사용량을 조회할 수 있다. JavaScript와 TypeScript는 서버 인스턴스를 공유한다.

| 작업 | 변경 | 커밋 |
| --- | --- | --- |
| 1 | 프로토콜, 이벤트, 오류 코드와 세션 경로 | `45d2af3` |
| 2 | LSP 메시지 프레이밍과 URI 계약 시험 | `86f726d` |
| 3 | 서버 표, 설정과 PATH·도구 체인 탐색 | `a667f79` |
| 4 | 언어별 작업 폴더와 초기화·문서 동기화 | `5060916` |
| 5 | 연결 범위의 지연 응답 | `489ed68` |
| 6 | 프로세스 실행, 로그 제한과 그룹 메모리 조회 | `992623f` |
| 7 | 요청 ID 다중화, 제한 시간과 취소 | `5de600a` |
| 8 | 서버발 편집 요청, 설정, 진행률과 진단 경로 | `abb4a0a` |
| 9 | 유휴 종료, LRU 상한, 재시작 | `51fd411` |
| 10 | LSP RPC와 문서 관찰자 종단 연결 | `2430840` |
| 11 | 셸 환경 스냅샷과 CLI 명령 | `aef843d` |
| 후속 | 서버 종료 직전 버퍼에 남은 stderr 보존 | `03ae723` |

### 독립 리뷰 후속

서버 리더가 종료돼도 프로세스 그룹에 SIGTERM을 보내고 최대 2초간 기다린 뒤 SIGKILL을 보낸다. 두 신호를 보낸 뒤 리더를 수거하고 `lsp.status`의 PID를 즉시 지운다. 평상시 전송은 파이프가 빌 때까지 기다리며 세션 종료, 연결 끊김과 서버 종료를 확인한다. 전송 마감은 `shutdown`과 `exit`에 적용한다.

`workspace/applyEdit`는 진행 중인 `executeCommand` 또는 `codeAction/resolve`를 보낸 연결을 우선한다. 문서 변경 범위는 각 편집 직전의 텍스트를 기준으로 UTF-16 경계를 보정해 LSP에 보낸다. 작업 폴더를 찾을 때 홈과 그 상위의 Git·언어별 표식을 건너뛴다.

LRU는 열린 문서와 대기 요청이 모두 없는 슬롯을 우선 축출한다. 서버가 내려가면 문서를 연 연결마다 빈 `publishDiagnostics`를 보낸다. 축출된 서버의 문서가 바뀌면 재기동하고 최신 버전의 전체 문서를 보낸다. 열린 문서가 없어도 비정상 종료를 기록하며, 정상 실행이 5분 이어지면 재시작 시도 횟수를 초기화한다.

프레임 상한은 64 MiB로 유지한다. 읽을 때는 실제 도착한 바이트만 버퍼에 넣고, 상한을 초과한 프레임은 작은 버퍼로 소비한다. 초과 프레임에서 인코딩된 크기 4 KiB 이하의 스칼라 ID를 복구하면 해당 요청에만 오류를 보낸다. 편집기에서 열 수 있는 8 MiB 문서는 JSON 이스케이프 후 최대 48 MiB가 될 수 있어 32 MiB 상한은 유효한 전체 문서 동기화를 막을 수 있다.

아홉 항목 모두 구현 전에 회귀 시험의 실패를 확인했다.

| 커밋 | 회귀 시험 |
| --- | --- |
| `69b6cf6` | `kills_stubborn_child_after_leader_exits`, `normal_write_survives_more_than_five_seconds_of_backpressure`, `pid_clears_before_reader_finishes` |
| `5184601` | `apply_edit_prefers_execute_command_over_newer_request` |
| `8ea129b` | `oversized_response_fails_only_its_request`, `oversized_write_fails_only_its_request`, `oversized_envelope_skips_long_keys_and_nested_ids`, `eof_mid_oversized_body_is_unexpected` |
| `d6f5bbc` | `did_change_uses_normalized_sequential_utf16_ranges` |
| `815b5eb` | `ignores_git_at_home_and_markers_above_it` |
| `3abc6b7` | `eviction_prefers_slot_without_documents_or_pending_requests`, `edit_relaunches_evicted_server_with_latest_full_text`, `crashed_server_clears_published_diagnostics`, `stopping_server_clears_diagnostics_for_each_opener`, `workspace_crash_without_open_documents_keeps_history`, `sustained_running_resets_restart_attempts` |

수정 전 병합을 실행했으며 `origin/main`은 이미 브랜치에 포함돼 있었다. macOS arm64에서 `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh`를 실행했다. 아키텍처, 주석, 포맷, Clippy, rustdoc, `cargo deny check`를 통과했고 Rust 테스트는 1,106개 통과, 실패 0개, 기본 제외 6개였다. `CARGO_BUILD_JOBS=4 cargo build --release --locked`는 경고 0건으로 통과했다. 앱 파일 변경이 없어 `flutter analyze`와 `flutter test`는 생략했다.

### 검증

각 작업의 구현 전 실패를 확인했다. 최종 macOS arm64 실행에서 `CARGO_BUILD_JOBS=4 RUST_TEST_THREADS=1 scripts/check-rust.sh`는 테스트 1,091개 통과, 실패 0개, 기본 제외 6개였고 아키텍처, 포맷, Clippy, rustdoc, `cargo deny check`도 통과했다. `CARGO_BUILD_JOBS=4 cargo build --release --locked`는 컴파일 경고 없이 통과했다. 병렬 실행에서 기존 에이전트 CLI 시험의 간헐적인 타임아웃을 확인해 최종 실행은 직렬로 했다. Windows 런타임 확인에는 Windows CI 환경이 필요하다.

- `crash_loop_gives_up_after_three`, `restart_reopens_open_documents`를 통과했다.
- `fourth_server_evicts_least_recently_used`, `idle_stop_waits_for_close_and_ten_minutes`, `no_threads_without_servers`와 `stop_reaps_server_and_allows_respawn`을 통과했다.
- `deferred_reply_does_not_block_next_request`에서 10초 요청이 진행 중일 때 같은 연결의 `ls`와 임대를 가진 문서의 `doc.change`가 1초 안에 끝났다. `cancel_from_same_connection_while_pending`에서 원 요청이 `lsp_cancelled`를 받고 취소 알림이 서버에 전달됐다.
- `apply_edit_owner_disconnect_rejects`, `apply_edit_token_expires`와 `reply_with_foreign_token_is_not_found`를 통과했다.
- `uri_round_trips_non_ascii`, `diagnostics_match_differently_encoded_uri`와 `late_opener_gets_last_diagnostics`를 통과했다.
- `finds_server_in_toolchain_dir_without_path`, `snapshot_path_wins`와 `missing_server_is_reported_with_install_command`를 통과했다.
- 릴리스 `krill editor env --json`으로 허용 목록, 파일 권한 `0600`, 새 디렉터리 권한 `0700`과 동일 환경 재저장 시 수정 시각 유지를 확인했다.

설치돼 있던 Apple clangd 21.0.0으로 `clangd_hover_round_trips`를 별도로 실행했다. hover 응답과 종료를 확인했고, `lsp.status`가 보고한 서버 footprint는 12,469,248바이트였다.

`measure --quick`을 사용해 LSP 런타임 연결 전후의 디버그 데몬을 비교했다. 두 터미널을 사용했고 각 단계의 세 표본에서 중앙값을 취했다.

| LSP 미사용 footprint | 연결 전 | 연결 후 |
| --- | --- | --- |
| 유휴 코어 | 2,545 KiB | 2,529 KiB |
| 유휴 코어와 holder | 4,802 KiB | 4,802 KiB |
| tail 적재 시 코어와 holder | 9,330 KiB | 10,850 KiB |

### 구현에서 조정한 점

- 동시 프로세스 상한은 3개이고 마지막 열린 문서와 진행 중 요청이 사라진 서버는 10분 안에 종료한다. 설정으로 두 상한을 낮출 수 있다. 새 프로세스는 LRU로 내린 서버가 종료된 뒤 시작한다.
- macOS의 `platform/macos.rs`에서 `libc::proc_listpids`를 호출하는 두 `unsafe` 블록을 추가했다. 버퍼 크기를 조회한 뒤 정렬된 쓰기 버퍼를 넘겨 서버 프로세스 그룹의 PID를 수집한다.
- 문서 관찰자로 등록된 관리자가 문서 저장소를 간접 참조할 때 약한 참조를 사용했다. 계획 1에서 준비한 네 문서 저장소 메서드는 그대로 호출하며, 해당 메서드의 미사용 lint 예외를 Windows에만 적용했다.
- CLI와 코어가 같은 환경 변수 목록을 쓰도록 `krill-protocol`에 두었다. CLI 시험에서 데몬과 같은 파서로 스냅샷을 읽기 위해 기존 워크스페이스 크레이트 `krill-core`를 개발 의존성으로 추가했다. 언어 서버 설치와 새 외부 의존성 추가는 없었다.

## 2026-12-10 macOS 27 브리지 로딩

수정 전 release 빌드에서 Cargo 1.96.1은 rustc에 `-C strip=debuginfo`를 전달했다. 이때 Rust에 포함된 LLVM 22.1.2가 Mach-O의 `__LINKEDIT`를 다시 쓰면서 홀수 개의 간접 심볼 뒤에 오는 문자열 표를 8바이트 경계에 맞추지 않았다. macOS 27.2.1의 dyld는 macOS 27.2 SDK로 빌드한 dylib의 해당 배치를 거부했다. [Rust 이슈 #157750](https://github.com/rust-lang/rust/issues/157750), [LLVM 수정 #203680](https://github.com/llvm/llvm-project/pull/203680)

`krill-bridge`의 release 프로필에서 strip을 끄고 Apple 링커가 만든 배치를 유지한다. `app/tool/build.sh`는 원본을 검사하고 Xcode는 복사와 서명이 끝난 번들 사본을 검사한다. 검사는 각 Mach-O 아키텍처의 `LC_SYMTAB`과 `LC_DYSYMTAB` 오프셋이 8의 배수가 아니면 빌드를 실패시킨다. macOS 앱 CI는 두 검사를 실행하고, 릴리스 워크플로는 arm64와 x86_64 브리지를 각각 빌드해 검사한다.

M3 Pro와 Apple ld 27106.1에서 `cargo build --locked --release -p krill-bridge`로 빌드한 arm64 브리지의 `stroff`는 25,042,668에서 25,097,312로 바뀌었다. 간접 심볼은 수정 전후 모두 303개였으며, 수정 후 간접 심볼 표와 문자열 표 사이에 4바이트 패딩이 생겼다. 수정 전에는 정렬 검사와 `ctypes.CDLL`이 실패했고 수정 후에는 모두 통과했다. `LC_DYSYMTAB.indirectsymoff`를 4바이트 옮긴 파일과 정렬이 어긋난 슬라이스를 포함한 유니버설 dylib도 정렬 검사가 거부했다.

워크스페이스 전체를 release 빌드하고 `flutter build macos --profile`로 번들에 넣은 브리지는 `stroff`가 25,300,104였으며, 서명 검증과 정렬 검사, `ctypes.CDLL`을 통과했다. 로컬 데몬과 분리한 환경에서 앱 창이 열리고 해당 PID가 번들 dylib를 로드했으며 앱 로그에 브리지 초기화 오류가 없었다. 확인 뒤 해당 PID만 `SIGTERM`으로 종료했다. arm64와 x86_64 교차 빌드 및 두 아키텍처를 합친 dylib의 정렬 검사도 통과했다.

`CARGO_BUILD_JOBS=6 scripts/check-rust.sh`는 테스트 988개를 통과했고 5개는 기존 설정에 따라 제외했다. `cargo build --release`는 경고 없이 통과했다. Flutter 3.50.1에서 `flutter analyze`는 진단 0건이었으며, Profile 번들의 dylib를 지정한 `flutter test`는 네이티브 브리지 테스트를 포함해 91개를 통과했다. `app/tool/build.sh`로 만든 Release 번들도 서명 검증, 정렬 검사, `ctypes.CDLL`을 통과했다. Xcode는 두 앱 빌드에서 플러그인의 지원 중단 예정 API와 툴체인 검색 경로에 관한 경고를 출력했다.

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
