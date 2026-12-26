import { DEFAULT_ASSISTANT, memberSession, memberStatus } from '@pitter/protocol'
import type { CSSProperties } from 'react'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { Avatar, iconBtn, MEMBER_BADGE } from '../chrome/AgentsPanel.js'
import { PencilIcon } from '../theme/icons.js'

/** An assistant without a given name is called by the name in the UI language. */
export const assistantName = (name: string, t: ReturnType<typeof useI18n>['t']) =>
  name === DEFAULT_ASSISTANT.name ? t('assistant.name') : name

/**
 * The default bot at the top of the Bots list. Opens the one assistant conversation that always exists.
 * Workflows are not supported yet, so there is no button for them.
 */
export function DefaultBotRow({
  store,
  onOpen,
  onEdit,
  large,
}: {
  store: PitterStore
  onOpen?: () => void
  onEdit?: () => void
  large?: boolean
}) {
  const { t } = useI18n()
  const main = usePitter(store, (s) => s.assistant)
  const bot = usePitter(store, (s) => s.assistantBot)
  const agents = usePitter(store, (s) => s.agents)
  const selected = usePitter(store, (s) =>
    s.tabs.some((x) => x.id === s.activeTabId && x.kind === 'agent' && x.assistant),
  )
  const bound = main ? { session: main } : {}
  const status = memberStatus(bound, agents)
  const badge = MEMBER_BADGE[status]
  const open = (
    <button
      className="row"
      data-default-bot
      aria-pressed={selected}
      onClick={() => {
        if (!store.openAssistant()) return store.notify(new Error(t('assistant.noLocal')))
        onOpen?.()
      }}
      style={{
        flex: 1,
        minWidth: 0,
        display: 'flex',
        alignItems: large ? 'center' : 'flex-start',
        gap: large ? 12 : 10,
        padding: large ? '10px 8px' : '11px 8px',
        borderRadius: large ? 12 : 8,
        background: selected ? 'var(--active)' : undefined,
        textAlign: 'left',
        color: 'var(--text)',
      }}
    >
      <Avatar m={bot} size={large ? 40 : 30} font={large ? 16 : 13} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: large ? 3 : 5 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <span style={{ ...ellipsis, fontSize: large ? 15 : 13, fontWeight: 600 }}>{assistantName(bot.name, t)}</span>
          <span style={{ ...tag(large), background: 'var(--taggray)', color: 'var(--text4)' }}>
            {t('assistant.default')}
          </span>
          <span style={{ ...tag(large), marginLeft: 'auto', background: badge.bg, color: badge.fg }}>
            {t(`team.status.${status}`)}
          </span>
        </span>
        <span
          style={{
            ...ellipsis,
            fontSize: large ? 13 : 12,
            color: status === 'need' ? 'var(--redtext)' : 'var(--text4)',
          }}
        >
          {memberSession(bound, agents)?.lastMessage ?? t('assistant.main')}
        </span>
      </span>
    </button>
  )
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start' }}>
      {open}
      {onEdit && (
        <button
          aria-label={t('team.memberSettings')}
          title={t('team.memberSettings')}
          onClick={onEdit}
          style={iconBtn({ margin: '12px 4px 0 0' })}
        >
          <PencilIcon size={13} />
        </button>
      )}
    </div>
  )
}

const ellipsis: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
const tag = (large?: boolean): CSSProperties => ({
  flex: 'none',
  padding: large ? '1px 7px' : '1px 6px',
  borderRadius: 4,
  fontSize: large ? 11 : 10.5,
  fontWeight: 600,
  lineHeight: large ? '16px' : '15px',
})
