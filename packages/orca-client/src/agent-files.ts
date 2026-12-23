// 채팅에 붙인 파일을 글에 적는 법. orca shared/native-chat/input/composer/agent-image-paste.ts,
// agent-inline-image-types.ts와 같은 모양이다.

/** 에이전트에게 그림으로 바로 줄 수 있는 형식인지. 나머지 그림은 파일로 준다. */
export const isInlineImage = (name: string) => /\.(gif|jpe?g|png|webp)$/i.test(name)

export function fileReference(path: string): string {
  if (!/[\s@]/.test(path) && !/^["']/.test(path)) return `@${path}`
  if (!path.includes('"')) return `@"${path}"`
  if (!path.includes("'")) return `@'${path}'`
  return `@"${path.replace(/"/g, '\\"')}"`
}

export const fileName = (path: string) => path.split(/[\\/]/).at(-1) || path

/** orca가 채팅 첨부를 두는 폴더를 가리키는 참조 한 줄. */
const ATTACHED = /^@(["']?)(\S.*[\\/]agent-session-attachments[\\/].+)\1$/

/** 글 끝에 붙인 첨부 참조를 떼어 이름만 준다. 화면이 긴 경로 대신 이름을 보이게 한다. */
export function splitReferences(text: string): { text: string; files: string[] } {
  const lines = text.split('\n')
  const files: string[] = []
  for (let m = ATTACHED.exec(lines.at(-1) ?? ''); m; m = ATTACHED.exec(lines.at(-1) ?? '')) {
    files.unshift(fileName(m[2]!))
    lines.pop()
  }
  return files.length ? { text: lines.join('\n').trimEnd(), files } : { text, files }
}
