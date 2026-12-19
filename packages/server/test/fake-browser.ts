import type { BrowserHost, BrowserHostEvents } from '../src/browser.js'

/** 부른 일을 적어 두는 가짜 페이지 호스트. */
export function fakeBrowser() {
  const calls: string[] = []
  let copied = 3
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
    control: (id, who) => void calls.push(`control ${id} ${who}`),
    resize: (id, { width, height }) => void calls.push(`resize ${id} ${width}x${height}`),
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
    /** 로그인 복사가 옮긴 항목 수. */
    set copied(n: number) {
      copied = n
    },
    get events() {
      return events!
    },
  }
}
