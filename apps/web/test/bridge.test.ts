import { afterEach, expect, it, vi } from 'vitest'

type Old = { krill?: Window['pitter'] }
const api = { sessionToken: 't', appVersion: '0.4.1', platform: 'win32' }

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  delete window.pitter
  delete (window as Old).krill
  vi.resetModules()
})

it('옛 원격 앱이 krill로 넘긴 정보를 새 이름으로 잇는다', async () => {
  ;(window as Old).krill = api
  await import('../src/bridge.js')
  expect(window.pitter).toBe(api)
})

it('새 앱이 넘긴 정보를 옛 이름으로 덮지 않는다', async () => {
  window.pitter = api
  ;(window as Old).krill = { ...api, appVersion: '0.4.0' }
  await import('../src/bridge.js')
  expect(window.pitter).toBe(api)
})

it('옛 이름으로 저장한 화면 설정을 옮기고, 새 값이 있으면 그것을 둔다', async () => {
  localStorage.setItem('krill.lang', 'en')
  localStorage.setItem('krill.panelWidths', '{"left":1}')
  localStorage.setItem('pitter.panelWidths', '{"left":2}')
  localStorage.setItem('other', 'x')
  sessionStorage.setItem('krill.unlock', 'u')
  await import('../src/bridge.js')
  expect({ ...localStorage }).toEqual({ 'pitter.lang': 'en', 'pitter.panelWidths': '{"left":2}', other: 'x' })
  expect({ ...sessionStorage }).toEqual({ 'pitter.unlock': 'u' })
})
