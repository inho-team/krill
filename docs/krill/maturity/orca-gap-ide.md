# krill IDE 성숙도 조사

Orca v1.4.295 (`4eaacae04356849f4e104fa013bbd31551631ed6`)와 krill (`dca6471ba4c7dfb4dcba39a7d024ae78792d8e13`)의 소스를 대조했다. 각 근거의 경로는 해당 저장소 루트 기준이다. `없음`은 확인한 제품 진입점과 관련 코드에서 해당 구현을 찾지 못했다는 뜻이다. 실행 시험과 메모리 계측은 수행하지 않았다.

S는 한 컴포넌트나 처리 경로의 수정, M은 앱과 데몬의 연동 또는 여러 경로의 수정, L은 새 프로토콜이나 편집 상태 전반의 변경을 뜻한다. 메모리 영향은 제안한 범위를 구현했을 때의 유휴 상주 메모리 추정치다. `없음`에는 기능을 사용하는 동안만 필요한 버퍼·프로세스가 포함된다. P0은 정확성 또는 데이터 손실 위험, P1은 일상 사용의 마찰, P2는 편의 개선이다. `03-requirements.md:32`, `:41–45`의 결정을 따라 Electron, 플러그인 호스트, 여러 forge의 도입은 권고에서 제외했다.

## 1. 파일 탐색기

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 외부에서 만든 파일과 폴더를 트리에 자동으로 반영한다. 구독 실패와 이벤트 유실 후 펼친 경로를 다시 읽는다. | `src/main/runtime/files/watch/file-watcher-host.ts:106–148,151–185`는 배치당 최대 200개를 처리하고 중단·초과 시 overflow를 알린다. `src/renderer/src/components/right-sidebar/file-explorer/watching/file-explorer-coverage-debt.ts:73–111`은 재확인 상태를 기록하고 일부 경합에 한 번만 재시도한다. | `app/lib/desktop/side_panel.dart:95–110,135–136,341–358`은 패널 초기화와 폴더 펼치기 때 목록을 읽는다. `crates/krill-daemon/src/editor/docs.rs:239–249`의 감시는 열린 문서에 연결된다. | 에이전트가 만든 파일을 보려면 Files 패널을 다시 열거나 하위 폴더를 접었다 펼쳐야 한다. | M | 증가(활성 경로의 감시 핸들과 이벤트 버퍼) | P1 |
| 펼친 트리 전체를 한 목록으로 가상화하고 큰 디렉터리의 다음 페이지를 읽는다. | `src/renderer/src/components/right-sidebar/file-explorer/panel/FileExplorerVirtualRows.tsx:156–162`는 보이는 행만 만든다. `src/renderer/src/components/right-sidebar/file-explorer/tree/use-file-explorer-load-more.ts:35–62`는 큰 원격 폴더의 끝에 접근할 때 다음 페이지를 요청한다. `src/renderer/src/components/right-sidebar/file-explorer/tree/file-explorer-directory-load.ts:55–79,94–117`은 재조회 중 기존 행을 유지하며 최신 요청만 반영한다. | `crates/krill-daemon/src/server/methods/fs.rs:13–35,63–81`은 이름순 최대 2,000개와 응답 바이트 상한을 둔다. `app/lib/desktop/side_panel.dart:304–314,355–382`는 루트 행을 가상화하지만 하위 행은 `Column`에 한꺼번에 만들고 잘림 표시만 제공한다. | 큰 폴더의 뒤쪽 항목에 탐색기로 접근할 수 없다. 펼친 하위 트리가 커지면 위젯 생성 비용이 늘어난다. | L | 없음(열린 패널의 페이지와 가상 행에 한정) | P1 |
| 점 파일, Git 무시 파일, 파일 감시 제외 규칙을 각각 적용한다. | `src/renderer/src/components/right-sidebar/file-explorer/tree/useFileExplorerVisibleRowProjection.ts:145–181,193–199`는 펼친 경로에서 Git 무시 여부를 조회해 숨기거나 표시한다. `src/shared/file-watch/watcher-ignore-dirs.ts:1–17`은 `node_modules`, `target` 등 변경이 잦은 경로를 감시에서 제외하며 macOS의 앞 8개 제한을 명시한다. | `crates/krill-daemon/src/server/methods/fs.rs:38–60`은 `.git`만 목록에서 빼고, `crates/krill-core/src/search.rs:62–84`는 검색에 Git 무시 규칙을 적용한다. | 트리에 빌드 출력이 섞인다. 탐색기에 보이는 항목이 검색에는 나오지 않는 이유를 화면에서 파악하기 어렵다. | M | 없음(패널이 열렸을 때 보이는 경로만 조회) | P1 |
| 파일 탐색기에서 이름 변경과 삭제를 수행하고 열린 편집본을 보호한다. | `src/renderer/src/components/right-sidebar/file-explorer/mutations/useFileDeletion.ts:87–107,125–162`는 원격 영구 삭제를 확인하고, 미저장 편집본을 먼저 저장하며, 삭제 성공 후 복구 동작을 등록한다. | `app/lib/desktop/side_panel.dart:316–354`의 파일 행은 선택·열기·폴더 펼치기를 수행한다. `crates/krill-daemon/src/server/methods/editor/apply.rs:28–48,76–108`에 생성·이름 변경·삭제에 쓸 수 있는 경로가 있다. | 탐색 중 간단한 파일 작업도 터미널로 전환해서 해야 한다. 기존 편집 RPC에 연결하면 경로 검사와 충돌 처리를 재사용할 수 있다. | M | 없음(삭제 복구는 디스크 보관 기준) | P2 |

