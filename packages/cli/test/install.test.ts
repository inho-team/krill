import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import type { CliBundle } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { installPaths } from '../src/install.js'
import { run, type Io } from '../src/run.js'
import { netError, REQUEST } from './helpers.js'

const URL_ = 'https://mac.tail1.ts.net:47844'
const V1 = '1'.repeat(16)
const V2 = '2'.repeat(16)
const WINDOWS = process.platform === 'win32'
/** 받은 인자와 환경을 그대로 내는 명령. */
const ECHO = `import { text } from 'node:stream/consumers'
console.log(JSON.stringify({
  args: process.argv.slice(2), connection: process.env.PITTER_CONNECTION ?? process.env.KRILL_CONNECTION, node: process.env.ELECTRON_RUN_AS_NODE,
  options: process.env.NODE_OPTIONS ?? null, stdin: process.argv.includes('-') ? await text(process.stdin) : null,
}))
if (process.env.PITTER_TEST_SWAP) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(process.env.PITTER_TEST_SWAP, '@echo off\\r\\n' + 'exit /b 9\\r\\n'.repeat(400))
}
if (process.argv.includes('fail')) {
  console.error('오류 글')
  process.exitCode = 3
}
`
/** 데스크톱 앱 시험이 쓰는 Electron. */
const electron = () =>
  createRequire(new URL('../../../apps/desktop/package.json', import.meta.url))('electron') as string
const files = {
  'krill.mjs': ECHO,
  'skills/pitter-tickets.md': '# 본문',
  'stubs/pitter-tickets/SKILL.md': '---\nname: pitter-tickets\n---\n\n안내\n',
}

type Reply = () => Response | Promise<Response>
const reply = (body: unknown, status = 200, version = V1) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'x-pitter-cli': version } })

function device(platform: 'darwin' | 'win32' = 'darwin', over: Record<string, Reply> = {}, runtime = process.execPath) {
  const home = mkdtempSync(join(tmpdir(), '한글 홈 '))
  const env: NodeJS.ProcessEnv = { LOCALAPPDATA: join(home, 'AppData/Local'), PATH: '/usr/bin' }
  const paths = installPaths(platform, env, home)
  const calls: string[] = []
  const bodies: unknown[] = []
  const replies: Record<string, Reply> = {
    '/bundle': () => reply({ version: V1, files } satisfies CliBundle),
    '/claim': () => reply({ token: 'device-token', hostId: 'h2' }),
    ...over,
  }
  const go = async (...argv: string[]) => {
    let out = ''
    let err = ''
    const io: Io = {
      out: (s) => void (out += s),
      err: (s) => void (err += s),
      env,
      home,
      platform,
      runtime,
      cwd: home,
      uuid: () => REQUEST,
      now: Date.now,
      stdin: async () => '글',
      fetch: async (input, init) => {
        const { origin, pathname } = new URL(String(input))
        expect(origin).toBe(URL_)
        calls.push(`${init?.method ?? 'GET'} ${pathname}`)
        bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined)
        return (replies[pathname] ?? (() => reply({ tickets: [] })))()
      },
    }
    return { code: await run(argv, io), out, err }
  }
  const install = () => go('install', '--url', URL_, '--code', 'ABCD2345')
  /** 홈 아래의 모든 파일과 내용. */
  const tree = () => {
    const found: Record<string, string> = {}
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, e.name)
        if (e.isDirectory()) walk(path)
        else
          found[relative(home, path).replaceAll('\\', '/')] = e.isSymbolicLink() ? '(링크)' : readFileSync(path, 'utf8')
      }
    }
    walk(home)
    return found
  }
  /** 설치한 명령처럼 접속 정보를 넘긴다. */
  const installed = async () => {
    expect((await install()).code).toBe(0)
    env.PITTER_CONNECTION = paths.connection
    calls.length = 0
  }
  return { home, env, paths, calls, bodies, replies, go, install, installed, tree }
}

