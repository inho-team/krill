import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore, usePitter, type FileTab } from '../src/api/store.js'
import { FileView } from '../src/git/FileView.js'
import { GitPanel } from '../src/git/GitPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

const ref = { hostId: 'h1', worktreeId: 'wt-1' }

async function setup() {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  const id = store.openFile(ref, 'guide.txt')
  const edit = async (path: string, at = ref) => {
    const key = store.openFile(at, path)
    store.editFile(key, await fake.client.files.read(at.hostId, at.worktreeId, path))
    return key
  }
  const saved = await edit('saved.txt')
  const dirty = await edit('dirty.txt')
  store.typeDraft(dirty, '내가 쓰는 중')
  const other = await edit('other.txt', { ...ref, hostId: 'h2' })
  function Viewer() {
    const tab = usePitter(store, (s) => s.tabs.find((x) => x.id === id) as FileTab)
    return <FileView store={store} tab={tab} />
  }
  render(
    <I18nProvider lang="ko">
      <Viewer />
      <GitPanel
        client={fake.client}
        worktree={ref}
        notify={store.notify}
        onOpenDiff={() => {}}
        onCheckout={store.refreshCheckedOutFiles}
      />
    </I18nProvider>,
  )
  await screen.findByText('# guide.txt')
  Object.assign(fake.files.disk, {
    'guide.txt': '새 안내서',
    'saved.txt': '저장된 다른 글',
    'dirty.txt': '다른 브랜치',
    'other.txt': '바뀌면 안 됨',
  })
  return { fake, store, saved, dirty, other }
}

test('브랜치를 바꾸면 읽기 탭과 저장된 편집 탭만 새 내용과 판을 받는다', async () => {
  const { store, saved, dirty, other } = await setup()
  const before = store.get().drafts
  fireEvent.click(screen.getByRole('button', { name: /브랜치 체크아웃/ }))
  fireEvent.click(screen.getByRole('menuitem', { name: /feat\/x/ }))
  await screen.findByText('새 안내서')
  await waitFor(() =>
    expect(store.get().drafts[saved]).toMatchObject({
      saved: '저장된 다른 글',
      text: '저장된 다른 글',
      version: 'v:저장된 다른 글',
    }),
  )
  expect(store.get().drafts[dirty]).toBe(before[dirty])
  expect(store.get().drafts[other]).toBe(before[other])
  expect(await store.saveDraft(dirty)).toBe(false)
  expect(store.get().drafts[dirty]).toMatchObject({ text: '내가 쓰는 중', conflict: { reason: 'changed' } })
})

test('다시 읽는 동안 입력한 글은 늦은 응답으로 덮어쓰지 않는다', async () => {
  const { fake, store, saved } = await setup()
  const read = fake.client.files.read
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  vi.spyOn(fake.client.files, 'read').mockImplementation(async (...args) => {
    if (args[2] === 'saved.txt') await gate
    return read(...args)
  })
  await act(async () => {
    const pending = store.refreshCheckedOutFiles(ref)
    store.typeDraft(saved, '전환 직후 입력')
    release()
    await pending
  })
  expect(store.get().drafts[saved]?.text).toBe('전환 직후 입력')
})

test('브랜치 전환이 거부되면 탭과 편집본을 그대로 둔다', async () => {
  const { fake, store } = await setup()
  const { tabs, drafts } = store.get()
  const actGit = vi.spyOn(fake.client.git, 'act').mockRejectedValueOnce(new Error('checkout failed'))
  fireEvent.click(screen.getByRole('button', { name: /브랜치 체크아웃/ }))
  fireEvent.click(screen.getByRole('menuitem', { name: /feat\/x/ }))
  await waitFor(() => expect(actGit).toHaveBeenCalledOnce())
  expect(store.get().tabs).toBe(tabs)
  expect(store.get().drafts).toBe(drafts)
  expect(screen.getByText('# guide.txt')).toBeTruthy()
})

test('두 번 전환한 뒤 첫 번째 읽기가 늦게 끝나도 최신 브랜치를 유지한다', async () => {
  const { fake, store, saved } = await setup()
  const read = fake.client.files.read
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  const old = store.get().drafts[saved]!
  let first = true
  vi.spyOn(fake.client.files, 'read').mockImplementation(async (...args) => {
    const file = await read(...args)
    if (args[2] === 'saved.txt' && first) {
      first = false
      await gate
    }
    return file
  })
  await act(async () => {
    const pending = store.refreshCheckedOutFiles(ref)
    fake.files.disk['saved.txt'] = old.saved
    await store.refreshCheckedOutFiles(ref)
    release()
    await pending
  })
  expect(store.get().drafts[saved]).toBe(old)
})

test('저장이 진행 중이면 전환 후에도 편집본과 저장 판을 교체하지 않는다', async () => {
  const { fake, store, saved } = await setup()
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  vi.spyOn(fake.client.files, 'write').mockImplementationOnce(async () => {
    await gate
    return { state: 'saved', version: 'pending' }
  })
  const saving = store.saveDraft(saved)
  const before = store.get().drafts[saved]
  await act(async () => store.refreshCheckedOutFiles(ref))
  expect(store.get().drafts[saved]).toBe(before)
  release()
  await saving
})
