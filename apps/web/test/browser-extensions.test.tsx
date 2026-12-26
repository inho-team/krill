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
  name: 'My extension',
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
      name: 'My extension',
      title: 'My button',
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

test('writes permissions as sites and abilities, and merges overlapping ones', () => {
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

test('the side pane of the page comes before that of the tab, and is not shown for hidden pages', () => {
  const tab: ExtensionPanel = { id: 't', workspaceId: 'p', extensionId: ID, name: '', iconDataUrl: null }
  const page = { ...tab, id: 'g', browserPageId: 'p' }
  expect(panelFor([tab, page], 'p')?.id).toBe('g')
  expect(panelFor([tab], 'p')?.id).toBe('t')
  expect(panelFor([{ ...tab, hiddenOnPageIds: ['p'] }], 'p')).toBeUndefined()
  expect(panelFor([tab, page], 'q')).toBeUndefined()
})

test('a profile without extensions shows only the switch to turn them on; turning off and removing need two presses', async () => {
  let on = false
  const t = rig((a) => {
    if (a.do === 'list') return { on, extensions: on ? [info] : [] }
    if (a.do === 'use') on = a.on
    return { ok: true }
  })
  show(<ExtensionsDialog api={t.api} profiles={[]} onClose={() => {}} />)
  fireEvent.click(await screen.findByRole('button', { name: '이 프로필에서 쓰기' }))
  fireEvent.click(await screen.findByRole('button', { name: 'My extension 지우기' }))
  expect(t.calls.some((a) => a.do === 'remove')).toBe(false)
  fireEvent.click(button('My extension 지우기'))
  expect(t.calls).toContainEqual({ do: 'remove', id: ID })
  await act(async () => {})
  fireEvent.click(button('이 프로필에서 그만 쓰기'))
  expect(on).toBe(true)
  fireEvent.click(button('확장 프로그램 설정까지 지우고 그만 쓰기'))
  await screen.findByRole('button', { name: '이 프로필에서 쓰기' })
})

test('reports why an extension could not be added and keeps the typed address; stopping it oneself is not reported', async () => {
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

test('pressing a pinned button reports its position too, and a badge shows up to four characters', async () => {
  const fails: string[] = []
  const t = rig(() => ({ ok: false, why: 'other', error: 'failed' }))
  show(<ExtensionButtons api={t.api} pageId="p" bar={bar} onManage={() => {}} onFail={(x) => fails.push(x)} />)
  const pinned = button('My button')
  expect(pinned.textContent).toBe('1234')
  fireEvent.click(pinned)
  await act(async () => {})
  expect(t.calls).toEqual([{ do: 'press', page: 'p', id: ID, anchor: { x: 0, y: 0, width: 0, height: 0 } }])
  expect(fails).toEqual(['failed'])
  // A popup opened by an extension itself opens only for this page.
  await t.tell({ kind: 'popup', pageId: 'q', extensionId: ID })
  expect(t.calls).toHaveLength(1)
  await t.tell({ kind: 'popup', pageId: 'p', extensionId: ID })
  expect(t.calls[1]).toMatchObject({ do: 'press', popupOnly: true })
})

test('confirmation dialogs ask one at a time in order, Esc means no, and they disappear when main withdraws them', async () => {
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
  await ask('1', 'First')
  await ask('2', 'Second')
  await ask('3', 'Third')
  screen.getByRole('alertdialog', { name: 'First 추가할까요?' })
  // Focuses Cancel so an immediate Enter does not add it.
  expect(document.activeElement).toBe(button('취소'))
  fireEvent.keyDown(window, { key: 'Escape' })
  screen.getByRole('alertdialog', { name: 'Second 추가할까요?' })
  fireEvent.click(button('추가'))
  await t.tell({ kind: 'promptClosed', requestId: '3' })
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(t.calls).toEqual([
    { do: 'answer', requestId: '1', ok: false },
    { do: 'answer', requestId: '2', ok: true },
  ])
})
