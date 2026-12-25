import { useLinkPreview } from './LinkPreview.js'
import { useWebLink } from '../browser/LinkProvider.js'
import { ChatFile, ChatFileScope, ChatWebLink } from './ChatFiles.js'
import { useContext, memo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'
import { useI18n } from '../i18n/index.js'
import './markdown.css'
import { remarkBreaks } from './remark-breaks.js'
import { remarkUrlTail } from './remark-url-tail.js'

// 물결표 하나는 범위(3~5분)를 쓸 때 흔해서 취소선으로 보지 않는다.
const plugins: Options['remarkPlugins'] = [
  [remarkGfm, { singleTilde: false }],
  remarkCjkFriendly,
  remarkUrlTail,
  remarkBreaks,
]

/** 누를 수 있는 주소는 http·https뿐이다. 나머지는 빈 값이 되어 글자로 보인다. */
const webUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : '')

export function Link({ href, children }: { href?: string | undefined; children?: ReactNode }) {
  const preview = useLinkPreview(href)
  const follow = useWebLink()
  if (!follow && href)
    return (
      <>
        <ChatWebLink href={href}>{children}</ChatWebLink>
        {preview.card}
      </>
    )
  return href ? (
    <>
      <a
        {...preview.props}
        href={href}
        onClick={(e) => {
          if (follow) {
            e.preventDefault()
            follow(e.nativeEvent, href, 'markdown')
          }
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && follow) {
            e.preventDefault()
            follow(e.nativeEvent, href, 'markdown')
          }
        }}
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
      {preview.card}
    </>
  ) : (
    <>{children}</>
  )
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const { t } = useI18n()
  const pre = useRef<HTMLPreElement>(null)
  const [state, setState] = useState<'copy' | 'copied' | 'copyFailed'>('copy')
  const props = (children as { props?: { className?: string } } | undefined)?.props
  const lang = /language-(\S+)/.exec(props?.className ?? '')?.[1]
  const copy = async () => {
    try {
      await navigator.clipboard.writeText((pre.current?.textContent ?? '').replace(/\n$/, ''))
      setState('copied')
    } catch {
      setState('copyFailed')
    }
  }
  return (
    <div className="md-code" data-lang={lang}>
      <div className="md-code-head">
        <span className="mono">{lang}</span>
        <button onClick={() => void copy()} onBlur={() => setState('copy')}>
          {t(`agent.code.${state}`)}
        </button>
      </div>
      <pre ref={pre} data-scroll-x className="mono">
        {children}
      </pre>
    </div>
  )
}

/** 굵은 글씨만 있는 문단인지. 에이전트는 소제목을 자주 이렇게 쓴다. */
const boldOnly = (node: { children: { type: string; value?: string; tagName?: string }[] } | undefined) => {
  const rest = node?.children.filter((c) => c.type !== 'text' || c.value?.trim()) ?? []
  return rest.length === 1 && rest[0]!.tagName === 'strong'
}

const components: Components = {
  span: ({ node, children }) => {
    const props = node?.properties
    const path = props?.dataChatPath
    if (typeof path !== 'string') return <span>{children}</span>
    const line = Number(props?.dataChatLine)
    const column = Number(props?.dataChatColumn)
    return (
      <ChatFile
        target={{ path, ...(line ? { line } : {}), ...(column ? { column } : {}) }}
        detected={props?.dataDetected === true}
      >
        {children}
      </ChatFile>
    )
  },
  p: ({ node, children }) => <p data-bold-line={boldOnly(node) || undefined}>{children}</p>,
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  // 답을 보는 것만으로 밖에 요청이 나가지 않게, 이미지는 불러오지 않고 링크로 보인다.
  img: ({ src, alt }) => <Link href={typeof src === 'string' ? src : undefined}>{alt || src}</Link>,
  table: ({ children }) => (
    <div data-scroll-x className="md-table">
      <table>{children}</table>
    </div>
  ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
}

/** 에이전트의 답을 꾸며 보인다. 답에 든 HTML은 실행하지 않고 글자로 보인다. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const scope = useContext(ChatFileScope)
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={scope?.plugin ? [...plugins, scope.plugin] : plugins}
        components={components}
        urlTransform={webUrl}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
