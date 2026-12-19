import type { BrowserHost, BrowserHostEvents } from '../src/browser.js'

/** 부른 일을 적어 두는 가짜 페이지 호스트. */
export function fakeBrowser() {
  const calls: string[] = []
  let events: BrowserHostEvents | undefined
  const host: BrowserHost = {
    bind: (e) => {
      events = e
    },
    open: (p) => void calls.push(`open ${p.pageId} ${p.owner} ${p.url}`),
    navigate: (id, url) => void calls.push(`navigate ${id} ${url}`),
    back: (id) => void calls.push(`back ${id}`),
    reload: (id) => void calls.push(`reload ${id}`),
    close: (id) => void calls.push(`close ${id}`),
    cdp: async () => ({ send: async () => ({}), on: () => () => {} }),
    dropSpace: async (id) => void calls.push(`drop ${id}`),
  }
  return {
    host,
    calls,
    get events() {
      return events!
    },
  }
}
