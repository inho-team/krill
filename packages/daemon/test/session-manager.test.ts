import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { SessionManager, type SessionSink } from '../src/index.js'
import { Screen } from '../src/screen.js'
import { cleanup, conptyDllPath, ENTER, hostBinary, printLine, testDir, testShell, waitFor, win } from './helpers.js'
import { flood } from './scenario.js'

type OnFinished = (fn: () => Promise<void> | void) => void
type Options = Partial<Parameters<typeof SessionManager.open>[0]>

async function open(onFinished: OnFinished, options: Options = {}) {
  const dir = testDir()
  onFinished(() => cleanup(dir))
  const manager = await SessionManager.open({
    binary: hostBinary,
    dir,
    ...(conptyDllPath ? { conptyDllPath } : {}),
    onHostLost: () => undefined,
    ...options,
  })
  onFinished(() => manager.destroy())
  const create = () => manager.create({ cwd: dir, cols: 80, rows: 24, shell: testShell() })
  return { dir, manager, create }
}

/** 받은 것을 실제 화면처럼 그린다. */
function viewer() {
  let screen = new Screen(80, 24)
  const seen = { text: '', snapshots: 0, sizes: [] as number[], exits: [] as (number | undefined)[] }
  const sink: SessionSink = {
    snapshot: (s) => {
      seen.snapshots++
      screen = Screen.from({ checkpoint: s, records: [] }, s)
    },
    data: (text) => {
      seen.text += text
      screen.write(Buffer.from(text))
    },
    resize: (cols, rows) => {
      seen.sizes.push(cols)
      screen.resize(cols, rows)
    },
    exit: (code) => seen.exits.push(code),
  }
  return { sink, seen, serialized: async () => (await screen.snapshot()).serialized }
}

const countTo = (n: number) =>
  (win ? `1..${n} | % { "n$_." }` : `i=0; while [ $i -lt ${n} ]; do i=$((i+1)); echo "n$i."; done`) + ENTER

test('만든 터미널에 한글을 쓰고 읽는다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  expect(s).toMatchObject({ alive: true, gap: false, cols: 80, rows: 24 })
  expect(s.pid).toBeGreaterThan(0)
  const v = viewer()
  await manager.attach(s.id, v.sink)
  manager.write(s.id, printLine('한글', '-42'))
  await waitFor(() => expect(v.seen.text).toContain('한글-42'))
  expect(v.seen.snapshots).toBe(1)
})

test('셸을 정하지 않으면 기본 셸이 열린다', async ({ onTestFinished }) => {
  const { dir, manager } = await open(onTestFinished)
  const s = await manager.create({ cwd: dir, worktreeId: 'w1', cols: 100, rows: 30 })
  expect(manager.list()).toEqual([expect.objectContaining({ id: s.id, worktreeId: 'w1', cwd: dir, alive: true })])
  const v = viewer()
  await manager.attach(s.id, v.sink)
  manager.write(s.id, `echo krill${ENTER}`)
  await waitFor(() => expect(v.seen.text.split('krill').length).toBeGreaterThan(2))
})

test('출력 중에 붙은 화면도 첫 화면과 같다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const first = viewer()
  await manager.attach(s.id, first.sink)
  manager.write(s.id, countTo(2000))
  const late: ReturnType<typeof viewer>[] = []
  for (const at of ['n20.', 'n300.', 'n900.']) {
    await waitFor(() => expect(first.seen.text).toContain(at))
    const v = viewer()
    await manager.attach(s.id, v.sink)
    late.push(v)
  }
  await waitFor(() => expect(first.seen.text).toContain('n2000.'))
  // 마지막 번호 뒤에 프롬프트가 더 온다. 읽는 사이에 오면 다르게 보이므로 같아질 때까지 본다.
  await waitFor(async () => {
    const whole = await first.serialized()
    for (let i = 1; i <= 2000; i++) expect(whole.split(`n${i}.`).length).toBe(2)
    for (const v of late) expect(await v.serialized()).toBe(whole)
  }, 5000)
})

