import type { AgentPart } from '@pitter/protocol'
import { orca } from './orca-runtime.js'

// 코드 블록 규칙(CommonMark). orca의 native-chat-visual-directive.ts(MIT, NOTICE.md)와 같은 식이며,
// orca가 이 판정을 내보내지 않아 여기에 둔다.
const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/

/**
 * 에이전트의 답을 글과 그림 자리로 나눈다. 그림 줄이 없고 쓰이는 중인 줄도 없으면 undefined.
 * 코드 블록 안의 줄과 모양이 틀린 줄은 글로 둔다.
 */
export function answerParts(text: string): AgentPart[] | undefined {
  const lastLine = text.slice(text.lastIndexOf('\n') + 1)
  const maybePending = orca.isPendingNativeChatVisualDirectiveTail(lastLine)
  if (!maybePending && !text.includes('::orca-visual{')) return undefined

  const parts: AgentPart[] = []
  let buffer = ''
  let visuals = 0
  const flush = () => {
    if (buffer) parts.push({ kind: 'text', text: buffer })
    buffer = ''
  }
  let fence: string | undefined
  const lines = text.split('\n')
  for (const [i, line] of lines.entries()) {
    const bare = line.replace(/\r$/, '')
    const last = i === lines.length - 1
    const raw = last ? line : `${line}\n`
    if (fence !== undefined) {
      const closer = FENCE_CLOSE.exec(bare)?.[1]
      if (closer && closer[0] === fence[0] && closer.length >= fence.length) fence = undefined
      buffer += raw
      continue
    }
    fence = FENCE_OPEN.exec(bare)?.[1]
    const visual = fence === undefined ? orca.parseNativeChatVisualDirectiveLine(bare) : null
    if (visual) {
      flush()
      visuals += 1
      parts.push({
        kind: 'visual',
        file: visual.file,
        ...(visual.title ? { title: visual.title } : {}),
        ...(visuals > orca.NATIVE_CHAT_VISUAL_MAX_PER_MESSAGE ? { over: true as const } : {}),
      })
    } else if (last && maybePending && fence === undefined) {
      flush()
      parts.push({ kind: 'text', text: raw, pending: true })
    } else buffer += raw
  }
  flush()
  return parts.some((p) => p.kind === 'visual' || p.pending) ? parts : undefined
}
