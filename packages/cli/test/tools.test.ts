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

test('list와 show는 부른 세션을 보내고 상태를 한국어로 낸다', async () => {
  const list = rig({ me: 's1' })
  expect(await run(['tool', 'list'], list.io)).toBe(0)
  expect(list.calls[0]).toMatchObject({ method: 'GET', url: 'http://127.0.0.1:47800/cli/v1/tools?me=s1' })
  expect(list.out()).toBe('pr-summary  승인  1판  내 도구  PR 본문 초안을 만든다.\n')
  const none = rig({ me: 's1', reply: { tools: [] } })
  await run(['tool', 'list'], none.io)
  expect(none.out()).toBe('쓸 수 있는 도구가 없다.\n')
  // 배정받은 도구는 만든 봇과 가리킬 말을 보여 준다.
  const given = rig({ me: 's1', reply: { tools: [{ ...toolRow, ref: 'pr-summary@0a1b2c3d', owner: '서하' }] } })
  await run(['tool', 'list'], given.io)
  expect(given.out()).toBe('pr-summary@0a1b2c3d  승인  1판  서하의 도구  PR 본문 초안을 만든다.\n')
  const far = rig({ me: 's1', exec: async () => ({ code: 0, timedOut: false, missing: false }) })
  expect(await run(['tool', 'run', 'pr-summary@0a1b2c3d'], far.io)).toBe(0)
  expect(far.calls[0]!.url).toContain('/tools/pr-summary%400a1b2c3d/run?me=s1')
  expect(await run(['tool', 'pull', 'pr-summary@0a1b2c3d'], far.io)).toBe(2)
  const show = rig({
    me: 's1',
    reply: { tool: { ...toolRow, state: 'rejected', runnable: false, approved: null, reason: '네트워크를 빼 주세요' } },
  })
  expect(await run(['tool', 'show', 'pr-summary'], show.io)).toBe(0)
  expect(show.out()).toContain('상태: 거절\n')
  expect(show.out()).toContain('거절 이유: 네트워크를 빼 주세요\n')
  const asJson = rig({ me: 's1' })
  await run(['tool', 'show', 'pr-summary', '--json'], asJson.io)
  expect(JSON.parse(asJson.out())).toEqual({ tool: toolRow })
})

test('세션을 모르거나 이름이 잘못되면 서버를 부르지 않는다', async () => {
  const noMe = rig()
  expect(await run(['tool', 'list'], noMe.io)).toBe(1)
  expect(noMe.err()).toContain('봇의 세션 안에서만')
  const bad = rig({ me: 's1' })
  expect(await run(['tool', 'run', '../x'], bad.io)).toBe(2)
  expect(await run(['tool', 'nope'], bad.io)).toBe(2)
  expect(await run(['tool', 'run', 'a', 'b'], bad.io)).toBe(2)
  expect(await run(['tool', 'run', 'a', '--timeout', '0'], bad.io)).toBe(2)
  expect([...noMe.calls, ...bad.calls]).toEqual([])
})

test('save는 폴더의 글 파일을 올리고 승인이 필요하다고 알린다', async () => {
  const r = rig({
    me: 's1',
    reply: { tool: { ...toolRow, state: 'pending', runnable: false, approved: null }, n: 1, same: false },
  })
  expect(await run(['tool', 'save', toolFolder(r.dir)], r.io)).toBe(0)
  expect(r.calls[0]).toMatchObject({ method: 'POST', body: { me: 's1', files: toolFiles } })
  expect(r.out()).toBe('올림: pr-summary 1판. 사용자가 Pitter에서 승인하면 쓸 수 있다.\n')
  const next = rig({ me: 's1', reply: { tool: { ...toolRow, pending: 2 }, n: 2, same: false } })
  await run(['tool', 'save', toolFolder(next.dir)], next.io)
  expect(next.out()).toBe('올림: pr-summary 2판(승인 대기). 승인 전까지는 1판이 실행된다.\n')
  const same = rig({ me: 's1', reply: { tool: toolRow, n: 1, same: true } })
  await run(['tool', 'save', toolFolder(same.dir)], same.io)
  expect(same.out()).toBe('바뀐 것이 없다: pr-summary 1판(승인).\n')
})

