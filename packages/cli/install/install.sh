#!/bin/sh
# pitter 명령 설치(macOS). Pitter 앱이 주소를 채워 내보낸다. 등록과 파일 쓰기는 pitter install이 한다.
set -eu

main() {
  url='__PITTER_URL__'
  code=${1:-}
  if [ -z "$code" ]; then
    echo 'Pitter 설정에서 받은 코드가 필요하다.' >&2
    return 1
  fi
  if [ "$(uname)" != Darwin ]; then
    echo '이 설치 명령은 macOS용이다.' >&2
    return 1
  fi
  runtime=
  for app in /Applications/Orca.app "$HOME/Applications/Orca.app"; do
    if [ -x "$app/Contents/MacOS/Orca" ]; then
      runtime=$app/Contents/MacOS/Orca
      break
    fi
  done
  if [ -z "$runtime" ]; then
    echo 'Orca 앱이 없다. Orca 앱을 설치하고 다시 실행한다.' >&2
    return 1
  fi
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  curl -fsS "$url/pitter.mjs" -o "$tmp/pitter.mjs"
  unset NODE_OPTIONS NODE_REPL_EXTERNAL_MODULE NODE_USE_ENV_PROXY
  # 이 스크립트는 표준 입력으로 들어온다. 자식이 나머지를 읽어 버리지 않게 한다.
  ELECTRON_RUN_AS_NODE=1 "$runtime" "$tmp/pitter.mjs" install --url "$url" --code "$code" </dev/null
}

main "$@"
