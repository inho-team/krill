import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore, type FileTab } from '../src/api/store.js'
import { FileDialog, type FileTask } from '../src/git/FileDialog.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

const REF = { hostId: 'h1', worktreeId: 'wt-1' }
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

function open(task: FileTask, prepare?: (store: ReturnType<typeof createPitterStore>) => void) {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  prepare?.(store)
  const [onChanged, onClose] = [vi.fn(), vi.fn()]
  render(
    <I18nProvider lang="en">
      <FileDialog store={store} worktree={REF} task={task} onChanged={onChanged} onClose={onClose} />
    </I18nProvider>,
  )
  const press = async (name: string) => {
    fireEvent.click(screen.getByRole('button', { name }))
    await flush()
  }
  const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } })
  const files = () => store.get().tabs.filter((t): t is FileTab => t.kind === 'file')
  return { fake, store, onChanged, onClose, press, type, files }
}
const disabled = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name }).disabled

test('새 파일은 고른 폴더에서 시작하고, 만들면 편집기로 연다', async () => {
  const d = open({ op: 'new', path: 'docs', folder: true })
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('docs/')
  expect(disabled('Create')).toBe(true)
  for (const wrong of ['../a', '/a', '.git/x', 'a//b']) {
    d.type(wrong)
    expect(disabled('Create')).toBe(true)
  }
  d.type('docs/new.md')
  await d.press('Create')
  expect(d.fake.files.changes).toEqual(['create docs/new.md'])
  expect(d.files().map((t) => t.path)).toEqual(['docs/new.md'])
  expect(Object.keys(d.store.get().drafts)).toEqual([d.files()[0]!.id])
  expect(d.onChanged).toHaveBeenCalled()
  expect(d.onClose).toHaveBeenCalled()
})

test('이미 있는 이름이면 덮어쓰지 않았다고 알리고 창을 남긴다', async () => {
  const d = open({ op: 'rename', path: 'a.md', folder: false }, (s) => s.openFile(REF, 'a.md'))
  d.fake.files.changed = 'exists'
  expect(disabled('Rename')).toBe(true)
  d.type('b.md')
  await d.press('Rename')
  expect(screen.getByRole('alert').textContent).toContain('b.md already exists')
  expect(d.files().map((t) => t.path)).toEqual(['a.md'])
  expect(d.onClose).not.toHaveBeenCalled()
})

test('폴더 이름을 바꾸면 그 아래 열린 파일이 쓰던 글을 지닌 채 따라간다', async () => {
  const d = open({ op: 'rename', path: 'docs', folder: true }, (s) => {
    const id = s.openFile(REF, 'docs/a.md')
    s.editFile(id, { path: 'docs/a.md', content: 'a', truncated: false, size: 1, version: 'v' })
    s.typeDraft(id, 'mine')
    s.openFile(REF, 'docs2/b.md')
    s.openFile(REF, 'docs/a.md', { staged: true })
  })
  d.type('guide')
  await d.press('Rename')
  expect(d.fake.files.changes).toEqual(['rename docs guide'])
  expect(d.files().map((t) => t.path)).toEqual(['guide/a.md', 'docs2/b.md', 'docs/a.md'])
  expect(d.store.get().drafts[d.files()[0]!.id]!.text).toBe('mine')
})

test('폴더는 이름을 입력해야 지우고, 저장하지 않은 글이 있는 탭은 남긴다', async () => {
  const d = open({ op: 'delete', path: 'src/docs', folder: true }, (s) => {
    const id = s.openFile(REF, 'src/docs/a.md')
    s.editFile(id, { path: 'src/docs/a.md', content: 'a', truncated: false, size: 1, version: 'v' })
    s.typeDraft(id, 'mine')
    s.openFile(REF, 'src/docs/b.md')
  })
  expect(screen.getByText('1 tab(s) with unsaved changes stay open.')).toBeTruthy()
  expect(disabled('Delete')).toBe(true)
  d.type('docs')
  await d.press('Delete')
  expect(d.fake.files.changes).toEqual(['remove src/docs true'])
  expect(d.files().map((t) => t.path)).toEqual(['src/docs/a.md'])
})

test('답을 잃으면 됐다고도 안 됐다고도 하지 않고 목록을 다시 읽는다', async () => {
  const d = open({ op: 'delete', path: 'a.md', folder: false }, (s) => s.openFile(REF, 'a.md'))
  d.fake.files.fail = new ApiFailure({ code: 'outcome_unknown', message: 'x' })
  await d.press('Delete')
  expect(d.fake.files.changes).toEqual(['remove a.md false'])
  expect(screen.getByRole('alert').textContent).toContain('Couldn’t confirm the change')
  expect(d.onChanged).toHaveBeenCalled()
  expect(d.files()).toHaveLength(1)
})
