import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore, type FileTab } from '../src/api/store.js'
import { FileView } from '../src/git/FileView.js'
import { indentOf, lineBreakOf, withFinalNewline } from '../src/git/text-format.js'
import { UnsavedGuard } from '../src/git/UnsavedGuard.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

const REF = { hostId: 'h1', worktreeId: 'w1' }

async function editing(path = 'a.md') {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.openFile(REF, path)
  const { id } = store.get().tabs[0]!
  store.editFile(id, await fake.client.files.read(REF.hostId, REF.worktreeId, path))
  return { fake, store, id, draft: () => store.get().drafts[id] }
}

test('저장하면 새 판을 기준으로 이어 고친다', async () => {
  const { fake, store, id, draft } = await editing()
  store.typeDraft(id, 'one\n')
  expect(await store.saveDraft(id)).toBe(true)
  store.typeDraft(id, 'two\n')
  expect(await store.saveDraft(id)).toBe(true)
  expect(fake.files.writes.map((w) => w.version)).toEqual(['v:# a.md\n', 'v:one\n'])
  expect(fake.files.disk['a.md']).toBe('two\n')
  expect(draft()).toMatchObject({ saved: 'two\n', text: 'two\n' })
})

test('그 사이 바뀐 파일은 덮어쓰지 않고, 고른 뒤에만 내 글로 바꾼다', async () => {
  const { fake, store, id, draft } = await editing()
  store.typeDraft(id, 'mine\n')
  fake.files.disk['a.md'] = 'agent\n'
  expect(await store.saveDraft(id)).toBe(false)
  expect(fake.files.disk['a.md']).toBe('agent\n')
  expect(draft()).toMatchObject({ text: 'mine\n', conflict: { reason: 'changed', disk: { content: 'agent\n' } } })
  // 비교를 보는 사이 또 바뀌면 다시 묻는다.
  fake.files.disk['a.md'] = 'agent 2\n'
  expect(await store.saveDraft(id, true)).toBe(false)
  expect(draft()!.conflict).toMatchObject({ disk: { content: 'agent 2\n' } })
  expect(await store.saveDraft(id, true)).toBe(true)
  expect(fake.files.disk['a.md']).toBe('mine\n')
  expect(draft()!.conflict).toBeUndefined()
})

test('지워진 파일은 고른 뒤에만 다시 만든다', async () => {
  const { fake, store, id, draft } = await editing()
  store.typeDraft(id, 'mine\n')
  fake.files.missing = true
  expect(await store.saveDraft(id)).toBe(false)
  expect(draft()!.conflict).toEqual({ reason: 'missing' })
  expect(fake.files.writes.at(-1)).not.toHaveProperty('recreate')
  expect(await store.saveDraft(id, true)).toBe(true)
  expect(fake.files.writes.at(-1)).toMatchObject({ recreate: true })
})

test('저장하는 동안 더 쓴 글은 저장하지 않은 글로 남는다', async () => {
  const { store, id, draft } = await editing()
  store.typeDraft(id, 'one\n')
  const saving = store.saveDraft(id)
  const again = store.saveDraft(id)
  store.typeDraft(id, 'one\ntwo\n')
  expect(await again).toBe(false)
  expect(await saving).toBe(false)
  expect(draft()).toMatchObject({ saved: 'one\n', text: 'one\ntwo\n' })
})

test('저장 답을 잃으면 글을 지키고 다시 저장할 수 있다', async () => {
  const { fake, store, id, draft } = await editing()
  store.typeDraft(id, 'mine\n')
  fake.files.fail = new ApiFailure({ code: 'outcome_unknown', message: '모른다' })
  expect(await store.saveDraft(id)).toBe(false)
  expect(draft()).toMatchObject({ text: 'mine\n', error: { unknown: true } })
  delete fake.files.fail
  expect(await store.saveDraft(id)).toBe(true)
  expect(draft()!.error).toBeUndefined()
})

test('저장하지 않은 탭을 닫으면 묻고, 저장하지 못하면 닫지 않는다', async () => {
  const { fake, store, id } = await editing()
  store.typeDraft(id, 'mine\n')
  render(
    <I18nProvider lang="ko">
      <UnsavedGuard store={store} />
    </I18nProvider>,
  )
  const unload = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  expect(unload()).toBe(true)
  store.leaveTab(id)
  await userEvent.click(await screen.findByRole('button', { name: '계속 고치기' }))
  expect(store.get().tabs).toHaveLength(1)
  fake.files.disk['a.md'] = 'agent\n'
  store.leaveTab(id)
  await userEvent.click(await screen.findByRole('button', { name: '저장' }))
  await waitFor(() => expect(store.get().drafts[id]?.conflict).toBeDefined())
  expect(store.get().tabs).toHaveLength(1)
  store.leaveTab(id)
  await userEvent.click(await screen.findByRole('button', { name: '저장하지 않기' }))
  expect(store.get().tabs).toHaveLength(0)
  expect(fake.files.disk['a.md']).toBe('agent\n')
  expect(unload()).toBe(false)
})

