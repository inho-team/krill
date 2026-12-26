import { Select } from '../theme/pick.js'
import { NewTabMenuLayout } from '@pitter/protocol'
import { MenuEditor, visibleMenu } from './MenuEditor.js'
import { useState } from 'react'
import type { PitterStore, WorktreeRef, Tab } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { ChevronDown, CloseIcon, ExpandIcon, LayersIcon, PlusIcon } from '../theme/icons.js'
import './floating.css'

type Space = WorktreeRef & { label: string }
type Options = {
  floatingTerminalNewTabMenuLayout: NewTabMenuLayout
  floatingTerminalEnabled: boolean
  floatingTerminalTriggerLocation: 'floating-button' | 'status-bar'
  floatingTerminalCwd: WorktreeRef | null
}
const storageKey = 'pitter.floating-workspace.v1'
const defaults: Options = {
  floatingTerminalNewTabMenuLayout: { order: [], hidden: [] },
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
      floatingTerminalNewTabMenuLayout:
        NewTabMenuLayout.safeParse(raw.floatingTerminalNewTabMenuLayout).data ??
        defaults.floatingTerminalNewTabMenuLayout,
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
  const [menu, setMenu] = useState(false)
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
  if (menu && !shown) setMenu(false)
  async function openExtra(kind: 'browser' | 'logs') {
    setPending(true)
    try {
      if (kind === 'browser') await store.openBrowser()
      else store.openLog({ kind: 'app' }, t('logs.app'))
      const current = store.get()
      const tab = current.tabs.find((x) => x.id === current.activeTabId)
      if (tab?.kind === (kind === 'browser' ? 'browser' : 'log')) show(tab.id)
    } catch (e) {
      store.notify(e)
    } finally {
      setPending(false)
    }
  }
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
    const behind = shown ? shown.behind : active
    setPanel({ id, behind: behind === id ? undefined : behind })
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
  const dockLabel = t(
    tabs.find((tab) => tab.id === shown?.id)?.kind === 'terminal' ? 'settings.floatDock' : 'settings.floatDockTab',
  )
  const creationMenu = () => (
    <>
      <div
        className="float-choices"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && menu) {
            e.stopPropagation()
            setMenu(false)
            e.currentTarget.querySelector('button')?.focus()
          }
        }}
      >
        <button
          type="button"
          disabled={pending}
          aria-label={t('settings.floatingTerminalNewTabMenuLayout')}
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          <ChevronDown size={15} />
        </button>
        {menu && (
          <div className="float-choices-list">
            {visibleMenu(options.floatingTerminalNewTabMenuLayout, true).map((id) => {
              if (id !== 'terminal' && id !== 'browser' && id !== 'logs') return null
              return (
                <button
                  key={id}
                  type="button"
                  disabled={id === 'browser' && !window.pitter?.browser}
                  title={id === 'browser' && !window.pitter?.browser ? t('browser.desktopOnly') : undefined}
                  onClick={() => {
                    setMenu(false)
                    if (id === 'terminal') void create()
                    else void openExtra(id)
                  }}
                >
                  {t(`menu.${id}`)}
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => {
                setMenu(false)
                configure()
              }}
            >
              {t('settings.editMenu')}
            </button>
          </div>
        )}
      </div>
    </>
  )
  const header = shown ? (
    <div className="float-header">
      <LayersIcon size={16} />
      <select aria-label={t('settings.floatTabs')} value={shown.id} onChange={(e) => show(e.target.value)}>
        {tabs.map(
          (tab, i) =>
            (tab.kind === 'terminal' || tab.kind === 'browser' || tab.kind === 'log') && (
              <option key={tab.id} value={tab.id}>
                {i + 1} ·{' '}
                {tab.kind === 'terminal'
                  ? tab.panes[0]?.title
                  : tab.kind === 'log'
                    ? t('menu.logs') + ' · ' + tab.title
                    : tab.title || t('menu.browser')}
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
      {creationMenu()}
      <button onClick={() => setPanel(undefined)} title={dockLabel} aria-label={dockLabel}>
        <ExpandIcon size={16} />
      </button>
      <button onClick={hide} title={t('settings.floatHide')} aria-label={t('settings.floatHide')}>
        <CloseIcon size={16} />
      </button>
    </div>
  ) : null
  const floatingOptions = () => (
    <>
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
        <Select
          compact
          aria-label={t('settings.floatPosition')}
          value={position}
          onChange={(v) =>
            update({
              floatingTerminalTriggerLocation: v === 'status-bar' ? 'status-bar' : 'floating-button',
            })
          }
          options={[
            { value: 'floating-button', label: t('settings.floatCorner') },
            { value: 'status-bar', label: t('settings.floatStatus') },
          ]}
        />
      </label>
      <label>
        <span>{t('settings.floatStart')}</span>
        <Select
          compact
          aria-label={t('settings.floatStart')}
          value={String(folder ? spaces.findIndex((s) => sameRef(s, folder)) : 'current')}
          onChange={(v) => {
            const item = spaces[Number(v)]
            update({ floatingTerminalCwd: item ? { hostId: item.hostId, worktreeId: item.worktreeId } : null })
          }}
          options={[
            { value: 'current', label: t('settings.floatCurrent') },
            ...(folder && !space ? [{ value: '-1', label: t('settings.hostOffline'), disabled: true }] : []),
            ...spaces.map((s, i) => ({ value: String(i), label: s.label })),
          ]}
        />
      </label>
    </>
  )
  const settings = (
    <section className="prefs-group">
      <div className="prefs-title">
        <h3 className="settings-caption">{t('settings.floating')}</h3>
      </div>
      <div className="prefs-list">{floatingOptions()}</div>
      <MenuEditor
        floating
        layout={options.floatingTerminalNewTabMenuLayout}
        save={(floatingTerminalNewTabMenuLayout) => update({ floatingTerminalNewTabMenuLayout })}
      />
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
