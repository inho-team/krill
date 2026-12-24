import { useState } from 'react'
import type { CommitDraft } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import type { WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'

const failures = {
  disabled: 'git.draftDisabled',
  unavailable: 'git.draftUnavailable',
  canceled: 'git.draftCanceled',
  failed: 'git.draftFailed',
} as const
export function CommitDraftControl({
  git,
  worktree,
  disabled,
  field,
  apply,
  hasText,
  touch,
}: {
  git: PitterClient['git']
  worktree: WorktreeRef
  disabled: boolean
  field: string
  hasText: boolean
  touch: boolean
  apply(title: string, body: string): void
}) {
  const { t } = useI18n()
  const [draft, set] = useState<'confirm' | 'loading' | CommitDraft>()
  async function run() {
    if (disabled || draft === 'loading') return
    set('loading')
    try {
      set(await git.commitDraft(worktree.hostId, worktree.worktreeId))
    } catch {
      set({ kind: 'failed' })
    }
  }
  const button = {
    minHeight: touch ? 44 : 28,
    padding: '0 9px',
    fontSize: 12,
    borderRadius: 6,
    border: '1px solid var(--line2)',
    color: 'var(--text)',
  }
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <label htmlFor={field} style={{ fontSize: 11, color: 'var(--muted)' }}>
          {t('git.commitMessage')}
        </label>
        {!draft && !disabled && (
          <button style={button} onClick={() => set('confirm')}>
            {t('git.draftButton')}
          </button>
        )}
      </div>
      {draft && (
        <div
          style={{
            background: 'var(--panel)',
            padding: 10,
            borderRadius: 8,
            lineHeight: 1.5,
            fontSize: 12,
            whiteSpace: 'pre-wrap',
            overflowWrap: 'anywhere',
          }}
        >
          {draft === 'loading' ? (
            <span role="status">{t('git.draftLoading')}</span>
          ) : (
            <>
              {draft === 'confirm' ? (
                t('git.draftInfo')
              ) : draft.kind === 'ready' ? (
                <>
                  <strong>{draft.title}</strong>
                  {draft.description && <div>{draft.description}</div>}
                  {draft.agent && <small>{draft.agent}</small>}
                </>
              ) : (
                <span role="alert">{t(failures[draft.kind])}</span>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {draft === 'confirm' ? (
                  <button style={button} disabled={disabled} onClick={() => void run()}>
                    {t('git.draftRun')}
                  </button>
                ) : (
                  draft.kind === 'ready' && (
                    <button
                      style={button}
                      disabled={disabled}
                      onClick={() => {
                        apply(draft.title, draft.description)
                        set(undefined)
                      }}
                    >
                      {t(hasText ? 'git.draftReplace' : 'git.draftApply')}
                    </button>
                  )
                )}
                <button style={button} onClick={() => set(undefined)}>
                  {t('add.cancel')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </>
  )
}
