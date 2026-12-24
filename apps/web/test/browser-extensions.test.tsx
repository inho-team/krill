import type { ExtensionAct, ExtensionBar, ExtensionList, ExtensionNews, ExtensionPanel } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test } from 'vitest'
import type { ExtensionBridge } from '../src/api/client.js'
import { accessLines, siteOf } from '../src/browser/extensions/access.js'
import { ExtensionButtons } from '../src/browser/extensions/ExtensionButtons.js'
import { ExtensionPrompts } from '../src/browser/extensions/ExtensionPromptDialog.js'
import { ExtensionsDialog } from '../src/browser/extensions/ExtensionsDialog.js'
import { panelFor } from '../src/browser/extensions/useExtensions.js'
import { I18nProvider } from '../src/i18n/index.js'

const ID = 'a'.repeat(32)
const rig = (reply: (a: ExtensionAct) => unknown = () => ({ ok: true })) => {
  const calls: ExtensionAct[] = []
  const heard = new Set<(n: ExtensionNews) => void>()
  const api = {
    act: async (a: ExtensionAct) => {
      calls.push(a)
      return reply(a)
    },
    onNews: (cb: (n: ExtensionNews) => void) => {
      heard.add(cb)
      return () => heard.delete(cb)
    },
  } as unknown as ExtensionBridge
  return { api, calls, tell: (n: ExtensionNews) => act(async () => heard.forEach((cb) => cb(n))) }
}
const info: ExtensionList['extensions'][number] = {
  id: ID,
  name: '만든 확장',
  version: '1.0',
  source: 'unpacked',
  path: '',
  enabled: true,
  iconDataUrl: null,
  hasOptionsPage: true,
  permissions: [],
  loadError: null,
  heldUpdateVersion: null,
}
const bar: ExtensionBar = {
  profileId: 'default',
  actions: [
    {
      extensionId: ID,
      name: '만든 확장',
      title: '만든 단추',
      iconDataUrl: null,
      badgeText: '12345',
      badgeBackgroundColor: null,
      badgeTextColor: null,
      enabled: true,
      hasPopup: true,
      pinned: true,
      hasOptionsPage: false,
      source: 'unpacked',
    },
  ],
}
const show = (el: React.ReactNode) => render(<I18nProvider lang="ko">{el}</I18nProvider>)
const button = (name: string) => screen.getByRole('button', { name })

test('권한을 사이트와 할 수 있는 일로 풀어 적고, 겹치는 것은 합친다', () => {
  const t = (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key)
  const lines = (permissions: string[], hosts: string[]) => accessLines(permissions, hosts, t as never)
  expect(siteOf('*://*.example.com/*')).toBe('example.com')
  expect(siteOf('<all_urls>')).toBeUndefined()
  expect(lines(['tabs', 'history', 'storage', 'toString'], [])).toEqual(['extensions.access.historyWrite'])
  expect(lines([], ['https://a.test/*', '*://*/*'])).toEqual(['extensions.access.allSites'])
  expect(
    lines(
      [],
      ['a', 'b', 'c', 'd', 'a'].map((h) => `https://${h}.test/*`),
    ),
  ).toEqual(['extensions.access.moreSites {"hosts":"a.test, b.test, c.test","n":1}'])
})

test('페이지의 옆 칸이 탭의 옆 칸보다 먼저고, 숨긴 페이지에는 보이지 않는다', () => {
  const tab: ExtensionPanel = { id: 't', workspaceId: 'p', extensionId: ID, name: '', iconDataUrl: null }
  const page = { ...tab, id: 'g', browserPageId: 'p' }
  expect(panelFor([tab, page], 'p')?.id).toBe('g')
  expect(panelFor([tab], 'p')?.id).toBe('t')
  expect(panelFor([{ ...tab, hiddenOnPageIds: ['p'] }], 'p')).toBeUndefined()
  expect(panelFor([tab, page], 'q')).toBeUndefined()
})

