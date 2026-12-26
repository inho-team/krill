import type { MailAccount, MailApiError, MailBody, MailPage, MailRow } from '@pitter/protocol'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiFailure } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { mailDocument } from '../src/mail/document.js'
import { MailPane } from '../src/mail/MailPane.js'
import { shortTime } from '../src/mail/reason.js'
import { fakeClient } from './fake-client.js'

beforeEach(() => localStorage.clear())
afterEach(() => void delete window.pitter)

async function shown(change?: (mail: ReturnType<typeof fakeClient>['client']['mail']) => void) {
  const fake = fakeClient()
  change?.(fake.client.mail)
  const store = createPitterStore(fake.client)
  store.start()
  const pane = (active: boolean) => (
    <I18nProvider lang="en">
      <MailPane store={store} active={active} />
    </I18nProvider>
  )
  const view = render(pane(true))
  await act(() => new Promise((r) => setTimeout(r, 0)))
  return { ...fake, store, show: (active: boolean) => view.rerender(pane(active)) }
}
const rows = () => screen.queryAllByRole('option')
const failure = (f: MailApiError['failure']): MailApiError => ({ code: 'mail_failed', message: 'x', failure: f! })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
// The hint is part of the label.
const labeled = (label: string) => screen.getByLabelText<HTMLInputElement>(new RegExp(`^${label}`))
const type = (label: string, value: string) => fireEvent.change(labeled(label), { target: { value } })
const row = (id: string, more: Partial<MailRow> = {}): MailRow => ({
  id,
  accountId: 'm-gmail',
  from: { name: id, address: '' },
  subject: `about ${id}`,
  at: 1,
  unread: false,
  attachments: false,
  ...more,
})

test('shows mail of all accounts, names the account in each row and draws only the rows in sight', async () => {
  await shown()
  expect(rows()[0]!.textContent).toContain('Notes from the design review')
  expect(within(rows()[0]!).getByText('Personal')).toBeTruthy()
  expect(within(rows()[1]!).getByText('Shopping')).toBeTruthy()
  expect(rows()[0]!.getAttribute('aria-setsize')).toBe('50')
  expect(rows().length).toBeLessThan(30)
  fireEvent.click(document.querySelector('[data-account=m-naver]')!)
  await waitFor(() => expect(rows()[0]!.textContent).toContain('Your order has shipped'))
  expect(screen.queryByText('Notes from the design review')).toBeNull()
})

test('reads the next page near the end, once', async () => {
  let page!: ReturnType<typeof vi.spyOn>
  await shown((mail) => void (page = vi.spyOn(mail, 'page')))
  const list = screen.getByRole('listbox')
  fireEvent.keyDown(list, { key: 'End' })
  await waitFor(() => expect(rows()[0]!.getAttribute('aria-setsize')).toBe('100'))
  expect(page.mock.calls.filter(([q]: unknown[]) => (q as { before?: string }).before === '50')).toHaveLength(1)
})

test('arrows and Enter open a message, Esc goes back to the list', async () => {
  await shown()
  const list = screen.getByRole('listbox')
  list.focus()
  fireEvent.keyDown(list, { key: 'ArrowDown' })
  fireEvent.keyDown(list, { key: 'ArrowDown' })
  expect(document.getElementById(list.getAttribute('aria-activedescendant')!)!.textContent).toContain('Example Store')
  fireEvent.keyDown(list, { key: 'Enter' })
  const heading = await screen.findByRole('heading', { name: 'Your order has shipped' })
  await waitFor(() => expect(document.activeElement).toBe(heading))
  fireEvent.keyDown(heading, { key: 'Escape' })
  expect(screen.queryByRole('heading')).toBeNull()
  expect(document.activeElement).toBe(list)
})

test('a late text does not replace a newer choice', async () => {
  const waiting = new Map<string, (b: MailBody) => void>()
  await shown((mail) => {
    mail.open = (id) => new Promise((r) => waiting.set(id, r))
  })
  const answer = (id: string) =>
    act(async () =>
      waiting.get(id)!({
        row: row(id, { subject: `text of ${id}` }),
        to: [],
        html: '',
        blockedImages: 0,
        truncated: false,
        attachments: [],
      }),
    )
  fireEvent.click(rows()[0]!)
  fireEvent.click(rows()[1]!)
  await answer('mail-1')
  await answer('mail-0')
  expect(screen.getByRole('heading').textContent).toBe('text of mail-1')
})

