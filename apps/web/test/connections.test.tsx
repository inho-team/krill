import { connectionCreateOf, connectionDraftOf, connectionUpdateOf, type Connection } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { MOCK_CONNECTIONS } from '../src/api/mock-connections.js'
import { createPitterStore } from '../src/api/store.js'
import { ConnectionsRoot } from '../src/connections/ConnectionAsks.js'
import { ConnectionsPanel } from '../src/connections/ConnectionsPanel.js'
import { I18nProvider } from '../src/i18n/index.js'
import { ExitCard } from '../src/terminal/ExitCard.js'
import { fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

async function setup(connections: Connection[] = MOCK_CONNECTIONS, storage?: Storage) {
  const fake = fakeClient({ connections })
  const store = createPitterStore(fake.client, storage)
  store.start()
  await flush()
  return { fake, store }
}
async function shown() {
  const { fake, store } = await setup()
  const menu = vi.fn()
  render(
    <I18nProvider lang="ko">
      <ConnectionsPanel store={store} onOpened={() => {}} onMenu={menu} />
      <ConnectionsRoot store={store} />
    </I18nProvider>,
  )
  const row = (id: string) => within(document.querySelector<HTMLElement>(`[data-connection="${id}"]`)!)
  const open = async (id: string) => {
    fireEvent.click(row(id).getAllByRole('button')[0]!)
    await flush()
  }
  return { fake, store, menu, row, open }
}
const panes = (store: Awaited<ReturnType<typeof setup>>['store']) =>
  store.get().tabs.flatMap((t) => (t.kind === 'terminal' ? t.panes : []))

test('누르면 터미널 탭이 열리고, 다시 누르면 그 탭으로 간다', async () => {
  const { store, row, open } = await shown()
  expect(row('c-dev').getByRole('img', { name: '닫힘' })).toBeTruthy()
  await open('c-dev')
  expect(panes(store)).toMatchObject([{ hostId: 'ssh:c-dev', title: '개발 서버' }])
  expect(row('c-dev').getByRole('img', { name: '열림' })).toBeTruthy()
  await open('c-dev')
  expect(store.get().tabs).toHaveLength(1)
  expect(store.get().notices).toEqual([])
})

test('처음 보는 키는 지문을 보이고 취소에 초점을 둔다. 확인하면 암호를 묻고 연다', async () => {
  const { store, open } = await shown()
  await open('c-prod')
  const key = screen.getByRole('dialog', { name: '처음 연결하는 서버예요' })
  expect(within(key).getByText(`SHA256:${'C'.repeat(43)}`)).toBeTruthy()
  expect(document.activeElement).toBe(within(key).getByRole('button', { name: '취소' }))
  fireEvent.click(within(key).getByRole('button', { name: '확인했어요, 연결' }))
  await flush()
  const ask = screen.getByRole('dialog', { name: '운영 웹에 연결' })
  const field = within(ask).getByLabelText('개인 키의 암호')
  expect(field.getAttribute('type')).toBe('password')
  fireEvent.change(field, { target: { value: 'secret' } })
  fireEvent.click(within(ask).getByRole('button', { name: '연결' }))
  await flush()
  expect(panes(store)).toMatchObject([{ hostId: 'ssh:c-prod' }])
  // 답은 상태에 남지 않는다.
  expect(JSON.stringify(store.get())).not.toContain('secret')
})

test('바뀐 키는 옛 지문과 새 지문을 함께 보이고, 취소하면 열지 않는다', async () => {
  const { store, open, row } = await shown()
  await open('c-moved')
  const key = screen.getByRole('dialog', { name: '서버의 키가 바뀌었어요' })
  expect(within(key).getByText(`SHA256:${'A'.repeat(43)}`)).toBeTruthy()
  expect(within(key).getByText(`SHA256:${'B'.repeat(43)}`)).toBeTruthy()
  fireEvent.click(within(key).getByRole('button', { name: '취소' }))
  await flush()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(panes(store)).toEqual([])
  expect(row('c-moved').getByRole('img', { name: '닫힘' })).toBeTruthy()
})

test('여러 서버를 함께 열어도 물음은 하나씩 보인다', async () => {
  const { open } = await shown()
  await open('c-moved')
  await open('c-down')
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '취소' }))
  await flush()
  expect(screen.getByRole('dialog', { name: '꺼진 서버에 연결하지 못했어요' })).toBeTruthy()
})

test('열지 못하면 이유를 알리고 고치기로 갈 수 있다', async () => {
  const { open, row } = await shown()
  await open('c-down')
  const failed = screen.getByRole('dialog', { name: '꺼진 서버에 연결하지 못했어요' })
  expect(within(failed).getByRole('alert').textContent).toContain('서버가 답하지 않아요')
  fireEvent.click(within(failed).getByRole('button', { name: '연결 고치기' }))
  await flush()
  expect(screen.getByRole('dialog', { name: '연결 고치기' })).toBeTruthy()
  expect(row('c-down').getByRole('img', { name: '연결하지 못함' })).toBeTruthy()
})