test.skipIf(WINDOWS)('macOS에 새로 설치한다', async () => {
  const d = device()
  const r = await d.install()
  expect(r).toMatchObject({ code: 0, err: '' })
  expect(d.calls).toEqual(['GET /bundle', 'POST /claim'])
  expect(d.bodies[1]).toEqual({ code: 'ABCD2345' })
  const root = 'Library/Application Support/krill-cli'
  expect(Object.keys(d.tree()).sort()).toEqual([
    '.agents/skills/pitter-tickets/SKILL.md',
    '.claude/skills/pitter-tickets',
    '.local/bin/krill',
    '.local/bin/pitter',
    `${root}/connection.json`,
    `${root}/current`,
    `${root}/versions/${V1}/krill.mjs`,
    `${root}/versions/${V1}/skills/pitter-tickets.md`,
  ])
  expect(JSON.parse(readFileSync(d.paths.connection, 'utf8'))).toEqual({ v: 1, url: URL_, token: 'device-token' })
  expect(statSync(d.paths.connection).mode & 0o777).toBe(0o600)
  expect(statSync(join(d.paths.bin, 'pitter')).mode & 0o777).toBe(0o755)
  expect(realpathSync(join(d.paths.claude, 'pitter-tickets'))).toBe(
    realpathSync(join(d.paths.agents, 'pitter-tickets')),
  )
  expect(readFileSync(join(d.paths.claude, 'pitter-tickets/SKILL.md'), 'utf8')).toMatch(/^---\nname: pitter-tickets\n/)
  expect(r.out + r.err).not.toMatch(/device-token|ABCD2345/)
  expect(r.out).toContain('PATH')

  // 설치한 실행 파일이 부르는 쪽 환경에 흔들리지 않고 인자·표준 입력·종료 코드를 넘긴다.
  const odd = ['a b', '', '$x "q"', '한글', '-', 'fail']
  const ran = spawnSync(join(d.paths.bin, 'pitter'), odd, {
    input: '본문',
    env: { ...process.env, NODE_OPTIONS: '--bad' },
  })
  expect(JSON.parse(ran.stdout.toString())).toEqual({
    args: odd,
    connection: d.paths.connection,
    node: '1',
    options: null,
    stdin: '본문',
  })
  expect(ran.status).toBe(3)
})

test('Windows에는 이름마다 실행 파일 셋과 스킬 사본을 둔다', async () => {
  const d = device('win32')
  expect((await d.install()).code).toBe(0)
  const tree = d.tree()
  const root = 'AppData/Local/krill/cli'
  expect(Object.keys(tree).sort()).toEqual(
    [
      '.agents/skills/pitter-tickets/SKILL.md',
      '.claude/skills/pitter-tickets/SKILL.md',
      '.local/bin/krill',
      '.local/bin/krill.cmd',
      '.local/bin/krill.ps1',
      '.local/bin/pitter',
      '.local/bin/pitter.cmd',
      '.local/bin/pitter.ps1',
      `${root}/connection.json`,
      `${root}/current`,
      `${root}/versions/${V1}/krill.mjs`,
      `${root}/versions/${V1}/skills/pitter-tickets.md`,
    ].sort(),
  )
  // PowerShell 5.1은 BOM이 없으면 한글을 깨뜨리고, cmd는 ASCII와 CRLF만 안전하다.
  for (const name of ['pitter', 'krill']) {
    expect(tree[`.local/bin/${name}.ps1`]).toMatch(/^\uFEFF/)
    expect(tree[`.local/bin/${name}.cmd`]).not.toMatch(/[^\r]\n/)
    expect(tree[`.local/bin/${name}`]).not.toContain('\r')
  }
})

