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

/** 화면의 글 칸 하나를 쓰던 글에 잇는다. key가 바뀌는 화면은 React key도 바꾼다. */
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

/** 저장하지 않은 편집. base와 version은 파일을 연 때의 것이라 저장할 때 그 사이 바뀌었는지 안다. */
export type EditDraft = { base: string; version: string; text: string }

const edits = new Directory(Paths.document, 'edits')
/** 경로에 쓸 수 없는 글자가 있어 키를 짧은 이름으로 바꾼다. */
const nameOf = (key: string) => {
  let h = 5381
  for (let i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0
  return `${h.toString(16)}-${key.length}.json`
}

/** 파일 하나의 편집을 폰에 남긴다. 저장하거나 버리면 지운다. */
export function editDraft(key: string) {
  const file = new File(edits, nameOf(key))
  return {
    /** 읽지 않고 남은 편집이 있는지만 본다. */
    exists: () => file.exists,
    read: (): EditDraft | undefined => {
      try {
        if (!file.exists) return undefined
        const v = JSON.parse(file.textSync()) as { key?: unknown } & Partial<EditDraft>
        const ok = v.key === key && [v.base, v.version, v.text].every((x) => typeof x === 'string')
        return ok ? { base: v.base!, version: v.version!, text: v.text! } : undefined
      } catch {
        // 깨진 파일은 없는 것으로 본다.
        return undefined
      }
    },
    write: (draft: EditDraft) => {
      try {
        if (!edits.exists) edits.create()
        file.writeSync(JSON.stringify({ key, ...draft }))
      } catch {
        // 남기지 못해도 화면의 글은 그대로다.
      }
    },
    remove: () => {
      try {
        if (file.exists) file.delete()
      } catch {
        // 다음에 덮어쓴다.
      }
    },
  }
}
export const editKey = (host: string, worktree: string, path: string) => `${host}\n${worktree}\n${path}`
export const serverEditKey = (connectionId: string, path: string) => editKey('server', connectionId, path)
