import { expect, test } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { I18nProvider } from '../src/i18n/index.js'
import { AssistantScope, type Target, assistantMessage, visibleRequest } from '../src/agent/Assistant.js'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

test('같은 세션 ID를 가진 두 기기를 구분하며 대상 지정만으로 작업을 보내지 않는다', async () => {
  const f = fakeClient({ trees: { h1: sampleTree, h2: sampleTree } })
  const store = createPitterStore(f.client)
  store.start()
  f.emit({
    v: 1,
    type: 'hosts.changed',
    hosts: [connectedHost(), connectedHost({ id: 'h2', name: 'Remote', isLocal: false })],
  })
  for (const hostId of ['h1', 'h2'])
    f.emit({ v: 1, type: 'agents.changed', hostId, sessions: [summary({ hostId })], available: ['codex'] })
  await Promise.all(['h1', 'h2'].map(store.refreshTree))
  let selected: Target | undefined
  function Scope() {
    const [target, set] = useState<Target>()
    return (
      <AssistantScope
        store={store}
        target={target}
        onChange={(s) => {
          selected = s
          set(s)
        }}
      />
    )
  }
  render(
    <I18nProvider lang="en">
      <Scope />
    </I18nProvider>,
  )
  const option = screen.getByRole('option', { name: /Remote.*Fix the build/ }) as HTMLOptionElement
  fireEvent.change(screen.getByLabelText('Target session'), { target: { value: option.value } })
  expect(selected).toEqual({ hostId: 'h2', worktreeId: 'wt-main', sessionId: 's1' })
  expect(f.sent).toHaveLength(0)
  const msg = assistantMessage('확인해 줘', selected)
  expect(msg).toContain('"hostId":"h2"')
  expect(visibleRequest(msg)).toBe('확인해 줘')
  fireEvent.click(screen.getByRole('button', { name: 'Open session' }))
  expect(store.get().tabs[0]).toMatchObject({ hostId: 'h2', sessionId: 's1' })
})
