import { useState } from 'react'
import type { PitterStore, WorktreeRef, Tab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { CloseIcon, ExpandIcon, LayersIcon, PlusIcon } from '../theme/icons.js'
import './floating.css'

type Space = WorktreeRef & { label: string }
type Options = {
  floatingTerminalEnabled: boolean
  floatingTerminalTriggerLocation: 'floating-button' | 'status-bar'
  floatingTerminalCwd: WorktreeRef | null
}
const storageKey = 'pitter.floating-workspace.v1'
const defaults: Options = {
  floatingTerminalEnabled: false,
  floatingTerminalTriggerLocation: 'floating-button',
  floatingTerminalCwd: null,
}
function load(): Options {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (!raw || typeof raw.floatingTerminalEnabled !== 'boolean') return defaults
    const ref = raw.floatingTerminalCwd
    if (ref !== null && (typeof ref?.hostId !== 'string' || typeof ref.worktreeId !== 'string')) return defaults
    return {
      floatingTerminalEnabled: raw.floatingTerminalEnabled,
      floatingTerminalTriggerLocation:
        raw.floatingTerminalTriggerLocation === 'status-bar' ? 'status-bar' : 'floating-button',
      floatingTerminalCwd: ref,
    }
  } catch {
    return defaults
  }
}
function sameRef(a: WorktreeRef, b: WorktreeRef) {
  return a.hostId === b.hostId && a.worktreeId === b.worktreeId
}

export function useFloatingWorkspace(
  store: PitterStore,
  spaces: Space[],
  tabs: Tab[],
  active: string | undefined,
  selected: WorktreeRef | undefined,
  configure: () => void,
) {
  const { t } = useI18n()
  const [options, setOptions] = useState(load)
  const [pending, setPending] = useState(false)
  const [panel, setPanel] = useState<{ id: string; behind: string | undefined }>()
  const [last, setLast] = useState<string>()
  const [error, setError] = useState(false)
  const {
    floatingTerminalEnabled: enabled,
    floatingTerminalTriggerLocation: position,
    floatingTerminalCwd: folder,
  } = options
  const target = folder ?? selected
  const space = target && spaces.find((s) => sameRef(s, target))
  const shown = enabled && panel && active === panel.id ? panel : undefined
  if (panel && !shown) setPanel(undefined)
  function update(change: Partial<Options>) {
    const next = { ...options, ...change }
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setError(false)
      setOptions(next)
      if (change.floatingTerminalCwd !== undefined) setLast(undefined)
    } catch {
      setError(true)
    }
  }
  function hide() {
    setPanel(undefined)
    if (shown?.behind && tabs.some((tab) => tab.id === shown.behind)) store.activate(shown.behind)
  }
  function show(id: string) {
    setPanel({ id, behind: shown ? shown.behind : active === id ? undefined : active })
    setLast(id)
    store.activate(id)
  }
  async function create() {
    if (!space) {
      configure()
      return
    }
    setPending(true)
    try {
      const id = await store.createTerminal(space)
      store.attachTerminal(space.hostId, id, space.label)
      void store.refreshTree(space.hostId)
      const tabId = store.get().activeTabId
      if (tabId) show(tabId)
    } catch (e) {
      store.notify(e)
    } finally {
      setPending(false)
    }
  }
  function toggle() {
    if (shown) hide()
    else if (last && tabs.some((tab) => tab.id === last)) show(last)
    else void create()
  }
  const button = enabled ? (
    <button
      type="button"
      className={'float-launch ' + position}
      onClick={toggle}
      disabled={pending}
      aria-pressed={!!shown}
      aria-label={t('settings.floating')}
      title={t('settings.floating')}
    >
      <LayersIcon size={18} />
    </button>
  ) : null
  const header = shown ? (
    <div className="float-header">
      <LayersIcon size={16} />
      <select aria-label={t('settings.floatTabs')} value={shown.id} onChange={(e) => show(e.target.value)}>
        {tabs.map(
          (tab, i) =>
            tab.kind === 'terminal' && (
              <option key={tab.id} value={tab.id}>
                {i + 1} · {tab.panes[0]?.title}
              </option>
            ),
        )}
      </select>
      <button
        disabled={pending}
        onClick={() => void create()}
        title={space?.label ?? t('settings.floatStart')}
        aria-label={t('settings.floatNew')}
      >
        <PlusIcon size={16} />
      </button>
      <button onClick={() => setPanel(undefined)} title={t('settings.floatDock')} aria-label={t('settings.floatDock')}>
        <ExpandIcon size={16} />
      </button>
      <button onClick={hide} title={t('settings.floatHide')} aria-label={t('settings.floatHide')}>
        <CloseIcon size={16} />
      </button>
    </div>
  ) : null
  const settings = (
    <section className="prefs-group">
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.floating')}</h3>
      </div>
      <div className="prefs-list">
        <label>
          <span>
            {t('settings.floatEnable')}
            <small>{t('settings.floatInfo')}</small>
          </span>
          <input
            aria-label={t('settings.floatEnable')}
            type="checkbox"
            checked={enabled}
            onChange={(e) => update({ floatingTerminalEnabled: e.target.checked })}
          />
        </label>
        <label>
          <span>{t('settings.floatPosition')}</span>
          <select
            value={position}
            onChange={(e) =>
              update({
                floatingTerminalTriggerLocation: e.target.value === 'status-bar' ? 'status-bar' : 'floating-button',
              })
            }
          >
            <option value="floating-button">{t('settings.floatCorner')}</option>
            <option value="status-bar">{t('settings.floatStatus')}</option>
          </select>
        </label>
        <label>
          <span>{t('settings.floatStart')}</span>
          <select
            value={folder ? spaces.findIndex((s) => sameRef(s, folder)) : 'current'}
            onChange={(e) => {
              const item = spaces[Number(e.target.value)]
              update({ floatingTerminalCwd: item ? { hostId: item.hostId, worktreeId: item.worktreeId } : null })
            }}
          >
            <option value="current">{t('settings.floatCurrent')}</option>
            {folder && !space && (
              <option disabled value="-1">
                {t('settings.hostOffline')}
              </option>
            )}
            {spaces.map((s, i) => (
              <option key={i} value={i}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!space && <p role="status">{t('settings.floatMissing')}</p>}
      {error && <p role="alert">{t('settings.floatError')}</p>}
    </section>
  )
  return {
    settings,
    shown,
    header,
    corner: position === 'floating-button' ? button : null,
    status: position === 'status-bar' ? button : null,
  }
}
