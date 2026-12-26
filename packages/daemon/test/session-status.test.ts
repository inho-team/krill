import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { SessionManager, type Shell } from '../src/index.js'
import { pickShell } from '../src/shells.js'
import {
  cleanup,
  conptyDllPath,
  type Driver,
  ENTER,
  hostBinary,
  sleep,
  spawnDriver,
  testDir,
  testShell,
  waitFor,
  win,
} from './helpers.js'
import { letItRun, whileAway } from './scenario.js'

type OnFinished = (fn: () => Promise<void> | void) => void

async function open(onFinished: OnFinished) {
  const dir = testDir()
  onFinished(() => cleanup(dir))
  const manager = await SessionManager.open({
    binary: hostBinary,
    dir,
    ...(conptyDllPath ? { conptyDllPath } : {}),
    onHostLost: () => undefined,
  })
  onFinished(() => manager.destroy())
  const create = (shell: Shell | undefined = testShell()) => manager.create({ cwd: dir, cols: 80, rows: 24, shell })
  const agent = () => manager.list()[0]!.agent
  return { dir, manager, create, agent }
}

const savedSession = (dir: string, id: string) =>
  JSON.parse(readFileSync(join(dir, 'sessions', id, 'session.json'), 'utf8')) as Record<string, unknown>
const b64 = (s: string) => Buffer.from(s).toString('base64')
/** A test agent that runs inside a terminal. Returns the command to run. */
function agentProgram(dir: string, name: string, code: string): string {
  const file = join(dir, `${name}.mjs`)
  writeFileSync(file, `const say = (body) => process.stdout.write('\\x1b]7501;' + body + '\\x1b\\\\')\n${code}`)
  return `${win ? '& ' : ''}'${process.execPath}' '${file}'`
}

test('a program in the terminal gets the reply, and the state it sends appears in the list', async ({
  onTestFinished,
}) => {
  const { dir, manager, create, agent } = await open(onTestFinished)
  const s = await create()
  const run = agentProgram(
    dir,
    'ask',
    `let got = ''
    process.stdin.setRawMode(true)
    process.stdin.on('data', (d) => {
      got += d
      if (got.includes(']7501;?:states=') && got.includes('question,auth')) say('state=blocked:app=claude-code:msg=${b64('승인')}')
    })
    say('?')`,
  )
  manager.write(s.id, run + ENTER)
  await waitFor(() => expect(agent()).toMatchObject({ state: 'blocked', app: 'claude-code', msg: '승인' }))
  expect(agent()!.at).toBeGreaterThan(0)
  const saved = () => savedSession(dir, s.id)
  // Older daemons send out what is saved as is. Keep it under another name so stale status does not go out.
  await waitFor(() => expect(saved()).toHaveProperty('status.root.state', 'blocked'))
  expect(saved()).not.toHaveProperty('agent')
})

test('clears the status when the shell ends', async ({ onTestFinished }) => {
  const { dir, manager, create, agent } = await open(onTestFinished)
  const s = await create()
  manager.write(s.id, agentProgram(dir, 'work', `say('state=working')`) + ENTER)
  await waitFor(() => expect(agent()?.state).toBe('working'))
  manager.write(s.id, `exit${ENTER}`)
  await waitFor(() => expect(manager.list()[0]).toMatchObject({ alive: false }))
  expect(agent()).toBeUndefined()
})

test('even when flooded with signals, the list is reported at most once per 0.1 seconds', async ({
  onTestFinished,
}) => {
  const { dir, manager, create, agent } = await open(onTestFinished)
  const s = await create()
  const run = agentProgram(
    dir,
    'flood',
    `const end = Date.now() + 1000
    const more = () => {
      if (Date.now() > end) return say('state=done')
      say('state=working')
      say('state=blocked')
      setTimeout(more, 1)
    }
    more()`,
  )
  await sleep(500)
  let changes = 0
  const start = Date.now()
  onTestFinished(manager.onChange(() => changes++))
  manager.write(s.id, run + ENTER)
  await waitFor(() => expect(agent()?.state).toBe('done'))
  // It also notifies during the flood. On slow CI the signals arrive bunched up, so there are fewer.
  expect(changes).toBeGreaterThan(1)
  expect(changes).toBeLessThan((Date.now() - start) / 100 + 5)
})

/** A function that starts the daemon as a separate process. Even if the test fails midway, ends the daemon first and then deletes the folder. */
function daemons(onFinished: OnFinished) {
  const dir = testDir()
  const started: Driver[] = []
  onFinished(async () => {
    for (const d of started) await d.kill()
    await cleanup(dir)
  })
  const start = async () => {
    const d = await spawnDriver(dir)
    started.push(d)
    return d
  }
  return { dir, start }
}
const stateIn = async (d: Driver) => (await d.list())[0]!.agent?.state

