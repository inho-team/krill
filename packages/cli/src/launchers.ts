import { isAbsolute, relative, sep } from 'node:path'

/** krill install이 만든 파일이라는 표시. 이 줄이 없는 파일은 바꾸지 않는다. cmd가 읽을 수 있게 ASCII로 쓴다. */
export const MARK = 'Managed by krill install. Changes are lost on krill update.'

const sh = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`
const crlf = (s: string) => s.replaceAll('\n', '\r\n')

/** 부르는 쪽의 Node 설정이 Orca 앱의 Node에 섞이지 않게 지우는 것. */
const FOREIGN = ['NODE_OPTIONS', 'NODE_REPL_EXTERNAL_MODULE', 'NODE_USE_ENV_PROXY']

const mac = (runtime: string, dir: string) => `#!/bin/sh
# ${MARK}
set -eu
dir=${sh(dir)}
runtime=${sh(runtime)}
if [ ! -x "$runtime" ]; then
  echo 'Orca 앱이 없다. Orca 앱을 설치하고 다시 실행한다.' >&2
  exit 1
fi
version=$(cat "$dir/current")
unset ${FOREIGN.join(' ')}
export KRILL_CONNECTION="$dir/connection.json"
ELECTRON_RUN_AS_NODE=1 exec "$runtime" "$dir/versions/$version/krill.mjs" "$@"
`

/** Git Bash. 글과 ID가 바뀌지 않게 MSYS의 경로 변환을 끄고, 파일을 받는 옵션의 값만 직접 바꾼다. */
const gitBash = (runtime: string) => `#!/bin/sh
# ${MARK}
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
export KRILL_CONNECTION="$dir/connection.json" ELECTRON_RUN_AS_NODE=1 MSYS2_ARG_CONV_EXCL='*' MSYS_NO_PATHCONV=1
"$runtime" "$dir/versions/$version/krill.mjs" "$@"
`

// cmd는 코드 페이지에 따라 한글을 깨뜨려 이 파일에는 ASCII만 쓴다.
// 배치 파일은 한 줄씩 다시 읽으므로, update가 이 파일을 바꿔도 이어 읽지 않게 실행과 끝내기를 한 줄에 둔다.
// 코드 없는 exit /b는 cmd /c에서 0이 되므로 call로 지금 코드를 다시 읽어 넘긴다.
const cmd = (runtime: string) => `@echo off
rem ${MARK}
setlocal DisableDelayedExpansion
set "krill_dir=%LOCALAPPDATA%\\krill\\cli"
set "krill_runtime=${runtime}"
if not exist "%krill_runtime%" (
  echo Orca app not found. Install Orca and try again. 1>&2
  exit /b 1
)
set /p krill_version=<"%krill_dir%\\current"
${FOREIGN.map((n) => `set "${n}="`).join('\n')}
set "ELECTRON_RUN_AS_NODE=1"
set "KRILL_CONNECTION=%krill_dir%\\connection.json"
"%krill_runtime%" "%krill_dir%\\versions\\%krill_version%\\krill.mjs" %* & call exit /b %%ERRORLEVEL%%
`

/**
 * PowerShell 5.1. 사용자의 창 안에서 돌므로 바꾼 것을 되돌린다. Orca는 창 프로그램이라 출력을 이어 받아야 끝까지 기다리고 보이며,
 * 표준 입력은 전역 OutputEncoding을 따르며, 7.3 전에는 인자의 큰따옴표와 빈 인자를 직접 감싸야 한다.
 */
const powershell = (runtime: string) => `# ${MARK}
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
$names = ${[...FOREIGN, 'ELECTRON_RUN_AS_NODE', 'KRILL_CONNECTION'].map((n) => `'${n}'`).join(', ')}
$saved = @{}
foreach ($n in $names) { $saved[$n] = [Environment]::GetEnvironmentVariable($n) }
$pipeEncoding = $global:OutputEncoding
$consoleEncoding = [Console]::OutputEncoding
$utf8 = New-Object System.Text.UTF8Encoding $false
$code = 1
try {
  foreach ($n in $names) { [Environment]::SetEnvironmentVariable($n, $null) }
  $env:ELECTRON_RUN_AS_NODE = '1'
  $env:KRILL_CONNECTION = Join-Path $dir 'connection.json'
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

/** 실행 파일의 이름과 내용. Windows에서는 사용자 이름이 든 경로를 피해 LOCALAPPDATA 기준으로 적는다. */
export function launchers(platform: NodeJS.Platform, runtime: string, dir: string): Record<string, string> {
  if (platform !== 'win32') return { krill: mac(runtime, dir) }
  const inside = relative(dir.slice(0, -`${sep}krill${sep}cli`.length), runtime)
  const known = !isAbsolute(inside) && !inside.startsWith('..')
  return {
    krill: gitBash(known ? `$LOCALAPPDATA/${sh(inside.replaceAll('\\', '/'))}` : sh(runtime)),
    'krill.cmd': crlf(cmd(known ? `%LOCALAPPDATA%\\${inside.replaceAll('%', '%%')}` : runtime.replaceAll('%', '%%'))),
    'krill.ps1': `\uFEFF${crlf(
      powershell(
        known ? `Join-Path $env:LOCALAPPDATA '${inside.replaceAll("'", "''")}'` : `'${runtime.replaceAll("'", "''")}'`,
      ),
    )}`,
  }
}
