import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { DEFAULT_SETTINGS, type HostSummary, type HostUsage } from '@pitter/protocol'
import { afterEach, expect, test } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { StatusBar } from '../src/chrome/StatusBar.js'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsDialog, type SettingsSection } from '../src/settings/SettingsDialog.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

afterEach(() => {
  delete window.pitter
  sessionStorage.clear()
})

const baseHosts: HostSummary[] = [
  connectedHost({ id: 'mac', name: 'MacBook', isLocal: true, latencyMs: 3 }),
  connectedHost({ id: 'mini', name: 'Mac mini', isLocal: false, latencyMs: 12 }),
]
const macUsage: HostUsage = {
  hostId: 'mac',
  engines: [
    {
      engine: 'claude',
      status: 'ok',
      plan: 'max_5x',
      windows: [
        { kind: 'session', usedPercent: 62.4 },
        { kind: 'weekly', usedPercent: 41 },
      ],
    },
    { engine: 'codex', status: 'ok', windows: [{ kind: 'weekly', usedPercent: 100 }] },
    { engine: 'gemini', status: 'unavailable', windows: [] },
  ],
}

function rig(opts: { section?: SettingsSection; device?: boolean; hosts?: HostSummary[] } = {}) {
  const hosts = opts.hosts ?? baseHosts
  const fake = fakeClient({ hosts })
  fake.usage.mac = macUsage
  fake.usage.mini = new Error('accounts.list: 모름')
  const calls = { section: [] as string[], close: 0, pairing: 0, connect: 0, lang: [] as string[] }
  const ui = render(
    <I18nProvider lang="en">
      <SettingsProvider client={fake.client} hosts={hosts} notify={() => undefined}>
        <SettingsDialog
          store={createPitterStore(fake.client)}
          section={opts.section ?? 'general'}
          onSection={(s) => calls.section.push(s)}
          onClose={() => calls.close++}
          local={!opts.device}
          version="0.1.0"
          hosts={hosts}
          lang="en"
          onLang={(l) => calls.lang.push(l)}
          client={fake.client}
          onPairing={() => calls.pairing++}
          onConnectRemote={() => calls.connect++}
        />
      </SettingsProvider>
    </I18nProvider>,
  )
  return { fake, calls, ui }
}

test('general: theme, accent, and language go to settings', async () => {
  const { fake, calls } = rig()
  await flush()
  fireEvent.click(screen.getByText('Light', { selector: 'button' }))
  fireEvent.click(screen.getByLabelText('Accent #8FB4FF', { selector: 'button' }))
  fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'ko' } })
  fireEvent.click(screen.getByText(/^(Ctrl\+|⌘ )Enter$/, { selector: 'button' }))
  await flush()
  expect(fake.settingsCalls).toEqual([{ theme: 'light' }, { accent: '#8FB4FF' }, { chatSendShortcut: 'mod-enter' }])
  expect(calls.lang).toEqual(['ko'])
  expect(screen.getByText('Light', { selector: 'button' }).getAttribute('aria-pressed')).toBe('true')
})

test('general: restore select changes the phone-size setting on the local screen only', async () => {
  const { fake } = rig()
  await flush()
  fireEvent.change(screen.getByLabelText('Restore phone-size sessions'), { target: { value: '0' } })
  await flush()
  expect(fake.remoteCalls).toContain('patch:{"keepPhoneSize":false,"restoreMinutes":0}')
})

test('device has no restore row', async () => {
  rig({ device: true })
  await flush()
  expect(screen.queryByRole('button', { name: 'Mobile access' })).toBeNull()
  expect(screen.queryByLabelText('Restore phone-size sessions')).toBeNull()
})

test('menu switches sections', async () => {
  const { calls } = rig()
  fireEvent.click(screen.getByRole('button', { name: 'Connected AI' }))
  fireEvent.click(screen.getByRole('button', { name: 'Notifications' }))
  expect(calls.section).toEqual(['ai', 'notifications'])
})

test('connected AI: cards per host, failing host shows its error only', async () => {
  rig({ section: 'ai' })
  await flush()
  const mac = screen.getByRole('region', { name: 'MacBook' })
  expect(within(mac).getByText('Claude Code')).toBeTruthy()
  expect(within(mac).getByText('5-hour limit')).toBeTruthy()
  expect(within(mac).getByText('62%')).toBeTruthy()
  expect(within(mac).getByText('100%').style.color).toBe('rgb(242, 104, 94)')
  expect(within(mac).getAllByText('Not connected')).toHaveLength(1)
  const mini = screen.getByRole('region', { name: 'Mac mini' })
  expect(within(mini).getByText(/accounts\.list/)).toBeTruthy()
})

test('connected AI: usage checkboxes patch settings', async () => {
  const { fake } = rig({ section: 'ai' })
  await flush()
  fireEvent.click(screen.getByLabelText('Stop assigning new work when 50% of the weekly limit is left'))
  await flush()
  expect(fake.settingsCalls).toEqual([{ usage: { stopAt50: true } }])
})

test('daemons: hosts with latency and pairing buttons', async () => {
  const { calls } = rig({ section: 'daemons' })
  await flush()
  expect(screen.getByText('Running')).toBeTruthy()
  expect(screen.getByText('Connected · 12ms')).toBeTruthy()
  expect(screen.getAllByRole('checkbox', { name: 'Allow app control' })).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Show pairing QR' }))
  fireEvent.click(screen.getByRole('button', { name: '+ Connect remote computer' }))
  expect([calls.pairing, calls.connect]).toEqual([1, 1])
})

