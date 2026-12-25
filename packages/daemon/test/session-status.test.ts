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
  const saved = () => savedSession(dir, s.id)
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
  // 쏟아지는 동안에도 알린다. 느린 CI에서는 신호가 뭉쳐 와 그 수가 적다.
  expect(changes).toBeGreaterThan(1)
  expect(changes).toBeLessThan((Date.now() - start) / 100 + 5)
})

/** 데몬을 별도 프로세스로 띄우는 함수. 시험이 도중에 실패해도 데몬을 먼저 끝내고 폴더를 지운다. */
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

test('데몬을 강제로 끝냈다 켜도 상태가 이어지고, 그사이 바뀐 것도 안다', async ({ onTestFinished }) => {
  const { dir, start } = daemons(onTestFinished)
  const a = await start()
  const s = await a.create({ cwd: dir })
  await a.write(s.id, agentProgram(dir, 'work', `say('state=working')`) + ENTER)
  // 상태는 목록에 먼저 나오고 조금 뒤에 저장된다. 저장한 상태는 켜자마자 보여야 한다.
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

test('상태를 저장하기 전에 강제로 끝나도 터미널 기록에서 되찾는다', async ({ onTestFinished }) => {
  const { dir, start } = daemons(onTestFinished)
  const a = await start()
  const s = await a.create({ cwd: dir })
  await a.write(s.id, agentProgram(dir, 'work', `say('state=working')`) + ENTER)
  await waitFor(async () => expect(await stateIn(a)).toBe('working'))
  await a.kill()
  // 저장하기 전에 끝났는지는 그때그때 다르다. 늘 저장하지 못한 파일로 만든다.
  const { status: _, ...unsaved } = savedSession(dir, s.id)
  writeFileSync(join(dir, 'sessions', s.id, 'session.json'), JSON.stringify(unsaved))

  // 기록은 켜진 뒤에 차례로 읽으므로 처음 목록에는 아직 없을 수 있다. 프로그램은 상태를 다시 보내지 않는다.
  const b = await start()
  await waitFor(async () => expect(await stateIn(b)).toBe('working'))
})

test.runIf(win)('기본 셸은 에이전트가 강제로 꺼지면 상태를 지운다', async ({ onTestFinished }) => {
  const { dir, manager, agent } = await open(onTestFinished)
  const s = await manager.create({ cwd: dir, cols: 80, rows: 24 })
  const run = agentProgram(dir, 'crash', `say('state=working'); setTimeout(() => process.exit(1), 1500)`)
  manager.write(s.id, run + ENTER)
  await waitFor(() => expect(agent()?.state).toBe('working'))
  await waitFor(() => expect(agent()).toBeUndefined())
})

/** 맥에서는 KRILL_PWSH에 pwsh 경로를 주면 함께 돈다. */
const powershells = win ? ['pwsh.exe', 'powershell.exe'] : [process.env.KRILL_PWSH ?? ''].filter(Boolean)

/** 프롬프트를 꾸민 PowerShell을 열고, 명령을 보낸 뒤의 출력을 본다. */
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

test.for(powershells)('꾸민 프롬프트의 $?를 그대로 두고 표시를 보낸다: %s', async (file, { onTestFinished }) => {
  const { run, shows } = await customShell(onTestFinished, file, `function global:prompt{'나의'+$?+'> '};`)
  await shows('나의True> ')
  run('Get-Item no-such-file')
  await shows('나의False> ')
  await shows('\x1b]133;A')
  run('1+1')
  await shows('나의True> ')
})

test.for(powershells)(
  '프롬프트 함수를 바꾸지 않고, 다음 입력에 성공 여부를 넘긴다: %s',
  async (file, { onTestFinished }) => {
    // PSReadLine은 앞 명령의 $?를 받아 쓴다. 원래 함수 자리에 받은 값을 보여 주는 것을 둔다.
    const spy = `function global:prompt{};$function:global:RealRead=$function:PSConsoleHostReadLine;function global:PSConsoleHostReadLine{$ok=$?;[Console]::Write('받음'+$ok+';');RealRead};`
    const { run, shows } = await customShell(onTestFinished, file, spy)
    // 빈 프롬프트면 PowerShell이 스스로 PS>를 보인다.
    await shows('PS>')
    run('Get-Item no-such-file')
    await shows('받음False;')
    run("'함수'+$function:prompt+'끝'")
    await shows('함수끝')
    await shows('받음True;')
  },
)
