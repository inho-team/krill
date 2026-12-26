import { DraftPreview, ComposerDetails } from './DraftPreview.js'
import { chatFontOf } from '../settings/appearance.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useMarkdownKeys } from './use-markdown-keys.js'
import { useSendShortcut } from './use-send-shortcut.js'
import { ImageMarks } from './ImageMarks.js'
import { editPrompt, imageNumbers, insertImages, removeFile, promptText, type Prompt } from './image-references.js'
import type { Gallery } from './image-gallery.js'
import { ReplyPreview } from './ReplyPreview.js'
import { replyTarget, replyText, type ReplyTarget } from './reply.js'
import { TERMINAL_ATTACHMENT_BYTES, type AgentItem } from '@pitter/protocol'
import { ImageViewer } from './ImageViewer.js'
import { lastNumber, nextImageName } from './image-notes.js'
import { useCommandPicker, type CommandSource } from './CommandPicker.js'
import { onEdge, recallPrompt } from './prompt-recall.js'
import { spaceDictation, type PromptSuggestion } from '@pitter/protocol'
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
  type ClipboardEvent,
} from 'react'
import { useI18n } from '../i18n/index.js'
import { ComposerActions } from './ComposerActions.js'
import { useDictation, type VoiceSource } from '../voice/use-dictation.js'
import { addFiles, Attachments, filesOf } from './Attachments.js'

function pickerHint(p: ComposerProps) {
  const commands = p.commands || p.builtins?.length
  if (p.people?.length) return commands ? 'agent.fullPlaceholder' : 'agent.skillPlaceholder'
  return commands ? 'agent.fileCommandPlaceholder' : 'agent.fileSkillPlaceholder'
}

export function appendQuote(draft: string, quote: string) {
  const current = draft.trimEnd()
  return current ? current + '\n\n' + quote : quote
}

/** Receives messages to announce from outside the input, and text that was being written elsewhere. */
export type ComposerHandle = {
  focus(): void
  quote(text: string): boolean
  reply(item: AgentItem): void
  view(gallery: Gallery): void
  take(note: string, text?: string): void
}

export type ComposerProps = CommandSource & {
  details?: string | undefined
  terminalDraft?: ReturnType<typeof useComposerDraft>
  onReveal?(id: string): void
  ref?: Ref<ComposerHandle>
  recallItems?: readonly AgentItem[] | undefined
  suggestion?: PromptSuggestion | undefined
  onDraftInput?(): void
  /** The engine name shown on screen (Claude Code and so on). */
  agentName: string
  working: boolean
  escapeStops?: boolean
  /** The session is being created, so nothing can be sent. */
  busy?: boolean
  contextPercent?: number
  terminalPermissions?: boolean
  fixedModel?: boolean
  modelLabel?: string
  effortLabel?: string
  effortShort?: string
  /** The menu above the model button (null when closed). */
  modelMenu: ReactNode
  onModelClick(): void
  /** The current permission. Absent while unknown or when it is the device default. */
  permission?: string
  /** The menu above the permission button (null when closed). */
  permissionMenu: ReactNode
  onPermissionClick(): void
  voice: VoiceSource
  /** Widens the touch area on narrow screens. */
  compact?: boolean
  /** true or undefined when sent. On false, the text and files stay as they are. */
  onSend(text: string, files: File[], queue: boolean): void | boolean | Promise<boolean>
  onStop(): void
  onSendHead?(): void
}

/** Keeps the text and attachments while the pane is alive, even after returning to the terminal. */
export function useComposerDraft() {
  const [reply, setReply] = useState<ReplyTarget>()
  const [prompt, setPrompt] = useState<Prompt & { recalled?: string | undefined }>({ text: '', marks: [] })
  const setText = useCallback((value: string | ((old: string) => string), caret?: number) => {
    setPrompt((old) => editPrompt(old, typeof value === 'string' ? value : value(old.text), caret))
  }, [])
  const [files, setFiles] = useState<File[]>([])
  return { reply, setReply, text: prompt.text, setText, prompt, setPrompt, files, setFiles }
}

