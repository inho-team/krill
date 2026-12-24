import { useCoarsePointer } from '../mobile/layout.js'
import { useState } from 'react'
import { translator, useI18n } from '../i18n/index.js'
import { AgentIcon, BellIcon, GearIcon, KeyboardIcon, PlugIcon, SearchIcon, TerminalIcon } from '../theme/icons.js'
import './settings.css'

const pages = {
  general: {
    icon: GearIcon,
    items: [
      'theme',
      'theme.dark',
      'theme.light',
      'theme.system',
      'accent',
      'language',
      'chat',
      'sendKey',
      'newline',
      'restore',
    ],
  },
  notifications: {
    icon: BellIcon,
    items: ['notify.needsYou', 'notify.workDone', 'notify.inbox', 'notify.pushPr', 'notify.dnd'],
  },
  terminal: {
    icon: TerminalIcon,
    items: ['terminalFont', 'cursorStyle', 'block', 'bar', 'underline', 'cursorBlink', 'scrollback'],
  },
  shortcuts: { icon: KeyboardIcon, items: ['newTerm', 'findFile', 'findText', 'closeDialog', 'breakLine'] },
  ai: { icon: AgentIcon, items: ['alert80', 'handoff', 'stopAt50'] },
  daemons: { icon: PlugIcon, items: ['pairingQr', 'connectRemote', 'thisComputer'] },
} as const
export type SettingsSection = keyof typeof pages
const groups = [
  ['app', ['general', 'notifications']],
  ['workspace', ['terminal', 'shortcuts']],
  ['connections', ['ai', 'daemons']],
] as const

export function SettingsNav({
  section,
  onSection,
  local,
}: {
  section: SettingsSection
  onSection(s: SettingsSection): void
  local: boolean
}) {
  const touch = useCoarsePointer()
  const { t, lang } = useI18n()
  const other = translator(lang === 'ko' ? 'en' : 'ko')
  const [query, setQuery] = useState('')
  const fold = (s: string) => s.toLowerCase().replace(/\s/g, '')
  const q = fold(query)
  const matches = (id: SettingsSection) => {
    const title = t(`settings.${id}`)
    if (fold(title).includes(q) || fold(other(`settings.${id}`)).includes(q)) return title
    for (const key of pages[id].items) {
      if (!local && (key === 'restore' || key === 'pairingQr')) continue
      const label = t(`settings.${key}`)
      if (fold(label).includes(q) || fold(other(`settings.${key}`)).includes(q)) return label
    }
    if (id === 'daemons') {
      for (const key of ['screenSwitch.name', 'daemonLink.start', 'cliDevice.install'] as const) {
        if (fold(t(key)).includes(q) || fold(other(key)).includes(q)) return t(key)
      }
    }
    if (id === 'terminal' && ['d2coding', 'jetbrainsmono'].some((s) => s.includes(q))) return t('settings.terminalFont')
    if (id === 'ai' && ['claude', 'codex', 'gemini', 'antigravity'].some((s) => s.includes(q))) return title
  }
  const results = groups
    .map(([name, ids]) => ({
      name,
      rows: ids.flatMap((id) => {
        const match = matches(id)
        return match ? [{ id, match }] : []
      }),
    }))
    .filter((g) => g.rows.length)
  function pick(id: SettingsSection) {
    setQuery('')
    onSection(id)
  }
  return (
    <>
      <label className="settings-search">
        <SearchIcon size={15} />
        <input
          type="search"
          autoFocus={!touch}
          aria-label={t('settings.search')}
          placeholder={t('settings.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              e.stopPropagation()
              return
            }
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              setQuery('')
            }
            const first = results[0]?.rows[0]
            if (e.key === 'Enter' && q && first) {
              e.preventDefault()
              pick(first.id)
            }
          }}
        />
      </label>
      <div className="settings-links">
        {!results.length && <p role="status">{t('settings.empty')}</p>}
        {results.map(({ name, rows }) => (
          <div key={name}>
            <div className="settings-group">{t(`settings.${name}`)}</div>
            {rows.map(({ id, match }) => {
              const Icon = pages[id].icon
              const title = t(`settings.${id}`)
              return (
                <button key={id} aria-current={section === id ? 'page' : undefined} onClick={() => pick(id)}>
                  <Icon size={16} stroke={1.8} />
                  <span>
                    {title}
                    {match !== title && <small>{match}</small>}
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </div>
    </>
  )
}
