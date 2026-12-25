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
 * 등록한 Pitter 서버. 토큰과 코드는 해시만 저장한다.
 * `pair`·`revoke` 명령은 따로 뜬 프로세스라서, 켜져 있는 데몬과 파일로 주고받는다.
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

  /** 일회용 코드. 앞서 만든 코드는 못 쓰게 된다. */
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

  /** 다른 프로세스가 해제했을 수 있어 늘 파일을 본다. */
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
    // 빈 값으로 여기면 다음 저장 때 등록 정보를 지운다.
    throw new Error(`${path.split(/[\\/]/).at(-1)}을 읽지 못했다. 파일이 깨졌다`)
  }
}

export function save(path: string, value: unknown): void {
  writeFileSync(`${path}.tmp`, JSON.stringify(value), { mode: 0o600 })
  replaceFile(`${path}.tmp`, path)
}

const BUSY = ['EPERM', 'EACCES', 'EBUSY']

/**
 * 파일을 바꿔 쓴다. Windows는 데몬과 명령 가운데 한쪽이 파일을 읽는 동안 이름 바꾸기를 거절한다.
 * 읽기는 곧 끝나므로 1초까지 다시 해 본다.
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
