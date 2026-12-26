/**
 * Checks for PCs that cannot run vitest (Windows that blocks unsigned executables). The result is one line of JSON per gate.
 *   windows-check.mjs [gate,gate…]
 * The same folder must contain driver.mjs and bin/ (host, conpty/). scripts/pack-check.mjs makes the bundle.
 */
import { copyFileSync, mkdirSync, readFileSync, writeSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  cleanup,
  ENTER,
  isAlive,
  printLine,
  sleep,
  spawnDriver,
  testDir,
  waitFor,
  win,
  type Driver,
} from './helpers.js'
import { descendants, processes } from './processes.js'
import { count, counter, flood, letItRun, numbers, whileAway } from './scenario.js'

type Detail = Record<string, unknown>
type Gate = (dir: string) => Promise<{ pass: boolean; detail: Detail }>

const here = dirname(fileURLToPath(import.meta.url))
const filesIn = (root: string) => ({
  script: join(root, 'driver.mjs'),
  binary: join(root, 'bin', win ? 'orca-terminal-host.exe' : 'orca-terminal-host'),
  ...(win ? { conptyDllPath: join(root, 'bin/conpty/conpty.dll') } : {}),
})
const start = (dir: string, root = here) => spawnDriver(dir, filesIn(root))

const until = (check: () => Promise<boolean>, ms?: number) =>
  waitFor(async () => {
    if (!(await check())) throw new Error('not yet')
  }, ms).then(
    () => true,
    () => false,
  )
const shows = (d: Driver, id: string, text: string) => until(async () => (await d.text(id)).includes(text))
async function works(d: Driver, id: string): Promise<boolean> {
  await d.write(id, printLine('back', '-42'))
  return shows(d, id, 'back-42')
}
const consecutive = (list: number[]) => list.every((n, i) => n === list[0]! + i)

/** Runs commands while the daemon is killed, then reattaches. */
async function away(dir: string, command: string, then = '') {
  const a = await start(dir)
  const s = await a.create({ cwd: dir })
  await a.write(s.id, whileAway(command).trimEnd() + then + ENTER)
  await a.text(s.id)
  await a.kill()
  await letItRun(dir)
  const b = await start(dir)
  return { b, s, after: (await b.list()).find((x) => x.id === s.id)! }
}

const restore: Gate = async (dir) => {
  const { b, s, after } = await away(dir, printLine('한글', '-42').trimEnd())
  const lines = count(await b.text(s.id), '한글-42')
  const input = await works(b, s.id)
  const samePid = after.pid === s.pid && after.alive
  return { pass: samePid && !after.gap && lines === 1 && input, detail: { samePid, gap: after.gap, lines, input } }
}

const overflow =
  (lines: number): Gate =>
  async (dir) => {
    const { b, s, after } = await away(dir, flood(lines))
    const last = await shows(b, s.id, `n${lines}.`)
    const seen = numbers(await b.text(s.id))
    const input = await works(b, s.id)
    const detail = {
      alive: after.alive,
      gap: after.gap,
      last,
      kept: seen.length,
      consecutive: consecutive(seen),
      input,
    }
    return { pass: after.alive && after.gap && last && detail.consecutive && seen.length > 4900 && input, detail }
  }

const exited: Gate = async (dir) => {
  const { b, s, after } = await away(dir, printLine('last', '-42').trimEnd(), '; exit 9')
  const lines = count(await b.text(s.id), 'last-42')
  const { alive, exitCode, gap } = after
  return { pass: !alive && exitCode === 9 && !gap && lines === 1, detail: { alive, exitCode, gap, lines } }
}

const busy: Gate = async (dir) => {
  let d = await start(dir)
  const s = await d.create({ cwd: dir })
  await d.write(s.id, counter)
  const reaches = (n: number) => until(async () => (numbers(await d.text(s.id)).at(-1) ?? 0) > n)
  for (const at of [20, 80, 140]) {
    if (!(await reaches(at))) return { pass: false, detail: { stuckAt: at } }
    await d.kill()
    await sleep(200)
    d = await start(dir)
  }
  await reaches(200)
  const seen = numbers(await d.text(s.id))
  const { gap } = (await d.list())[0]!
  const detail = { first: seen[0], last: seen.at(-1), consecutive: consecutive(seen), gap }
  return { pass: seen[0] === 1 && detail.consecutive && seen.length > 200 && !gap, detail }
}

