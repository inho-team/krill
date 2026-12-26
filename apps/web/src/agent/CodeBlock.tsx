import { Check, Copy, TriangleAlert, WrapText } from 'lucide-react'
import { isValidElement, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { TranscriptContext } from './VirtualRows.js'

const names = new Map(
  Object.entries({
    ts: 'TypeScript',
    typescript: 'TypeScript',
    tsx: 'TSX',
    js: 'JavaScript',
    javascript: 'JavaScript',
    jsx: 'JSX',
    py: 'Python',
    python: 'Python',
    sh: 'Shell',
    bash: 'Bash',
    json: 'JSON',
    html: 'HTML',
    css: 'CSS',
    sql: 'SQL',
    rust: 'Rust',
    rs: 'Rust',
    go: 'Go',
    yaml: 'YAML',
    yml: 'YAML',
    md: 'Markdown',
    markdown: 'Markdown',
  }),
)

export function CodeBlock({ children, blockId }: { children?: ReactNode; blockId: string | undefined }) {
  const { t } = useI18n()
  const pre = useRef<HTMLPreElement>(null)
  const choices = useContext(TranscriptContext)?.wrappedCode
  const [wrapped, setWrapped] = useState(() => !!blockId && !!choices?.has(blockId))
  const [state, setState] = useState<'copyBlock' | 'copied' | 'copyFailed'>('copyBlock')
  const props = isValidElement<{ className?: string; children?: ReactNode }>(children) ? children.props : undefined
  const text = props?.children
  const lang = /language-(\S+)/.exec(props?.className ?? '')?.[1]
  const wrap = t(wrapped ? 'agent.code.unwrap' : 'agent.code.wrap')
  const label = t(`agent.code.${state}`)
  const Icon = state === 'copied' ? Check : state === 'copyFailed' ? TriangleAlert : Copy

  useEffect(() => {
    if (state === 'copyBlock') return
    const timer = window.setTimeout(() => setState('copyBlock'), 1500)
    return () => window.clearTimeout(timer)
  }, [state])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText((pre.current?.textContent ?? '').replace(/\n$/, ''))
      setState('copied')
    } catch {
      setState('copyFailed')
    }
  }
  const toggle = () => {
    if (blockId) {
      if (wrapped) choices?.delete(blockId)
      else choices?.add(blockId)
    }
    setWrapped(!wrapped)
  }

  return (
    <div className="md-code" data-lang={lang} dir="ltr">
      <div className="md-code-head">
        {lang && <span>{names.get(lang.toLowerCase()) ?? lang}</span>}
        <button type="button" aria-label={wrap} title={wrap} aria-pressed={wrapped} onClick={toggle}>
          <WrapText size={14} />
        </button>
        <button type="button" aria-label={label} title={label} data-copy={state} onClick={() => void copy()}>
          <Icon size={14} />
        </button>
      </div>
      <pre ref={pre} data-scroll-x data-wrapped={wrapped || undefined} className="mono">
        {lang && typeof text === 'string' && text.length <= 32000 ? (
          <ColoredCode language={lang} text={text} />
        ) : (
          children
        )}
      </pre>
    </div>
  )
}

// Shows the source text first while streaming. Copy and line wrap still work even if the language file cannot be loaded.
function ColoredCode({ language, text }: { language: string; text: string }) {
  const [result, setResult] = useState<{ language: string; text: string; nodes: ReactNode[] }>()
  useEffect(() => {
    let stale = false
    const timer = window.setTimeout(async () => {
      try {
        const { codeTokens } = await import('./code-tokens.js')
        if (stale) return
        const tokens = await codeTokens(language, text)
        if (stale || !tokens.length) return
        const nodes: ReactNode[] = []
        let offset = 0
        for (const { from, to, kind } of tokens) {
          if (from > offset) nodes.push(text.slice(offset, from))
          nodes.push(
            <span key={from} data-token={kind}>
              {text.slice(from, to)}
            </span>,
          )
          offset = to
        }
        nodes.push(text.slice(offset))
        setResult({ language, text, nodes })
      } catch {
        // Keeps the source text when offline.
      }
    }, 100)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [language, text])
  return (
    <code className={'language-' + language}>
      {result?.text === text && result.language === language ? result.nodes : text}
    </code>
  )
}
