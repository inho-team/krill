import type { Connection } from '@pitter/protocol'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { MOCK_CONNECTIONS } from '../src/api/mock-connections.js'
import { createPitterStore, type FilesTab } from '../src/api/store.js'
import { ConnectionsRoot } from '../src/connections/ConnectionAsks.js'
import { FilesPane } from '../src/files/FilesPane.js'
import { extended, kept, only, shownEntries, sizeText, toggled } from '../src/files/listing.js'
import { UnsavedGuard } from '../src/git/UnsavedGuard.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

afterEach(() => vi.restoreAllMocks())
// jsdom does not measure height, so gives one to the list that draws only visible rows.
beforeEach(() => void vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(560))
const flush = () => act(() => new Promise((r) => setTimeout(r, 5)))
const refusal = (failure: string) =>
  new ApiFailure({ code: 'file_failed', message: failure, failure } as unknown as ApiFailure['error'])

async function shown(id = 'c-dev', connections: Connection[] = MOCK_CONNECTIONS) {
  const fake = fakeClient({ connections })
  const store = createPitterStore(fake.client)
  store.start()
  await flush()
  store.openFilesTab(id)
  const tab = store.get().tabs.find((x): x is FilesTab => x.kind === 'files')!
  render(
    <I18nProvider lang="ko">
      <FilesPane store={store} tab={tab} />
      <ConnectionsRoot store={store} />
      <UnsavedGuard store={store} />
    </I18nProvider>,
  )
  await flush()
  const side = (at: 'local' | 'remote') => {
    const el = document.querySelector<HTMLElement>(`[data-side="${at}"]`)!
    const list = within(el).getByRole('listbox')
    return {
      ...within(el),
      list,
      names: () => [...list.querySelectorAll<HTMLElement>('[data-name]')].map((x) => x.dataset.name),
      row: (name: string) => list.querySelector<HTMLElement>(`[data-name="${name}"]`)!,
      picked: () => [...list.querySelectorAll<HTMLElement>('[aria-selected="true"]')].map((x) => x.dataset.name),
      path: () => within(el).getByLabelText<HTMLInputElement>('폴더 경로').value,
    }
  }
  const files = fake.client.remoteFiles
  return { fake, store, files, local: side('local'), remote: side('remote') }
}
const press = async (el: HTMLElement, key: string, o: object = {}) => {
  fireEvent.keyDown(el, { key, ...o })
  await flush()
}

test('the list puts folders first, hides hidden files, and compares numbers in names as numbers', () => {
  const of = (name: string, kind: 'file' | 'dir' = 'file') => ({ name, kind, size: 0, modifiedAt: 0 })
  const list = [of('b10'), of('.x'), of('b2'), of('z', 'dir')]
  expect(shownEntries(list, false).map((e) => e.name)).toEqual(['z', 'b2', 'b10'])
  expect(shownEntries(list, true)).toHaveLength(4)
})

test('selection extends and adds, and rereading keeps only what remains', () => {
  const order = ['a', 'b', 'c', 'd']
  const range = extended(only('b'), order, 'd')
  expect([...range.names]).toEqual(['b', 'c', 'd'])
  expect([...extended(range, order, 'a').names]).toEqual(['a', 'b'])
  expect([...toggled(range, 'c').names]).toEqual(['b', 'd'])
  expect([...kept(range, ['a', 'd']).names]).toEqual(['d'])
  expect([sizeText(0), sizeText(1536), sizeText(734_003_200)]).toEqual(['0 B', '1.5 KB', '700 MB'])
})

test('shows the home folders of both sides and moves through folders with the keyboard alone', async () => {
  const { local, remote } = await shown()
  expect(local.path()).toBe('/Users/me')
  expect(local.names()).not.toContain('.zshrc')
  expect(remote.names()).toEqual(['app', '.bashrc', 'backup.tar.gz', 'notes.txt'])
  await press(remote.list, 'ArrowDown')
  await press(remote.list, 'Enter')
  expect(remote.path()).toBe('/home/dev/app')
  await press(remote.list, 'ArrowDown')
  await press(remote.list, 'ArrowDown', { shiftKey: true })
  expect(remote.picked()).toEqual(['current', 'logs'])
  await press(remote.list, 'a', { metaKey: true })
  expect(remote.picked()).toHaveLength(5)
  await press(remote.list, 'Backspace')
  expect(remote.path()).toBe('/home/dev')
  expect(remote.picked()).toEqual([])
})

