import { useLinkPreview } from './LinkPreview.js'
import { useWebLink } from '../browser/link-context.js'
import { ChatFile, ChatFileScope, ChatWebLink } from './ChatFiles.js'
import { createContext, useContext, memo, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock.js'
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

/** 굵은 글씨만 있는 문단인지. 에이전트는 소제목을 자주 이렇게 쓴다. */
const boldOnly = (node: { children: { type: string; value?: string; tagName?: string }[] } | undefined) => {
  const rest = node?.children.filter((c) => c.type !== 'text' || c.value?.trim()) ?? []
  return rest.length === 1 && rest[0]!.tagName === 'strong'
}

const Source = createContext<string | undefined>(undefined)

function Fence({ children, line }: { children?: ReactNode; line: number | undefined }) {
  const source = useContext(Source)
  const id = source && line ? JSON.stringify([source, line]) : undefined
  return (
    <CodeBlock key={id} blockId={id}>
      {children}
    </CodeBlock>
  )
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
  pre: ({ node, children }) => <Fence line={node?.position?.start.line}>{children}</Fence>,
}

/** 에이전트의 답을 꾸며 보인다. 답에 든 HTML은 실행하지 않고 글자로 보인다. */
export const Markdown = memo(function Markdown({
  text,
  source,
  rehypePlugins,
}: {
  text: string
  source?: string
  /** 그린 뒤의 모양을 바꾸는 플러그인(지식의 인용 자리 칠하기). 부를 때마다 새로 만들지 않는다. */
  rehypePlugins?: Options['rehypePlugins']
}) {
  const scope = useContext(ChatFileScope)
  return (
    <div className="md">
      <Source.Provider value={source}>
        <ReactMarkdown
          remarkPlugins={scope?.plugin ? [...plugins, scope.plugin] : plugins}
          rehypePlugins={rehypePlugins}
          components={components}
          urlTransform={webUrl}
        >
          {text}
        </ReactMarkdown>
      </Source.Provider>
    </div>
  )
})
