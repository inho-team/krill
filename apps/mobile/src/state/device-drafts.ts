import { Directory, File, Paths } from 'expo-file-system'
import { useState } from 'react'
import { Drafts } from './drafts'

const file = new File(Paths.document, 'drafts.json')

export const drafts = new Drafts({
  read: () => (file.exists ? file.textSync() : undefined),
  write: (text) => file.writeSync(text),
  remove: () => {
    if (file.exists) file.delete()
  },
})

/** Connects one text field on screen to a draft. On a screen where key changes, change the React key too. */
export function useDraft(key: string): [string, (text: string) => void] {
  const [text, setText] = useState(() => drafts.get(key))
  return [
    text,
    (next) => {
      setText(next)
      drafts.set(key, next)
    },
  ]
}

/** An unsaved edit. base and version are from when the file was opened, so saving can tell whether it changed meanwhile. */
export type EditDraft = { base: string; version: string; text: string }

const edits = new Directory(Paths.document, 'edits')
/** Paths have characters that cannot be used, so the key becomes a short name. */
const nameOf = (key: string) => {
  let h = 5381
  for (let i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0
  return `${h.toString(16)}-${key.length}.json`
}

/** Keeps the edit of one file on the phone. Deleted when saved or discarded. */
export function editDraft(key: string) {
  const file = new File(edits, nameOf(key))
  return {
    /** Only checks whether an edit remains, without reading it. */
    exists: () => file.exists,
    read: (): EditDraft | undefined => {
      try {
        if (!file.exists) return undefined
        const v = JSON.parse(file.textSync()) as { key?: unknown } & Partial<EditDraft>
        const ok = v.key === key && [v.base, v.version, v.text].every((x) => typeof x === 'string')
        return ok ? { base: v.base!, version: v.version!, text: v.text! } : undefined
      } catch {
        // Treat a broken file as absent.
        return undefined
      }
    },
    write: (draft: EditDraft) => {
      try {
        if (!edits.exists) edits.create()
        file.writeSync(JSON.stringify({ key, ...draft }))
      } catch {
        // Even if it cannot be kept, the text on screen is unchanged.
      }
    },
    remove: () => {
      try {
        if (file.exists) file.delete()
      } catch {
        // It is overwritten next time.
      }
    },
  }
}
export const editKey = (host: string, worktree: string, path: string) => `${host}\n${worktree}\n${path}`
export const serverEditKey = (connectionId: string, path: string) => editKey('server', connectionId, path)
