import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { GitPanel } from '../src/git/GitPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { C1, fakeClient, sampleStatus } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const REF = { hostId: 'h1', worktreeId: 'wt-1' }

async function setup(over: { status?: ReturnType<typeof sampleStatus> } = {}) {
  const fake = fakeClient()
  if (over.status) fake.git.status = over.status
  const notify = vi.fn()
  const onOpenDiff = vi.fn()
  render(
    <I18nProvider lang="en">
      <GitPanel client={fake.client} worktree={REF} notify={notify} onOpenDiff={onOpenDiff} />
    </I18nProvider>,
  )
  await flush()
  return { fake, notify, onOpenDiff }
}

test('summary, file rows and graph come from the worktree', async () => {
  await setup()
  expect(screen.getByText('2 changes · 2 staged')).toBeTruthy()
  expect(screen.getByText('docs/a.md')).toBeTruthy()
  expect(screen.getByRole('button', { name: /Check out branch/ }).textContent).toContain('main')
  expect(screen.getByText('↑ Push 1')).toBeTruthy()
  expect(screen.getByText('↓ Pull 0')).toBeTruthy()
  expect(document.querySelector('[data-commit="1111111"]')).toBeTruthy()
  expect(document.querySelector('[data-ref="unpushed"]')).toBeTruthy()
})

test('unchecking a staged file unstages it, checking stages it', async () => {
  const { fake } = await setup({
    status: sampleStatus({
      changes: [
        { path: 'docs/a.md', status: 'M', area: 'staged' },
        { path: 'new.md', status: 'U', area: 'untracked' },
      ],
    }),
  })
  fireEvent.click(screen.getByRole('checkbox', { name: 'docs/a.md' }))
  await flush()
  fireEvent.click(screen.getByRole('checkbox', { name: 'new.md' }))
  await flush()
  expect(fake.gitCalls.map((c) => c.action)).toEqual([
    { op: 'unstage', paths: ['docs/a.md'] },
    { op: 'stage', paths: ['new.md'] },
  ])
})

test('unstage all sends every staged path', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByText('Unstage all'))
  await flush()
  expect(fake.gitCalls[0]!.action).toEqual({ op: 'unstage', paths: ['docs/a.md', 'docs/b.md'] })
})

test('commit needs a message and joins the description', async () => {
  const { fake } = await setup()
  const commit = screen.getByRole('button', { name: 'Commit' }) as HTMLButtonElement
  expect(commit.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'docs: x' } })
  fireEvent.change(screen.getByPlaceholderText('Description (optional)'), { target: { value: 'why' } })
  fireEvent.click(commit)
  await flush()
  expect(fake.gitCalls[0]!.action).toEqual({ op: 'commit', message: 'docs: x\n\nwhy' })
  expect((screen.getByLabelText('Commit message') as HTMLInputElement).value).toBe('')
})

test('commit and push sends push flag', async () => {
  const { fake } = await setup()
  fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'docs: x' } })
  fireEvent.click(screen.getByRole('button', { name: 'Commit & push' }))
  await flush()
  expect(fake.gitCalls[0]!.action).toEqual({ op: 'commit', message: 'docs: x', push: true })
})

test('branch menu marks current, shows remote and creates a branch', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByRole('button', { name: /Check out branch/ }))
  const menu = screen.getByRole('menu', { name: 'Check out branch' })
  expect(menu.textContent).toContain('✓main')
  expect(menu.textContent).toContain('Local · ↑1')
  expect(menu.textContent).toContain('origin/mainRemote')
  fireEvent.click(screen.getByRole('menuitem', { name: /feat\/x/ }))
  await flush()
  expect(fake.gitCalls[0]!.action).toEqual({ op: 'switch', name: 'feat/x', kind: 'local' })
  fireEvent.click(screen.getByRole('button', { name: /Check out branch/ }))
  fireEvent.click(screen.getByRole('menuitem', { name: '+ New branch' }))
  fireEvent.change(screen.getByLabelText('New branch name'), { target: { value: 'feat/y' } })
  fireEvent.submit(screen.getByLabelText('New branch name'))
  await flush()
  expect(fake.gitCalls[1]!.action).toEqual({ op: 'switch', name: 'feat/y', kind: 'new' })
})

test('fetch shows a result line', async () => {
  const { fake } = await setup()
  fireEvent.click(screen.getByRole('button', { name: 'Fetch' }))
  await flush()
  expect(fake.gitCalls[0]!.action).toEqual({ op: 'fetch' })
  expect(screen.getByText('✓ Fetched from origin')).toBeTruthy()
})

