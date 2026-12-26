import type { RemovalCheck, TidyCandidate } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { TidyTool } from '../src/worktree/TidyTool.js'
import { connectedHost, fakeClient, safeRemoval } from './fake-client.js'

beforeEach(() => localStorage.clear())
const of = (id: string): TidyCandidate => ({ worktreeId: id, repo: 'app', name: id, branch: id, pr: 7 })
const box = (n: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name: n })
const click = (n: string) => fireEvent.click(screen.getByRole('button', { name: n }))

async function rig(checks: Record<string, Partial<RemovalCheck>>) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: {} })
  let left = Object.keys(checks)
  fake.client.worktrees.merged = async () => left.map(of)
  fake.client.worktrees.checkRemoval = async (_h, id) => ({ ...safeRemoval, token: id, ...checks[id] })
  const store = createPitterStore(fake.client)
  const show = () =>
    render(
      <I18nProvider lang="en">
        <TidyTool store={store} hosts={[connectedHost()]} />
      </I18nProvider>,
    )
  const view = show()
  await act(async () => undefined)
  return { fake, show, view, only: (ids: string[]) => (left = ids) }
}

test('only asks, and does not ask again about the same candidates after Later is pressed', async () => {
  const { fake, view, show, only } = await rig({ a: {} })
  expect(screen.getByRole('status').textContent).toContain('1 merged')
  click('Later')
  expect(screen.queryByRole('status')).toBeNull()
  view.unmount()
  const second = show()
  await act(async () => undefined)
  expect(screen.queryByRole('status')).toBeNull()
  second.unmount()
  only(['a', 'b'])
  show()
  await screen.findByRole('status')
  expect(fake.worktrees.removals).toEqual([])
})

test('preselects only items with nothing to lose, and blocked ones cannot be selected', async () => {
  const { fake } = await rig({
    safe: { unpushed: null, servers: 2 },
    env: { localOnly: { count: 1, samples: ['.env'], complete: true } },
    dirty: { changes: 1 },
  })
  click('Review')
  await waitFor(() => expect(box(/dirty/).labels![0]!.textContent).toContain('cannot be tidied'))
  expect([box(/safe/).checked, box(/env/).checked, box(/dirty/).disabled]).toEqual([true, false, true])
  expect(box(/safe/).labels![0]!.textContent).toContain('2 servers')
  expect(box(/env/).labels![0]!.textContent).toContain('.env')
  fireEvent.click(box(/env/))
  click('Tidy up 2')
  await waitFor(() => expect(fake.worktrees.removals).toHaveLength(2))
  expect(fake.worktrees.removals).toEqual([
    { worktree: 'safe', token: 'safe', deleteBranch: true, force: false, merged: true },
    { worktree: 'env', token: 'env', deleteBranch: true, force: true, merged: true },
  ])
})

test('does not delete items that changed in the meantime, and deselects and reports them', async () => {
  const { fake } = await rig({ a: {} })
  fake.worktrees.remove = async () => ({ state: 'changed', check: { ...safeRemoval, changes: 1 } })
  click('Review')
  await waitFor(() => expect(box(/a/).checked).toBe(true))
  click('Tidy up 1')
  await screen.findByRole('alert')
  expect([box(/a/).checked, box(/a/).disabled]).toEqual([false, true])
})
