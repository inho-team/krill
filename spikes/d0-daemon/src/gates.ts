/**
 * D0 관문. 결과는 관문마다 JSON 한 줄이다.
 *   gates.mjs [--only 이름] [--system-conpty]
 *   gates.mjs --hold <폴더>    셸을 띄워 두고 끝난다
 *   gates.mjs --resume <폴더>  그 셸에 다시 붙어 확인하고 정리한다
 */
import { execFile } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { spawnDaemon, type Daemon, type DaemonFiles, type Shell } from './daemon-process.js'
import { descendants, isAlive, processes } from './processes.js'

type Detail = Record<string, unknown>
type Gate = (dir: string) => Promise<{ pass: boolean; detail: Detail }>

const here = dirname(fileURLToPath(import.meta.url))
const win = process.platform === 'win32'
const args = process.argv.slice(2)
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

const conptyDllPath = join(here, 'bin/conpty/conpty.dll')
const files: DaemonFiles = {
  script: join(here, 'daemon-main.mjs'),
  binary: win ? join(here, 'bin/orca-terminal-host.exe') : join(here, 'host/darwin/orca-terminal-host'),
  ...(win && !args.includes('--system-conpty') ? { conptyDllPath } : {}),
}

const UTF8 = '[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)'
const shell = (cwd: string): Shell =>
  win
    ? {
        file: join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'),
        args: ['-NoLogo', '-NoProfile', '-NoExit', '-Command', UTF8],
        cwd,
      }
    : { file: '/bin/sh', args: [], cwd }
const ENTER = win ? '\r' : '\n'
const PROMPT = win ? /PS [^\n]*>/ : /[$#] ?$/m
/** 결과 문자열은 명령 줄에 그대로 나오지 않게 쪼갠다. 입력 메아리를 출력으로 세지 않기 위해서다. */
const print = (a: string, b: string) => (win ? `Write-Output ('${a}'+'${b}')` : `printf '%s%s\\n' '${a}' '${b}'`)
const pause = (seconds: number) => (win ? `Start-Sleep ${seconds}` : `sleep ${seconds}`)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) return false
    await sleep(20)
  }
  return true
}
const count = (text: string, part: string) => text.split(part).length - 1
const ready = async (d: Daemon, id: string) => {
  if (!(await until(async () => PROMPT.test(await d.screen(id)), 15_000))) throw new Error('프롬프트가 나오지 않았다')
}
const shows = (d: Daemon, id: string, text: string, ms = 10_000) =>
  until(async () => (await d.screen(id)).includes(text), ms)

const reattach: Gate = async (dir) => {
  const a = await spawnDaemon(dir, files)
  const s = await a.create(shell(dir))
  await ready(a, s.id)
  await a.write(s.id, `${pause(1)}; ${print('GAP', '-42')}${ENTER}`)
  await a.screen(s.id)
  await a.kill()
  await sleep(2500)
  const b = await spawnDaemon(dir, files)
  const after = (await b.list())[0]
  const gapLines = count(await b.screen(s.id), 'GAP-42')
  await b.write(s.id, `${print('BACK', '-42')}${ENTER}`)
  const input = await shows(b, s.id, 'BACK-42')
  await b.shutdown()
  const samePid = after?.pid === s.pid && after.alive
  return {
    pass: samePid && after.gap === false && gapLines === 1 && input && a.hostPid === b.hostPid,
    detail: { samePid, gap: after?.gap, gapLines, input, sameHost: a.hostPid === b.hostPid, systemConpty: s.systemConpty },
  }
}

const launcherExit: Gate = async (dir) => {
  await promisify(execFile)(
    process.execPath,
    [fileURLToPath(import.meta.url), '--hold', dir, ...(args.includes('--system-conpty') ? ['--system-conpty'] : [])],
    { windowsHide: true },
  )
  const held = readHold(dir)
  await sleep(5000)
  const alive = { daemon: isAlive(held.daemonPid), host: isAlive(held.hostPid), shell: isAlive(held.shellPid) }
  // 방금 우리가 띄운 데몬이다. 다시 붙어 보려고 끝낸다.
  if (alive.daemon) process.kill(held.daemonPid, 'SIGKILL')
  const resumed = await resume(dir)
  return { pass: alive.host && alive.shell && resumed.pass, detail: { alive, ...resumed.detail } }
}

