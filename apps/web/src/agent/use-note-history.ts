import { useRef, useState } from 'react'
import type { Note } from './image-notes.js'

export function useNoteHistory() {
  const [notes, putNotes] = useState<Note[]>([])
  const [canUndo, setCanUndo] = useState(false)
  const past = useRef<Note[][]>([])
  const future = useRef<Note[][]>([])
  const setNotes = (next: Note[]) => {
    past.current = [...past.current.slice(-49), notes]
    future.current = []
    setCanUndo(true)
    putNotes(next)
  }
  const restore = (redo = false) => {
    const from = redo ? future : past
    const to = redo ? past : future
    const snapshot = from.current.pop()
    if (!snapshot) return
    to.current.push(notes)
    setCanUndo(past.current.length > 0)
    putNotes(snapshot)
    return true
  }
  const reset = () => {
    past.current = []
    future.current = []
    setCanUndo(false)
  }
  return { notes, setNotes, canUndo, restore, reset }
}
