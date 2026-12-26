import type { FoundText, TextMatch } from '@pitter/protocol'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { PanelTabs } from '../chrome/PanelTabs.js'
import { useI18n } from '../i18n/index.js'
import { input } from '../team/DialogFrame.js'
import { useKept } from './kept.js'

export type FindMode = 'name' | 'text'
type Options = { caseSensitive: boolean; wholeWord: boolean; regex: boolean }
type Found = { path: string; match?: TextMatch }
type Result = { key: string; items: Found[]; truncated: boolean; badPattern?: true; error?: string }

const PLAIN: Options = { caseSensitive: false, wholeWord: false, regex: false }
/** The wait between the end of typing and the search (ms). Content search scans the whole repository, so it waits longer. */
const WAIT_MS = { name: 80, text: 250 }
const flat = (r: FoundText): Found[] => r.files.flatMap((f) => f.matches.map((match) => ({ path: f.path, match })))

/** Find files (⌘P) and find in content (⌘⇧F). New input cancels the previous search. */
export function FindDialog(p: {
  client: PitterClient
  worktree: WorktreeRef
  mode: FindMode
  onMode(m: FindMode): void
  onOpen(path: string, line?: number): void
  onClose(): void
}) {
  const { t } = useI18n()
  const { client, mode, onClose } = p
  const { hostId, worktreeId } = p.worktree
  // Remembers the search text so that, after opening a match, one can come back and pick the next.
  const [query, setQuery] = useKept(client, p.worktree, `find-${mode}`, '')
  const [options, setOptions] = useKept(client, p.worktree, 'find-options', PLAIN)
  const [result, setResult] = useState<Result>()
  const [picked, setPicked] = useState({ key: '', i: 0 })
  const field = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  /** Enter was pressed before the answer arrived. Opens the first result when it does. */
  const wanted = useRef('')
  const latest = useRef(p)
  useEffect(() => {
    latest.current = p
  })

  const blank = !query.trim()
  const { caseSensitive, wholeWord, regex } = options
  const key = JSON.stringify([mode, query, ...(mode === 'text' ? [caseSensitive, wholeWord, regex] : [])])
  useEffect(() => {
    if (blank) return
    const stop = new AbortController()
    const search = async (): Promise<Result> => {
      if (mode === 'name') {
        const r = await client.files.find(hostId, worktreeId, query.trim(), stop.signal)
        return { key, items: r.files.map(({ path }) => ({ path })), truncated: r.truncated }
      }
      const a = { worktree: worktreeId, query, caseSensitive, wholeWord, regex }
      const r = await client.files.search(hostId, a, stop.signal)
      return { key, items: flat(r), truncated: r.truncated, ...(r.badPattern ? { badPattern: true } : {}) }
    }
    const timer = setTimeout(() => {
      search()
        .catch((e: unknown): Result => ({
          key,
          items: [],
          truncated: false,
          error: e instanceof Error ? e.message : String(e),
        }))
        .then((r) => {
          if (stop.signal.aborted) return
          setResult(r)
          const first = r.items[0]
          if (wanted.current === key && first) latest.current.onOpen(first.path, first.match?.line)
        })
    }, WAIT_MS[mode])
    return () => {
      clearTimeout(timer)
      stop.abort()
    }
  }, [client, hostId, worktreeId, mode, query, blank, caseSensitive, wholeWord, regex, key])

  useEffect(() => field.current?.select(), [mode])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Keeps the previous results dimmed while searching. Results of the other mode are not shown.
  const shown = !blank && result && JSON.parse(result.key)[0] === mode ? result : undefined
  const busy = !blank && result?.key !== key
  const items = shown?.items ?? []
  const index = picked.key === shown?.key ? picked.i : 0
  const move = (by: number) => {
    if (!items.length || !shown) return
    const i = (index + by + items.length) % items.length
    setPicked({ key: shown.key, i })
    list.current?.querySelector(`#find-${i}`)?.scrollIntoView({ block: 'nearest' })
  }
  const open = (f: Found | undefined) => f && p.onOpen(f.path, f.match?.line)
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown') move(1)
    else if (e.key === 'ArrowUp') move(-1)
    else if (e.key === 'Enter') {
      if (busy) wanted.current = key
      else open(items[index])
    } else return
    e.preventDefault()
  }
  const toggle = (name: keyof Options, text: string) => (
    <button
      aria-label={t(`find.${name}`)}
      title={t(`find.${name}`)}
      aria-pressed={options[name]}
      onClick={() => {
        setOptions({ ...options, [name]: !options[name] })
        field.current?.focus()
      }}
      className="mono"
      style={{
        flex: 'none',
        minWidth: 34,
        height: 38,
        borderRadius: 8,
        fontSize: 12.5,
        border: `1px solid var(${options[name] ? '--accent' : '--line2'})`,
        color: options[name] ? 'var(--text)' : 'var(--muted)',
      }}
    >
      {text}
    </button>
  )
  const message = shown?.error
    ? shown.error
    : blank
      ? t(mode === 'name' ? 'find.nameHint' : 'find.textHint')
      : !items.length
        ? t(busy ? 'find.busy' : shown?.badPattern ? 'find.badPattern' : 'find.none')
        : undefined

  return (
    <div
      role="presentation"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 40,
        background: 'rgba(0,0,0,.5)',
        padding: 'min(10vh, 80px) 24px 24px',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('find.title')}
        style={{
          width: '100%',
          maxWidth: 680,
          maxHeight: '100%',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 14,
          background: 'var(--menu)',
          border: '1px solid var(--line3)',
          boxShadow: '0 24px 60px rgba(0,0,0,.45)',
          overflow: 'hidden',
        }}
      >
        <PanelTabs<FindMode>
          tabs={[
            { id: 'name', label: t('find.name') },
            { id: 'text', label: t('find.text') },
          ]}
          active={mode}
          onPick={p.onMode}
          right={null}
        />
        <div style={{ display: 'flex', gap: 6, padding: 12 }}>
          <input
            ref={field}
            autoFocus
            role="combobox"
            aria-label={t(mode === 'name' ? 'find.name' : 'find.text')}
            aria-expanded={items.length > 0}
            aria-controls="find-list"
            {...(items.length ? { 'aria-activedescendant': `find-${index}` } : {})}
            value={query}
            maxLength={mode === 'name' ? 256 : 1000}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            style={{ ...input, flex: 1, minWidth: 0 }}
          />
          {mode === 'text' && (
            <>
              {toggle('caseSensitive', 'Aa')}
              {toggle('wholeWord', '“w”')}
              {toggle('regex', '.*')}
            </>
          )}
        </div>
        {message && (
          <div
            role={shown?.error ? 'alert' : 'status'}
            style={{
              padding: '4px 16px 18px',
              fontSize: 13,
              overflowWrap: 'anywhere',
              color: shown?.error ? 'var(--redtext)' : 'var(--muted)',
            }}
          >
            {message}
          </div>
        )}
        <div
          ref={list}
          id="find-list"
          role="listbox"
          aria-label={t('find.results')}
          aria-busy={busy}
          style={{
            minHeight: 0,
            overflowY: 'auto',
            padding: items.length ? '0 8px 8px' : 0,
            opacity: busy ? 0.55 : 1,
          }}
        >
          {items.map((f, i) => {
            const at = f.path.lastIndexOf('/')
            return (
              <Fragment key={i}>
                {f.match && items[i - 1]?.path !== f.path && (
                  <div className="mono" style={{ padding: '10px 8px 4px', fontSize: 12, color: 'var(--muted)' }}>
                    {f.path}
                  </div>
                )}
                <div
                  id={`find-${i}`}
                  role="option"
                  aria-selected={i === index}
                  aria-label={f.match ? `${f.path}:${f.match.line}` : f.path}
                  className="row mono"
                  onClick={() => open(f)}
                  style={{
                    display: 'flex',
                    alignItems: 'baseline',
                    gap: 10,
                    padding: '6px 8px',
                    borderRadius: i === index ? 0 : 6,
                    fontSize: 12.5,
                    cursor: 'pointer',
                    ...(i === index ? { background: 'var(--hover)', boxShadow: 'inset 2px 0 var(--accent)' } : {}),
                  }}
                >
                  {f.match ? (
                    <>
                      <span style={{ flex: 'none', minWidth: 32, textAlign: 'right', color: 'var(--muted2)' }}>
                        {f.match.line}
                      </span>
                      <span style={clip}>
                        {f.match.before.trimStart()}
                        <mark style={{ background: 'var(--tagamber)', color: 'inherit', borderRadius: 2 }}>
                          {f.match.match}
                        </mark>
                        {f.match.after}
                      </span>
                    </>
                  ) : (
                    <>
                      <span style={{ flex: 'none', maxWidth: '70%', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {f.path.slice(at + 1)}
                      </span>
                      <span style={{ ...clip, color: 'var(--muted)', fontSize: 11.5 }}>
                        {f.path.slice(0, Math.max(at, 0))}
                      </span>
                    </>
                  )}
                </div>
              </Fragment>
            )
          })}
        </div>
        {shown?.truncated && (
          <div
            role="status"
            style={{ padding: '10px 16px', fontSize: 12, color: 'var(--muted)', borderTop: '1px solid var(--line)' }}
          >
            {t('find.more', { n: items.length })}
          </div>
        )}
      </div>
    </div>
  )
}

const clip = { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'pre' } as const
