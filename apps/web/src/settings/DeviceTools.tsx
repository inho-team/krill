import { Select } from '../theme/pick.js'
import type { ReviewPlugin } from './plugin-suggestions.js'
import { McpActions } from './McpActions.js'
import { McpCatalogPanel } from './McpCatalogPanel.js'
import { McpManager, type McpMode } from './McpManager.js'
import { PluginPanel } from './PluginPanel.js'
import { AutomationPanel } from './AutomationPanel.js'
import { SshPanel } from './SshPanel.js'
import { type ToolChange, type ToolData, type ToolPage } from '@pitter/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'

const statusKo: Record<string, string> = {
  'signed-in': '로그인됨',
  'signed-out': '로그아웃됨',
  'reconnect-required': '재연결 필요',
  unconfigured: '미설정',
  'os-keychain': '시스템 키체인',
  'host-key': '기기 키',
  refused: '저장 거부',
  isolated: '격리 프로필',
  default: '기본 프로필',
  imported: '가져온 프로필',
  running: '실행 중',
  idle: '대기 중',
  restarting: '다시 시작 중',
  disabled: '사용 안 함',
  pending: '승인 대기 중',
  errored: '오류',
  invalid: '유효하지 않음',
  command: '명령',
  http: 'HTTP',
}
export function DeviceTools({
  pluginReview,
  client,
  id,
  page,
  localHost,
}: {
  pluginReview?: ReviewPlugin | undefined
  localHost?: boolean
  client: PitterClient['settings']
  id: string
  page: ToolPage
}) {
  const { t, lang } = useI18n()
  const local = (v: string) => (lang === 'ko' && Object.hasOwn(statusKo, v) ? (statusKo[v] ?? v) : v)
  const [data, set] = useState<ToolData>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState(false)
  const [attempt, reload] = useState(0)
  const [label, name] = useState('')
  const [query, search] = useState('')
  const [limit, more] = useState(30)
  const [catalogOpen, showCatalog] = useState(false)
  const [manager, manage] = useState<McpMode>()
  const [pending, ask] = useState<{ id: string; action: string; edit: ToolChange }>()
  useEffect(() => {
    let live = true
    client.tools(id, page).then(
      (d) => {
        if (live) set(d)
      },
      () => {
        if (live) fail(true)
      },
    )
    return () => {
      live = false
    }
  }, [attempt, client, id, page])
  async function save(edit: ToolChange) {
    wait(true)
    try {
      const result = await client.changeTool(id, edit)
      set(result)
      if (edit.kind === 'create') {
        name('')
        search(edit.label)
      }
    } catch {
      fail(true)
      set(undefined)
    } finally {
      wait(false)
      ask(undefined)
    }
  }
  const refresh = (
    <button
      disabled={busy}
      onClick={() => {
        fail(false)
        set(undefined)
        ask(undefined)
        reload(attempt + 1)
      }}
    >
      {t('settings.quickLoad')}
    </button>
  )
  if (error)
    return (
      <div className="cleanup-actions" role="alert">
        {t('settings.toolError')}
        {refresh}
      </div>
    )
  if (!data) return <p role="status">{t('settings.toolWait')}</p>
  if (data.page === 'mcp' && catalogOpen)
    return (
      <McpCatalogPanel
        page={data}
        client={client}
        id={id}
        close={(next, focus, custom) => {
          showCatalog(false)
          if (next) set(next)
          if (custom) manage({ op: 'add' })
          if (focus) {
            search(focus.name)
            more(30)
            if (next && focus.signIn?.state === 'signed-out' && !focus.keyMissing && !focus.plugin)
              manage({ op: 'login', item: focus })
          }
        }}
      />
    )
  if (data.page === 'mcp' && manager)
    return (
      <McpManager
        localHost={!!localHost}
        mode={manager}
        page={data}
        close={(next) => {
          if (next) {
            set(next)
            search('')
            more(30)
          }
          manage(undefined)
        }}
        submit={async (action) => {
          const next = await client.changeTool(id, { kind: 'mcpManage', action })
          if (next.page !== 'mcp') throw new Error('page')
          return next
        }}
      />
    )
  if (data.page === 'automations')
    return (
      <AutomationPanel
        page={data}
        busy={busy}
        refresh={refresh}
        submit={async (edit) => {
          wait(true)
          try {
            const next = await client.changeTool(id, edit)
            if (next.page !== 'automations') throw new Error('page')
            if (!next.invalidRule) set(next)
            return next
          } finally {
            wait(false)
          }
        }}
      />
    )
  if (data.page === 'plugins')
    return (
      <PluginPanel
        host={id}
        suggested={pluginReview}
        page={data}
        save={save}
        busy={busy}
        refresh={refresh}
        local={local}
        close={() => set({ ...data, review: undefined, logs: undefined })}
      />
    )
  if (data.page === 'ssh') return <SshPanel page={data} save={save} refresh={refresh} busy={busy} />
  const displayName = (i: { id: string; name: string }) =>
    data.page === 'permissions' && i.id === 'accessibility'
      ? t('settings.accessibility')
      : data.page === 'permissions' && i.id === 'screenshots'
        ? t('settings.screenshots')
        : i.name
  const filtered = data.items.filter((i) =>
    (displayName(i) + ' ' + i.name).toLowerCase().includes(query.trim().toLowerCase()),
  )
  const visible = new Set(filtered.slice(0, limit).map((i) => i.id))
  const locked = <small>{t('settings.toolLocked')}</small>
  function row(i: { id: string; name: string }, detail: ReactNode, actions: ReactNode) {
    if (!visible.has(i.id)) return null
    return (
      <div className="quick-row tool-row" key={i.id}>
        <div>
          <strong>{i.name}</strong>
          <small>{detail}</small>
        </div>
        {pending?.id === i.id ? (
          <div className="cleanup-actions" role="alert">
            <strong>{pending.action}</strong>
            {t(
              pending.edit.kind === 'stopLink'
                ? 'settings.stopWarning'
                : pending.edit.kind === 'remove'
                  ? 'settings.toolRemove'
                  : 'settings.toolConfirm',
            )}
            <button autoFocus disabled={busy} onClick={() => ask(undefined)}>
              {t('settings.quickCancel')}
            </button>
            <button disabled={busy} onClick={() => void save(pending.edit)}>
              {t('settings.toolApply')}
            </button>
          </div>
        ) : (
          actions
        )}
      </div>
    )
  }
  function button(edit: Extract<ToolChange, { id: string }>, action: string) {
    return (
      <button disabled={busy || !!pending} onClick={() => ask({ id: edit.id, action, edit })}>
        {action}
      </button>
    )
  }
  const instructions = () => (
    <>
      {data.page === 'providers' && <p>{t('settings.providerInfo')}</p>}
      {data.page === 'account' && (
        <p>
          {local(data.state)} · {t('settings.toolStorage')} · {local(data.storage)}
        </p>
      )}

      {data.page === 'mcp' && (
        <>
          <p>{t('settings.toolFiles')}</p>
          <div className="cleanup-actions">
            <button disabled={busy || !!pending} onClick={() => manage({ op: 'add' })}>
              {t('settings.mcpAdd')}
            </button>
            <button disabled={busy || !!pending} onClick={() => showCatalog(true)}>
              {t('settings.mcpCatalog')}
            </button>
            <button disabled={busy || !!pending} onClick={() => manage({ op: 'discover' })}>
              {t('settings.mcpDiscover')}
            </button>
            <button disabled={busy || !!pending} onClick={() => manage({ op: 'sessions' })}>
              {t('settings.mcpSessions')}
            </button>
            <button disabled={busy || !!pending} onClick={() => manage({ op: 'files' })}>
              {t('settings.mcpFiles')}
            </button>
          </div>
        </>
      )}
      {data.page === 'links' && <p>{t('settings.linkScope')}</p>}
      {data.page === 'permissions' && <p>{t('settings.permissionInfo')}</p>}
      {data.page === 'emulator' && <p>{t('settings.emulatorInfo')}</p>}
      {data.page === 'integrations' && <p>{t('settings.servicesInfo')}</p>}
    </>
  )
  const profileForm = () => (
    <>
      {data.page === 'profiles' && (
        <>
          <p>{t('settings.toolManaged')}</p>
          <form
            className="cleanup-actions"
            onSubmit={(e) => {
              e.preventDefault()
              if (label.trim() && !busy && !pending) void save({ kind: 'create', label: label.trim() })
            }}
          >
            <input
              aria-label={t('settings.toolName')}
              placeholder={t('settings.toolName')}
              value={label}
              onChange={(e) => name(e.target.value)}
              maxLength={80}
              disabled={busy || !!pending}
            />
            <button disabled={busy || !!pending || !label.trim()}>{t('settings.newProfile')}</button>
          </form>
        </>
      )}
    </>
  )
  const serviceRows = () => (
    <>
      {(data.page === 'permissions' || data.page === 'emulator') &&
        data.items.map((i) =>
          row({ ...i, name: displayName(i) }, null, <small>{t(`settings.check.${i.state}`)}</small>),
        )}
      {data.page === 'providers' &&
        data.items.map((i) =>
          row(
            i,
            [
              { claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', devin: 'Devin' }[i.provider],
              i.active ? t('settings.providerActive') : '',
              i.paused ? t('settings.providerPaused') : '',
            ]
              .filter(Boolean)
              .join(' · '),
            <>
              {i.up &&
                button(
                  { kind: 'moveProvider', id: i.id, version: i.version, direction: 'up' },
                  t('settings.providerUp'),
                )}
              {i.down &&
                button(
                  { kind: 'moveProvider', id: i.id, version: i.version, direction: 'down' },
                  t('settings.providerDown'),
                )}
              {i.canPause
                ? button(
                    { kind: 'pauseProvider', id: i.id, version: i.version, paused: !i.paused },
                    t(i.paused ? 'settings.providerResume' : 'settings.providerPause'),
                  )
                : locked}
            </>,
          ),
        )}
      {data.page === 'links' &&
        data.items.map((i) =>
          row(
            i,
            new Date(i.createdAt).toLocaleDateString(lang),
            button({ kind: 'stopLink', id: i.id, createdAt: i.createdAt }, t('settings.stopLink')),
          ),
        )}
      {data.page === 'integrations' &&
        data.items.map((i) =>
          row(
            i,
            t(`settings.check.${i.state}`),
            i.choices.length > 0 && (
              <Select
                compact
                aria-label={i.name}
                disabled={busy || !!pending || i.state !== 'configured'}
                value={i.selected ?? ''}
                onChange={(v) => {
                  const choice = i.choices.find((c) => c.id === v)
                  if (choice && (i.id === 'linear' || i.id === 'jira'))
                    ask({
                      id: i.id,
                      action: choice.name,
                      edit: { kind: 'selectService', service: i.id, id: choice.id },
                    })
                }}
                options={[
                  ...(!i.choices.some((c) => c.id === i.selected)
                    ? [
                        {
                          value: i.selected ?? '',
                          label: i.selected === 'all' ? t('settings.quickAll') : t('settings.chooseService'),
                          disabled: true,
                        },
                      ]
                    : []),
                  ...i.choices.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
            ),
          ),
        )}
    </>
  )
  const accountRows = () => (
    <>
      {data.page === 'profiles' &&
        data.items.map((i) =>
          row(
            i,
            local(i.scope),
            i.scope === 'isolated' && !i.managed
              ? button({ kind: 'remove', id: i.id, label: i.name }, t('settings.quickDelete'))
              : locked,
          ),
        )}
      {data.page === 'account' &&
        data.items.map((i) =>
          row(
            i,
            null,
            i.id === data.current
              ? t('settings.toolSelected')
              : data.state === 'signed-in'
                ? button({ kind: 'organization', id: i.id }, t('settings.organization'))
                : locked,
          ),
        )}
    </>
  )
  return (
    <section className="quick-editor">
      {instructions()}
      {profileForm()}
      <div className="cleanup-actions">
        <input
          type="search"
          aria-label={t('settings.toolSearch')}
          placeholder={t('settings.toolSearch')}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            more(30)
            ask(undefined)
          }}
          disabled={busy}
        />
        <small>
          {filtered.length} / {data.items.length}
        </small>
        {refresh}
      </div>
      {!filtered.length && (
        <p>
          {t(
            data.items.length
              ? data.page === 'mcp'
                ? 'settings.mcpNoResults'
                : 'settings.quickNone'
              : 'settings.toolEmpty',
          )}
        </p>
      )}
      <div className="prefs-list">
        {serviceRows()}
        {accountRows()}
        {data.page === 'mcp' &&
          data.items.map((i) =>
            row(
              i,
              [
                local(i.transport),
                i.keyMissing
                  ? t('settings.mcpKeyMissing')
                  : i.signIn?.state === 'lost'
                    ? t('settings.mcpLost')
                    : i.signIn && local(i.signIn.state),
                i.signIn?.limited && t('settings.mcpLimited'),
              ]
                .filter(Boolean)
                .join(' · '),
              <McpActions data={data} i={i} manage={manage} disabled={busy || !!pending} ask={ask} />,
            ),
          )}
      </div>
      {filtered.length > limit && (
        <div className="cleanup-actions">
          <button onClick={() => more(limit + 30)}>{t('settings.toolMore')}</button>
        </div>
      )}
    </section>
  )
}
