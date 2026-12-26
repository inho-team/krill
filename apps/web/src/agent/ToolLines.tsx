import { Check, Wrench as WrenchIcon } from 'lucide-react'
import type { AgentItem } from '@pitter/protocol'
import { createContext, useContext, memo, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { ChevronDown, FileIcon, GlobeIcon, PencilIcon, SearchIcon, TerminalIcon, ThoughtIcon } from '../theme/icons.js'
import { Markdown } from './Markdown.js'

// Shows tools and thinking as single lines without boxes. The layout and grouping come from orca chat (NOTICE.md).

type Tool = NonNullable<AgentItem['tool']>

const isCommand = (name: string) => /^(bash|exec|shell|local_shell|run_command|command)/i.test(name)

function ToolIcon({ name }: { name: string }) {
  const Icon = isCommand(name)
    ? TerminalIcon
    : /web|url|browser|fetch/i.test(name)
      ? GlobeIcon
      : /edit|write|patch|diff|replace/i.test(name)
        ? PencilIcon
        : /grep|glob|search|find/i.test(name)
          ? SearchIcon
          : /read|view/i.test(name)
            ? FileIcon
            : WrenchIcon
  return <Icon size={14} />
}

/** Icon 14 + text + chevron. Not clickable when there is nothing to expand. */
function Line(p: {
  icon: ReactNode
  open: boolean
  onToggle?: (() => void) | undefined
  complete?: boolean
  live?: boolean
  children: ReactNode
}) {
  const inner = (
    <>
      <span className="tool-line-icon">{p.icon}</span>
      <span className="tool-line-text" data-live={p.live || undefined}>
        {p.children}
      </span>
      {p.complete && !p.open ? (
        <Check size={12} />
      ) : (
        p.onToggle && (
          <ChevronDown
            size={14}
            style={{ transform: p.open ? undefined : 'rotate(-90deg)', transition: 'transform .15s' }}
          />
        )
      )}
    </>
  )
  return p.onToggle ? (
    <button className="tool-line" aria-expanded={p.open} onClick={p.onToggle}>
      {inner}
    </button>
  ) : (
    <div className="tool-line">{inner}</div>
  )
}

type Output = { text: string; totalBytes?: number }
export const ToolOutputContext = createContext<((itemId: string, revision: number) => Promise<Output | null>) | null>(
  null,
)

function ToolOutput({ tool, item }: { tool: Tool; item: AgentItem }) {
  const read = useContext(ToolOutputContext)
  const { t } = useI18n()
  const [full, setFull] = useState<Output | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle')
  const source = full?.text ?? tool.output ?? ''
  // Removes only ANSI colors and cursor movement commands mixed into the output.
  // eslint-disable-next-line no-control-regex
  const text = source.replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g, '')
  const clipped = !full && (text.length > 4000 || tool.outputBytes !== undefined)
  const show = async () => {
    if (state === 'loading') return
    setState('loading')
    try {
      const remote = tool.outputBytes !== undefined && read ? await read(item.id, item.revision) : null
      setFull(
        remote ?? {
          text: tool.outputBytes !== undefined ? source.replace(/…$/, '') : source,
          ...(tool.outputBytes !== undefined ? { totalBytes: tool.outputBytes } : {}),
        },
      )
      setState('idle')
    } catch {
      setState('failed')
    }
  }
  return (
    <>
      <pre className="mono" data-tool-output>
        {clipped && text.length > 4000 ? text.slice(0, 3999).replace(/[\ud800-\udbff]$/, '') + '…' : text}
      </pre>
      {clipped && (
        <button type="button" className="tool-expand" disabled={state === 'loading'} onClick={() => void show()}>
          {t('agent.toolFull')}
        </button>
      )}
      {state === 'failed' && <small role="alert">{t('agent.toolLoadFailed')}</small>}
      {full?.totalBytes !== undefined && (
        <small>
          {t('agent.toolPartial', {
            shown: new TextEncoder().encode(source).length,
            total: full.totalBytes,
          })}
        </small>
      )}
    </>
  )
}

export function ToolLine({ tool, item }: { tool: Tool; item: AgentItem }) {
  const [open, setOpen] = useState(false)
  // Commands that do not fit on one line can also be expanded.
  const long = tool.input.length > 80 || tool.input.includes('\n')
  const more = !!tool.output || long
  return (
    <div data-item="tool" data-state={tool.state}>
      <Line
        icon={<ToolIcon name={tool.name} />}
        open={open}
        live={tool.state === 'running'}
        onToggle={more ? () => setOpen((o) => !o) : undefined}
      >
        {/* The icon already identifies a command. The name is kept only for screen readers. */}
        <span className={tool.input && isCommand(tool.name) ? 'sr-only' : 'tool-line-name'}>{tool.name} </span>
        <span className="tool-line-target" title={tool.input}>
          {tool.input}
        </span>
        <State state={tool.state} />
      </Line>
      {open && (
        <div className="tool-detail">
          {long && <pre className="mono">{tool.input}</pre>}
          {tool.output && <ToolOutput key={item.revision} item={item} tool={tool} />}
        </div>
      )}
    </div>
  )
}

