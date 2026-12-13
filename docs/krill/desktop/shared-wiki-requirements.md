# Rust 데스크톱 공유 위키 요구사항

이 문서는 `krill-desktop`(gpui)의 구현 기준입니다. 위키 탐색과 호스트 설정은 현재 데스크톱의 로컬 데몬에 `krill-client`로 연결합니다. 호스트 간 복제는 데몬이 맡으므로 앱을 닫아도 동기화가 이어집니다. Flutter에서는 4L의 공유 위젯 변경이 데스크톱 빌드에도 반영됩니다.

화면 동작은 [승인된 설계 14절](../../superpowers/specs/2026-12-11-krill-shared-wiki-design.md#14-앱)과 [구현 계획의 4M 및 사용자 결정](../../superpowers/plans/2026-12-13-krill-shared-wiki.md)을 따릅니다. 아래 메서드와 필드 이름은 4A의 [위키 타입](../../../crates/krill-protocol/src/wiki.rs), [호스트 타입](../../../crates/krill-protocol/src/hosts.rs), [이벤트 타입](../../../crates/krill-protocol/src/api.rs)에 맞췄습니다.

## 연결과 기능 확인

연결할 때 `hello.methods`에서 새 RPC의 지원 여부를 각각 확인합니다. 4A에는 이름과 타입이 있으며 처리기를 구현한 패키지부터 해당 메서드를 이 목록에 등록합니다. 미등록 기능은 호출하지 않고, 공유를 지원하지 않는 데몬이나 `wiki.share_status.enabled == false`인 데몬에서는 기존 로컬 위키 탐색과 묶음 검토를 유지합니다. 지원되는 RPC가 실패하면 오류를 표시합니다. 데이터가 없거나 공유가 꺼진 상태와 구분합니다.

## 1. 위키 갈래 선택

머신 선택 칩을 **공용 | 이 서버 | 다른 서버 ▾**로 바꿉니다. 세 갈래를 같은 데몬에서 조회합니다. `hosts.list`의 `self_id`와 `HostSummary.id`를 비교해 이 서버를 찾고, 드롭다운에는 자기 자신과 `removed: true`인 호스트를 제외한 참여 호스트 이름을 표시합니다.

| 선택 | `wiki.list`와 `wiki.show`의 `branch` |
| --- | --- |
| 공용 | `{"kind":"shared"}`를 쓰거나 필드를 생략합니다. 기본값은 `Shared`입니다. |
| 이 서버 | `{"kind":"host","name":"<이 서버 이름>"}`를 보냅니다. |
| 다른 서버 | `{"kind":"host","name":"<선택한 호스트 이름>"}`를 보냅니다. |

`wiki.list`의 `pages`를 목록에 표시합니다. `wiki.show`에는 선택한 갈래와 목록에서 받은 `path`, `hash_only: false`를 전달하고 응답의 `content`를 표시합니다. 같은 경로가 여러 갈래에 있을 수 있으므로 선택과 조회 결과는 갈래를 함께 구분합니다. 다른 서버가 연결되지 않아도 로컬에 있는 사본을 읽을 수 있습니다. 공유 상태에서 메모나 원본을 넣을 때는 현재 데몬에 보내고 기존 성공 응답을 받은 뒤 “넣었어요. 정리 담당이 다음 정리 때 반영해요.”를 표시합니다.

## 2. 동기화 상태

위키 상단에 “정리 담당 맥북 · 3분 전 동기화”처럼 표시합니다. 담당 이름은 `wiki.share_status`의 `curator_name`을 사용하고, `curator_id`로 `hosts.list`의 담당 행을 찾아 `last_sync_at`을 사용합니다. 성공 시각이 없으면 마지막 동기화 기록이 없다고 표시합니다. `curator_last_seen_at`은 담당을 직접 관측한 시각입니다.

설정의 호스트 목록에서 `unreachable_since`가 있는 행은 흐리게 표시하고 경과 일수에 따라 “N일째 연결 안 됨”을 표시합니다. 하루가 지나기 전에는 “연결 안 됨”으로 표시할 수 있습니다. `last_sync_at`, `unreachable_since`, `curator_last_seen_at`, `pending_batch.as_of`는 Unix 밀리초입니다.

열린 화면은 `krill-client`의 이벤트 구독(`events.subscribe`)을 사용합니다. `hosts.changed`에는 추가 필드가 없으므로 목록과 상태를 다시 읽습니다. `wiki.synced`의 `refs: Vec<String>`에는 갱신된 ref 전체 이름이 들어갑니다. `refs/heads/main` 또는 `refs/krill/hosts/<host-id>`가 열린 갈래에 해당하면 목록과 열어 둔 페이지를 다시 읽고, 동기화 이벤트를 받으면 상태를 다시 읽습니다. 재연결 후에는 현재 상태를 다시 조회합니다.

## 3. 묶음 검토

공유가 켜져 있고 `ShareStatus.curator_id`가 `HostsListResult.self_id`와 일치하는 담당 머신의 로컬 연결에서는 기존 대기 묶음 띠와 검토를 제공합니다. 기존 `wiki.batch_show`, `wiki.batch_apply`, `wiki.batch_reject`를 사용합니다. 기존 `wiki` 이벤트의 `batch_ready`, `applied`, `rejected`를 받으면 대기 묶음 상태를 갱신합니다. 승인은 담당 데몬이 받으며, 데스크톱에서는 담당 머신의 로컬 연결로 승인합니다.

다른 머신에서는 `ShareStatus.pending_batch`가 있을 때 “맥북에서 검토해요 · N시간 전 기준”처럼 안내만 표시합니다. 담당 이름은 `curator_name`에서, 경과 시간은 `PendingBatchHint.as_of`에서 구합니다. `PendingBatchHint.id`는 담당 데몬의 묶음 식별자입니다. 이 알림은 담당과 마지막으로 직접 동기화했을 때의 정보입니다. 담당에 닿지 않는 동안에는 “맥북이 깨어나면 검토할 수 있어요”를 표시할 수 있습니다.

담당이 아닌 머신에는 승인·거절 버튼을 두지 않습니다. 담당 여부를 확인할 수 없으면 승인 동작을 보류합니다. 검토 중 담당이 바뀌어 `wiki_not_curator`가 반환되면 담당 이름을 안내하고 상태를 다시 조회합니다.

## 4. 묶음 상세의 갈래와 결정

`wiki.batch_show`의 각 `BatchChange.scope`가 `shared`이면 “공용”을, `host`이면 `host`의 호스트 id를 목록에서 이름으로 바꿔 표시합니다. 이름을 찾을 수 없으면 id를 표시합니다. `scope`가 생략된 기존 응답은 `shared`로 읽습니다. `BatchChange.path`는 호스트 변경에서 `hosts/<host-name>/pages/…`를 포함합니다. 기존 검토의 `BatchApplyParams.exclude`에는 이 경로를 그대로 전달합니다.

`decision: "forwarded"`는 “넘김”으로 표시합니다. 담당에서 승인된 변경이 주인 호스트의 적용 결과를 기다리는 상태입니다. 이후 상세를 다시 읽어 데몬이 반환한 `applied` 또는 `conflict`를 표시합니다.

## 5. 설정 › 호스트

`hosts.list`는 `{self_id, hosts}`를 반환합니다. 각 `HostSummary`의 `name`, `curator`, `listener`, `last_sync_at`을 목록에 표시합니다. `listener` 값은 `enabled`, `disabled`, `unknown`입니다. 참여 호스트의 상한은 16대입니다.

| 조작 | 요청과 화면 동작 |
| --- | --- |
| 더하기 | 서버 머신의 로컬 연결에서 `hosts.offer {}`를 호출합니다. 응답 `{uri, addresses, expires_at}`의 `uri`를 복사하거나 QR로 표시합니다. `expires_at`은 Unix 초이며, 만료되면 새 제안을 만듭니다. 상대 호스트의 로컬 연결에서 `hosts.join {uri}`로 이 일회용 호스트 URI(`r=host`)를 사용합니다. |
| 빼기 | `hosts.remove {name}`을 호출합니다. 제거가 전파되면 해당 호스트는 접근 권한을 잃고 기존 사본은 보존됩니다. |
| 담당 바꾸기 | 현재 담당에서 `wiki.curator_handover {to, drop_pending: false}`를 호출합니다. `to`는 새 담당 호스트의 id입니다. `wiki_share_pending_batch`이면 기존 묶음을 먼저 처리하거나 버리고 넘길 수 있게 합니다. 사용자가 버리기를 선택한 뒤 `drop_pending: true`로 요청하면 묶음 근거는 대기열로 돌아갑니다. `wiki_curator_no_secretary`이면 비서 봇이 있는 호스트를 고르도록 안내합니다. |
| 강제 넘겨받기 | 현재 담당에 닿지 않을 때 새 담당이 될 로컬 호스트에서 확인 대화상자를 엽니다. 이전 담당의 미전파 변경이 따로 보관될 수 있음을 알리고, 사용자가 확인하면 `wiki.curator_takeover {confirm: true}`를 호출합니다. `wiki_curator_reachable`이면 거절 이유를 표시합니다. |

담당 변경 RPC는 `{host_id, host_name, epoch}`를 반환합니다. 성공한 뒤 목록과 공유 상태를 갱신합니다. 페어링 직후에는 두 호스트가 서로를 알며, 담당이 참여 목록을 갱신하고 그 목록이 동기화되면 나머지 호스트도 새 호스트를 받아들입니다. URI나 QR을 화면 밖에 보관하거나 로그에 남기지 않습니다.

로컬 리스너는 `remote.status`의 `enabled`를 확인할 수 있습니다. 리스너가 꺼져 있으면 그 호스트가 먼저 연결할 때만 동기화할 수 있다고 설명하고, 해당 호스트에서 `krill remote enable`을 실행하도록 안내합니다. 공유 시작·가입과 호스트 설정은 리스너를 자동으로 켜지 않습니다.

## 6. 사본 편집 충돌

주인 호스트의 Inbox에는 충돌한 두 내용을 표시합니다. 사본 호스트의 Inbox에서는 주인이 편집을 거절했거나 사용자가 전송 후 새로 저장한 내용이 있을 때 “주인 쪽 내용으로 되돌리기”와 “계속 보관”을 표시합니다. 사본의 파일은 사용자가 선택할 때까지 유지합니다.

사본을 가진 데몬에 Inbox 항목이 가리키는 편집 id와 함께 `wiki.edit_resolve {id, choice}`를 보냅니다. 되돌리기는 `choice: "revert"`, 계속 보관은 `choice: "keep"`입니다. 성공 응답은 빈 객체입니다. 성공을 확인한 뒤 Inbox를 갱신하고, 오류가 나면 항목과 선택지를 유지하면서 원인을 표시합니다. `wiki_conflict` Inbox 항목에 `wiki_edit_id`가 있으면 그 문자열을 요청의 `id`에 넣습니다.

## 7. 화면 수명과 메모리

호스트 목록과 상태 구독은 위키, 호스트 설정 또는 충돌 검토 화면이 사용하는 동안만 유지합니다. 마지막 사용 화면을 닫으면 해당 목록, 상태와 구독을 해제합니다. 앱 공용 이벤트 연결을 재사용한다면 공유 위키 등록만 해제합니다. 화면을 다시 열면 최신 상태를 읽습니다. 별도 상주 프로세스나 주기 폴링을 추가하지 않습니다.
