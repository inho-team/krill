import { isAbsolute, relative, sep } from 'node:path'

/** Command names. krill is the old name and is still installed alongside. */
type Name = 'pitter' | 'krill'
/** Marks a file as created by the install command. Files without this line are not changed. Written in ASCII so that cmd can read it. */
const mark = (n: Name) => `Managed by ${n} install. Changes are lost on ${n} update.`
export const MARK = mark('pitter')
/** Files installed when the name was krill are ours too. */
export const isMarked = (body: string) => body.includes(MARK) || body.includes(mark('krill'))
const connectionEnv = (n: Name) => `${n.toUpperCase()}_CONNECTION`

const sh = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
const crlf = (s: string) => s.replaceAll('\n', '\r\n')

/** Cleared so that the caller's Node settings do not leak into the Node of the Orca app. */
const FOREIGN = ['NODE_OPTIONS', 'NODE_REPL_EXTERNAL_MODULE', 'NODE_USE_ENV_PROXY']

const mac = (n: Name, runtime: string, dir: string) => `#!/bin/sh
# ${mark(n)}
set -eu
dir=${sh(dir)}
runtime=${sh(runtime)}
if [ ! -x "$runtime" ]; then
  echo 'Orca 앱이 없다. Orca 앱을 설치하고 다시 실행한다.' >&2
  exit 1
fi
version=$(cat "$dir/current")
unset ${FOREIGN.join(' ')}
export ${connectionEnv(n)}="$dir/connection.json"
ELECTRON_RUN_AS_NODE=1 exec "$runtime" "$dir/versions/$version/krill.mjs" "$@"
`

/** Git Bash. Turns off MSYS path conversion so that text and IDs do not change, and converts only the values of options that take a file. */
const gitBash = (n: Name, runtime: string) => `#!/bin/sh
# ${mark(n)}
set -eu
dir=$LOCALAPPDATA/krill/cli
runtime=${runtime}
if [ ! -f "$runtime" ]; then
  echo 'Orca 앱이 없다. Orca 앱을 설치하고 다시 실행한다.' >&2
  exit 1
fi
version=$(cat "$dir/current")
left=$#
file=
while [ "$left" -gt 0 ]; do
  arg=$1
  shift
  if [ -n "$file" ]; then
    file=
    case $arg in /*) arg=$(cygpath -w "$arg") ;; esac
  else
    case $arg in
      --body-file | --file) file=1 ;;
      --body-file=/* | --file=/*) arg=\${arg%%=*}=$(cygpath -w "\${arg#*=}") ;;
    esac
  fi
  set -- "$@" "$arg"
  left=$((left - 1))
done
unset ${FOREIGN.join(' ')}
export ${connectionEnv(n)}="$dir/connection.json" ELECTRON_RUN_AS_NODE=1 MSYS2_ARG_CONV_EXCL='*' MSYS_NO_PATHCONV=1
"$runtime" "$dir/versions/$version/krill.mjs" "$@"
`

// cmd garbles Hangul depending on the code page, so this file uses only ASCII.
// A batch file is reread line by line, so running and exiting are on one line. Then it does not read on even if update changes this file.
// exit /b without a code becomes 0 under cmd /c, so call rereads the current code and passes it on.
const cmd = (n: Name, runtime: string) => `@echo off
rem ${mark(n)}
setlocal DisableDelayedExpansion
set "${n}_dir=%LOCALAPPDATA%\\krill\\cli"
set "${n}_runtime=${runtime}"
if not exist "%${n}_runtime%" (
  echo Orca app not found. Install Orca and try again. 1>&2
  exit /b 1
)
set /p ${n}_version=<"%${n}_dir%\\current"
${FOREIGN.map((v) => `set "${v}="`).join('\n')}
set "ELECTRON_RUN_AS_NODE=1"
set "${connectionEnv(n)}=%${n}_dir%\\connection.json"
"%${n}_runtime%" "%${n}_dir%\\versions\\%${n}_version%\\krill.mjs" %* & call exit /b %%ERRORLEVEL%%
`

/**
 * PowerShell 5.1. Runs inside the user's window, so it restores what it changes. Orca is a windowed program: its output has to be piped for the shell to wait until it ends and to show it.
 * Standard input follows the global OutputEncoding, and before 7.3, double quotes and empty arguments have to be quoted by hand.
 */