test('고치기는 최신 글로 열고, 편집을 끝내면 읽기 화면으로 돌아간다', { timeout: 15_000 }, async () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  store.openFile(REF, 'a.md')
  const tab = store.get().tabs[0] as FileTab
  render(
    <I18nProvider lang="ko">
      <FileView store={store} tab={tab} />
    </I18nProvider>,
  )
  const edit = await screen.findByRole('button', { name: '고치기' })
  fake.files.disk['a.md'] = '새 글\r\n둘째 줄\r\n'
  await userEvent.click(edit)
  // 편집기는 누를 때 불러온다. 바쁜 컴퓨터에서는 기본 1초를 넘긴다.
  const box = await screen.findByRole('textbox', { name: 'a.md 편집기' }, { timeout: 10_000 })
  expect(box.textContent).toContain('새 글')
  // CRLF 파일을 열기만 해서는 바뀐 것이 없다.
  expect(store.get().drafts[tab.id]).toMatchObject({ text: '새 글\r\n둘째 줄\r\n' })
  await userEvent.click(screen.getByRole('button', { name: '편집 끝내기' }))
  expect(await screen.findByRole('button', { name: '고치기' })).toBeTruthy()
})

test('폰 화면과 고칠 수 없는 파일에는 고치기가 없다', async () => {
  const fake = fakeClient()
  const store = createPitterStore(fake.client)
  const view = (path: string, readOnly: boolean) =>
    render(
      <I18nProvider lang="ko">
        <FileView store={store} tab={{ id: path, kind: 'file', ...REF, path }} readOnly={readOnly} />
      </I18nProvider>,
    )
  view('a.md', true)
  view('big.log', false)
  expect(await screen.findByText('큰 파일이라 앞부분만 보여요.')).toBeTruthy()
  await screen.findByRole('heading', { name: 'a.md', level: 1 })
  expect(screen.queryByRole('button', { name: '고치기' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: '원문' }))
  await screen.findByText('# a.md')
  expect(screen.queryByRole('button', { name: '고치기' })).toBeNull()
})

test('줄바꿈과 들여쓰기는 파일을 따른다', () => {
  expect(lineBreakOf('a\r\nb\r\n')).toBe('\r\n')
  expect(lineBreakOf('a\r\nb\n')).toBe('\n')
  expect(lineBreakOf('a')).toBe('\n')
  expect(indentOf('a:\n\tb')).toBe('\t')
  expect(indentOf('a:\n    b\n  c')).toBe('    ')
  expect(indentOf('a')).toBe('  ')
})

test('줄바꿈이 없는 파일에만 기본 형식을 쓰고, 빈 파일이나 마지막 줄바꿈은 그대로 둔다', () => {
  expect(lineBreakOf('a', 'auto', true)).toBe('\r\n')
  expect(lineBreakOf('a', 'lf', true)).toBe('\n')
  expect(lineBreakOf('a\n', 'crlf')).toBe('\n')
  expect(lineBreakOf('a\r\n', 'lf')).toBe('\r\n')
  for (const text of ['', '\uFEFF', 'a\n', 'b\r\n\r\n']) expect(withFinalNewline(text, '\n')).toBe(text)
  expect(withFinalNewline('a\nb\r\nc', '\n')).toBe('a\nb\r\nc\r\n')
})
test('설정한 마지막 줄바꿈을 디스크와 편집 중인 글에 한 번씩만 반영한다', async () => {
  const { store, id, draft, fake } = await editing()
  fake.files.disk['a.md'] = 'single'
  store.configureEditorSave({ editorEndOfLine: 'crlf', editorInsertFinalNewline: true, editorFormatOnSave: false })
  store.editFile(id, await fake.client.files.read(REF.hostId, REF.worktreeId, 'a.md'))
  store.typeDraft(id, 'new')
  expect(await store.saveDraft(id)).toBe(true)
  expect(fake.files.disk['a.md']).toBe('new\r\n')
  expect(draft()).toMatchObject({ saved: 'new\r\n', text: 'new\r\n' })
  store.typeDraft(id, 'later')
  const pending = store.saveDraft(id)
  store.typeDraft(id, 'latest')
  expect(await pending).toBe(false)
  expect(draft()).toMatchObject({ saved: 'later\r\n', text: 'latest' })
})

