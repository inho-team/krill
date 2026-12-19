import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createKrillStore } from '../src/api/store.js'
import { AgentsPanel } from '../src/chrome/AgentsPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('groups sessions by host with badges', () => {
  const picked: string[] = []
  render(
    <I18nProvider lang="en">
      <AgentsPanel
        hosts={[connectedHost(), connectedHost({ id: 'h2', name: 'Mac mini', isLocal: false })]}
        agents={{
          h1: [summary({ status: 'attention', title: 'Review PR' }), summary({ sessionId: 's2', status: 'working' })],
          h2: [summary({ hostId: 'h2', sessionId: 's3', agent: 'codex', title: 'Docs' })],
        }}
        onAttach={(h, s) => picked.push(`${h}/${s}`)}
      />
    </I18nProvider>,
  )
  const groups = screen.getAllByRole('group')
  expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['MacBook', 'Mac mini'])
  expect(within(groups[0]!).getByText('Needs you')).toBeTruthy()
  expect(within(groups[0]!).getByText('In progress')).toBeTruthy()
  // 아바타와 엔진 표식 둘 다 Codex 글자다.
  expect(within(groups[1]!).getAllByText('X')).toHaveLength(2)
  fireEvent.click(within(groups[1]!).getByText('Docs'))
  expect(picked).toEqual(['h2/s3'])
})

test('needs-you count in header', async () => {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createKrillStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.queryByText(/Needs you \d/)).toBeNull()
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'agents.changed',
      hostId: 'h1',
      sessions: [summary({ status: 'attention' }), summary({ sessionId: 's2', status: 'working' })],
      available: ['claude'],
    })
  })
  expect(screen.getByText('Needs you 1')).toBeTruthy()
  expect(screen.getByRole('tab', { name: /Agents/ }).textContent).toContain('2')
})