const swapVersion: Gate = async (dir) => {
  const version = (name: string): DaemonFiles => {
    const at = join(dir, name)
    mkdirSync(at)
    const script = join(at, 'daemon-main.mjs')
    const binary = join(at, win ? 'orca-terminal-host.exe' : 'orca-terminal-host')
    copyFileSync(files.script, script)
    copyFileSync(files.binary, binary)
    return { ...files, script, binary }
  }
  const state = join(dir, 'state')
  const a = await spawnDaemon(state, version('v1'))
  const s = await a.create(shell(dir))
  await ready(a, s.id)
  await a.kill()
  rmSync(join(dir, 'v1/daemon-main.mjs'))
  const b = await spawnDaemon(state, version('v2'))
  const after = (await b.list())[0]
  await b.write(s.id, `${print('SWAP', '-42')}${ENTER}`)
  const input = await shows(b, s.id, 'SWAP-42')
  await b.shutdown()
  const samePid = after?.pid === s.pid && after.alive
  return { pass: samePid && input, detail: { samePid, input } }
}

const firstPrompt: Gate = async (dir) => {
  const d = await spawnDaemon(dir, files)
  const times: number[] = []
  for (let i = 0; i < 10; i++) {
    const from = performance.now()
    const s = await d.create(shell(dir))
    await ready(d, s.id)
    times.push(Math.round(performance.now() - from))
    await d.close(s.id)
  }
  await d.shutdown()
  const max = Math.max(...times)
  return { pass: max <= 2000, detail: { max, times } }
}

const korean: Gate = async (dir) => {
  const cwd = join(dir, '한글 폴더')
  mkdirSync(cwd)
  writeFileSync(join(cwd, 'native.cjs'), "process.stdout.write('파이프 \\u{1F642} 글자\\n')")
  const d = await spawnDaemon(join(dir, 'state'), files)
  const s = await d.create(shell(cwd))
  await ready(d, s.id)
  await d.write(s.id, `${print('한', '글 🙂 끝')}${ENTER}`)
  const direct = await shows(d, s.id, '한글 🙂 끝')
  const node = win ? `& '${process.execPath}'` : `'${process.execPath}'`
  await d.write(s.id, `${node} native.cjs | ${win ? 'ForEach-Object { $_ }' : 'cat'}${ENTER}`)
  const piped = await shows(d, s.id, '파이프 🙂 글자')
  await d.write(s.id, win ? `Write-Output ('<'+(Split-Path -Leaf (Get-Location))+'>')${ENTER}` : `echo "<$(basename "$PWD")>"${ENTER}`)
  const folder = await shows(d, s.id, '<한글 폴더>')
  const tail = direct && piped && folder ? undefined : (await d.screen(s.id)).split('\n').slice(-6).map(hidePaths)
  await d.shutdown()
  return { pass: direct && piped && folder, detail: { direct, piped, folder, ...(tail ? { tail } : {}) } }
}

const ctrlC: Gate = async (dir) => {
  const d = await spawnDaemon(dir, files)
  const s = await d.create(shell(dir))
  await ready(d, s.id)
  const results: Record<string, number | false> = {}
  for (const [name, command] of [
    ['sleep', pause(60)],
    ['native', win ? 'ping -t 127.0.0.1' : 'ping 127.0.0.1'],
  ] as const) {
    await d.write(s.id, command + ENTER)
    await sleep(1500)
    const from = performance.now()
    await d.write(s.id, '\x03')
    await sleep(100)
    await d.write(s.id, `${print(`${name}-`, 'done')}${ENTER}`)
    results[name] = (await shows(d, s.id, `${name}-done`, 3000)) && Math.round(performance.now() - from)
  }
  await d.shutdown()
  return { pass: Object.values(results).every((r) => r !== false), detail: results }
}

const leak: Gate = async (dir) => {
  const total = 200
  const batch = 10
  const d = await spawnDaemon(dir, files)
  const snapshot = async () => {
    const all = await processes()
    return { children: descendants(all, d.hostPid), hostRssMb: all.find((p) => p.pid === d.hostPid)?.rssMb }
  }
  const before = await snapshot()
  let stuck = 0
  for (let done = 0; done < total; done += batch) {
    const ids = (await Promise.all(Array.from({ length: batch }, () => d.create(shell(dir))))).map((s) => s.id)
    for (const id of ids) await d.write(id, `exit${ENTER}`)
    await until(async () => (await d.list()).every((s) => !s.alive), 20_000)
    stuck += (await d.list()).filter((s) => s.alive).length
    for (const id of ids) await d.close(id)
  }
  let after = await snapshot()
  for (let i = 0; i < 5 && after.children.length > before.children.length; i++) {
    await sleep(1000)
    after = await snapshot()
  }
  const names: Record<string, number> = {}
  for (const p of after.children) names[p.name] = (names[p.name] ?? 0) + 1
  await d.shutdown()
  return {
    pass: stuck === 0 && after.children.length === before.children.length,
    detail: { total, stuck, before: before.children.length, after: after.children.length, names, hostRssMb: [before.hostRssMb, after.hostRssMb] },
  }
}

