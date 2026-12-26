import type { MailAccount, MailApiError, MailBody, MailRow, ServerMessage } from '@pitter/protocol'
import { ApiFailure } from './client.js'
import type { MailClient } from './mail.js'

const PAGE = 50
const HOUR = 3_600_000

const account = (id: string, more: Partial<MailAccount>): MailAccount => ({
  id,
  provider: 'gmail',
  address: 'me@example.com',
  label: 'Personal',
  color: '#3b82f6',
  createdAt: 0,
  state: 'ready',
  syncing: false,
  syncedAt: Date.now(),
  temporary: false,
  ...more,
})

const table = `<table width="900" cellpadding="8" border="1"><tr>${'<th>Column</th>'.repeat(9)}</tr><tr>${'<td>1,234,567</td>'.repeat(9)}</tr></table>`
const link = (to: string, text: string) =>
  `<a href="pitter-mail:${encodeURIComponent(to)}" target="_blank" rel="noopener noreferrer">${text}</a>`

type Sample = { from: string; subject: string; html: string; account?: string; more?: Partial<MailBody> }
const SAMPLES: Sample[] = [
  {
    from: 'Dana',
    subject: 'Notes from the design review',
    html: `<p>Hi,</p><p>Here are the notes. The full page is at ${link('https://notes.example.com/review?id=42', 'notes.example.com')}.</p><ul><li>Keep the list compact</li><li>Show which account a message belongs to</li></ul>`,
    more: { attachments: [{ part: '2', name: 'review-notes.pdf', type: 'application/pdf', size: 482_113 }] },
  },
  {
    from: 'Example Store',
    subject: 'Your order has shipped',
    account: 'm-naver',
    html: `<div style="font-family:sans-serif"><h2>On its way</h2><p>Order 1042 left the warehouse today.</p>${table}</div>`,
    more: { blockedImages: 3 },
  },
  {
    from: 'Project mailing list with a fairly long sender name',
    subject:
      'Re: A very long subject that goes on well past the width of the list, to see that it is cut off and does not push the time out of the row',
    html: `<div style="white-space:pre-wrap">${'A plain text message with several lines.\n'.repeat(60)}</div>`,
    more: { truncated: true },
  },
  { from: 'Lee', subject: '', account: 'm-naver', html: '<p>(no subject was given)</p>' },
]

/** Invented mail of two accounts. `me` as the app password is refused. */
export function createMockMail(emit: (m: ServerMessage) => void, now = Date.now()): MailClient {
  let accounts = [
    account('m-gmail', {}),
    account('m-naver', { provider: 'naver', address: 'me@example.org', label: 'Shopping', color: '#10b981' }),
  ]
  const sample = (i: number) => SAMPLES[i % SAMPLES.length]!
  const rows: MailRow[] = Array.from({ length: 180 }, (_, i) => {
    const s = sample(i)
    return {
      id: `mail-${i}`,
      accountId: s.account ?? 'm-gmail',
      from: { name: s.from, address: `sender${i % SAMPLES.length}@example.com` },
      subject: i < SAMPLES.length || !s.subject ? s.subject : `${s.subject} (${i})`,
      at: now - i * i * HOUR * 0.05 - HOUR / 4,
      unread: i % 3 === 0,
      attachments: !!s.more?.attachments,
    }
  })
  const refuse = (code: 'not_found' | 'conflict', message: string): never => {
    throw new ApiFailure({ code, message })
  }
  const signIn = (password: string) => {
    const refused: MailApiError = { code: 'mail_failed', message: 'Mail failed: auth', failure: 'auth' }
    if (password === 'me') throw new ApiFailure(refused)
  }
  const changed = () => emit({ v: 1, type: 'mail.changed' })
  const of = (id?: string) =>
    rows.filter((r) => (id ? r.accountId === id : true) && accounts.some((a) => a.id === r.accountId))
  return {
    page: async ({ account: id, before }) => {
      const from = Number(before ?? 0)
      const all = of(id)
      const next = from + PAGE < all.length ? { next: String(from + PAGE) } : {}
      return { rows: all.slice(from, from + PAGE), ...next, accounts: [...accounts] }
    },
    search: async (text, id) => ({
      rows: of(id).filter((r) => `${r.subject} ${r.from.name}`.toLowerCase().includes(text.toLowerCase())),
      failed: [],
      more: [],
    }),
    open: async (id, images) => {
      const row = rows.find((r) => r.id === id) ?? refuse('not_found', 'This message is no longer in the inbox.')
      const s = sample(Number(id.slice(5)))
      return {
        row,
        to: [{ name: '', address: accounts.find((a) => a.id === row.accountId)!.address }],
        html: s.html,
        blockedImages: 0,
        truncated: false,
        attachments: [],
        ...s.more,
        ...(images ? { blockedImages: 0 } : {}),
      }
    },
    attachment: async (id) => ({
      name: sample(Number(id.slice(5))).more?.attachments?.[0]?.name ?? 'attachment',
      content: new Blob(['sample']),
    }),
    create: async ({ password, ...q }) => {
      signIn(password)
      if (accounts.some((a) => a.provider === q.provider && a.address === q.address))
        refuse('conflict', 'This mail account is already connected.')
      const made = account(`m-${accounts.length}-${q.provider}`, q)
      accounts = [...accounts, made]
      changed()
      return made
    },
    update: async (id, { password, label, color }) => {
      if (password !== undefined) signIn(password)
      const before = accounts.find((a) => a.id === id) ?? refuse('not_found', 'There is no such mail account.')
      const after = { ...before, ...(label ? { label } : {}), ...(color ? { color } : {}) }
      accounts = accounts.map((a) => (a.id === id ? after : a))
      changed()
      return after
    },
    remove: async (id) => {
      accounts = accounts.filter((a) => a.id !== id)
      changed()
    },
  }
}
