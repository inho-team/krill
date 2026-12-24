import { useEffect, useState } from 'react'
import { WindowsShell, type TerminalShellInfo } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import type { PitterClient } from '../api/client.js'

const labels: Record<WindowsShell, string> = {
  'powershell.exe': 'Windows PowerShell',
  'pwsh.exe': 'PowerShell 7',
  'cmd.exe': 'cmd.exe',
  'wsl.exe': 'WSL',
  'git-bash': 'Git Bash',
}
export function TerminalShellPanel({ id, client }: { id: string; client: PitterClient['settings'] }) {
  const { t } = useI18n()
  const [info, show] = useState<TerminalShellInfo>()
  const [attempt, retry] = useState(0)
  const [busy, save] = useState(false)
  const [error, fail] = useState('')
  useEffect(() => {
    let live = true
    client.terminalShell(id).then(
      (data) => live && show(data),
      (e) => live && fail(String(e)),
    )
    return () => {
      live = false
    }
  }, [id, client, attempt])
  if (error)
    return (
      <p role="alert">
        {error}{' '}
        <button
          onClick={() => {
            fail('')
            show(undefined)
            retry((n) => n + 1)
          }}
        >
          {t('compare.retry')}
        </button>
      </p>
    )
  if (!info) return <p role="status">{t('hostPrefs.loading')}</p>
  if (!info.windows) return <p>{t('settings.shellPlatform')}</p>
  if (!info.choices.length) return <p>{t('settings.shellUnavailable')}</p>
  return (
    <div className="prefs-list">
      <label>
        <span>
          {t('settings.shellLabel')}
          <small>{t(info.provider === 'daemon' ? 'settings.shellDaemon' : 'settings.shellOrca')}</small>
        </span>
        <select
          disabled={busy}
          value={info.shell ?? ''}
          aria-label={t('settings.shellLabel')}
          onChange={(e) => {
            const shell = e.target.value ? WindowsShell.parse(e.target.value) : null
            save(true)
            void client
              .setTerminalShell(id, shell)
              .then(show, (e) => fail(String(e)))
              .finally(() => save(false))
          }}
        >
          <option value="">
            {t('settings.shellDefault')}
            {info.current ? ' · ' + labels[info.current] : ''}
          </option>
          {info.choices.map((k) => (
            <option value={k} key={k}>
              {labels[k]}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
