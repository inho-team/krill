import { Select } from '../theme/pick.js'
import type { PluginListing } from '@pitter/orca-client/plugin-catalog'
import type { PluginPage } from '@pitter/protocol'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
import { type CatalogSource, fetchListings, fileListings, publicCatalogBase } from './plugin-catalog.js'

export function PluginCatalogBrowser({
  catalog,
  items,
  refresh,
  onSelect,
}: {
  catalog: CatalogSource
  items: PluginPage['items']
  refresh: ReactNode
  onSelect: (id: string) => void
}) {
  const { t, lang } = useI18n()
  const [entries, set] = useState<PluginListing[]>()
  const [state, status] = useState<'loading' | 'error' | 'file' | 'public'>()
  const active = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  useEffect(
    () => () => {
      active.current?.abort()
      active.current = null
    },
    [],
  )
  async function load(file?: File) {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    set(undefined)
    status('loading')
    const timer = setTimeout(() => controller.abort(), 20000)
    try {
      const data = await (file ? fileListings(file) : fetchListings(catalog, controller.signal))
      if (active.current !== controller) return
      set(data)
      status(file ? 'file' : 'public')
    } catch {
      if (active.current === controller) status('error')
    } finally {
      clearTimeout(timer)
    }
  }
  return (
    <details className="plugin-browse" data-setting="pluginBrowse">
      <summary>{t('settings.pluginBrowse')}</summary>
      {catalog.fetchedAt != null && (
        <small>{t('settings.pluginFetched', { time: new Date(catalog.fetchedAt).toLocaleString(lang) })}</small>
      )}
      <div className="cleanup-actions">{refresh}</div>
      <small>{t('settings.pluginPreviewHint')}</small>
      <div className="cleanup-actions">
        {publicCatalogBase(catalog) && (
          <button onClick={() => void load()} disabled={state === 'loading'}>
            {t('settings.pluginPublic')}
          </button>
        )}
        <input
          hidden
          ref={input}
          type="file"
          accept=".json,application/json"
          aria-label={t('settings.pluginFile')}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void load(file)
          }}
        />
        <button onClick={() => input.current?.click()}>{t('settings.pluginFile')}</button>
      </div>
      {state === 'loading' && <small role="status">{t('hostPrefs.loading')}</small>}
      {state === 'error' && <p role="alert">{t('settings.pluginReadFailed')}</p>}
      {entries && <Listings entries={entries} items={items} onSelect={onSelect} fromFile={state === 'file'} />}
    </details>
  )
}

function Listings({
  entries,
  items,
  onSelect,
  fromFile,
}: {
  entries: PluginListing[]
  items: PluginPage['items']
  onSelect: (id: string) => void
  fromFile: boolean
}) {
  const { t } = useI18n()
  const [query, search] = useState('')
  const [tag, filter] = useState('')
  const [count, show] = useState(20)
  const tags = [...new Set(entries.flatMap((e) => [...e.categories, ...e.types]))].sort()
  const needle = query.trim().toLowerCase()
  const installed = new Set(items.map((i) => i.id))
  const rows = entries.filter((e) => {
    const categories = [...e.categories, ...e.types]
    return (
      (!tag || categories.includes(tag)) &&
      [e.id, e.name, e.description, ...categories, ...e.fileTypes.map((ext) => '.' + ext)]
        .join(' ')
        .toLowerCase()
        .includes(needle)
    )
  })
  return (
    <>
      <small>
        {t(fromFile ? 'settings.pluginFromFile' : 'settings.pluginFromGitHub')} ·{' '}
        {t('settings.pluginCount', { n: rows.length })}
      </small>
      <div className="cleanup-actions">
        <input
          type="search"
          aria-label={t('settings.pluginFind')}
          placeholder={t('settings.pluginFind')}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            show(20)
          }}
        />
        <Select
          compact
          aria-label={t('settings.pluginCategory')}
          value={tag}
          onChange={(v) => {
            filter(v)
            show(20)
          }}
          options={[
            { value: '', label: t('settings.pluginAnyCategory') },
            ...tags.map((c) => ({ value: c, label: c })),
          ]}
        />
      </div>
      {rows.slice(0, count).map((e) => (
        <div className="plugin-entry" key={e.id}>
          <div>
            <strong>
              <bdi>{e.name || e.id}</bdi>
            </strong>
            <small>
              {[
                e.name && e.id,
                e.version,
                e.minimumOrca && 'Orca ≥ ' + e.minimumOrca,
                e.execution,
                ...new Set([...e.categories, ...e.types]),
                ...e.fileTypes.map((ext) => '.' + ext),
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            {e.description && (
              <small>
                <bdi>{e.description}</bdi>
              </small>
            )}
          </div>
          {installed.has(e.id) ? (
            <span>{t('settings.pluginInstalled')}</span>
          ) : (
            <button aria-label={e.id + ' ' + t('settings.pluginChoose')} onClick={() => onSelect(e.id)}>
              {t('settings.pluginChoose')}
            </button>
          )}
        </div>
      ))}
      {rows.length > count && <button onClick={() => show(count + 20)}>{t('settings.pluginMore')}</button>}
    </>
  )
}
