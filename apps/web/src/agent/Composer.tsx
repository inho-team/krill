import { ImageMarks } from './ImageMarks.js'
import { editPrompt, imageNumbers, insertImages, removeFile, promptText, type Prompt } from './image-references.js'
import { ComposerToolbar } from './ComposerToolbar.js'
import { EngineMark } from './EngineMark.js'
import type { Gallery } from './image-gallery.js'
import { ReplyPreview } from './ReplyPreview.js'
import { replyTarget, replyText, type ReplyTarget } from './reply.js'
import { TERMINAL_ATTACHMENT_BYTES, type AgentItem } from '@pitter/protocol'
import { ImageViewer } from './ImageViewer.js'
import { lastNumber, nextImageName } from './image-notes.js'
import { useCommandPicker, type CommandSource } from './CommandPicker.js'
import { onEdge, recallPrompt } from './prompt-recall.js'
import type { PromptSuggestion } from '@pitter/protocol'
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type ClipboardEvent,
} from 'react'
import { useI18n } from '../i18n/index.js'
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
import { useDictation, type VoiceSource } from '../voice/use-dictation.js'
import { VoiceSetup } from '../voice/VoiceSetup.js'
import { addFiles, Attachments, filesOf } from './Attachments.js'

import { isMode } from './PermissionMenu.js'

export function appendQuote(draft: string, quote: string) {
  const current = draft.trimEnd()
  return current ? current + '\n\n' + quote : quote
}

/** 입력창 밖에서 알릴 말과, 밖에서 쓰던 글을 받는다. */
export type ComposerHandle = {
  focus(): void
  quote(text: string): boolean
  reply(item: AgentItem): void
  view(gallery: Gallery): void
  take(note: string, text?: string): void
}

type Props = CommandSource & {
  terminalDraft?: ReturnType<typeof useComposerDraft>
  onReveal?(id: string): void
  ref?: Ref<ComposerHandle>
  recallCommands?: readonly AgentItem[] | undefined
  recallItems?: readonly AgentItem[] | undefined
  suggestion?: PromptSuggestion | undefined
  onDraftInput?(): void
  /** 화면에 쓰는 엔진 이름(Claude Code 등). */
  agentName: string
  working: boolean
  /** 세션을 만드는 중이라 보낼 수 없다. */
  busy?: boolean
  contextPercent?: number
  terminalPermissions?: boolean
  fixedModel?: boolean
  modelLabel?: string
  effortLabel?: string
  effortShort?: string
  /** 모델 버튼 위에 뜨는 메뉴(열려 있지 않으면 null). */
  modelMenu: ReactNode
  onModelClick(): void
  /** 지금 권한. 아직 모르거나 기기 기본값이면 없다. */
  permission?: string
  /** 권한 단추 위에 뜨는 메뉴(열려 있지 않으면 null). */
  permissionMenu: ReactNode
  onPermissionClick(): void
  voice: VoiceSource
  /** 좁은 화면에서는 터치 영역을 넓힌다. */
  compact?: boolean
  /** 보냈으면 true나 undefined. false면 쓰던 글과 파일을 그대로 둔다. */
  onSend(text: string, files: File[]): void | boolean | Promise<boolean>
  onStop(): void
}

/** 터미널로 돌아가도 칸이 살아 있는 동안에는 글과 첨부를 보존한다. */
export function useComposerDraft() {
  const [reply, setReply] = useState<ReplyTarget>()
  const [prompt, setPrompt] = useState<Prompt & { recalled?: string | undefined }>({ text: '', marks: [] })
  const setText = useCallback((value: string | ((old: string) => string), caret?: number) => {
    setPrompt((old) => editPrompt(old, typeof value === 'string' ? value : value(old.text), caret))
  }, [])
  const [files, setFiles] = useState<File[]>([])
  return { reply, setReply, text: prompt.text, setText, prompt, setPrompt, files, setFiles }
}