const resize: Gate = async (dir) => {
  const a = await start(dir)
  const s = await a.create({ cwd: dir })
  await works(a, s.id)
  await a.resize(s.id, 57, 20)
  await a.kill()
  const b = await start(dir)
  const { cols, rows } = (await b.list())[0]!
  await b.write(s.id, (win ? '"w$([Console]::WindowWidth)w"' : 'echo "w$(stty size | cut -d" " -f2)w"') + ENTER)
  const shell = await shows(b, s.id, 'w57w')
  const screen = shell
    ? {}
    : {
        screen: hidePaths(await b.text(s.id))
          .split('\n')
          .slice(-8),
      }
  return { pass: cols === 57 && rows === 20 && shell, detail: { cols, rows, shell, ...screen } }
}

const closeLeak: Gate = async (dir) => {
  const d = await start(dir)
  const first = await d.create({ cwd: dir })
  const { hostPid } = JSON.parse(readFileSync(join(dir, 'sessions', first.id, 'session.json'), 'utf8')) as {
    hostPid: number
  }
  const under = async () => descendants(await processes(), hostPid)
  await works(d, first.id)
  const open = (await under()).length
  await d.close(first.id)
  const cmd = { file: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\cmd.exe'), args: ['/d'] }
  const pids: number[] = []
  for (let i = 0; i < 100; i++) {
    // PowerShell is slow to start, so use it only once in five.
    const s = await d.create({ cwd: dir, ...(win && i % 5 ? { shell: cmd } : {}) })
    pids.push(s.pid)
    await d.close(s.id)
  }
  const gone = await until(async () => (await under()).length === 0 && !pids.some(isAlive), 10_000)
  const left = await under()
  return { pass: open > 0 && gone, detail: { open, closed: pids.length, left: left.map((p) => p.name) } }
}

const paths: Gate = async (dir) => {
  const root = join(dir, '한글 폴더')
  const files = filesIn(root)
  // On Windows, cpSync crashes Node when given a Korean path (seen on 24.11.0).
  mkdirSync(join(root, 'bin/conpty'), { recursive: true })
  const conpty = win ? ['bin/conpty/conpty.dll', 'bin/conpty/OpenConsole.exe'] : []
  for (const name of ['driver.mjs', join('bin', basename(files.binary)), ...conpty])
    copyFileSync(join(here, name), join(root, name))
  const state = join(root, '자료')
  const d = await start(state, root)
  const s = await d.create({ cwd: root })
  const input = await works(d, s.id)
  await d.close(s.id)
  await d.kill()
  await cleanup(state)
  return { pass: input, detail: { input } }
}

/** Records only the values, with no threshold. This is the default shell, which loads the profile. */
const profile: Gate = async (dir) => {
  const d = await start(dir)
  const times: number[] = []
  let shell = ''
  for (let i = 0; i < 5; i++) {
    const from = performance.now()
    const s = await d.create({ cwd: dir, shell: undefined })
    shell = s.shell
    if (!(await until(async () => /[>$%#] ?$/.test(await d.text(s.id))))) return { pass: false, detail: { shell } }
    times.push(Math.round(performance.now() - from))
    await d.close(s.id)
  }
  return { pass: true, detail: { shell, times } }
}

const gates: Record<string, Gate> = {
  restore,
  overflow2mb: overflow(200_000),
  overflow6mb: overflow(700_000),
  exited,
  busy,
  resize,
  paths,
  profile,
  'close-leak': closeLeak,
}

// On Windows pipes, exiting right after console.log loses the output, so write synchronously.
const report = (line: object) => writeSync(1, `${JSON.stringify(line)}\n`)
/** Keeps paths containing the user name out of the results. */
const hidePaths = (text: string) =>
  text.replace(/[A-Za-z]:\\[^>\n"']*|\/(Users|home|private|var|tmp)\/[^\s>"']*/g, '<path>')

let failed = false
for (const name of process.argv[2]?.split(',') ?? Object.keys(gates)) {
  const dir = win ? join(here, `d-${name}`) : testDir()
  const from = performance.now()
  let result: { pass: boolean; detail: Detail }
  try {
    mkdirSync(dir, { recursive: true })
    result = await gates[name]!(dir)
  } catch (e) {
    result = { pass: false, detail: { error: hidePaths((e as Error).message).slice(0, 300) } }
  }
  for (const d of spawnDriver.running) await d.kill()
  await cleanup(dir).catch((e: Error) => Object.assign(result.detail, { cleanup: hidePaths(e.message) }))
  report({ gate: name, pass: result.pass, ms: Math.round(performance.now() - from), detail: result.detail })
  failed ||= !result.pass
}
process.exit(failed ? 1 : 0)
