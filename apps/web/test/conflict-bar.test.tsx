import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { GitStatus } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore, type FileTab } from '../src/api/store.js'
import { ConflictBar } from '../src/git/ConflictBar.js'
import { GitPanel, resultLine } from '../src/git/GitPanel.js'
import { useGit } from '../src/git/useGit.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient, sampleStatus } from './fake-client.js'

const REF = { hostId: 'h1', worktreeId: 'wt-1' }
const HEAD = 'a'.repeat(40)
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const paused = (over: Partial<GitStatus> = {}) =>
  sampleStatus({
    head: HEAD,
    operation: 'rebase',
    run: 'run-1',
    changes: [
      { path: 'a.txt', status: 'M', area: 'unstaged', conflict: ['resolved'] },
      { path: 'b.txt', status: 'M', area: 'unstaged', conflict: ['keep', 'delete'] },
    ],
    ...over,
  })

async function open(status: GitStatus) {
  const fake = fakeClient()
  fake.git.status = status
  const store = createPitterStore(fake.client)
  const run = vi.fn(async () => true)
  function Bar() {
    return <ConflictBar store={store} worktree={REF} git={useGit(fake.client, REF)} run={run} busy={false} />
  }
  render(
    <I18nProvider lang="en">
      <Bar />
    </I18nProvider>,
  )
  await flush()
  const row = (path: string) => within(document.querySelector<HTMLElement>(`[data-conflict="${path}"]`)!)
  const press = async (name: string, at: ReturnType<typeof row> | typeof screen = screen) => {
    fireEvent.click(at.getByRole('button', { name }))
    await flush()
  }
  return { fake, store, run, row, press }
}
const disabled = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name }).disabled

test('a file with conflict markers left asks once more before being marked resolved', async () => {
  const c = await open(paused())
  expect(disabled('Continue')).toBe(true)
  c.fake.git.resolved = 'markers'
  await c.press('Mark resolved')
  expect(screen.getByRole('alert').textContent).toContain('still has conflict markers')
  await c.press('Mark resolved anyway')
  expect(c.fake.git.resolves.map((r) => [r.path, r.fix, r.force])).toEqual([
    ['a.txt', 'resolved', false],
    ['a.txt', 'resolved', true],
  ])
  expect(screen.queryByRole('alert')).toBeNull()
  await c.press('Delete file', c.row('b.txt'))
  expect(c.fake.git.resolves.at(-1)).toMatchObject({ path: 'b.txt', fix: 'delete' })
})

test('does not send while the editor has unsaved text', async () => {
  const c = await open(paused())
  c.fake.files.disk['a.txt'] = 'x\n<<<<<<< HEAD\nmine\n'
  await c.press('Open file', c.row('a.txt'))
  const tab = c.store.get().tabs[0] as FileTab
  expect(tab).toMatchObject({ path: 'a.txt', at: { line: 2 } })
  act(() => c.store.typeDraft(tab.id, 'fixed\n'))
  await c.press('Mark resolved')
  expect(screen.getByRole('alert').textContent).toContain('unsaved changes')
  expect(c.fake.git.resolves).toEqual([])
  // Opening it again does not overwrite text being written.
  await c.press('Open file', c.row('a.txt'))
  expect(c.store.get().drafts[tab.id]!.text).toBe('fixed\n')
})

test('continue and abort also send the point being viewed', async () => {
  const c = await open(paused({ changes: [{ path: 'a.txt', status: 'M', area: 'staged' }] }))
  await c.press('Continue')
  expect(c.run).toHaveBeenLastCalledWith({ op: 'continue', operation: 'rebase', head: HEAD, run: 'run-1' })
  await c.press('Abort')
  expect(c.run).toHaveBeenCalledTimes(1)
  await c.press('Abort', within(screen.getByRole('dialog')))
  expect(c.run).toHaveBeenLastCalledWith({ op: 'abort', operation: 'rebase', run: 'run-1' })
})

test('when the operation is unknown, blocks abort and says why', async () => {
  await open(paused({ run: null }))
  expect(disabled('Abort')).toBe(true)
  expect(screen.getByText(/can’t tell which operation is paused/)).toBeTruthy()
})

test('does not claim success when the answer is lost', async () => {
  const c = await open(paused())
  c.fake.git.fail = new ApiFailure({ code: 'outcome_unknown', message: 'x' })
  await c.press('Keep file')
  expect(screen.getByRole('alert').textContent).toContain('Couldn’t confirm')
})

test('in the Git panel conflicted files cannot be staged, and rebase only goes onto commits with a remote branch', async () => {
  const fake = fakeClient()
  fake.git.status = paused({
    changes: [
      { path: 'a.txt', status: 'M', area: 'unstaged', conflict: ['resolved'] },
      { path: 'c.txt', status: 'M', area: 'unstaged' },
    ],
  })
  render(
    <I18nProvider lang="en">
      <GitPanel client={fake.client} worktree={REF} notify={() => {}} onOpenDiff={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'a.txt' }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Stage all' }))
  await flush()
  expect(fake.gitCalls.at(-1)?.action).toEqual({ op: 'stage', paths: ['c.txt'] })
  expect(resultLine((k) => k as never, { op: 'push' }, { ok: true, note: 'stale' })).toEqual({
    text: 'git.note.stale',
    warn: true,
  })
})
