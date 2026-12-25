import { onTestFinished } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/storage/store.js'
export function tempStore() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-wf-'))
  const store = openStore(dir)
  onTestFinished(() => {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return store
}
