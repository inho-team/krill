import type { PullRequest, ReviewCheck, ReviewCheckDetails } from '@pitter/protocol'
import { useState } from 'react'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { useI18n, type Translate } from '../i18n/index.js'
import { checkMessage, current, outputOf, stateOf, webUrl, type CheckState } from './checks.js'
import { SendToAgent } from './SendToAgent.js'
import { askOf } from './useReview.js'

const COLOR: Record<CheckState, string> = {
  pass: 'var(--green)',
  fail: 'var(--redtext)',
  running: 'var(--hash)',
  other: 'var(--muted)',
}
const MARK: Record<CheckState, string> = { pass: '✓', fail: '✕', running: '●', other: '–' }

function summary(t: Translate, all: ReviewCheck[]): { text: string; state: CheckState } {
  const now = current(all)
  const count = (s: CheckState) => now.filter((c) => stateOf(c) === s).length
  const total = now.length
  if (!total) return { text: t('ci.none'), state: 'other' }
  if (count('fail')) return { text: t('ci.fail', { n: count('fail'), total }), state: 'fail' }
  if (count('running')) return { text: t('ci.running', { n: count('running'), total }), state: 'running' }
  if (count('pass') === total) return { text: t('ci.pass', { n: total }), state: 'pass' }
  return { text: t('ci.done', { n: total }), state: 'other' }
}

type Opened = { key: string; details: ReviewCheckDetails | null | undefined; error?: string }
const keyOf = (c: ReviewCheck) => `${c.checkRunId ?? ''}\u0000${c.name}\u0000${c.url ?? ''}`

/** The PR's checks. For failed ones, view the output and hand them to an agent, or rerun them. */
export function ChecksList(p: {
  store: PitterStore
  worktree: WorktreeRef
  pr: PullRequest
  checks: ReviewCheck[]
  touch: boolean
  onRestarted(): Promise<void>
  onOpened?: (() => void) | undefined
}) {
  const { t } = useI18n()
  const { client } = p.store
  const { hostId, worktreeId } = p.worktree
  const [shown, setShown] = useState(false)
  const [open, setOpen] = useState<Opened>()
  const [handing, setHanding] = useState<string>()
  const [busy, setBusy] = useState(false)
  const sum = summary(t, p.checks)
  const failed = current(p.checks).some((c) => stateOf(c) === 'fail')
  const height = p.touch ? 44 : 30
  const button = {
    height,
    padding: '0 10px',
    borderRadius: 6,
    border: '1px solid var(--line2)',
    fontSize: 12.5,
    color: 'var(--text)',
  } as const

  const toggle = (c: ReviewCheck) => {
    const key = keyOf(c)
    if (open?.key === key) return setOpen(undefined)
    setOpen({ key, details: undefined })
    const settle = (o: Omit<Opened, 'key'>) => setOpen((now) => (now?.key === key ? { key, ...o } : now))
    client.review
      .check(hostId, {
        worktree: worktreeId,
        name: c.name,
        url: c.url,
        ...(p.pr.repo ? { repo: p.pr.repo } : {}),
        ...(c.checkRunId ? { checkRunId: c.checkRunId } : {}),
        ...(c.workflowRunId ? { workflowRunId: c.workflowRunId } : {}),
      })
      .then(
        ({ details }) => settle({ details }),
        (e: unknown) => settle({ details: null, error: (e as Error).message }),
      )
  }
  const rerun = async () => {
    setBusy(true)
    try {
      await client.review.rerun(hostId, askOf(worktreeId, p.pr))
      setOpen(undefined)
      await p.onRestarted()
    } catch (e) {
      p.store.notify(e)
    } finally {
      setBusy(false)
    }
  }

  if (!p.checks.length) return <span style={{ paddingBottom: 6, color: 'var(--muted)' }}>{sum.text}</span>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <button
          aria-expanded={shown}
          onClick={() => setShown((s) => !s)}
          style={{
            flex: 1,
            minWidth: 'max-content',
            height,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 12.5,
          }}
        >
          <span aria-hidden style={{ color: COLOR[sum.state] }}>
            {MARK[sum.state]}
          </span>
          {sum.text}
          <span aria-hidden style={{ fontSize: 10, color: 'var(--muted)' }}>
            {shown ? '⌃' : '⌄'}
          </span>
        </button>
        {failed && (
          <button disabled={busy} onClick={() => void rerun()} style={button}>
            {t(busy ? 'ci.rerunning' : 'ci.rerun')}
          </button>
        )}
      </div>
      {shown &&
        p.checks.map((c) => {
          const state = stateOf(c)
          const key = keyOf(c)
          // Does not show old failure output for a check that has started running again.
          const mine = state === 'fail' && open?.key === key ? open : undefined
          const url = webUrl(c.url)
          const output = mine?.details ? outputOf(mine.details) : ''
          const line = (
            <>
              <span aria-hidden style={{ flex: 'none', color: COLOR[state] }}>
                {MARK[state]}
              </span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left', overflowWrap: 'anywhere' }}>{c.name}</span>
              {c.stale && <span style={{ flex: 'none', color: 'var(--muted)' }}>{t('ci.stale')}</span>}
              <span style={{ flex: 'none', color: COLOR[state] }}>{t(`ci.state.${state}`)}</span>
            </>
          )
          const row = { minHeight: height, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 } as const
          return (
            <div key={key} data-check style={{ borderTop: '1px solid var(--line)', paddingRight: 6, minWidth: 0 }}>
              {state === 'fail' ? (
                <button
                  aria-expanded={!!mine}
                  title={t('ci.details', { name: c.name })}
                  onClick={() => toggle(c)}
                  style={{ ...row, width: '100%' }}
                >
                  {line}
                </button>
              ) : (
                <div style={row}>{line}</div>
              )}
              {mine && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 8 }}>
                  {mine.details === undefined ? (
                    <span style={{ color: 'var(--muted)' }}>{t('ci.reading')}</span>
                  ) : output ? (
                    <pre
                      className="mono"
                      tabIndex={0}
                      aria-label={t('ci.details', { name: c.name })}
                      style={{
                        margin: 0,
                        maxHeight: 260,
                        overflow: 'auto',
                        padding: 10,
                        borderRadius: 6,
                        background: 'var(--bg)',
                        fontSize: 11.5,
                        lineHeight: 1.5,
                        whiteSpace: 'pre-wrap',
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {output}
                    </pre>
                  ) : (
                    <span style={{ lineHeight: 1.45, color: mine.error ? 'var(--redtext)' : 'var(--muted)' }}>
                      {mine.error ?? t('ci.noOutput')}
                    </span>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button
                      disabled={mine.details === undefined}
                      onClick={() => setHanding(checkMessage(t, p.pr, c, mine.details ?? null))}
                      style={{
                        ...button,
                        border: 0,
                        background: 'var(--accent-fill)',
                        color: 'var(--accent-on)',
                        fontWeight: 600,
                      }}
                    >
                      {t('ci.hand')}
                    </button>
                    {url && (
                      <a
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ ...button, display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
                      >
                        {t('pr.newTab')}
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      {handing !== undefined && (
        <SendToAgent
          store={p.store}
          worktree={p.worktree}
          title={t('ci.handTitle')}
          initial={handing}
          onClose={() => setHanding(undefined)}
          onOpened={p.onOpened}
        />
      )}
    </div>
  )
}
