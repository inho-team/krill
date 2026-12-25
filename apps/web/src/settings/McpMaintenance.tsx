import type { ToolData, McpOperation } from '@pitter/protocol'
import { useState, type ReactNode } from 'react'
import type { McpMode } from './McpManager.js'
import { useI18n } from '../i18n/index.js'
type Page = Extract<ToolData, { page: 'mcp' }>
export function McpMaintenance({
  view,
  mode,
  checking,
  back,
  go,
  run,
}: {
  view: Page
  mode: McpMode
  checking: string | undefined
  back: ReactNode
  go: (action: McpOperation, label?: string) => ReactNode
  run: (action: McpOperation) => Promise<void>
}) {
  const { t } = useI18n()
  const item = 'item' in mode ? mode.item : undefined
  const [transfer, confirmTransfer] = useState<Extract<McpOperation, { op: 'move' | 'copy' }>>()
  const { found, sessions, restarted, health } = view
  const target = { id: item?.id ?? '', name: item?.name ?? '' }
  const discovery = () => (
    <>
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
                        <button onClick={() => confirmTransfer({ op: 'move', entry })}>{t('settings.mcpMove')}</button>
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
    </>
  )
  return (
    <>
      {discovery()}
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
    </>
  )
}
