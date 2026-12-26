import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { FileView } from '../src/git/FileView.js'
import { FilesPanel } from '../src/git/FilesPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient, sampleStatus } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const REF = { hostId: 'h1', worktreeId: 'wt-1' }

test('root lists folders first, hides .git, expands folders lazily', async () => {
  const fake = fakeClient()
  const onOpen = vi.fn()
  render(
    <I18nProvider lang="en">
      <FilesPanel
        client={fake.client}
        worktree={REF}
        changes={sampleStatus({ changes: [{ path: 'docs/a.md', status: 'M', area: 'unstaged' }] }).changes}
        notify={() => {}}
        onOpen={onOpen}
      />
    </I18nProvider>,
  )
  await flush()
  const rows = [...document.querySelectorAll('[data-file-row]')].map((e) => e.getAttribute('data-file-row'))
  expect(rows).toEqual(['docs', 'README.md'])
  expect(fake.reads.filter((r) => r.startsWith('list'))).toEqual(['list:'])
  fireEvent.click(screen.getByText('docs'))
  await flush()
  expect(fake.reads).toContain('list:docs')
  const a = document.querySelector('[data-file-row="docs/a.md"]')!
  expect(a.textContent).toContain('M')
  fireEvent.click(screen.getByText('a.md'))
  expect(onOpen).toHaveBeenCalledWith('docs/a.md')
})

test('openFile opens one tab per file and focuses an open one', () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.openFile(REF, 'docs/a.md')
  store.openFile(REF, 'docs/b.md')
  store.openFile(REF, 'docs/a.md')
  const tabs = store.get().tabs
  expect(tabs.map((t) => t.kind)).toEqual(['file', 'file'])
  expect(store.get().activeTabId).toBe(tabs[0]!.id)
  store.openFile(REF, 'docs/a.md', { staged: true })
  expect(store.get().tabs).toHaveLength(3)
})

test('file view shows content and a truncation note', async () => {
  const fake = fakeClient()
  render(
    <I18nProvider lang="en">
      <FileView store={createPitterStore(fake.client)} tab={{ id: 'f', kind: 'file', ...REF, path: 'big.log' }} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByText('# big.log')).toBeTruthy()
  expect(screen.getByText(/only the first part/i)).toBeTruthy()
})

test('diff view shows changed lines and binary note', async () => {
  const fake = fakeClient()
  const { unmount } = render(
    <I18nProvider lang="en">
      <FileView
        store={createPitterStore(fake.client)}
        tab={{ id: 'f', kind: 'file', ...REF, path: 'a.md', diff: { staged: false } }}
      />
    </I18nProvider>,
  )
  await flush()
  expect(document.querySelector('[data-diff="-"]')?.textContent).toContain('b')
  expect(document.querySelector('[data-diff="+"]')?.textContent).toContain('c')
  unmount()
  render(
    <I18nProvider lang="en">
      <FileView
        store={createPitterStore(fake.client)}
        tab={{ id: 'g', kind: 'file', ...REF, path: 'x.png', diff: { staged: false } }}
      />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByText(/binary/i)).toBeTruthy()
})

test('late folder answer from the previous worktree is dropped', async () => {
  const fake = fakeClient()
  const waits: ((v: { name: string; dir: boolean; link: boolean }[]) => void)[] = []
  const list = fake.client.files.list
  fake.client.files.list = (h, w, path) =>
    w === 'wt-1' && path === 'docs' ? new Promise((resolve) => waits.push(resolve)) : list(h, w, path)
  const props = { client: fake.client, changes: [], notify: () => {}, onOpen: () => {} }
  const { rerender } = render(
    <I18nProvider lang="en">
      <FilesPanel {...props} worktree={REF} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByText('docs'))
  rerender(
    <I18nProvider lang="en">
      <FilesPanel {...props} worktree={{ hostId: 'h1', worktreeId: 'wt-2' }} />
    </I18nProvider>,
  )
  await flush()
  act(() => waits[0]!([{ name: 'from-old.md', dir: false, link: false }]))
  await flush()
  fireEvent.click(screen.getByText('docs'))
  await flush()
  expect(screen.queryByText('from-old.md')).toBeNull()
  expect(screen.getByText('a.md')).toBeTruthy()
})

test('new changes re-read the open folders', async () => {
  const fake = fakeClient()
  const props = { client: fake.client, worktree: REF, notify: () => {}, onOpen: () => {} }
  const { rerender } = render(
    <I18nProvider lang="en">
      <FilesPanel {...props} changes={[]} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByText('docs'))
  await flush()
  const before = fake.reads.length
  rerender(
    <I18nProvider lang="en">
      <FilesPanel {...props} changes={[{ path: 'docs/new.md', status: 'U', area: 'untracked' }]} />
    </I18nProvider>,
  )
  await flush()
  expect(fake.reads.slice(before)).toEqual(expect.arrayContaining(['list:', 'list:docs']))
})

test('binary file shows a note', async () => {
  const fake = fakeClient()
  fake.client.files.read = async (_h, _w, path) => ({ path, content: '', truncated: false, size: 0, binary: true })
  render(
    <I18nProvider lang="en">
      <FileView store={createPitterStore(fake.client)} tab={{ id: 'f', kind: 'file', ...REF, path: 'x.png' }} />
    </I18nProvider>,
  )
  await flush()
  expect(screen.getByText(/Binary file/)).toBeTruthy()
})

