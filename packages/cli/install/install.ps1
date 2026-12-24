# pitter 명령 설치(Windows). Pitter 앱이 주소를 채워 내보낸다. 등록과 파일 쓰기는 pitter install이 한다.
# 사용자의 창에서 그대로 돌므로 exit를 쓰지 않고, 바꾼 설정을 되돌린다.
param([string]$Code)
& {
  param([string]$Code)
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $url = '__PITTER_URL__'
  if (-not $Code) { Write-Error 'Pitter 설정에서 받은 코드가 필요하다.' }
  $runtime = Join-Path $env:LOCALAPPDATA 'Programs\orca\Orca.exe'
  if (-not (Test-Path -LiteralPath $runtime)) {
    $runtime = (Get-Process Orca -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -First 1).Path
  }
  if (-not $runtime) { Write-Error 'Orca 앱이 없다. Orca 앱을 설치하고 다시 실행한다.' }
  # 이 설치는 정책에 걸리지 않지만 설치된 pitter.ps1은 걸린다. 이 창에만 푼 것(Process)은 세지 않는다.
  $policies = @(Get-ExecutionPolicy -List)
  $set = $policies | Where-Object { "$($_.Scope)" -ne 'Process' -and "$($_.ExecutionPolicy)" -ne 'Undefined' } | Select-Object -First 1
  $policy = if ($set) { "$($set.ExecutionPolicy)" } elseif ($policies | Where-Object { "$($_.ExecutionPolicy)" -ne 'Undefined' }) { 'Restricted' } else { "$(Get-ExecutionPolicy)" }
  if ($policy -eq 'Restricted' -or $policy -eq 'AllSigned') {
    Write-Error "PowerShell이 스크립트 실행을 막고 있어($policy) pitter 명령이 실행되지 않는다. 사용자가 Set-ExecutionPolicy -Scope CurrentUser RemoteSigned 로 풀고 다시 설치한다. 아무것도 바꾸지 않았다."
  }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('pitter-' + [guid]::NewGuid())
  $encoding = [Console]::OutputEncoding
  $asNode = $env:ELECTRON_RUN_AS_NODE
  $nodeOptions = $env:NODE_OPTIONS
  New-Item -ItemType Directory -Path $tmp | Out-Null
  try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -UseBasicParsing -Uri "$url/pitter.mjs" -OutFile (Join-Path $tmp 'pitter.mjs')
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
    $env:ELECTRON_RUN_AS_NODE = '1'
    $env:NODE_OPTIONS = $null
    # Orca는 창 프로그램이라, 출력과 오류를 이어 받아야 끝까지 기다리고 창에 보인다.
    $ErrorActionPreference = 'Continue'
    & $runtime (Join-Path $tmp 'pitter.mjs') install --url $url --code $Code 2>&1 | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord]) { [Console]::Error.WriteLine($_.Exception.Message) } else { $_ }
    }
  } finally {
    $env:ELECTRON_RUN_AS_NODE = $asNode
    $env:NODE_OPTIONS = $nodeOptions
    [Console]::OutputEncoding = $encoding
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
} $Code
