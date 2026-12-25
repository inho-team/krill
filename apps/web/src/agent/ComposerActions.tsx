import { ComposerToolbar } from './ComposerToolbar.js'
import { EngineMark } from './EngineMark.js'
import { useI18n } from '../i18n/index.js'
import { VoiceSetup } from '../voice/VoiceSetup.js'
import { isMode } from './PermissionMenu.js'
import {
  ArrowUp,
  ChevronDown,
  FilePenLine,
  Hand,
  Mic,
  Plus,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Square,
  X as CloseIcon,
} from 'lucide-react'
import type { useDictation } from '../voice/use-dictation.js'
import type { ComposerProps } from './Composer.js'

type Props = {
  p: ComposerProps
  sending: boolean
  ready: boolean
  attach: () => void
  send: () => void
  voice: ReturnType<typeof useDictation>
  setNote: (note: string | undefined) => void
}
export function ComposerActions({ p, sending, ready, attach, send, voice, setNote }: Props) {
  const { t } = useI18n()
  const listening = voice.state !== 'idle'
  const mode = isMode(p.permission) ? p.permission : undefined
  const PermissionIcon = mode
    ? { ask: Hand, 'accept-edits': FilePenLine, auto: ShieldCheck, 'full-access': ShieldAlert }[mode]
    : Settings2
  const permissionLabel = mode ? [t('agent.permissions'), t(`perm.${mode}`)].join(' ') : t('agent.permissions')
  const modelLabel = p.modelLabel ?? t('agent.modelDefault')
  const size = p.compact ? 36 : 32
  const iconBtn = {
    width: size,
    height: size,
    flex: 'none',
    borderRadius: 8,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--chat-faint)',
  } as const
  const shrink = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } as const
  const permissionAction = () =>
    (!p.terminalDraft || p.terminalPermissions) && (
      <div style={{ position: p.terminalDraft ? 'static' : 'relative' }} onMouseDown={(e) => e.stopPropagation()}>
        <button
          disabled={!!p.terminalDraft && p.busy}
          aria-label={permissionLabel}
          title={permissionLabel}
          aria-expanded={p.permissionMenu !== null}
          onClick={p.onPermissionClick}
          style={{
            ...iconBtn,
            width: p.compact ? size : 28,
            height: p.compact ? size : 28,
            background: p.permissionMenu ? 'var(--hover)' : 'transparent',
          }}
        >
          <PermissionIcon size={14} />
        </button>
        {p.permissionMenu}
      </div>
    )
  const modelAction = () => (
    <div
      style={{
        position: p.terminalDraft ? 'static' : 'relative',
        minWidth: p.compact ? 34 : 0,
        marginRight: p.compact ? 4 : 0,
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        disabled={p.fixedModel || (!!p.terminalDraft && p.busy)}
        aria-label={[t('agent.model'), modelLabel, p.effortLabel].filter(Boolean).join(' ')}
        title={[modelLabel, p.effortLabel].filter(Boolean).join(' ')}
        aria-expanded={p.modelMenu !== null}
        onClick={p.onModelClick}
        style={{
          height: p.compact ? size : 24,
          position: 'relative',
          maxWidth: '100%',
          overflow: 'hidden',
          padding: '0 6px',
          borderRadius: 8,
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          fontSize: 12,
          fontWeight: 500,
          lineHeight: '16px',
          whiteSpace: 'nowrap',
          color: 'var(--chat-faint)',
          background: p.modelMenu ? 'var(--hover)' : 'transparent',
        }}
      >
        <span data-model-label>
          <span style={{ ...shrink, color: 'var(--text2)' }}>{modelLabel}</span>
          {p.effortLabel && <span style={{ ...shrink, flexShrink: 20 }}>{p.effortShort ?? p.effortLabel}</span>}
          {!p.fixedModel && <ChevronDown size={12} style={{ flex: 'none' }} />}
        </span>
        <span data-model-icon aria-hidden="true">
          <EngineMark agent={p.agent} size={14} />
        </span>
      </button>
      {p.modelMenu}
    </div>
  )
  const voiceAction = () => (
    <>
      {listening && (
        <button
          data-mic
          aria-label={t('voice.cancel')}
          title={t('voice.cancel')}
          onClick={voice.cancel}
          style={{ ...iconBtn, color: 'var(--muted)' }}
        >
          <CloseIcon size={14} />
        </button>
      )}
      <div data-mic style={{ position: 'relative' }} onMouseDown={(e) => e.stopPropagation()}>
        <button
          aria-label={t(voice.state === 'recording' ? 'voice.stop' : 'agent.voice')}
          title={t(voice.state === 'recording' ? 'voice.stop' : 'agent.voice')}
          aria-pressed={listening}
          disabled={sending || voice.state === 'starting' || voice.state === 'finishing'}
          onClick={() => {
            setNote(undefined)
            if (voice.setup) voice.setSetup(undefined)
            else if (voice.state === 'recording') void voice.finish()
            else void voice.start()
          }}
          style={{
            ...iconBtn,
            color: listening ? '#1b1c1f' : 'var(--chat-faint)',
            background: listening ? 'var(--accent)' : voice.setup ? 'var(--hover)' : 'transparent',
          }}
        >
          <Mic size={16} />
        </button>
        {voice.setup && (
          <VoiceSetup
            speech={p.voice.speech}
            hostId={p.voice.hostId}
            lang={voice.lang}
            setup={voice.setup}
            onChange={voice.setSetup}
            onError={setNote}
            onDismiss={voice.dismissSetup}
          />
        )}
      </div>
    </>
  )
  const primaryAction = () => (
    <>
      {p.working && (
        <button
          aria-label={t('agent.stop', { agent: p.agentName })}
          title={t('agent.stopTitle')}
          onClick={p.onStop}
          style={{
            width: size,
            height: size,
            flex: 'none',
            marginLeft: p.compact ? 4 : 10,
            borderRadius: '50%',
            background: 'var(--hover)',
            border: '1px solid var(--line3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Square size={14} fill="currentColor" />
        </button>
      )}
      {(!p.working || ready || sending) && (
        <button
          aria-label={t('agent.send')}
          title={t('agent.send')}
          onClick={send}
          disabled={!ready}
          style={{
            width: size,
            height: size,
            flex: 'none',
            marginLeft: p.compact ? 4 : 10,
            borderRadius: '50%',
            background: ready ? 'var(--chat-primary)' : 'color-mix(in srgb,var(--text) 12%, transparent)',
            color: ready ? 'var(--chat-primary-text)' : 'var(--chat-muted)',
            opacity: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <ArrowUp size={16} />
        </button>
      )}
    </>
  )
  return (
    <ComposerToolbar
      mobile={!!p.compact}
      recording={listening}
      voiceOpen={!!voice.setup}
      permissionOpen={!!p.permissionMenu}
      twoActions={p.working && (ready || sending)}
      attach={
        <button
          aria-label={t('agent.attachFiles')}
          title={t('agent.attachFiles')}
          disabled={sending}
          onClick={attach}
          style={{ ...iconBtn, marginLeft: p.compact ? -8 : 0 }}
        >
          <Plus size={16} />
        </button>
      }
      permission={permissionAction()}
      model={modelAction()}
      context={
        p.contextPercent !== undefined && <ContextRing percent={p.contextPercent} size={p.compact ? size : 28} />
      }
      voice={voiceAction()}
      primary={primaryAction()}
    />
  )
}
/** 컨텍스트 링: 사용량이 있을 때만 20px 링을 그린다. */
function ContextRing({ percent, size }: { percent: number; size: number }) {
  const { t } = useI18n()
  const r = 8
  const c = 2 * Math.PI * r
  const p = Math.max(0, Math.min(100, percent))
  return (
    <span
      data-context-ring
      title={t('agent.context', { percent: Math.round(p) })}
      style={{
        width: size,
        height: size,
        flex: 'none',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <svg width={20} height={20} viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r={r} fill="none" stroke="var(--line3)" strokeWidth="2.5" />
        <circle
          cx="10"
          cy="10"
          r={r}
          fill="none"
          stroke={p >= 80 ? '#F2685E' : 'var(--accent)'}
          strokeWidth="2.5"
          strokeDasharray={`${(c * p) / 100} ${c}`}
          transform="rotate(-90 10 10)"
          strokeLinecap="round"
        />
      </svg>
    </span>
  )
}
