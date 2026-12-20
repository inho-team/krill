import type { AgentItem } from '@krill/protocol'

/** 화면 시험용 대화. 주소의 chat= 값으로 고른다. 없으면 시안의 견본 대화를 쓴다. */
export type MockChat = { items: AgentItem[]; working: boolean }

const user: AgentItem = { id: 'u1', revision: 1, kind: 'user', text: 'Show me' }

const markdown = `## 지역별 결과

**서울(본사)**은 가장 빠르다.
다음 줄도 그대로 보인다.

| 지역 | 평균 | p95 | p99 | 오류율 | 요청 수 | 가장 느린 경로 | 담당 팀 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 서울 | 31ms | 60ms | 90ms | 0.1% | 120,000 | /api/v1/hosts/summary | 플랫폼 |
| 도쿄 | 82ms | 190ms | 420ms | 1.2% | 98,000 | /api/v1/hosts/summary | 플랫폼 |

- 할 일
  - 캐시 켜기
    - 도쿄 먼저
- [x] 측정

\`\`\`ts
const regions = ['seoul', 'tokyo', 'singapore', 'sydney', 'frankfurt', 'virginia', 'oregon', 'sao-paulo', 'mumbai']
\`\`\`

자세한 내용은 https://example.com/report 에 있다.`

export function mockChat(kind: string | null): MockChat | undefined {
  if (kind === 'markdown')
    return { items: [user, { id: 'a1', revision: 1, kind: 'assistant', text: markdown }], working: false }
  return undefined
}