test.skipIf(win)('한글이 조각 사이에서 잘려도 깨지지 않는다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const v = viewer()
  await manager.attach(s.id, v.sink)
  manager.write(s.id, "printf '\\352'; sleep 0.3; printf '\\260\\200-%s\\n' $((40+2))\n")
  await waitFor(() => expect(v.seen.text).toContain('가-42'))
  expect(v.seen.text).not.toContain('\uFFFD')
})

test('크기를 바꾸면 셸과 모든 화면이 안다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const [a, b] = [viewer(), viewer()]
  await manager.attach(s.id, a.sink)
  await manager.attach(s.id, b.sink)
  await manager.resize(s.id, 57, 20)
  expect(manager.list()[0]).toMatchObject({ cols: 57, rows: 20 })
  expect([a.seen.sizes, b.seen.sizes]).toEqual([[57], [57]])
  manager.write(s.id, (win ? '"w$([Console]::WindowWidth)w"' : 'echo "w$(stty size | cut -d" " -f2)w"') + ENTER)
  await waitFor(() => expect(a.seen.text).toContain('w57w'))
  await expect(manager.resize(s.id, 0, 20)).rejects.toThrow('크기')
})

test('닫으면 그 세션만 사라진다', async ({ onTestFinished }) => {
  const { dir, manager, create } = await open(onTestFinished)
  const [a, b] = [await create(), await create()]
  const v = viewer()
  await manager.attach(a.id, v.sink)
  await manager.close(a.id)
  expect(manager.list().map((s) => s.id)).toEqual([b.id])
  expect(existsSync(join(dir, 'sessions', a.id))).toBe(false)
  expect(v.seen.exits).toHaveLength(1)
  expect(() => manager.write(a.id, 'x')).toThrow('세션이 없다')
  const other = viewer()
  await manager.attach(b.id, other.sink)
  manager.write(b.id, printLine('still', '-42'))
  await waitFor(() => expect(other.seen.text).toContain('still-42'))
})

test('끝난 셸은 종료 코드와 함께 남는다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const v = viewer()
  await manager.attach(s.id, v.sink)
  manager.write(s.id, `exit 9${ENTER}`)
  await waitFor(() => expect(v.seen.exits).toEqual([9]))
  expect(manager.list()[0]).toMatchObject({ id: s.id, alive: false, exitCode: 9 })
  const late = viewer()
  await manager.attach(s.id, late.sink)
  expect(late.seen).toMatchObject({ snapshots: 1, exits: [9] })
  expect(() => manager.write(s.id, 'x')).toThrow('끝난 터미널')
})

test('기록을 못 써도 터미널은 계속되고 빠졌다고 표시한다', async ({ onTestFinished }) => {
  let full = false
  const writeFile: Options['writeFile'] = (path, data, flag) => {
    if (full) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
    writeFileSync(path, data, { flag })
  }
  const { dir, manager, create } = await open(onTestFinished, { writeFile })
  const s = await create()
  const v = viewer()
  await manager.attach(s.id, v.sink)
  full = true
  manager.write(s.id, printLine('full', '-42'))
  await waitFor(() => expect(v.seen.text).toContain('full-42'))
  expect(manager.list()[0]).toMatchObject({ alive: true, gap: true })
  // 디스크가 다시 비면 출력이 없어도 표시를 저장한다.
  full = false
  const path = join(dir, 'sessions', s.id, 'session.json')
  await waitFor(() => expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ gap: true }))
})

test('셸을 못 띄우면 오류를 내고 흔적을 남기지 않는다', async ({ onTestFinished }) => {
  const { dir, manager } = await open(onTestFinished)
  const shell = { file: join(dir, 'no-such-shell'), args: [] }
  await expect(manager.create({ cwd: dir, cols: 80, rows: 24, shell })).rejects.toThrow()
  expect(manager.list()).toEqual([])
  expect(readdirSync(join(dir, 'sessions'))).toEqual([])
})

