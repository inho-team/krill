# krill GUI 단계 인수 기록

- 기준 설계: [GUI 설계](../superpowers/specs/2026-12-09-krill-gui-design.md)의 "목표" 1~9
- 계획: [1 원격 연결](../superpowers/plans/2026-12-09-krill-gui-1-remote.md), [3 데몬 RPC](../superpowers/plans/2026-12-09-krill-gui-3-daemon-rpc.md), [4 푸시](../superpowers/plans/2026-12-09-krill-gui-4-push.md), [5 데스크톱](../superpowers/plans/2026-12-09-krill-gui-5-desktop.md), [6 모바일](../superpowers/plans/2026-12-09-krill-gui-6-mobile.md), [7 Windows·인수](../superpowers/plans/2026-12-09-krill-gui-7-windows-acceptance.md). 계획 2(화면 스냅샷)는 사용자 결정으로 [재생 정리·크기 소유 설계](../superpowers/specs/2026-12-09-krill-attach-replay-and-size-ownership-design.md)로 대체했다.
- 상태: 계획 1~7 main 반영 완료(`835f01b`). 2026-12-10 기록.
- 판정 기준: "통과"는 자동 검증과 필요한 실기 확인을 모두 마친 목표, "미확인"은 자동 검증은 통과했지만 "남은 일"의 실기 확인을 아직 하지 못한 목표다. 실패한 목표는 없다. 실기 확인은 사용자 결정으로 미확인으로 남기고 이후 확인되면 이 문서를 고친다. 판정은 사용자 확인 뒤 확정한다.

## 목표별 판정

