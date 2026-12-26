import type { IBuffer, IBufferLine, IBufferCell } from '@xterm/xterm'

// Uses only cell attributes that both the browser and headless xterm can read.
type Line = Pick<IBufferLine, 'isWrapped' | 'translateToString'> & {
  getCell(col: number): Pick<IBufferCell, 'getChars' | 'getWidth'> | undefined
}
type Screen = Pick<IBuffer, 'baseY' | 'length'> & { getLine(row: number): Line | undefined }
type Grid = { cols: number; buffer: { active: Pick<IBuffer, 'type'>; normal: Screen; alternate: Screen } }

// Ported from Orca's terminal context reading and fork draft handling. The source and MIT notice are in NOTICE.md.
export function isWideGlyphWrapPadding(line: Line, next: Line, cols: number) {
  const last = line.getCell(cols - 1)
  return next.getCell(0)?.getWidth() === 2 && last?.getWidth() === 1 && last.getChars() === ''
}
function sliceTailAtCodeUnitLimit(value: string, limit: number) {
  const start = Math.max(0, value.length - limit)
  const code = value.charCodeAt(start)
  return value.slice(start + (code >= 0xdc00 && code <= 0xdfff ? 1 : 0))
}

const CONTEXT_SCROLLBACK_ROWS = 800

// Control characters used for replay may stand in for real spaces, so screen cells are read directly.
export function readTerminalContextText(terminal: Grid): string {
  const { active, alternate, normal } = terminal.buffer
  const { cols } = terminal
  const text = readBufferText(normal, Math.max(0, normal.baseY - CONTEXT_SCROLLBACK_ROWS), cols)
  return active.type === 'alternate' ? `${text}\n${readBufferText(alternate, 0, cols)}` : text
}

// Joins automatic line wraps first to preserve spaces printed at line ends.
function readBufferText(buffer: Screen, firstRow: number, cols: number): string {
  const lines: string[] = []
  let logicalLine = ''
  for (let row = firstRow; row < buffer.length; row++) {
    const line = buffer.getLine(row)
    if (!line) {
      continue
    }
    const next = buffer.getLine(row + 1)
    // The alternate screen may keep its earlier width even after the window shrinks.
    const end = next?.isWrapped && isWideGlyphWrapPadding(line, next, cols) ? cols - 1 : cols
    logicalLine += line.translateToString(false, 0, end)
    if (!next?.isWrapped) {
      lines.push(logicalLine.trimEnd())
      logicalLine = ''
    }
  }
  while (lines.at(-1) === '') {
    lines.pop()
  }
  return lines.join('\n')
}

const MAX_CONTEXT_CHARS = 36_000
const MAX_FORK_CAPTURE_SANITIZE_CHARS = MAX_CONTEXT_CHARS * 4
const ESCAPE_CODE = 27
const BELL_CODE = 7

type AgentSessionForkPromptInput = {
  capturedText: string
  sourceLabel?: string | null
  agentLabel?: string | null
}

export function getMarkdownFenceForTranscript(value: string): string {
  let longestFence = 0
  let currentFence = 0
  for (let index = 0; index < value.length; index++) {
    if (value[index] === '`') {
      currentFence++
      longestFence = Math.max(longestFence, currentFence)
    } else {
      currentFence = 0
    }
  }
  return '`'.repeat(Math.max(3, longestFence + 1))
}

function tailBoundForkCapture(value: string): string {
  if (value.length <= MAX_FORK_CAPTURE_SANITIZE_CHARS) {
    return value
  }
  // Limits the amount of input before cleaning up control strings.
  return sliceTailAtCodeUnitLimit(value, MAX_FORK_CAPTURE_SANITIZE_CHARS)
}

