import type { AgentItem } from '@pitter/protocol'
import { fireEvent, render } from '@testing-library/react'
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

test('redraws only the changed answer', () => {
  const onApprove = () => undefined
  const onAnswer = async () => 'sent' as const
  const ui = (items: AgentItem[]) => (
    <I18nProvider lang="ko">
      <AgentItems items={items} working onApprove={onApprove} onAnswer={onAnswer} />
    </I18nProvider>
  )
  const first: AgentItem = { id: 'a1', revision: 1, kind: 'assistant', text: 'Earlier answer' }
  const r = render(ui([first, { id: 'a2', revision: 1, kind: 'assistant', text: 'Wri' }]))
  drawn.length = 0
  r.rerender(ui([first, { id: 'a2', revision: 2, kind: 'assistant', text: 'Writing' }]))
  expect(drawn).toEqual(['Writing'])
})

test('the approval buttons cannot be pressed while disconnected', () => {
  const onApprove = vi.fn()
  const item: AgentItem = {
    id: 'p1',
    revision: 1,
    kind: 'approval',
    approval: { title: 'Bash', state: 'pending', options: [{ id: 'y', label: '허용', intent: 'allow' }] },
  }
  const ui = (offline: boolean) => (
    <I18nProvider lang="ko">
      <AgentItems
        items={[item]}
        working={false}
        offline={offline}
        onApprove={onApprove}
        onAnswer={async () => 'sent'}
      />
    </I18nProvider>
  )
  const r = render(ui(true))
  fireEvent.click(r.getByRole('button', { name: '허용' }))
  expect(onApprove).not.toHaveBeenCalled()
  r.rerender(ui(false))
  fireEvent.click(r.getByRole('button', { name: '허용' }))
  expect(onApprove).toHaveBeenCalledWith('p1', 1, 'y')
})