test('open folders survive closing the panel', async () => {
  const fake = fakeClient()
  const panel = (
    <I18nProvider lang="en">
      <FilesPanel client={fake.client} worktree={REF} changes={[]} notify={() => {}} onOpen={() => {}} />
    </I18nProvider>
  )
  const first = render(panel)
  await flush()
  fireEvent.click(screen.getByText('docs'))
  await flush()
  first.unmount()
  render(panel)
  await flush()
  expect(document.querySelector('[data-file-row="docs/a.md"]')).toBeTruthy()
})

const names = () => [...document.querySelectorAll('[data-file-row]')].map((e) => e.getAttribute('data-file-row'))

test('arrows move, expand and collapse, and only one row is in the Tab order', async () => {
  const fake = fakeClient()
  const onMenu = vi.fn()
  render(
    <I18nProvider lang="en">
      <FilesPanel
        client={fake.client}
        worktree={REF}
        changes={[]}
        notify={() => {}}
        onOpen={() => {}}
        onMenu={onMenu}
        current="docs/a.md"
      />
    </I18nProvider>,
  )
  await flush()
  const press = (key: string, more = {}) => fireEvent.keyDown(document.activeElement!, { key, ...more })
  const at = () => document.activeElement?.getAttribute('data-file-row')
  screen.getByRole('treeitem', { name: 'docs' }).focus()
  press('ArrowRight')
  await flush()
  expect(names()).toEqual(['docs', 'docs/a.md', 'README.md'])
  press('ArrowRight')
  expect(at()).toBe('docs/a.md')
  expect(document.activeElement!.getAttribute('aria-selected')).toBe('true')
  expect(document.querySelectorAll('[data-file-row][tabindex="0"]')).toHaveLength(1)
  press('F10', { shiftKey: true })
  expect(onMenu).toHaveBeenCalledWith('docs/a.md', false, expect.any(Number), expect.any(Number), true)
  press('End')
  expect(at()).toBe('README.md')
  press('ArrowUp')
  press('ArrowLeft')
  expect(at()).toBe('docs')
  press('ArrowLeft')
  expect(names()).toEqual(['docs', 'README.md'])
})

test('marks ignored items, removes them when hidden, and does not ask about their contents', async () => {
  const fake = fakeClient()
  fake.git.ignored = ['docs']
  const props = { client: fake.client, worktree: REF, changes: [], notify: () => {}, onOpen: () => {}, git: true }
  const { rerender } = render(
    <I18nProvider lang="en">
      <FilesPanel {...props} />
    </I18nProvider>,
  )
  await flush()
  fireEvent.click(screen.getByRole('treeitem', { name: /docs/ }))
  await flush()
  expect(screen.getAllByRole('img', { name: 'Ignored by Git' })).toHaveLength(1)
  expect(document.querySelector('[data-file-row="docs/a.md"]')!.getAttribute('title')).toContain('Ignored by Git')
  expect(fake.reads.filter((r) => r.startsWith('ignored:')).every((r) => !r.includes('docs/'))).toBe(true)
  rerender(
    <I18nProvider lang="en">
      <FilesPanel {...props} showIgnored={false} />
    </I18nProvider>,
  )
  expect(names()).toEqual(['README.md'])
  // When no longer ignored, asks again down to the items inside.
  fake.git.ignored = []
  rerender(
    <I18nProvider lang="en">
      <FilesPanel {...props} showIgnored={false} rev={1} />
    </I18nProvider>,
  )
  await flush()
  await flush()
  expect(names()).toEqual(['docs', 'docs/a.md', 'README.md'])
})

test('when the ignored state is unknown, reports it once and shows everything', async () => {
  const fake = fakeClient()
  fake.client.git.ignored = async () => {
    throw new Error('no answer')
  }
  const notify = vi.fn()
  const panel = (rev: number) => (
    <I18nProvider lang="en">
      <FilesPanel
        client={fake.client}
        worktree={REF}
        changes={[]}
        notify={notify}
        onOpen={() => {}}
        git
        showIgnored={false}
        rev={rev}
      />
    </I18nProvider>
  )
  const { rerender } = render(panel(0))
  await flush()
  rerender(panel(1))
  await flush()
  expect(names()).toEqual(['docs', 'README.md'])
  expect(notify).toHaveBeenCalledTimes(1)
})

test('draws only visible rows even with very many files', async () => {
  const fake = fakeClient()
  fake.client.files.list = async () =>
    Array.from({ length: 5000 }, (_, i) => ({ name: `f${String(i).padStart(4, '0')}.ts`, dir: false, link: false }))
  render(
    <I18nProvider lang="en">
      <FilesPanel client={fake.client} worktree={REF} changes={[]} notify={() => {}} onOpen={() => {}} />
    </I18nProvider>,
  )
  await flush()
  expect(names().length).toBeLessThan(100)
  act(() => document.querySelector<HTMLElement>('[data-file-row]')!.focus())
  fireEvent.keyDown(document.activeElement!, { key: 'End' })
  expect(document.activeElement!.getAttribute('data-file-row')).toBe('f4999.ts')
})
