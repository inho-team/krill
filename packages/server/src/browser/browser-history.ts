import type { BrowserVisit } from '@pitter/protocol'

const KEY = 'browser.history'
const MAX = 1000
const SAVE_MS = 1000
const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** Visit history of my tabs. Agent spaces are not recorded. Most recent first. */
export class BrowserHistory {
  private visits: BrowserVisit[]
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly store: {
      getSetting<T>(key: string, fallback: T): T
      setSetting(key: string, value: unknown): void
    },
    private readonly now: () => number = Date.now,
  ) {
    const saved = store.getSetting<unknown>(KEY, [])
    this.visits = (Array.isArray(saved) ? (saved as BrowserVisit[]) : []).filter(
      (v) => typeof v?.url === 'string' && typeof v.title === 'string' && Number.isFinite(v.at),
    )
  }

  visit(raw: string, title: string): void {
    const url = clean(raw)
    if (!url) return
    const old = this.take(url)
    this.visits.unshift({
      ...old,
      url,
      title: title || old?.title || '',
      at: this.now(),
      count: (old?.count ?? 0) + 1,
    })
    this.visits.length = Math.min(this.visits.length, MAX)
    this.later()
  }

  /** Merges another browser's history and gives the number of new entries. For the same address, keeps the latest time and the larger count. */
  merge(others: BrowserVisit[]): number {
    const mine = new Map(this.visits.map((v) => [v.url, v]))
    const fresh = new Set<string>()
    for (const o of others) {
      const url = clean(o.url)
      if (!url || !(o.at > 0)) continue
      const old = mine.get(url)
      if (!old) fresh.add(url)
      mine.set(url, {
        ...old,
        url,
        title: old?.title || o.title,
        at: Math.max(old?.at ?? 0, o.at),
        count: Math.max(old?.count ?? 0, o.count),
      })
    }
    this.visits = [...mine.values()].sort((a, b) => b.at - a.at).slice(0, MAX)
    this.save()
    return this.visits.filter((v) => fresh.has(v.url)).length
  }

  /** A title that arrived late. Not counted as a new visit. */
  retitle(raw: string, title: string): void {
    const url = clean(raw)
    const v = this.visits.find((x) => x.url === url)
    if (!v || !title || v.title === title) return
    v.title = title
    this.later()
  }

  /** Address of the site icon. Images embedded in the page are large and not kept. */
  setIcon(raw: string, icon: string): void {
    const url = clean(raw)
    const v = this.visits.find((x) => x.url === url)
    if (!v || v.icon === icon || !/^https?:/.test(icon)) return
    v.icon = icon
    this.later()
  }

  hasIcon(icon: string): boolean {
    return this.visits.some((v) => v.icon === icon)
  }

  /** Frequent places. Gives only the most visited page of each site. */
  top(limit: number): BrowserVisit[] {
    const best = new Map<string, BrowserVisit>()
    const score = (v: BrowserVisit) => v.count / (1 + Math.max(0, this.now() - v.at) / WEEK_MS)
    for (const v of [...this.visits].sort((a, b) => score(b) - score(a))) {
      const host = URL.parse(v.url)?.host.replace(/^www\./, '') ?? ''
      if (!best.has(host)) best.set(host, v)
    }
    return [...best.values()].slice(0, limit)
  }

  /** History entries containing all the words. Ordered by hosts starting with the text, then most visited, then most recent. */
  find(query: string, limit: number): BrowserVisit[] {
    const words = query.normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return this.visits.slice(0, limit)
    const starts = (v: BrowserVisit) => {
      const u = URL.parse(v.url)
      return u
        ? (u.host.replace(/^www\./, '') + u.pathname).startsWith(words[0]!.replace(/^https?:\/\/(www\.)?/, ''))
        : false
    }
    return this.visits
      .filter((v) => {
        const text = `${v.title} ${v.url}`.normalize('NFC').toLowerCase()
        return words.every((w) => text.includes(w))
      })
      .map((v) => ({ v, first: starts(v) }))
      .sort((a, b) => Number(b.first) - Number(a.first) || b.v.count - a.v.count || b.v.at - a.v.at)
      .slice(0, limit)
      .map((x) => x.v)
  }

  /** Without an address, deletes everything. */
  forget(url?: string): void {
    if (url === undefined) this.visits = []
    else this.take(url)
    this.save()
  }

  /** Finishes the postponed save. */
  save(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.store.setSetting(KEY, this.visits)
  }

  flush(): void {
    if (this.timer) this.save()
  }

  private take(url: string): BrowserVisit | undefined {
    const i = this.visits.findIndex((v) => v.url === url)
    return i < 0 ? undefined : this.visits.splice(i, 1)[0]
  }

  private later(): void {
    this.timer ??= setTimeout(() => this.save(), SAVE_MS)
    this.timer.unref()
  }
}

/** For an address with a user name and password, keeps it without that part. Not kept if it is not a web address. */
function clean(raw: string): string | undefined {
  const url = URL.parse(raw)
  if (!url || !/^https?:$/.test(url.protocol) || raw.length > 4096) return undefined
  url.username = url.password = ''
  return url.href
}
