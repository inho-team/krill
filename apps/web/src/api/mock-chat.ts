import type { AgentItem, AgentPart, AgentVisual } from '@krill/protocol'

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

const chart = (n: number) => `<style>.b{height:22px;margin:8px 0;border-radius:4px;background:var(--chart-1)}</style>
<h3 style="margin:8px 0">지연 시간 ${n}</h3>${[90, 62, 41, 30 + n * 3].map((w) => `<div class="b" style="width:${w}%"></div>`).join('')}
<p style="color:var(--muted-foreground)">단위 ms · <a href="https://example.com/report">원본</a></p>`

/** 시험용 그림. 파일 이름으로 고른다. */
export async function mockVisual(file: string): Promise<AgentVisual> {
  // 화면 시험이 넣어 둔 그림(e2e/visual-attack.spec.ts).
  const given = (window as { krillMockVisual?: AgentVisual }).krillMockVisual
  if (given) return given
  // 느린 기기에서 그림이 늦게 오는 것을 흉내 낸다(e2e/visual-mock.spec.ts).
  const delay = (window as { krillMockDelay?: number }).krillMockDelay
  if (delay) await new Promise((r) => setTimeout(r, delay))
  const n = /^chart-(\d+)\.html$/.exec(file)?.[1]
  if (n !== undefined) return { ok: true, html: chart(Number(n)), isolated: false, links: [] }
  return { ok: false, reason: 'missing' }
}

/** 글과 그림이 번갈아 나오는 긴 대화. */
const visuals = (count: number): AgentItem[] => [
  user,
  ...Array.from({ length: count }, (_, i): AgentItem => {
    const text = `**${i + 1}번째** 결과다.\n\n- 서울이 가장 빠르다\n- 도쿄는 캐시가 꺼져 있다\n`
    const parts: AgentPart[] = [
      { kind: 'text', text },
      { kind: 'visual', file: `chart-${i}.html`, title: `지연 시간 ${i}` },
      { kind: 'text', text: `${i + 1}번째 설명의 끝이다.` },
    ]
    return { id: `a${i}`, revision: 1, kind: 'assistant', text, parts }
  }),
]

export function mockChat(kind: string | null): MockChat | undefined {
  if (kind === 'markdown')
    return { items: [user, { id: 'a1', revision: 1, kind: 'assistant', text: markdown }], working: false }
  if (kind === 'attack')
    return {
      items: [{ id: 'a1', revision: 1, kind: 'assistant', text: '', parts: [{ kind: 'visual', file: 'attack.html' }] }],
      working: false,
    }
  if (kind === 'visuals') return { items: visuals(20), working: false }
  return undefined
}
