import type { CSSProperties } from 'react'

/** 엔진 표식 색(01-design-mockup 4.0.3절 엔진 표식 표). */
export const ENGINES: Record<string, { letter: string; name: string; bg: string; fg: string }> = {
  claude: { letter: 'C', name: 'Claude Code', bg: 'var(--tagamber)', fg: 'var(--engc)' },
  codex: { letter: 'X', name: 'Codex', bg: 'var(--taggray)', fg: 'var(--text)' },
  gemini: { letter: 'G', name: 'Gemini CLI', bg: 'var(--tagblue)', fg: 'var(--blue)' },
}

export function engineOf(agent: string) {
  return (
    ENGINES[agent] ?? {
      letter: agent.slice(0, 1).toUpperCase() || '?',
      name: agent,
      bg: 'var(--taggray)',
      fg: 'var(--muted)',
    }
  )
}

/** 정사각 글자 표식. 크기에 따라 모서리·글자 크기를 시안 값으로 맞춘다. */
export function EngineMark({ agent, size, style }: { agent: string; size: number; style?: CSSProperties }) {
  const e = engineOf(agent)
  const radius = size >= 28 ? 7 : size >= 18 ? 5 : 4
  const font = size >= 28 ? 13 : size >= 18 ? 10 : size >= 16 ? 9.5 : 9
  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        flex: 'none',
        borderRadius: radius,
        background: e.bg,
        color: e.fg,
        fontSize: font,
        fontWeight: 700,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        lineHeight: 1,
        ...style,
      }}
    >
      {e.letter}
    </span>
  )
}
