import type {
  MailAccount,
  MailAccountCreate,
  MailAccountUpdate,
  MailBody,
  MailPage,
  MailSearchResult,
} from '@pitter/protocol'

/** Mail. The change notice (mail.changed) has no content, so the screen reads again. */
export type MailClient = {
  page(at: { account?: string | undefined; before?: string | undefined }): Promise<MailPage>
  search(text: string, account?: string): Promise<MailSearchResult>
  open(id: string, images: boolean): Promise<MailBody>
  attachment(id: string, part: string): Promise<SavedFile>
  create(q: MailAccountCreate): Promise<MailAccount>
  update(id: string, q: MailAccountUpdate): Promise<MailAccount>
  remove(id: string): Promise<void>
}
/** The name comes from the server, which removes what a sender could hide in it. */
export type SavedFile = { name: string; content: Blob }

type Call = <T>(path: string, init?: RequestInit) => Promise<T>

export function createMailClient(call: Call, get: (path: string) => Promise<Response>): MailClient {
  const at = '/api/v1/mail'
  const account = (id: string) => `${at}/accounts/${encodeURIComponent(id)}`
  const message = (id: string) => `${at}/messages/${encodeURIComponent(id)}`
  const query = (all: Record<string, string | undefined>) => {
    const set = Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined)
    return set.length ? `?${new URLSearchParams(set)}` : ''
  }
  const send = (method: string, body: object) => ({ method, body: JSON.stringify(body) })
  return {
    page: (q) => call(`${at}/messages${query(q)}`),
    search: (q, id) => call(`${at}/search${query({ q, account: id })}`),
    open: (id, images) => call(`${message(id)}${images ? '?images=1' : ''}`),
    attachment: async (id, part) => {
      const r = await get(`${message(id)}/attachments/${encodeURIComponent(part)}`)
      const name = /filename\*=UTF-8''(\S+)/.exec(r.headers.get('content-disposition') ?? '')?.[1]
      return { name: name ? decodeURIComponent(name) : 'attachment', content: await r.blob() }
    },
    create: (q) => call(`${at}/accounts`, send('POST', q)),
    update: (id, q) => call(account(id), send('PATCH', q)),
    remove: async (id) => void (await call(account(id), { method: 'DELETE' })),
  }
}
