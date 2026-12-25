import { useState } from 'react'
import type { PullRequest } from '@pitter/protocol'
import { useI18n } from '../i18n/index.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { Link } from './Markdown.js'
import type { TurnSummary } from './turn-activity.js'
import './turn-activity.css'

function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="turn-counts">
      <span style={{ color: 'var(--green)' }}>+{added}</span>{' '}
      <span style={{ color: 'var(--redtext)' }}>−{removed}</span>
    </span>
  )
}
export function TurnActivity({ summary, pr }: { summary: TurnSummary; pr: PullRequest | undefined }) {
  const { t } = useI18n()
  const { settings, patch } = usePitterSettings()
  const [all, setAll] = useState(false)
  const files = [...summary.files.values()]
  const changes = files.length > 0 && settings.nativeChatTurnDiffSummary
  const opened = summary.opened.size > 0 && settings.nativeChatOpenedPullRequests
  if (!changes && !opened) return null
  return (
    <div className="turn-activity">
      {changes && (
        <section>
          <header>
            <strong>{t('agent.changes', { count: files.length })}</strong>
            <Counts added={files.reduce((n, f) => n + f.added, 0)} removed={files.reduce((n, f) => n + f.removed, 0)} />
            <button onClick={() => void patch({ nativeChatTurnDiffSummary: false })}>{t('agent.hideChanges')}</button>
          </header>
          {files.some((f) => f.partial) && <small>{t('agent.partial')}</small>}
          {files.slice(0, all ? files.length : 5).map((file) => {
            const line = (
              <>
                <span>{file.path}</span>
                {file.deleted && <small>{t('agent.deleted')}</small>}
                <Counts {...file} />
              </>
            )
            return file.patches.length ? (
              <details key={file.path}>
                <summary>{line}</summary>
                <pre>{file.patches.join('\n')}</pre>
              </details>
            ) : (
              <div key={file.path}>{line}</div>
            )
          })}
          {!all && files.length > 5 && (
            <button onClick={() => setAll(true)}>{t('agent.moreChanges', { count: files.length - 5 })}</button>
          )}
        </section>
      )}
      {opened && (
        <section>
          <header>
            <strong>{t('agent.opened')}</strong>
            <button onClick={() => void patch({ nativeChatOpenedPullRequests: false })}>{t('agent.hideOpened')}</button>
          </header>
          {[...summary.opened.values()].map((p) => (
            <div key={p.url}>
              <Link href={p.url}>
                {p.provider === 'github' ? 'PR #' : 'MR !'}
                {p.number} · {pr?.url === p.url ? pr.title : p.url.replace(/^https?:\/\//i, '')}
              </Link>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
