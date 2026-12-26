import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { existsSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as z from 'zod'
import { readIfExists } from './session-log.js'

const CODE_TTL_MS = 10 * 60_000
const MAX_WRONG = 5

const ClientList = z.array(z.object({ id: z.string(), tokenHash: z.string(), createdAt: z.string() }))
const Code = z.object({ hash: z.string(), expiresAt: z.number(), wrong: z.number() })

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex')
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * Registered Pitter servers. Tokens and codes are stored only as hashes.
 * The `pair` and `revoke` commands run in separate processes, so they talk to the running daemon through files.
 */
export class Clients {
  private readonly file: string
  private readonly codeFile: string

  constructor(
    dir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.file = join(dir, 'clients.json')
    this.codeFile = join(dir, 'code.json')
  }

  /** One-time code. Any code made earlier stops working. */
  createCode(): string {
    const code = randomBytes(16).toString('base64url')
    save(this.codeFile, { hash: hash(code), expiresAt: this.now() + CODE_TTL_MS, wrong: 0 })
    return code
  }

  claim(secret: string): { id: string; token: string } | undefined {
    const code = read(this.codeFile, Code)
    if (!code) return undefined
    if (code.expiresAt < this.now()) return void unlinkSync(this.codeFile)
    if (!same(code.hash, hash(secret))) {
      if (code.wrong + 1 >= MAX_WRONG) unlinkSync(this.codeFile)
      else save(this.codeFile, { ...code, wrong: code.wrong + 1 })
      return undefined
    }
    const token = randomBytes(32).toString('base64url')
    const id = randomUUID()
    const clients = this.read()
    unlinkSync(this.codeFile)
    save(this.file, [...clients, { id, tokenHash: hash(token), createdAt: new Date(this.now()).toISOString() }])
    return { id, token }
  }

  /** Another process may have revoked it, so always look at the file. */
  verify(token: string | undefined): string | undefined {
    if (!token) return undefined
    const given = hash(token)
    return this.read().find((c) => same(c.tokenHash, given))?.id
  }

  has(id: string): boolean {
    return this.read().some((c) => c.id === id)
  }

  list(): { id: string; createdAt: string }[] {
    return this.read().map(({ id, createdAt }) => ({ id, createdAt }))
  }

  revoke(id: string): boolean {
    const clients = this.read()
    const left = clients.filter((c) => c.id !== id)
    if (left.length === clients.length) return false
    save(this.file, left)
    return true
  }

  private read() {
    return existsSync(this.file) ? read(this.file, ClientList)! : []
  }
}

export function read<T>(path: string, shape: z.ZodType<T>): T | undefined {
  const raw = readIfExists(path)
  if (!raw) return undefined
  try {
    return shape.parse(JSON.parse(raw.toString('utf8')))
  } catch {
    // Treating it as empty would erase the registrations on the next save.
    throw new Error(`Could not read ${path.split(/[\\/]/).at(-1)}. The file is corrupt`)
  }
}

export function save(path: string, value: unknown): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(value), { mode: 0o600 })
  replaceFile(`${path}.tmp`, path)
}

const BUSY = ['EPERM', 'EACCES', 'EBUSY']

/**
 * Replaces the file. Windows refuses the rename while either the daemon or a command is reading the file.
 * Reads finish quickly, so retry for up to 1 second.
 */
export function replaceFile(from: string, to: string, rename: typeof renameSync = renameSync): void {
  for (let left = 50; ; left--) {
    try {
      return rename(from, to)
    } catch (e) {
      if (left === 0 || !BUSY.includes((e as NodeJS.ErrnoException).code ?? '')) throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
    }
  }
}