test('the status continues after the daemon is killed and restarted, and changes made meanwhile are known too', async ({
  onTestFinished,
}) => {
  const { dir, start } = daemons(onTestFinished)
  const a = await start()
  const s = await a.create({ cwd: dir })
  await a.write(s.id, agentProgram(dir, 'work', `say('state=working')`) + ENTER)
  // The status appears in the list first and is saved a little later. The saved status must show as soon as the daemon starts.
  await waitFor(() => expect(savedSession(dir, s.id)).toHaveProperty('status.root.state', 'working'))
  await a.kill()

  const b = await start()
  expect(await stateIn(b)).toBe('working')
  await b.write(s.id, whileAway(agentProgram(dir, 'done', `say('state=done')`)))
  await b.text(s.id)
  await b.kill()
  await letItRun(dir)

  const c = await start()
  await waitFor(async () => expect(await stateIn(c)).toBe('done'))
})

test('even if killed before the status is saved, recovers it from the terminal records', async ({ onTestFinished }) => {
  const { dir, start } = daemons(onTestFinished)
  const a = await start()
  const s = await a.create({ cwd: dir })
  await a.write(s.id, agentProgram(dir, 'work', `say('state=working')`) + ENTER)
  await waitFor(async () => expect(await stateIn(a)).toBe('working'))
  await a.kill()
  // Whether it ended before saving varies each time. Always make it a file that was not saved.
  const { status: _, ...unsaved } = savedSession(dir, s.id)
  writeFileSync(join(dir, 'sessions', s.id, 'session.json'), JSON.stringify(unsaved))

  // The records are read in turn after startup, so the first list may not have it yet. The program does not send its status again.
  const b = await start()
  await waitFor(async () => expect(await stateIn(b)).toBe('working'))
})

test.runIf(win)('the default shell clears the status when an agent is killed', async ({ onTestFinished }) => {
  const { dir, manager, agent } = await open(onTestFinished)
  const s = await manager.create({ cwd: dir, cols: 80, rows: 24 })
  const run = agentProgram(dir, 'crash', `say('state=working'); setTimeout(() => process.exit(1), 1500)`)
  manager.write(s.id, run + ENTER)
  await waitFor(() => expect(agent()?.state).toBe('working'))
  await waitFor(() => expect(agent()).toBeUndefined())
})

/** On a Mac, this also runs if KRILL_PWSH gives the path to pwsh. */
const powershells = win ? ['pwsh.exe', 'powershell.exe'] : [process.env.KRILL_PWSH ?? ''].filter(Boolean)

/** Opens a PowerShell with a customized prompt and watches the output after sending a command. */
async function customShell(onFinished: OnFinished, file: string, setup: string) {
  const { manager, create } = await open(onFinished)
  const { args } = await pickShell((f) => Promise.resolve(f === file || f.endsWith('pwsh.exe')))
  const s = await create({
    file: await shellPath(file),
    args: ['-NoProfile', ...args.slice(0, -1), setup + args.at(-1)],
  })
  let text = ''
  const noop = () => undefined
  await manager.attach(s.id, {
    snapshot: (c) => (text += c.serialized),
    data: (d) => (text += d),
    resize: noop,
    exit: noop,
  })
  const shows = (part: string) => waitFor(() => expect(text).toContain(part))
  const run = (line: string) => {
    text = ''
    manager.write(s.id, `${line}\r`)
  }
  return { run, shows }
}
const shellPath = async (file: string) => (file === 'powershell.exe' ? testShell().file : file)

test.for(powershells)(
  'keeps $? of a customized prompt as is and sends the mark: %s',
  async (file, { onTestFinished }) => {
    const { run, shows } = await customShell(onTestFinished, file, `function global:prompt{'my'+$?+'> '};`)
    await shows('myTrue> ')
    run('Get-Item no-such-file')
    await shows('myFalse> ')
    await shows('\x1b]133;A')
    run('1+1')
    await shows('myTrue> ')
  },
)

test.for(powershells)(
  'does not change the prompt function, and passes on success or failure to the next input: %s',
  async (file, { onTestFinished }) => {
    // PSReadLine reads $? of the previous command. Replace the original function with one that shows the value it got.
    const spy = `function global:prompt{};$function:global:RealRead=$function:PSConsoleHostReadLine;function global:PSConsoleHostReadLine{$ok=$?;[Console]::Write('got'+$ok+';');RealRead};`
    const { run, shows } = await customShell(onTestFinished, file, spy)
    // With an empty prompt, PowerShell shows PS> by itself.
    await shows('PS>')
    run('Get-Item no-such-file')
    await shows('gotFalse;')
    run("'func'+$function:prompt+'end'")
    await shows('funcend')
    await shows('gotTrue;')
  },
)
