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

// A single tilde is common in ranges (3~5 min), so it is not treated as strikethrough.
const plugins: Options['remarkPlugins'] = [
  [remarkGfm, { singleTilde: false }],
  remarkCjkFriendly,
  remarkUrlTail,
  remarkBreaks,
]

/** Only http and https addresses can be clicked. The rest become empty values and show as text. */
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

/** Whether a paragraph holds only bold text. Agents often write subheadings this way. */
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
  // Images are shown as links instead of loaded, so that merely viewing an answer sends no request outside.
  img: ({ src, alt }) => <Link href={typeof src === 'string' ? src : undefined}>{alt || src}</Link>,
  table: ({ children }) => (
    <div data-scroll-x className="md-table">
      <table>{children}</table>
    </div>
  ),
  pre: ({ node, children }) => <Fence line={node?.position?.start.line}>{children}</Fence>,
}

/** Renders an agent's answer with formatting. HTML in the answer is shown as text, never executed. */
export const Markdown = memo(function Markdown({
  text,
  source,
  rehypePlugins,
}: {
  text: string
  source?: string
  /** A plugin that changes the rendered result (highlighting quoted spots in knowledge). Do not create a new one on every call. */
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