test('chips orca cannot do are disabled with a reason', async () => {
  await setup()
  for (const name of ['Stash', 'Pop stash', 'Merge…', 'Rebase…']) {
    const b = screen.getByRole('button', { name }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(b.title).toBeTruthy()
  }
})

test('selected commit card runs commit actions', async () => {
  const { fake } = await setup()
  expect(screen.getByText('Click a commit to check out, cherry-pick or rebase')).toBeTruthy()
  fireEvent.click(document.querySelector('[data-commit="1111111"]')!)
  fireEvent.click(screen.getByRole('button', { name: 'Revert' }))
  await flush()
  expect(fake.gitCalls[0]!.action).toEqual({ op: 'revert', commitId: C1 })
  expect((screen.getByRole('button', { name: 'Cherry-pick' }) as HTMLButtonElement).title).toBe(
    'Bring this commit onto main',
  )
})

test('orca error goes to notify and panel keeps status', async () => {
  const { fake, notify } = await setup()
  fake.git.fail = new Error('Commit or discard 2 changed files before switching branches.')
  fireEvent.click(screen.getByRole('button', { name: /Check out branch/ }))
  fireEvent.click(screen.getByRole('menuitem', { name: /feat\/x/ }))
  await flush()
  expect(notify).toHaveBeenCalledWith(fake.git.fail)
  expect(screen.getByText('2 changes · 2 staged')).toBeTruthy()
})

test('clean worktree says no changes', async () => {
  await setup({ status: sampleStatus({ changes: [], ahead: 0 }) })
  expect(screen.getByText('No changes')).toBeTruthy()
})

test('clicking a file path opens its diff', async () => {
  const { onOpenDiff } = await setup()
  fireEvent.click(screen.getByText('docs/a.md'))
  expect(onOpenDiff).toHaveBeenCalledWith('docs/a.md', { staged: true })
})

test('no worktree shows a hint', async () => {
  const fake = fakeClient()
  render(
    <I18nProvider lang="en">
      <GitPanel client={fake.client} worktree={undefined} notify={() => {}} onOpenDiff={() => {}} />
    </I18nProvider>,
  )
  expect(screen.getByText('Pick a worktree in Spaces to see its changes.')).toBeTruthy()
})

test('switching worktree clears the commit message and result line', async () => {
  const fake = fakeClient()
  const props = { client: fake.client, notify: () => {}, onOpenDiff: () => {} }
  const { rerender } = render(
    <I18nProvider lang="en">
      <GitPanel {...props} worktree={REF} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'for A' } })
  fireEvent.click(screen.getByRole('button', { name: 'Fetch' }))
  await flush()
  expect(screen.getByText('✓ Fetched from origin')).toBeTruthy()
  rerender(
    <I18nProvider lang="en">
      <GitPanel {...props} worktree={{ hostId: 'h1', worktreeId: 'wt-2' }} />
    </I18nProvider>,
  )
  await flush()
  expect((screen.getByLabelText('Commit message') as HTMLInputElement).value).toBe('')
  expect(screen.queryByText('✓ Fetched from origin')).toBeNull()
})

test('unresolved conflict blocks commit and says so', async () => {
  await setup({
    status: sampleStatus({
      operation: 'cherry-pick',
      changes: [{ path: 'docs/a.md', status: 'M', area: 'staged', conflict: ['resolved'] }],
    }),
  })
  fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'x' } })
  expect((screen.getByRole('button', { name: 'Commit' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText(/Resolve the conflicts in Pitter on your computer/)).toBeTruthy()
})

test('conflicted action result is not shown as success', async () => {
  const { fake } = await setup()
  fake.client.git.act = async () => ({ ok: true, note: 'conflicted' })
  fireEvent.click(document.querySelector('[data-commit="1111111"]')!)
  fireEvent.click(screen.getByRole('button', { name: 'Cherry-pick' }))
  await flush()
  const line = screen.getByText(/Stopped on a conflict/)
  expect(line.textContent?.startsWith('✓')).toBe(false)
})

test('commit draft survives closing the panel and stays with its worktree', async () => {
  const fake = fakeClient()
  const panel = (worktreeId: string) => (
    <I18nProvider lang="en">
      <GitPanel client={fake.client} worktree={{ hostId: 'h1', worktreeId }} notify={() => {}} onOpenDiff={() => {}} />
    </I18nProvider>
  )
  const title = () => screen.getByLabelText<HTMLInputElement>('Commit message')
  const body = () => screen.getByPlaceholderText<HTMLTextAreaElement>('Description (optional)')
  const first = render(panel('wt-1'))
  await flush()
  fireEvent.change(title(), { target: { value: 'feat: my message' } })
  fireEvent.change(body(), { target: { value: 'why' } })
  // The panel disappears when the drawer closes, the device rotates or a diff opens on a phone.
  first.unmount()
  const other = render(panel('wt-2'))
  await flush()
  expect(title().value).toBe('')
  other.unmount()
  render(panel('wt-1'))
  await flush()
  expect(title().value).toBe('feat: my message')
  expect(body().value).toBe('why')
  fireEvent.click(screen.getByRole('button', { name: 'Commit' }))
  await flush()
  expect(title().value).toBe('')
  expect(body().value).toBe('')
})

test('says so when the list is not complete', async () => {
  await setup({ status: { ...sampleStatus(), incomplete: true } })
  expect(screen.getByRole('note').textContent).toContain('Some files are missing')
})

test('a commit draft is requested after user confirmation, and a failure keeps the input', async () => {
  const { fake } = await setup()
  const generate = vi.spyOn(fake.client.git, 'commitDraft')
  const title = screen.getByLabelText<HTMLInputElement>('Commit message')
  fireEvent.change(title, { target: { value: 'draft' } })
  fireEvent.click(screen.getByRole('button', { name: 'AI draft' }))
  expect(generate).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Generate draft' }))
  await flush()
  expect(generate).toHaveBeenCalledWith('h1', 'wt-1')
  expect(screen.getByRole('alert').textContent).toContain('Source control AI is off')
  expect(title.value).toBe('draft')
  expect(fake.gitCalls).toHaveLength(0)
})