function cleanAgentSessionForkTranscript(value: string): string {
  let result = ''
  let newlineRun = 0

  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index)
    if (code === ESCAPE_CODE) {
      const skippedIndex = findTerminalEscapeEnd(value, index)
      if (skippedIndex !== null) {
        index = skippedIndex
        continue
      }
    }
    if (code === 13 || code === 10) {
      if (code === 13 && value.charCodeAt(index + 1) === 10) {
        index++
      }
      if (newlineRun < 3) {
        result += '\n'
      }
      newlineRun++
      continue
    }
    if (isUnsupportedTranscriptControl(code)) {
      continue
    }
    result += value[index]
    newlineRun = 0
  }

  return result.trim()
}

function findTerminalEscapeEnd(value: string, escapeIndex: number): number | null {
  const nextCode = value.charCodeAt(escapeIndex + 1)
  if (nextCode === 93) {
    return findOscSequenceEnd(value, escapeIndex + 2) ?? escapeIndex + 1
  }
  if (nextCode === 91) {
    return findCsiSequenceEnd(value, escapeIndex + 2)
  }
  if ((nextCode >= 64 && nextCode <= 90) || (nextCode >= 92 && nextCode <= 95) || nextCode === 99) {
    return escapeIndex + 1
  }
  if ('()*+-./'.includes(value[escapeIndex + 1] ?? '') && escapeIndex + 2 < value.length) {
    return escapeIndex + 2
  }
  return null
}

function findOscSequenceEnd(value: string, index: number): number | null {
  for (let cursor = index; cursor < value.length; cursor++) {
    const code = value.charCodeAt(cursor)
    if (code === BELL_CODE) {
      return cursor
    }
    if (code === ESCAPE_CODE && value[cursor + 1] === '\\') {
      return cursor + 1
    }
  }
  return null
}

function findCsiSequenceEnd(value: string, index: number): number | null {
  let cursor = index
  while (cursor < value.length) {
    const code = value.charCodeAt(cursor)
    if (code < 48 || code > 63) {
      break
    }
    cursor++
  }
  while (cursor < value.length) {
    const code = value.charCodeAt(cursor)
    if (code < 32 || code > 47) {
      break
    }
    cursor++
  }
  return cursor < value.length && value.charCodeAt(cursor) >= 64 && value.charCodeAt(cursor) <= 126 ? cursor : null
}

function isUnsupportedTranscriptControl(code: number): boolean {
  return code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31) || code === 127
}

export function buildBoundedSessionTranscript(capturedText: string): string | null {
  const transcript = trimAgentSessionContext(cleanAgentSessionForkTranscript(tailBoundForkCapture(capturedText)))
  return transcript || null
}

export function buildAgentSessionForkPrompt({
  capturedText,
  sourceLabel,
  agentLabel,
}: AgentSessionForkPromptInput): string | null {
  const transcript = buildBoundedSessionTranscript(capturedText)
  if (!transcript) {
    return null
  }
  const fence = getMarkdownFenceForTranscript(transcript)

  const header = [
    'This is a fork of an existing Pitter agent session.',
    '',
    'Use the captured transcript as background context for this new, independent session. Keep file edits and decisions independent from the original terminal unless I explicitly ask you to coordinate with it.',
    '',
    sourceLabel ? `Source: ${sourceLabel}` : null,
    agentLabel ? `Original agent: ${agentLabel}` : null,
    '',
    'Captured terminal transcript:',
    `${fence}text`,
  ].filter((line): line is string => line !== null)

  return [
    ...header,
    transcript,
    fence,
    '',
    'Acknowledge that you have the forked context, then wait for my next instruction.',
  ].join('\n')
}

function trimAgentSessionContext(value: string, source = 'terminal output'): string {
  if (value.length <= MAX_CONTEXT_CHARS) {
    return value
  }
  let omitted = value.length - MAX_CONTEXT_CHARS
  // Counts the digits of the omitted character count in the budget too.
  for (;;) {
    const marker = `\n\n[Earlier ${source} omitted: ${omitted} characters]\n\n`
    const tail = sliceTailAtCodeUnitLimit(value, MAX_CONTEXT_CHARS - marker.length)
    const actual = value.length - tail.length
    if (actual === omitted) {
      return `${marker}${tail}`
    }
    omitted = actual
  }
}
