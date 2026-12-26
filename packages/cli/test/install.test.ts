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
/** A command that prints the arguments and environment it received. */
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
/** The Electron used by the desktop app tests. */
const electron = () =>
  createRequire(new URL('../../../apps/desktop/package.json', import.meta.url))('electron') as string
const files = {
  'krill.mjs': ECHO,
  'skills/pitter-tickets.md': '# Body',
  'stubs/pitter-tickets/SKILL.md': '---\nname: pitter-tickets\n---\n\nGuide\n',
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
      stdin: async () => 'text',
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
  /** All files under the home folder and their contents. */
  const tree = () => {
    const found: Record<string, string> = {}
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, e.name)
        if (e.isDirectory()) walk(path)
        else
          found[relative(home, path).replaceAll('\\', '/')] = e.isSymbolicLink() ? '(link)' : readFileSync(path, 'utf8')
      }
    }
    walk(home)
    return found
  }
  /** Passes the connection info like an installed command does. */
  const installed = async () => {
    expect((await install()).code).toBe(0)
    env.PITTER_CONNECTION = paths.connection
    calls.length = 0
  }
  return { home, env, paths, calls, bodies, replies, go, install, installed, tree }
}

test.skipIf(WINDOWS)('installs on macOS for the first time', async () => {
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

  // The installed launcher is not affected by the caller's environment and passes on arguments, standard input and the exit code.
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

test('on Windows, places three launchers per name and copies of the skills', async () => {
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
  // Without a BOM, PowerShell 5.1 garbles Hangul, and for cmd only ASCII and CRLF are safe.
  for (const name of ['pitter', 'krill']) {
    expect(tree[`.local/bin/${name}.ps1`]).toMatch(/^\uFEFF/)
    expect(tree[`.local/bin/${name}.cmd`]).not.toMatch(/[^\r]\n/)
    expect(tree[`.local/bin/${name}`]).not.toContain('\r')
  }
})

test.skipIf(WINDOWS)('the launcher for Git Bash converts only file arguments to Windows paths', async () => {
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
  'runs in cmd and PowerShell on Windows',
  async () => {
    // Runs with Electron, which is a windowed program like Orca.
    const d = device('win32', {}, electron())
    expect(await d.install()).toMatchObject({ code: 0 })
    const env = { ...process.env, LOCALAPPDATA: d.env.LOCALAPPDATA }
    const cmd = execFileSync('cmd.exe', ['/d', '/c', join(d.paths.bin, 'pitter.cmd'), 'one', 'two'], { env })
    expect(JSON.parse(cmd.toString())).toMatchObject({ args: ['one', 'two'], node: '1' })
    const file = join(d.paths.bin, 'pitter.cmd')
    expect(spawnSync('cmd.exe', ['/d', '/c', file, 'fail'], { env }).status).toBe(3)
    // Even if update changes the file itself, cmd does not go on to read the new content.
    // With two paths that contain spaces, cmd strips the quotes, so the file to change is passed in an environment variable.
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
    // Unless the output is taken as text, PowerShell mixes its own progress display into standard error as XML (-OutputFormat Text).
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
    // Only the error text comes out, without the position and category that PowerShell adds.
    expect(ps.stderr.toString().trim()).toBe('오류 글')
  },
  30_000,
)

test.each<[string, (d: ReturnType<typeof device>) => void]>([
  [
    'launcher',
    (d) => {
      mkdirSync(d.paths.bin, { recursive: true })
      writeFileSync(join(d.paths.bin, 'pitter'), '#!/bin/sh\necho not ours\n')
    },
  ],
  [
    'skill folder',
    (d) => {
      mkdirSync(join(d.paths.agents, 'pitter-tickets'), { recursive: true })
      writeFileSync(join(d.paths.agents, 'pitter-tickets/SKILL.md'), 'skill of another tool')
    },
  ],
  [
    'Claude skill folder',
    (d) => {
      mkdirSync(join(d.paths.claude, 'pitter-tickets'), { recursive: true })
      writeFileSync(join(d.paths.claude, 'pitter-tickets/notes.md'), 'note of someone else')
    },
  ],
])('stops without registering when there is a %s that is not ours', async (_name, put) => {
  for (const platform of ['darwin', 'win32'] as const) {
    const d = device(platform)
    put(d)
    const before = d.tree()
    const r = await d.install()
    expect(r.code).toBe(1)
    expect(r.err).toContain('Pitter did not create')
    expect(d.calls).toEqual(['GET /bundle'])
    expect(d.tree()).toEqual(before)
  }
})

test.skipIf(WINDOWS)('a link made by the Pitter app is not ours', async () => {
  const d = device()
  mkdirSync(d.paths.bin, { recursive: true })
  symlinkSync('/nonexistent/Pitter.app/pitter', join(d.paths.bin, 'pitter'))
  expect((await d.install()).code).toBe(1)
  expect(lstatSync(join(d.paths.bin, 'pitter')).isSymbolicLink()).toBe(true)
})

test.skipIf(WINDOWS)('installs even when the Claude skill folder is a link to the shared folder', async () => {
  const d = device()
  mkdirSync(d.paths.agents, { recursive: true })
  mkdirSync(dirname(d.paths.claude), { recursive: true })
  symlinkSync(d.paths.agents, d.paths.claude)
  for (let i = 0; i < 2; i++) expect((await d.install()).code).toBe(0)
  expect(readFileSync(join(d.paths.claude, 'pitter-tickets/SKILL.md'), 'utf8')).toContain('Guide')
})

test('changes nothing when the code is wrong', async () => {
  const d = device('darwin', { '/claim': () => reply({ code: 'pairing_failed', message: 'Get a new code.' }, 400) })
  const r = await d.install()
  expect(r).toMatchObject({ code: 1, err: 'Get a new code.\n' })
  expect(d.tree()).toEqual({})
})

test('when writing fails after registration, says to install again with a new code', async () => {
  const d = device()
  mkdirSync(dirname(d.paths.dir), { recursive: true })
  writeFileSync(d.paths.dir, '')
  const r = await d.install()
  expect(r.code).toBe(1)
  expect(r.err).toContain('Registered, but could not install')
  expect(r.err).toContain('Install again with a new code')
  expect(existsSync(join(d.paths.bin, 'pitter'))).toBe(false)
})

test.each(['../evil.mjs', '/etc/x', 'stubs/../../x/SKILL.md', 'skills/a\\..\\b.md', 'C:/x.md'])(
  'rejects the file name %s in the bundle',
  async (name) => {
    const d = device('darwin', { '/bundle': () => reply({ version: V1, files: { ...files, [name]: 'x' } }) })
    expect((await d.install()).code).toBe(1)
    expect(d.calls).toEqual(['GET /bundle'])
    expect(d.tree()).toEqual({})
  },
)

test.each(['http://mac.tail1.ts.net:47844', 'x'])('rejects the address %s, which is not https', async (url) => {
  const d = device()
  expect((await d.go('install', '--url', url, '--code', 'A')).code).toBe(2)
  expect(d.calls).toEqual([])
})

test('update keeps the connection info and changes only the command and skills', async () => {
  const d = device()
  await d.installed()
  const before = readFileSync(d.paths.connection, 'utf8')
  for (const version of [V2, '3'.repeat(16), '4'.repeat(16)]) {
    d.replies['/bundle'] = () =>
      reply({
        version,
        files: { ...files, 'krill.mjs': `// ${version}`, 'stubs/pitter-tickets/SKILL.md': `New guide ${version}` },
      })
    expect(await d.go('update')).toMatchObject({ code: 0, err: '' })
    expect(readFileSync(join(d.paths.dir, 'current'), 'utf8')).toBe(version)
    expect(readFileSync(join(d.paths.dir, 'versions', version, 'krill.mjs'), 'utf8')).toBe(`// ${version}`)
    expect(readFileSync(join(d.paths.agents, 'pitter-tickets/SKILL.md'), 'utf8')).toContain(`New guide ${version}`)
  }
  expect(readFileSync(d.paths.connection, 'utf8')).toBe(before)
  expect(d.calls).not.toContain('POST /claim')
  // Keeps only the current and the previous version.
  expect(readdirSync(join(d.paths.dir, 'versions')).sort()).toEqual(['3'.repeat(16), '4'.repeat(16)])
})

/** The state after a command from before the rename received the new bundle. Only the body is new, and there is no pitter launcher. */
const beforeRename = async (platform: 'darwin' | 'win32' = 'darwin') => {
  const d = device(platform)
  await d.installed()
  d.env.KRILL_CONNECTION = d.env.PITTER_CONNECTION
  delete d.env.PITTER_CONNECTION
  for (const name of readdirSync(d.paths.bin)) if (name.startsWith('pitter')) rmSync(join(d.paths.bin, name))
  const body = 'Guide\n\n<!-- Managed by krill install. Changes are lost on krill update. -->\n'
  mkdirSync(join(d.paths.agents, 'krill-tickets'), { recursive: true })
  writeFileSync(join(d.paths.agents, 'krill-tickets/SKILL.md'), body)
  if (platform === 'win32') {
    mkdirSync(join(d.paths.claude, 'krill-tickets'), { recursive: true })
    writeFileSync(join(d.paths.claude, 'krill-tickets/SKILL.md'), body)
  } else symlinkSync(join(d.paths.agents, 'krill-tickets'), join(d.paths.claude, 'krill-tickets'))
  return d
}

test.each(WINDOWS ? (['win32'] as const) : (['darwin', 'win32'] as const))(
  'on %s, update from a command with the old name also places the new name and removes the old skills',
  async (platform) => {
    const d = await beforeRename(platform)
    const old = Object.entries(d.tree()).filter(([f]) => f.startsWith('.local/bin/krill'))
    expect((await d.go('update')).out).toContain('now called pitter')
    const tree = d.tree()
    expect(Object.keys(tree)).toContain('.local/bin/pitter')
    expect(Object.keys(tree).filter((f) => f.includes('krill-tickets'))).toEqual([])
    expect(Object.keys(tree)).toContain('.agents/skills/pitter-tickets/SKILL.md')
    // A running krill.cmd cannot be swapped, so the old launcher must stay the same.
    expect(old.length).toBeGreaterThan(0)
    expect(old.every(([, body]) => /Managed by krill install/.test(body) && /KRILL_CONNECTION/.test(body))).toBe(true)
    for (const [f, body] of old) expect(tree[f]).toBe(body)
    expect((await d.go('update')).out).toBe('Already the latest version.\n')
  },
)

test('does not delete skills with the old name that the user made', async () => {
  const d = await beforeRename()
  writeFileSync(join(d.paths.agents, 'krill-tickets/SKILL.md'), 'A skill I wrote')
  expect((await d.go('update')).code).toBe(0)
  expect(readFileSync(join(d.paths.agents, 'krill-tickets/SKILL.md'), 'utf8')).toBe('A skill I wrote')
})

test('says to update once more when there is no pitter launcher', async () => {
  const d = await beforeRename()
  d.replies['/cli/v1/hosts'] = () => reply({ hosts: [] })
  expect((await d.go('host', 'list')).err).toContain('Run krill update once more')
  await d.go('update')
  expect((await d.go('host', 'list')).err).toBe('')
})

test('the previous version still runs when update fails midway', async () => {
  const d = device()
  await d.installed()
  d.replies['/bundle'] = () => reply({ version: V2, files })
  // Blocks the place of the new version folder with a file.
  writeFileSync(join(d.paths.dir, 'versions', V2), '')
  const r = await d.go('update')
  expect(r.code).toBe(1)
  expect(r.err).toContain('Could not switch')
  expect(readFileSync(join(d.paths.dir, 'current'), 'utf8')).toBe(V1)
  expect(existsSync(join(d.paths.dir, 'versions', V1, 'krill.mjs'))).toBe(true)
})

test('update is not needed on the computer that has the app', async () => {
  const d = device()
  const r = await d.go('update')
  expect(r.code).toBe(1)
  expect(r.err).toContain('Pitter app')
  expect(d.calls).toEqual([])
})

test('when the version on the local Mac differs, says so once and only on standard error', async () => {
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
    (c): [string, Reply, string] => [c, fails(netError(c)), "Cannot connect to Pitter on the user's Mac"],
  ),
  ['502', () => reply('<html>Bad Gateway', 502), "Cannot connect to Pitter on the user's Mac"],
  ['401', () => reply({ code: 'unauthorized', message: 'x' }, 401), 'was revoked'],
  ['403', () => reply({ code: 'forbidden', message: 'Server text as is.' }, 403), 'Server text as is.\n'],
])('from another device: %s', async (_name, answer, text) => {
  const d = device()
  await d.installed()
  d.replies['/cli/v1/tickets'] = answer
  const r = await d.go('ticket', 'list')
  expect(r.code).toBe(1)
  expect(r.err).toContain(text)
  expect(r.err).not.toContain('The Pitter app is not running')
})

test.each<[string, Reply, boolean]>([
  ['ECONNRESET', fails(netError('ECONNRESET')), true],
  ['timeout', fails(new DOMException('', 'TimeoutError')), true],
  ['502', () => reply('', 502), true],
  ['ECONNREFUSED', fails(netError('ECONNREFUSED')), false],
])('%s for a sending command', async (_name, answer, unknown) => {
  const d = device()
  await d.installed()
  d.replies['/cli/v1/sessions/s1/messages'] = answer
  const r = await d.go('session', 'send', 's1', '--body-file', '-')
  expect(r.code).toBe(1)
  expect(r.err.includes(`--retry ${REQUEST}`)).toBe(unknown)
})

test('says to install again when the connection info is missing or not https', async () => {
  const d = device()
  await d.installed()
  writeFileSync(d.paths.connection, JSON.stringify({ v: 1, url: 'http://mac', token: 'device-token' }))
  const r = await d.go('ticket', 'list')
  expect(r.code).toBe(1)
  expect(r.err).toContain('Install again')
  expect(r.err).not.toContain('device-token')
  d.env.PITTER_CONNECTION = join(d.home, 'none.json')
  expect((await d.go('ticket', 'list')).err).toContain('Install again')
  expect(d.calls).toEqual([])
})

test('revoking the last device closes the door, so a failed connection also says that the device may have been revoked', async () => {
  const d = device()
  await d.installed()
  d.replies['/cli/v1/tickets'] = fails(netError('ECONNREFUSED'))
  expect((await d.go('ticket', 'list')).err).toContain('this device was not revoked')
})

test('browser commands are refused on another device without asking', async () => {
  const d = device()
  await d.installed()
  const r = await d.go('browser', 'list')
  expect(r.code).toBe(1)
  expect(r.err).toContain('commands work only on the computer that has the Pitter app')
  expect(d.calls).toEqual([])
  expect((await d.go('browser', '--help')).code).toBe(0)
})

// Node fetch waits a little over 10 seconds for a connection. Giving up earlier would hide that the local Mac is asleep.
test('when the local Mac does not answer, says that it may be asleep', async () => {
  const d = device()
  await d.installed()
  const limit = vi.spyOn(AbortSignal, 'timeout')
  d.replies['/cli/v1/tickets'] = fails(new DOMException('', 'TimeoutError'))
  const r = await d.go('ticket', 'list')
  expect(limit.mock.calls[0]![0]).toBeGreaterThanOrEqual(15_000)
  limit.mockRestore()
  expect(r.code).toBe(1)
  expect(r.err).toContain("Cannot connect to Pitter on the user's Mac")
})

test('update does not rewrite a launcher with the same content', async () => {
  // Git Bash waits for update with the launcher open. On Windows, an open file cannot be swapped.
  const d = device('win32')
  await d.installed()
  const bins = readdirSync(d.paths.bin).map((f) => join(d.paths.bin, f))
  const ids = () => bins.map((f) => statSync(f, { bigint: true }).ino)
  const before = ids()
  d.replies['/bundle'] = () => reply({ version: V2, files })
  expect((await d.go('update')).code).toBe(0)
  expect(ids()).toEqual(before)
  writeFileSync(bins[0]!, readFileSync(bins[0]!, 'utf8') + '\n# old content\n')
  expect((await d.go('update')).code).toBe(0)
  expect(readFileSync(bins[0]!, 'utf8')).not.toContain('old content')
})

test.runIf(WINDOWS)(
  'does not install where PowerShell blocks scripts, and says how to allow them',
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