test('켜지 않은 프로필은 켜기만 보이고, 끄기와 지우기는 두 번 눌러야 한다', async () => {
  let on = false
  const t = rig((a) => {
    if (a.do === 'list') return { on, extensions: on ? [info] : [] }
    if (a.do === 'use') on = a.on
    return { ok: true }
  })
  show(<ExtensionsDialog api={t.api} profiles={[]} onClose={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: '이 프로필에서 쓰기' }))
  fireEvent.click(await screen.findByRole('button', { name: '만든 확장 지우기' }))
  expect(t.calls.some((a) => a.do === 'remove')).toBe(false)
  fireEvent.click(button('만든 확장 지우기'))
  expect(t.calls).toContainEqual({ do: 'remove', id: ID })
  await act(async () => {})
  fireEvent.click(button('이 프로필에서 그만 쓰기'))
  expect(on).toBe(true)
  fireEvent.click(button('확장 프로그램 설정까지 지우고 그만 쓰기'))
  await screen.findByRole('button', { name: '이 프로필에서 쓰기' })
})

test('더하지 못한 이유를 알리고 적은 주소를 남긴다. 스스로 그만둔 것은 알리지 않는다', async () => {
  let why = 'already'
  const t = rig((a) => (a.do === 'list' ? { on: true, extensions: [] } : { ok: false, why }))
  show(<ExtensionsDialog api={t.api} profiles={[]} onClose={() => {}} />)
  const input = await screen.findByLabelText<HTMLInputElement>('웹 스토어에서 추가')
  fireEvent.change(input, { target: { value: ` ${ID} ` } })
  fireEvent.click(button('추가'))
  expect((await screen.findByRole('alert')).textContent).toBe('이미 추가한 확장 프로그램이에요.')
  expect(t.calls).toContainEqual({ do: 'store', profile: 'default', input: ID })
  expect(input.value).toBe(` ${ID} `)
  why = 'cancelled'
  fireEvent.click(button('추가'))
  await act(async () => {})
  expect(screen.queryByRole('alert')).toBeNull()
})

test('고정한 단추를 누르면 그 자리와 함께 알리고, 배지는 네 글자까지 보인다', async () => {
  const fails: string[] = []
  const t = rig(() => ({ ok: false, why: 'other', error: '안 됨' }))
  show(<ExtensionButtons api={t.api} pageId="p" bar={bar} onManage={() => {}} onFail={(x) => fails.push(x)} />)
  const pinned = button('만든 단추')
  expect(pinned.textContent).toBe('1234')
  fireEvent.click(pinned)
  await act(async () => {})
  expect(t.calls).toEqual([{ do: 'press', page: 'p', id: ID, anchor: { x: 0, y: 0, width: 0, height: 0 } }])
  expect(fails).toEqual(['안 됨'])
  // 확장이 스스로 연 팝업은 이 페이지의 것만 연다.
  await t.tell({ kind: 'popup', pageId: 'q', extensionId: ID })
  expect(t.calls).toHaveLength(1)
  await t.tell({ kind: 'popup', pageId: 'p', extensionId: ID })
  expect(t.calls[1]).toMatchObject({ do: 'press', popupOnly: true })
})

test('확인 창은 온 차례로 하나씩 묻고, Esc는 거절이며, main이 거두면 사라진다', async () => {
  const t = rig()
  show(<ExtensionPrompts api={t.api} />)
  const ask = (requestId: string, name: string) =>
    t.tell({
      kind: 'prompt',
      prompt: {
        requestId,
        kind: 'install',
        name,
        iconDataUrl: null,
        permissions: [],
        hostPermissions: [],
        profileLabel: null,
      },
    })
  await ask('1', '첫째')
  await ask('2', '둘째')
  await ask('3', '셋째')
  screen.getByRole('alertdialog', { name: '첫째 추가할까요?' })
  // 바로 Enter를 눌러도 더해지지 않게 취소에 초점을 둔다.
  expect(document.activeElement).toBe(button('취소'))
  fireEvent.keyDown(window, { key: 'Escape' })
  screen.getByRole('alertdialog', { name: '둘째 추가할까요?' })
  fireEvent.click(button('추가'))
  await t.tell({ kind: 'promptClosed', requestId: '3' })
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(t.calls).toEqual([
    { do: 'answer', requestId: '1', ok: false },
    { do: 'answer', requestId: '2', ok: true },
  ])
})
