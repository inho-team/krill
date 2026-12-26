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

test('saving continues editing from the new version', async () => {
  const { fake, store, id, draft } = await editing()
  store.typeDraft(id, 'one\n')
  expect(await store.saveDraft(id)).toBe(true)
  store.typeDraft(id, 'two\n')
  expect(await store.saveDraft(id)).toBe(true)
  expect(fake.files.writes.map((w) => w.version)).toEqual(['v:# a.md\n', 'v:one\n'])
  expect(fake.files.disk['a.md']).toBe('two\n')
  expect(draft()).toMatchObject({ saved: 'two\n', text: 'two\n' })
})

test('does not overwrite a file that changed meanwhile, and replaces it with my text only after a choice', async () => {
  const { fake, store, id, draft } = await editing()
  store.typeDraft(id, 'mine\n')
  fake.files.disk['a.md'] = 'agent\n'
  expect(await store.saveDraft(id)).toBe(false)
  expect(fake.files.disk['a.md']).toBe('agent\n')
  expect(draft()).toMatchObject({ text: 'mine\n', conflict: { reason: 'changed', disk: { content: 'agent\n' } } })
  // If it changes again while the diff is viewed, asks again.
  fake.files.disk['a.md'] = 'agent 2\n'
  expect(await store.saveDraft(id, true)).toBe(false)
  expect(draft()!.conflict).toMatchObject({ disk: { content: 'agent 2\n' } })
  expect(await store.saveDraft(id, true)).toBe(true)
  expect(fake.files.disk['a.md']).toBe('mine\n')
  expect(draft()!.conflict).toBeUndefined()
})

test('recreates a deleted file only after a choice', async () => {
  const { fake, store, id, draft } = await editing()
  store.typeDraft(id, 'mine\n')
  fake.files.missing = true
  expect(await store.saveDraft(id)).toBe(false)
  expect(draft()!.conflict).toEqual({ reason: 'missing' })
  expect(fake.files.writes.at(-1)).not.toHaveProperty('recreate')
  expect(await store.saveDraft(id, true)).toBe(true)
  expect(fake.files.writes.at(-1)).toMatchObject({ recreate: true })
})

test('text written during the save stays as unsaved text', async () => {
  const { store, id, draft } = await editing()
  store.typeDraft(id, 'one\n')
  const saving = store.saveDraft(id)
  const again = store.saveDraft(id)
  store.typeDraft(id, 'one\ntwo\n')
  expect(await again).toBe(false)
  expect(await saving).toBe(false)
  expect(draft()).toMatchObject({ saved: 'one\n', text: 'one\ntwo\n' })
})

test('when the save answer is lost, keeps the text and allows saving again', async () => {
  const { fake, store, id, draft } = await editing()
  store.typeDraft(id, 'mine\n')
  fake.files.fail = new ApiFailure({ code: 'outcome_unknown', message: 'unknown' })
  expect(await store.saveDraft(id)).toBe(false)
  expect(draft()).toMatchObject({ text: 'mine\n', error: { unknown: true } })
  delete fake.files.fail
  expect(await store.saveDraft(id)).toBe(true)
  expect(draft()!.error).toBeUndefined()
})

test('closing an unsaved tab asks, and does not close if it cannot be saved', async () => {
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

test('edit opens with the latest text, and finishing returns to the reading view', { timeout: 15_000 }, async () => {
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
  fake.files.disk['a.md'] = 'New text\r\nSecond line\r\n'
  await userEvent.click(edit)
  // The editor loads when pressed. On a busy computer that exceeds the default 1 second.
  const box = await screen.findByRole('textbox', { name: 'a.md 편집기' }, { timeout: 10_000 })
  expect(box.textContent).toContain('New text')
  // Merely opening a CRLF file changes nothing.
  expect(store.get().drafts[tab.id]).toMatchObject({ text: 'New text\r\nSecond line\r\n' })
  await userEvent.click(screen.getByRole('button', { name: '편집 끝내기' }))
  expect(await screen.findByRole('button', { name: '고치기' })).toBeTruthy()
})

test('phone screens and files that cannot be edited have no Edit', async () => {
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

test('line endings and indentation follow the file', () => {
  expect(lineBreakOf('a\r\nb\r\n')).toBe('\r\n')
  expect(lineBreakOf('a\r\nb\n')).toBe('\n')
  expect(lineBreakOf('a')).toBe('\n')
  expect(indentOf('a:\n\tb')).toBe('\t')
  expect(indentOf('a:\n    b\n  c')).toBe('    ')
  expect(indentOf('a')).toBe('  ')
})

test('the default format is used only for files without line breaks, and empty files and final newlines stay as they are', () => {
  expect(lineBreakOf('a', 'auto', true)).toBe('\r\n')
  expect(lineBreakOf('a', 'lf', true)).toBe('\n')
  expect(lineBreakOf('a\n', 'crlf')).toBe('\n')
  expect(lineBreakOf('a\r\n', 'lf')).toBe('\r\n')
  for (const text of ['', '\uFEFF', 'a\n', 'b\r\n\r\n']) expect(withFinalNewline(text, '\n')).toBe(text)
  expect(withFinalNewline('a\nb\r\nc', '\n')).toBe('a\nb\r\nc\r\n')
})
test('applies the configured final newline exactly once to the disk and the text being edited', async () => {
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

test('a preview is replaced only within the same workspace, preserving edited files and pinned tabs', async () => {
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
test('after formatting, saves with the original BOM and CRLF kept and a final newline added', async () => {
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
test('saves the original text on a format failure or excluded file, and reports only failures', async () => {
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
test('text typed while waiting for the formatter stays, and closed or moved files are not written', async () => {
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
test('does not overwrite when the disk changes during formatting', async () => {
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