test.skipIf(WINDOWS)('Git Bash용 실행 파일은 파일 인자만 Windows 경로로 바꾼다', async () => {
  const d = device('win32')
  await d.install()
  const tools = join(d.home, 'tools')
  mkdirSync(tools)
  writeFileSync(join(tools, 'cygpath'), '#!/bin/sh\nprintf "C:%s" "$2"\n')
  chmodSync(join(tools, 'cygpath'), 0o755)
  const argv = ['send', '/not/a/path', '--body-file', '/tmp/a b', '--file=/tmp/c', '--body-file', '-', '--file', 'rel']
  const ran = spawnSync('sh', [join(d.paths.bin, 'pitter'), ...argv], {
    input: '글',
    env: { ...process.env, LOCALAPPDATA: d.env.LOCALAPPDATA, PATH: `${tools}:${process.env.PATH}` },
  })
  expect(ran.stderr.toString()).toBe('')
  expect(JSON.parse(ran.stdout.toString())).toMatchObject({
    args: ['send', '/not/a/path', '--body-file', 'C:/tmp/a b', '--file=C:/tmp/c', '--body-file', '-', '--file', 'rel'],
    stdin: '글',
  })
})

test.runIf(WINDOWS)(
  'Windows의 cmd와 PowerShell에서 실행된다',
  async () => {
    // Orca처럼 창 프로그램인 Electron으로 실행한다.
    const d = device('win32', {}, electron())
    expect(await d.install()).toMatchObject({ code: 0 })
    const env = { ...process.env, LOCALAPPDATA: d.env.LOCALAPPDATA }
    const cmd = execFileSync('cmd.exe', ['/d', '/c', join(d.paths.bin, 'pitter.cmd'), 'one', 'two'], { env })
    expect(JSON.parse(cmd.toString())).toMatchObject({ args: ['one', 'two'], node: '1' })
    const file = join(d.paths.bin, 'pitter.cmd')
    expect(spawnSync('cmd.exe', ['/d', '/c', file, 'fail'], { env }).status).toBe(3)
    // update가 자기 파일을 바꿔도 cmd가 새 내용을 이어 읽지 않는다.
    // 공백이 든 경로가 둘이면 cmd가 따옴표를 벗기므로 바꿀 파일은 환경 변수로 알린다.
    const original = readFileSync(file)
    const swap = { ...env, PITTER_TEST_SWAP: file }
    for (const [extra, status] of [
      [[], 0],
      [['fail'], 3],
    ] as const) {
      expect(spawnSync('cmd.exe', ['/d', '/c', file, ...extra], { env: swap }).status).toBe(status)
      expect(readFileSync(file, 'utf8')).toContain('exit /b 9')
      writeFileSync(file, original)
    }
    // 글자로 받지 않으면 PowerShell이 자기 진행 표시를 XML로 표준 오류에 섞는다(-OutputFormat Text).
    const script = `$ProgressPreference = 'SilentlyContinue'
$OutputEncoding = [Text.Encoding]::ASCII
'한글' | & '${join(d.paths.bin, 'pitter.ps1')}' 'q"q' '' 'a b' '-' 'fail'
"$LASTEXITCODE $($env:ELECTRON_RUN_AS_NODE) $($OutputEncoding.WebName)"`
    const ps = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-OutputFormat',
        'Text',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      { env },
    )
    const [json, after] = ps.stdout.toString().trim().split(/\r?\n/)
    expect(JSON.parse(json!)).toMatchObject({
      args: ['q"q', '', 'a b', '-', 'fail'],
      stdin: expect.stringContaining('한글'),
    })
    expect(after).toBe('3  us-ascii')
    // PowerShell이 덧붙이는 위치와 분류 없이 오류 글만 나온다.
    expect(ps.stderr.toString().trim()).toBe('오류 글')
  },
  30_000,
)

test.each<[string, (d: ReturnType<typeof device>) => void]>([
  [
    '실행 파일',
    (d) => {
      mkdirSync(d.paths.bin, { recursive: true })
      writeFileSync(join(d.paths.bin, 'pitter'), '#!/bin/sh\necho 남의 것\n')
    },
  ],
  [
    '스킬 폴더',
    (d) => {
      mkdirSync(join(d.paths.agents, 'pitter-tickets'), { recursive: true })
      writeFileSync(join(d.paths.agents, 'pitter-tickets/SKILL.md'), '남의 스킬')
    },
  ],
  [
    'Claude 스킬 폴더',
    (d) => {
      mkdirSync(join(d.paths.claude, 'pitter-tickets'), { recursive: true })
      writeFileSync(join(d.paths.claude, 'pitter-tickets/notes.md'), '남의 메모')
    },
  ],
])('남의 %s이 있으면 등록도 하지 않고 멈춘다', async (_name, put) => {
  for (const platform of ['darwin', 'win32'] as const) {
    const d = device(platform)
    put(d)
    const before = d.tree()
    const r = await d.install()
    expect(r.code).toBe(1)
    expect(r.err).toContain('Pitter가 만들지 않은')
    expect(d.calls).toEqual(['GET /bundle'])
    expect(d.tree()).toEqual(before)
  }
})