test('저장한 비밀번호는 보이지 않고, 적지 않고 저장하면 그대로 둔다', async () => {
  const { fake, store } = await shown()
  const update = vi.spyOn(fake.client.connections, 'update')
  act(() => store.editConnection({ id: 'c-dev' }))
  const form = screen.getByRole('dialog', { name: '연결 고치기' })
  const password = within(form).getByLabelText('비밀번호', { selector: 'input' })
  expect((password as HTMLInputElement).value).toBe('')
  expect(password.getAttribute('placeholder')).toBe('저장되어 있음')
  fireEvent.change(within(form).getByLabelText('이름'), { target: { value: '새 이름' } })
  fireEvent.click(within(form).getByRole('button', { name: '저장' }))
  await flush()
  expect(update.mock.calls[0]![1]).not.toHaveProperty('secrets')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(store.get().ssh.connections[0]).toMatchObject({ name: '새 이름', saved: { password: true } })
})

test('보낼 값: 바꾼 인증 방식에 쓰지 않는 비밀값은 지운다', () => {
  const [dev] = MOCK_CONNECTIONS
  const d = { ...connectionDraftOf(dev), auth: 'key' as const, keyPath: ' ~/.ssh/id ', passphrase: 'p', group: '' }
  expect(connectionUpdateOf(d, dev!)).toMatchObject({
    auth: 'key',
    keyPath: '~/.ssh/id',
    group: null,
    via: null,
    secrets: { password: null, passphrase: 'p' },
  })
  expect(connectionUpdateOf({ ...connectionDraftOf(dev), forget: true }, dev!).secrets).toEqual({ password: null })
  const made = connectionCreateOf({
    ...connectionDraftOf(),
    name: ' a ',
    host: 'h',
    user: 'u',
    auth: 'agent',
    password: '버릴 값',
  })
  expect(made).toEqual({ name: 'a', host: 'h', port: 22, user: 'u', auth: 'agent', production: false, kind: 'ssh' })
})

test('다른 연결이 거쳐 가는 연결은 지우지 못하고 이유를 보인다', async () => {
  const { menu, row } = await shown()
  fireEvent.click(row('c-dev').getByRole('button', { name: '개발 서버 · 연결 메뉴' }))
  const items = menu.mock.calls[0]![0] as { label: string; run(): void }[]
  act(() => items.find((x) => x.label === '연결 지우기')!.run())
  const ask = screen.getByRole('dialog', { name: '연결 지우기' })
  fireEvent.click(within(ask).getByRole('button', { name: '연결 지우기' }))
  await waitFor(() => expect(within(ask).getByRole('alert').textContent).toContain('운영 웹'))
})

test('서버와 끊기면 다시 붙지 않고, 다시 연결하면 같은 칸에 새 셸이 열린다', async () => {
  const { fake, store } = await setup()
  await store.openConnection('c-dev')
  const [pane] = panes(store)
  const ended = vi.fn()
  store.connectPane(pane!, { cols: 80, rows: 24 }, { reset: () => {}, write: () => {}, ended })
  const attaches = () => fake.sent.filter((m) => m.type === 'terminal.attach').length
  expect(attaches()).toBe(1)
  const { hostId, terminalId } = pane!
  vi.useFakeTimers()
  try {
    fake.emit({ v: 1, type: 'terminal.ended', hostId, terminalId, reason: 'ssh_lost' })
    vi.advanceTimersByTime(60_000)
  } finally {
    vi.useRealTimers()
  }
  expect(ended).toHaveBeenCalledWith('ssh_lost')
  expect(attaches()).toBe(1)
  render(
    <I18nProvider lang="ko">
      <ExitCard store={store} pane={pane!} lost />
    </I18nProvider>,
  )
  expect(screen.getByText('서버와 연결이 끊겼어요')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '다시 연결' }))
  await flush()
  expect(store.get().tabs).toHaveLength(1)
  expect(panes(store)[0]).toMatchObject({ hostId, title: '개발 서버' })
  expect(panes(store)[0]!.terminalId).not.toBe(terminalId)
})

test('칸을 나누면 같은 서버에 셸을 하나 더 열고, 끝내기 전에 묻는다', async () => {
  const { store } = await setup()
  await store.openConnection('c-dev')
  await store.splitRight(store.get().tabs[0]!.id)
  expect(panes(store).map((p) => p.hostId)).toEqual(['ssh:c-dev', 'ssh:c-dev'])
  await store.endTerminal(panes(store)[0]!)
  expect(store.get().ending).toMatchObject({ state: 'unknown' })
  store.answerEnding(true)
  expect(panes(store)).toHaveLength(1)
  expect(store.get().notices).toEqual([])
})

test('창을 다시 읽으면 살아 있는 SSH 터미널의 탭만 돌아온다', async () => {
  const data = new Map<string, string>()
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  } as Storage
  const { fake, store } = await setup(MOCK_CONNECTIONS, storage)
  await store.openConnection('c-dev')
  const { terminalId } = panes(store)[0]!
  const again = createPitterStore(fake.client, storage)
  again.start()
  await flush()
  expect(panes(again)).toMatchObject([{ terminalId, title: '개발 서버' }])

  const restarted = createPitterStore(fakeClient({ connections: MOCK_CONNECTIONS }).client, storage)
  restarted.start()
  await flush()
  expect(restarted.get().tabs).toEqual([])
})
