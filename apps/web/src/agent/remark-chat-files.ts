import { FilePath } from '@pitter/protocol'
import { fileTargets, relativePath, type FileTarget } from '../terminal/terminal-files.js'

// Link targets are not opened as URLs. They become relative paths in this worktree before reaching the browser.
export function chatFileTarget(url: string, root?: string): FileTarget | undefined {
  if (!url || url.length > 4096 || url.startsWith('//') || url.includes('?') || url.startsWith('~')) return
  const pos = /(?::([1-9]\d{0,8})(?::([1-9]\d{0,8}))?|#L([1-9]\d{0,8})(?:C([1-9]\d{0,8}))?(?:-L?[1-9]\d{0,8})?)$/.exec(
    url,
  )
  const raw = url.slice(0, pos?.index ?? url.length)
  const path = resolveChatPath(raw, root)
  if (!path) return
  const line = Number(pos?.[1] ?? pos?.[3])
  const column = Number(pos?.[2] ?? pos?.[4])
  return { path, ...(line ? { line } : {}), ...(column ? { column } : {}) }
}

function resolveChatPath(raw: string, root?: string) {
  if (raw.includes('#') || /^file:\/\/(?!localhost\/|\/)/i.test(raw)) return
  let decoded: string
  try {
    decoded = /^file:\/\//i.test(raw) ? raw : decodeURIComponent(raw)
  } catch {
    return
  }
  if (/^file:\/\//i.test(decoded) && decoded !== raw) return
  const path = relativePath(decoded, { root })
  if (
    !path ||
    /[\p{Cc}:]/u.test(path) ||
    path.split('/').some((p) => p.toLowerCase() === '.git') ||
    !FilePath.safeParse(path).success
  )
    return
  return path
}

type Node = { type: string; url?: string; value?: string; children?: Node[]; data?: unknown }
export function remarkChatFiles(root?: string) {
  const mark = (target: FileTarget, children: Node[], detected: boolean): Node => ({
    type: 'chatFile',
    children,
    data: {
      hName: 'span',
      hProperties: {
        dataChatPath: target.path,
        dataChatLine: target.line,
        dataChatColumn: target.column,
        dataDetected: detected,
      },
    },
  })
  return () => {
    const visit = (node: Node) => {
      if (!node.children) return
      node.children = node.children.flatMap((child): Node[] => {
        if (child.type === 'link') {
          const target = child.url && chatFileTarget(child.url, root)
          return target ? [mark(target, child.children ?? [], false)] : [child]
        }
        if (['code', 'image', 'linkReference', 'imageReference', 'html'].includes(child.type)) return [child]
        if (child.type === 'inlineCode') {
          const target = child.value && chatFileTarget(child.value, root)
          return target && /[./\\]/.test(target.path) ? [mark(target, [child], true)] : [child]
        }
        if (child.type !== 'text' || !child.value) {
          visit(child)
          return [child]
        }
        const text = child.value
        const hits = fileTargets(text, { root }).filter((hit) => !/^file:\/\/(?!localhost\/|\/)/i.test(hit.text))
        if (!hits.length) return [child]
        const parts: Node[] = []
        let offset = 0
        for (const hit of hits) {
          if (hit.start > offset) parts.push({ type: 'text', value: text.slice(offset, hit.start) })
          parts.push(mark(hit.target, [{ type: 'text', value: hit.text }], true))
          offset = hit.start + hit.text.length
        }
        if (offset < text.length) parts.push({ type: 'text', value: text.slice(offset) })
        return parts
      })
    }
    return (tree: unknown) => visit(tree as Node)
  }
}
