// Opens data sealed with the keychain item of an old name. Older releases can open that item too, so it is deleted after the move.
// Design: docs/superpowers/specs/2026-12-26-pitter-keychain-item-design.md
import { execFile, spawn } from 'node:child_process'
import { basename } from 'node:path'
import type { Cipher } from './login-store.js'

/** Starting the app with an old name in this variable opens one file without a window and exits. */
export const OPEN_OLD = 'PITTER_OPEN_OLD'
/** Exit code when the key opened but the data did not: sealed with another key, or broken. */
export const NOT_THIS_KEY = 2

/**
 * The app name that picks the keychain item. It is never shown on screen.
 * The number equals PitterKeyGeneration in Info.plist. Raise both to move to an item that older releases cannot open.
 * An installed app started in isolation uses its own test name.
 */
export const keyName = (exec: string, isolated: boolean) => (isolated ? `${basename(exec)} Test 2` : 'Pitter 2')
/** Old names, latest first. */
export const oldNames = (exec: string, isolated: boolean) =>
  isolated ? [`${basename(exec)} Test`, `${basename(exec)} Test-old`] : ['Pitter', 'krill']

/** Anyone can start the app with this variable, and this path has no user check, so it never opens the current key. */
export const isOldName = (name: string, exec: string) =>
  oldNames(exec, false).includes(name) || oldNames(exec, true).includes(name)

/** An old key did not open the data. If sure, the key itself opened, so trying again gives the same result. */
export class OldKeyError extends Error {
  constructor(readonly sure: boolean) {
    super('could not open with an old key')
  }
}
export type OldKeys = {
  /** Names of the old items that still exist. */
  left(): Promise<string[]>
  open(name: string, data: Buffer): Promise<string>
  remove(name: string): Promise<void>
}

/** Marks data sealed with the new key, so the key never has to be guessed. */
const MARK = Buffer.from('pitter-key-2:')
export const isNew = (data: Buffer) => data.subarray(0, MARK.length).equals(MARK)

const isJson = (text: string) => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** Opens with the old keys. A wrong key rarely yields garbage text, so a key that yields JSON is trusted first. */
export async function openOldest(old: OldKeys, data: Buffer): Promise<{ text: string; json: boolean }> {
  let plain: string | undefined
  let sure = true
  for (const name of await old.left()) {
    try {
      const text = await old.open(name, data)
      if (isJson(text)) return { text, json: true }
      plain ??= text
    } catch (e) {
      if (!(e instanceof OldKeyError && e.sure)) sure = false
    }
  }
  // If the user did not allow one of the keys, there is no telling whether this text is right.
  if (plain === undefined || !sure) throw new OldKeyError(sure)
  return { text: plain, json: false }
}

/** Seals with the new key. Data without the mark is opened with the old keys. */
export function withOldKeys(cipher: Cipher, old: OldKeys): Cipher {
  return {
    seal: async (text) => Buffer.concat([MARK, await cipher.seal(text)]),
    open: async (data) => (isNew(data) ? cipher.open(data.subarray(MARK.length)) : (await openOldest(old, data)).text),
  }
}

const item = (name: string) => ['-s', `${name} Safe Storage`]
const security = (args: string[]) =>
  new Promise<number>((ok) => {
    execFile('/usr/bin/security', args, (e) => ok(e ? (typeof e.code === 'number' ? e.code : -1) : 0))
  })
/** Exit code of `security` when there is no such item. */
const NO_ITEM = 44

/** Old items in the keychain of this Mac. Looking for an item does not read its value, so macOS does not ask. */
export function macOldKeys(names: string[], exec: string): OldKeys {
  return {
    left: async () => {
      const found = await Promise.all(names.map((n) => security(['find-generic-password', ...item(n)])))
      // Only a definite "not found" counts as gone. A locked keychain counts as present.
      return names.filter((_, i) => found[i] !== NO_ITEM)
    },
    open: (name, data) => openWith(name, exec)(data),
    remove: async (name) => {
      const code = await security(['delete-generic-password', ...item(name)])
      if (code !== 0 && code !== NO_ITEM) throw new Error('could not delete the old keychain item')
    },
  }
}

/** Starts the same app once under an old name. No time limit, because macOS may ask the user for confirmation. */
export function openWith(name: string, exec: string, args: string[] = []): (data: Buffer) => Promise<string> {
  return (data) =>
    new Promise((ok, fail) => {
      const c = spawn(exec, args, { env: { ...process.env, [OPEN_OLD]: name }, stdio: ['pipe', 'pipe', 'ignore'] })
      const out: Buffer[] = []
      c.stdout.on('data', (d: Buffer) => out.push(d))
      c.once('error', () => fail(new OldKeyError(false)))
      c.once('close', (code) =>
        code === 0 ? ok(Buffer.concat(out).toString()) : fail(new OldKeyError(code === NOT_THIS_KEY)),
      )
      // Writing fails if the process ends first. The exit code tells the result.
      c.stdin.on('error', () => undefined)
      c.stdin.end(data)
    })
}
