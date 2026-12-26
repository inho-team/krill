// Reseals everything locked with an old key and then deletes the old keys. Runs on every launch and does nothing without old keys.
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Cipher } from './login-store.js'
import { isNew, OldKeyError, openOldest, type OldKeys } from './old-key.js'

/** Returns the data sealed with the new key, or undefined if there is nothing to change. */
export type Reseal = (data: Buffer) => Promise<Buffer | undefined>

/** Each profile and device has its own file. Matching by name also finds the ones not opened in this run. */
const SEALED = /^(browser-(login|passwords)(-.+)?|google-calendar\.enc)$/
const NOT_SEALED = /\.(json|next|moving)$|\.broken-\d+$/

export async function moveKeys(o: {
  dir: string
  cipher: Cipher
  old: OldKeys
  /** Reseals the connection secrets one by one. */
  secrets(reseal: Reseal): Promise<void>
}): Promise<'none' | 'moved' | 'later'> {
  const names = await o.old.left()
  if (!names.length) return 'none'
  let blocked = false
  const reseal =
    (jsonOnly: boolean): Reseal =>
    async (data) => {
      if (isNew(data)) return undefined
      let opened: { text: string; json: boolean }
      try {
        opened = await openOldest(o.old, data)
      } catch (e) {
        // The key opened but the data did not, so it was already broken. Leave it as it is.
        if (!(e instanceof OldKeyError && e.sure)) blocked = true
        return undefined
      }
      if (jsonOnly && !opened.json) return undefined
      const sealed = await o.cipher.seal(opened.text)
      if ((await o.cipher.open(sealed)) !== opened.text)
        throw new Error('data sealed with the new key opened differently')
      return sealed
    }

  for (const e of readdirSync(o.dir, { withFileTypes: true })) {
    if (!e.isFile() || !SEALED.test(e.name) || NOT_SEALED.test(e.name)) continue
    const file = join(o.dir, e.name)
    const before = read(file)
    if (!before) continue
    const sealed = await reseal(true)(before)
    if (sealed) replace(file, before, sealed)
  }
  await o.secrets(reseal(false))
  if (blocked) return 'later'
  // Nothing new is sealed with an old key meanwhile, because saving always uses the new one.
  for (const name of names) await o.old.remove(name)
  return 'moved'
}

/** Keeps whatever the app saved or deleted since the read. Synchronous, so nothing runs between the check and the rename. */
function replace(file: string, before: Buffer, sealed: Buffer): void {
  const next = `${file}.moving`
  writeFileSync(next, sealed, { mode: 0o600 })
  if (read(file)?.equals(before)) renameSync(next, file)
  else rmSync(next, { force: true })
}

/** Undefined if the file is gone. */
function read(file: string): Buffer | undefined {
  try {
    return readFileSync(file)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw e
  }
}
