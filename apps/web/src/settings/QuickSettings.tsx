import type { HostSummary, SavedQuickCommand } from '@pitter/protocol'
import { Check, Copy, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EngineMark, engineOf } from '../agent/EngineMark.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { QuickDialog } from '../terminal/QuickDialog.js'
import './quick-settings.css'

export function QuickSettings({ store, hosts }: { store: PitterStore; hosts: HostSummary[] }) {
  const { t } = useI18n()
  const [selected, select] = useState(() => hosts.find((h) => h.state === 'connected')?.id)
  const host = hosts.find((h) => h.id === selected) ?? hosts.find((h) => h.state === 'connected')
  if (!hosts.length) return <p>{t('machine.none')}</p>
  return (
    <div className="quick-settings">
      {hosts.length > 1 && (
        <label className="quick-host">
          {t('quick.host')}
          <select aria-label={t('quick.host')} value={host?.id ?? ''} onChange={(e) => select(e.target.value)}>
            {!host && (
              <option disabled value="">
                {t('quick.host')}
              </option>
            )}
            {hosts.map((h) => (
              <option key={h.id} value={h.id} disabled={h.state !== 'connected'}>
                {h.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {host?.state === 'connected' ? (
        <Commands key={host.id} store={store} host={host} />
      ) : (
        <p>{t('host.disconnected')}</p>
      )}
    </div>
  )
}

function Commands({ store, host }: { store: PitterStore; host: HostSummary }) {
  const { t } = useI18n()
  const tree = usePitter(store, (s) => s.trees[host.id])
  const repos = new Map(tree?.filter((r) => r.kind !== 'krill').map((r) => [r.id, r.name]))
  const [items, setItems] = useState<SavedQuickCommand[] | null>()
  const [query, search] = useState('')
  const filter = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    // WebKit에서 체크박스를 누르면 포커스가 본문으로 옮겨질 수 있다.
    const closeOutside = (event: Event) => {
      const el = filter.current
      if (el?.open && event.target instanceof Node && !el.contains(event.target)) el.open = false
    }
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('focusin', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [])
  const [scopes, setScopes] = useState<string[]>([])
  const [revision, reload] = useState(0)
  const [editor, edit] = useState<SavedQuickCommand | 'new'>()
  const [removing, remove] = useState<SavedQuickCommand>()
  const [copied, copy] = useState<string>()
  useEffect(() => {
    let active = true
    void store.quickCommands(host.id).then(
      (list) => {
        if (active) setItems(list.every((c) => c.id) ? list : null)
      },
      () => {
        if (active) setItems(null)
      },
    )
    return () => {
      active = false
    }
  }, [store, host.id, revision])
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => copy(undefined), 1800)
    return () => clearTimeout(timer)
  }, [copied])
  const scopeName = (id: string) => (id ? (repos.get(id) ?? t('quick.missing')) : t('quick.global'))
  const options = new Set(['', ...repos.keys(), ...(items ?? []).map((item) => item.repoId ?? '')])
  const needle = query.trim().toLowerCase()
  const visible = items?.filter(
    (c) =>
      (!scopes.length || scopes.includes(c.repoId ?? '')) &&
      [c.label, c.text].some((s) => s.toLowerCase().includes(needle)),
  )
  const done = (list?: SavedQuickCommand[]) => {
    if (list) setItems(list)
    edit(undefined)
    remove(undefined)
  }
  return (
    <>
      <label className="quick-query field-box">
        <Search size={14} />
        <input
          type="search"
          placeholder={t('quick.search')}
          aria-label={t('quick.search')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <details
        className="quick-scopes"
        ref={filter}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && e.currentTarget.open) {
            e.stopPropagation()
            e.currentTarget.open = false
            e.currentTarget.querySelector('summary')?.focus()
          }
        }}
      >
        <summary>{scopes.length ? t('quick.scope') + ' (' + scopes.length + ')' : t('quick.all')}</summary>
        <div>
          <label>
            <input type="checkbox" checked={!scopes.length} onChange={() => setScopes([])} />
            {t('quick.all')}
          </label>
          {[...options].map((id) => (
            <label key={id}>
              <input
                type="checkbox"
                checked={scopes.includes(id)}
                onChange={() => setScopes(scopes.includes(id) ? scopes.filter((s) => s !== id) : [...scopes, id])}
              />
              {scopeName(id)}
            </label>
          ))}
        </div>
      </details>
      <button
        type="button"
        disabled={items === undefined}
        aria-label={t('quick.refresh')}
        onClick={() => {
          setItems(undefined)
          reload((n) => n + 1)
        }}
      >
        <RefreshCw size={14} />
      </button>
      <button type="button" className="quick-new" disabled={!items} onClick={() => edit('new')}>
        <Plus size={14} />
        {t('quick.add')}
      </button>
      <div className="quick-results">
        {!visible?.length && (
          <p role="status">
            {t(items === undefined ? 'quick.loading' : items === null ? 'quick.load' : 'quick.empty')}
          </p>
        )}
        {visible?.map((c) => {
          const name = { name: c.label }
          return (
            <div key={c.id} className="quick-row">
              <div>
                <div>
                  <strong>{c.label}</strong>
                  <small>{scopeName(c.repoId ?? '')}</small>
                </div>
                <div>
                  {c.kind === 'agent' ? (
                    <>
                      <EngineMark agent={c.agent} size={12} />
                      <span className="quick-prompt">
                        {engineOf(c.agent).name} · {c.text}
                      </span>
                    </>
                  ) : (
                    <code>{c.text}</code>
                  )}
                </div>
              </div>
              <span>{c.kind === 'agent' ? t('quick.engine') : c.enter ? 'Enter' : t('quick.insert')}</span>
              <button
                type="button"
                title={t('quick.edit', name)}
                aria-label={t('quick.edit', name)}
                onClick={() => edit(c)}
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                title={t('quick.copy', name)}
                aria-label={copied === c.id ? t('quick.copied') : t('quick.copy', name)}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(c.text)
                    copy(c.id)
                  } catch {
                    store.notify(t('notes.copyFailed'))
                  }
                }}
              >
                {copied === c.id ? <Check size={14} /> : <Copy size={14} />}
              </button>
              <button
                type="button"
                title={t('quick.delete', name)}
                aria-label={t('quick.delete', name)}
                onClick={() => remove(c)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          )
        })}
      </div>
      {editor && (
        <QuickDialog store={store} hostId={host.id} initial={editor === 'new' ? undefined : editor} done={done} />
      )}
      {removing && <RemoveCommand store={store} host={host} item={removing} done={done} />}
    </>
  )
}

function RemoveCommand({
  store,
  host,
  item,
  done,
}: {
  store: PitterStore
  host: HostSummary
  item: SavedQuickCommand
  done(items?: SavedQuickCommand[]): void
}) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const [status, setStatus] = useState<'saving' | 'failed'>()
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const busy = status === 'saving'
  return (
    <dialog
      ref={dialog}
      className="quick-remove"
      aria-label={t('quick.remove')}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) done()
      }}
    >
      <p>{t('quick.confirm', { name: item.label, host: host.name })}</p>
      {status === 'failed' && <p role="alert">{t('quick.removeFailed')}</p>}
      <button disabled={busy} type="button" onClick={() => done()}>
        {t('add.cancel')}
      </button>
      <button
        disabled={busy}
        type="button"
        onClick={async () => {
          setStatus('saving')
          try {
            done(await store.quickCommands(host.id, undefined, { id: item.id, before: item, after: null }))
          } catch {
            setStatus('failed')
          }
        }}
      >
        {t('quick.remove')}
      </button>
    </dialog>
  )
}
