import { expect, test, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { desktopNetwork, parseNetwork } from '../src/network.js'
const settings = {
  electronHttp1CompatibilityMode: true,
  httpProxyUrl: 'http://proxy.example:8080/',
  httpProxyBypassRules: '*.example.org, intranet',
}
test('프록시 자격 정보와 주소 외의 값, 루프백 예외 해제 규칙을 저장하지 않는다', () => {
  for (const url of [
    'http://me:secret@proxy',
    'file:///tmp',
    'http://proxy;other',
    'socks5://proxy,other',
    'http://proxy/path',
    'https://proxy?password=s',
    'http://proxy#secret',
    'socks5://proxy:100000',
  ])
    expect(parseNetwork({ ...settings, httpProxyUrl: url })).toBeNull()
  expect(parseNetwork({ ...settings, httpProxyBypassRules: '<-loopback>' })).toBeNull()
  expect(parseNetwork({ ...settings, httpProxyUrl: 'socks5://[::1]:3128' })?.httpProxyUrl).toBe('socks5://[::1]:3128')
})
test('네트워크 설정은 다음 시작 때 적용하며 로컬 서버는 프록시에서 제외한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-network-'))
  try {
    const file = join(dir, 'network.json')
    const command = { appendSwitch: vi.fn() }
    const current = desktopNetwork(file, command)
    expect(current.save(settings)?.restart).toBe(true)
    expect(current.save({})).toBeNull()
    expect(command.appendSwitch).not.toHaveBeenCalled()
    const next = desktopNetwork(file, command)
    expect(next.get().restart).toBe(false)
    expect(command.appendSwitch.mock.calls).toEqual([
      ['disable-http2'],
      ['proxy-server', 'http://proxy.example:8080'],
      ['proxy-bypass-list', 'localhost;127.0.0.1;[::1];*.example.org;intranet'],
    ])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('격리된 Electron이 시작할 때 프록시와 예외 호스트를 실제로 구분한다', async () => {
  const { _electron } = await import('@playwright/test')
  const { fileURLToPath } = await import('node:url')
  const dir = mkdtempSync(join(tmpdir(), 'pitter-network-session-'))
  try {
    desktopNetwork(join(dir, 'network.json'), { appendSwitch: () => {} }).save({
      ...settings,
      httpProxyUrl: 'http://127.0.0.1:65534',
    })
    const instance = await _electron.launch({
      args: [fileURLToPath(new URL('../out/main.mjs', import.meta.url))],
      env: { ...process.env, PITTER_USER_DATA: dir, PITTER_TEST_HIDDEN: '1' },
    })
    try {
      const win = await instance.firstWindow()
      await win.waitForSelector('.titlebar-left')
      const result = await instance.evaluate(async ({ app, session }) => [
        app.commandLine.hasSwitch('disable-http2'),
        await session.defaultSession.resolveProxy('https://example.net'),
        await session.defaultSession.resolveProxy('https://test.example.org'),
        await session.defaultSession.resolveProxy('http://127.0.0.1:9000'),
      ])
      expect(result).toEqual([true, 'PROXY 127.0.0.1:65534', 'DIRECT', 'DIRECT'])
    } finally {
      await instance.close()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 30000)
