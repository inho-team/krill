import { McpFileAgent, McpOperation, mcpReturnQuery, type ToolData } from '@pitter/protocol'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
type Page = Extract<ToolData, { page: 'mcp' }>
export type McpMode =
  | { op: 'add' | 'files' | 'sessions' | 'discover' }
  | { op: 'check' | 'details' | 'login' | 'logout' | 'remove'; item: Page['items'][number] }
type Secret = { key: string; value: string; keep: boolean; saved?: boolean }
export function McpManager({
  localHost,
  mode,
  page,
  close,
  submit,
}: {
  localHost?: boolean
  mode: McpMode
  page: Page
  close: (next?: Page) => void
  submit: (action: McpOperation) => Promise<Page>
}) {
  const { t } = useI18n()
  const [view, set] = useState(page)
  const [checking, setChecking] = useState<string>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [source, paste] = useState('')
  const [workspace, pick] = useState('')
  const item = 'item' in mode ? mode.item : undefined
  const [name, rename] = useState(item?.name ?? '')
  const [routed, route] = useState(false)
  const [address, write] = useState('')
  const [args, argumentsText] = useState('')
  const [replace, swap] = useState(false)
  const [secrets, rows] = useState<Secret[]>([])
  const [agent, select] = useState<(typeof McpFileAgent.options)[number]>()
  const [transfer, confirmTransfer] = useState<Extract<McpOperation, { op: 'move' | 'copy' }>>()
  const { found, sessions, restarted, health } = view
  const { preview, login, details } = view
  const http = item?.transport === 'http'
  const target = { id: item?.id ?? '', name: item?.name ?? '' }
  async function run(action: McpOperation) {
    if (busy) return
    const input = McpOperation.safeParse(action)
    if (!input.success) {
      fail(t('settings.mcpInvalid'))
      return
    }
    fail('')
    if (action.op === 'check') {
      setChecking(action.token)
      set(page)
    }
    wait(true)
    try {
      const result = await submit(input.data)
      if (result.loginFailed) {
        write('')
        set(result)
        fail(t('settings.mcpExpired'))
        return
      }
      if (result.details) {
        rows(result.details.keys.map((k) => ({ key: k.key, keep: k.configured, saved: k.configured, value: '' })))
      }
      if (result.preview) rename(result.preview.servers.length === 1 ? result.preview.servers[0]!.name : '')
      if (
        result.found ||
        result.sessions ||
        result.restarted ||
        result.health ||
        result.details ||
        result.preview ||
        result.login
      ) {
        set(result)
        return
      }
      close(result)
    } catch {
      if (action.op === 'finish' || action.op === 'cancel') {
        write('')
        set(page)
      }
      fail(t('settings.mcpError'))
    } finally {
      setChecking(undefined)
      wait(false)
    }
  }
  const requested = useRef(false)
  const loadInitial = useEffectEvent(() => {
    if ((mode.op === 'sessions' || mode.op === 'discover') && !requested.current) {
      requested.current = true
      void run({ op: mode.op })
    } else if (mode.op === 'details' && !requested.current) {
      requested.current = true
      void run({ ...target, op: 'details' })
    }
  })
  useEffect(() => {
    loadInitial()
  }, [mode])
  const poll = useEffectEvent(submit)
  const finishLogin = useEffectEvent((next?: Page) => {
    if (!next || next.loginFailed) {
      set(next ?? page)
      fail(t(next ? 'settings.mcpExpired' : 'settings.mcpError'))
    } else close(next)
  })
  const autoToken = login?.routed ? login.token : undefined
  const activeLogin = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!autoToken) return
    let live = true
    activeLogin.current = autoToken
    const next = async () => {
      try {
        const result = await poll({ op: 'waitLogin', token: autoToken })
        if (!live || activeLogin.current !== autoToken) return
        if (result.login?.token === autoToken) {
          timer = setTimeout(next, 500)
          return
        }
        activeLogin.current = undefined
        finishLogin(result)
      } catch {
        if (live && activeLogin.current === autoToken) finishLogin()
      }
    }
    let timer = setTimeout(next, 700)
    return () => {
      live = false
      clearTimeout(timer)
      if (activeLogin.current === autoToken) {
        activeLogin.current = undefined
        void poll({ op: 'cancel', token: autoToken }).catch(() => undefined)
      }
    }
  }, [autoToken])
  const back = (
    <button
      onClick={() => {
        if (login) {
          activeLogin.current = undefined
          void run({ op: 'cancel', token: login.token })
        } else close()
      }}
    >
      {t('settings.quickCancel')}
    </button>
  )
  const go = (action: McpOperation, label = t('settings.toolApply')) => (
    <button onClick={() => void run(action)}>{label}</button>
  )
  const nameField = (
    <label>
      {t('settings.mcpName')}
      <input value={name} maxLength={64} onChange={(e) => rename(e.target.value)} />
    </label>
  )
  function patch(index: number, change: Partial<Secret>) {
    rows(secrets.map((s, i) => (index === i ? { ...s, ...change } : s)))
  }
  const title =
    mode.op === 'discover'
      ? 'settings.mcpDiscover'
      : mode.op === 'sessions'
        ? 'settings.mcpSessions'
        : mode.op === 'check'
          ? 'settings.mcpCheck'
          : mode.op === 'add'
            ? 'settings.mcpAdd'
            : mode.op === 'files'
              ? 'settings.mcpFiles'
              : mode.op === 'details'
                ? 'settings.quickEdit'
                : mode.op === 'login'
                  ? 'settings.mcpLogin'
                  : mode.op === 'logout'
                    ? 'settings.mcpLogout'
                    : 'settings.quickDelete'
  return (
    <section className="quick-editor mcp-manager">
      <fieldset disabled={busy}>
        <strong>
          {t(title)}
          {item && ' · ' + item.name}
        </strong>
        {mode.op === 'discover' &&
          (transfer ? (
            <>
              <strong>
                {t(transfer.op === 'move' ? 'settings.mcpMove' : 'settings.mcpCopy')} · {transfer.entry.name}
              </strong>
              <div>{t('settings.mcpTransfer')}</div>
              {transfer.op === 'move' && (
                <div>
                  {t('settings.mcpTake')} · {(transfer.entry.removesFrom ?? transfer.entry.agents).join(', ')}
                </div>
              )}
              <div className="cleanup-actions">
                <button onClick={() => confirmTransfer(undefined)}>{t('settings.quickCancel')}</button>
                {go(transfer)}
              </div>
            </>
          ) : (
            <>
              {found?.length === 0 && <div>{t('settings.toolEmpty')}</div>}
              <div className="prefs-list">
                {found?.map((entry) => (
                  <div className="quick-row tool-row" key={entry.key}>
                    <div>
                      <strong>
                        {entry.name} · {entry.transport === 'http' ? 'HTTP' : t('settings.mcpCommand')}
                      </strong>
                      <small>
                        {entry.agents.join(', ')} · {entry.projectNames.join(', ') || t('settings.mcpAll')}
                      </small>
                    </div>
                    {entry.movable ? (
                      <div className="cleanup-actions">
                        <button onClick={() => confirmTransfer({ op: 'copy', entry })}>{t('settings.mcpCopy')}</button>
                        {!!(entry.removesFrom ?? entry.agents).length && (
                          <button onClick={() => confirmTransfer({ op: 'move', entry })}>
                            {t('settings.mcpMove')}
                          </button>
                        )}
                      </div>
                    ) : (
                      <small>{t('settings.toolLocked')}</small>
                    )}
                  </div>
                ))}
              </div>
              <div className="cleanup-actions">
                {back}
                {go({ op: 'discover' }, t('settings.quickLoad'))}
              </div>
            </>
          ))}
        {mode.op === 'sessions' && (
          <>
            {sessions && (
              <div>
                {t('settings.mcpStale')} · {sessions.count}
                <br />
                {t('settings.mcpReady')} · {sessions.restartable}
                <br />
                {t('settings.mcpBusy')} · {sessions.busy}
              </div>
            )}
            {restarted && (
              <div role="status">
                {t('settings.mcpRestarted')} · {restarted.restarted}
                <br />
                {t('settings.mcpSkipped')} · {restarted.skipped}
              </div>
            )}
            <div>{t('settings.mcpRestartInfo')}</div>
            <div className="cleanup-actions">
              {back}
              {go({ op: 'sessions' }, t('settings.quickLoad'))}
              {sessions &&
                sessions.restartable > 0 &&
                go({ op: 'restart', previous: sessions }, t('settings.mcpRestart'))}
            </div>
          </>
        )}
        {mode.op === 'check' && item && (
          <>
            <div>{t('settings.mcpCheckInfo')}</div>
            {health && (
              <div role="status">
                {t(
                  health === 'clear'
                    ? 'settings.mcpClear'
                    : health === 'failed'
                      ? 'settings.mcpFailed'
                      : health === 'sign-in'
                        ? 'settings.mcpNeeded'
                        : 'settings.mcpUnconfirmed',
                )}
              </div>
            )}
            <div className="cleanup-actions">
              {!checking && back}
              {(['claude', 'codex'] as const).map((a) => (
                <button
                  key={a}
                  disabled={item.agentsOff.includes(a)}
                  onClick={() =>
                    void run({
                      ...target,
                      op: 'check',
                      token: crypto.randomUUID(),
                      agent: a,
                      transport: item.transport,
                    })
                  }
                >
                  {a}
                </button>
              ))}
            </div>
          </>
        )}
        {mode.op === 'add' && (
          <>
            <label>
              {t('settings.mcpSource')}
              <textarea
                rows={5}
                maxLength={65536}
                autoComplete="off"
                spellCheck={false}
                value={source}
                readOnly={!!preview}
                onChange={(e) => paste(e.target.value)}
                placeholder="https://example.org/mcp"
              />
            </label>
            {preview ? (
              <>
                <div className="prefs-list">
                  {preview.servers.map((s) => (
                    <div key={s.name} className="quick-row">
                      {s.name} · {s.transport === 'http' ? 'HTTP' : t('settings.mcpCommand')}
                    </div>
                  ))}
                </div>
                {preview.servers.length === 1 && nameField}
                <label>
                  {t('settings.mcpScope')}
                  <select aria-label={t('settings.mcpScope')} value={workspace} onChange={(e) => pick(e.target.value)}>
                    <option value="">{t('settings.mcpAll')}</option>
                    {preview.projects?.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                {!preview.projects && <small>{t('settings.mcpMissing')}</small>}
                <div>{t('settings.mcpTrust')}</div>
                <div className="cleanup-actions">
                  {back}
                  <button
                    onClick={() => {
                      set(page)
                      pick('')
                      fail('')
                    }}
                  >
                    {t('settings.quickEdit')}
                  </button>
                  {go(
                    {
                      op: 'add',
                      source,
                      preview: preview.servers,
                      name: preview.servers.length === 1 ? name : undefined,
                      workspace: workspace || undefined,
                    },
                    t('settings.mcpAdd'),
                  )}
                </div>
              </>
            ) : (
              <div className="cleanup-actions">
                {back}
                {go({ op: 'preview', source }, t('settings.mcpPreview'))}
              </div>
            )}
          </>
        )}
        {mode.op === 'files' && (
          <>
            <div>{t('settings.mcpFilesInfo')}</div>
            {McpFileAgent.options.map((a) => (
              <label className="quick-check" key={a}>
                <input
                  type="checkbox"
                  checked={page.allowed.includes(a) !== (agent === a)}
                  disabled={!!agent && agent !== a}
                  onChange={() => select(agent ? undefined : a)}
                />
                {a}
              </label>
            ))}
            <div className="cleanup-actions">
              {back}
              {agent &&
                go(
                  { op: 'files', agent, allowed: !page.allowed.includes(agent) },
                  agent + ' · ' + t(page.allowed.includes(agent) ? 'settings.toolDisable' : 'settings.toolEnable'),
                )}
            </div>
          </>
        )}
        {(mode.op === 'remove' || mode.op === 'logout') && (
          <>
            <div>{t(mode.op === 'remove' ? 'settings.mcpRemove' : 'settings.mcpLogoutInfo')}</div>
            <div className="cleanup-actions">
              {back}
              {go({ ...target, op: mode.op })}
            </div>
          </>
        )}
        {mode.op === 'login' &&
          (login ? (
            <>
              <div>{t(login.routed ? 'settings.mcpWaiting' : 'settings.mcpPasteInfo')}</div>
              <a
                href={login.authorizationUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: 'var(--blue)' }}
              >
                {t('settings.mcpOpen')} · {new URL(login.authorizationUrl).host}
              </a>
              {login.routed ? (
                <div className="cleanup-actions">{back}</div>
              ) : (
                <>
                  {' '}
                  <label>
                    {t('settings.mcpReturn')}
                    <input type="password" autoComplete="off" value={address} onChange={(e) => write(e.target.value)} />
                  </label>
                  <div className="cleanup-actions">
                    {back}
                    <button
                      onClick={() => {
                        const query = mcpReturnQuery(address, login)
                        if (!query) {
                          fail(t('settings.mcpWrong'))
                          return
                        }
                        if (login.expiresAt <= Date.now()) {
                          fail(t('settings.mcpExpired'))
                          return
                        }
                        void run({ op: 'finish', token: login.token, query })
                      }}
                    >
                      {t('settings.mcpFinish')}
                    </button>
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <div>{t('settings.toolConfirm')}</div>
              {localHost && (
                <label className="quick-check">
                  <input type="checkbox" checked={routed} onChange={(e) => route(e.target.checked)} />
                  {t('settings.mcpRouted')}
                </label>
              )}
              <div className="cleanup-actions">
                {back}
                {go({ ...target, op: 'login', ...(routed ? { routed: true as const } : {}) }, t('settings.mcpLogin'))}
              </div>
            </>
          ))}
        {mode.op === 'details' &&
          (details ? (
            <>
              {nameField}
              <label className="quick-check">
                <input
                  type="checkbox"
                  checked={replace}
                  onChange={(e) => {
                    swap(e.target.checked)
                    rows(secrets.map((s) => ({ ...s, keep: false })))
                  }}
                />
                {t('settings.mcpReplace')}
              </label>
              <small>{t('settings.mcpReplaceInfo')}</small>
              {replace && (
                <>
                  <label>
                    {http ? 'URL' : t('settings.mcpCommand')}
                    <input value={address} onChange={(e) => write(e.target.value)} autoComplete="off" />
                  </label>
                  {!http && (
                    <label>
                      {t('settings.mcpArgs')}
                      <textarea value={args} onChange={(e) => argumentsText(e.target.value)} />
                    </label>
                  )}
                </>
              )}
              <strong>{t(http ? 'settings.mcpHeaders' : 'settings.mcpEnv')}</strong>
              {secrets.map((r, i) => (
                <div className="mcp-secret" key={i}>
                  <label>
                    {t('settings.mcpKey')}
                    <input value={r.key} disabled={r.saved} onChange={(e) => patch(i, { key: e.target.value })} />
                  </label>
                  {r.saved && !replace && (
                    <label className="quick-check">
                      <input
                        type="checkbox"
                        checked={r.keep}
                        onChange={(e) => patch(i, { keep: e.target.checked, value: '' })}
                      />
                      {t('settings.mcpKeepSecret')}
                    </label>
                  )}
                  {!r.keep && (
                    <label>
                      {t('settings.mcpValue')}
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={r.value}
                        onChange={(e) => patch(i, { value: e.target.value })}
                      />
                    </label>
                  )}
                  <div className="cleanup-actions">
                    <button onClick={() => rows(secrets.filter((_, n) => n !== i))}>{t('settings.quickDelete')}</button>
                  </div>
                </div>
              ))}
              <div className="cleanup-actions">
                <button
                  disabled={secrets.length >= 64}
                  onClick={() => rows([...secrets, { key: '', value: '', keep: false }])}
                >
                  {t('settings.mcpRow')}
                </button>
              </div>
              <div className="cleanup-actions">
                {back}
                {go(
                  {
                    ...target,
                    op: 'update',
                    version: details.version,
                    newName: name,
                    location: replace
                      ? http
                        ? { url: address }
                        : { command: address, args: args ? args.split('\n') : [] }
                      : undefined,
                    secrets: secrets.map((s) => (s.keep ? { key: s.key, keep: true } : { key: s.key, value: s.value })),
                  },
                  t('settings.mcpUpdate'),
                )}
              </div>
            </>
          ) : (
            <>
              <div>{t('settings.mcpReplaceInfo')}</div>
              <div className="cleanup-actions">
                {back}
                {!busy && go({ ...target, op: 'details' }, t('settings.quickLoad'))}
              </div>
            </>
          ))}
        {busy && <small role="status">{t('settings.toolWait')}</small>}
        {error && <div role="alert">{error}</div>}
      </fieldset>
      {checking && (
        <div className="cleanup-actions">
          <button
            onClick={() => {
              setChecking(undefined)
              void submit({ op: 'cancelCheck', token: checking }).then(
                (next) => close(next),
                () => fail(t('settings.mcpError')),
              )
            }}
          >
            {t('settings.quickCancel')}
          </button>
        </div>
      )}
    </section>
  )
}