const closeTree: Gate = async (dir) => {
  writeFileSync(join(dir, 'child.cjs'), "console.log('CHILD=' + process.pid); setTimeout(() => {}, 60000)")
  const d = await spawnDaemon(join(dir, 'state'), files)
  const s = await d.create(shell(dir))
  await ready(d, s.id)
  await d.write(s.id, `${win ? '& ' : ''}'${process.execPath}' child.cjs${ENTER}`)
  const pid = async () => Number(/CHILD=(\d+)/.exec(await d.screen(s.id))?.[1] ?? 0)
  const started = await until(async () => (await pid()) > 0, 10_000)
  const child = await pid()
  const before = started && isAlive(child)
  await d.close(s.id)
  const gone = await until(() => !isAlive(child) && !isAlive(s.pid), 5000)
  await d.shutdown()
  return { pass: before && gone, detail: { childStarted: before, gone } }
}

type Hold = { daemonPid: number; hostPid: number; shellPid: number; id: string }
const readHold = (dir: string) => JSON.parse(readFileSync(join(dir, 'hold.json'), 'utf8')) as Hold

async function hold(dir: string): Promise<void> {
  mkdirSync(dir, { recursive: true })
  const d = await spawnDaemon(dir, files, true)
  const s = await d.create(shell(dir))
  await ready(d, s.id)
  const held: Hold = { daemonPid: d.pid, hostPid: d.hostPid, shellPid: s.pid, id: s.id }
  writeFileSync(join(dir, 'hold.json'), JSON.stringify(held))
}

async function resume(dir: string): Promise<{ pass: boolean; detail: Detail }> {
  const held = readHold(dir)
  const hostAlive = isAlive(held.hostPid)
  const daemonAlive = isAlive(held.daemonPid)
  const d = await spawnDaemon(dir, files)
  const s = (await d.list()).find((x) => x.id === held.id)
  const samePid = s?.pid === held.shellPid && s.alive
  let input = false
  if (samePid) {
    await d.write(held.id, `${print('HELD', '-42')}${ENTER}`)
    input = await shows(d, held.id, 'HELD-42')
  }
  await d.shutdown()
  return { pass: samePid && input, detail: { daemonAlive, hostAlive, samePid, input } }
}

/** 결과에 사용자 이름이 든 경로를 남기지 않는다. */
const hidePaths = (text: string) => text.replace(/[A-Za-z]:\\[^>\n"']*|\/(Users|home|private|var)\/[^\s>"']*/g, '<경로>')

const gates: Record<string, Gate> = {
  reattach,
  'launcher-exit': launcherExit,
  'swap-version': swapVersion,
  'first-prompt': firstPrompt,
  korean,
  'ctrl-c': ctrlC,
  leak,
  'close-tree': closeTree,
}

async function runGate(name: string): Promise<boolean> {
  const dir = mkdtempSync(join(win ? here : tmpdir(), 'd0-'))
  const from = performance.now()
  let result: { pass: boolean; detail: Detail }
  try {
    result = await gates[name]!(dir)
  } catch (e) {
    result = { pass: false, detail: { error: hidePaths((e as Error).message) } }
  }
  console.log(JSON.stringify({ gate: name, pass: result.pass, ms: Math.round(performance.now() - from), detail: result.detail }))
  // 실패한 관문의 폴더에는 원인을 볼 기록이 있으므로 남긴다.
  if (result.pass) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  return result.pass
}

const holdDir = option('--hold')
const resumeDir = option('--resume')
if (holdDir) {
  await hold(holdDir)
  process.exit(0)
} else if (resumeDir) {
  const r = await resume(resumeDir)
  console.log(JSON.stringify({ gate: 'resume', ...r }))
  process.exit(r.pass ? 0 : 1)
} else {
  const only = option('--only')
  for (const n of only?.split(',') ?? []) if (!gates[n]) throw new Error(`모르는 관문: ${n}`)
  const names = only ? only.split(',') : Object.keys(gates)
  // 시간을 재는 관문은 혼자 돌리고, 나머지는 폴더와 호스트가 서로 달라 함께 돌린다.
  const alone = names.filter((n) => n === 'first-prompt')
  const results = [
    ...(alone.length ? [await runGate('first-prompt')] : []),
    ...(await Promise.all(names.filter((n) => n !== 'first-prompt').map(runGate))),
  ]
  process.exit(results.every(Boolean) ? 0 : 1)
}