test('draws only visible rows even with very many files, keeping the cursor row and dragged rows', async () => {
  const { files, remote } = await shown()
  const entries = Array.from({ length: 20_000 }, (_, i) => ({
    name: `f${i}`,
    kind: 'file' as const,
    size: 1,
    modifiedAt: 0,
  }))
  files.list = async (_id, path) => ({ path, parent: '/', entries })
  const field = remote.getByLabelText('폴더 경로')
  fireEvent.change(field, { target: { value: '/many' } })
  await press(field, 'Enter')
  expect(remote.names().length).toBeLessThan(100)
  expect(remote.row('f0').getAttribute('aria-setsize')).toBe('20000')
  fireEvent.dragStart(remote.row('f1'), { dataTransfer: { setData: () => {} } })
  await press(remote.list, 'End')
  // The row the list points to must exist for screen readers to read it.
  const cursor = document.getElementById(remote.list.getAttribute('aria-activedescendant')!)!
  expect(cursor.dataset.name).toBe('f19999')
  expect(remote.names()).toContain('f1')
  expect(remote.names().length).toBeLessThan(100)
  await press(remote.list, 'a', { metaKey: true })
  expect(remote.picked().length).toBe(remote.names().length)
})

test('typing a missing folder keeps the current one and shows the reason', async () => {
  const { remote } = await shown()
  const field = remote.getByLabelText('폴더 경로')
  fireEvent.change(field, { target: { value: '/none' } })
  await press(field, 'Enter')
  expect(remote.getByRole('alert').textContent).toContain('찾지 못했어요')
  expect(remote.names()).toContain('app')
})

test('uploads right away when nothing clashes, and rereads the receiving folder', async () => {
  const { store, local, remote } = await shown()
  fireEvent.click(local.row('photo.jpg'))
  fireEvent.click(local.getByRole('button', { name: '올리기' }))
  await flush()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(store.get().transfers).toMatchObject([{ direction: 'up', name: 'photo.jpg', to: '/home/dev', state: 'done' }])
  expect(remote.names()).toContain('photo.jpg')
})

test('asks about clashing names at once, and skip is the default', async () => {
  const { files, local, remote } = await shown()
  const create = vi.spyOn(files, 'createTransfer')
  fireEvent.click(local.row('notes.txt'))
  fireEvent.click(local.getByRole('button', { name: '올리기' }))
  await flush()
  const ask = within(screen.getByRole('dialog', { name: '같은 이름이 1개 있어요' }))
  expect(document.activeElement).toBe(ask.getByLabelText('건너뛰기'))
  expect(create).not.toHaveBeenCalled()
  fireEvent.click(ask.getByLabelText('덮어쓰기'))
  fireEvent.change(ask.getByLabelText('notes.txt'), { target: { value: 'rename' } })
  fireEvent.click(ask.getByRole('button', { name: '올리기' }))
  await flush()
  expect(create.mock.calls[0]![0]).toMatchObject({ onConflict: 'overwrite', each: { 'notes.txt': 'rename' } })
  expect(remote.names()).toContain('notes (2).txt')
})

test('when a file clashes with a folder, that row is skipped even with overwrite all', async () => {
  const { files, local } = await shown()
  vi.spyOn(files, 'checkTransfer').mockResolvedValue({
    files: 2,
    folders: 0,
    bytes: 2,
    skipped: 0,
    conflicts: 2,
    names: [
      { path: 'a', blocked: false },
      { path: 'b', blocked: true },
    ],
  })
  const create = vi.spyOn(files, 'createTransfer').mockRejectedValue(refusal('full'))
  fireEvent.click(local.row('photo.jpg'))
  fireEvent.click(local.getByRole('button', { name: '올리기' }))
  await flush()
  const ask = within(screen.getByRole('dialog'))
  fireEvent.click(ask.getByLabelText('덮어쓰기'))
  fireEvent.click(ask.getByRole('button', { name: '올리기' }))
  await flush()
  expect(create.mock.calls[0]![0].each).toEqual({ a: 'overwrite', b: 'skip' })
  // On failure, shows the reason and the dialog stays.
  expect(ask.getByRole('alert').textContent).toBe('디스크가 가득 찼어요.')
})

