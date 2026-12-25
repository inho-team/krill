import { McpAgent, type ToolChange, type ToolData } from '@pitter/protocol'
import type { McpMode } from './McpManager.js'
import { useI18n } from '../i18n/index.js'
type Page = Extract<ToolData, { page: 'mcp' }>
export function McpActions({
  data,
  i,
  manage,
  disabled,
  ask,
}: {
  data: Page
  i: Page['items'][number]
  manage: (mode: McpMode) => void
  disabled: boolean
  ask: (request: { id: string; action: string; edit: ToolChange }) => void
}) {
  const { t } = useI18n()
  const locked = <small>{t('settings.toolLocked')}</small>
  const toggle = (enabled: boolean) => t(enabled ? 'settings.toolDisable' : 'settings.toolEnable')
  return (
    <>
      {!i.plugin && (
        <div className="cleanup-actions">
          {i.signIn && !i.keyMissing && (
            <button
              disabled={disabled}
              onClick={() => manage({ op: i.signIn?.state === 'signed-in' ? 'logout' : 'login', item: i })}
            >
              {t(i.signIn.state === 'signed-in' ? 'settings.mcpLogout' : 'settings.mcpLogin')}
            </button>
          )}
          {!i.locked && (
            <button disabled={disabled} onClick={() => manage({ op: 'check', item: i })}>
              {t('settings.mcpCheck')}
            </button>
          )}
          <button disabled={disabled} onClick={() => manage({ op: 'details', item: i })}>
            {t('settings.quickEdit')}
          </button>
          <button disabled={disabled} onClick={() => manage({ op: 'remove', item: i })}>
            {t('settings.quickDelete')}
          </button>
        </div>
      )}
      {i.locked ? (
        locked
      ) : (
        <div className="tool-agents">
          {McpAgent.options.map((agent) => (
            <label key={agent}>
              <input
                type="checkbox"
                disabled={!data.allowed.includes(agent) || disabled}
                checked={!i.agentsOff.includes(agent) && data.allowed.includes(agent)}
                onChange={(e) =>
                  ask({
                    id: i.id,
                    action: agent + ' · ' + toggle(!e.target.checked),
                    edit: { kind: 'agent', id: i.id, agent, enabled: e.target.checked },
                  })
                }
              />
              {agent}
            </label>
          ))}
          {i.transport === 'command' && (
            <label>
              <input
                type="checkbox"
                disabled={disabled}
                checked={i.sharedProcess}
                onChange={(e) =>
                  ask({
                    id: i.id,
                    action: t('settings.sharedProcess') + ' · ' + toggle(i.sharedProcess),
                    edit: { kind: 'shared', id: i.id, enabled: e.target.checked },
                  })
                }
              />
              {t('settings.sharedProcess')}
            </label>
          )}
          <div className="mcp-projects">
            {i.scope ? (
              <details>
                <summary>
                  {t('settings.mcpWorkspaces')} · {i.scope.projects.filter((p) => p.enabled).length} /{' '}
                  {i.scope.projects.length}
                </summary>
                <label>
                  <span>
                    {t('settings.mcpLater')}
                    <small>{t('settings.mcpKeep')}</small>
                  </span>
                  <input
                    type="checkbox"
                    disabled={disabled}
                    aria-label={t('settings.mcpLater')}
                    checked={i.scope.later}
                    onChange={(e) =>
                      ask({
                        id: i.id,
                        action: t('settings.mcpLater') + ' · ' + toggle(!e.target.checked),
                        edit: { kind: 'workspace', id: i.id, target: null, enabled: e.target.checked },
                      })
                    }
                  />
                </label>
                <div className="mcp-catalog">
                  {i.scope.projects.map((p) => (
                    <label key={p.id}>
                      <span>{p.name}</span>
                      <input
                        type="checkbox"
                        checked={p.enabled}
                        disabled={disabled}
                        onChange={(e) =>
                          ask({
                            id: i.id,
                            action: p.name + ' · ' + toggle(!e.target.checked),
                            edit: { kind: 'workspace', id: i.id, target: p.id, enabled: e.target.checked },
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </details>
            ) : (
              <small>{t('settings.mcpMissing')}</small>
            )}
          </div>
        </div>
      )}
    </>
  )
}