test.skipIf(WINDOWS)('Pitter 앱이 건 링크는 남의 것이다', async () => {
  const d = device()
  mkdirSync(d.paths.bin, { recursive: true })
  symlinkSync('/nonexistent/Pitter.app/pitter', join(d.paths.bin, 'pitter'))
  expect((await d.install()).code).toBe(1)
  expect(lstatSync(join(d.paths.bin, 'pitter')).isSymbolicLink()).toBe(true)
})

test.skipIf(WINDOWS)('Claude 스킬 폴더가 공용 폴더의 링크여도 설치한다', async () => {
  const d = device()
  mkdirSync(d.paths.agents, { recursive: true })
  mkdirSync(dirname(d.paths.claude), { recursive: true })
  symlinkSync(d.paths.agents, d.paths.claude)
  for (let i = 0; i < 2; i++) expect((await d.install()).code).toBe(0)
  expect(readFileSync(join(d.paths.claude, 'pitter-tickets/SKILL.md'), 'utf8')).toContain('안내')
})

test('코드가 틀리면 아무것도 바꾸지 않는다', async () => {
  const d = device('darwin', { '/claim': () => reply({ code: 'pairing_failed', message: '새 코드를 받는다.' }, 400) })
  const r = await d.install()
  expect(r).toMatchObject({ code: 1, err: '새 코드를 받는다.\n' })
  expect(d.tree()).toEqual({})
})

test('등록한 뒤 쓰지 못하면 새 코드로 다시 설치하게 한다', async () => {
  const d = device()
  mkdirSync(dirname(d.paths.dir), { recursive: true })
  writeFileSync(d.paths.dir, '')
  const r = await d.install()
  expect(r.code).toBe(1)
  expect(r.err).toContain('등록은 됐지만 설치하지 못했다')
  expect(r.err).toContain('새 코드로 다시 설치한다')
  expect(existsSync(join(d.paths.bin, 'pitter'))).toBe(false)
})

test.each(['../evil.mjs', '/etc/x', 'stubs/../../x/SKILL.md', 'skills/a\\..\\b.md', 'C:/x.md'])(
  '묶음의 파일 이름 %s는 거부한다',
  async (name) => {
    const d = device('darwin', { '/bundle': () => reply({ version: V1, files: { ...files, [name]: 'x' } }) })
    expect((await d.install()).code).toBe(1)
    expect(d.calls).toEqual(['GET /bundle'])
    expect(d.tree()).toEqual({})
  },
)

test.each(['http://mac.tail1.ts.net:47844', 'x'])('https가 아닌 주소 %s는 거부한다', async (url) => {
  const d = device()
  expect((await d.go('install', '--url', url, '--code', 'A')).code).toBe(2)
  expect(d.calls).toEqual([])
})

test('update는 접속 정보를 두고 명령과 스킬만 바꾼다', async () => {
  const d = device()
  await d.installed()
  const before = readFileSync(d.paths.connection, 'utf8')
  for (const version of [V2, '3'.repeat(16), '4'.repeat(16)]) {
    d.replies['/bundle'] = () =>
      reply({
        version,
        files: { ...files, 'krill.mjs': `// ${version}`, 'stubs/pitter-tickets/SKILL.md': `새 안내 ${version}` },
      })
    expect(await d.go('update')).toMatchObject({ code: 0, err: '' })
    expect(readFileSync(join(d.paths.dir, 'current'), 'utf8')).toBe(version)
    expect(readFileSync(join(d.paths.dir, 'versions', version, 'krill.mjs'), 'utf8')).toBe(`// ${version}`)
    expect(readFileSync(join(d.paths.agents, 'pitter-tickets/SKILL.md'), 'utf8')).toContain(`새 안내 ${version}`)
  }
  expect(readFileSync(d.paths.connection, 'utf8')).toBe(before)
  expect(d.calls).not.toContain('POST /claim')
  // 지금 것과 바로 앞 것만 남긴다.
  expect(readdirSync(join(d.paths.dir, 'versions')).sort()).toEqual(['3'.repeat(16), '4'.repeat(16)])
})