/** 컴포저(01-design-mockup 4.2절). Enter 보내기, ⇧Enter 줄바꿈, 한글 조합 중 Enter는 무시한다. */
export function Composer(p: Props) {
  const { t } = useI18n()
  const local = useComposerDraft()
  const { reply, setReply, text, setText, prompt, setPrompt, files, setFiles } = p.terminalDraft ?? local
  const numbers = imageNumbers(files)
  const label = (n: number) => t('attach.number', { n })
  const maxBytes = p.terminalDraft ? TERMINAL_ATTACHMENT_BYTES : undefined
  const [view, setView] = useState<Gallery>()
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<string>()
  const [dragging, setDragging] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const commands = useCommandPicker(p, box, text, setText, !!p.busy || sending || !!prompt.recalled)
  const picker = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  useImperativeHandle(
    p.ref,
    () => ({
      focus: () => box.current?.focus(),
      quote: (quote) => {
        if (sending || !box.current) return false
        setText((now) => appendQuote(now, quote))
        box.current.focus()
        return true
      },
      reply: (item) => {
        setReply(replyTarget(item))
        box.current?.focus()
      },
      view: setView,
      take: (said, more) => {
        setNote(said)
        if (more) setText((now) => (now.trim() ? `${now}\n${more}` : more))
      },
    }),
    [setReply, setText, sending],
  )

  const pendingCaret = useRef<number>(undefined)
  useLayoutEffect(() => {
    const pos = pendingCaret.current
    if (pos === undefined) return
    pendingCaret.current = undefined
    box.current?.focus()
    box.current?.setSelectionRange(pos, pos)
  }, [prompt])

  const copySelection = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart: start, selectionEnd: end } = e.currentTarget
    if (!prompt.marks.some((m) => m.start >= start && m.end <= end)) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', promptText(prompt, numbers, start, end))
    if (e.type === 'cut' && !sending) {
      pendingCaret.current = start
      setText(text.slice(0, start) + text.slice(end), start)
      p.onDraftInput?.()
    }
  }
  const attach = (more: File[]) => {
    if (!more.length || sending) return
    const r = addFiles(files, more, t, maxBytes)
    setFiles(r.files)
    setNote(r.error)
    if (p.terminalDraft) return
    const field = box.current
    const added = insertImages(
      prompt,
      field?.selectionStart ?? text.length,
      field?.selectionEnd ?? text.length,
      imageNumbers(r.files),
      files.length,
      label,
    )
    if (!added) return
    p.onDraftInput?.()
    pendingCaret.current = added.caret
    setPrompt(added.prompt)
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
  const listening = voice.state !== 'idle'

  const [accepted, setAccepted] = useState<string>()
  const suggestion =
    !reply &&
    !p.working &&
    !p.busy &&
    !text &&
    !files.length &&
    !sending &&
    !dragging &&
    !listening &&
    p.suggestion?.id !== accepted
      ? p.suggestion
      : undefined
  const accept = () => {
    if (!suggestion) return
    p.onDraftInput?.()
    setAccepted(suggestion.id)
    setText(suggestion.text)
    box.current?.focus()
  }
  const ready = (!!text.trim() || files.length > 0) && !p.busy && !sending
  const send = () => {
    if (!ready) return
    setNote(undefined)
    const target = !files.length && /^\/\S/.test(text.trim()) ? undefined : reply
    const body = replyText(promptText(prompt, numbers).trim(), target, p.agentName)
    if (p.terminalDraft && body.length > 64000) {
      setNote(t('agent.quoteLimit'))
      return
    }
    const done = p.onSend(body, files)
    const clear = () => {
      setText('')
      setFiles([])
      setReply((now) => (now === target ? undefined : now))
    }
    if (done === false) return
    if (!(done instanceof Promise)) {
      clear()
      return
    }
    // 큰 파일은 오래 걸린다. 실패하면 다시 보낼 수 있게 다 보낸 뒤에 비운다.
    setSending(true)
    void done.then((ok) => {
      if (!alive.current) return
      setSending(false)
      if (!ok) return
      clear()
    })
  }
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
  return (
    <div style={{ padding: '8px 16px 16px', maxWidth: 768, width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
      <div
        data-composer
        data-desktop={p.compact ? undefined : true}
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
          position: 'relative',
          border: `1px solid ${dragging ? 'var(--accent)' : 'var(--chat-composer-line)'}`,
          borderRadius: 14,
          padding: p.compact ? '12px 10px 10px 16px' : 6,
          background: 'var(--chat-composer)',
          boxShadow: '0 1px 2px 0 rgb(0 0 0 / 5%)',
          display: 'flex',
          flexDirection: 'column',
          gap: p.compact ? 8 : 2,
        }}
      >
        {commands.menu}
        {reply && (
          <ReplyPreview
            reply={reply}
            agentName={p.agentName}
            onReveal={(id) => p.onReveal?.(id)}
            onCancel={() => {
              setReply(undefined)
              box.current?.focus()
            }}
          />
        )}
        {view && (
          <ImageViewer
            gallery={view}
            offset={lastNumber(text)}
            onClose={() => setView(undefined)}
            onSave={(blob, notes, name) => {
              if (sending || p.busy) return t('notes.busy')
              const copy = new File([blob], nextImageName(name, files), { type: 'image/png' })
              const result = addFiles(files, [copy], t, maxBytes)
              if (result.error) return result.error
              setFiles(result.files)
              setText((now) => (now.trim() ? now + '\n\n' + notes : notes))
              setNote(undefined)
              p.onDraftInput?.()
              requestAnimationFrame(() => box.current?.focus())
              return undefined
            }}
          />
        )}
        <Attachments
          onView={setView}
          mobile={!!p.compact}
          files={files}
          numbers={p.terminalDraft ? undefined : numbers}
          busy={sending}
          onRemove={(i) => {
            const kept = files.filter((_, n) => n !== i)
            setFiles(kept)
            setPrompt(removeFile(prompt, i, imageNumbers(kept), label))
            setNote(undefined)
          }}
        />
        {suggestion && (
          <div className="prompt-suggestion">
            <span aria-hidden="true">{suggestion.text}</span>
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('agent.acceptSuggestion')}
              onMouseDown={(e) => e.preventDefault()}
              onClick={accept}
            >
              Tab
            </button>
          </div>
        )}
        <div className="prompt-field">
          <textarea
            ref={box}
            {...commands.aria}
            onBlur={commands.dismiss}
            onSelect={(e) => {
              const field = e.currentTarget
              const a = field.selectionStart,
                b = field.selectionEnd
              const inside = (pos: number) => prompt.marks.find((m) => pos > m.start && pos < m.end)
              const left = inside(a),
                right = inside(b)
              if (left || right) field.setSelectionRange(left?.start ?? a, right?.end ?? b, field.selectionDirection)
              commands.update(field)
            }}
            onCompositionStart={commands.dismiss}
            onCompositionEnd={(e) => commands.update(e.currentTarget)}
            rows={2}
            maxLength={p.terminalDraft ? 64000 : undefined}
            aria-label={p.terminalDraft ? t('agent.placeholder', { agent: p.agentName }) : undefined}
            value={text}
            readOnly={sending}
            placeholder={
              suggestion?.text ??
              (dragging
                ? t('attach.drop')
                : p.files && (p.commands || (p.skills && (p.agent === 'claude' || p.agent === 'codex')))
                  ? t(p.commands || p.builtins?.length ? 'agent.fullPlaceholder' : 'agent.skillPlaceholder')
                  : t('agent.placeholder', { agent: p.agentName }))
            }
            onCopy={copySelection}
            onCut={copySelection}
            onPaste={(e) => {
              const pasted = filesOf(e.clipboardData)
              // 표나 글을 복사하면 그림이 함께 올 때가 있다. 글이 있으면 글을 붙인다.
              if (!pasted.length || e.clipboardData.getData('text/plain')) return
              e.preventDefault()
              attach(pasted)
            }}
            onChange={(e) => {
              p.onDraftInput?.()
              setText(e.target.value, e.target.selectionStart)
              commands.update(e.currentTarget)
            }}
            onKeyDown={(e) => {
              // 한글 등 조합 중의 Enter는 글자 확정이다(keyCode 229는 Safari 조합 Enter).
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              const field = e.currentTarget
              if (
                !sending &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey &&
                prompt.marks.length &&
                field.selectionStart === field.selectionEnd
              ) {
                const pos = field.selectionStart
                const back = e.key === 'Backspace'
                const mark = prompt.marks.find((m) =>
                  back
                    ? pos === m.end || (pos === m.end + 1 && text[m.end] === ' ')
                    : e.key === 'Delete' && pos === m.start,
                )
                if (mark) {
                  e.preventDefault()
                  const end = mark.end + (text[mark.end] === ' ' ? 1 : 0)
                  setText(text.slice(0, mark.start) + text.slice(end), mark.start)
                  pendingCaret.current = mark.start
                  return
                }
              }
              if (suggestion && e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                accept()
                return
              }
              if (commands.key(e)) return
              if (
                (e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
                !e.shiftKey &&
                !e.ctrlKey &&
                !e.altKey &&
                !e.metaKey &&
                !sending &&
                !p.busy &&
                !reply &&
                !files.length &&
                p.recallItems &&
                (!text || prompt.recalled)
              ) {
                const back = e.key === 'ArrowUp'
                if (!onEdge(field, back)) return
                const next = recallPrompt(p.recallItems, prompt.recalled, text, back, p.recallCommands)
                if (!next) return
                e.preventDefault()
                commands.dismiss()
                p.onDraftInput?.()
                pendingCaret.current = next.text.length
                setPrompt({ text: next.text, marks: [], recalled: next.id })
                return
              }
              if (e.key !== 'Enter' || e.shiftKey) return
              e.preventDefault()
              send()
            }}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              resize: 'none',
              // 이 속성을 모르는 브라우저에서는 rows대로 두 줄에 머문다.
              fieldSizing: text || p.compact ? 'content' : 'fixed',
              overflowY: text || p.compact ? 'auto' : 'hidden',
              minHeight: p.compact ? 42 : 48,
              maxHeight: p.compact ? '40vh' : undefined,
              flex: 'none',
              display: 'block',
              padding: p.compact ? 0 : '4px 8px',
              margin: 0,
              border: 'none',
              outline: 'none',
              background: 'transparent',
              color: 'var(--chat-strong, var(--text))',
              fontSize: p.compact ? 14 : 13,
              lineHeight: p.compact ? 1.5 : '20px',
              fontFamily: 'inherit',
            }}
          />
          {!!prompt.marks.length && <ImageMarks box={box} numbers={numbers} prompt={prompt} />}
        </div>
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
              onClick={() => picker.current?.click()}
              style={{ ...iconBtn, marginLeft: p.compact ? -8 : 0 }}
            >
              <Plus size={16} />
            </button>
          }
          permission={
            (!p.terminalDraft || p.terminalPermissions) && (
              <div
                style={{ position: p.terminalDraft ? 'static' : 'relative' }}
                onMouseDown={(e) => e.stopPropagation()}
              >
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
          }
          model={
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
          }
          context={
            p.contextPercent !== undefined && <ContextRing percent={p.contextPercent} size={p.compact ? size : 28} />
          }
          voice={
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
          }
          primary={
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
          }
        />
      </div>
    </div>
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
