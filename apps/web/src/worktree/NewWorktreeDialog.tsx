import { isWorktreeName, type SetupChoice, type SetupPreview, type BaseRefs } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { ApiFailure } from '../api/client.js'
import type { PitterStore, WorktreeRef } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { fieldLabel } from '../team/DialogFrame.js'
import { Button, CloseButton, fieldOf, Frame } from './Frame.js'

/** 새 워크트리를 만들 저장소. */
export type RepoAt = { hostId: string; repoId: string; repoName: string }

/** unknown: 만들었는지 답을 받지 못했다. 같은 요청으로 확인만 한다. */
type Phase = 'editing' | 'sending' | 'unknown'

const SEARCH_MS = 200
/** 이만큼 걸리면 걸린 시간을 보인다. */
const SLOW_S = 3

/** 저장소에 새 브랜치와 워크트리를 만든다. */
export function NewWorktreeDialog(p: {
  store: PitterStore
  at: RepoAt
  remote?: boolean
  phone?: boolean
  onClose(): void
  /** 만든 워크트리가 목록에 들어온 뒤 부른다. */
  onCreated(ref: WorktreeRef): void
}) {
  const { t } = useI18n()
  const { store, phone = false } = p
  const { hostId, repoId } = p.at
  const [name, setName] = useState('')
  const [base, setBase] = useState('')
  /** 기준 칸에서 찾는 중이면 그 글. */
  const [query, setQuery] = useState<string>()
  const [refs, setRefs] = useState<BaseRefs>()
  const [policy, setPolicy] = useState<BaseRefs['setupPolicy']>()
  const [preview, show] = useState<SetupPreview | null>()
  const [setup, choose] = useState<SetupChoice>()
  const [loading, load] = useState(false)
  const review = async () => {
    load(true)
    choose(undefined)
    show(undefined)
    try {
      const value = await store.client.settings.setupPreview(hostId, { id: repoId, baseBranch: base })
      show(value)
      if (!value.command) choose('skip')
    } catch {
      show(null)
    } finally {
      load(false)
    }
  }
  const [phase, setPhase] = useState<Phase>('editing')
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string>()
  const requestId = useRef('')
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => void (open.current = false)
  }, [])

  useEffect(() => {
    let live = true
    const timer = setTimeout(
      () =>
        store.client.worktrees.refs(hostId, repoId, query ?? '').then(
          (r) => {
            if (!live) return
            if (query === undefined) setPolicy(r.setupPolicy)
            setRefs(r)
            if (query === undefined) setBase((b) => b || (r.projectRef ?? r.defaultRef ?? ''))
          },
          (e: unknown) => live && setError((e as Error).message),
        ),
      query ? SEARCH_MS : 0,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [store, hostId, repoId, query])

  useEffect(() => {
    if (phase !== 'sending') return
    const from = Date.now()
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - from) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [phase])

  const trimmed = name.trim()
  // 기준을 찾는 글이 남아 있으면 보이는 글과 고른 기준이 다르다.
  const ready =
    isWorktreeName(trimmed) && isWorktreeName(base) && !query && !loading && (policy !== 'ask' || setup !== undefined)
  const locked = phase !== 'editing'

  const send = async (replay: boolean) => {
    if (!replay) requestId.current = crypto.randomUUID()
    setPhase('sending')
    setSeconds(0)
    setError(undefined)
    /** 창을 닫은 뒤 실패하면 알림으로 알린다. */
    const fail = (message: string, next: Phase) => {
      if (!open.current) return store.notify(new Error(message))
      setError(message)
      setPhase(next)
    }
    try {
      const made = await store.client.worktrees.create(hostId, {
        requestId: requestId.current,
        repoId,
        name: trimmed,
        ...(setup ? { setup } : {}),
        baseBranch: base,
        ...(replay ? { replay } : {}),
      })
      await store.refreshTree(hostId)
      if (made.setupSkipped) store.notify(new Error(t('wt.setupSkipped')))
      if (made.baseChanged) store.notify(new Error(t('wt.baseChanged', { base })))
      if (open.current) p.onCreated({ hostId, worktreeId: made.worktreeId })
    } catch (e) {
      const code = e instanceof ApiFailure ? e.error.code : 'outcome_unknown'
      if (code === 'outcome_unknown') fail(t('wt.createUnknown'), 'unknown')
      else if (code === 'request_gone') fail(t('wt.createGone'), 'editing')
      // 확인하지 못한 것은 만들지 못한 것이 아니다.
      else fail((e as Error).message, replay ? 'unknown' : 'editing')
    }
  }

  const field = fieldOf(phone)
  const branchFields = () => (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('wt.base')}</span>
          <input
            className="mono"
            value={query ?? base}
            disabled={locked || loading}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            placeholder={base || (refs ? t('wt.pickBase') : t('wt.loadingBase'))}
            onFocus={() => setQuery('')}
            onChange={(e) => setQuery(e.target.value)}
            style={field}
          />
        </label>
        {query !== undefined && !locked && (
          <div
            role="listbox"
            aria-label={t('wt.base')}
            style={{
              maxHeight: 176,
              overflowY: 'auto',
              borderRadius: 8,
              border: '1px solid var(--line2)',
              padding: 4,
            }}
          >
            {refs?.refs.length === 0 && (
              <div style={{ padding: 8, fontSize: 13, color: 'var(--muted)' }}>{t('wt.noBase')}</div>
            )}
            {refs?.refs.map((r) => (
              <button
                key={r}
                role="option"
                aria-selected={r === base}
                className="row mono"
                onClick={() => {
                  show(undefined)
                  choose(undefined)
                  setBase(r)
                  setQuery(undefined)
                }}
                style={{
                  display: 'block',
                  width: '100%',
                  minHeight: phone ? 44 : 30,
                  padding: '0 8px',
                  textAlign: 'left',
                  fontSize: 12.5,
                  overflowWrap: 'anywhere',
                  background: r === base ? 'var(--active)' : undefined,
                }}
              >
                {r}
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  )
  const creationOptions = () => (
    <>
      {policy && !query && base && (
        <fieldset disabled={locked || loading} className="wt-hooks">
          <legend>
            {t('wt.setupPolicy')} · {t(`hook.${policy}`)}
          </legend>
          {policy !== 'ask' && (
            <label>
              <input type="radio" name="setup" checked={!setup} onChange={() => choose(undefined)} />
              {t('wt.usePolicy')}
            </label>
          )}
          <label>
            <input type="radio" name="setup" checked={setup === 'skip'} onChange={() => choose('skip')} />
            {t('wt.skipSetup')}
          </label>
          {!phone && !p.remote ? (
            <>
              <button type="button" onClick={() => void review()}>
                {t('wt.checkSetup')}
              </button>
              {preview === null && <span role="alert">{t('wt.setupError')}</span>}
              {preview &&
                (preview.command ? (
                  <>
                    <pre dir="ltr">{preview.command}</pre>
                    <label>
                      <input
                        type="radio"
                        name="setup"
                        checked={typeof setup === 'object'}
                        onChange={() =>
                          choose({
                            decision: 'run',
                            revision: preview.revision,
                            approvedSetupHash: preview.approvedSetupHash,
                          })
                        }
                      />
                      {t('wt.runSetup')}
                    </label>
                  </>
                ) : (
                  <span>{t('wt.noSetup')}</span>
                ))}
            </>
          ) : (
            policy === 'ask' && <small>{t('wt.setupDesktop')}</small>
          )}
        </fieldset>
      )}
    </>
  )
  return (
    <Frame
      title={t('wt.new')}
      phone={phone}
      onClose={p.onClose}
      footer={
        <>
          <CloseButton phone={phone} onClose={p.onClose} />
          {phase === 'unknown' ? (
            <Button phone={phone} kind="primary" onClick={() => void send(true)}>
              {t('wt.check')}
            </Button>
          ) : (
            <Button phone={phone} kind="primary" disabled={locked || !ready} onClick={() => void send(false)}>
              {phase === 'sending'
                ? seconds >= SLOW_S
                  ? t('wt.creatingFor', { seconds })
                  : t('wt.creating')
                : t('wt.create')}
            </Button>
          )}
        </>
      }
    >
      <span style={{ fontSize: 13, color: 'var(--muted)' }}>{p.at.repoName}</span>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={fieldLabel}>{t('wt.name')}</span>
          <input
            autoFocus
            value={name}
            disabled={locked}
            maxLength={200}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            placeholder={t('wt.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && ready && !locked) void send(false)
            }}
            style={field}
          />
        </label>
        {trimmed !== '' && !isWorktreeName(trimmed) && (
          <span style={{ fontSize: 12, color: 'var(--redtext)' }}>{t('wt.badName')}</span>
        )}
      </div>
      {branchFields()}
      {creationOptions()}
      {error && (
        <span role="alert" style={{ fontSize: 13, lineHeight: 1.5, color: 'var(--redtext)' }}>
          {error}
        </span>
      )}
    </Frame>
  )
}
