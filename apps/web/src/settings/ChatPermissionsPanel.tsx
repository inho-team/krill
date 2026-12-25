import { PermissionMode, type ChatPermissions } from '@pitter/protocol'
import { useEffect, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

export function ChatPermissionsPanel({
  id,
  device,
  client,
  open,
}: {
  id: string
  device: string
  client: PitterClient['settings']
  open: (agent: string) => void
}) {
  const { t } = useI18n()
  const [state, set] = useState<ChatPermissions>()
  const [error, fail] = useState(false)
  const [saving, busy] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    let live = true
    client.chatPermissions(id).then(
      (data) => {
        if (live) set(data)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
    }
  }, [client, id, attempt])
  if (error)
    return (
      <div role="alert">
        {t('settings.launchFailed')}{' '}
        <button
          onClick={() => {
            fail(false)
            set(undefined)
            retry((n) => n + 1)
          }}
        >
          {t('compare.retry')}
        </button>
      </div>
    )
  if (!state) return <p role="status">{t('hostPrefs.loading')}</p>
  if (state.kind === 'unavailable') return <p>{t('settings.chatPermissionsUnavailable')}</p>
  if (state.kind === 'legacy') {
    const before = state.mode
    async function change(mode: PermissionMode) {
      if (
        before === mode ||
        !window.confirm(
          t('settings.changeChatPermission', {
            device,
            mode: t(`settings.perm.${mode}`),
            detail: t(`perm.${mode}.body`),
          }),
        )
      )
        return
      busy(true)
      try {
        set(await client.changeChatPermission(id, { before, mode, confirmed: true }))
      } catch {
        fail(true)
      } finally {
        busy(false)
      }
    }
    return (
      <div className="prefs-list">
        <label>
          <span>
            {t('settings.legacyChatPermission')}
            <small>{t(`perm.${before}.body`)}</small>
          </span>
          <select
            aria-label={t('settings.legacyChatPermission')}
            disabled={saving}
            value={before}
            onChange={(e) => void change(PermissionMode.parse(e.target.value))}
          >
            {PermissionMode.options.map((mode) => (
              <option key={mode} value={mode}>
                {t(`settings.perm.${mode}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
    )
  }
  return (
    <div className="prefs-list chat-permissions" role="group" aria-label={t('settings.chatPermissions')}>
      {state.rows.map(({ agent, name, choice, fellBackFrom }) => (
        <button
          type="button"
          key={agent}
          onClick={() => open(agent)}
          aria-label={t('settings.openChatPermission', { name, mode: t(`settings.perm.${choice}`) })}
        >
          <span>
            {name}
            {fellBackFrom && (
              <small>{t('settings.permissionFallback', { mode: t(`settings.perm.${fellBackFrom}`) })}</small>
            )}
          </span>
          <span>
            {t(`settings.perm.${choice}`)} <span aria-hidden="true">›</span>
          </span>
        </button>
      ))}
    </div>
  )
}