## 2. 빠른 열기

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 초기 목록이 잘리면 서버에서 현재 검색어를 적용한다. 서버는 상위 후보만 반환한다. | `src/renderer/src/components/file-actions/quick-open/quick-open-file-list.ts:110–128,185–211,267–272`는 로컬 목록이 잘릴 때 재검색하며 원격은 120ms 지연 후 상위 32개를 요청한다. 닫거나 검색어를 바꾸면 요청을 취소한다. `src/shared/quick-open/quick-open-result-heap.ts:12–26`은 상위 후보용 힙을 유지한다. | `crates/krill-core/src/search/files.rs:18–33`은 전체 트리를 순회해 최대 50,000개를 유지한다. `crates/krill-daemon/src/server/methods/editor/search.rs:75–94`에서 응답 크기만큼 자르고, `app/lib/editor/desktop/quick_open.dart:35–62,76–99`에서 최대 10,000개를 받아 일치 항목을 매 입력마다 정렬한다. | 큰 저장소에서는 이름을 정확히 적어도 앞쪽 목록에 없는 파일을 찾지 못한다. 원격 연결에서는 검색에 쓰지 않을 경로도 먼저 가져온다. | M | 없음(요청 중 상위 후보만 보관) | P1 |
| 실패·빈 목록·잘림을 구분하고 최근 경로의 유효성을 확인한다. | `src/renderer/src/components/file-actions/quick-open/quick-open-file-list.ts:219–270,299–306`은 목록의 잘림, 오류, 최근 경로 확인 결과를 따로 유지한다. `src/renderer/src/components/file-actions/quick-open/quick-open-history-ranking.ts:7–34`은 검색어가 있을 때도 최근 항목을 순위에 반영한다. | `app/lib/editor/desktop/quick_open.dart:29–33,51–67,80–99,184–217`은 실패를 처리하는 분기에서 목록을 유지하고 오류 상태를 표시하지 않는다. 최근 경로는 빈 검색어에서만 추가하며 같은 루트인지 검사한다. | 연결 오류가 빈 결과처럼 보이고, 삭제된 최근 항목은 선택한 뒤에야 열 수 없음을 알게 된다. | S | 없음 | P1 |
| 절대 경로와 `path:line:column`을 구분하고, 콜론이 들어간 실제 파일명을 선택할 수 있게 한다. | `src/shared/quick-open/quick-open-query-target.ts:6–32`, `src/renderer/src/components/file-actions/quick-open/quick-open-file-navigation.ts:46–75,149–175`에서 위치와 실제 경로를 구분한다. | `app/lib/editor/search/path_fuzzy.dart:20–30`에서 위치 접미사를 해석하고, `app/lib/editor/desktop/quick_open.dart:104–112`는 결과 경로에 루트를 결합한다. `app/lib/editor/desktop/path_links.dart:27–39`는 입력 경로를 루트 아래 상대 경로로 결합한다. | 빌드 로그에서 복사한 절대 경로의 파일을 빠른 열기에 바로 입력하면 후보에 없을 수 있다. | S | 없음 | P2 |

