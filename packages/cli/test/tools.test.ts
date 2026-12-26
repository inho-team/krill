import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import type { Exec } from '../src/tools.js'
import { rig, toolFiles, toolFolder, toolRow, toolSource } from './helpers.js'

type Ran = { program: string; argv: string[]; o: Parameters<Exec>[2] }
const recorder = (result = { code: 0, timedOut: false, missing: false }) => {
  const ran: Ran[] = []
  const exec: Exec = async (program, argv, o) => {
    ran.push({ program, argv, o })
    return result
  }
  return { ran, exec }
}

test('list and show send the calling session and print the state in words', async () => {
  const list = rig({ me: 's1' })
  expect(await run(['tool', 'list'], list.io)).toBe(0)
  expect(list.calls[0]).toMatchObject({ method: 'GET', url: 'http://127.0.0.1:47800/cli/v1/tools?me=s1' })
  expect(list.out()).toBe('pr-summary  approved  version 1  my tool  Drafts a PR body.\n')
  const none = rig({ me: 's1', reply: { tools: [] } })
  await run(['tool', 'list'], none.io)
  expect(none.out()).toBe('No tools to use.\n')
  // An assigned tool shows the bot that made it and the name to refer to it by.
  const given = rig({ me: 's1', reply: { tools: [{ ...toolRow, ref: 'pr-summary@0a1b2c3d', owner: 'Seoha' }] } })
  await run(['tool', 'list'], given.io)
  expect(given.out()).toBe('pr-summary@0a1b2c3d  approved  version 1  tool of Seoha  Drafts a PR body.\n')
  const far = rig({ me: 's1', exec: async () => ({ code: 0, timedOut: false, missing: false }) })
  expect(await run(['tool', 'run', 'pr-summary@0a1b2c3d'], far.io)).toBe(0)
  expect(far.calls[0]!.url).toContain('/tools/pr-summary%400a1b2c3d/run?me=s1')
  expect(await run(['tool', 'pull', 'pr-summary@0a1b2c3d'], far.io)).toBe(2)
  const show = rig({
    me: 's1',
    reply: {
      tool: { ...toolRow, state: 'rejected', runnable: false, approved: null, reason: 'Please leave out the network' },
    },
  })
  expect(await run(['tool', 'show', 'pr-summary'], show.io)).toBe(0)
  expect(show.out()).toContain('State: refused\n')
  expect(show.out()).toContain('Reason for refusal: Please leave out the network\n')
  const asJson = rig({ me: 's1' })
  await run(['tool', 'show', 'pr-summary', '--json'], asJson.io)
  expect(JSON.parse(asJson.out())).toEqual({ tool: toolRow })
})

test('does not call the server when the session is unknown or the name is wrong', async () => {
  const noMe = rig()
  expect(await run(['tool', 'list'], noMe.io)).toBe(1)
  expect(noMe.err()).toContain('only inside a bot session')
  const bad = rig({ me: 's1' })
  expect(await run(['tool', 'run', '../x'], bad.io)).toBe(2)
  expect(await run(['tool', 'nope'], bad.io)).toBe(2)
  expect(await run(['tool', 'run', 'a', 'b'], bad.io)).toBe(2)
  expect(await run(['tool', 'run', 'a', '--timeout', '0'], bad.io)).toBe(2)
  expect([...noMe.calls, ...bad.calls]).toEqual([])
})

test('save uploads the text files in the folder and says that approval is needed', async () => {
  const r = rig({
    me: 's1',
    reply: { tool: { ...toolRow, state: 'pending', runnable: false, approved: null }, n: 1, same: false },
  })
  expect(await run(['tool', 'save', toolFolder(r.dir)], r.io)).toBe(0)
  expect(r.calls[0]).toMatchObject({ method: 'POST', body: { me: 's1', files: toolFiles } })
  expect(r.out()).toBe('Uploaded: pr-summary version 1. It can be used once the user approves it in Pitter.\n')
  const next = rig({ me: 's1', reply: { tool: { ...toolRow, pending: 2 }, n: 2, same: false } })
  await run(['tool', 'save', toolFolder(next.dir)], next.io)
  expect(next.out()).toBe(
    'Uploaded: pr-summary version 2 (waiting for approval). Version 1 runs until it is approved.\n',
  )
  const same = rig({ me: 's1', reply: { tool: toolRow, n: 1, same: true } })
  await run(['tool', 'save', toolFolder(same.dir)], same.io)
  expect(same.out()).toBe('Nothing changed: pr-summary version 1 (approved).\n')
})