test('dropping on a folder on the other side moves into it, and the same side does not accept drops', async () => {
  const { store, local, remote } = await shown()
  const dataTransfer = { setData() {}, types: [], files: [] }
  fireEvent.dragStart(local.row('photo.jpg'), { dataTransfer })
  fireEvent.drop(local.row('Documents'), { dataTransfer })
  await flush()
  expect(store.get().transfers).toEqual([])
  fireEvent.drop(remote.row('app'), { dataTransfer })
  await flush()
  expect(store.get().transfers).toMatchObject([{ to: '/home/dev/app', state: 'done' }])
})

test('a large transfer can pause and resume, and finished ones are removed from the list', async () => {
  const { store, remote, local } = await shown()
  fireEvent.click(remote.row('backup.tar.gz'))
  fireEvent.click(remote.getByRole('button', { name: '내려받기' }))
  await flush()
  const list = within(screen.getByRole('region', { name: '전송' }))
  expect(list.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('40')
  fireEvent.click(list.getByRole('button', { name: '멈추기' }))
  await flush()
  expect(store.get().transfers[0]!.state).toBe('paused')
  fireEvent.click(list.getByRole('button', { name: '잇기' }))
  await flush()
  expect(local.names()).toContain('backup.tar.gz')
  fireEvent.click(list.getByRole('button', { name: '끝난 것 빼기' }))
  await flush()
  expect(screen.queryByRole('region', { name: '전송' })).toBeNull()
})

test('a changed source is transferred again from the start', async () => {
  const { store, files, remote } = await shown()
  fireEvent.click(remote.row('backup.tar.gz'))
  fireEvent.click(remote.getByRole('button', { name: '내려받기' }))
  await flush()
  const [x] = store.get().transfers
  vi.spyOn(files, 'transfers').mockResolvedValue([{ ...x!, state: 'failed', failure: 'source_changed' }])
  await act(() => store.watchTransfers())
  const go = vi.spyOn(files, 'actTransfer')
  fireEvent.click(screen.getByRole('button', { name: '처음부터 다시' }))
  await flush()
  expect(go).toHaveBeenCalledWith(x!.id, 'restart')
})

test('delete shows the count and focuses Cancel', async () => {
  const { files, remote } = await shown()
  const remove = vi.spyOn(files, 'remove')
  fireEvent.click(remote.row('app'))
  await press(remote.list, 'Delete')
  const ask = within(screen.getByRole('dialog', { name: '지우기' }))
  expect(ask.getByText(/폴더 2개, 파일 5개/)).toBeTruthy()
  expect(document.activeElement).toBe(ask.getByRole('button', { name: '취소' }))
  expect(remove).not.toHaveBeenCalled()
  fireEvent.click(ask.getByRole('button', { name: '지우기' }))
  await flush()
  expect(remote.names()).not.toContain('app')
})

test('a production server opens after checking its fingerprint and passphrase, and deleting a folder needs its name typed', async () => {
  const { files, remote } = await shown('c-prod')
  fireEvent.click(screen.getByRole('button', { name: '확인했어요, 연결' }))
  await flush()
  fireEvent.change(screen.getByLabelText('개인 키의 암호'), { target: { value: 'x' } })
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '연결' }))
  await flush()
  expect(remote.names()).toContain('app')
  expect(remote.getByText('운영')).toBeTruthy()
  const remove = vi.spyOn(files, 'remove')
  fireEvent.click(remote.row('app'))
  await press(remote.list, 'Delete')
  const ask = within(screen.getByRole('dialog', { name: '지우기' }))
  const go = ask.getByRole<HTMLButtonElement>('button', { name: '지우기' })
  expect(go.disabled).toBe(true)
  fireEvent.change(ask.getByRole('textbox'), { target: { value: 'app' } })
  fireEvent.click(go)
  await flush()
  expect(remove).toHaveBeenCalledWith('c-prod', ['/home/dev/app'], 'app')
})

test('stopping at the prompt leaves only the server side empty, and it can be opened again', async () => {
  const { local, remote } = await shown('c-prod')
  fireEvent.click(screen.getByRole('button', { name: '취소' }))
  await flush()
  expect(remote.getByRole('alert').textContent).toContain('연결하지 않았어요')
  expect(local.names()).toContain('notes.txt')
  fireEvent.click(remote.getByRole('button', { name: '다시 시도' }))
  await flush()
  expect(screen.getByRole('dialog', { name: '처음 연결하는 서버예요' })).toBeTruthy()
})

