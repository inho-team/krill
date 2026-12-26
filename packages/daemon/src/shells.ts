import { ShellPath, type WindowsShell, type PosixProfile } from '@pitter/protocol'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, accessSync, constants, statSync } from 'node:fs'
import { join } from 'node:path'
import { DaemonError } from './errors.js'

export type Shell = { file: string; args: string[] }

/** Tool folders that installers do not always add to the user's PATH. orca adds them to its terminals too. */
const TOOL_DIRS = [
  '.local\\bin', // claude
  'AppData\\Local\\Programs\\OpenAI\\Codex\\bin',
  '.bun\\bin',
  '.volta\\bin',
  'AppData\\Local\\pnpm',
  'AppData\\Local\\Yarn\\bin',
]

/** Environment variables for a new terminal. On Windows, appends missing tool folders to the end of PATH. */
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
 * Writes a mark (OSC 133;A) each time a new command is accepted. This is how we notice an agent that was killed.
 * Wrapping prompt makes PowerShell draw the prompt differently, so wrap the input function called right after it.
 * The input function reads whether the previous command succeeded ($?), so restore that value before calling it.
 * Without PSReadLine there is no input function either. Only then wrap prompt.
 */
const MARK_PROMPT =
  'if($function:PSConsoleHostReadLine){$function:global:PitterRead=$function:PSConsoleHostReadLine;' +
  `function global:PSConsoleHostReadLine{$s=$?;[Console]::Write(${MARK});if(!$s){Get-Variable PitterNone -ErrorAction Ignore};PitterRead}}` +
  `else{$function:global:PitterPrompt=$function:prompt;function global:prompt{$p=PitterPrompt;${MARK}+($p -join '')}}`
const system32 = (...path: string[]) => `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\${path.join('\\')}`

/** Default Windows shell. An installed shell may still fail to run (Store aliases and so on), so actually try each one and pick. */
export async function pickShell(canRun: (file: string) => Promise<boolean>): Promise<Shell> {
  for (const file of ['pwsh.exe', system32('WindowsPowerShell', 'v1.0', 'powershell.exe')]) {
    // -Command runs after the user profile is loaded.
    if (await canRun(file)) return { file, args: ['-NoLogo', '-NoExit', '-Command', `${UTF8};${MARK_PROMPT}`] }
  }
  return { file: system32('cmd.exe'), args: ['/k', 'chcp 65001>nul'] }
}

// Looks only in the OS and install folders, so as not to open an executable with the same name in the working folder.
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
  const invalid = new DaemonError('shell_unavailable', 'This shell is not available on this device.')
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

/** This device's default shell. On macOS, used only for development and tests. */
export function defaultShell(): Promise<Shell> {
  if (process.platform !== 'win32') return Promise.resolve({ file: process.env.SHELL ?? join('/bin', 'sh'), args: [] })
  return (picked ??= pickShell(canRun))
}
