// Opens one file from stdin with the keychain item of an old name, writes it to stdout, and exits (started by old-key.ts).
import { app, safeStorage } from 'electron'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isOldName, macOldKeys, NOT_THIS_KEY } from './old-key.js'

export async function openOld(name: string): Promise<void> {
  if (!isOldName(name, process.execPath)) return app.exit(1)
  // Do not open the data folder of the running app as well.
  const dir = mkdtempSync(join(tmpdir(), 'pitter-old-key-'))
  app.setName(name)
  app.setPath('userData', dir)
  app.dock?.hide()
  void app.whenReady().then(async () => {
    let code = 1
    try {
      const chunks: Buffer[] = []
      for await (const c of process.stdin) chunks.push(c as Buffer)
      // Electron creates a missing item when it opens one. Do not bring a deleted item back.
      if ((await macOldKeys([name], process.execPath).left()).length) {
        // Tells "could not open the key" apart from "the data does not fit this key".
        await safeStorage.encryptStringAsync('x')
        code = NOT_THIS_KEY
        const { result } = await safeStorage.decryptStringAsync(Buffer.concat(chunks))
        await new Promise<void>((ok, fail) => process.stdout.write(result, (e) => (e ? fail(e) : ok())))
        code = 0
      }
    } catch {
      // The caller learns it from the exit code. The content is not logged.
    }
    rmSync(dir, { recursive: true, force: true })
    app.exit(code)
  })
}