## 3. 저장소 검색과 바꾸기

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 검색 결과에 완료·시간 초과·부분 결과·실패를 구분해 전달한다. | `src/shared/file-search/text-search.ts:32–40,47–77`은 `rg --no-config --json --hidden`과 5 MiB 파일 한도, 결과 2,000건, 15초 제한을 둔다. `src/main/ripgrep/bundled-ripgrep-text-search.ts:188–229`는 작업 경로가 사라졌는지와 실행 파일의 문제를 구분하고 시간 초과를 잘림으로 처리한다. `src/shared/ripgrep/ripgrep-search-diagnostics.ts:44–60`은 오류 전에 얻은 결과를 부분 결과로 돌려준다. | `crates/krill-core/src/search/text.rs:41–69,88–105`는 ripgrep 계열 Rust 라이브러리를 쓰며 파일 탐색 및 읽기 오류 일부를 건너뛴다. `crates/krill-daemon/src/editor/search.rs:117–146`에서 검색 본체 오류는 로그에만 남기고 마지막 이벤트에 `truncated: false`를 실을 수 있다. | 접근 거부나 탐색 중 경로가 사라지면 사용자가 결과를 전체 검색으로 해석할 수 있다. 취소 가능한 기존 검색에 실행 시간 예산과 종료 사유를 추가할 수 있다. | M | 없음 | P1 |
| 검색이 중단됐거나 잘렸다면 바꾸기 가능한 범위를 명시한다. | `src/shared/file-search/search-result-transport-budget.ts:8–30`과 `src/main/ripgrep/bundled-ripgrep-text-search.ts:217–229`는 응답 상한과 시간 초과를 불완전한 결과로 표현한다. 조사한 Orca 저장소 검색 경로의 일괄 바꾸기 구현은 없음. | `app/lib/editor/search/search_model.dart:161–186`은 이전 결과를 남긴 채 중단하고 `running=false`로 바꾼다. `app/lib/editor/desktop/search_view.dart:91–108,150–158,214–217,259–260`은 중단·잘림 결과의 일부만 남아도 ‘모두 바꾸기’를 활성화하고 그 결과를 대상으로 계획을 만든다. | 사용자가 전체 일치 항목을 변경했다고 판단할 수 있으나 일부 파일이나 일치 항목이 남는다. 미리보기와 해시 검증은 적용 대상 파일을 보호한다. | S | 없음 | P0 |
| 파일 그룹 내부까지 검색 결과 행을 가상화한다. | `src/renderer/src/components/right-sidebar/file-explorer/combined-search/CombinedSearchResults.tsx:49–65`는 검색 결과에 행 가상화를 사용한다. `src/shared/file-search/text-search-match-accumulator.ts:6`은 밀집 결과의 문맥 중복을 제한한다. | `app/lib/editor/desktop/search_view.dart:272–299`는 파일 그룹을 가상화하지만 그룹의 일치 항목 위젯을 모두 생성한다. `crates/krill-core/src/search.rs:16–25`의 결과 상한은 10,000건이다. | 한 파일에 결과가 몰리면 첫 그룹을 열 때 화면이 지연될 수 있다(추정). | M | 없음(생성하는 결과 위젯이 줄어듦) | P1 |

## 4. 편집기 탭과 미저장 상태

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 마지막 문서 연결이 닫히기 전에 편집 중 초안을 디스크에 체크포인트로 남긴다. | `src/renderer/src/lib/workspace/persistence/workspace-session.ts:126–165`는 쓰기 가능한 탭의 초안과 디스크 기준 서명을 저장 데이터에 포함한다. `src/renderer/src/lib/workspace/persistence/session-write-subscriber.ts:184–191,255–307`는 변경을 모아 기록한다. `src/renderer/src/store/slices/editor/hydration/hydrated-editor-session-state.ts:107–117`에서 초안을 복원한다. | `crates/krill-daemon/src/editor/docs.rs:414–449`에서 편집은 메모리 버퍼를 바꾼다. `crates/krill-daemon/src/editor/docs.rs:302–355`의 미저장 기록은 마지막 연결의 닫기·연결 해제에 의존한다. | 문서를 연 상태에서 데몬이 강제 종료되면 마지막으로 저장하거나 복구 파일을 남긴 뒤의 변경을 잃을 수 있다. 클라이언트 연결만 끊기면 기존 복구 경로를 탄다. | M | 없음(문서별 버전과 제한된 쓰기 큐) | P0 |
| 파일 탭의 정체성, 활성 탭과 보기 상태를 복원한다. 원래 작업 폴더가 사라진 초안도 꺼낼 수 있게 한다. | `src/renderer/src/lib/workspace/persistence/workspace-session.ts:126–165,178–211`은 열린 파일과 활성 상태를 기록한다. `src/renderer/src/components/editor/model-lifetime/retention/stranded-editor-draft-recovery.ts:10–25,43–63`은 복원할 수 없는 작업 폴더의 초안을 제목 없는 탭으로 옮기고 실패하면 사본을 유지한다. `src/renderer/src/components/editor/model-lifetime/retention/editor-view-state-cache.ts:4–25,41–47`은 보기 상태 캐시에 상한을 둔다. | `app/lib/editor/desktop/editor_tabs.dart:125–165,235–269`는 파일 탭과 선택을 앱 모델에 보관한다. `app/lib/model/layout_editor.dart:35–46,74–83`의 저장은 데몬 레이아웃의 공간과 터미널 탭을 다룬다. `crates/krill-daemon/src/editor/docs.rs:260–268`은 파일을 열 때 경로로 초안을 조회한다. | 재시작마다 파일 작업 위치를 다시 찾아야 한다. 원래 경로를 열 수 없으면 경로 기반 복구도 별도 진입점이 필요하다. | L | 없음(복원 목록·뷰 상태 수와 크기 제한) | P1 |

