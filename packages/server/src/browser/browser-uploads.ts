import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BrowserSnapshot } from '@pitter/protocol'
import type { BrowserService } from './browser.js'

/**
 * Files uploaded to a page from a phone. The page reads them later (when submit is pressed), so they are kept until the page closes.
 * Files left when the app quits are deleted at the next start.
 */
export class BrowserUploads {
  private readonly pages = new Map<string, string[]>()

  constructor(
    browser: BrowserService,
    private readonly dir: string,
    /** Takes out a held file. The name has already been made safe. */
    private readonly take: (ids: string[]) => { name: string; bytes: Uint8Array }[],
  ) {
    rmSync(dir, { recursive: true, force: true })
    browser.on('pages', (s: BrowserSnapshot) => {
      if (!this.pages.size) return
      const open = new Set([...s.pages, ...s.spaces.flatMap((x) => x.pages)].map((p) => p.id))
      for (const [id, dirs] of this.pages) {
        if (open.has(id)) continue
        this.pages.delete(id)
        for (const d of dirs) void rm(d, { recursive: true, force: true }).catch(() => {})
      }
    })
  }

  /** Places a file on this computer and gives its path. Each is kept separately so that files with the same name do not mix. */
  async put(pageId: string, ids: string[]): Promise<string[]> {
    const files = this.take(ids)
    const at = join(this.dir, randomUUID())
    this.pages.set(pageId, [...(this.pages.get(pageId) ?? []), at])
    return Promise.all(
      files.map(async ({ name, bytes }, i) => {
        const dir = join(at, String(i))
        await mkdir(dir, { recursive: true, mode: 0o700 })
        const path = join(dir, name)
        await writeFile(path, bytes, { mode: 0o600 })
        return path
      }),
    )
  }
}
