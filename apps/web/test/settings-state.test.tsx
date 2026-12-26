import { act, renderHook } from '@testing-library/react'
import { DEFAULT_SETTINGS, type HostUsage } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { expect, test } from 'vitest'
import { applyAppearance, barColor, clampPercent, primaryUsage, terminalFontOf } from '../src/settings/appearance.js'
import { SettingsProvider, usePitterSettings } from '../src/settings/SettingsProvider.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

test('applyAppearance toggles light and sets the skin and a picked accent', () => {
  const root = document.createElement('div')
  applyAppearance(root, { ...DEFAULT_SETTINGS, theme: 'light', accent: '#8FB4FF' }, false)
  expect(root.classList.contains('light')).toBe(true)
  expect(root.style.getPropertyValue('--pitter-accent-fill')).toBe('#8FB4FF')
  // 밝은 바탕의 글자는 같은 계열의 짙은 색이다.
  expect(root.style.getPropertyValue('--pitter-accent')).toBe('#2d5bc9')
  applyAppearance(root, { ...DEFAULT_SETTINGS, skin: 'blue' }, false)
  expect(root.dataset.skin).toBe('blue')
  expect(root.style.getPropertyValue('--pitter-accent')).toBe('')
  applyAppearance(root, { ...DEFAULT_SETTINGS, theme: 'system' }, true)
  expect(root.classList.contains('light')).toBe(true)
  applyAppearance(root, { ...DEFAULT_SETTINGS, theme: 'system' }, false)
  expect(root.classList.contains('light')).toBe(false)
  applyAppearance(root, { ...DEFAULT_SETTINGS, theme: 'dark' }, true)
  expect(root.classList.contains('light')).toBe(false)
})

test('terminal font follows the setting', () => {
  expect(terminalFontOf({ ...DEFAULT_SETTINGS, terminalFont: 'd2coding', terminalSize: 14 })).toEqual({
    fontFamily: "D2Coding, 'JetBrains Mono', ui-monospace, monospace",
    fontSize: 14,
  })
  expect(terminalFontOf(DEFAULT_SETTINGS, 'MacIntel').fontFamily).toContain(
    "'SF Mono', Menlo, Monaco, 'Cascadia Mono', Consolas, 'DejaVu Sans Mono', 'Liberation Mono'",
  )
  expect(terminalFontOf(DEFAULT_SETTINGS, 'Win32').fontFamily).toContain("'Cascadia Mono', Consolas")
  expect(terminalFontOf(DEFAULT_SETTINGS, 'Linux x86_64').fontFamily).toContain("'DejaVu Sans Mono'")
  expect(terminalFontOf({ ...DEFAULT_SETTINGS, terminalFont: 'jetbrains' }).fontFamily).toBe(
    "'JetBrains Mono', ui-monospace, monospace",
  )
})

test('bar colours switch at 60 and 80 and percent is clamped', () => {
  expect(barColor(59)).toBe('var(--green)')
  expect(barColor(60)).toBe('var(--hash)')
  expect(barColor(79.6)).toBe('var(--hash)')
  expect(barColor(80)).toBe('#F2685E')
  expect(clampPercent(112.4)).toBe(100)
  expect(clampPercent(28.4)).toBe(28)
  expect(clampPercent(-3)).toBe(0)
})

test('primary usage is the local host, else the first connected one', () => {
  const u = (id: string): HostUsage => ({ hostId: id, engines: [] })
  const local = connectedHost({ id: 'a', isLocal: true })
  const other = connectedHost({ id: 'b', isLocal: false })
  expect(primaryUsage([other, local], { a: u('a'), b: u('b') })?.hostId).toBe('a')
  expect(primaryUsage([other, local], { a: new Error('x'), b: u('b') })?.hostId).toBe('b')
  expect(primaryUsage([], {})).toBeUndefined()
})

function rig(over: Parameters<typeof fakeClient>[0] = {}) {
  const fake = fakeClient(over)
  const notices: unknown[] = []
  const wrapper = ({ children }: { children: ReactNode }) => (
    <SettingsProvider client={fake.client} hosts={over.hosts ?? []} notify={(e: unknown) => notices.push(e)}>
      {children}
    </SettingsProvider>
  )
  return { fake, notices, wrapper }
}

test('patch applies at once and rolls back on failure', async () => {
  const { fake, wrapper } = rig()
  const { result } = renderHook(() => usePitterSettings(), { wrapper })
  await flush()
  await act(() => result.current.patch({ theme: 'light' }))
  expect(result.current.settings.theme).toBe('light')
  expect(fake.settingsCalls).toEqual([{ theme: 'light' }])
  fake.settingsFail = new Error('no')
  await act(async () => {
    await result.current.patch({ accent: '#7FD1A0' }).catch(() => undefined)
  })
  expect(result.current.settings.accent).toBe(DEFAULT_SETTINGS.accent)
  expect(result.current.settings.theme).toBe('light')
})