## 5. 저장과 디스크 변경

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 외부 변경 감시 실패 때 열린 문서의 상태를 다시 확인한다. | `src/renderer/src/components/editor/external-changes/watching/editor-external-watch-overflow.ts:75–106,139–189`는 열린 탭을 모아 확인하고 오래된 결과를 거른다. `src/renderer/src/components/editor/external-changes/watching/editor-external-watch-disk-verification.ts:31–45,59–104`는 디스크 재읽기를 합치고 같은 경로의 진행 중 읽기를 공유한다. | `crates/krill-daemon/src/editor/watch/portable.rs:134–173`은 overflow에서 열린 파일을 재확인한다. `crates/krill-daemon/src/editor/watch/macos.rs:149–155`, `crates/krill-daemon/src/editor/watch/portable.rs:88–92`의 등록 실패는 로그 경로로 간다. `crates/krill-daemon/src/editor/docs.rs:520–533`의 재읽기 I/O 실패도 로그로 끝난다. | 등록과 읽기에 일시적인 문제가 생긴 뒤 최신 디스크 내용을 확인하는 데 다시 열기나 저장 시점의 해시 검사가 필요할 수 있다. | M | 없음(이미 열린 문서를 대상으로 필요한 때만 재확인) | P1 |
| ‘파일 삭제’, ‘형식·크기 변경’, ‘읽기 오류’를 구분하고 현재 버퍼에서 다시 읽을 수 있게 한다. | `src/renderer/src/components/editor/external-changes/ExternalFileChangeBanner.tsx:195–241`은 비교, 디스크에서 다시 읽기, 덮어쓰기, 내 편집 보관을 조건에 따라 보여 준다. | `crates/krill-daemon/src/editor/docs.rs:520–549,756–760`은 감시 중 바이너리·크기 초과도 해시 없는 상태로 알리지만 저장 시 디스크 내용을 별도로 확인한다. `app/lib/editor/document.dart:598–612`는 해시가 없으면 삭제 상태로 표시한다. `app/lib/editor/desktop/editor_view.dart:298–329`의 배너는 비교 동작을 제공한다. | 에이전트가 파일을 생성물이나 큰 파일로 교체하면 삭제됐다는 잘못된 표시를 볼 수 있다. | M | 없음 | P1 |
| Windows에서 저장 파일 교체를 일시적으로 막는 오류만 짧게 재시도한다. | `src/main/filesystem/local-file-io/local-disk-bytes-replace.ts:75–88`은 바이트 저장의 임시 파일 교체에 Windows 재시도를 적용한다. `src/shared/file-write/windows-retry-file-operations.ts:5–6,29–50,100–106`은 해당 오류 코드와 상한을 한정한다. | `crates/krill-core/src/editor/file.rs:125–147`에서 동기화한 임시 파일을 한 번 `rename`한다. `crates/krill-daemon/src/editor/docs.rs:464–475`에서 기준 해시를 확인한 후 교체한다. | 백신이나 외부 프로그램이 파일을 잠깐 잡으면 저장을 다시 눌러야 할 수 있다(추정). 재시도할 때마다 기준 해시를 재확인할 수 있다. | S | 없음 | P2 |
| 자동 저장을 선택한 경우 경로 변경, 충돌, Git에서 변경 버리기와 저장 예약을 조율한다. | `src/renderer/src/components/editor/autosave/editor-autosave-controller.ts:126–167`은 변경 작업 중 자동 저장을 보류하고 진행 중인 저장을 정리한다. `src/renderer/src/components/editor/autosave/editor-non-utf8-autosave-pause.ts:9–35`는 비 UTF-8 변환을 자동 저장에서 멈추고 한 번 안내한다. | `app/lib/editor/desktop/editor_tab_view.dart:480–486`, `app/lib/editor/document.dart:478–546`에 명시적 저장과 저장 중 편집 동기화가 있다. 자동 저장 경로는 없음. | 자주 저장하는 작업에서 클릭이나 단축키를 줄일 수 있다. 초안 체크포인트와 별개로, 저장 중 충돌을 처리할 수 있을 때 선택 기능으로 제공할 가치가 있다. | M | 없음(변경된 활성 문서에만 예약) | P2 |

