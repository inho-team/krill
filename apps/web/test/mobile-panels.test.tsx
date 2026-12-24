import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { connectedHost, fakeClient, sampleStatus, sampleTree } from './fake-client.js'

// 폰 알림 판단(홈 화면 앱인지)이 쓴다. jsdom에는 없다.
beforeEach(() => void vi.stubGlobal('matchMedia', () => ({ matches: false })))
afterEach(() => void vi.unstubAllGlobals())

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }))
  await flush()
}

/** 폰 앱을 열고 Spaces 화면으로 간다. */
async function rig(pick = true) {
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <MobileApp
        store={store}
        who={{ kind: 'device' }}
        lang="en"
        onLang={() => {}}
        renderTab={(tab) => <div>body:{tab.kind}</div>}
      />
    </I18nProvider>,
  )
  await flush()
  if (pick) act(() => store.selectWorktree({ hostId: 'h1', worktreeId: 'wt-main' }))
  await press('Spaces')
  return { fake, store }
}

test('파일: 폴더를 펼치고 파일을 누르면 파일 탭이 열리고 세션 화면으로 간다', async () => {
  const { store } = await rig()
  await press('Files')
  expect(screen.getByRole('heading', { name: 'Files' })).toBeTruthy()
  fireEvent.click(screen.getByText('docs'))
  await flush()
  fireEvent.click(screen.getByText('a.md'))
  await flush()
  expect(store.get().tabs[0]).toMatchObject({ kind: 'file', path: 'docs/a.md', worktreeId: 'wt-main' })
  expect(screen.getByText('body:file')).toBeTruthy()
})

test('워크트리를 고르지 않았으면 고르는 목록이 먼저 나온다', async () => {
  const { store } = await rig(false)
  await press('Files')
  expect(store.get().selectedWorktree).toBeUndefined()
  await press('MacBook / main')
  expect(screen.getByText('README.md')).toBeTruthy()
  // 머리의 이름을 눌러 다른 워크트리로 바꾼다.
  await press(/MacBook \/ main ⌄/)
  await press('MacBook / feat/desktop-tabs')
  expect(store.get().selectedWorktree).toEqual({ hostId: 'h1', worktreeId: 'wt-tabs' })
})

test('모든 Git 기능: 브랜치를 바꾼다', async () => {
  const { fake } = await rig()
  await press(/^Git/)
  await press('All Git actions')
  await press(/^Check out branch/)
  fireEvent.click(screen.getByRole('menuitem', { name: /feat\/x/ }))
  await flush()
  expect(fake.gitCalls.at(-1)!.action).toEqual({ op: 'switch', name: 'feat/x', kind: 'local' })
})

test('파일 하나만 스테이지하고 Commit & push한다', async () => {
  const { fake } = await rig()
  fake.git.status = sampleStatus({
    changes: [
      { path: 'a.ts', status: 'M', area: 'unstaged' },
      { path: 'b.ts', status: 'M', area: 'unstaged' },
    ],
  })
  await press(/^Git/)
  await press('All Git actions')
  fireEvent.click(screen.getByRole('checkbox', { name: 'a.ts' }))
  await flush()
  expect(fake.gitCalls.at(-1)!.action).toEqual({ op: 'stage', paths: ['a.ts'] })
  fake.git.status = sampleStatus({
    changes: [
      { path: 'a.ts', status: 'M', area: 'staged' },
      { path: 'b.ts', status: 'M', area: 'unstaged' },
    ],
  })
  // 화면은 동작이 끝날 때마다 상태를 다시 읽는다.
  await press('Fetch')
  fireEvent.change(screen.getByLabelText('Commit message'), { target: { value: 'one file' } })
  await press(/Commit & push/i)
  expect(fake.gitCalls.map((c) => c.action).slice(-1)).toEqual([{ op: 'commit', message: 'one file', push: true }])
  expect(fake.gitCalls.filter((c) => c.action.op === 'stage')).toHaveLength(1)
})

test('뒤로 가면 파일은 Spaces, Git은 Changes로 돌아간다', async () => {
  await rig()
  await press('Files')
  await press('Back')
  expect(screen.getByRole('heading', { name: 'Spaces' })).toBeTruthy()
  await press(/^Git/)
  await press('All Git actions')
  await press('Back')
  expect(screen.getByRole('heading', { name: 'Changes' })).toBeTruthy()
})
