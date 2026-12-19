import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CliTicket } from '@krill/protocol'
import type { Io } from '../src/run.js'

export const TOKEN = 'cli-secret-token'
export const ticket: CliTicket = {
  key: 'KRL-12',
  title: '로그인 고치기',
  body: '본문 첫 줄\n둘째 줄',
  tag: 'GUI',
  status: 'review',
  assignee: '서하',
  link: 'PR #52',
  updatedAt: 1,
}
export type Call = { method: string; url: string; auth: string | null; body: unknown }

/** 임시 데이터 폴더와 가짜 서버로 명령을 돌린다. reply가 오류면 fetch가 던진다. */
export function rig(opts: { reply?: unknown; status?: number; fail?: Error; noFile?: boolean; stdin?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'krill cli-'))
  if (!opts.noFile)
    writeFileSync(join(dir, 'cli.json'), JSON.stringify({ v: 1, url: 'http://127.0.0.1:47800', token: TOKEN }))
  const calls: Call[] = []
  let out = ''
  let err = ''
  const io: Io = {
    out: (s) => void (out += s),
    err: (s) => void (err += s),
    env: { KRILL_USER_DATA: dir },
    home: '/nonexistent',
    stdin: async () => opts.stdin ?? '',
    fetch: async (input, init) => {
      if (opts.fail) throw opts.fail
      calls.push({
        method: init?.method ?? 'GET',
        url: String(input),
        auth: new Headers(init?.headers).get('authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      const reply =
        opts.reply ?? (/\/tickets(\?|$)/.test(String(input)) && !init?.body ? { tickets: [ticket] } : { ticket })
      return new Response(typeof reply === 'string' ? reply : JSON.stringify(reply), { status: opts.status ?? 200 })
    },
  }
  return { dir, io, calls, out: () => out, err: () => err }
}

/** fetch가 던지는 모양(원인은 cause에 있다). */
export const netError = (code: string) =>
  new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