/** The composer (01-design-mockup section 4.2). The send shortcut does not apply while committing Hangul composition. */
export function Composer(p: ComposerProps) {
  const { t } = useI18n()
  const local = useComposerDraft()
  const { reply, setReply, text, setText, prompt, setPrompt, files, setFiles } = p.terminalDraft ?? local
  const { settings } = usePitterSettings()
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

  const markdown = useMarkdownKeys(box, p.terminalDraft ?? local, !!commands.menu, p.onDraftInput)
  const { pendingCaretRef } = markdown

  const copySelection = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart: start, selectionEnd: end } = e.currentTarget
    if (!prompt.marks.some((m) => m.start >= start && m.end <= end)) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', promptText(prompt, numbers, start, end))
    if (e.type === 'cut' && !sending) {
      pendingCaretRef.current = start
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
    pendingCaretRef.current = added.caret
    setPrompt(added.prompt)
  }
  /** Dictated text goes in at the cursor, with a space so it does not join the neighboring words. */
  const insert = (said: string) => {
    const at = box.current?.selectionStart ?? text.length
    const end = box.current?.selectionEnd ?? at
    const [before, after] = [text.slice(0, at), text.slice(end)]
    const head = before + spaceDictation(before, said, after)
    setText(head + after)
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
  const hasDraft = !!text.trim() || files.length > 0
  const escape = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    if (view || p.modelMenu || p.permissionMenu || voice.setup || listening || sending) return
    if (!reply && !(p.escapeStops && p.working && !p.busy)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (reply) setReply(undefined)
    else p.onStop()
  }
  const ready = hasDraft && !p.busy && !sending
  const send = (queue: boolean) => {
    if (!ready) return
    setNote(undefined)
    const target = !files.length && /^\/\S/.test(text.trim()) ? undefined : reply
    const body = replyText(promptText(prompt, numbers).trim(), target, p.agentName)
    if (p.terminalDraft && body.length > 64000) {
      setNote(t('agent.quoteLimit'))
      return
    }
    const done = p.onSend(body, files, queue)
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
    // Large files take a while. Cleared only after everything is sent, so a failure can be sent again.
    setSending(true)
    void done.then((ok) => {
      if (!alive.current) return
      setSending(false)
      if (!ok) return
      clear()
    })
  }
  const removeReference = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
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
        back ? pos === m.end || (pos === m.end + 1 && text[m.end] === ' ') : e.key === 'Delete' && pos === m.start,
      )
      if (mark) {
        e.preventDefault()
        const end = mark.end + (text[mark.end] === ' ' ? 1 : 0)
        setText(text.slice(0, mark.start) + text.slice(end), mark.start)
        pendingCaretRef.current = mark.start
        return true
      }
    }
    return false
  }
  const controls = useSendShortcut(box, p, hasDraft, sending, send, !!commands.menu)
  const recall = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const field = e.currentTarget
    if (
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
      const next = recallPrompt(p.recallItems, prompt.recalled, text, back)
      if (!next) return
      e.preventDefault()
      commands.dismiss()
      p.onDraftInput?.()
      pendingCaretRef.current = next.text.length
      setPrompt({ text: next.text, marks: [], recalled: next.id })
      return
    }
  }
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
        <ComposerDetails details={p.details} />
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
        <DraftPreview text={text} />
        {suggestion && (
          <div className="prompt-suggestion" data-prompt-suggestion>
            <span aria-hidden="true">{suggestion.text}</span>
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('agent.acceptSuggestion', { text: suggestion.text })}
              onMouseDown={(e) => e.preventDefault()}
              onClick={accept}
            >
              Tab
            </button>
          </div>
        )}
        <div className="prompt-field">
          <textarea
            spellCheck={settings.nativeChatComposerSpellcheck}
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
                  ? t(pickerHint(p))
                  : t('agent.placeholder', { agent: p.agentName }))
            }
            onCopy={copySelection}
            onCut={copySelection}
            onPaste={(e) => {
              const pasted = filesOf(e.clipboardData)
              // Copying a table or text sometimes brings an image along. When there is text, the text is pasted.
              if (!pasted.length || e.clipboardData.getData('text/plain')) return
              e.preventDefault()
              attach(pasted)
            }}
            onChange={(e) => {
              markdown.change(e, !!p.compact)
              commands.update(e.currentTarget)
            }}
            onKeyDown={(e) => {
              // Enter during composition (Hangul and so on) commits the character (keyCode 229 is Safari's composing Enter).
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (removeReference(e)) return
              if (suggestion && e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault()
                accept()
                return
              }
              if (commands.key(e) || markdown.key(e)) return
              if (e.key === 'Escape') return escape(e)
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') return recall(e)
              controls.enter(e)
            }}
            style={{
              width: '100%',
              boxSizing: 'border-box',
              resize: 'none',
              // In browsers that do not know this property, the height stays at two lines as set by rows.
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
              ...chatFontOf(settings, !!p.compact),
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
            // Lets a file be picked again after it was removed.
            e.target.value = ''
          }}
        />
        <ComposerActions
          p={p}
          hasDraft={hasDraft}
          ready={ready}
          sending={sending}
          attach={() => picker.current?.click()}
          controls={controls}
          voice={voice}
          setNote={setNote}
        />
      </div>
    </div>
  )
}
