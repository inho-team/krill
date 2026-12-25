import { useEffect, useState } from 'react'
import { ShellChoice, WindowsShell, type TerminalShellInfo } from '@pitter/protocol'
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
  function update(choice: ShellChoice) {
    save(true)
    void client
      .setTerminalShell(id, choice)
      .then(show, (e) => fail(String(e)))
      .finally(() => save(false))
  }
  if (info.posixShells?.length)
    return <ShellDetails key={JSON.stringify(info.posix)} info={info} busy={busy} update={update} />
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
            update({ shell })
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
      {info.shell === 'wsl.exe' && info.supportsWslDistro && (
        <ShellDetails key={info.wslDistro} info={info} busy={busy} update={update} />
      )}
    </div>
  )
}

function ShellDetails({
  info,
  busy,
  update,
}: {
  info: TerminalShellInfo
  busy: boolean
  update: (choice: ShellChoice) => void
}) {
  const { t } = useI18n()
  const [file, setFile] = useState(info.posix?.file ?? '')
  const [custom, setCustom] = useState(info.posix?.args !== undefined)
  const [args, setArgs] = useState(info.posix?.args?.join('\n') ?? '')
  const [distro, setDistro] = useState(info.wslDistro ?? '')
  const choice = ShellChoice.safeParse(
    info.windows
      ? { shell: 'wsl.exe', ...(distro.trim() ? { wslDistro: distro.trim() } : {}) }
      : {
          shell: null,
          ...(file ? { posix: { file, ...(custom ? { args: args.split('\n').filter(Boolean) } : {}) } } : {}),
        },
  )
  const dirty = info.windows
    ? distro.trim() !== (info.wslDistro ?? '')
    : JSON.stringify(choice.data?.posix) !== JSON.stringify(info.posix)
  const shellFields = () => (
    <>
      {info.windows ? (
        <label>
          <span>
            {t('settings.wslDistro')}
            <small>{t('settings.wslHint')}</small>
          </span>
          <input
            type="text"
            aria-label={t('settings.wslDistro')}
            disabled={busy}
            value={distro}
            placeholder="Ubuntu-24.04"
            onChange={(e) => setDistro(e.target.value)}
            maxLength={128}
          />
        </label>
      ) : (
        <>
          <label>
            <span>
              {t('settings.posixPath')}
              <small>{t('settings.posixHint')}</small>
            </span>
            <select
              aria-label={t('settings.posixPath')}
              disabled={busy}
              value={file}
              onChange={(e) => {
                setFile(e.target.value)
                setCustom(false)
                setArgs('')
              }}
            >
              <option value="">{t('settings.shellDefault')}</option>
              {info.posixShells?.map((path) => (
                <option value={path} key={path}>
                  {path}
                </option>
              ))}
            </select>
          </label>
          {file && (
            <>
              <label>
                <span>{t('settings.shellArgs')}</span>
                <select
                  aria-label={t('settings.shellArgs')}
                  disabled={busy}
                  value={custom ? 'custom' : 'default'}
                  onChange={(e) => setCustom(e.target.value === 'custom')}
                >
                  <option value="default">{t('settings.shellDefault')}</option>
                  <option value="custom">{t('settings.shellCustom')}</option>
                </select>
              </label>
              {custom && (
                <label>
                  <span>{t('settings.argsHint')}</span>
                  <textarea
                    className="mono"
                    rows={3}
                    disabled={busy}
                    value={args}
                    onChange={(e) => setArgs(e.target.value)}
                    placeholder={'--rcfile\n/path/to/rcfile'}
                  />
                </label>
              )}
            </>
          )}
        </>
      )}
    </>
  )
  return (
    <div className={info.windows ? 'shell-profile' : 'prefs-list shell-profile'}>
      {shellFields()}
      {!choice.success && <p role="alert">{t('settings.invalidShell')}</p>}
      <div className="cleanup-actions">
        {info.posix && (
          <button disabled={busy} onClick={() => update({ shell: null })}>
            {t('settings.resetShell')}
          </button>
        )}
        <button
          disabled={busy || !dirty || !choice.success}
          onClick={() => {
            if (choice.success) update(choice.data)
          }}
        >
          {t('settings.saveShell')}
        </button>
      </div>
    </div>
  )
}