test('붙는 중에 닫혀도 화면은 끝을 안다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const v = viewer()
  const attached = manager.attach(s.id, v.sink)
  await Promise.all([attached, manager.close(s.id)])
  // 닫는 동안 셸이 먼저 끝나면 종료 코드가 함께 올 수 있다.
  expect(v.seen.snapshots).toBe(1)
  expect(v.seen.exits).toHaveLength(1)
})

test('붙는 도중 오류를 낸 화면은 떼고, 부른 쪽은 멈추지 않는다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  for (const fail of ['snapshot', 'data'] as const) {
    let calls = 0
    const broken = viewer()
    broken.sink[fail] = () => {
      calls++
      throw new Error('화면 오류')
    }
    // 스냅샷을 기다리는 사이에 출력이 오게 한다.
    const attached = manager.attach(s.id, broken.sink)
    manager.write(s.id, printLine('mid', '-1'))
    await attached
    const v = viewer()
    await manager.attach(s.id, v.sink)
    manager.write(s.id, printLine(fail, '-42'))
    await waitFor(() => expect(v.seen.text).toContain(`${fail}-42`))
    expect(calls).toBe(1)
  }
})

test('한 화면이 오류를 내도 다른 화면은 계속 받는다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const broken = viewer()
  broken.sink.data = () => {
    throw new Error('화면 오류')
  }
  const v = viewer()
  await manager.attach(s.id, broken.sink)
  await manager.attach(s.id, v.sink)
  manager.write(s.id, printLine('ok', '-42'))
  await waitFor(() => expect(v.seen.text).toContain('ok-42'))
})

test.skipIf(win)('보는 화면이 없어도 커서 위치를 묻는 프로그램에 답한다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  manager.write(s.id, `printf '\\033[3;5H\\033[6n'; IFS= read -r -d R p; echo "got\${p#??}."\n`)
  const v = viewer()
  await waitFor(async () => {
    await (
      await manager.attach(s.id, v.sink)
    )()
    expect(await v.serialized()).toContain('got3;5.')
  })
})

test.skipIf(win)('제어 문자가 잘린 순간에 붙어도 화면이 깨지지 않는다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const first = viewer()
  await manager.attach(s.id, first.sink)
  manager.write(s.id, "stty -echo; printf 'CUT\\055\\033[3'; sleep 0.6; printf '1mRED\\055'\n")
  await waitFor(() => expect(first.seen.text).toContain('CUT-'))
  const late = viewer()
  await manager.attach(s.id, late.sink)
  await waitFor(() => expect(first.seen.text).toContain('RED-'))
  // 두 화면을 읽는 사이에 프롬프트가 올 수 있다.
  await waitFor(async () => expect(await late.serialized()).toBe(await first.serialized()))
  expect(await late.serialized()).not.toContain('CUT-1m')
})

test('목록과 제목이 바뀌면 알린다', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  let changes = 0
  const off = manager.onChange(() => changes++)
  const s = await create()
  expect(s.title).not.toBe('')
  await waitFor(() => expect(changes).toBeGreaterThan(0))
  manager.write(s.id, win ? `$host.UI.RawUI.WindowTitle='제목 42'${ENTER}` : `printf '\\033]0;제목 42\\007'${ENTER}`)
  await waitFor(() => expect(manager.list()[0]!.title).toBe('제목 42'))
  off()
  const before = changes
  await manager.close(s.id)
  expect(changes).toBe(before)
})

test('쏟아지는 출력은 묶어서 기록하고 보낸다', async ({ onTestFinished }) => {
  let writes = 0
  const { manager, create } = await open(onTestFinished, {
    writeFile: (path, data, flag) => {
      writes++
      writeFileSync(path, data, { flag })
    },
  })
  const s = await create()
  const v = viewer()
  await manager.attach(s.id, v.sink)
  manager.write(s.id, flood(50_000) + ENTER + printLine('flood', '-end'))
  await waitFor(() => expect(v.seen.text).toContain('flood-end'))
  expect(v.seen.text).toContain('n1.\r\nn2.\r\n')
  expect(v.seen.text).toContain('n49999.\r\nn50000.\r\n')
  expect(writes).toBeLessThan(v.seen.text.length / 150)
})