## 6. 대형 파일, 인코딩, 줄 끝

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 편집 한도를 넘긴 일반 파일을 읽기 전용으로 확인할 경로와 정확한 오류를 제공한다. | `src/main/filesystem/local-file-io/filesystem-file-content-inspection.ts:16,30–68`의 로컬 텍스트 읽기는 최대 50 MiB다. `src/renderer/src/runtime/files/reads/runtime-paged-file-read.ts:84–125,207–231`은 원격 미리보기의 단일 응답이 클 때 분할 전송하고 전후 메타데이터를 비교한다. 이 경로는 수신한 파일 전체를 버퍼에 조립한다. | `crates/krill-core/src/editor.rs:7–14`의 편집 한도는 5 MiB/50,000줄, 읽기 한도는 8 MiB다. `crates/krill-core/src/editor/file.rs:65–87`이 이를 집행한다. `app/lib/editor/document.dart:176–183`, `app/lib/editor/desktop/editor_view.dart:251–270`은 읽기 한도 초과를 일반 열기 오류로 표시한다. | 큰 로그나 생성물을 앱 안에서 열 수 없고 실패 원인을 알기 어렵다. 크기와 외부 열기를 먼저 제공하고, 열람이 필요하면 범위 읽기로 상한을 유지할 수 있다. | M | 없음(읽는 페이지의 버퍼만 유지하는 구현 기준) | P1 |
| 비 UTF-8 텍스트를 형식별로 구분하고 Git diff에서 읽을 수 있게 한다. | `src/renderer/src/components/settings/editor/DiffFileEncodingSettings.tsx:39–51,77–86`은 Git diff 인코딩과 자동 추정 설정을 제공한다. `src/main/git/source-control/diffs/git-diff-text-encoding.ts:39–89`는 UTF-16 BOM, 명시 인코딩, 신뢰도 임곗값을 적용한다. | `crates/krill-core/src/editor/file.rs:77–87`, `crates/krill-daemon/src/server/methods/git.rs:290–297`은 NUL 또는 유효하지 않은 UTF-8을 바이너리로 분류한다. `app/lib/editor/desktop/editor_view.dart:251–270`은 이를 바이너리 메시지로 표시한다. | 기존 인코딩으로 된 소스와 텍스트를 확인할 때 다른 앱을 써야 한다. 우선 읽기 전용 디코딩을 도입하면 파일 바이트를 보존할 수 있다. | M | 없음(기능 사용 중 디코딩) | P2 |
| 기존 CRLF를 유지하면서 한 줄짜리 문서에서 새 줄의 기본값을 고르는 방법을 제공한다. | `src/shared/editor/saving/editor-end-of-line.ts:1–14`는 자동·LF·CRLF를 제공한다. `src/renderer/src/components/editor/model-lifetime/buffer-text/existing-file-line-ending.ts:6–39`는 공유·교체 모델에 기존 줄 끝을 전달한다. | `app/lib/editor/document.dart:739–750`은 받은 텍스트에 CRLF가 있는지 검사한다. `app/lib/editor/editorconfig.dart:45–54`의 결과는 들여쓰기 방식과 폭이다. | 줄 끝이 아직 없는 새 파일에 처음 줄바꿈을 추가할 때 프로젝트의 CRLF 규칙을 지정하기 어렵다. 기존 CRLF 파일을 처리하는 경로는 있다. | S | 없음 | P2 |

## 7. Diff와 소스 컨트롤

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 터미널·에이전트가 바꾼 Git 상태를 보고 있는 화면에 반영한다. index 잠금과 연속 이벤트도 다룬다. | `src/main/ipc/worktrees/git/worktree-git-common-primary-watch.ts:153–165`는 Git 공통 디렉터리를 감시한다. `src/main/git/source-control/status/status-read.ts:124–152`는 공유 조회 안에서 index 잠금 해제를 기다린다. `src/renderer/src/components/right-sidebar/source-control/sync/use-worktree-git-status-observation.ts:42–51,74–123`은 125ms 지연, 최소 3초 간격, 60초 안전 재조회와 가시성 조건을 둔다. | `app/lib/scm/scm_model.dart:72–85,142–173,211–228`은 초기 로딩, 재연결, 데몬 Git 이벤트 때 갱신한다. `crates/krill-daemon/src/git_ops.rs:195–218`에서 데몬 작업이 변경 이벤트를 발행한다. `crates/krill-core/src/git/status.rs:15–42`는 잠금 대기 없이 status를 실행한다. | 에이전트가 파일을 바꾸거나 CLI로 stage·commit 하면 Changes 화면이 최신 상태를 놓칠 수 있다. | M | 증가(활성 Git 루트 감시와 최소 상태) | P1 |
| 큰 diff에 계산 한도와 표시 한도를 따로 둔다. | `src/shared/source-control/diff/large-diff-render-limit.ts:1–2,108–128`은 한쪽 120,000줄, 합계 600만 자에서 표시를 제한한다. `src/renderer/src/components/editor/diff/large-files/LargeDiffFallback.tsx:38–91`은 초과 이유와 크기를 표시한다. `src/renderer/src/components/editor/diff/large-files/useDiffViewerLargeDiffLifecycle.ts:98` 부근은 작은 diff로 돌아올 때 큰 모델 재사용을 막는다. | `app/lib/editor/line_diff.dart:12–15,28–56`은 4,000줄을 넘으면 isolate에서 계산하고 Myers 추적 깊이를 2,048로 제한한다. `app/lib/editor/desktop/diff_view.dart:129–136`은 계산한 hunk를 화면 레이아웃으로 바꾼다. | 줄은 적지만 한 줄이 긴 diff나 서로 다른 큰 파일에서 요약과 원인 안내가 필요하다. krill의 계산 제한은 유지할 가치가 있다. | M | 없음(렌더링 중 최대 할당을 줄임) | P1 |
| 여러 파일의 변경을 한 리뷰 화면에서 넘겨 보되 보이는 파일의 본문만 읽는다. | `src/renderer/src/components/editor/combined-diff/load-sections/combined-diff-load-scheduler.ts:15–21,50–87`은 최대 세 파일을 동시에 읽고 화면을 벗어난 대기 요청을 구분한다. `src/renderer/src/components/editor/diff/monaco-view/diff-editor-hide-unchanged-options.ts:3–9`는 변경 없는 구간 접기를 지원한다. | `app/lib/desktop/side_panel.dart:403–415`, `app/lib/editor/desktop/editor_tab_view.dart:451–455,526`은 파일별 diff 탭으로 연결한다. 묶음 diff 경로는 없음. | 에이전트가 수정한 파일을 검토할 때 파일마다 탭을 열고 선택 위치를 다시 찾는다. | L | 없음(활성 리뷰 화면에서만 제한된 캐시 사용) | P2 |
| 충돌을 해결한 뒤 merge·rebase 작업을 마치거나 중단할 수 있게 한다. | `src/main/git/source-control/mutations/git-conflict-operation.ts:75–109`는 중단을 지원하고 rebase 작업의 식별자를 검증한다. `src/main/git/source-control/mutations/rebase-continue.ts:29–48,59–74,144–148`은 표시한 중단 지점과 index 상태를 확인한 후 계속하거나 빈 커밋으로 분류한다. | `app/lib/scm/scm_panel.dart:211–216,238–245`은 merge·rebase 중 stage와 충돌 표시를 제공한다. `app/lib/scm/scm_model.dart:112–119`와 `crates/krill-core/src/git/pick.rs:57–70,87–93`는 계속·건너뛰기·중단을 cherry-pick과 revert로 한정한다. | 앱에서 충돌 파일을 정리한 뒤 진행을 마치려면 터미널로 가야 한다. 오래된 확인창으로 다음 rebase를 조작하지 않도록 작업 식별자를 확인할 수 있다. | M | 없음 | P1 |