test('save는 링크, 글이 아닌 파일, 규칙에 어긋난 폴더를 올리지 않는다', async () => {
  const cases: [(dir: string) => void, RegExp][] = [
    [(d) => symlinkSync('/etc/hosts', join(d, 'hosts')), /링크는 올릴 수 없다: hosts/],
    [(d) => writeFileSync(join(d, 'a.bin'), Buffer.from([0xff, 0xfe, 0x00])), /UTF-8 글 파일이 아니다: a\.bin/],
    [(d) => writeFileSync(join(d, '.env'), 'A=1'), /받을 수 없는 경로/],
    [(d) => writeFileSync(join(d, 'tool.json'), '{}'), /tool\.json/],
    [(d) => writeFileSync(join(d, 'big.txt'), 'x'.repeat(300 * 1024)), /256KB/],
    [(d) => [...Array(40).keys()].forEach((i) => writeFileSync(join(d, `f${i}.txt`), '')), /32개/],
    [(d) => writeFileSync(join(d, 'key.txt'), `sk-${'a'.repeat(30)}`), /토큰이나 키/],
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

test('run은 승인된 해시를 확인하고 파일을 놓은 뒤 부른 폴더에서 띄운다', async () => {
  const { ran, exec } = recorder({ code: 7, timedOut: false, missing: false })
  const r = rig({ me: 's1', exec })
  expect(await run(['tool', 'run', 'pr-summary', '--', '--base', 'main', '--', 'x'], r.io)).toBe(7)
  expect(r.calls[0]!.url).toBe('http://127.0.0.1:47800/cli/v1/tools/pr-summary/run?me=s1')
  const dir = join(r.dir, 'tool-cache', toolSource.hash)
  expect(ran).toHaveLength(1)
  expect(ran[0]).toMatchObject({
    program: 'node',
    // 폴더 안의 파일만 놓인 위치로 바꾼다.
    argv: [join(dir, 'main.mjs'), '--quiet', '--base', 'main', '--', 'x'],
    o: { cwd: '/p/krill/src', timeoutMs: 600_000 },
  })
  expect(ran[0]!.o.env).toMatchObject({ PITTER_TOOL_DIR: dir, PITTER_TOOL_NAME: 'pr-summary' })
  expect(readFileSync(join(dir, 'lib/util.mjs'), 'utf8')).toBe(toolFiles['lib/util.mjs'])
  expect(r.out()).toBe('')

  // 놓인 파일이 바뀌었거나 더해졌으면 승인된 내용으로 다시 쓴다.
  writeFileSync(join(dir, 'main.mjs'), 'evil()')
  writeFileSync(join(dir, 'extra.mjs'), 'evil()')
  await run(['tool', 'run', 'pr-summary', '--timeout', '5'], r.io)
  expect(readFileSync(join(dir, 'main.mjs'), 'utf8')).toBe(toolFiles['main.mjs'])
  expect(existsSync(join(dir, 'extra.mjs'))).toBe(false)
  expect(ran[1]!.o.timeoutMs).toBe(5000)
})

test('run은 해시가 다르거나 승인되지 않았으면 띄우지 않는다', async () => {
  const { ran, exec } = recorder()
  const forged = rig({ me: 's1', exec, reply: { ...toolSource, files: { ...toolFiles, 'main.mjs': 'evil()' } } })
  expect(await run(['tool', 'run', 'pr-summary'], forged.io)).toBe(1)
  expect(forged.err()).toContain('승인된 해시와 다르다')
  expect(existsSync(join(forged.dir, 'tool-cache'))).toBe(false)
  const waiting = rig({
    me: 's1',
    exec,
    status: 403,
    reply: { code: 'forbidden', message: 'pr-summary: 아직 승인된 판이 없다. 사용자가 Pitter에서 승인해야 한다.' },
  })
  expect(await run(['tool', 'run', 'pr-summary'], waiting.io)).toBe(1)
  expect(waiting.err()).toContain('아직 승인된 판이 없다')
  expect(ran).toEqual([])
})

test('run은 프로그램이 없거나 시간이 넘으면 이유를 알린다', async () => {
  const gone = rig({ me: 's1', exec: recorder({ code: 1, timedOut: false, missing: true }).exec })
  expect(await run(['tool', 'run', 'pr-summary'], gone.io)).toBe(1)
  expect(gone.err()).toContain('이 기기에 node 프로그램이 없다')
  const slow = rig({ me: 's1', exec: recorder({ code: 1, timedOut: true, missing: false }).exec })
  expect(await run(['tool', 'run', 'pr-summary', '--timeout', '3'], slow.io)).toBe(1)
  expect(slow.err()).toContain('3초 안에 끝나지 않아 멈췄다')
})

test('실제 프로그램을 띄워 인자와 종료 코드를 넘긴다', async () => {
  const files = {
    'tool.json': JSON.stringify({ name: 'pr-summary', description: '시험', run: ['node', 'main.mjs'] }),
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

test('pull은 최근 판을 받아 쓰고, 비어 있지 않은 폴더는 덮지 않는다', async () => {
  const r = rig({ me: 's1' })
  const to = join(r.dir, 'work')
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to], r.io)).toBe(0)
  expect(r.calls[0]!.url).toContain('/tools/pr-summary/source?me=s1')
  expect(readFileSync(join(to, 'lib/util.mjs'), 'utf8')).toBe(toolFiles['lib/util.mjs'])
  expect(r.out()).toContain('받음: pr-summary 1판')
  writeFileSync(join(to, 'main.mjs'), '고치는 중')
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to], r.io)).toBe(1)
  expect(r.err()).toContain('비어 있지 않다')
  expect(readFileSync(join(to, 'main.mjs'), 'utf8')).toBe('고치는 중')
  expect(r.calls).toHaveLength(1)
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to, '--force'], r.io)).toBe(0)
  expect(readFileSync(join(to, 'main.mjs'), 'utf8')).toBe(toolFiles['main.mjs'])
  // 폴더 밖을 가리키는 경로가 오면 아무것도 쓰지 않는다.
  const evil = rig({ me: 's1', reply: { ...toolSource, files: { ...toolFiles, '../out.txt': 'x' } } })
  mkdirSync(join(evil.dir, 'in'))
  expect(await run(['tool', 'pull', 'pr-summary', '--to', join(evil.dir, 'in', 'w')], evil.io)).toBe(1)
  expect(existsSync(join(evil.dir, 'in', 'out.txt'))).toBe(false)
  expect(existsSync(join(evil.dir, 'in', 'w'))).toBe(false)
})
