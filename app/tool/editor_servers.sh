#!/bin/sh
set -eu

server() {
  lang=$1
  shift
  for program do
    if command -v "$program" >/dev/null 2>&1; then
      if [ "$lang" = rust ]; then
        analyzer=$(command -v "$program")
        rustup=${analyzer%/*}/rustup
        if [ "$analyzer" -ef "$rustup" ] &&
          ! RUSTUP_AUTO_INSTALL=0 "$rustup" which "$program" >/dev/null 2>&1; then
          continue
        fi
      fi
      printf '%s ok\n' "$lang"
      return
    fi
  done
  printf '%s missing\n' "$lang"
}

server rust rust-analyzer
server typescript vtsls typescript-language-server
server javascript vtsls typescript-language-server
server dart dart
server java jdtls
server kotlin kotlin-lsp
server csharp Microsoft.CodeAnalysis.LanguageServer csharp-ls
server c clangd
server python basedpyright-langserver pyright-langserver
server go gopls
