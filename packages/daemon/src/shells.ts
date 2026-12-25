import { ShellPath, type WindowsShell, type PosixProfile } from '@pitter/protocol'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, accessSync, constants, statSync } from 'node:fs'
import { join } from 'node:path'

export type Shell = { file: string; args: string[] }

/** 설치 프로그램이 사용자 PATH에 등록하지 않기도 하는 도구 폴더. orca도 터미널에 더해 준다. */
const TOOL_DIRS = [
  '.local\\bin', // claude
  'AppData\\Local\\Programs\\OpenAI\\Codex\\bin',
  '.bun\\bin',
  '.volta\\bin',
  'AppData\\Local\\pnpm',
  'AppData\\Local\\Yarn\\bin',
]

/** 새 터미널에 줄 환경 변수. Windows에서는 빠진 도구 폴더를 PATH 끝에 더한다. */
export function shellEnv(
  base: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  exists: (path: string) => boolean = existsSync,
): NodeJS.ProcessEnv {
  const env = { ...base, TERM: 'xterm-256color' }
  const home = base.USERPROFILE
  if (platform !== 'win32' || !home) return env
  const key = Object.keys(base).find((k) => k.toUpperCase() === 'PATH') ?? 'Path'
  const path = base[key] ?? ''
  const plain = (dir: string) => dir.toLowerCase().replace(/\\+$/, '')
  const known = new Set(path.split(';').map(plain))
  const missing = TOOL_DIRS.map((dir) => `${home}\\${dir}`).filter((dir) => !known.has(plain(dir)) && exists(dir))
  return { ...env, [key]: [...(path ? [path] : []), ...missing].join(';') }
}

const PROBE_TIMEOUT_MS = 10_000
const UTF8 = '[Console]::InputEncoding=[Console]::OutputEncoding=$OutputEncoding=[Text.UTF8Encoding]::new($false)'
const MARK = "''+[char]27+']133;A'+[char]7"
/**
 * 새 명령을 받을 때마다 표시(OSC 133;A)를 쓴다. 강제로 꺼진 에이전트를 이것으로 안다.
 * prompt를 감싸면 PowerShell이 프롬프트를 다르게 그리므로, 바로 뒤에 불리는 입력 함수를 감싼다.
 * 입력 함수는 앞 명령의 성공 여부($?)를 읽으므로 그 값을 되돌려 놓고 부른다.
 * PSReadLine이 없으면 입력 함수도 없다. 그때만 prompt를 감싼다.
 */
const MARK_PROMPT =
  'if($function:PSConsoleHostReadLine){$function:global:PitterRead=$function:PSConsoleHostReadLine;' +
  `function global:PSConsoleHostReadLine{$s=$?;[Console]::Write(${MARK});if(!$s){Get-Variable PitterNone -ErrorAction Ignore};PitterRead}}` +
  `else{$function:global:PitterPrompt=$function:prompt;function global:prompt{$p=PitterPrompt;${MARK}+($p -join '')}}`
const system32 = (...path: string[]) => `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\${path.join('\\')}`

/** Windows 기본 셸. 설치돼 있어도 실행되지 않을 수 있어(스토어 별칭 등) 실제로 돌려 보고 고른다. */
export async function pickShell(canRun: (file: string) => Promise<boolean>): Promise<Shell> {
  for (const file of ['pwsh.exe', system32('WindowsPowerShell', 'v1.0', 'powershell.exe')]) {
    // 사용자 프로필을 읽은 다음에 -Command가 돈다.
    if (await canRun(file)) return { file, args: ['-NoLogo', '-NoExit', '-Command', `${UTF8};${MARK_PROMPT}`] }
  }
  return { file: system32('cmd.exe'), args: ['/k', 'chcp 65001>nul'] }
}

// 작업 폴더의 동명 실행 파일을 열지 않도록 운영체제와 설치 폴더에서만 찾는다.
export function windowsShells(env: NodeJS.ProcessEnv = process.env, exists: (file: string) => boolean = existsSync) {
  const root = env.SystemRoot ?? 'C:\\Windows'
  const program = env.ProgramFiles ?? 'C:\\Program Files'
  const paths: Record<WindowsShell, Shell> = {
    'powershell.exe': {
      file: root + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      args: ['-NoLogo', '-NoExit', '-Command', UTF8 + ';' + MARK_PROMPT],
    },
    'pwsh.exe': {
      file: program + '\\PowerShell\\7\\pwsh.exe',
      args: ['-NoLogo', '-NoExit', '-Command', UTF8 + ';' + MARK_PROMPT],
    },
    'cmd.exe': { file: root + '\\System32\\cmd.exe', args: ['/k', 'chcp 65001>nul'] },
    'wsl.exe': { file: root + '\\System32\\wsl.exe', args: [] },
    'git-bash': { file: program + '\\Git\\bin\\bash.exe', args: ['--login', '-i'] },
  }
  const found = new Map<WindowsShell, Shell>()
  for (const key of Object.keys(paths) as WindowsShell[]) if (exists(paths[key].file)) found.set(key, paths[key])
  return found
}

function executable(file: string) {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  } catch {
    return false
  }
}
function registeredShells() {
  try {
    return readFileSync('/etc/shells', 'utf8')
  } catch {
    return ''
  }
}
export function posixShells(
  system = process.env.SHELL || '/bin/sh',
  registered = registeredShells(),
  exists = executable,
) {
  const paths = [system, ...registered.split('\n').map((line) => line.split('#')[0]!.trim())]
  return [...new Set(paths)].filter((file) => ShellPath.safeParse(file).success && exists(file)).slice(0, 128)
}

export function launchProfile(
  choice: { windowsShell?: WindowsShell; wslDistro?: string; posix?: PosixProfile },
  windows: Map<WindowsShell, Shell> | undefined,
  posix: string[],
  fixed: Shell | undefined,
): Shell | undefined {
  const { windowsShell, wslDistro, posix: profile } = choice
  const invalid = new Error('이 기기에서 사용할 수 없는 셸입니다.')
  if (wslDistro && windowsShell !== 'wsl.exe') throw invalid
  if (profile) {
    if (fixed || windowsShell || !posix.includes(profile.file)) throw invalid
    return { file: profile.file, args: profile.args ?? [] }
  }
  if (!windowsShell) return fixed
  const shell = windows?.get(windowsShell)
  if (!shell || fixed) throw invalid
  return wslDistro ? { file: shell.file, args: ['--distribution', wslDistro] } : shell
}

const canRun = (file: string) =>
  new Promise<boolean>((r) =>
    execFile(
      file,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'exit 0'],
      { windowsHide: true, timeout: PROBE_TIMEOUT_MS },
      (e) => r(!e),
    ),
  )

let picked: Promise<Shell> | undefined

/** 이 기기의 기본 셸. macOS에서는 개발·시험에만 쓴다. */
export function defaultShell(): Promise<Shell> {
  if (process.platform !== 'win32') return Promise.resolve({ file: process.env.SHELL ?? join('/bin', 'sh'), args: [] })
  return (picked ??= pickShell(canRun))
}
