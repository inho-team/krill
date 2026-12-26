import type { Cdp } from '@pitter/browser'
import type { BrowserHost, BrowserHostEvents } from '../src/browser/browser-host.js'

/** A fake page host that writes down what it was asked to do. */
export function fakeBrowser() {
  const calls: string[] = []
  let copied = 3
  let events: BrowserHostEvents | undefined
  let inspected: Cdp = { send: async () => ({}), on: () => () => {} }
  const host: BrowserHost = {
    bind: (e) => {
      events = e
    },
    open: (p) =>
      void calls.push(
        `open ${p.pageId} ${p.owner} ${p.url}${p.profile ? ` in ${p.profile}` : ''}${p.doc ? ' doc' : ''}${p.via ? ` via ${p.via}` : ''}`,
      ),
    navigate: (id, url) => void calls.push(`navigate ${id} ${url}`),
    back: (id) => void calls.push(`back ${id}`),
    act: (id, a) => {
      calls.push(`act ${id} ${JSON.stringify(a)}`)
      if (a.do === 'find') return Promise.resolve({ active: 1, total: 3 })
    },
    identify: () => void calls.push('identify'),
    display: (id, d) => void calls.push(`display ${id} ${JSON.stringify(d)}`),
    icon: async (url, at) => {
      calls.push(`icon ${url}${at?.profile ? ` in ${at.profile}` : ''}${at?.via ? ` via ${at.via}` : ''}`)
      return { type: 'image/png', data: new Uint8Array([1, 2, 3]) }
    },
    clearData: async (profile) => void calls.push(`clear data${profile ? ` ${profile}` : ''}`),
    addPasswords: async (rows, profile) => {
      calls.push(
        `add passwords ${rows.map((r) => `${r.url} ${r.username}=${r.password}`).join(', ')} in ${profile ?? 'default'}`,
      )
      return { imported: rows.length, duplicates: 0, conflicts: 0, invalid: 0 }
    },
    addCookies: async (cookies, profile) => {
      calls.push(
        `add cookies ${cookies.map((c) => `${c.domain} ${c.name}=${c.value}`).join(', ')} in ${profile ?? 'default'}`,
      )
      return cookies.length
    },
    dropProfile: async (id) => void calls.push(`drop profile ${id}`),
    download: (id, a) => void calls.push(`download ${id} ${a}`),
    reload: (id) => void calls.push(`reload ${id}`),
    close: (id) => void calls.push(`close ${id}`),
    cdp: async () => ({ send: async () => ({}), on: () => () => {} }),
    inspect: async (id) => {
      calls.push(`inspect ${id}`)
      return { cdp: inspected, done: () => void calls.push(`inspect done ${id}`) }
    },
    holdMouse: (id, keys) => {
      calls.push(`hold ${id}${keys ? ' keys' : ''}`)
      return { onPress: () => {}, done: () => void calls.push(`release ${id}`) }
    },
    focus: (id) => void calls.push(`focus ${id}`),
    shot: async (id, r) => {
      calls.push(`shot ${id} ${r.width}x${r.height}`)
      return 'aW1n'
    },
    control: (id, who) => void calls.push(`control ${id} ${who}`),
    lend: (id, on) => void calls.push(`${on ? 'lend' : 'reclaim'} ${id}`),
    resize: (id, size) => void calls.push(`resize ${id} ${size ? `${size.width}x${size.height}` : 'original'}`),
    resetLogin: () => void calls.push('reset login'),
    message: async () => true,
    copyLogin: async (from, to, site) => {
      calls.push(`copy ${from} ${to} ${site}`)
      return copied
    },
    dropSpace: async (id) => void calls.push(`drop ${id}`),
  }
  return {
    host,
    calls,
    /** The channel given when attaching to my tab. */
    set inspected(cdp: Cdp) {
      inspected = cdp
    },
    /** The number of items moved by copying a login. */
    set copied(n: number) {
      copied = n
    },
    get events() {
      return events!
    },
  }
}
