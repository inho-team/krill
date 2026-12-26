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

/** Draws what it receives, like a real screen. */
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

test('writes and reads Korean text in a new terminal', async ({ onTestFinished }) => {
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

test('opens the default shell if none is given', async ({ onTestFinished }) => {
  const { dir, manager } = await open(onTestFinished)
  const s = await manager.create({ cwd: dir, worktreeId: 'w1', cols: 100, rows: 30 })
  expect(manager.list()).toEqual([expect.objectContaining({ id: s.id, worktreeId: 'w1', cwd: dir, alive: true })])
  const v = viewer()
  await manager.attach(s.id, v.sink)
  manager.write(s.id, `echo krill${ENTER}`)
  await waitFor(() => expect(v.seen.text.split('krill').length).toBeGreaterThan(2))
})

test('a screen attached during output matches the first screen', async ({ onTestFinished }) => {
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
  // A prompt still follows the last number. If it arrives between the reads the screens look different, so watch until they match.
  await waitFor(async () => {
    const whole = await first.serialized()
    for (let i = 1; i <= 2000; i++) expect(whole.split(`n${i}.`).length).toBe(2)
    for (const v of late) expect(await v.serialized()).toBe(whole)
  }, 5000)
})

test.skipIf(win)('Korean text cut between chunks is not garbled', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const v = viewer()
  await manager.attach(s.id, v.sink)
  manager.write(s.id, "printf '\\352'; sleep 0.3; printf '\\260\\200-%s\\n' $((40+2))\n")
  await waitFor(() => expect(v.seen.text).toContain('가-42'))
  expect(v.seen.text).not.toContain('\uFFFD')
})

test('when resized, the shell and every screen know', async ({ onTestFinished }) => {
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
  await expect(manager.resize(s.id, 0, 20)).rejects.toThrow('Invalid terminal size')
})

test('closing removes only that session', async ({ onTestFinished }) => {
  const { dir, manager, create } = await open(onTestFinished)
  const [a, b] = [await create(), await create()]
  const v = viewer()
  await manager.attach(a.id, v.sink)
  await manager.close(a.id)
  expect(manager.list().map((s) => s.id)).toEqual([b.id])
  expect(existsSync(join(dir, 'sessions', a.id))).toBe(false)
  expect(v.seen.exits).toHaveLength(1)
  expect(() => manager.write(a.id, 'x')).toThrow('No such session')
  const other = viewer()
  await manager.attach(b.id, other.sink)
  manager.write(b.id, printLine('still', '-42'))
  await waitFor(() => expect(other.seen.text).toContain('still-42'))
})

test('an ended shell remains with its exit code', async ({ onTestFinished }) => {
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
  expect(() => manager.write(s.id, 'x')).toThrow('The terminal has ended')
})

test('the terminal continues even if records cannot be written, and is marked as missing output', async ({
  onTestFinished,
}) => {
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
  // Once the disk has space again, the mark is saved even without output.
  full = false
  const path = join(dir, 'sessions', s.id, 'session.json')
  await waitFor(() => expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ gap: true }))
})

test('if the shell cannot be started, throws and leaves no trace', async ({ onTestFinished }) => {
  const { dir, manager } = await open(onTestFinished)
  const shell = { file: join(dir, 'no-such-shell'), args: [] }
  await expect(manager.create({ cwd: dir, cols: 80, rows: 24, shell })).rejects.toThrow()
  expect(manager.list()).toEqual([])
  expect(readdirSync(join(dir, 'sessions'))).toEqual([])
})

test('a screen knows of the end even if closed while attaching', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const v = viewer()
  const attached = manager.attach(s.id, v.sink)
  await Promise.all([attached, manager.close(s.id)])
  // If the shell ends first during the close, an exit code may come with it.
  expect(v.seen.snapshots).toBe(1)
  expect(v.seen.exits).toHaveLength(1)
})

test('detaches a screen that throws while attaching, and the caller does not stop', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  for (const fail of ['snapshot', 'data'] as const) {
    let calls = 0
    const broken = viewer()
    broken.sink[fail] = () => {
      calls++
      throw new Error('screen error')
    }
    // Make output arrive while waiting for the snapshot.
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

test('if one screen throws, the others keep receiving', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  const s = await create()
  const broken = viewer()
  broken.sink.data = () => {
    throw new Error('screen error')
  }
  const v = viewer()
  await manager.attach(s.id, broken.sink)
  await manager.attach(s.id, v.sink)
  manager.write(s.id, printLine('ok', '-42'))
  await waitFor(() => expect(v.seen.text).toContain('ok-42'))
})

test.skipIf(win)(
  'answers a program that asks for the cursor position even with no screen viewing',
  async ({ onTestFinished }) => {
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
  },
)

test.skipIf(win)(
  'attaching at the moment a control sequence is cut does not break the screen',
  async ({ onTestFinished }) => {
    const { manager, create } = await open(onTestFinished)
    const s = await create()
    const first = viewer()
    await manager.attach(s.id, first.sink)
    manager.write(s.id, "stty -echo; printf 'CUT\\055\\033[3'; sleep 0.6; printf '1mRED\\055'\n")
    await waitFor(() => expect(first.seen.text).toContain('CUT-'))
    const late = viewer()
    await manager.attach(s.id, late.sink)
    await waitFor(() => expect(first.seen.text).toContain('RED-'))
    // A prompt may arrive between reading the two screens.
    await waitFor(async () => expect(await late.serialized()).toBe(await first.serialized()))
    expect(await late.serialized()).not.toContain('CUT-1m')
  },
)

test('notifies when the list or a title changes', async ({ onTestFinished }) => {
  const { manager, create } = await open(onTestFinished)
  let changes = 0
  const off = manager.onChange(() => changes++)
  const s = await create()
  expect(s.title).not.toBe('')
  await waitFor(() => expect(changes).toBeGreaterThan(0))
  manager.write(s.id, win ? `$host.UI.RawUI.WindowTitle='Title 42'${ENTER}` : `printf '\\033]0;Title 42\\007'${ENTER}`)
  await waitFor(() => expect(manager.list()[0]!.title).toBe('Title 42'))
  off()
  const before = changes
  await manager.close(s.id)
  expect(changes).toBe(before)
})

test('pouring output is recorded and sent in batches', async ({ onTestFinished }) => {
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