test('daemons on a device: states are visible, managing needs an unlock', async () => {
  const { fake, calls } = rig({ section: 'daemons', device: true })
  await flush()
  expect(screen.getByText('Mac mini')).toBeTruthy()
  const admin = ['Show pairing QR', '+ Connect remote computer', 'Connect Pitter daemon']
  for (const name of admin) expect(screen.queryAllByRole('button', { name })).toEqual([])
  expect(screen.queryByRole('checkbox', { name: 'Allow app control' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Unlock to manage' }))
  act(() => fake.client.unlock.gate.answer(true))
  await flush()
  expect(screen.getAllByRole('button', { name: 'Connect Pitter daemon' })).toHaveLength(2)
  expect(screen.getAllByRole('checkbox', { name: 'Allow app control' })).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Show pairing QR' }))
  expect(calls.pairing).toBe(1)
})

test('notifications: toggles patch the notify group', async () => {
  const { fake } = rig({ section: 'notifications' })
  await flush()
  const dnd = screen.getByLabelText('Do not disturb from 11 PM to 8 AM') as HTMLInputElement
  expect(dnd.checked).toBe(DEFAULT_SETTINGS.notify.dnd)
  fireEvent.click(dnd)
  await flush()
  expect(fake.settingsCalls).toEqual([{ notify: { dnd: true } }])
})

function bar(usage?: HostUsage) {
  const calls = { usage: 0, refresh: 0, daemons: 0 }
  render(
    <I18nProvider lang="en">
      <StatusBar
        remoteConnected={2}
        usage={usage}
        updatedAt={Date.now() - 60_000}
        onUsage={() => calls.usage++}
        onRefresh={() => calls.refresh++}
        onDaemons={() => calls.daemons++}
      />
    </I18nProvider>,
  )
  return calls
}

test('status bar chips: rounded first window, red at 80%, unused Gemini CLI hidden', () => {
  const calls = bar(macUsage)
  const c = screen.getByRole('button', { name: /^Claude Code/ })
  expect(c.textContent).toBe('62%')
  expect(c.getAttribute('title')).toBe('Claude Code · 5-hour limit 62% · Weekly limit 41%')
  expect(
    screen
      .getByRole('button', { name: /^Codex/ })
      .querySelector('[data-pct]')
      ?.getAttribute('style'),
  ).toContain('var(--redtext)')
  // 로그인하지 않은 Gemini CLI는 상태 표시줄에서 뺀다.
  expect(screen.queryByRole('button', { name: /^Gemini CLI/ })).toBeNull()
  fireEvent.click(c)
  fireEvent.click(screen.getByRole('button', { name: 'Refresh usage · updated 1m ago' }))
  fireEvent.click(screen.getByLabelText('2 remote devices connected'))
  expect(calls).toEqual({ usage: 1, refresh: 1, daemons: 1 })
})

test('화면 보기: 로컬 창에서는 켜기 단추가 있고, 폰 창에서는 잠금을 풀기 전까지 상태만 보인다', async () => {
  const withScreen = [
    baseHosts[0]!,
    connectedHost({
      id: 'mini',
      name: 'Mac mini',
      isLocal: false,
      daemon: { state: 'connected', terminals: false, screen: { enabled: false } },
    }),
  ]
  const { ui } = rig({ section: 'daemons', hosts: withScreen })
  await flush()
  expect(screen.getByText('Screen viewing · off')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Turn on' })).toBeTruthy()
  ui.unmount()
  const phone = rig({ section: 'daemons', device: true, hosts: withScreen })
  await flush()
  expect(screen.getByText('Screen viewing · off')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull()
  // 잠금을 풀면 맥 창과 같이 켜고 끈다.
  fireEvent.click(screen.getByRole('button', { name: 'Unlock to manage' }))
  act(() => {
    phone.fake.client.unlock.gate.save('t')
    phone.fake.client.unlock.gate.answer(true)
  })
  await flush()
  expect(screen.getByRole('button', { name: 'Turn on' })).toBeTruthy()
})

test('터미널 설정을 각각 저장한다', async () => {
  const { fake } = rig({ section: 'terminal' })
  await flush()
  fireEvent.change(screen.getByLabelText('Terminal font'), { target: { value: 'd2coding:14' } })
  fireEvent.click(screen.getByRole('button', { name: 'Bar' }))
  fireEvent.click(screen.getByLabelText('Blink the active cursor'))
  fireEvent.change(screen.getByLabelText('Scrollback'), { target: { value: '10000' } })
  await flush()
  expect(fake.settings).toMatchObject({
    terminalFont: 'd2coding',
    terminalSize: 14,
    cursorStyle: 'bar',
    cursorBlink: false,
    scrollback: 10000,
  })
})

test('검색은 두 언어를 지원하고 Esc로 먼저 검색을 지운다', async () => {
  const { calls } = rig()
  await flush()
  const search = screen.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'xyzxyz' } })
  expect(screen.getByRole('status').textContent).toBe('No matching settings')
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(calls.close).toBe(0)
  fireEvent.change(search, { target: { value: '커서' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(calls.section).toEqual(['terminal'])
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(calls.close).toBe(1)
})

test('the footer reports the daemon independently of the Orca connection', async () => {
  const { ui } = rig({ section: 'daemons' })
  await flush()
  expect(screen.getByText(/no daemon connected/)).toBeTruthy()
  ui.unmount()
  rig({
    section: 'daemons',
    hosts: [connectedHost({ state: 'disconnected', daemon: { state: 'connected', terminals: false } })],
  })
  await flush()
  expect(screen.getByText(/Pitter v0\.1\.0\s+daemon connected/)).toBeTruthy()
})
