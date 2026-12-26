import type { ConnectionPrompt, HostKey, HostKeyQuestion } from '@pitter/protocol'
import { useState } from 'react'
import type { SshAsk } from '../api/connection-tools.js'
import { usePitter, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { useCoarsePointer } from '../mobile/layout.js'
import { DialogFrame } from '../team/DialogFrame.js'
import { Button, fieldOf } from '../worktree/Frame.js'
import { UI_FONT } from '../theme/fonts.js'
import { ConnectionDialog } from './ConnectionDialog.js'
import './connections.css'
import { useReturnFocus } from './use-return-focus.js'

/** The connection dialogs. Kept outside the screens so typed text survives a change of screen width. */
export function ConnectionsRoot({ store }: { store: PitterStore }) {
  const ask = usePitter(store, (s) => s.ssh.ask)
  const form = usePitter(store, (s) => s.ssh.form)
  const [seen, setSeen] = useState<{ ask: SshAsk | undefined; n: number }>({ ask, n: 0 })
  // When the prompt changes, the answer typed for the previous one is not kept.
  if (seen.ask !== ask) setSeen({ ask, n: seen.n + 1 })
  if (!form && !ask) return null
  return (
    <div className="kr" style={{ color: 'var(--text)', fontFamily: UI_FONT }}>
      {form && <ConnectionDialog key={form.id ?? ''} store={store} id={form.id} />}
      {ask?.kind === 'host_key' && <HostKeyDialog key={seen.n} store={store} question={ask.question} />}
      {ask?.kind === 'prompt' && <PromptDialog key={seen.n} store={store} prompt={ask.prompt} />}
      {ask?.kind === 'failed' && <FailedDialog key={seen.n} store={store} ask={ask} />}
    </div>
  )
}

const useConnection = (store: PitterStore, id: string) =>
  usePitter(store, (s) => s.ssh.connections.find((c) => c.id === id))

function Key({ label, of }: { label: string; of: HostKey }) {
  return (
    <div className="cn-key">
      <span className="cn-label">
        {label} · {of.algorithm}
      </span>
      <code className="mono">{of.fingerprint}</code>
    </div>
  )
}

/** A server seen for the first time, or one whose key changed. Cancel is the default so it is not accepted unknowingly. */
function HostKeyDialog({ store, question }: { store: PitterStore; question: HostKeyQuestion }) {
  const { t } = useI18n()
  const c = useConnection(store, question.connectionId)
  useReturnFocus()
  const changed = question.kind === 'changed'
  const no = () => store.answerSsh(null)
  return (
    <DialogFrame
      title={t(changed ? 'ssh.key.changed' : 'ssh.key.first')}
      maxWidth={520}
      zIndex={45}
      onClose={no}
      footer={
        <>
          <Button phone={false} autoFocus onClick={no}>
            {t('add.cancel')}
          </Button>
          <Button phone={false} kind={changed ? 'danger' : 'primary'} onClick={() => store.answerSsh([])}>
            {t(changed ? 'ssh.key.replace' : 'ssh.key.trust')}
          </Button>
        </>
      }
    >
      <div className="cn-form">
        <strong className="cn-name">{c ? `${c.name} · ${c.host}:${c.port}` : ''}</strong>
        <span>{t(changed ? 'ssh.key.changedBody' : 'ssh.key.firstBody')}</span>
        {changed && <Key label={t('ssh.key.previous')} of={question.previous} />}
        <Key label={t(changed ? 'ssh.key.now' : 'ssh.key.fingerprint')} of={question.seen} />
      </div>
    </DialogFrame>
  )
}

/** Passwords, private key passphrases and questions from the server. Answers are not saved. */
function PromptDialog({ store, prompt }: { store: PitterStore; prompt: ConnectionPrompt }) {
  const { t } = useI18n()
  const field = fieldOf(useCoarsePointer())
  const c = useConnection(store, prompt.connectionId)
  const [answers, setAnswers] = useState(() => prompt.prompts.map(() => ''))
  useReturnFocus()
  const send = () => store.answerSsh(answers)
  const label = (text: string) => (prompt.kind === 'server' ? text : t(`ssh.${prompt.kind}`))
  return (
    <DialogFrame
      title={t('ssh.prompt.title', { name: c?.name ?? '' })}
      maxWidth={440}
      zIndex={45}
      onClose={() => store.answerSsh(null)}
      footer={
        <>
          <Button phone={false} onClick={() => store.answerSsh(null)}>
            {t('add.cancel')}
          </Button>
          <Button phone={false} kind="primary" onClick={send}>
            {t('ssh.prompt.send')}
          </Button>
        </>
      }
    >
      <form
        className="cn-form"
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
      >
        <span className="cn-hint">{t(prompt.kind === 'server' ? 'ssh.prompt.server' : 'ssh.prompt.notSaved')}</span>
        {prompt.prompts.map((q, i) => (
          <label key={i} className="cn-field">
            <span className="cn-label" style={{ whiteSpace: 'pre-wrap' }}>
              {label(q.prompt)}
            </span>
            <input
              type={q.echo ? 'text' : 'password'}
              value={answers[i]}
              maxLength={1024}
              autoFocus={i === 0}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => {
                const { value } = e.target
                setAnswers((all) => all.map((x, n) => (n === i ? value : x)))
              }}
              style={field}
            />
          </label>
        ))}
        <button type="submit" hidden />
      </form>
    </DialogFrame>
  )
}

function FailedDialog({ store, ask }: { store: PitterStore; ask: Extract<SshAsk, { kind: 'failed' }> }) {
  const { t } = useI18n()
  const c = useConnection(store, ask.connectionId)
  useReturnFocus()
  const no = () => store.answerSsh(null)
  return (
    <DialogFrame
      title={t('ssh.failed.title', { name: c?.name ?? '' })}
      maxWidth={440}
      zIndex={45}
      onClose={no}
      footer={
        <>
          <Button phone={false} onClick={no}>
            {t('term.dismiss')}
          </Button>
          <Button
            phone={false}
            onClick={() => {
              no()
              store.editConnection({ id: ask.connectionId })
            }}
          >
            {t('ssh.edit')}
          </Button>
          <Button phone={false} kind="primary" autoFocus onClick={() => store.answerSsh([])}>
            {t('ssh.retry')}
          </Button>
        </>
      }
    >
      <div className="cn-form" role="alert">
        {t(`ssh.failed.${ask.failure}`)}
      </div>
    </DialogFrame>
  )
}
