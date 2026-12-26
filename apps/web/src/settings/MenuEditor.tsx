import { Fragment, useState, type ReactNode } from 'react'
import type { NewTabMenuLayout } from '@pitter/protocol'
import { ArrowUpIcon, GripIcon } from '../theme/icons.js'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from './SettingsProvider.js'
import './menu-editor.css'

const titles = {
  terminal: 'menu.terminal',
  browser: 'menu.browser',
  'mobile-emulator': 'menu.simulator',
  screens: 'settings.screenMenu',
  scenes: 'menu.scenes',
  logs: 'menu.logs',
} as const
const main = Object.keys(titles) as (keyof typeof titles)[]
const floatingItems = ['terminal', 'browser', 'logs'] as const
export function menuOrder(layout: NewTabMenuLayout, floating = false) {
  const defaults = floating ? floatingItems : main
  const order = [...new Set(layout.order)]
  // New items go after their predecessor in the default order, and items saved in other environments are kept.
  defaults.forEach((id, i) => {
    if (!order.includes(id)) order.splice(i ? order.indexOf(defaults[i - 1]!) + 1 : 0, 0, id)
  })
  return order.filter((id): id is keyof typeof titles => defaults.some((key) => key === id))
}
export function visibleMenu(layout: NewTabMenuLayout, floating = false) {
  return menuOrder(layout, floating).filter((id) => id === 'terminal' || !layout.hidden.includes(id))
}
export function CreateRows({ rows }: { rows: Record<keyof typeof titles, ReactNode> }) {
  const { settings } = usePitterSettings()
  return visibleMenu(settings.newTabMenuLayout).map((id) => <Fragment key={id}>{rows[id]}</Fragment>)
}
export function MenuEditor({
  layout,
  save,
  floating = false,
}: {
  layout: NewTabMenuLayout
  save: (layout: NewTabMenuLayout) => void
  floating?: boolean
}) {
  const { t } = useI18n()
  const [drag, setDrag] = useState<string>()
  const ids = menuOrder(layout, floating)
  const key = floating ? 'floatingTerminalNewTabMenuLayout' : 'newTabMenuLayout'
  function move(from: number, to: number) {
    if (from < 0 || from === to || to < 0 || to >= ids.length) return
    const next = [...ids]
    next.splice(to, 0, ...next.splice(from, 1))
    const order: string[] = [...next]
    for (const [i, id] of layout.order.entries()) {
      if (order.includes(id)) continue
      const previous = layout.order[i - 1]
      order.splice(previous ? order.indexOf(previous) + 1 : 0, 0, id)
    }
    save({ ...layout, order: order.slice(0, 128) })
  }
  return (
    <section className="menu-editor" data-setting={key} aria-label={t(`settings.${key}`)}>
      <div className="prefs-title">
        <h3 className="settings-caption">{t(`settings.${key}`)}</h3>
        <button
          type="button"
          disabled={!layout.order.length && !layout.hidden.length}
          onClick={() => save({ order: [], hidden: [] })}
        >
          {t('settings.resetMenu')}
        </button>
      </div>
      <p>{t('settings.menuHint')}</p>
      <ol>
        {ids.map((id, i) => {
          const name = t(titles[id])
          return (
            <li
              key={id}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('text/plain', id)
                setDrag(id)
              }}
              onDragEnd={() => setDrag(undefined)}
              onDragOver={(e) => {
                if (drag) e.preventDefault()
              }}
              onDrop={(e) => {
                if (!drag) return
                e.preventDefault()
                move(
                  ids.findIndex((x) => x === drag),
                  i,
                )
                setDrag(undefined)
              }}
            >
              <GripIcon size={15} />
              <label>
                <input
                  type="checkbox"
                  checked={id === 'terminal' || !layout.hidden.includes(id)}
                  disabled={id === 'terminal'}
                  onChange={(e) =>
                    save({
                      ...layout,
                      hidden: e.target.checked
                        ? layout.hidden.filter((x) => x !== id)
                        : [id, ...layout.hidden].slice(0, 128),
                    })
                  }
                />
                {name}
              </label>
              {([-1, 1] as const).map((delta) => (
                <button
                  key={delta}
                  type="button"
                  aria-label={t(delta < 0 ? 'settings.moveMenuUp' : 'settings.moveMenuDown', { name })}
                  disabled={i + delta < 0 || i + delta >= ids.length}
                  onClick={() => move(i, i + delta)}
                >
                  <ArrowUpIcon size={15} />
                </button>
              ))}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