## 8. LSP

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 조사 범위에서 Orca가 앞선 범용 LSP 기능을 확인하지 못했다. 마지막 관련 문서를 닫은 뒤의 워커 회수 방식은 비교할 수 있다. | `src/renderer/src/lib/editor/monaco/monaco-setup.ts:39–75`는 Monaco의 언어별 워커를 쓰고 TS/JS 진단을 비활성화한다. `src/renderer/src/lib/editor/monaco/monaco-ts-worker-idle-stop.ts:25–63`은 해당 언어 모델이 모두 없어지면 해당 워커만 정리한다. 제품 편집기에서 범용 LSP 서버를 띄우는 경로는 찾지 못했다. | `crates/krill-daemon/src/lsp/manager.rs:44–51,299–318`에 최대 3개, 10분 유휴, 재시작 간격이 있다. `crates/krill-daemon/src/lsp/instance.rs:36–38`은 초기화·요청 시간과 대기열 상한을 둔다. `app/lib/editor/desktop/intel/intel_commands.dart:110–162`는 정의, 타입 정의, 서식을 노출한다. | 마지막 탭을 닫은 뒤 실제 언어 서버가 비용을 얼마나 남기는지 측정하면 유휴 시간을 조정할 근거가 된다(추정). | S(측정 및 설정 조정) | 없음(회수 시간을 줄이면 감소) | P2 |

## 9. 명령 팔레트

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 동의어와 명령 의도로 순위를 정하고 실제 설정 항목으로 연결한다. | `src/renderer/src/components/cmd-j/palette-results.ts:106–166,196–247`은 번역된 설정명·키워드를 포함하고 정확한 명령·설정 의도를 우선한다. `src/renderer/src/components/cmd-j/palette-section-render-cap.ts:1–36`은 화면에 표시할 행 수를 제한하면서 선택 항목을 보존한다. | `app/lib/desktop/palette.dart:91–125`는 표시 제목의 퍼지 일치로 그룹별로 정렬하고 검색어가 바뀌면 선택을 0으로 되돌린다. `app/lib/desktop/shell.dart:793–899`는 작업 공간, 탭, 에이전트, 현재 편집기 명령과 최근 명령을 넣는다. | 명령의 화면 표시 이름이 기억나지 않거나 한국어·영어를 섞어 입력하면 찾기 어렵다. 설정을 만들 때 팔레트에서도 같은 항목으로 이동할 수 있다. | M | 없음(팔레트를 열 때 정보 구성) | P2 |

## 10. 단축키

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 단축키를 검색하고 재지정할 때 컨텍스트 충돌을 미리 검증한다. | `src/renderer/src/components/settings/shortcuts/ShortcutsPane.tsx:58–86,108–151`은 녹화, 검색, 삭제, 초기화를 제공한다. `src/main/keybindings/keybinding-file.ts:216–244`은 충돌을 확인한 뒤 적용한다. `src/shared/keybindings/effective.ts:65–67,186,259`와 `src/shared/keybindings/text-input-shortcut-policy.ts:28–56`은 입력 영역과 터미널의 우선순위를 고려한다. | `app/lib/editor/desktop/intel/editor_shortcuts.dart:8–35`는 초점과 고정된 키 조합으로 분기한다. `app/lib/editor/desktop/editor_view.dart:275–295`도 고정 바인딩을 쓰며 저장 중 IME 조합은 따로 보호한다. 사용자 재지정·충돌 표시 UI는 없음. | 터미널과 편집기를 오갈 때 OS나 터미널 앱의 기본 단축키와 겹쳐도 조정하기 어렵다. | M | 없음(소규모 설정 데이터와 바인딩 맵) | P2 |