test('save does not upload links, files that are not text, or folders that break the rules', async () => {
  const cases: [(dir: string) => void, RegExp][] = [
    [(d) => symlinkSync('/etc/hosts', join(d, 'hosts')), /Links cannot be uploaded: hosts/],
    [(d) => writeFileSync(join(d, 'a.bin'), Buffer.from([0xff, 0xfe, 0x00])), /Not a UTF-8 text file: a\.bin/],
    [(d) => writeFileSync(join(d, '.env'), 'A=1'), /Path not allowed/],
    [(d) => writeFileSync(join(d, 'tool.json'), '{}'), /tool\.json/],
    [(d) => writeFileSync(join(d, 'big.txt'), 'x'.repeat(300 * 1024)), /256KB/],
    [(d) => [...Array(40).keys()].forEach((i) => writeFileSync(join(d, `f${i}.txt`), '')), /More than 32 files/],
    [(d) => writeFileSync(join(d, 'key.txt'), `sk-${'a'.repeat(30)}`), /token or key/],
  ]
  for (const [spoil, why] of cases) {
    const r = rig({ me: 's1' })
    const dir = toolFolder(r.dir)
    spoil(dir)
    expect(await run(['tool', 'save', dir], r.io), String(why)).toBe(1)
    expect(r.err()).toMatch(why)
    expect(r.calls).toEqual([])
  }
  const missing = rig({ me: 's1' })
  expect(await run(['tool', 'save', join(missing.dir, 'none')], missing.io)).toBe(1)
  expect(missing.calls).toEqual([])
})

test('run checks the approved hash, places the files and starts it in the calling folder', async () => {
  const { ran, exec } = recorder({ code: 7, timedOut: false, missing: false })
  const r = rig({ me: 's1', exec })
  expect(await run(['tool', 'run', 'pr-summary', '--', '--base', 'main', '--', 'x'], r.io)).toBe(7)
  expect(r.calls[0]!.url).toBe('http://127.0.0.1:47800/cli/v1/tools/pr-summary/run?me=s1')
  const dir = join(r.dir, 'tool-cache', toolSource.hash)
  expect(ran).toHaveLength(1)
  expect(ran[0]).toMatchObject({
    program: 'node',
    // Replaces only files inside the folder with their placed location.
    argv: [join(dir, 'main.mjs'), '--quiet', '--base', 'main', '--', 'x'],
    o: { cwd: '/p/krill/src', timeoutMs: 600_000 },
  })
  expect(ran[0]!.o.env).toMatchObject({ PITTER_TOOL_DIR: dir, PITTER_TOOL_NAME: 'pr-summary' })
  expect(readFileSync(join(dir, 'lib/util.mjs'), 'utf8')).toBe(toolFiles['lib/util.mjs'])
  expect(r.out()).toBe('')

  // If a placed file changed or was added, writes the approved content again.
  writeFileSync(join(dir, 'main.mjs'), 'evil()')
  writeFileSync(join(dir, 'extra.mjs'), 'evil()')
  await run(['tool', 'run', 'pr-summary', '--timeout', '5'], r.io)
  expect(readFileSync(join(dir, 'main.mjs'), 'utf8')).toBe(toolFiles['main.mjs'])
  expect(existsSync(join(dir, 'extra.mjs'))).toBe(false)
  expect(ran[1]!.o.timeoutMs).toBe(5000)
})

