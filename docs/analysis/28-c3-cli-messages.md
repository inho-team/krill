# C3 krill 명령·스킬(채팅 시작·메시지) 점검 결과

- 날짜: 2026-12-19
- 설계: [2026-12-19-krill-cli-messages-design.md](../superpowers/specs/2026-12-19-krill-cli-messages-design.md)
- 계획: [2026-12-19-krill-cli-messages.md](../superpowers/plans/2026-12-19-krill-cli-messages.md)
- 브랜치: `c3-cli-sessions`

## 만든 것

- **명령**: `krill session start`·`send`·`wait`·`read`.
- **보낸 이 표시**: krill 서버가 모든 글 앞에 두 줄을 붙인다.
- **다시 보내기**: 명령이 요청 ID를 먼저 정한다. 응답을 잃어도 `--retry`로 한 번만 도착한다.
- **스킬**: `krill-agents`(안내문과 본문).

## 시험

| 시험 | 결과 |
| --- | --- |
| 전송·재시도·대기·읽기 적합성(macbook·macmini) | 통과. 빈 채팅이 글을 받았고, 같은 요청을 두 번 보내도 한 번만 도착했고, 다른 글은 거부됐다 |
| 같은 시험(fileserver) | 전송과 재시도까지만 확인. 에이전트가 답하지 못했다(Claude `rejected_before_turn`, Codex 차례 실패) |
