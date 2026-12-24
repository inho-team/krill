import { Markdown } from './Markdown.js'
import { chatFontOf } from '../settings/appearance.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import type { PermissionMode, PromptSuggestion } from '@pitter/protocol'
import { useDeferredValue, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react'
import { useI18n } from '../i18n/index.js'
import { ArrowUpIcon, ChevronDown, CloseIcon, MicIcon, PlusIcon, ShieldIcon } from '../theme/icons.js'
import { useDictation, type VoiceSource } from '../voice/use-dictation.js'
import { VoiceSetup } from '../voice/VoiceSetup.js'
import { addFiles, Attachments, filesOf } from './Attachments.js'
import { EngineMark } from './EngineMark.js'
import { isMode } from './PermissionMenu.js'

/** 입력창 밖에서 알릴 말과, 밖에서 쓰던 글을 받는다. */
export type ComposerHandle = { take(note: string, text?: string): void }

type Props = {
  suggestion?: PromptSuggestion | undefined
  ref?: Ref<ComposerHandle>
  details?: string | undefined
  agent: string
  /** 화면에 쓰는 엔진 이름(Claude Code 등). */
  agentName: string
  working: boolean
  /** 세션을 만드는 중이라 보낼 수 없다. */
  busy?: boolean
  contextPercent?: number
  fixedModel?: boolean
  modelLabel?: string
  effortLabel?: string
  /** 모델 버튼 위에 뜨는 메뉴(열려 있지 않으면 null). */
  modelMenu: ReactNode
  onModelClick(): void
  /** 지금 권한. 아직 모르거나 기기 기본값이면 없다. */
  permission?: string
  /** 방패 단추 위에 뜨는 메뉴(열려 있지 않으면 null). */
  permissionMenu: ReactNode
  onPermissionClick(): void
  voice: VoiceSource
  /** 좁은 화면이면 권한 이름을 줄인다. */
  compact?: boolean
  /** 보냈으면 true나 undefined. false면 쓰던 글과 파일을 그대로 둔다. */
  onSend(text: string, files: File[]): void | boolean | Promise<boolean>
  onStop(): void
}

/** 컴포저(01-design-mockup 4.2절). 설정한 키로 보내기, ⇧Enter 줄바꿈, 한글 조합 중 Enter는 무시한다. */
export function Composer(p: Props) {
  const { settings } = usePitterSettings()
  const { t } = useI18n()
  const [text, setText] = useState('')
  const draft = useDeferredValue(text)
  const preview =
    settings.nativeChatComposerMarkdown &&
    text &&
    draft.length <= 24000 &&
    /(?:^|\n)(?:#{1,6} |>|[-*+] |\d+\. )|\*[^*\n]+\*|__[^_]+__|~~[^~]+~~|`|\]\(/.test(draft)
  const [files, setFiles] = useState<File[]>([])
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<string>()
  const [dragging, setDragging] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  useImperativeHandle(
    p.ref,
    () => ({
      take: (said, more) => {
        setNote(said)
        if (more) setText((now) => (now.trim() ? `${now}\n${more}` : more))
      },
    }),
    [],
  )

  const attach = (more: File[]) => {
    if (!more.length || sending) return
    const r = addFiles(files, more, t)
    setFiles(r.files)
    setNote(r.error)
  }
  /** 받아쓴 글은 커서 자리에 넣는다. 앞뒤 낱말과 붙지 않게 한 칸 띄운다. */
  const insert = (said: string) => {
    const at = box.current?.selectionStart ?? text.length
    const end = box.current?.selectionEnd ?? at
    const [before, after] = [text.slice(0, at), text.slice(end)]
    const head = before + (before && !/\s$/.test(before) ? ' ' : '') + said
    setText(head + (after && !/^\s/.test(after) ? ' ' : '') + after)
    requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(head.length, head.length)
    })
  }
  const voice = useDictation(p.voice, insert, setNote)
  const activateVoice = (gesture: boolean) => {
    setNote(undefined)
    if (voice.setup) voice.dismissSetup()
    else if (voice.state === 'recording') void voice.finish()
    else if (voice.state === 'idle') void voice.start(gesture)
  }
  const listening = voice.state !== 'idle'

  const [accepted, accept] = useState<string>()
  const suggestion =
    !p.busy &&
    !p.working &&
    !sending &&
    !listening &&
    !text &&
    !files.length &&
    !dragging &&
    p.suggestion?.id !== accepted
      ? p.suggestion
      : undefined
  function insertSuggestion() {
    if (!suggestion || box.current?.value !== '') return
    accept(suggestion.id)
    setText(suggestion.text)
    box.current.focus()
  }
  const ready = (!!text.trim() || files.length > 0) && !p.busy && !sending
  const send = () => {
    if (!ready) return
    setNote(undefined)
    const done = p.onSend(text.trim(), files)
    if (done === false) return
    if (!(done instanceof Promise)) {
      setText('')
      setFiles([])
      return
    }
    // 큰 파일은 오래 걸린다. 실패하면 다시 보낼 수 있게 다 보낸 뒤에 비운다.
    setSending(true)
    void done.then((ok) => {
      if (!alive.current) return
      setSending(false)
      if (!ok) return
      setText('')
      setFiles([])
    })
  }
  const iconBtn = {
    width: 36,
    height: 36,
    flex: 'none',
    borderRadius: 10,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--text4)',
  } as const
  const shrink = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } as const
  return (
    <div style={{ padding: '4px 16px 16px', maxWidth: 768, width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
      <div
        data-composer
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(e) => {
          setDragging(false)
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          attach(filesOf(e.dataTransfer))
        }}
        style={{
          border: `1px solid ${dragging ? 'var(--accent)' : 'var(--line2)'}`,
          borderRadius: 14,
          padding: '12px 10px 10px 16px',
          background: 'var(--surface)',
          boxShadow: '0 1px 0 rgba(0,0,0,.08)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}
      >
        {settings.nativeChatComposerDetails && p.details && (
          <div
            data-chat-details
            title={p.details}
            style={{
              color: 'var(--muted)',
              fontSize: 12,
              whiteSpace: 'nowrap',
              textOverflow: 'ellipsis',
              overflow: 'hidden',
            }}
          >
            {p.details}
          </div>
        )}
        <Attachments
          files={files}
          busy={sending}
          onRemove={(i) => {
            setFiles(files.filter((_, n) => n !== i))
            setNote(undefined)
          }}
        />
        {preview && (
          <div
            role="region"
            aria-label={t('agent.draftPreview')}
            style={{
              overflow: 'auto',
              maxHeight: 'min(18vh,160px)',
              borderBottom: '1px solid var(--line)',
              paddingBottom: 6,
            }}
          >
            <Markdown text={draft} />
          </div>
        )}
        {suggestion && (
          <button
            type="button"
            data-prompt-suggestion
            tabIndex={-1}
            aria-label={t('agent.acceptSuggestion', { text: suggestion.text })}
            title={suggestion.text}
            onMouseDown={(e) => e.preventDefault()}
            onClick={insertSuggestion}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              minWidth: 0,
              textAlign: 'left',
              color: 'var(--muted)',
              padding: '6px 0',
            }}
          >
            <span style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>
              {suggestion.text}
            </span>
            <kbd style={{ padding: '1px 5px', fontSize: 11, borderRadius: 5, border: '1px solid var(--line4)' }}>
              Tab
            </kbd>
          </button>
        )}
        <textarea
          spellCheck={settings.nativeChatComposerSpellcheck}
          ref={box}
          rows={2}
          value={text}
          readOnly={sending}
          placeholder={dragging ? t('attach.drop') : t('agent.placeholder', { agent: p.agentName })}
          onPaste={(e) => {
            const pasted = filesOf(e.clipboardData)
            // 표나 글을 복사하면 그림이 함께 올 때가 있다. 글이 있으면 글을 붙인다.
            if (!pasted.length || e.clipboardData.getData('text/plain')) return
            e.preventDefault()
            attach(pasted)
          }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (
              suggestion &&
              (e.key === 'Tab' || e.key === 'ArrowRight') &&
              !e.metaKey &&
              !e.altKey &&
              !e.ctrlKey &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault()
              insertSuggestion()
              return
            }
            if (e.key !== 'Enter' || e.shiftKey) return
            if (settings.sendKey === 'modEnter' && !e.metaKey && !e.ctrlKey) return
            // 한글 등 조합 중의 Enter는 글자 확정이다(keyCode 229는 Safari 조합 Enter).
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            send()
          }}
          style={{
            resize: 'none',
            // 두 줄에서 시작해 글만큼 커지고, 창의 40%를 넘으면 안에서 스크롤한다.
            // 이 속성을 모르는 브라우저에서는 rows대로 두 줄에 머문다.
            fieldSizing: 'content',
            minHeight: '3em',
            maxHeight: '40vh',
            flex: 'none',
            display: 'block',
            padding: 0,
            margin: 0,
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'var(--text)',
            ...chatFontOf(settings, true),
            lineHeight: 1.5,
          }}
        />
        {listening && (
          <div role="status" style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.5, color: 'var(--muted)' }}>
            <span className={voice.state === 'recording' ? 'mic-live' : undefined} style={{ flex: 'none' }}>
              {t(
                `voice.${voice.state === 'recording' ? 'listening' : voice.state === 'starting' ? 'starting' : 'finishing'}`,
              )}
            </span>
            <span style={{ color: 'var(--text3)', maxHeight: 60, overflowY: 'auto' }}>{voice.heard}</span>
          </div>
        )}
        {(sending || note) && (
          <div
            role={note ? 'alert' : 'status'}
            style={{ fontSize: 12.5, lineHeight: 1.45, color: note ? 'var(--redtext)' : 'var(--muted)' }}
          >
            {note ?? t('attach.sending')}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            data-attach-input
            onChange={(e) => {
              attach(Array.from(e.target.files ?? []))
              // 같은 파일을 뺐다가 다시 고를 수 있게 한다.
              e.target.value = ''
            }}
          />
          <button
            aria-label={t('agent.attachFiles')}
            title={t('agent.attachFiles')}
            disabled={sending}
            onClick={() => picker.current?.click()}
            style={{ ...iconBtn, marginLeft: -8 }}
          >
            <PlusIcon size={18} />
          </button>
          <div style={{ position: 'relative' }} onMouseDown={(e) => e.stopPropagation()}>
            <button
              aria-label={t('agent.permissions')}
              title={`${t('agent.permissions')}${isMode(p.permission) ? `: ${t(`perm.${p.permission as PermissionMode}`)}` : ''}`}
              aria-expanded={p.permissionMenu !== null}
              onClick={p.onPermissionClick}
              style={{
                ...iconBtn,
                width: 'auto',
                minWidth: 36,
                padding: '0 9px',
                gap: 6,
                fontSize: 13,
                whiteSpace: 'nowrap',
                color: p.permission === 'full-access' ? 'var(--redtext)' : 'var(--text4)',
                background: p.permissionMenu ? 'var(--hover)' : 'transparent',
              }}
            >
              <ShieldIcon size={17} />
              {!p.compact && isMode(p.permission) && t(`perm.${p.permission}`)}
            </button>
            {p.permissionMenu}
          </div>
          <span style={{ flex: 1 }} />
          {/* 좁으면 단추 대신 모델 이름이 줄어든다. */}
          <div style={{ position: 'relative', minWidth: 34 }} onMouseDown={(e) => e.stopPropagation()}>
            <button
              disabled={p.fixedModel}
              aria-label={t('agent.model')}
              aria-expanded={p.modelMenu !== null}
              onClick={p.onModelClick}
              style={{
                height: 36,
                maxWidth: '100%',
                overflow: 'hidden',
                padding: '0 9px',
                borderRadius: 10,
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 13,
                whiteSpace: 'nowrap',
                background: p.modelMenu ? 'var(--hover)' : 'transparent',
              }}
            >
              <EngineMark agent={p.agent} size={16} />
              <span style={{ ...shrink, fontWeight: 600, color: 'var(--text)' }}>
                {p.modelLabel ?? t('agent.modelDefault')}
              </span>
              {p.effortLabel && (
                <span style={{ ...shrink, flexShrink: 20, color: 'var(--muted)' }}>{p.effortLabel}</span>
              )}
              {!p.fixedModel && <ChevronDown size={12} />}
            </button>
            {p.modelMenu}
          </div>
          {(!p.compact || p.contextPercent !== undefined) && <ContextRing percent={p.contextPercent} />}
          {listening && (
            <button
              aria-label={t('voice.cancel')}
              title={t('voice.cancel')}
              onClick={voice.cancel}
              style={{ ...iconBtn, color: 'var(--muted)' }}
            >
              <CloseIcon size={14} />
            </button>
          )}
          <div style={{ position: 'relative' }} onMouseDown={(e) => e.stopPropagation()}>
            <button
              aria-label={t(voice.state === 'recording' ? 'voice.stop' : 'agent.voice')}
              title={t(voice.state === 'recording' ? 'voice.stop' : 'agent.voice')}
              aria-pressed={listening}
              disabled={sending || voice.state === 'finishing'}
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.isPrimary) return
                e.currentTarget.setPointerCapture(e.pointerId)
                activateVoice(true)
              }}
              onPointerUp={(e) => {
                if (e.isPrimary && e.button === 0) voice.release()
              }}
              onPointerCancel={voice.cancel}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  if (!e.repeat) activateVoice(true)
                }
              }}
              onKeyUp={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  voice.release()
                }
              }}
              onClick={(e) => {
                if (e.detail === 0) activateVoice(false)
              }}
              style={{
                ...iconBtn,
                touchAction: 'none',
                color: listening ? '#1b1c1f' : 'var(--text4)',
                background: listening ? 'var(--accent)' : voice.setup ? 'var(--hover)' : 'transparent',
              }}
            >
              <MicIcon size={17} />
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
          {p.working && (
            <button
              aria-label={t('agent.stop', { agent: p.agentName })}
              title={t('agent.stopTitle')}
              onClick={p.onStop}
              style={{
                width: 36,
                height: 36,
                flex: 'none',
                marginLeft: 4,
                borderRadius: '50%',
                background: 'var(--hover)',
                border: '1px solid var(--line3)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span style={{ width: 12, height: 12, borderRadius: 2, background: 'var(--text)' }} />
            </button>
          )}
          {(!p.working || ready || sending) && (
            <button
              aria-label={t('agent.send')}
              title={t('agent.send')}
              onClick={send}
              disabled={!ready}
              style={{
                width: 36,
                height: 36,
                flex: 'none',
                marginLeft: 4,
                borderRadius: '50%',
                background: ready ? 'var(--accent)' : 'var(--hover)',
                color: ready ? '#1b1c1f' : 'var(--muted)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ArrowUpIcon size={16} stroke={2.4} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

/** 컨텍스트 링: 36 칸 안 20px 링. 값이 없으면 빈 칸만 둔다. */
function ContextRing({ percent }: { percent?: number }) {
  const { t } = useI18n()
  const r = 8
  const c = 2 * Math.PI * r
  const p = percent === undefined ? undefined : Math.max(0, Math.min(100, percent))
  return (
    <span
      title={p === undefined ? undefined : t('agent.context', { percent: Math.round(p) })}
      style={{ width: 36, height: 36, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
    >
      {p !== undefined && (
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
      )}
    </span>
  )
}