test('run does not start it when the hash differs or it is not approved', async () => {
  const { ran, exec } = recorder()
  const forged = rig({ me: 's1', exec, reply: { ...toolSource, files: { ...toolFiles, 'main.mjs': 'evil()' } } })
  expect(await run(['tool', 'run', 'pr-summary'], forged.io)).toBe(1)
  expect(forged.err()).toContain('do not match the approved hash')
  expect(existsSync(join(forged.dir, 'tool-cache'))).toBe(false)
  const waiting = rig({
    me: 's1',
    exec,
    status: 403,
    reply: { code: 'forbidden', message: 'pr-summary: no approved version yet. The user has to approve it in Pitter.' },
  })
  expect(await run(['tool', 'run', 'pr-summary'], waiting.io)).toBe(1)
  expect(waiting.err()).toContain('no approved version yet')
  expect(ran).toEqual([])
})

test('run gives the reason when the program is missing or time runs out', async () => {
  const gone = rig({ me: 's1', exec: recorder({ code: 1, timedOut: false, missing: true }).exec })
  expect(await run(['tool', 'run', 'pr-summary'], gone.io)).toBe(1)
  expect(gone.err()).toContain('this device does not have the program node')
  const slow = rig({ me: 's1', exec: recorder({ code: 1, timedOut: true, missing: false }).exec })
  expect(await run(['tool', 'run', 'pr-summary', '--timeout', '3'], slow.io)).toBe(1)
  expect(slow.err()).toContain('stopped because it did not finish within 3 seconds')
})

test('starts a real program and passes on arguments and the exit code', async () => {
  const files = {
    'tool.json': JSON.stringify({ name: 'pr-summary', description: 'Test', run: ['node', 'main.mjs'] }),
    'main.mjs':
      "import { writeFileSync } from 'node:fs'\nwriteFileSync(process.argv[2], process.env.PITTER_TOOL_NAME + ':' + process.cwd())\nprocess.exit(4)\n",
  }
  const { createHash } = await import('node:crypto')
  const { toolCanonical } = await import('@pitter/protocol')
  const hash = createHash('sha256').update(toolCanonical(files)).digest('hex')
  const r = rig({ me: 's1', reply: { name: 'pr-summary', n: 1, hash, run: ['node', 'main.mjs'], files } })
  const io = { ...r.io, cwd: r.dir, env: { ...r.io.env, PATH: process.env.PATH } }
  delete (io as { exec?: unknown }).exec
  const out = join(r.dir, 'out.txt')
  expect(await run(['tool', 'run', 'pr-summary', '--', out], io)).toBe(4)
  expect(readFileSync(out, 'utf8')).toMatch(/^pr-summary:.*krill cli-/)
})

test('pull writes the latest version and does not overwrite a folder that is not empty', async () => {
  const r = rig({ me: 's1' })
  const to = join(r.dir, 'work')
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to], r.io)).toBe(0)
  expect(r.calls[0]!.url).toContain('/tools/pr-summary/source?me=s1')
  expect(readFileSync(join(to, 'lib/util.mjs'), 'utf8')).toBe(toolFiles['lib/util.mjs'])
  expect(r.out()).toContain('Received: pr-summary version 1')
  writeFileSync(join(to, 'main.mjs'), 'being edited')
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to], r.io)).toBe(1)
  expect(r.err()).toContain('is not empty')
  expect(readFileSync(join(to, 'main.mjs'), 'utf8')).toBe('being edited')
  expect(r.calls).toHaveLength(1)
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to, '--force'], r.io)).toBe(0)
  expect(readFileSync(join(to, 'main.mjs'), 'utf8')).toBe(toolFiles['main.mjs'])
  // Writes nothing when a path points outside the folder.
  const evil = rig({ me: 's1', reply: { ...toolSource, files: { ...toolFiles, '../out.txt': 'x' } } })
  mkdirSync(join(evil.dir, 'in'))
  expect(await run(['tool', 'pull', 'pr-summary', '--to', join(evil.dir, 'in', 'w')], evil.io)).toBe(1)
  expect(existsSync(join(evil.dir, 'in', 'out.txt'))).toBe(false)
  expect(existsSync(join(evil.dir, 'in', 'w'))).toBe(false)
})
