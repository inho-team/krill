import { File, Paths } from 'expo-file-system'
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