## 11. 설정 화면

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 편집 관련 설정을 검색하고 변경할 수 있다. 적용할 값이 잘못되면 이전 값을 유지한다. | `src/renderer/src/components/settings/editor/GeneralEditorSettingsSection.tsx:47–89,98–148`은 외부 설정 변경과 입력 초안을 합치고 유효한 범위에 맞춰 저장한다. `src/renderer/src/components/settings/search/settings-search.ts:154–167,205–227`은 제목·설명·키워드로 항목을 찾는다. | `crates/krill-core/src/editor/settings.rs:11–32`는 TOML에서 실행 템플릿을 읽는다. `app/lib/editor/desktop/editor_view.dart:368,400–402`는 줄바꿈과 편집 글꼴을 고정한다. 데스크톱 편집기 설정 화면은 없음. | 글꼴, 줄바꿈, 줄 끝처럼 편집 중 바로 확인하고 싶은 값을 앱에서 바꾸기 어렵다. | M | 없음(사용자 설정만 유지) | P2 |

## 12. Markdown 미리보기

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 편집기에서 Markdown 원문과 렌더링 화면을 전환하고, 문서가 커도 읽기 실패를 설명한다. | `src/renderer/src/components/editor/view-mode/markdown-preview-controls.ts:16–25,42–55`는 소스·리치 모드를 선택한다. `src/renderer/src/components/editor/markdown-preview/render-tree/markdown-preview-plugins.ts:87–118`은 HTML 정화 규칙을 둔다. `src/renderer/src/components/editor/markdown-preview/surface/MarkdownPreviewSurface.tsx:193–230`은 큰 미리보기를 가상화하고 실패 시 이전 버전이나 원문을 안내한다. `src/renderer/src/components/editor/markdown-preview/document-worker/markdown-preview-document-types.ts:4–12`에 파싱·화면 노드 상한이 있다. | `app/lib/editor/desktop/editor_tab_view.dart:428–488`는 일반 파일을 소스 편집기로 연다. `app/lib/editor/intel/markup_view.dart:35–45`의 파서는 LSP hover 표시용이며, 편집기 파일 미리보기 연결은 없음. | README, 설계서, 에이전트 보고서를 읽을 때 표·코드 블록과 링크의 실제 구성을 다른 화면에서 확인해야 한다. | M(읽기 전용 렌더링) | 없음(렌더링 사용 중 제한된 구문 트리) | P1 |
| Markdown 상대 링크와 이미지를 문서가 속한 작업 공간에서 해석한다. | `src/renderer/src/components/editor/markdown-preview/links/markdown-preview-local-images.ts:18–19,82–111,154–159`는 원본 문서를 기준으로 파일을 찾고 사전 로딩을 최대 64개·동시 4개로 한정한다. | 편집기 렌더링 경로 없음. `app/lib/editor/desktop/path_links.dart:5–24`는 터미널형 `path:line`을 해석한다. | 문서를 다른 호스트에서 열었을 때도 첨부 그림과 상대 링크의 실제 대상을 찾아갈 수 있다. | M | 없음(미리보기가 열린 동안만 원격 이미지 읽기와 캐시 사용) | P2 |

## 13. 이미지와 바이너리

| 격차 | Orca 근거 | krill 근거 | 사용자 영향 | 규모 | 상주 메모리 영향 | 우선순위 |
| --- | --- | --- | --- | --- | --- | --- |
| 이미지 파일과 이미지 변경 전후를 표시하고 디코딩 대상을 제한한다. | `src/shared/file-preview/file-preview-kind.ts:22–39`는 미리보기 형식을 분기한다. `src/shared/file-preview/raster-image-preview-limits.ts:3–9,42–50`은 한 변 32,768픽셀과 총 32 Mi픽셀을 제한한다. `src/renderer/src/components/editor/diff/large-files/ImageDiffViewer.tsx:52–74`는 이미지 양쪽을 표시한다. `src/renderer/src/components/editor/document-images/local-image-src-cache.ts:9–17,104–146`은 blob 캐시의 항목·바이트 상한과 회수를 관리한다. | `crates/krill-daemon/src/editor/docs.rs:742–753`은 바이너리를 문서로 여는 요청을 거절한다. `app/lib/editor/desktop/editor_view.dart:251–270`, `app/lib/editor/mobile/file_screen.dart:245–255`는 안내 문구를 표시한다. | 에이전트가 변경한 아이콘·스크린샷을 검토할 때 다른 앱이 필요하다. 압축 바이트와 디코딩 픽셀을 함께 제한해야 한다. | M | 없음(활성 뷰의 디코딩 메모리만 사용) | P1 |
| 미지원 파일을 로컬 기본 앱에서 열거나 원격에서 내려받을 수 있게 한다. | `src/renderer/src/components/editor/document-media/BinaryFileDefaultAppButton.tsx:24–69`는 로컬 열기와 원격 다운로드·열기를 구분하고, 진행 상태와 실패 사유를 보여 준다. | `app/lib/editor/desktop/editor_view.dart:251–270`의 실패 표시에 파일 열기나 다운로드 동작은 없음. | 미지원 형식이나 큰 파일 때문에 파일 검토가 막히면 경로를 찾아 앱 밖에서 다시 열어야 한다. | M | 없음 | P1 |

