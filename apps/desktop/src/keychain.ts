// The keychain the installed app seals secrets with. old-key.ts decides its name.
import { safeStorage } from 'electron'
import type { Cipher } from './login-store.js'
import { moveKeys, type Reseal } from './move-keys.js'
import { macOldKeys, oldNames, withOldKeys } from './old-key.js'

export function createKeychain(o: { mac: boolean; isolated: boolean }) {
  const stored: Cipher = {
    seal: (text) => safeStorage.encryptStringAsync(text),
    open: async (data) => (await safeStorage.decryptStringAsync(data)).result,
  }
  if (!o.mac) return { cipher: stored }
  // An isolated build does not open the old keys of the installed app either.
  const old = macOldKeys(oldNames(process.execPath, o.isolated), process.execPath)
  return {
    cipher: withOldKeys(stored, old),
    /** Removes the keys that older releases can open. If macOS asks for confirmation, this waits for the answer. */
    move: async (dir: string, cipher: Cipher, secrets: (reseal: Reseal) => Promise<void>) => {
      try {
        const done = await moveKeys({ dir, cipher, old, secrets })
        if (done !== 'none') console.log(`[pitter] keychain items: ${done}`)
      } catch {
        console.error('[pitter] could not move the keychain items, will retry on the next launch')
      }
    },
  }
}
