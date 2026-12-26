#!/bin/sh
# Installs the pitter command (macOS). The Pitter app fills in the address and serves this. pitter install does the registration and writes the files.
set -eu

main() {
  url='__PITTER_URL__'
  code=${1:-}
  if [ -z "$code" ]; then
    echo 'A code from the Pitter settings is required.' >&2
    return 1
  fi
  if [ "$(uname)" != Darwin ]; then
    echo 'This install command is for macOS.' >&2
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
    echo 'The Orca app is missing. Install the Orca app and run this again.' >&2
    return 1
  fi
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  curl -fsS "$url/pitter.mjs" -o "$tmp/pitter.mjs"
  unset NODE_OPTIONS NODE_REPL_EXTERNAL_MODULE NODE_USE_ENV_PROXY
  # This script arrives through standard input. Keeps the child from reading the rest of it.
  ELECTRON_RUN_AS_NODE=1 "$runtime" "$tmp/pitter.mjs" install --url "$url" --code "$code" </dev/null
}

main "$@"