## krill이 이미 갖춘 강점

- 데몬이 편집 임대와 문서 버전을 검사하며 저장 시 디스크 해시를 확인한다. 텍스트 저장은 임시 파일 동기화 후 교체하고, 기존 파일이 없을 때는 다른 프로세스가 먼저 만든 파일을 덮지 않는다. Orca의 비교 대상인 일반 로컬 텍스트 저장 경로는 조건 검증 뒤 `writeFile`을 호출한다. `crates/krill-daemon/src/editor/docs.rs:414–449,452–493`, `crates/krill-core/src/editor/file.rs:110–159`, `src/main/filesystem/local-file-io/local-disk-write-precondition.ts:171–208`.
- krill은 저장소 바꾸기를 미리 본 뒤 적용할 수 있다. 열린 파일의 편집 버전과 닫힌 파일의 해시를 사용하고, 디스크 작업을 단계적으로 준비해 실패 시 되돌린다. Orca의 파일 탐색기 검색에서 같은 일괄 편집 경로를 찾지 못했다. `app/lib/editor/desktop/search_view.dart:91–141`, `app/lib/editor/search/replace_planner.dart:35–71`, `crates/krill-daemon/src/editor/apply/disk.rs:13–48,164–216`.
- 범용 LSP를 지연 시작하고 동시 서버, 요청 대기와 재시작을 제한한다. Orca의 내장 Monaco 언어 워커와 비교하면 krill의 서버 수명과 워크스페이스 코드 탐색 기능이 더 구체적이다. `crates/krill-daemon/src/lsp/manager.rs:44–51,299–318`, `crates/krill-daemon/src/lsp/instance.rs:36–38`, `app/lib/editor/desktop/intel/intel_commands.dart:110–162`.
- 검색 결과를 200건 또는 약 50ms 단위로 스트리밍하고, 데몬 동시 실행을 네 건으로 제한한다. 전체 결과가 도착하기 전에 읽기 시작할 수 있고 별도 ripgrep 실행 파일을 설치할 필요가 없다. `crates/krill-core/src/search.rs:16–25`, `crates/krill-core/src/search/text.rs:214–245`, `crates/krill-daemon/src/editor/search.rs:16,41–70,117–146`.
- 열린 문서의 분할 보기가 같은 문서를 공유하고 마지막 편집 보기를 닫을 때만 저장·버리기·취소를 묻는다. diff는 많은 줄을 처리할 때 isolate를 사용한다. `app/lib/editor/desktop/editor_tabs.dart:111–122,235–269`, `app/lib/editor/line_diff.dart:12–15,28–56`.

## 우선 권고 10개

1. **P0. 미저장 초안을 편집 중에도 기록한다.** 문서별 쓰기를 합치고, 데몬 재시작 후 디스크 기준 해시가 달라졌을 때 비교와 복구로 연결한다.
2. **P0. 중단되거나 잘린 검색 결과의 바꾸기 범위를 표시한다.** 전체 검색이 완료된 경우에만 ‘모두 바꾸기’를 제공하고, 부분 결과는 사용자가 확인한 범위로 적용한다.
3. **P1. Files에 외부 변경 감시와 재동기화를 붙인다.** 활성 루트와 펼친 경로에 한정하고, 구독 실패나 overflow에서 다시 읽는다.
4. **P1. 파일 트리 전체를 가상화하고 다음 페이지를 추가한다.** 2,000개 이후 항목에 접근할 수 있게 하고, 재조회 중 기존 행과 스크롤을 유지한다.
5. **P1. 초기 목록이 잘린 빠른 열기에서 서버가 검색어로 상위 후보를 찾게 한다.** 실패와 빈 결과를 구분하고 최신 요청만 반영한다.
6. **P1. Changes에 외부 Git 변경 감시와 index 잠금 대기를 추가한다.** 보는 작업 공간의 이벤트를 모아서 반영하고, 변경이 멎었을 때 뒤따르는 한 번의 갱신까지 보장한다.
7. **P1. 검색 종료 상태와 일부 파일을 건너뛴 이유를 전달한다.** 기존 Rust 스트리밍을 유지하고 실행 시간 예산과 파일 그룹 안쪽의 행 가상화를 적용한다.
8. **P1. 열린 파일 탭과 선택 위치를 복원하고, 원래 경로가 사라진 초안에 복구 진입점을 둔다.** 탭 메타데이터의 상한과 초안 기록의 수명은 각각 제한한다.
9. **P1. 파일이 너무 크거나 텍스트에서 바이너리로 바뀐 경우를 따로 표시한다.** 크기와 원인을 보여 주고 외부 열기 또는 제한된 읽기 전용 미리보기로 연결한다.
10. **P1. Markdown에 읽기 전용 미리보기를 추가한다.** 원문 전환과 상대 링크부터 적용하고, 렌더링 양과 이미지 디코딩에 상한을 둔다.
