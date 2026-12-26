// @vitest-environment jsdom
import React, { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const reduced = vi.fn().mockResolvedValue(true)
const pair = vi.fn()
const refresh = vi.fn()
const settings = vi.fn().mockResolvedValue(undefined)
const timing = vi.fn(() => ({ start: vi.fn() }))
let back, resume, root
vi.mock('expo-router', () => ({ useFocusEffect: (callback) => useEffect(callback, [callback]) }))
vi.mock('expo-constants', () => ({ default: { deviceName: 'Phone' } }))
vi.mock('expo-camera', () => ({ useCameraPermissions: () => [{ granted: false, status: 'denied' }, vi.fn(), refresh] }))
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }))
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ left: 0, right: 0, bottom: 0 }) }))
vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  View: 'div',
  ScrollView: ({ children }) => <section>{children}</section>,
  Linking: { openSettings: settings },
  Animated: {
    View: 'div',
    Value: class {
      setValue() {}
      stopAnimation() {}
    },
    timing,
  },
  AccessibilityInfo: { isReduceMotionEnabled: reduced, addEventListener: () => ({ remove() {} }) },
  BackHandler: {
    addEventListener: (_, cb) => {
      back = cb
      return {
        remove: () => {
          back = undefined
        },
      }
    },
  },
  AppState: {
    addEventListener: (_, cb) => {
      resume = cb
      return {
        remove: () => {
          resume = undefined
        },
      }
    },
  },
}))
vi.mock('../src/connection/provider', () => ({ useConnection: () => ({ session: { kind: 'unpaired' }, pair }) }))
vi.mock('../src/ui/theme', () => ({ Text: ({ children }) => <span>{children}</span>, useColors: () => ({}) }))
vi.mock('../src/ui/field', () => ({
  Field: ({ label, value, onChangeText }) => (
    <input aria-label={label} value={value} onInput={(e) => onChangeText(e.target.value)} />
  ),
}))
vi.mock('../src/ui/parts', () => ({
  EDGE: 16,
  Button: ({ label, onPress, disabled }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
  Screen: ({ children, fill, footer }) => (
    <main>
      {children}
      {fill && <footer>{footer}</footer>}
    </main>
  ),
}))

beforeEach(async () => {
  vi.stubGlobal('__DEV__', false)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('React', React)
  const { default: Connect } = await import('../app/connect')
  root = createRoot(document.body)
  await act(async () => root.render(<Connect />))
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const click = async (label) =>
  act(async () => {
    Array.from(document.querySelectorAll('button'))
      .find((button) => button.textContent === label)
      .click()
  })
function fill(label, value) {
  const input = document.querySelector(`[aria-label="${label}"]`)
  input.value = value
  act(() => input.dispatchEvent(new Event('input', { bubbles: true })))
}

test('카메라 거부 후 설정에서 돌아오면 권한을 다시 조회한다', async () => {
  await click('Open settings')
  expect(settings).toHaveBeenCalledOnce()
  resume('active')
  expect(refresh).toHaveBeenCalledOnce()
  expect(timing).not.toHaveBeenCalled()
})

test('동작 줄이기를 끄면 입력 단계로 전환할 때 한 번만 애니메이션을 실행한다', async () => {
  reduced.mockResolvedValueOnce(false)
  await click('Type it instead')
  fill('Computer address', 'mac.example')
  expect(timing).toHaveBeenCalledOnce()
})

test('Android에서 다음 버튼은 스크롤 밖에 있고 형식을 고치면 오류가 사라진다', async () => {
  await click('Type it instead')
  expect(document.querySelector('footer').textContent).toBe('Next')
  fill('Computer address', 'mac.example')
  fill('Code', 'abc')
  await click('Next')
  expect(document.body.textContent).toContain('8 characters')
  fill('Code', 'abcd-2345')
  expect(document.body.textContent).not.toContain('8 characters')
})

test.each(['button', 'hardware'])('연결 실패 후 뒤로 가거나 QR 화면을 거쳐도 원래 입력이 남는다 (%s)', async (mode) => {
  pair.mockRejectedValueOnce(new Error())
  await click('Type it instead')
  fill('Computer address', 'mac.example')
  fill('Code', 'abcd-2345')
  await click('Next')
  await click('Connect')
  expect(pair).toHaveBeenCalledWith({ origin: 'https://mac.example', code: 'ABCD2345' }, 'Phone')
  if (mode === 'hardware')
    act(() => {
      expect(back()).toBe(true)
    })
  else await click('Back')
  expect(back).toBeUndefined()
  await click('Scan a QR code')
  await click('Type it instead')
  expect(Array.from(document.querySelectorAll('input'), (input) => input.value)).toEqual(['mac.example', 'abcd-2345'])
})
