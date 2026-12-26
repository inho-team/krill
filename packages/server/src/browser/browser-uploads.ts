import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BrowserSnapshot } from '@pitter/protocol'
import type { BrowserService } from './browser.js'

/**
 * 폰에서 페이지에 올린 파일. 페이지는 나중에(보내기를 누를 때) 읽으므로 그 페이지가 닫힐 때까지 둔다.
 * 앱이 꺼지며 남은 것은 다음에 켤 때 지운다.
 */
export class BrowserUploads {
  private readonly pages = new Map<string, string[]>()

  constructor(
    browser: BrowserService,
    private readonly dir: string,
    /** 맡아 둔 파일을 꺼낸다. 이름은 이미 안전하게 다듬은 것이다. */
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

  /** 파일을 이 컴퓨터에 두고 경로를 준다. 이름이 같은 파일도 섞이지 않게 하나씩 따로 둔다. */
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
