import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isDeclined } from '../admin/unlock.js'
import {
  TOOL_MAX_ASSIGNED,
  type BotTool,
  type BotToolAction,
  type BotToolsSnapshot,
  type BotToolVersion,
  type ToolFiles,
} from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import type { MessageKey } from '../i18n/en.js'
import { diffLines, foldDiff } from '../git/diff.js'
import '../theme/form.css'
import './bot-tools.css'

/** 화면이 쓰는 도구 API. */
export type BotToolsClient = {
  list(revision: number): Promise<BotToolsSnapshot | null>
  files(id: string, n: number): Promise<{ files: ToolFiles }>
  act(action: BotToolAction): Promise<BotToolsSnapshot>
}

const POLL_MS = 4000
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

type State = 'approved' | 'pending' | 'rejected' | 'off'
const stateOf = (t: BotTool): State =>
  t.off ? 'off' : t.pending !== null ? 'pending' : t.approved !== null ? 'approved' : 'rejected'
const LABEL: Record<State, MessageKey> = {
  approved: 'tool.approved',
  pending: 'tool.pending',
  rejected: 'tool.rejected',
  off: 'tool.off',
}

/** 도구 목록을 주기적으로 받는다. */
function useTools(client: BotToolsClient) {
  const [snap, setSnap] = useState<BotToolsSnapshot>()
  const [error, setError] = useState('')
  const revision = useRef(0)
  const take = useCallback((s: BotToolsSnapshot | null) => {
    if (!s) return
    revision.current = s.revision
    setSnap(s)
  }, [])
  useEffect(() => {
    let alive = true
    const load = () =>
      client.list(revision.current).then(
        (s) => alive && take(s),
        (e) => alive && setError(errorText(e)),
      )
    void load()
    const timer = setInterval(() => void load(), POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [client, take])
  return { snap, take, error, setError }
}

/** 승인을 기다리는 도구가 있는 팀원. 채널 목록에 표시한다. */
export function usePendingTools(client: BotToolsClient): Set<string> {
  const { snap } = useTools(client)
  const key = (snap?.tools ?? [])
    .flatMap((x) => (x.pending !== null && x.ownerId ? [x.ownerId] : []))
    .sort()
    .join('\n')
  return useMemo(() => new Set(key ? key.split('\n') : []), [key])
}

type Person = { id: string; name: string }

/** 봇이 만든 도구와 배정받은 도구. 사용자가 파일을 읽고 승인한다(설계: pitter-bot-tools). */
export function BotTools(p: { memberId: string; client: BotToolsClient; members?: Person[] }) {
  const { memberId, client } = p
  const { t } = useI18n()
  const { snap, take, error, setError } = useTools(client)
  const [open, setOpen] = useState<string>()
  const act = async (a: BotToolAction) => {
    try {
      setError('')
      take(await client.act(a))
    } catch (e) {
      // 잠금 창을 스스로 닫은 것은 오류로 보이지 않는다.
      if (!isDeclined(e)) setError(errorText(e))
      // 그 사이 바뀐 판을 다시 보여 준다.
      void client.list(0).then(take, () => {})
    }
  }
  const all = snap?.tools ?? []
  const tools = all.filter((x) => x.ownerId === memberId)
  const others = all.filter((x) => x.ownerId !== null && x.ownerId !== memberId)
  const orphans = all.filter((x) => x.ownerId === null)
  const given = others.filter((x) => x.sharedWith?.includes(memberId))
  const nameOf = (id: string | null) => p.members?.find((m) => m.id === id)?.name ?? ''
  const describe = (tool: BotTool) =>
    (tool.versions.find((v) => v.n === (tool.pending ?? tool.approved)) ?? tool.versions.at(-1))?.description
  const row = (tool: BotTool) => {
    const state = stateOf(tool)
    return (
      <section key={tool.id} className="bot-tool" aria-label={tool.name}>
        <button
          className="bot-tool-head"
          aria-expanded={open === tool.id}
          onClick={() => setOpen(open === tool.id ? undefined : tool.id)}
        >
          <span>{tool.name}</span>
          <i className={`bot-tool-state ${state}`}>{t(LABEL[state])}</i>
          <small>{describe(tool)}</small>
        </button>
        {/* 대기 판이 새로 올라오거나 승인되면 그 판부터 다시 보여 준다. */}
        {open === tool.id && (
          <Detail
            key={`${tool.pending}:${tool.approved}`}
            tool={tool}
            client={client}
            act={act}
            {...(tool.ownerId === null ? { adopt: memberId } : {})}
          />
        )}
      </section>
    )
  }
  return (
    <div className="bot-tools ui-section">
      <b>
        {t('tool.title')} <small>{tools.length}</small>
      </b>
      {snap && !tools.length && <p className="ui-empty">{t('tool.empty')}</p>}
      {tools.map(row)}
      {!!others.length && (
        <>
          <b>
            {t('tool.given')}{' '}
            <small>
              {given.length} / {TOOL_MAX_ASSIGNED}
            </small>
          </b>
          <div className="ui-list">
            {others.map((tool) => {
              const on = given.includes(tool)
              const state = stateOf(tool)
              return (
                <label key={tool.id} className="ui-row">
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!on && given.length >= TOOL_MAX_ASSIGNED}
                    onChange={(e) => void act({ kind: 'share', id: tool.id, memberId, on: e.target.checked })}
                  />
                  <span>
                    {tool.name}
                    {nameOf(tool.ownerId) && ` · ${nameOf(tool.ownerId)}`}
                    {tool.approved === null || tool.off ? ` · ${t(LABEL[state])}` : ''}
                    <small>{describe(tool)}</small>
                  </span>
                </label>
              )
            })}
          </div>
        </>
      )}
      {!!orphans.length && (
        <>
          <b>
            {t('tool.orphans')} <small>{orphans.length}</small>
          </b>
          {orphans.map(row)}
        </>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  )
}

function Detail(p: {
  tool: BotTool
  client: BotToolsClient
  act: (a: BotToolAction) => Promise<void>
  /** 주인 없는 도구를 넘겨받을 팀원. */
  adopt?: string
}) {
  const { tool, client } = p
  const { t } = useI18n()
  const first = tool.pending ?? tool.approved ?? tool.versions.at(-1)?.n
  const [n, setN] = useState(first)
  const [files, setFiles] = useState<Record<number, ToolFiles>>({})
  const [reason, setReason] = useState('')
  const [rejecting, setRejecting] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const version: BotToolVersion | undefined = tool.versions.find((v) => v.n === n)
  const need = [n, tool.approved].filter((x): x is number => x !== undefined && x !== null && !files[x])
  const missing = need.join(',')
  useEffect(() => {
    let alive = true
    for (const x of missing ? missing.split(',').map(Number) : [])
      client.files(tool.id, x).then(
        (r) => alive && setFiles((f) => ({ ...f, [x]: r.files })),
        (e) => alive && setError(errorText(e)),
      )
    return () => {
      alive = false
    }
  }, [client, tool.id, missing])
  if (!version || n === undefined) return null
  const mine = files[n]
  const base = tool.approved !== null && tool.approved !== n ? files[tool.approved] : undefined
  const comparing = tool.approved !== null && tool.approved !== n
  const mark = (path: string) =>
    !comparing || !base || !mine
      ? ''
      : !(path in base)
        ? t('tool.added')
        : !(path in mine)
          ? t('tool.removed')
          : base[path] === mine[path]
            ? ''
            : t('tool.changed')
  const paths = mine ? [...new Set([...Object.keys(mine), ...(base ? Object.keys(base) : [])])].sort() : []
  const pending = tool.pending === n && version.state === 'pending'
  // 읽을 파일이 모두 온 뒤에만 승인할 수 있다.
  const ready = !!mine && (!comparing || !!base)
  return (
    <div className="bot-tool-body">
      <div className="bot-tool-versions">
        {tool.versions.map((v) => (
          <button key={v.n} aria-pressed={v.n === n} onClick={() => setN(v.n)}>
            {t('tool.version', { n: v.n })}
            {v.n === tool.approved ? ` · ${t('tool.running')}` : v.n === tool.pending ? ` · ${t('tool.pending')}` : ''}
          </button>
        ))}
      </div>
      <code className="bot-tool-run">{version.run.join(' ')}</code>
      {version.usage && <small>{version.usage}</small>}
      {version.state === 'rejected' && (
        <small>
          {t('tool.rejected')}
          {version.reason ? ` · ${version.reason}` : ''}
        </small>
      )}
      {!mine && !error && <small>{t('tool.loading')}</small>}
      {paths.map((path) => (
        <details key={path} open={path !== 'tool.json' && mark(path) !== ''}>
          <summary>
            {path}
            {mark(path) && <i>{mark(path)}</i>}
          </summary>
          {mine && path in mine ? (
            base && path in base && base[path] !== mine[path] ? (
              <Changes before={base[path]!} after={mine[path]!} />
            ) : (
              <pre>{mine[path]}</pre>
            )
          ) : null}
        </details>
      ))}
      {pending && (
        <div className="bot-tool-actions">
          <small>{t('tool.reviewHint')}</small>
          {rejecting ? (
            <>
              <input
                value={reason}
                maxLength={300}
                placeholder={t('tool.reason')}
                aria-label={t('tool.reason')}
                onChange={(e) => setReason(e.target.value)}
              />
              <button
                onClick={() =>
                  void p.act({
                    kind: 'reject',
                    id: tool.id,
                    n,
                    ...(reason.trim() ? { reason: reason.trim() } : {}),
                  })
                }
              >
                {t('tool.rejectConfirm')}
              </button>
              <button onClick={() => setRejecting(false)}>{t('tool.cancel')}</button>
            </>
          ) : (
            <>
              <button
                className="primary"
                disabled={!ready}
                onClick={() => void p.act({ kind: 'approve', id: tool.id, n, hash: version.hash })}
              >
                {t('tool.approve', { n })}
              </button>
              <button onClick={() => setRejecting(true)}>{t('tool.reject')}</button>
            </>
          )}
        </div>
      )}
      <div className="bot-tool-actions">
        {p.adopt && (
          <button onClick={() => void p.act({ kind: 'transfer', id: tool.id, ownerId: p.adopt! })}>
            {t('tool.adopt')}
          </button>
        )}
        {version.state === 'approved' && n !== tool.approved && (
          <button onClick={() => void p.act({ kind: 'restore', id: tool.id, n })}>{t('tool.restore', { n })}</button>
        )}
        {tool.approved !== null && (
          <button onClick={() => void p.act({ kind: 'off', id: tool.id, off: !tool.off })}>
            {t(tool.off ? 'tool.turnOn' : 'tool.turnOff')}
          </button>
        )}
        {removing ? (
          <>
            <button className="danger" onClick={() => void p.act({ kind: 'delete', id: tool.id })}>
              {t('tool.deleteConfirm')}
            </button>
            <button onClick={() => setRemoving(false)}>{t('tool.cancel')}</button>
          </>
        ) : (
          <button onClick={() => setRemoving(true)}>{t('tool.delete')}</button>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
    </div>
  )
}

/** 승인된 판과의 줄 단위 차이. 바뀌지 않은 긴 구간은 접는다. */
function Changes({ before, after }: { before: string; after: string }) {
  const { t } = useI18n()
  const lines = useMemo(() => diffLines(before, after), [before, after])
  const parts = useMemo(() => foldDiff(lines), [lines])
  return (
    <pre className="bot-tool-diff">
      {parts.map((part) =>
        part.folded ? (
          <span key={part.from} className="fold">
            {t('tool.folded', { count: part.count })}
            {'\n'}
          </span>
        ) : (
          lines.slice(part.from, part.from + part.count).map((l, i) => (
            <span key={part.from + i} className={l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : undefined}>
              {l.kind} {l.text}
              {'\n'}
            </span>
          ))
        ),
      )}
    </pre>
  )
}
