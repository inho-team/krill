// How files attached to a chat are written into the text. Same shape as orca shared/native-chat/input/composer/agent-image-paste.ts
// and agent-inline-image-types.ts.

export { isInlineImage } from '@pitter/protocol'

/** The Pitter server removes double quotes from names before uploading. The reference notation has no way to escape quotes. */
export function fileReference(path: string): string {
  if (!/[\s@]/.test(path) && !/^["']/.test(path)) return `@${path}`
  return path.includes('"') ? `@'${path}'` : `@"${path}"`
}

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) || path

/** If the text is a one-line reference to the folder where orca keeps chat attachments, its path. Scans only once even for long text. */
function attachedPath(line: string): string | undefined {
  if (!line.startsWith('@')) return undefined
  const quote = line[1] === '"' || line[1] === "'" ? line[1] : ''
  if (quote && (line.length < 3 || !line.endsWith(quote))) return undefined
  const path = quote ? line.slice(2, -1) : line.slice(1)
  if (/^\s/.test(path)) return undefined
  const at = path.replaceAll('\\', '/').indexOf('/agent-session-attachments/')
  return at > 0 && at + '/agent-session-attachments/'.length < path.length ? path : undefined
}

/** Strips the attachment references at the end of the text and gives only the names, so the screen shows names instead of long paths. */
export function splitReferences(text: string): { text: string; files: string[] } {
  const lines = text.split('\n')
  const files: string[] = []
  for (let p = attachedPath(lines.at(-1) ?? ''); p; p = attachedPath(lines.at(-1) ?? '')) {
    files.unshift(fileName(p))
    lines.pop()
  }
  return files.length ? { text: lines.join('\n').trimEnd(), files } : { text, files }
}
