import { randomBytes, randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  agentPlaces,
  agentRoot,
  closeAgentSession,
  closeTerminal,
  createEmptyAgentSession,
  createWorktree,
  listOpenAgents,
  orcaFiles,
  orcaGit,
  readAgent,
  sendInput,
  sendToAgent,
  waitForAgent,
  type OrcaConnection,
} from '../src/index.js'
import { loadDevHost, prepareDevHome } from './dev-hosts.js'
import { raw } from './raw.js'
import { destroyScratchWorktrees, ensureScratchRepo, prepareScratchWorktree, WORKTREE_PREFIX } from './scratch.js'

// Assumptions pitter task relies on: creating a worktree and checking its record, setup scripts, reading long answers, closed chats.
const hostName = process.env.PITTER_CONFORMANCE_HOST
if (!hostName) throw new Error('Set the device name with PITTER_CONFORMANCE_HOST (for example macbook).')
const AGENT = process.env.PITTER_CONFORMANCE_AGENT ?? 'claude'

let conn: OrcaConnection
let repoId: string
let base: string
const sessions: string[] = []
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const newName = () => `${WORKTREE_PREFIX}${randomBytes(3).toString('hex')}`

beforeAll(async () => {
  prepareDevHome()
  conn = loadDevHost(hostName)
  base = (await prepareScratchWorktree(conn)).id
  repoId = (await ensureScratchRepo(conn)).id
})

afterAll(async () => {
  for (const id of sessions) await closeAgentSession(conn, id).catch(() => undefined)
  if (conn) await destroyScratchWorktrees(conn)
})

/** Commits an orca.yaml with a setup script to the test worktree. Does not touch the repository's main branch. */
async function commitSetup(): Promise<string> {
  const { terminal } = (await raw(conn, 'terminal.create', { worktree: `id:${base}`, title: 'krill-tasks' })) as {
    terminal: { handle: string; hostPlatform?: string }
  }
  try {
    await sleep(1500)
    const cmd =
      terminal.hostPlatform === 'win32'
        ? 'Set-Content -NoNewline -Path orca.yaml -Value "scripts:`n  setup: |`n    echo done > setup-ran.txt`n"\r'
        : "printf 'scripts:\\n  setup: |\\n    echo done > setup-ran.txt\\n' > orca.yaml\r"
    await sendInput(conn, terminal.handle, cmd, { id: 'krill-conformance', type: 'desktop' })
    for (let i = 0; i < 40 && !(await orcaGit.status(conn, base)).changes.length; i++) await sleep(500)
    await orcaGit.act(conn, base, { op: 'stage', paths: ['orca.yaml'] })
    await orcaGit.act(conn, base, { op: 'commit', message: 'krill: conformance setup' })
  } finally {
    await closeTerminal(conn, terminal.handle).catch(() => undefined)
  }
  return (await orcaGit.history(conn, base, { limit: 1, all: false })).commits[0]!.id
}

test('branches from the calling worktree commit; a repeat returns the created one', { timeout: 300_000 }, async () => {
  const commit = await commitSetup()
  const from = (await orcaGit.status(conn, base)).branch!
  const a = { repoId, name: newName(), baseBranch: from, requestId: randomUUID() }
  const made = await createWorktree(conn, { ...a, replay: false })
  expect(made.baseChanged).toBe(false)
  expect((await orcaGit.history(conn, made.id, { limit: 1, all: false })).commits[0]!.id).toBe(commit)
  expect((await orcaGit.status(conn, made.id)).branch).toBe(made.branch)
  expect((await createWorktree(conn, { ...a, replay: true })).id).toBe(made.id)

  const count = async () =>
    ((await raw(conn, 'worktree.list', { repo: `id:${repoId}` })) as { worktrees: unknown[] }).worktrees.length
  const before = await count()
  await expect(
    createWorktree(conn, { ...a, name: newName(), requestId: randomUUID(), replay: true }),
  ).rejects.toMatchObject({ code: 'retry_not_replayable' })
  expect(await count()).toBe(before)

  let ran = false
  for (let i = 0; i < 30 && !ran; i++) {
    ran = (await orcaFiles.list(conn, made.id, '')).some((f) => f.name === 'setup-ran.txt')
    if (!ran && made.setupSkipped) break
    if (!ran) await sleep(1000)
  }
  expect(ran).toBe(!made.setupSkipped)
})

test('reads a long answer to its last line, and a closed chat leaves the list', { timeout: 600_000 }, async () => {
  const requestId = randomUUID()
  const sessionId = `krill-${requestId}`
  await createEmptyAgentSession(conn, { sessionId, worktreeId: base, agent: AGENT })
  sessions.push(sessionId)
  const text =
    'Do not use any tools. Write the integers from 1 to 1500 in your reply, one per line, without skipping any. ' +
    'Then end the reply with this exact last line:\npitter: 끝냄'
  await sendToAgent(conn, { id: sessionId, text, requestId })
  let done = false
  for (let i = 0; i < 10 && !done; i++)
    done = (await waitForAgent(conn, { requestId, timeoutMs: 50_000 })).status === 'done'
  expect(done).toBe(true)
  const { entries } = await readAgent(conn, { id: sessionId, limit: 30 })
  const last = entries.filter((e) => e.kind === 'message' && e.role === 'assistant').at(-1)
  expect(last).toMatchObject({ kind: 'message', shortened: false })
  const answer = last?.kind === 'message' ? last.text : ''
  expect(answer.trimEnd().endsWith('pitter: 끝냄')).toBe(true)
  expect(answer).toContain('\n1499\n')

  expect(await agentPlaces(conn, sessionId)).toBeGreaterThan(0)
  await closeAgentSession(conn, sessionId)
  const open = async () => (await listOpenAgents(conn)).agents.some((a) => a.sessionId === sessionId)
  for (let i = 0; i < 20 && (await open()); i++) await sleep(500)
  expect(await open()).toBe(false)
  // agent.show can still answer for a closed chat, but it is open nowhere.
  expect(await agentPlaces(conn, sessionId)).toBe(0)
  const root = await agentRoot(conn, sessionId).catch((e: { code?: string }) => e.code)
  expect([sessionId, 'agent_unknown']).toContain(root)
})
