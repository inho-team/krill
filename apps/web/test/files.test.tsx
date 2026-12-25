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
// jsdom은 높이를 재지 않아, 보이는 줄만 그리는 목록에 높이를 준다.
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

test('목록은 폴더를 먼저 두고, 숨김 파일을 가리고, 이름의 숫자를 수로 견준다', () => {
  const of = (name: string, kind: 'file' | 'dir' = 'file') => ({ name, kind, size: 0, modifiedAt: 0 })
  const list = [of('b10'), of('.x'), of('b2'), of('z', 'dir')]
  expect(shownEntries(list, false).map((e) => e.name)).toEqual(['z', 'b2', 'b10'])
  expect(shownEntries(list, true)).toHaveLength(4)
})

test('고르기는 넓히고 더하고, 다시 읽으면 남은 것만 지킨다', () => {
  const order = ['a', 'b', 'c', 'd']
  const range = extended(only('b'), order, 'd')
  expect([...range.names]).toEqual(['b', 'c', 'd'])
  expect([...extended(range, order, 'a').names]).toEqual(['a', 'b'])
  expect([...toggled(range, 'c').names]).toEqual(['b', 'd'])
  expect([...kept(range, ['a', 'd']).names]).toEqual(['d'])
  expect([sizeText(0), sizeText(1536), sizeText(734_003_200)]).toEqual(['0 B', '1.5 KB', '700 MB'])
})

test('두 쪽의 홈 폴더를 보이고, 자판만으로 폴더를 오간다', async () => {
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

test('파일이 아주 많아도 보이는 줄만 그리고, 커서와 끄는 줄은 남긴다', async () => {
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
  // 목록이 가리키는 줄이 있어야 화면 읽기 프로그램이 읽는다.
  const cursor = document.getElementById(remote.list.getAttribute('aria-activedescendant')!)!
  expect(cursor.dataset.name).toBe('f19999')
  expect(remote.names()).toContain('f1')
  expect(remote.names().length).toBeLessThan(100)
  await press(remote.list, 'a', { metaKey: true })
  expect(remote.picked().length).toBe(remote.names().length)
})

test('없는 폴더를 적으면 보던 폴더가 남고 까닭을 보인다', async () => {
  const { remote } = await shown()
  const field = remote.getByLabelText('폴더 경로')
  fireEvent.change(field, { target: { value: '/none' } })
  await press(field, 'Enter')
  expect(remote.getByRole('alert').textContent).toContain('찾지 못했어요')
  expect(remote.names()).toContain('app')
})

test('겹치지 않으면 바로 올리고, 넣은 폴더를 다시 읽는다', async () => {
  const { store, local, remote } = await shown()
  fireEvent.click(local.row('photo.jpg'))
  fireEvent.click(local.getByRole('button', { name: '올리기' }))
  await flush()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(store.get().transfers).toMatchObject([{ direction: 'up', name: 'photo.jpg', to: '/home/dev', state: 'done' }])
  expect(remote.names()).toContain('photo.jpg')
})

test('이름이 겹치면 한 번에 묻고, 기본은 건너뛰기다', async () => {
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

test('파일과 폴더가 겹치면 모두 덮어쓰기를 골라도 그 줄은 건너뛴다', async () => {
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
  // 안 되면 까닭을 보이고 창이 남는다.
  expect(ask.getByRole('alert').textContent).toBe('디스크가 가득 찼어요.')
})

test('끌어서 반대쪽 폴더에 놓으면 그 폴더로 옮긴다. 같은 쪽에는 놓이지 않는다', async () => {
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

test('큰 전송은 멈추고 잇고, 끝난 것은 목록에서 뺀다', async () => {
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

test('바뀐 원본은 처음부터 다시 옮긴다', async () => {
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

test('지우기는 개수를 보이고 취소에 초점을 둔다', async () => {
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

test('운영 서버는 지문과 암호를 확인하고 열며, 폴더는 이름을 적어야 지운다', async () => {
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

test('묻는 창에서 그만두면 서버 쪽만 비고, 다시 열 수 있다', async () => {
  const { local, remote } = await shown('c-prod')
  fireEvent.click(screen.getByRole('button', { name: '취소' }))
  await flush()
  expect(remote.getByRole('alert').textContent).toContain('연결하지 않았어요')
  expect(local.names()).toContain('notes.txt')
  fireEvent.click(remote.getByRole('button', { name: '다시 시도' }))
  await flush()
  expect(screen.getByRole('dialog', { name: '처음 연결하는 서버예요' })).toBeTruthy()
})

test('쉬는 사이 연결이 닫혔으면 다시 열고 하던 일을 잇는다', async () => {
  const { files, remote } = await shown()
  const open = vi.spyOn(files, 'open')
  vi.spyOn(files, 'list').mockRejectedValueOnce(refusal('closed'))
  fireEvent.doubleClick(remote.row('app'))
  await flush()
  expect(open).toHaveBeenCalledTimes(1)
  expect(remote.path()).toBe('/home/dev/app')
})

test('새 폴더와 이름 바꾸기, 권한 바꾸기', async () => {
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

test('서버의 글을 고치고, 그 사이 바뀌었으면 덮어쓰지 않는다', async () => {
  const { store, files, remote } = await shown()
  const path = '/home/dev/notes.txt'
  fireEvent.doubleClick(remote.row('notes.txt'))
  const tab = store.get().tabs.find((x) => x.kind === 'remote-file')!
  const open = await files.read('c-dev', path)
  store.editFile(tab.id, { path, content: open.text, truncated: false, size: 1, version: open.hash })
  store.typeDraft(tab.id, '내 글\n')
  await files.save('c-dev', { path, text: '남의 글\n', base: open.hash })
  expect(await store.saveDraft(tab.id)).toBe(false)
  expect(store.get().drafts[tab.id]!.conflict).toMatchObject({ reason: 'changed', disk: { content: '남의 글\n' } })
  expect((await files.read('c-dev', path)).text).toBe('남의 글\n')
  expect(await store.saveDraft(tab.id, true)).toBe(true)
  expect((await files.read('c-dev', path)).text).toBe('내 글\n')

  store.typeDraft(tab.id, '저장 전\n')
  await act(async () => store.leaveTab(tab.id))
  expect(screen.getByRole('dialog').textContent).toContain(path)
  expect(store.get().tabs).toContain(tab)
})

test('바꿔치기를 못 하는 파일은 물은 뒤에만 그대로 덮어쓴다', async () => {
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

test('연결마다 파일 탭은 하나고, 닫은 탭은 되살린다', async () => {
  const { store } = await shown()
  store.openFilesTab('c-dev')
  expect(store.get().tabs).toHaveLength(1)
  const { id } = store.get().tabs[0]!
  store.closeTab(id)
  expect(store.get().tabs).toHaveLength(0)
  await act(() => store.reopenTab())
  expect(store.get().tabs).toMatchObject([{ kind: 'files', connectionId: 'c-dev' }])
})