test('if the connection closed while idle, reopens it and continues the task', async () => {
  const { files, remote } = await shown()
  const open = vi.spyOn(files, 'open')
  vi.spyOn(files, 'list').mockRejectedValueOnce(refusal('closed'))
  fireEvent.doubleClick(remote.row('app'))
  await flush()
  expect(open).toHaveBeenCalledTimes(1)
  expect(remote.path()).toBe('/home/dev/app')
})

test('new folder, rename and change permissions', async () => {
  const { files, remote } = await shown()
  fireEvent.click(remote.getByRole('button', { name: '새 폴더' }))
  const field = () => within(screen.getByRole('dialog')).getByLabelText('이름')
  fireEvent.change(field(), { target: { value: 'app' } })
  fireEvent.submit(field())
  await flush()
  expect(screen.getByRole('alert').textContent).toBe('같은 이름이 이미 있어요.')
  fireEvent.change(field(), { target: { value: 'new' } })
  fireEvent.submit(field())
  await flush()
  fireEvent.click(remote.row('new'))
  await press(remote.list, 'F2')
  fireEvent.change(field(), { target: { value: 'renamed' } })
  fireEvent.submit(field())
  await flush()
  expect(remote.names()).toContain('renamed')

  const chmod = vi.spyOn(files, 'chmod')
  fireEvent.contextMenu(remote.row('notes.txt'))
  fireEvent.click(screen.getByRole('menuitem', { name: '권한 바꾸기' }))
  fireEvent.click(screen.getByLabelText('그룹 · 쓰기'))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '바꾸기' }))
  await flush()
  expect(chmod).toHaveBeenCalledWith('c-dev', '/home/dev/notes.txt', 0o664)
})

test('edits text on the server, and does not overwrite if it changed meanwhile', async () => {
  const { store, files, remote } = await shown()
  const path = '/home/dev/notes.txt'
  fireEvent.doubleClick(remote.row('notes.txt'))
  const tab = store.get().tabs.find((x) => x.kind === 'remote-file')!
  const open = await files.read('c-dev', path)
  store.editFile(tab.id, { path, content: open.text, truncated: false, size: 1, version: open.hash })
  store.typeDraft(tab.id, 'my text\n')
  await files.save('c-dev', { path, text: 'their text\n', base: open.hash })
  expect(await store.saveDraft(tab.id)).toBe(false)
  expect(store.get().drafts[tab.id]!.conflict).toMatchObject({ reason: 'changed', disk: { content: 'their text\n' } })
  expect((await files.read('c-dev', path)).text).toBe('their text\n')
  expect(await store.saveDraft(tab.id, true)).toBe(true)
  expect((await files.read('c-dev', path)).text).toBe('my text\n')

  store.typeDraft(tab.id, 'before saving\n')
  await act(async () => store.leaveTab(tab.id))
  expect(screen.getByRole('dialog').textContent).toContain(path)
  expect(store.get().tabs).toContain(tab)
})

test('a file that cannot be swapped atomically is overwritten in place only after asking', async () => {
  const { store, files } = await shown()
  const path = '/home/dev/app/readonly.conf'
  store.openRemoteFile('c-dev', path)
  const tab = store.get().tabs.at(-1)!
  const open = await files.read('c-dev', path)
  store.editFile(tab.id, { path, content: open.text, truncated: false, size: 1, version: open.hash })
  store.typeDraft(tab.id, 'listen 81;\n')
  expect(await store.saveDraft(tab.id)).toBe(false)
  expect(store.get().drafts[tab.id]!.conflict).toMatchObject({ reason: 'in-place' })
  expect((await files.read('c-dev', path)).text).toBe('listen 80;\n')
  expect(await store.saveDraft(tab.id, true)).toBe(true)
  expect((await files.read('c-dev', path)).text).toBe('listen 81;\n')
})

test('one file tab per connection, and a closed tab can be restored', async () => {
  const { store } = await shown()
  store.openFilesTab('c-dev')
  expect(store.get().tabs).toHaveLength(1)
  const { id } = store.get().tabs[0]!
  store.closeTab(id)
  expect(store.get().tabs).toHaveLength(0)
  await act(() => store.reopenTab())
  expect(store.get().tabs).toMatchObject([{ kind: 'files', connectionId: 'c-dev' }])
})
