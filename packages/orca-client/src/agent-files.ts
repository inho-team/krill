// 채팅에 붙인 파일을 글에 적는 법. orca shared/native-chat/input/composer/agent-image-paste.ts,
// agent-inline-image-types.ts와 같은 모양이다.

/** 에이전트에게 그림으로 바로 줄 수 있는 형식인지. 나머지 그림은 파일로 준다. */
export const isInlineImage = (name: string) => /\.(gif|jpe?g|png|webp)$/i.test(name)

/** 이름의 큰따옴표는 Pitter 서버가 올리기 전에 뺀다. 참조 표기에는 따옴표를 벗기는 방법이 없다. */
export function fileReference(path: string): string {
  if (!/[\s@]/.test(path) && !/^["']/.test(path)) return `@${path}`
  return path.includes('"') ? `@'${path}'` : `@"${path}"`
}

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) || path

/** orca가 채팅 첨부를 두는 폴더를 가리키는 참조 한 줄이면 그 경로. 긴 글에서도 한 번만 훑는다. */
function attachedPath(line: string): string | undefined {
  if (!line.startsWith('@')) return undefined
  const quote = line[1] === '"' || line[1] === "'" ? line[1] : ''
  if (quote && (line.length < 3 || !line.endsWith(quote))) return undefined
  const path = quote ? line.slice(2, -1) : line.slice(1)
  if (/^\s/.test(path)) return undefined
  const at = path.replaceAll('\\', '/').indexOf('/agent-session-attachments/')
  return at > 0 && at + '/agent-session-attachments/'.length < path.length ? path : undefined
}

/** 글 끝에 붙인 첨부 참조를 떼어 이름만 준다. 화면이 긴 경로 대신 이름을 보이게 한다. */
export function splitReferences(text: string): { text: string; files: string[] } {
  const lines = text.split('\n')
  const files: string[] = []
  for (let p = attachedPath(lines.at(-1) ?? ''); p; p = attachedPath(lines.at(-1) ?? '')) {
    files.unshift(fileName(p))
    lines.pop()
  }
  return files.length ? { text: lines.join('\n').trimEnd(), files } : { text, files }
}
