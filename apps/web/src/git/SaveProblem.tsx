import type { FileContent } from '@pitter/protocol'
import type { ReactNode } from 'react'
import type { Draft } from '../api/drafts.js'
import { useI18n } from '../i18n/index.js'
import { ghostBtn, primaryBtn } from '../team/DialogFrame.js'
import { DiffView } from './DiffView.js'

/** Why saving failed, and the choices. Until one is chosen, neither the file on disk nor my text changes. */
export function SaveProblem({
  draft,
  remote = false,
  onDisk,
  onMine,
}: {
  draft: Draft
  /** It is a file on a saved server. */
  remote?: boolean
  onDisk(disk: FileContent): void
  onMine(): void
}) {
  const { t } = useI18n()
  const { conflict, error } = draft
  const box = (text: string, actions?: ReactNode, below?: ReactNode) => (
    <div
      role="alert"
      style={{
        flex: 'none',
        maxHeight: '50%',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--amberrow)',
        borderBottom: '1px solid var(--amberline)',
      }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 16px' }}>
        <span style={{ flex: '1 1 260px', fontSize: 12.5, lineHeight: 1.5 }}>{text}</span>
        {actions}
      </div>
      {below}
    </div>
  )
  if (error?.unknown) return box(t('file.saveUnknown'))
  if (error)
    return box(t('file.saveFailed', { message: error.failure ? t(`rf.fail.${error.failure}`) : error.message }))
  if (!conflict) return null
  if (conflict.reason === 'not-utf8') return box(t('file.notUtf8'))
  if (conflict.reason === 'missing')
    return box(
      t('file.missing'),
      <button disabled={!!draft.saving} onClick={onMine} style={primaryBtn}>
        {t('file.recreate')}
      </button>,
    )
  if (conflict.reason === 'in-place')
    return box(
      t('rf.inPlace'),
      <button disabled={!!draft.saving} onClick={onMine} style={ghostBtn}>
        {t('rf.inPlaceSave')}
      </button>,
    )
  const { disk } = conflict
  return box(
    `${t('file.changed')} ${t(remote ? 'rf.changedLegend' : 'file.changedLegend')}`,
    <>
      <button disabled={!!draft.saving} onClick={() => onDisk(disk)} style={ghostBtn}>
        {t(remote ? 'rf.takeServer' : 'file.takeDisk')}
      </button>
      {disk.version !== undefined && (
        <button disabled={!!draft.saving} onClick={onMine} style={primaryBtn}>
          {t('file.takeMine')}
        </button>
      )}
    </>,
    !disk.binary && (
      <div style={{ minHeight: 0, overflow: 'auto', background: 'var(--bg)' }}>
        <DiffView original={disk.content} modified={draft.text} />
      </div>
    ),
  )
}
