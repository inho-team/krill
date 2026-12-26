// Live check of bots and workers. Uses only a server with a temporary dataDir, a temporary bot folder, and the scratch repository.
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChannelSnapshot, TeamsSnapshot } from '@pitter/protocol'
import { closeAgentSession } from '../../orca-client/src/index.js'
import { loadDevHost, prepareDevHome } from '../../orca-client/conformance/dev-hosts.js'
import { raw } from '../../orca-client/conformance/raw.js'
import {
  destroyScratchWorktrees,
  ensureScratchRepo,
  prepareScratchWorktree,
} from '../../orca-client/conformance/scratch.js'
import { BotHomes } from '../src/channels/bot-home.js'
import { startPitterServer } from '../src/index.js'
import { realOrcaDeps } from '../src/orca/orca-deps.js'

const MODEL = process.env.BOT_CHECK_MODEL ?? 'claude-haiku-5-5'
const dataDir = mkdtempSync(join(tmpdir(), 'pitter-bot-'))
const botsDir = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-bots-')))
const token = randomBytes(16).toString('hex')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
prepareDevHome()
const conn = loadDevHost('macbook')
const deps = {
  ...realOrcaDeps(),
  localPairingCode: async () => 'dev-host',
  pairFromCode: (async () => ({ connection: conn })) as never,
}
const repo = await ensureScratchRepo(conn)
// Pitter does not show hidden repositories, so show this one only during the check.
await raw(conn, 'repo.setHidden', { repo: `id:${repo.id}`, hidden: false })
const wt = await prepareScratchWorktree(conn)
const server = await startPitterServer({ dataDir, botsDir, sessionToken: token, port: 0, cliPort: 0, orca: deps })
const api = async <T>(path: string, body?: unknown): Promise<T> => {
  const r = await fetch(`${server.url}/api/v1${path}`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  })
  if (!r.ok) throw new Error(`${path}: ${r.status} ${(await r.text()).slice(0, 200)}`)
  return (await r.json()) as T
}
const mask = (s: string) => s.replaceAll(wt.id, '<scratch worktree>').replace(/\/Users\/[^/\s"]+/g, '~')
const results: boolean[] = []
const check = (what: string, ok: boolean) => {
  results.push(ok)
  console.log(`${ok ? 'pass' : 'FAIL'}: ${what}`)
}
let snap: ChannelSnapshot | undefined
try {
  const host = await api<{ id: string }>('/hosts/local', { name: 'mac' })
  for (let i = 0; i < 40; i++) {
    const list = await api<{ id: string; state: string }[]>('/hosts')
    if (list.find((h) => h.id === host.id)?.state === 'connected') break
    await sleep(500)
  }
  const { members } = await api<TeamsSnapshot>('/members', { name: 'TestBot', engine: 'claude', model: MODEL })
  const bot = members.find((m) => m.name === 'TestBot')!
  // Make the pitter command the bot runs attach to this server, not to the installed app.
  const local = { id: 'x', isLocal: true, state: 'connected' }
  await new BotHomes({
    dir: botsDir,
    hosts: { connection: () => ({}), summaries: () => [local] } as never,
    deps: { botFolder: async () => 'x' },
  }).open(bot)
  const settings = join(botsDir, bot.id, '.claude', 'settings.json')
  const env = { PITTER_USER_DATA: dataDir }
  writeFileSync(settings, JSON.stringify({ ...JSON.parse(readFileSync(settings, 'utf8')), env }))
  await api('/channels', { kind: 'profile', memberId: bot.id, effort: '', limit: 3, access: 'accept-edits' })
  await api('/channels', {
    kind: 'post',
    id: randomUUID(),
    roomId: 'dm:' + bot.id,
    text: 'Create hello.txt with the single line PITTER-OK. Do not commit, and have the worker use only its file writing tool, no shell commands.',
    dmRef: { hostId: host.id, worktreeId: wt.id },
  })
  let last = ''
  const until = Date.now() + 120_000
  while (Date.now() < until) {
    snap = await api<ChannelSnapshot>('/channels')
    const [run] = snap.runs
    const line = `${run?.state} ${run?.phase ?? '-'} ${(run?.workers ?? []).map((w) => w.state + (w.asks ? '(asks)' : '')).join()}`
    if (line !== last) console.log(`[${new Date().toISOString().slice(14, 19)}] ${(last = line)} ${run?.reason ?? ''}`)
    if (run && ['done', 'failed', 'unknown', 'waiting'].includes(run.state)) break
    await sleep(500)
  }
  for (const m of snap!.messages) console.log(`--- ${m.name || 'user'}: ${mask(m.text)}`)
  const [run] = snap!.runs
  const file = join(wt.path, 'hello.txt')
  check('the bot chat opens in the bot folder', snap!.sessions[0]?.home === true)
  check('the bot hands the work to a worker', run?.workers?.length === 1 && run.workers[0]!.worktreeId === wt.id)
  check('the worker creates the file', existsSync(file) && readFileSync(file, 'utf8').trim() === 'PITTER-OK')
  check(
    'the bot posts its checked answer in the thread and finishes',
    run?.state === 'done' && snap!.messages.length >= 3,
  )
  if (run?.state !== 'done' && snap!.sessions[0]) {
    const { entries } = await deps.readAgent(conn, { id: snap!.sessions[0].sessionId, limit: 30 })
    console.log(mask(JSON.stringify(entries.slice(1), null, 1)).slice(-5000))
  }
} finally {
  const ids = [...(snap?.sessions ?? []), ...(snap?.runs.flatMap((r) => r.workers ?? []) ?? [])].map((s) => s.sessionId)
  for (const id of ids) await closeAgentSession(conn, id).catch(() => undefined)
  await server.close().catch(() => undefined)
  const { repos } = (await raw(conn, 'repo.list', {})) as { repos: { id: string; path: string }[] }
  // Remove only the temporary bot folder this run created from the list.
  for (const r of repos.filter((x) => x.path.startsWith(botsDir + '/'))) {
    console.log('removing the test bot folder from the orca list')
    await raw(conn, 'repo.rm', { repo: `id:${r.id}` }).catch((e) => console.log(`failed: ${(e as Error).message}`))
  }
  await destroyScratchWorktrees(conn).catch((e) => console.log(`cleanup failed: ${(e as Error).message}`))
  await raw(conn, 'repo.setHidden', { repo: `id:${repo.id}`, hidden: true })
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(botsDir, { recursive: true, force: true })
}
console.log(`\nresult: ${results.filter(Boolean).length}/${results.length} passed`)
process.exit(results.length === 4 && results.every(Boolean) ? 0 : 1)
