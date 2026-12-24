import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { BrowserImport, BrowserImportDone, BrowserImportSource } from '@pitter/protocol'
import { BrowserError } from '../browser-url.js'
import type { BrowserService } from '../browser.js'
import { listSites, parseCookieFile, readCookies, type CookieRead } from './cookies.js'
import { whyOf } from './error.js'
import { readHistory } from './history.js'
import { findSources } from './sources.js'

const MAX_VISITS = 1000
/** 사용자가 macOS 확인 창에 암호를 넣을 때까지 기다린다. */
const KEY_MS = 120_000

/** macOS가 사용자에게 허락을 묻는다. */
const keychain = async (service: string, account: string) => {
  const args = ['find-generic-password', '-s', service, '-a', account, '-w']
  return (await promisify(execFile)('/usr/bin/security', args, { timeout: KEY_MS })).stdout.trim()
}

/** 이 맥의 다른 브라우저에서 쿠키와 방문 기록을 내 프로필로 가져온다. */
export class BrowserImporter {
  private busy = false

  constructor(
    private readonly opts: {
      browser: BrowserService
      /** 다른 브라우저의 자료가 있는 홈 폴더. */
      home: string
      secret?: (service: string, account: string) => Promise<string>
    },
  ) {}

  async sources(): Promise<BrowserImportSource[]> {
    return (await findSources(this.opts.home)).map(({ id, name, profiles }) => ({
      id,
      name,
      profiles: profiles.map((p) => ({ id: p.id, name: p.name, ...(p.account ? { account: p.account } : {}) })),
    }))
  }

  async sites(source: string, profile: string) {
    const from = await this.find(source, profile)
    try {
      return { sites: await listSites(from.source, from.profile) }
    } catch (e) {
      return { sites: [], failed: whyOf(e) }
    }
  }

  run(a: BrowserImport): Promise<BrowserImportDone> {
    return this.alone(async () => {
      const { source, profile } = await this.find(a.source, a.profile)
      const done: BrowserImportDone = {}
      if (a.cookies)
        done.cookies = await this.put(a.into, () => readCookies(source, profile, this.opts.secret ?? keychain, a.sites))
      if (a.history)
        done.history = await readHistory(source, profile, MAX_VISITS).then(
          (visits) => ({ imported: this.opts.browser.history.merge(visits) }),
          (e: unknown) => ({ failed: whyOf(e) }),
        )
      return done
    })
  }

  file(text: string, into: string): Promise<BrowserImportDone> {
    return this.alone(async () => ({ cookies: await this.put(into, async () => parseCookieFile(text)) }))
  }

  private async put(into: string, read: () => Promise<CookieRead>): Promise<BrowserImportDone['cookies']> {
    let got: CookieRead
    try {
      got = await read()
    } catch (e) {
      return { failed: whyOf(e) }
    }
    const imported = await this.opts.browser.addCookies(got.cookies, into)
    return { imported, skipped: got.skipped + got.cookies.length - imported, locked: got.locked }
  }

  private async find(id: string, profileId: string) {
    const source = (await findSources(this.opts.home)).find((s) => s.id === id)
    const profile = source?.profiles.find((p) => p.id === profileId)
    if (!source || !profile) throw new BrowserError('bad_request', '그 브라우저나 프로필을 찾지 못했다.')
    return { source, profile }
  }

  private async alone<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new BrowserError('busy', '이미 가져오는 중이다.')
    this.busy = true
    try {
      return await fn()
    } finally {
      this.busy = false
    }
  }
}