/** 이름을 바꾸기 전의 명령이 새 묶음을 받은 상태. 본문만 새것이고 pitter 실행 파일은 없다. */
const beforeRename = async (platform: 'darwin' | 'win32' = 'darwin') => {
  const d = device(platform)
  await d.installed()
  d.env.KRILL_CONNECTION = d.env.PITTER_CONNECTION
  delete d.env.PITTER_CONNECTION
  for (const name of readdirSync(d.paths.bin)) if (name.startsWith('pitter')) rmSync(join(d.paths.bin, name))
  const body = '안내\n\n<!-- Managed by krill install. Changes are lost on krill update. -->\n'
  mkdirSync(join(d.paths.agents, 'krill-tickets'), { recursive: true })
  writeFileSync(join(d.paths.agents, 'krill-tickets/SKILL.md'), body)
  if (platform === 'win32') {
    mkdirSync(join(d.paths.claude, 'krill-tickets'), { recursive: true })
    writeFileSync(join(d.paths.claude, 'krill-tickets/SKILL.md'), body)
  } else symlinkSync(join(d.paths.agents, 'krill-tickets'), join(d.paths.claude, 'krill-tickets'))
  return d
}

test.each(WINDOWS ? (['win32'] as const) : (['darwin', 'win32'] as const))(
  '%s에서 옛 이름의 명령으로 update하면 새 이름도 놓고 옛 스킬을 치운다',
  async (platform) => {
    const d = await beforeRename(platform)
    const old = Object.entries(d.tree()).filter(([f]) => f.startsWith('.local/bin/krill'))
    expect((await d.go('update')).out).toContain('pitter로 바뀌었다')
    const tree = d.tree()
    expect(Object.keys(tree)).toContain('.local/bin/pitter')
    expect(Object.keys(tree).filter((f) => f.includes('krill-tickets'))).toEqual([])
    expect(Object.keys(tree)).toContain('.agents/skills/pitter-tickets/SKILL.md')
    // 실행 중인 krill.cmd는 바꿔 끼울 수 없으므로 옛 실행 파일은 그대로여야 한다.
    expect(old.length).toBeGreaterThan(0)
    expect(old.every(([, body]) => /Managed by krill install/.test(body) && /KRILL_CONNECTION/.test(body))).toBe(true)
    for (const [f, body] of old) expect(tree[f]).toBe(body)
    expect((await d.go('update')).out).toBe('이미 최신 버전이다.\n')
  },
)

test('사용자가 만든 옛 이름의 스킬은 지우지 않는다', async () => {
  const d = await beforeRename()
  writeFileSync(join(d.paths.agents, 'krill-tickets/SKILL.md'), '내가 쓴 스킬')
  expect((await d.go('update')).code).toBe(0)
  expect(readFileSync(join(d.paths.agents, 'krill-tickets/SKILL.md'), 'utf8')).toBe('내가 쓴 스킬')
})

test('pitter 실행 파일이 없으면 한 번 더 update하라고 알린다', async () => {
  const d = await beforeRename()
  d.replies['/cli/v1/hosts'] = () => reply({ hosts: [] })
  expect((await d.go('host', 'list')).err).toContain('krill update 를 한 번 더 실행한다')
  await d.go('update')
  expect((await d.go('host', 'list')).err).toBe('')
})

