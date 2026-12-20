# C7 일 맡기기(`krill task`) 결과

설계는 `docs/superpowers/specs/2026-12-20-krill-cli-tasks-design.md`, 계획은 `docs/superpowers/plans/2026-12-20-krill-cli-tasks.md`.

## 전제 확인(적합성 시험)

`KRILL_CONFORMANCE_HOST=<기기> pnpm --filter @krill/orca-client conformance cli-tasks`

| 확인한 것 | 맥북 | 맥미니 | 파일서버 |
| --- | --- | --- | --- |
| 부른 워크트리의 커밋에서 갈라진다 | 됨 | 됨 | 됨 |
| 같은 요청은 만든 워크트리를 돌려주고, 모르는 요청은 새로 만들지 않는다 | 됨 | 됨 | 됨 |
| 준비 스크립트가 저장소 설정대로 실행된다 | 됨 | 됨 | 됨 |
| 1,500줄 답의 마지막 줄까지 읽는다 | 됨 | 됨 | 확인 못 함 |
| 닫은 채팅이 목록에서 사라진다 | 됨 | 됨 | 확인 못 함 |

- 파일서버는 Claude가 로그아웃 상태라 첫 글이 `rejected_before_turn`으로 거부됐고, Codex는 답을 내지 않았다. 답이 필요한 확인만 하지 못했다.
- orca는 준비 스크립트를 실행했다는 사실을 결과에 담지 않는다. 건너뛴 경우만 알 수 있어 그것만 알린다.
