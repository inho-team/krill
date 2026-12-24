import type { FileEntry } from '@pitter/protocol'

/** 파일을 보이는 방식. text는 열어 봐야 글인지 안다. */
export type FileKind = 'image' | 'pdf' | 'video' | 'audio' | 'text'

const KINDS: Record<string, FileKind> = {
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  bmp: 'image',
  heic: 'image',
  avif: 'image',
  pdf: 'pdf',
  mp4: 'video',
  m4v: 'video',
  mov: 'video',
  webm: 'video',
  mp3: 'audio',
  m4a: 'audio',
  wav: 'audio',
  ogg: 'audio',
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))
export const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name)
/** 소문자 확장자. 점으로 시작하는 이름에는 없다. */
export const extOf = (path: string) => /[^.]\.([a-z0-9]+)$/i.exec(nameOf(path))?.[1]?.toLowerCase() ?? ''
export const kindOf = (path: string): FileKind => KINDS[extOf(path)] ?? 'text'

/** 폴더를 먼저, 이름은 숫자를 수로 보고 대소문자 없이 견준다. git 폴더는 보이지 않는다. */
export function sortEntries(entries: FileEntry[], dir: string): FileEntry[] {
  return entries
    .filter((e) => !(dir === '' && e.name.toLowerCase() === '.git'))
    .sort(
      (a, b) =>
        Number(b.dir) - Number(a.dir) ||
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    )
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let [n, u] = [bytes / 1024, 0]
  while (n >= 1024 && u < units.length - 1) [n, u] = [n / 1024, u + 1]
  return `${n >= 100 ? Math.round(n) : n.toFixed(1)}${units[u]}`
}

/** 줄 번호는 1부터다. */
export type Lines = { from: number; to: number }

/** 줄을 눌러 고른다. 고른 줄을 다시 누르면 풀고, 다른 줄을 누르면 그 줄까지 넓힌다. */
export function pickLine(now: Lines | undefined, n: number): Lines | undefined {
  if (!now) return { from: n, to: n }
  if (now.from === now.to)
    return n === now.from ? undefined : { from: Math.min(now.from, n), to: Math.max(now.from, n) }
  if (n < now.from) return { from: n, to: now.to }
  if (n > now.to) return { from: now.from, to: n }
  return { from: n, to: n }
}

/** 에이전트가 찾아갈 수 있는 자리 표기. */
export const refOf = (path: string, l?: Lines) => (l ? `${path}:${l.from}${l.to === l.from ? '' : `-${l.to}`}` : path)

/** 대화에 붙일 글. 줄을 골랐으면 그 줄도 싣는다. */
export function quoteFor(path: string, lines?: { picked: Lines; text: string[] }): string {
  if (!lines) return `\`${path}\``
  const code = lines.text.slice(lines.picked.from - 1, lines.picked.to).join('\n')
  // 코드 안의 ```보다 긴 울타리를 쓴다.
  const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)))
  return `\`${refOf(path, lines.picked)}\`\n${fence}${extOf(path)}\n${code}\n${fence}`
}

/** 읽은 쪽을 줄로 나눈다. 쪽은 줄 끝에서 끝나므로 마지막 빈 조각은 줄이 아니다. */
export function linesOf(content: string): string[] {
  const lines = content.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
  if (lines.at(-1) === '') lines.pop()
  return lines
}
