import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { GitPanel } from '../src/git/GitPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient, sampleStatus } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const REF = { hostId: 'h1', worktreeId: 'wt-1' }
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const box = (name: RegExp) => within(screen.getByRole('dialog')).getByRole<HTMLInputElement>('checkbox', { name })

async function open() {
  const fake = fakeClient()
  fake.git.status = sampleStatus({
    changes: [
      { path: 'a.md', status: 'M', area: 'unstaged', added: 1 },
      { path: 'b.md', status: 'M', area: 'staged', added: 1 },
      { path: 'new.md', status: 'U', area: 'untracked' },
      { path: 'fight.md', status: 'M', area: 'unstaged', conflict: ['resolved'] },
    ],
  })
  const notify = vi.fn()
  render(
    <I18nProvider lang="en">
      <GitPanel client={fake.client} worktree={REF} notify={notify} onOpenDiff={() => {}} />
    </I18nProvider>,
  )
  await flush()
  return { fake, notify }
}

test('opening with one file selects only that one, and it is discarded only after confirming', async () => {
  const { fake } = await open()
  expect(screen.queryByRole('button', { name: 'Discard changes in fight.md' })).toBeNull()
  fireEvent.click(button('Discard changes in a.md'))
  await flush()
  expect(fake.discards).toEqual([])
  fireEvent.click(button('Discard 1'))
  await flush()
  expect(fake.discards).toEqual([{ worktree: 'wt-1', files: [{ path: 'a.md', area: 'unstaged', token: 't-a.md' }] }])
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('new files that would vanish from disk are listed separately, and conflicted files cannot be selected', async () => {
  const { fake } = await open()
  fireEvent.click(button('Discard…'))
  await flush()
  const gone = screen.getByRole('group', { name: 'New files that will be deleted from disk' })
  expect(gone.textContent).toContain('new.md')
  expect(gone.textContent).not.toContain('a.md')
  expect(screen.getByRole('dialog').textContent).not.toContain('fight.md')
  expect(button('Discard 0').disabled).toBe(true)
  fireEvent.click(box(/All 2/))
  fireEvent.click(box(/new\.md/))
  fireEvent.click(button('Discard 3'))
  await flush()
  expect(fake.discards[0]!.files.map((f) => f.path)).toEqual(['a.md', 'b.md', 'new.md'])
})

test('a file that changed during confirmation is deselected and shown again', async () => {
  const { fake } = await open()
  fake.git.discarded = {
    state: 'changed',
    files: [
      { path: 'a.md', status: 'M', area: 'unstaged', added: 9, token: 'other' },
      { path: 'b.md', status: 'M', area: 'staged', added: 1, token: 't-b.md' },
    ],
  }
  fireEvent.click(button('Discard…'))
  await flush()
  fireEvent.click(box(/All 2/))
  fireEvent.click(button('Discard 2'))
  await flush()
  expect(screen.getByRole('alert').textContent).toContain('nothing was discarded')
  expect(box(/M ?a\.md/).checked).toBe(false)
  expect(box(/M ?b\.md/).checked).toBe(true)
})

test('reports files left behind and unknown results', async () => {
  const { fake, notify } = await open()
  fake.git.discarded = { state: 'discarded', kept: ['b.md'] }
  fireEvent.click(button('Discard changes in b.md'))
  await flush()
  fireEvent.click(button('Discard 1'))
  await flush()
  expect((notify.mock.calls[0]![0] as Error).message).toContain('only unstaged: b.md')
  fake.git.fail = new ApiFailure({ code: 'outcome_unknown', message: 'closed' })
  fireEvent.click(button('Discard changes in b.md'))
  await flush()
  fireEvent.click(button('Discard 1'))
  await flush()
  expect(screen.getByRole('alert').textContent).toContain('Could not confirm')
})
