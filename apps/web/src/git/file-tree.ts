import type { FileEntry, GitChange } from '@pitter/protocol'

export type TreeRow = {
  path: string
  entry: FileEntry
  depth: number
  /** git이 무시한다. 무시하는 폴더 안의 것도 포함한다. */
  ignored: boolean
  /** 무시하는 폴더 안에 있어 저절로 무시된다. */
  inherited: boolean
}

export type TreeFilter = {
  open: ReadonlySet<string>
  ignored: ReadonlySet<string>
  showHidden: boolean
  showIgnored: boolean
  /** 아직 무시 여부를 모르는 경로. 무시 항목을 감추는 동안에는 알 때까지 보이지 않는다. */
  unknown?(path: string): boolean
}

/** 펼친 폴더를 따라 보이는 줄을 위에서 아래로 늘어놓는다. */
export function treeRows(dirs: Record<string, FileEntry[]>, f: TreeFilter): TreeRow[] {
  const rows: TreeRow[] = []
  const walk = (dir: string, depth: number, inherited: boolean) => {
    for (const entry of dirs[dir] ?? []) {
      if (!f.showHidden && entry.name.startsWith('.')) continue
      const path = dir ? `${dir}/${entry.name}` : entry.name
      const ignored = inherited || f.ignored.has(path)
      if (!f.showIgnored && (ignored || f.unknown?.(path))) continue
      rows.push({ path, entry, depth, ignored, inherited })
      if (entry.dir && f.open.has(path)) walk(path, depth + 1, ignored)
    }
  }
  walk('', 0, false)
  return rows
}

/** 파일과 그 위 폴더의 상태. 폴더 안의 상태가 섞이면 M이다. */
export function treeStatus(changes: GitChange[]): Map<string, GitChange['status']> {
  const map = new Map<string, GitChange['status']>()
  for (const c of changes) {
    const status = c.status === 'U' ? 'A' : c.status
    map.set(c.path, status)
    let parent = c.path
    while (parent.includes('/')) {
      parent = parent.slice(0, parent.lastIndexOf('/'))
      map.set(parent, map.has(parent) && map.get(parent) !== status ? 'M' : status)
    }
  }
  return map
}

/** 깊이 한 칸의 들여쓰기. 좁거나 깊으면 줄여 이름이 보일 자리를 절반은 남긴다. */
export const indentStep = (width: number, deepest: number) =>
  Math.max(4, Math.min(width < 300 ? 10 : 16, Math.floor(width / 2 / Math.max(1, deepest))))

/** 말줄임이 되어도 확장자가 남도록 긴 이름을 둘로 나눈다. */
export function splitName(name: string): [stem: string, tail: string] {
  const dot = name.lastIndexOf('.')
  if (name.length <= 20 || dot <= 0 || name.length - dot > 9) return [name, '']
  return [name.slice(0, dot), name.slice(dot)]
}

export type FileKind = 'code' | 'doc' | 'config' | 'exec' | 'image' | 'archive' | 'other'
const KINDS: Record<Exclude<FileKind, 'other'>, string> = {
  code: 'ts tsx js jsx mjs cjs mts cts py rs go java kt kts swift c h cc cpp hpp m mm cs rb php dart scala lua sql css scss less html htm vue svelte astro graphql proto zig ex exs',
  doc: 'md mdx txt rst adoc pdf doc docx hwp hwpx rtf csv tsv xls xlsx ppt pptx log',
  config:
    'json jsonc json5 yaml yml toml ini conf cfg env lock xml plist properties editorconfig gitignore gitattributes',
  exec: 'sh bash zsh fish ps1 bat cmd exe msi app command bin wasm dll so dylib',
  image: 'png jpg jpeg gif webp avif svg ico icns bmp tif tiff heic psd mp4 mov webm',
  archive: 'zip tar gz tgz bz2 xz zst 7z rar jar war dmg pkg deb rpm apk ipa',
}
const BY_EXT = new Map(
  Object.entries(KINDS).flatMap(([kind, list]) => list.split(' ').map((ext) => [ext, kind as FileKind] as const)),
)
export function fileKind(name: string): FileKind {
  const lower = name.toLowerCase()
  if (/^(makefile|dockerfile|gemfile|rakefile)$/.test(lower)) return 'config'
  if (/^(readme|license|notice|changelog)$/.test(lower)) return 'doc'
  if (lower.startsWith('.env')) return 'config'
  return BY_EXT.get(lower.slice(lower.lastIndexOf('.') + 1)) ?? (lower.startsWith('.') ? 'config' : 'other')
}