test('update가 중간에 실패해도 앞 버전이 실행된다', async () => {
  const d = device()
  await d.installed()
  d.replies['/bundle'] = () => reply({ version: V2, files })
  // 새 버전 폴더 자리를 파일로 막는다.
  writeFileSync(join(d.paths.dir, 'versions', V2), '')
  const r = await d.go('update')
  expect(r.code).toBe(1)
  expect(r.err).toContain('바꾸지 못했다')
  expect(readFileSync(join(d.paths.dir, 'current'), 'utf8')).toBe(V1)
  expect(existsSync(join(d.paths.dir, 'versions', V1, 'krill.mjs'))).toBe(true)
})

test('앱이 있는 컴퓨터에서는 update가 필요 없다', async () => {
  const d = device()
  const r = await d.go('update')
  expect(r.code).toBe(1)
  expect(r.err).toContain('Pitter 앱')
  expect(d.calls).toEqual([])
})

test('맥북의 버전이 다르면 표준 오류로만 한 번 알린다', async () => {
  const d = device()
  await d.installed()
  expect(await d.go('ticket', 'list', '--json')).toEqual({ code: 0, out: '{"tickets":[]}\n', err: '' })
  d.replies['/cli/v1/tickets'] = () => reply({ tickets: [] }, 200, V2)
  const r = await d.go('ticket', 'list', '--json')
  expect(r.out).toBe('{"tickets":[]}\n')
  expect(r.err.match(/pitter update/g)).toHaveLength(1)
  let n = 0
  const wait = { hostId: 'h1', host: 'mac', requestId: REQUEST }
  d.replies[`/cli/v1/requests/${REQUEST}/wait`] = () =>
    reply(
      {
        wait: n++
          ? { ...wait, status: 'done', outcome: 'success', shared: false }
          : { ...wait, status: 'timed_out', stage: 'queued' },
      },
      200,
      V2,
    )
  const long = await d.go('session', 'wait', REQUEST, '--timeout', '600')
  expect(n).toBe(2)
  expect(long.err.match(/pitter update/g)).toHaveLength(1)
})

const fails = (e: Error) => () => Promise.reject(e)

test.each<[string, Reply, string]>([
  ...['ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT'].map(
    (c): [string, Reply, string] => [c, fails(netError(c)), '맥북의 Pitter에 연결되지 않는다'],
  ),
  ['502', () => reply('<html>Bad Gateway', 502), '맥북의 Pitter에 연결되지 않는다'],
  ['401', () => reply({ code: 'unauthorized', message: 'x' }, 401), '등록이 해제됐다'],
  ['403', () => reply({ code: 'forbidden', message: '서버 문구 그대로.' }, 403), '서버 문구 그대로.\n'],
])('다른 기기에서 %s', async (_name, answer, text) => {
  const d = device()
  await d.installed()
  d.replies['/cli/v1/tickets'] = answer
  const r = await d.go('ticket', 'list')
  expect(r.code).toBe(1)
  expect(r.err).toContain(text)
  expect(r.err).not.toContain('앱이 꺼져 있다')
})

test.each<[string, Reply, boolean]>([
  ['ECONNRESET', fails(netError('ECONNRESET')), true],
  ['시간 초과', fails(new DOMException('', 'TimeoutError')), true],
  ['502', () => reply('', 502), true],
  ['ECONNREFUSED', fails(netError('ECONNREFUSED')), false],
])('보내는 명령의 %s', async (_name, answer, unknown) => {
  const d = device()
  await d.installed()
  d.replies['/cli/v1/sessions/s1/messages'] = answer
  const r = await d.go('session', 'send', 's1', '--body-file', '-')
  expect(r.code).toBe(1)
  expect(r.err.includes(`--retry ${REQUEST}`)).toBe(unknown)
})

test('접속 정보가 없거나 https가 아니면 다시 설치하게 한다', async () => {
  const d = device()
  await d.installed()
  writeFileSync(d.paths.connection, JSON.stringify({ v: 1, url: 'http://mac', token: 'device-token' }))
  const r = await d.go('ticket', 'list')
  expect(r.code).toBe(1)
  expect(r.err).toContain('다시 설치한다')
  expect(r.err).not.toContain('device-token')
  d.env.PITTER_CONNECTION = join(d.home, 'none.json')
  expect((await d.go('ticket', 'list')).err).toContain('다시 설치한다')
  expect(d.calls).toEqual([])
})