const powershell = (n: Name, runtime: string) => `# ${mark(n)}
$dir = Join-Path $env:LOCALAPPDATA 'krill\\cli'
$runtime = ${runtime}
if (-not (Test-Path -LiteralPath $runtime)) {
  [Console]::Error.WriteLine('Orca 앱이 없다. Orca 앱을 설치하고 다시 실행한다.')
  exit 1
}
$main = Join-Path $dir ('versions\\' + [IO.File]::ReadAllText((Join-Path $dir 'current')).Trim() + '\\krill.mjs')
$list = @($args)
if ($PSVersionTable.PSVersion -lt [version]'7.3') {
  $list = @($args | ForEach-Object {
      $s = "$_" -replace '(\\\\*)"', '$1$1\\"'
      if ($s -eq '') { '""' } elseif ($s -match '\\s') { $s -replace '(\\\\+)$', '$1$1' } else { $s }
    })
}
$names = ${[...FOREIGN, 'ELECTRON_RUN_AS_NODE', connectionEnv(n)].map((v) => `'${v}'`).join(', ')}
$saved = @{}
foreach ($n in $names) { $saved[$n] = [Environment]::GetEnvironmentVariable($n) }
$pipeEncoding = $global:OutputEncoding
$consoleEncoding = [Console]::OutputEncoding
$utf8 = New-Object System.Text.UTF8Encoding $false
$code = 1
try {
  foreach ($n in $names) { [Environment]::SetEnvironmentVariable($n, $null) }
  $env:ELECTRON_RUN_AS_NODE = '1'
  $env:${connectionEnv(n)} = Join-Path $dir 'connection.json'
  $global:OutputEncoding = $utf8
  try { [Console]::OutputEncoding = $utf8 } catch { }
  # 이어 받지 않으면 창에서 오류 문구가 보이지 않는다. 받은 것은 PowerShell의 꾸밈 없이 표준 오류로 다시 낸다.
  $ErrorActionPreference = 'Continue'
  $show = { if ($_ -is [System.Management.Automation.ErrorRecord]) { [Console]::Error.WriteLine($_.Exception.Message) } else { $_ } }
  if ($MyInvocation.ExpectingInput) { $input | & $runtime $main @list 2>&1 | ForEach-Object $show }
  else { & $runtime $main @list 2>&1 | ForEach-Object $show }
  $code = $LASTEXITCODE
} finally {
  foreach ($n in $names) { [Environment]::SetEnvironmentVariable($n, $saved[$n]) }
  $global:OutputEncoding = $pipeEncoding
  try { [Console]::OutputEncoding = $consoleEncoding } catch { }
}
exit $code
`

/**
 * Names and contents of the launchers. On Windows, paths are written relative to LOCALAPPDATA to avoid a path that holds the user name.
 * The content of the krill ones does not change. An installed krill.cmd is open while `krill update` runs, so it cannot be swapped.
 */
export function launchers(platform: NodeJS.Platform, runtime: string, dir: string): Record<string, string> {
  return { ...named('pitter', platform, runtime, dir), ...named('krill', platform, runtime, dir) }
}

function named(n: Name, platform: NodeJS.Platform, runtime: string, dir: string): Record<string, string> {
  if (platform !== 'win32') return { [n]: mac(n, runtime, dir) }
  const inside = relative(dir.slice(0, -`${sep}krill${sep}cli`.length), runtime)
  const known = !isAbsolute(inside) && !inside.startsWith('..')
  return {
    [n]: gitBash(n, known ? `$LOCALAPPDATA/${sh(inside.replaceAll('\\', '/'))}` : sh(runtime)),
    [`${n}.cmd`]: crlf(
      cmd(n, known ? `%LOCALAPPDATA%\\${inside.replaceAll('%', '%%')}` : runtime.replaceAll('%', '%%')),
    ),
    [`${n}.ps1`]: `\uFEFF${crlf(
      powershell(
        n,
        known ? `Join-Path $env:LOCALAPPDATA '${inside.replaceAll("'", "''")}'` : `'${runtime.replaceAll("'", "''")}'`,
      ),
    )}`,
  }
}