test('미리보기는 같은 작업 공간에서만 교체하고 편집한 파일과 고정한 탭을 보존한다', async () => {
  const { client } = fakeClient()
  const store = createPitterStore(client)
  const old = store.previewFile(REF, 'a.md')
  const other = store.previewFile({ ...REF, worktreeId: 'w2' }, 'a.md')
  const remote = store.previewFile({ ...REF, hostId: 'h2' }, 'a.md')
  const next = store.previewFile(REF, 'b.md')
  expect(store.get().tabs.map((t) => t.id)).toEqual([next, other, remote])
  expect(store.get().activeTabId).not.toBe(old)
  store.editFile(old, await client.files.read(REF.hostId, REF.worktreeId, 'a.md'))
  expect(store.get().drafts[old]).toBeUndefined()
  store.editFile(next, await client.files.read(REF.hostId, REF.worktreeId, 'b.md'))
  store.typeDraft(next, 'draft')
  const kept = store.previewFile(REF, 'c.md')
  store.keepFile(kept)
  const last = store.previewFile(REF, 'd.md')
  expect(store.previewFile(REF, 'c.md')).toBe(kept)
  expect(store.openFile(REF, 'd.md')).toBe(last)
  store.previewFile(REF, 'e.md')
  expect(
    store
      .get()
      .tabs.slice(0, 5)
      .map((t) => t.id),
  ).toEqual([next, other, remote, kept, last])
  expect(store.get().drafts[next]?.text).toBe('draft')
})

const formatOptions = { editorEndOfLine: 'auto', editorFormatOnSave: true, editorInsertFinalNewline: true } as const
test('포맷한 뒤 원래 BOM과 CRLF를 유지하고 마지막 줄바꿈을 붙여 저장한다', async () => {
  const { store, fake, id, draft } = await editing()
  fake.files.disk['a.md'] = '\uFEFFa\r\n'
  store.editFile(id, await fake.client.files.read(REF.hostId, REF.worktreeId, 'a.md'))
  store.configureEditorSave(formatOptions)
  fake.client.files.format = async (h, a) => {
    expect([h, a]).toEqual(['h1', { worktree: 'w1', path: 'a.md', content: '\uFEFFx' }])
    return { kind: 'formatted', text: 'x\ny' }
  }
  store.typeDraft(id, '\uFEFFx')
  expect(await store.saveDraft(id)).toBe(true)
  expect(fake.files.disk['a.md']).toBe('\uFEFFx\r\ny\r\n')
  expect(draft()?.text).toBe(fake.files.disk['a.md'])
})
test('포맷 실패와 대상 제외는 원문을 저장하고 실패한 경우에만 알린다', async () => {
  const { store, fake, id } = await editing()
  const warnings: string[] = []
  store.configureEditorSave({ ...formatOptions, onFormatFailed: (p) => warnings.push(p) })
  fake.client.files.format = async () => ({ kind: 'skipped' })
  store.typeDraft(id, 'skip')
  await store.saveDraft(id)
  expect(fake.files.disk['a.md']).toBe('skip\n')
  fake.client.files.format = async () => {
    throw new Error('formatter')
  }
  store.typeDraft(id, 'original')
  await store.saveDraft(id)
  expect(fake.files.disk['a.md']).toBe('original\n')
  expect(warnings).toEqual(['a.md'])
})
test('포맷을 기다리는 동안 새로 입력한 글은 남고 닫거나 옮긴 파일은 쓰지 않는다', async () => {
  for (const action of ['type', 'close', 'move'] as const) {
    const { store, fake, id, draft } = await editing()
    store.configureEditorSave(formatOptions)
    fake.client.files.format = async () => ({ kind: 'formatted', text: 'formatted' })
    store.typeDraft(id, 'original')
    const pending = store.saveDraft(id)
    if (action === 'close') store.closeTab(id)
    else if (action === 'move') store.moveFiles(REF, 'a.md', 'b.md')
    else store.typeDraft(id, 'latest')
    expect(await pending).toBe(false)
    if (action === 'type') expect(draft()).toMatchObject({ text: 'latest', saved: 'formatted\n' })
    else expect(fake.files.writes).toHaveLength(0)
    expect(draft()?.saving).toBeUndefined()
  }
})
test('포맷 중 디스크가 변경되면 덮어쓰지 않는다', async () => {
  const { store, fake, id, draft } = await editing()
  store.configureEditorSave(formatOptions)
  fake.client.files.format = async () => ({ kind: 'formatted', text: 'formatted' })
  store.typeDraft(id, 'original')
  const pending = store.saveDraft(id)
  fake.files.disk['a.md'] = 'external'
  expect(await pending).toBe(false)
  expect(draft()).toMatchObject({ text: 'formatted\n', conflict: { reason: 'changed' } })
  expect(fake.files.disk['a.md']).toBe('external')
})