/** Finished tools carry no mark. Only failures and progress stand out. */
function State({ state }: { state: Tool['state'] }) {
  const { t } = useI18n()
  return (
    <span className={state === 'completed' ? 'sr-only' : 'tool-line-state'} data-state={state}>
      {t(`agent.tool.${state}`)}
    </span>
  )
}

export function Reasoning({ text, live }: { text?: string | undefined; live: boolean }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <div data-item="reasoning">
      <Line
        icon={<ThoughtIcon size={14} />}
        open={open}
        live={live}
        onToggle={text ? () => setOpen((o) => !o) : undefined}
      >
        {t(live ? 'agent.thinking' : 'agent.thought')}
      </Line>
      {open && text && (
        <div className="tool-detail reasoning-text">
          <Markdown text={text} />
        </div>
      )}
    </div>
  )
}

/** Folds consecutive tools into one line. Shows the current action while working, and how many were used when done. */
export const ToolRun = memo(
  function ToolRun({ items, live }: { items: AgentItem[]; live: boolean }) {
    const { t } = useI18n()
    const [open, setOpen] = useState(false)
    const tools = items.flatMap((i) => i.tool ?? [])
    const interrupted = tools.filter((x) => x.state === 'interrupted').length
    const failed = tools.filter((x) => x.state === 'failed').length
    const reads = tools.filter((x) => /^(read|read_file)$/i.test(x.name)).length
    const searches = tools.filter((x) => /^(grep|glob|search)$/i.test(x.name)).length
    const summary =
      reads + searches === tools.length && tools.every((x) => x.state === 'completed')
        ? [
            reads && t(reads === 1 ? 'agent.readOne' : 'agent.readMany', { count: reads }),
            searches && t(searches === 1 ? 'agent.searchOne' : 'agent.searchMany', { count: searches }),
          ]
            .filter(Boolean)
            .join(t('agent.toolAnd'))
        : t('agent.toolRun', { count: tools.length })
    const now = live ? tools.findLast((x) => x.state === 'running') : undefined
    return (
      <div data-item="tool-run">
        <Line
          icon={now ? <ToolIcon name={now.name} /> : <WrenchIcon size={14} />}
          complete={tools.every((x) => x.state === 'completed')}
          open={open}
          live={!!now}
          onToggle={() => setOpen((o) => !o)}
        >
          <span className="tool-line-target">{now ? now.input || now.name : summary}</span>
          {now && <span className="tool-line-name">{t('agent.toolRun', { count: tools.length })}</span>}
          {interrupted > 0 && (
            <span className="tool-line-state" data-state="interrupted">
              {t('agent.toolRunInterrupted', { count: interrupted })}
            </span>
          )}
          {failed > 0 && (
            <span className="tool-line-state" data-state="failed">
              {t('agent.toolRunFailed', { count: failed })}
            </span>
          )}
        </Line>
        {open && (
          <div className="tool-run-rows">
            {items.map((i) =>
              i.tool ? (
                <ToolLine key={i.id} tool={i.tool} item={i} />
              ) : i.kind === 'reasoning' ? (
                <Reasoning key={i.id} text={i.text} live={false} />
              ) : null,
            )}
          </div>
        )}
      </div>
    )
  },
  (a, b) => a.live === b.live && a.items.length === b.items.length && a.items.every((x, i) => x === b.items[i]),
)

/** The end of a turn that a person should know about, such as failure or cancellation. */
export const badTurn = (item: AgentItem) => /fail|cancel|interrupt|abort|error/i.test(item.label ?? '')

/** Groups two or more consecutive tools. Thinking in between and invisible turn boundaries do not break the group. */
export function groupTools(items: AgentItem[]): (AgentItem | AgentItem[])[] {
  const out: (AgentItem | AgentItem[])[] = []
  let run: AgentItem[] = []
  const flush = () => {
    if (run.filter((i) => i.tool).length < 2) out.push(...run)
    else {
      // Thinking before or after the tools stays outside the group.
      const first = run.findIndex((i) => i.tool)
      const last = run.findLastIndex((i) => i.tool)
      out.push(...run.slice(0, first), run.slice(first, last + 1), ...run.slice(last + 1))
    }
    run = []
  }
  for (const i of items) {
    if ((i.kind === 'tool' && i.tool) || i.kind === 'reasoning' || (i.kind === 'turn' && !badTurn(i))) run.push(i)
    else {
      flush()
      out.push(i)
    }
  }
  flush()
  return out
}