test('images are shown for one message only', async () => {
  let open!: ReturnType<typeof vi.spyOn>
  await shown((mail) => void (open = vi.spyOn(mail, 'open')))
  const frame = () => screen.getByTitle<HTMLIFrameElement>('Message text')
  fireEvent.click(rows()[1]!)
  await screen.findByText(/3 remote images are hidden/)
  expect(frame().getAttribute('sandbox')).toBe('allow-popups')
  expect(frame().srcdoc).toContain('img-src data:"')
  fireEvent.click(button('Show images'))
  await waitFor(() => expect(frame().srcdoc).toContain('img-src data: https:"'))
  fireEvent.click(rows()[5]!)
  await waitFor(() => expect(open).toHaveBeenLastCalledWith('mail-5', false))
  await waitFor(() => expect(frame().srcdoc).toContain('img-src data:"'))
})

test('the note about unread marks is shown until it is confirmed', async () => {
  await shown()
  fireEvent.click(rows()[0]!)
  fireEvent.click(await screen.findByRole('button', { name: 'Got it' }))
  fireEvent.click(rows()[1]!)
  await screen.findByRole('heading', { name: 'Your order has shipped' })
  expect(screen.queryByText(/does not mark it as read/)).toBeNull()
})

test('a failing account is named while the others stay, and is not taken for an empty inbox', async () => {
  const account = (id: string, more: Partial<MailAccount>): MailAccount => ({
    id,
    provider: 'gmail',
    address: 'me@example.com',
    label: id,
    color: '#3b82f6',
    createdAt: 0,
    state: 'ready',
    syncing: false,
    temporary: false,
    ...more,
  })
  const accounts = [
    account('Good', {}),
    account('Bad', { state: 'auth_failed', failure: 'auth' }),
    account('Away', { state: 'offline', failure: 'dns' }),
  ]
  const mail = [row('m1', { accountId: 'Good' })]
  await shown((client) => {
    client.page = async ({ account: id }): Promise<MailPage> => ({
      rows: mail.filter((r) => !id || r.accountId === id),
      accounts,
    })
  })
  expect(rows()).toHaveLength(1)
  expect(screen.getByText('Bad: The app password no longer works.')).toBeTruthy()
  expect(screen.getByText(/^Away: The mail server could not be found/)).toBeTruthy()
  fireEvent.click(document.querySelector('[data-account=Away]')!)
  expect(await screen.findByText('Mail could not be read.')).toBeTruthy()
  expect(screen.queryByText('No mail in the last 90 days.')).toBeNull()
  fireEvent.click(document.querySelector('[data-account=Bad]')!)
  fireEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
  // The old password is known not to work, so a new one is required.
  expect((button('Save') as HTMLButtonElement).disabled).toBe(true)
  type('App password', 'new')
  expect((button('Save') as HTMLButtonElement).disabled).toBe(false)
})

