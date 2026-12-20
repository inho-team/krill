import type { AgentItem } from '@krill/protocol'
import { render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

const drawn: string[] = []
vi.mock('../src/agent/Markdown.js', () => ({
  Markdown: ({ text }: { text: string }) => {
    drawn.push(text)
    return <p>{text}</p>
  },
}))
const { AgentItems } = await import('../src/agent/AgentItems.js')
const { I18nProvider } = await import('../src/i18n/index.js')

test('바뀐 답만 다시 그린다', () => {
  const onApprove = () => undefined
  const ui = (items: AgentItem[]) => (
    <I18nProvider lang="ko">
      <AgentItems items={items} agent="claude" working onApprove={onApprove} />
    </I18nProvider>
  )
  const first: AgentItem = { id: 'a1', revision: 1, kind: 'assistant', text: '앞 답' }
  const r = render(ui([first, { id: 'a2', revision: 1, kind: 'assistant', text: '쓰' }]))
  drawn.length = 0
  r.rerender(ui([first, { id: 'a2', revision: 2, kind: 'assistant', text: '쓰는 중' }]))
  expect(drawn).toEqual(['쓰는 중'])
})
