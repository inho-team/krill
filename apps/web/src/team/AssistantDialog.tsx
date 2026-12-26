import { ASSISTANT_RULES } from '@pitter/protocol'
import { useState } from 'react'
import { assistantName } from '../agent/Assistant.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import type { ProfileSource } from './BotProfile.js'
import { fieldLabel } from './DialogFrame.js'
import { MemberDialog } from './MemberDialog.js'

/** 비서 설정. Bot 설정과 같은 창에 새 대화, 바탕 지시문, 앞 대화를 더한다. */
export function AssistantDialog(p: {
  store: PitterStore
  profile: ProfileSource
  onClose(): void
  onConnectEngine(): void
}) {
  const { store, onClose } = p
  const { t } = useI18n()
  const bot = usePitter(store, (s) => s.assistantBot)
  const main = usePitter(store, (s) => s.assistant)
  const past = usePitter(store, (s) => s.assistantPast)
  const agents = usePitter(store, (s) => s.agents)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  // orca에서 지운 대화는 열 수 없으므로 뺀다.
  const talks = past.flatMap((b) => agents[b.hostId]?.filter((s) => s.sessionId === b.sessionId) ?? [])
  const renew = () => {
    if (!confirm) return setConfirm(true)
    setBusy(true)
    store.renewAssistant().then(onClose, () => setBusy(false))
  }
  return (
    <MemberDialog
      member={{ ...bot, name: assistantName(bot.name, t) }}
      teams={[]}
      memberTeams={[]}
      onSave={({ teamIds: _teams, name, ...d }) =>
        // 이름을 짓지 않았으면 화면 언어의 이름을 저장하지 않는다.
        store.patchAssistant({ ...d, ...(name === assistantName(bot.name, t) ? {} : { name }) })
      }
      onClose={onClose}
      onConnectEngine={p.onConnectEngine}
      profile={p.profile}
      assistant={{
        footer: (
          <button className="ui-btn" disabled={!main || busy} onClick={renew} title={t('assistant.renewHint')}>
            {t(confirm ? 'assistant.renewConfirm' : 'assistant.renew')}
          </button>
        ),
        fields: (
          <>
            <details style={{ fontSize: 12.5, color: 'var(--text4)' }}>
              <summary style={{ ...fieldLabel, cursor: 'pointer' }}>{t('assistant.rules')}</summary>
              <p style={{ margin: '8px 0 0', lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'keep-all' }}>
                {ASSISTANT_RULES}
              </p>
            </details>
            {talks.length > 0 && (
              <div role="group" aria-label={t('assistant.past')} style={{ display: 'grid', gap: 6 }}>
                <span style={fieldLabel}>{t('assistant.past')}</span>
                {talks.map((s) => (
                  <button
                    key={s.sessionId}
                    className="row"
                    onClick={() => {
                      store.attachAgent(s.hostId, s.sessionId)
                      onClose()
                    }}
                    style={{ padding: '8px 10px', borderRadius: 8, fontSize: 12.5, textAlign: 'left' }}
                  >
                    {s.lastMessage || s.title}
                  </button>
                ))}
              </div>
            )}
          </>
        ),
      }}
    />
  )
}
