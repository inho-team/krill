import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { BrowserImport, BrowserImportDone, BrowserImportSource } from '@pitter/protocol'
import { BrowserError } from '../browser-url.js'
import type { BrowserService } from '../browser.js'
import { listSites, parseCookieFile, readCookies, type CookieRead } from './cookies.js'
import { whyOf } from './error.js'
import { readHistory } from './history.js'
import { readPasswords } from './passwords.js'
import { sweepCopies } from './snapshot.js'
import { findSources } from './sources.js'

const MAX_VISITS = 1000
/** Waits until the user enters the password in the macOS prompt. */
const KEY_MS = 120_000

/** macOS asks the user for permission. */
const keychain = async (service: string, account: string) => {
  const args = ['find-generic-password', '-s', service, '-a', account, '-w']
  return (await promisify(execFile)('/usr/bin/security', args, { timeout: KEY_MS })).stdout.trim()
}

/** Imports cookies, passwords and visit history from other browsers on this Mac into my profile. */
export class BrowserImporter {
  private busy = false

  constructor(
    private readonly opts: {
      browser: BrowserService
      /** Home folder holding other browsers' data. */
      home: string
      secret?: (service: string, account: string) => Promise<string>
    },
  ) {
    void sweepCopies()
  }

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
      // Even when importing cookies and passwords together, macOS asks only once.
      let asked: Promise<string> | undefined
      const secret = (service: string, account: string) => (asked ??= (this.opts.secret ?? keychain)(service, account))
      if (a.cookies) done.cookies = await this.put(a.into, () => readCookies(source, profile, secret, a.sites))
      if (a.passwords)
        done.passwords = await readPasswords(source, profile, secret).then(
          async ({ rows, locked }) => {
            const merged = await this.opts.browser.addPasswords(rows, a.into)
            return merged ? { ...merged, locked } : { failed: 'no_store' as const }
          },
          (e: unknown) => ({ failed: whyOf(e) }),
        )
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
    if (!source || !profile) throw new BrowserError('bad_request', 'Could not find that browser or profile.')
    return { source, profile }
  }

  private async alone<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new BrowserError('busy', 'An import is already running.')
    this.busy = true
    try {
      return await fn()
    } finally {
      this.busy = false
    }
  }
}