test('one failing host does not hide the others, refresh asks for fresh values', async () => {
  const hosts = [
    connectedHost({ id: 'a' }),
    connectedHost({ id: 'b' }),
    connectedHost({ id: 'c', state: 'disconnected' }),
  ]
  const { fake, wrapper } = rig({ hosts })
  fake.usage.b = new Error('accounts.list 모름')
  const { result } = renderHook(() => usePitterSettings(), { wrapper })
  await flush()
  expect(result.current.usage.a).toMatchObject({ hostId: 'a' })
  expect(result.current.usage.b).toBeInstanceOf(Error)
  expect(result.current.usage.c).toBeUndefined()
  expect(fake.usageCalls).toEqual(['a:0', 'b:0'])
  act(() => result.current.refreshUsage())
  await flush()
  expect(fake.usageCalls.slice(2)).toEqual(['a:1', 'b:1'])
})

test('crossing 80% notifies once while alert80 is on', async () => {
  const hosts = [connectedHost({ id: 'a', name: 'Mac' })]
  const { fake, notices, wrapper } = rig({ hosts })
  fake.usage.a = {
    hostId: 'a',
    engines: [{ engine: 'claude', status: 'ok', windows: [{ kind: 'weekly', usedPercent: 85 }] }],
  }
  const { result } = renderHook(() => usePitterSettings(), { wrapper })
  await flush()
  act(() => result.current.refreshUsage())
  await flush()
  expect(notices).toHaveLength(1)
  expect(String((notices[0] as Error).message)).toContain('85%')
})

test('no 80% notice when alert80 is off', async () => {
  const hosts = [connectedHost({ id: 'a' })]
  const { fake, notices, wrapper } = rig({ hosts })
  fake.settings = { ...DEFAULT_SETTINGS, usage: { ...DEFAULT_SETTINGS.usage, alert80: false } }
  fake.usage.a = {
    hostId: 'a',
    engines: [{ engine: 'codex', status: 'ok', windows: [{ kind: 'weekly', usedPercent: 100 }] }],
  }
  renderHook(() => usePitterSettings(), { wrapper })
  await flush()
  await flush()
  expect(notices).toHaveLength(0)
})

test('overlapping patches keep the latest server state', async () => {
  const { fake, wrapper } = rig()
  const { result } = renderHook(() => usePitterSettings(), { wrapper })
  await flush()
  let failA: (e: Error) => void = () => undefined
  const realPatch = fake.client.settings.patch
  fake.client.settings.patch = (p) => ('theme' in p ? new Promise((_, reject) => (failA = reject)) : realPatch(p))
  let a: Promise<void> | undefined
  act(() => {
    a = result.current.patch({ theme: 'light' })
  })
  await act(() => result.current.patch({ accent: '#7FD1A0' }))
  expect(result.current.settings.accent).toBe('#7FD1A0')
  await act(async () => {
    failA(new Error('no'))
    await a
  })
  await flush()
  // A가 실패해도 이미 저장된 B는 남고, 화면은 서버 값과 같다.
  expect(result.current.settings.accent).toBe('#7FD1A0')
  expect(result.current.settings.theme).toBe('dark')
})

test('기기별 글꼴과 공유 설정을 분리하고 기기 전용 모드를 끄면 공유 값을 복원한다', async () => {
  const { fake, wrapper } = rig()
  fake.settings = { ...DEFAULT_SETTINGS, terminalSize: 16 }
  const first = renderHook(() => usePitterSettings(), { wrapper })
  await flush()
  act(() => first.result.current.setLocalFonts(true))
  await act(() =>
    first.result.current.patch({
      appFontSize: 15,
      terminalSize: 19,
      editorFontSize: 18,
      nativeChatFontFamily: 'Inter',
      theme: 'light',
    }),
  )
  expect(fake.settings).toMatchObject({
    terminalSize: 16,
    appFontSize: 13,
    theme: 'light',
    nativeChatFontFamily: 'default',
  })
  expect(first.result.current.settings).toMatchObject({
    terminalSize: 19,
    appFontSize: 15,
    nativeChatFontFamily: 'Inter',
  })
  first.unmount()
  const next = renderHook(() => usePitterSettings(), { wrapper })
  await flush()
  expect(next.result.current.settings).toMatchObject({ terminalSize: 19, theme: 'light' })
  act(() => next.result.current.setLocalFonts(false))
  expect(next.result.current.settings).toMatchObject({ terminalSize: 16, appFontSize: 13, theme: 'light' })
})