test('adding an account checks it first, and a refusal empties only the password', async () => {
  let create!: ReturnType<typeof vi.spyOn>
  await shown((mail) => void (create = vi.spyOn(mail, 'create')))
  fireEvent.click(button('Add account'))
  const dialog = screen.getByRole('dialog')
  expect(within(dialog).getByText(/Pitter itself only reads/)).toBeTruthy()
  fireEvent.click(screen.getByLabelText('Naver'))
  type('Mail address', 'new@example.com')
  type('App password', 'me')
  fireEvent.click(button('Check and connect'))
  expect((await screen.findByRole('alert')).textContent).toContain('refused')
  expect(labeled('Mail address').value).toBe('new@example.com')
  expect(labeled('App password').value).toBe('')
  type('App password', 'abcd efgh')
  fireEvent.click(button('Check and connect'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(create.mock.lastCall![0]).toMatchObject({ provider: 'naver', label: 'new@example.com' })
  expect(await screen.findByRole('button', { name: 'new@example.com' })).toBeTruthy()
})

test('removing asks first, and removing the last account leads back to the start', async () => {
  await shown()
  for (const name of ['Personal', 'Shopping']) {
    fireEvent.click(button(`Settings of ${name}`))
    fireEvent.click(button('Remove account'))
    fireEvent.click(within(screen.getByRole('dialog', { name: `Remove ${name}?` })).getByText('Remove account'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  }
  expect(await screen.findByText('No mail account yet')).toBeTruthy()
})

test('a search names the accounts that failed, and clearing it returns to the list', async () => {
  await shown((mail) => {
    mail.search = async () => ({
      rows: [row('hit')],
      failed: [{ accountId: 'm-naver', failure: 'timeout' }],
      more: ['m-gmail'],
    })
  })
  const field = screen.getByRole('searchbox')
  fireEvent.change(field, { target: { value: ' plan ' } })
  fireEvent.submit(field)
  await waitFor(() => expect(rows()).toHaveLength(1))
  expect(screen.getByText('Shopping: The mail server did not answer in time.')).toBeTruthy()
  expect(screen.getByText(/^Personal has more matches/)).toBeTruthy()
  fireEvent.change(field, { target: { value: '' } })
  expect(rows().length).toBeGreaterThan(1)
})

test('a failed search says why and can be repeated', async () => {
  let calls = 0
  await shown((mail) => {
    mail.search = async () => {
      if (++calls === 1) throw new ApiFailure(failure('lost'))
      return { rows: [], failed: [], more: [] }
    }
  })
  const field = screen.getByRole('searchbox')
  fireEvent.change(field, { target: { value: 'plan' } })
  fireEvent.submit(field)
  expect(await screen.findByText('The connection to the mail server was lost.')).toBeTruthy()
  fireEvent.click(button('Try again'))
  expect(await screen.findByText('No messages match.')).toBeTruthy()
})

test('changes are read again, but only while the tab is shown', async () => {
  let page!: ReturnType<typeof vi.spyOn>
  const { emit, show } = await shown((mail) => void (page = vi.spyOn(mail, 'page')))
  const news = () => act(async () => emit({ v: 1, type: 'mail.changed' }))
  const before = page.mock.calls.length
  await news()
  expect(page.mock.calls.length).toBe(before + 1)
  show(false)
  await news()
  expect(page.mock.calls.length).toBe(before + 1)
  await act(async () => show(true))
  expect(page.mock.calls.length).toBe(before + 2)
})

test('a server without mail is not taken for a failure', async () => {
  await shown((mail) => {
    mail.page = async () => {
      throw new ApiFailure({ code: 'not_found', message: 'none' })
    }
  })
  expect(screen.getByText('Mail is not available here')).toBeTruthy()
})

test('a pressed link shows its real address and opens only after a confirmation', async () => {
  let press!: (url: string) => void
  window.pitter = {
    sessionToken: '',
    appVersion: '',
    platform: 'darwin',
    mail: { onLink: (cb) => ((press = cb), () => {}) },
  }
  const opened = vi.spyOn(window, 'open').mockReturnValue(null)
  await shown()
  act(() => press('https://evil.example/?to=bank.example.com'))
  expect(screen.getByRole('dialog').textContent).toContain('evil.example')
  expect(opened).not.toHaveBeenCalled()
  fireEvent.click(button('Open in browser'))
  expect(opened).toHaveBeenCalledWith('https://evil.example/?to=bank.example.com', '_blank', 'noopener,noreferrer')
  act(() => press('mailto:me@example.com'))
  expect(screen.queryByRole('button', { name: 'Open in browser' })).toBeNull()
  opened.mockRestore()
})

test('attachments are saved under the name the server cleaned', async () => {
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download)
  })
  const saved: string[] = []
  URL.createObjectURL = () => 'blob:x'
  URL.revokeObjectURL = () => {}
  await shown((mail) => {
    mail.attachment = async () => ({ name: 'clean.pdf', content: new Blob([]) })
  })
  fireEvent.click(rows()[0]!)
  fireEvent.click(await screen.findByRole('button', { name: 'Save review-notes.pdf' }))
  await waitFor(() => expect(saved).toEqual(['clean.pdf']))
  click.mockRestore()
})

test('the page of a message has no script source, and short times depend on the day', () => {
  expect(mailDocument('', true)).toMatch(/default-src 'none'; style-src 'unsafe-inline'; img-src data: https:"/)
  const now = new Date(2026, 11, 26, 12)
  expect(shortTime('en', new Date(2026, 11, 26, 9, 5).getTime(), now)).toBe('9:05 AM')
  expect(shortTime('en', new Date(2026, 1, 3).getTime(), now)).toBe('Feb 3')
  expect(shortTime('en', new Date(2025, 1, 3).getTime(), now)).toBe('Feb 3, 2025')
})