| # | 목표 | 판정 | 근거 | 남은 일 |
| --- | --- | --- | --- | --- |
| 1 | 원격 연결(페어링·암호화·기기 관리) | 통과 | 커밋 `cd6aac2`·`256852a`·`6b0b2e3`·`3bf5ea7`·`0decaf4`와 리뷰 수정. 테스트 `pair_then_resume_lists_terminals`, `revoke_cuts_live_attach`, `paired_device_reconnects_after_daemon_restart`, `stalled_peers_yield_slots_to_resume`, `remote_admin_changes_are_local_only`. 2026-12-09 MacBook에서 Mac mini로 테일넷·LAN 주소 후보 페어링 뒤 원격 `ls` 성공, 시험 기기 해제 확인 | 없음 |
| 2 | macOS 데스크톱 앱(D1·D2·D3, 로컬·원격, 머신 전환) | 미확인 | 계획 5 작업 1~8과 최종 리뷰 후속 5건(`d386c7c`…`d75bfb7`), main 병합 `8a3a336`, `flutter test` 41개와 한국어 현지화 수정 `3765329`. 2026-12-11에 macOS 릴리스 앱을 Orca로 자동화했다. 같은 Mac의 격리 데몬 두 개를 `localhost`로 페어링하고 로컬과 같은 기기 원격을 양방향으로 전환했다. D1은 양쪽에서 셸 탭 생성, 분할, 페인 닫기와 에이전트 탭을 확인했다. 원격 분할 셸에서 `REMOTE_PROFILE_OK`를 확인했다(`fe10cbf2`). D2는 팔레트 검색과 빈 결과, 이동 창으로 다른 space의 에이전트 탭을 여는 동작을 확인했다. D3은 양쪽에서 파일 트리, 변경 목록과 `README.md` diff를 확인했다. 같은 날 후속 시험에서 Rust 설치 안내·분석·거터 실행과 편집기 계획 5의 나머지 검증 결과를 기록했다. [편집기 실기 확인](status.md#실기-확인) | 2026-12-11에 D2의 `⌘⇧P`를 백그라운드로 다시 보냈으나 팔레트가 열리지 않았다. Orca에서 포그라운드 키 입력에 필요한 `--restore-window`를 사용하지 않아 해당 입력은 미확인이다. |
| 3 | Windows 데스크톱 앱(원격 전용) | 미확인 | 계획 7 작업 1·2(`044fc61`, `4837225`)와 리뷰 후속 8건(`cbb3e92`…`d7ec9de`), main 병합 `835f01b`. `flutter test` 90개, Review Focus `windows_first_run_shows_add_machine`, `remote_down_shows_badges_not_crash`, `ctrl_shift_p_opens_palette_on_windows`, `windows_rail_width_44`, `remote_posix_paths_render_unchanged`, `caption_buttons_have_labels`, `windows_terminal_paste_shortcuts_preserve_plain_ctrl_keys`. GitHub Actions windows-latest 테스트·릴리스 빌드 성공, `krill-app-windows-x64.zip`(앱 버전 0.3.0) 산출 | Windows 실기 6항목 |
| 4 | 모바일 앱(M1~M5) | 통과 | 계획 6 작업 1~8과 리뷰 후속 9건(`1b5b045`…`c190a5c`), main 병합 `e3990f3`. `flutter test` 79개, iOS 26.5 시뮬레이터 브리지 통합, Android 15 에뮬레이터 통합, Review Focus `stale_card_is_dropped`, `reply_while_pending_keeps_draft`, `offline_machine_rows_disabled_others_live`, `background_detaches_and_resume_reattaches`, `pair_errors_map_to_copy`. 2026-12-11 에뮬레이터·시뮬레이터 기준으로 ① Android 수동 주소 페어링, ② M1 응답 필요 우선 정렬, ③ M2 승인, ④ Chat 답장, ⑤ iOS·Android 한국어 키보드의 M3 입력을 확인했다. [검증 근거](status.md#2026-12-11-모바일-gui와-android-푸시-인수) | 에뮬레이터 카메라로 인식하지 못한 QR 스캔은 미확인이다. |
| 5 | 화면 복원과 자동 응답 차단 | 통과 | 데몬: `b40b80e`(질의 제거 재생, `replay_bytes`·`live_start`, `resume`). 데스크톱: `replay_answers_are_not_sent`, `pane_reconnects_with_resume`. 모바일: `background_detaches_and_resume_reattaches` | 없음. 1 MiB 꼬리보다 오래된 화면은 복원하지 않음(알려진 제약) |
| 6 | 터미널 크기 소유와 떠날 때 정책 | 통과 | 데몬 `b40b80e`(`desktop`·`phone_driving`·`phone_sized`, reclaim·restore_all·policy), 데스크톱 `phone_driving_blocks_input_until_take_back`, 모바일 정책 시트·터미널 설정 시험과 경합 수정 `a1e3b40`. 2026-12-11 에뮬레이터·시뮬레이터 기준으로 ⑥ iOS 앱을 백그라운드에 둔 뒤 295초에는 49×26을 유지했고, 305초에 데스크톱 CLI 크기 106×32로 복원됐다. | 없음 |
| 7 | Android 푸시 | 통과 | 게이트웨이 `b328055`·리뷰 수정, 데몬 `0986f37`·`6af63cd`, 게이트웨이 테스트 22개, 게이트웨이 하위 경로 수정 `7c37827`. 2026-12-09 Worker·D1 배포 및 Firebase 활성 ARM64 릴리스 APK(versionCode 2002) 빌드. 2026-12-11 에뮬레이터·시뮬레이터 기준으로 ⑦ 화면이 꺼진 상태에서 `blocked`를 수신하고 탭해 M2를 열었다. 릴리스 앱에서 `inbox`는 항목 상세, `decision`은 결정 검토 화면을 열었다. 알림 아이콘 보존 수정 `09122cb9` 뒤 권한 요청과 데몬의 `push=true`를 확인했다. [검증 근거](status.md#2026-12-11-모바일-gui와-android-푸시-인수) | 최초 `inbox` 탭에서 Flutter 렌더링 스레드가 한 번 종료됐다. 두 그래픽 모드의 재시험에서 재현되지 않아 원인은 미확인이다. |
| 8 | 입력(네 플랫폼, 한글 포함) | 미확인 | macOS 자동 시험: 영어·Ctrl-C·방향키·붙여넣기·ABC 전환 통과, `echo 한글 입력 테스트` 셸 출력 정확(MacBook 1회). xterm_plus의 입력기 교체 처리 덕분에 spike B의 자모 분리가 사라짐 | 실물 키보드의 조합 중 표시와 조합 취소(Mac mini 합성 시험에서 `ㄱ` 남음, MacBook은 입력기 전환이 불안정해 미판정). Windows·모바일 입력 |
| 9 | 메모리 | 통과 | 계획 5 작업 8 `measure.py`: 터미널 10개(4개 분할 표시)에서 GUI 129.5 MiB(목표 350), 데몬 6.5 MiB + holder 5.3 MiB(목표 150). 원격 연결 1개당 데몬 +0.3 MB. Android 에뮬레이터 TOTAL PSS는 기존 Debug에서 M1 세션 3개 370,558 KiB, M3 398,279 KiB였다. 2026-12-11 Release APK의 M1 세션 3개에서는 3회 측정한 중앙값이 136,206 KiB였다. | Windows GUI 기록(실기 확인 때) |

## 알려진 제약

- iOS 푸시 없음(Apple Developer 계정 이후).
- relay 없음. 같은 네트워크나 VPN(테일넷 포함)을 전제로 한다.
- macOS·Windows 앱 코드 서명 없음(macOS ad-hoc). Windows는 SmartScreen 경고가 뜨고, Microsoft Visual C++ 재배포 패키지(x64)를 따로 설치해야 한다.
- Android 메모리 측정은 디버그 빌드 에뮬레이터 값이라 실기 릴리스 값과 다를 수 있다.
- 다시 붙을 때 1 MiB 꼬리보다 오래된 화면은 정확히 복원하지 않는다(재생 정리 방식).
- 합성 키 입력으로는 macOS 한글 입력기의 조합 중 표시 경로를 재현할 수 없어, 조합 표시는 실물 키보드로만 판정한다.
