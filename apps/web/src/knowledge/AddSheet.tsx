import { KNOWLEDGE_FILE_MAX, KNOWLEDGE_PASTE_MAX, KnowledgeUrl, type KnowledgeSourceAdd } from '@pitter/protocol'
import { useRef, useState } from 'react'
import type { PitterClient } from '../api/client.js'
import { useI18n } from '../i18n/index.js'
import { input } from '../team/DialogFrame.js'
import { CancelButton, Problem, Sheet } from './Sheet.js'
import { errorText, useAction } from './text.js'

const FILES = ['.pdf', '.csv', '.txt', '.md', '.markdown']

/** Files that were not added, and why. */
export type AddNote = { name: string; why: string }
export type Adding = { at: number; total: number } | undefined

/** Uploads and adds files one by one. All at once would exceed what the server can hold temporarily. */
export function useAddFiles(client: PitterClient) {
  const { t } = useI18n()
  const [adding, setAdding] = useState<Adding>()
  const [notes, setNotes] = useState<AddNote[]>([])
  const one = async (topicId: string, file: File): Promise<string | undefined> => {
    if (!FILES.some((ext) => file.name.toLowerCase().endsWith(ext))) return t('knowledge.add.badType')
    if (file.size > KNOWLEDGE_FILE_MAX) return t('knowledge.reason.too_big')
    if (!file.size) return t('knowledge.add.emptyFile')
    try {
      const { id } = await client.holdFile(file)
      const { duplicate } = await client.knowledge.add(topicId, { kind: 'file', file: id })
      return duplicate ? t('knowledge.add.duplicate') : undefined
    } catch (e) {
      return errorText(t, e)
    }
  }
  const add = async (topicId: string, files: File[]) => {
    if (adding || !files.length) return
    setNotes([])
    for (const [i, file] of files.entries()) {
      setAdding({ at: i + 1, total: files.length })
      const why = await one(topicId, file)
      if (why) setNotes((n) => [...n, { name: file.name, why }])
    }
    setAdding(undefined)
  }
  return { adding, notes, add, clear: () => setNotes([]) }
}

export function AddSheet(p: {
  client: PitterClient
  topicId: string
  /** Another file is being uploaded. */
  busy: boolean
  onFiles(files: File[]): void
  onClose(): void
}) {
  const { t } = useI18n()
  const picker = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [same, setSame] = useState<string>()
  const { busy, error, run } = useAction()
  const add = (q: KnowledgeSourceAdd) => {
    setSame(undefined)
    void run(async () => {
      const { source, duplicate } = await p.client.knowledge.add(p.topicId, q)
      if (duplicate) setSame(source.title)
      else p.onClose()
    })
  }
  const urlOk = KnowledgeUrl.safeParse(url).success
  const long = text.length > KNOWLEDGE_PASTE_MAX
  return (
    <Sheet
      title={t('knowledge.add')}
      onClose={p.onClose}
      footer={<CancelButton label={t('add.close')} onClick={p.onClose} />}
    >
      <section className="kn-way">
        <h3>{t('knowledge.add.file')}</h3>
        <p className="kn-note">{t('knowledge.add.fileHint')}</p>
        <button type="button" data-first className="kn-btn" disabled={p.busy} onClick={() => picker.current?.click()}>
          {t('knowledge.add.pick')}
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          accept={FILES.join(',')}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            if (!files.length) return
            p.onFiles(files)
            p.onClose()
          }}
        />
      </section>
      <form
        className="kn-way"
        onSubmit={(e) => {
          e.preventDefault()
          if (urlOk && !busy) add({ kind: 'web', url: url.trim() })
        }}
      >
        <label className="kn-field">
          <span>{t('knowledge.add.web')}</span>
          <input
            type="url"
            inputMode="url"
            style={input}
            value={url}
            placeholder="https://"
            spellCheck={false}
            onChange={(e) => setUrl(e.target.value)}
          />
          <small>{t('knowledge.add.webHint')}</small>
        </label>
        <button className="kn-btn" disabled={!urlOk || busy}>
          {t('knowledge.add.webGo')}
        </button>
      </form>
      <form
        className="kn-way"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim() && !long && !busy)
            add({ kind: 'paste', text, ...(title.trim() ? { title: title.trim() } : {}) })
        }}
      >
        <label className="kn-field">
          <span>{t('knowledge.add.paste')}</span>
          <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
          <small className={long ? 'kn-bad' : undefined}>
            {t(long ? 'knowledge.add.pasteLong' : 'knowledge.add.pasteHint')}
          </small>
        </label>
        <label className="kn-field">
          <span>{t('knowledge.add.title')}</span>
          <input style={input} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <button className="kn-btn" disabled={!text.trim() || long || busy}>
          {t('knowledge.add.pasteGo')}
        </button>
      </form>
      {same && (
        <p role="status" className="kn-warn">
          {t('knowledge.add.same', { title: same })}
        </p>
      )}
      <Problem>{error}</Problem>
    </Sheet>
  )
}
