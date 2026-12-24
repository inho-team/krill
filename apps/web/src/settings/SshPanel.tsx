import { useState, type ReactNode } from 'react'
import type { SshFields, SshPage, SshDetail, ToolChange } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { sshPayload } from './ssh-fields.js'

type Save = (edit: ToolChange) => Promise<void>
type Item = SshPage['items'][number]
function active(i: Item) {
  return (
    i.connected || ['connecting', 'reconnecting', 'deploying-relay', 'connected'].includes(i.connectionStatus ?? '')
  )
}
export function SshPanel({
  page,
  save,
  refresh,
  busy,
}: {
  page: SshPage
  save: Save
  refresh: ReactNode
  busy: boolean
}) {
  const { t } = useI18n()
  const [query, search] = useState('')
  const [adding, add] = useState(false)
  const [pending, ask] = useState<Item>()
  const [dismissed, dismiss] = useState<SshDetail>()
  const detail = page.detail === dismissed ? undefined : page.detail
  function close() {
    add(false)
    dismiss(page.detail)
  }
  if (adding || detail)
    return (
      <Editor
        detail={detail}
        active={page.items.some((i) => i.id === detail?.id && active(i))}
        busy={busy}
        close={close}
        save={async (edit) => {
          await save(edit)
          search('')
          close()
        }}
      />
    )
  const rows = page.items.filter((i) => i.name.toLowerCase().includes(query.trim().toLowerCase()))
  const d = page.diagnostics
  return (
    <section className="quick-editor ssh-panel">
      <fieldset disabled={busy}>
        <div className="cleanup-actions">
          <input
            type="search"
            aria-label={t('settings.toolSearch')}
            placeholder={t('settings.toolSearch')}
            onKeyDown={(e) => {
              if (query && e.key === 'Escape' && !e.nativeEvent.isComposing) {
                e.preventDefault()
                e.stopPropagation()
                search('')
                ask(undefined)
              }
            }}
            value={query}
            onChange={(e) => {
              search(e.target.value)
              ask(undefined)
            }}
          />
          {refresh}
          <button
            onClick={() => {
              ask(undefined)
              add(true)
            }}
          >
            {t('settings.sshAdd')}
          </button>
        </div>
        {!rows.length && <p>{t(page.items.length ? 'settings.sshNoMatch' : 'settings.toolEmpty')}</p>}
        <div className="prefs-list">
          {rows.map((i) => {
            const { id, generation } = i
            const diag = d?.id === id ? d : undefined
            const status = diag ? diag.status : (i.connectionStatus ?? (i.connected ? 'connected' : 'disconnected'))
            const platform = diag?.platform ?? i.remotePlatform
            return (
              <div key={id} className="quick-row tool-row ssh-row">
                <div>
                  <strong>{i.name}</strong>
                  <small>
                    {status ? t(`settings.sshStatus.${status}`) : t('settings.sshUnknown')}
                    {platform && ' · ' + { linux: 'Linux', darwin: 'macOS', win32: 'Windows' }[platform]}
                  </small>
                  {diag && diag.status && (
                    <small role="status">
                      {t('settings.sshAttempts')} {diag.attempt}
                      {diag.folderDownload !== undefined &&
                        ' · ' + t(diag.folderDownload ? 'settings.sshFolder' : 'settings.sshNoFolder')}
                    </small>
                  )}
                  {(i.managedServer || !generation) && <small>{t('settings.toolLocked')}</small>}
                </div>
                {pending?.id === id && generation ? (
                  <div className="cleanup-actions" role="alert">
                    {t('settings.toolConfirm')}
                    <button autoFocus onClick={() => ask(undefined)}>
                      {t('settings.quickCancel')}
                    </button>
                    <button
                      onClick={() => {
                        ask(undefined)
                        void save({ kind: 'connect', id, generation })
                      }}
                    >
                      {t('settings.toolApply')}
                    </button>
                  </div>
                ) : (
                  <div className="cleanup-actions">
                    <button disabled={!!pending} onClick={() => void save({ kind: 'sshState', id })}>
                      {t('settings.sshState')}
                    </button>
                    {!!generation && !i.managedServer && (
                      <button disabled={!!pending} onClick={() => void save({ kind: 'sshInspect', id, generation })}>
                        {t('settings.quickEdit')}
                      </button>
                    )}
                    {!!generation && !active(i) && (
                      <button disabled={!!pending} onClick={() => ask(i)}>
                        {t('settings.toolConnect')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </fieldset>
    </section>
  )
}
function Editor({
  detail,
  active,
  save,
  busy,
  close,
}: {
  detail: SshDetail | undefined
  active: boolean
  save: Save
  busy: boolean
  close: () => void
}) {
  const { t } = useI18n()
  const [fields, set] = useState<SshFields>(() =>
    detail
      ? {
          ...detail.target,
          configHost: detail.target.configHost === detail.target.host ? undefined : detail.target.configHost,
        }
      : { host: '', label: '', username: '', port: 22, allowRemoteCliControl: true },
  )
  const [clearProxy, clear] = useState(false)
  const [confirm, ask] = useState<'save' | 'remove'>()
  const target = sshPayload(fields)
  function patch(p: Partial<SshFields>) {
    set((prev) => ({ ...prev, ...p }))
  }
  function text(
    key: 'host' | 'configHost' | 'username' | 'label' | 'identityFile' | 'identityAgent' | 'jumpHost' | 'proxyCommand',
    label: string,
    placeholder = '',
  ) {
    return (
      <label>
        {label}
        <input
          autoComplete="off"
          data-private-input=""
          spellCheck={false}
          placeholder={placeholder}
          disabled={key === 'proxyCommand' && clearProxy}
          onBlur={() => {
            if (key === 'host' && target) patch({ host: target.host, username: target.username, port: target.port })
          }}
          value={fields[key] ?? ''}
          onChange={(e) =>
            patch({ [key]: e.target.value || (['label', 'host', 'username'].includes(key) ? '' : undefined) })
          }
        />
      </label>
    )
  }
  function toggle(
    key:
      | 'allowRemoteCliControl'
      | 'identitiesOnly'
      | 'gssapiAuthentication'
      | 'systemSshConnectionReuse'
      | 'systemSshProxyConnectionReuse',
    label: string,
  ) {
    return (
      <label className="quick-check">
        <input
          type="checkbox"
          disabled={key === 'systemSshProxyConnectionReuse' && fields.systemSshConnectionReuse === false}
          checked={fields[key] ?? key === 'systemSshConnectionReuse'}
          onChange={(e) => patch({ [key]: e.target.checked })}
        />
        {label}
      </label>
    )
  }
  function apply() {
    if (detail) {
      const { id, generation, revision } = detail
      if (confirm === 'remove') void save({ kind: 'sshRemove', id, generation, revision })
      else if (target) void save({ kind: 'sshUpdate', id, generation, revision, target, clearProxy })
    } else if (target) void save({ kind: 'sshAdd', target })
  }
  return (
    <section className="quick-editor ssh-panel">
      <h3>{t(detail ? 'settings.sshEdit' : 'settings.sshAdd')}</h3>
      {detail?.imported && <p>{t('settings.sshImported')}</p>}
      {confirm ? (
        <div role="group" aria-label={t('settings.sshReview')}>
          <strong>{confirm === 'remove' ? detail?.target.label : target?.label}</strong>
          {confirm === 'remove' ? (
            <p role="alert">{t('settings.sshDelete')}</p>
          ) : (
            <>
              <p>
                {target?.username && target.username + '@'}
                {target?.host} · {target?.port}
              </p>
              {target?.allowRemoteCliControl && <p>{t('settings.sshCli')}</p>}
              {(target?.proxyCommand || (detail?.hasProxy && !clearProxy)) && <p>{t('settings.sshTrust')}</p>}
              {clearProxy && <p>{t('settings.sshClear')}</p>}
            </>
          )}
          <div className="cleanup-actions">
            <button autoFocus disabled={busy} onClick={() => ask(undefined)}>
              {t('settings.quickCancel')}
            </button>
            <button disabled={busy} onClick={apply}>
              {t(confirm === 'remove' ? 'settings.sshRemove' : 'settings.sshSave')}
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (target && !busy) ask('save')
          }}
        >
          <fieldset disabled={busy}>
            <div className="ssh-grid">
              {text('host', t('settings.sshHost'), 'user@host:22')}
              {text('label', t('settings.sshLabel'), target?.label)}
              {text('username', t('settings.sshUser'))}
              <label>
                {t('settings.sshPort')}
                <input
                  type="number"
                  min={1}
                  max={65535}
                  required
                  value={Number.isNaN(fields.port) ? '' : fields.port}
                  onChange={(e) => patch({ port: e.target.valueAsNumber })}
                />
              </label>
            </div>
            <strong>{t('settings.sshAuth')}</strong>
            <small>{t('settings.sshInfo')}</small>
            <div className="ssh-grid">
              {text('identityFile', t('settings.sshIdentity'), '~/.ssh/id_ed25519')}
              {text('identityAgent', t('settings.sshAgent'))}
            </div>
            {toggle('identitiesOnly', t('settings.sshOnly'))}
            {toggle('gssapiAuthentication', t('settings.sshGss'))}
            <details>
              <summary>{t('settings.sshAdvanced')}</summary>
              <div className="ssh-options">
                <div className="ssh-grid">
                  {text('configHost', t('settings.sshAlias'))}
                  {text('jumpHost', t('settings.sshJump'))}
                </div>
                {text('proxyCommand', t('settings.sshProxy'))}
                {detail?.hasProxy && (
                  <>
                    <small>{t('settings.sshProxyKeep')}</small>
                    <label className="quick-check">
                      <input
                        type="checkbox"
                        checked={clearProxy}
                        onChange={(e) => {
                          clear(e.target.checked)
                          patch({ proxyCommand: undefined })
                        }}
                      />
                      {t('settings.sshClear')}
                    </label>
                  </>
                )}
                {toggle('systemSshConnectionReuse', t('settings.sshReuse'))}
                {toggle('systemSshProxyConnectionReuse', t('settings.sshProxyReuse'))}
                <div className="ssh-grid">
                  <label>
                    {t('settings.sshRuntime')}
                    <select
                      aria-label={t('settings.sshRuntime')}
                      value={fields.remoteRuntime ?? ''}
                      onChange={(e) =>
                        patch({ remoteRuntime: (e.target.value || undefined) as SshFields['remoteRuntime'] })
                      }
                    >
                      <option value="">{t('settings.sshDefault')}</option>
                      <option value="pinned-node">Pinned Node.js</option>
                      <option value="legacy">Legacy Node.js</option>
                    </select>
                  </label>
                  <label>
                    {t('settings.sshGrace')}
                    <input
                      type="number"
                      min={0}
                      max={604800}
                      placeholder="0"
                      value={fields.relayGracePeriodSeconds ?? ''}
                      onChange={(e) =>
                        patch({ relayGracePeriodSeconds: e.target.value === '' ? undefined : e.target.valueAsNumber })
                      }
                    />
                  </label>
                </div>
                <small>{t('settings.sshGraceHelp')}</small>
              </div>
            </details>
            {toggle('allowRemoteCliControl', t('settings.sshCli'))}
            {!target && fields.host && <small role="alert">{t('settings.sshInvalid')}</small>}
            {detail && active && <small>{t('settings.sshDisconnect')}</small>}
            <div className="cleanup-actions">
              {detail && (
                <button type="button" disabled={active} onClick={() => ask('remove')}>
                  {t('settings.sshRemove')}
                </button>
              )}
              <button type="button" onClick={close}>
                {t('settings.quickCancel')}
              </button>
              <button type="submit" disabled={!target}>
                {t('settings.sshReview')}
              </button>
            </div>
          </fieldset>
        </form>
      )}
    </section>
  )
}