test('마지막 기기를 해제하면 문이 닫히므로, 연결되지 않을 때 해제됐을 수 있다고도 알린다', async () => {
  const d = device()
  await d.installed()
  d.replies['/cli/v1/tickets'] = fails(netError('ECONNREFUSED'))
  expect((await d.go('ticket', 'list')).err).toContain('등록이 해제되지 않았는지')
})

test('브라우저 명령은 다른 기기에서 묻지 않고 거절한다', async () => {
  const d = device()
  await d.installed()
  const r = await d.go('browser', 'list')
  expect(r.code).toBe(1)
  expect(r.err).toContain('Pitter 앱이 있는 컴퓨터에서만')
  expect(d.calls).toEqual([])
  expect((await d.go('browser', '--help')).code).toBe(0)
})

// Node fetch는 연결을 10초 남짓 기다린다. 그보다 먼저 포기하면 맥북이 잠든 것인지 알 수 없다.
test('맥북이 답하지 않으면 잠들었을 수 있다고 알린다', async () => {
  const d = device()
  await d.installed()
  const limit = vi.spyOn(AbortSignal, 'timeout')
  d.replies['/cli/v1/tickets'] = fails(new DOMException('', 'TimeoutError'))
  const r = await d.go('ticket', 'list')
  expect(limit.mock.calls[0]![0]).toBeGreaterThanOrEqual(15_000)
  limit.mockRestore()
  expect(r.code).toBe(1)
  expect(r.err).toContain('맥북의 Pitter에 연결되지 않는다')
})

test('update는 내용이 같은 실행 파일을 다시 쓰지 않는다', async () => {
  // Git Bash는 실행 파일을 연 채로 update를 기다린다. Windows에서는 열린 파일을 바꿔 끼울 수 없다.
  const d = device('win32')
  await d.installed()
  const bins = readdirSync(d.paths.bin).map((f) => join(d.paths.bin, f))
  const ids = () => bins.map((f) => statSync(f, { bigint: true }).ino)
  const before = ids()
  d.replies['/bundle'] = () => reply({ version: V2, files })
  expect((await d.go('update')).code).toBe(0)
  expect(ids()).toEqual(before)
  writeFileSync(bins[0]!, readFileSync(bins[0]!, 'utf8') + '\n# 옛 내용\n')
  expect((await d.go('update')).code).toBe(0)
  expect(readFileSync(bins[0]!, 'utf8')).not.toContain('옛 내용')
})

test.runIf(WINDOWS)(
  '스크립트 실행이 막힌 PowerShell에는 설치하지 않고 푸는 법을 알린다',
  () => {
    const install = readFileSync(new URL('../install/install.ps1', import.meta.url), 'utf8')
    const go = (policy: string) =>
      spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-EncodedCommand',
          Buffer.from(
            `function Get-ExecutionPolicy { param([switch]$List) [pscustomobject]@{ Scope = 'Process'; ExecutionPolicy = 'Bypass' }, [pscustomobject]@{ Scope = 'LocalMachine'; ExecutionPolicy = '${policy}' } }
function Invoke-WebRequest { [Console]::Error.WriteLine('DOWNLOAD'); throw 'stop' }
function Test-Path { $true }
& ([scriptblock]::Create([IO.File]::ReadAllText($env:PITTER_TEST_SCRIPT))) CODE`,
            'utf16le',
          ).toString('base64'),
        ],
        { env: { ...process.env, PITTER_TEST_SCRIPT: join(d, 'install.ps1') } },
      ).stderr.toString()
    const d = mkdtempSync(join(tmpdir(), 'krill-ps-'))
    writeFileSync(join(d, 'install.ps1'), install)
    expect(go('Restricted')).toContain('Set-ExecutionPolicy')
    expect(go('Restricted')).not.toContain('DOWNLOAD')
    expect(go('RemoteSigned')).toContain('DOWNLOAD')
  },
  60_000,
)
