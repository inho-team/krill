import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { SessionManager, type Shell } from '../src/index.js'
import { pickShell } from '../src/shells.js'
import {
  cleanup,
  conptyDllPath,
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

const b64 = (s: string) => Buffer.from(s).toString('base64')
/** 터미널 안에서 도는 시험용 에이전트. 실행할 명령을 준다. */
function agentProgram(dir: string, name: string, code: string): string {
  const file = join(dir, `${name}.mjs`)
  writeFileSync(file, `const say = (body) => process.stdout.write('\\x1b]7501;' + body + '\\x1b\\\\')\n${code}`)
  return `${win ? '& ' : ''}'${process.execPath}' '${file}'`
}

test('터미널 안의 프로그램이 답을 받고 보낸 상태가 목록에 나온다', async ({ onTestFinished }) => {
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
  const saved = () => JSON.parse(readFileSync(join(dir, 'sessions', s.id, 'session.json'), 'utf8')) as object
  // 앞 버전 데몬은 저장한 것을 그대로 내보낸다. 낡은 상태가 나가지 않게 다른 이름으로 둔다.
  await waitFor(() => expect(saved()).toHaveProperty('status.root.state', 'blocked'))
  expect(saved()).not.toHaveProperty('agent')
})

test('셸이 끝나면 상태를 지운다', async ({ onTestFinished }) => {
  const { dir, manager, create, agent } = await open(onTestFinished)
  const s = await create()
  manager.write(s.id, agentProgram(dir, 'work', `say('state=working')`) + ENTER)
  await waitFor(() => expect(agent()?.state).toBe('working'))
  manager.write(s.id, `exit${ENTER}`)
  await waitFor(() => expect(manager.list()[0]).toMatchObject({ alive: false }))
  expect(agent()).toBeUndefined()
})

test('신호를 쏟아도 목록은 0.1초에 한 번까지만 알린다', async ({ onTestFinished }) => {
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
  expect(changes).toBeGreaterThan(2)
  expect(changes).toBeLessThan((Date.now() - start) / 100 + 5)
})

test('데몬을 강제로 끝냈다 켜도 상태가 이어지고, 그사이 바뀐 것도 안다', async ({ onTestFinished }) => {
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  const state = async (d: Awaited<ReturnType<typeof spawnDriver>>) => (await d.list())[0]!.agent?.state
  const a = await spawnDriver(dir)
  const s = await a.create({ cwd: dir })
  await a.write(s.id, agentProgram(dir, 'work', `say('state=working')`) + ENTER)
  await waitFor(async () => expect(await state(a)).toBe('working'))
  await a.kill()

  const b = await spawnDriver(dir)
  expect(await state(b)).toBe('working')
  await b.write(s.id, whileAway(agentProgram(dir, 'done', `say('state=done')`)))
  await b.text(s.id)
  await b.kill()
  await letItRun(dir)

  const c = await spawnDriver(dir)
  await waitFor(async () => expect(await state(c)).toBe('done'))
  await c.kill()
})

test.runIf(win)('기본 셸은 에이전트가 강제로 꺼지면 상태를 지운다', async ({ onTestFinished }) => {
  const { dir, manager, agent } = await open(onTestFinished)
  const s = await manager.create({ cwd: dir, cols: 80, rows: 24 })
  const run = agentProgram(dir, 'crash', `say('state=working'); setTimeout(() => process.exit(1), 1500)`)
  manager.write(s.id, run + ENTER)
  await waitFor(() => expect(agent()?.state).toBe('working'))
  await waitFor(() => expect(agent()).toBeUndefined())
})

test.runIf(win).for(['pwsh.exe', 'powershell.exe'])(
  '%s의 꾸민 프롬프트와 $?를 그대로 둔다',
  async (file, { onTestFinished }) => {
    const { manager, create } = await open(onTestFinished)
    const shell = await pickShell((f) => Promise.resolve(f.endsWith(file)))
    const mine = `function global:prompt{'나의'+$?+'> '};`
    const s = await create({
      file: shell.file,
      args: ['-NoProfile', ...shell.args.slice(0, -1), mine + shell.args.at(-1)],
    })
    let text = ''
    const noop = () => undefined
    await manager.attach(s.id, { snapshot: noop, data: (d) => (text += d), resize: noop, exit: noop })
    manager.write(s.id, `Get-Item no-such-file${ENTER}`)
    await waitFor(() => expect(text).toContain('나의False> '))
    text = ''
    manager.write(s.id, `1+1${ENTER}`)
    await waitFor(() => expect(text).toContain('나의True> '))
    expect(text).toContain('\x1b]133;A')
  },
)
