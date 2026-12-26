import { useEffect, useLayoutEffect, useRef, type ChangeEvent, type KeyboardEvent, type RefObject } from 'react'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import type { useComposerDraft } from './Composer.js'
import { editPrompt, type Prompt } from './image-references.js'
import {
  applyMarkdownTextEdit,
  markdownKeyEdit,
  markdownReturnEdit,
  type MarkdownTextEdit,
} from './markdown-line-edits.js'
import { chatEnter } from './send-shortcut.js'

// 번호를 여러 곳에서 바꿔도 그 사이에 있는 첨부 그림의 참조는 그대로 둔다.
export function editMarkdownPrompt(prompt: Prompt, edit: MarkdownTextEdit): Prompt {
  if (!prompt.marks.length) return { text: applyMarkdownTextEdit(prompt.text, edit), marks: [] }
  let next = prompt
  for (const { from, to, text } of [...edit.changes].reverse()) {
    next = editPrompt(next, next.text.slice(0, from) + text + next.text.slice(to), from + text.length)
  }
  return next
}

type Draft = ReturnType<typeof useComposerDraft>
type Pending = number | { start: number; end: number }

// 브라우저가 실행 취소를 한 번에 처리하도록 바뀐 구간을 한 번에 교체한다.
export function insertEdit(field: HTMLTextAreaElement, edit: MarkdownTextEdit, next: string) {
  const doc = field.ownerDocument
  if (!doc.execCommand || doc.activeElement !== field) return false
  const from = edit.changes[0]!.from
  const to = edit.changes.at(-1)!.to
  const content = next.slice(from, next.length - (field.value.length - to))
  field.setSelectionRange(from, to)
  doc.execCommand('insertText', false, content)
  if (field.value !== next) return false
  field.setSelectionRange(edit.selection.start, edit.selection.end)
  return true
}

function keyboardEdit(
  e: KeyboardEvent<HTMLTextAreaElement>,
  shortcut: Parameters<typeof chatEnter>[1],
  pickerOpen: boolean,
  recalled: boolean,
) {
  const { key, currentTarget: field } = e
  if (key !== 'Enter' && key !== 'Tab' && key !== 'ArrowRight' && key !== 'ArrowDown') return null
  if (pickerOpen || field.readOnly || e.ctrlKey || e.metaKey || (e.altKey && key !== 'Enter')) return null
  if (key === 'ArrowDown' && recalled) return null
  const enter = chatEnter(e, shortcut)
  if (shortcut !== 'enter' && (enter === 'send' || enter === 'alternate')) return null
  return markdownKeyEdit(field.value, field.selectionStart, field.selectionEnd, key, e.shiftKey || enter === 'newline')
}

export function useMarkdownKeys(
  box: RefObject<HTMLTextAreaElement | null>,
  draft: Draft,
  pickerOpen: boolean,
  onInput: (() => void) | undefined,
) {
  const {
    settings: { chatSendShortcut: shortcut },
  } = usePitterSettings()
  const { prompt, setPrompt, setText } = draft
  const returnAt = useRef<number>(undefined)
  const lastEdit = useRef<string>(undefined)
  useEffect(() => {
    const field = box.current
    if (!field) return
    // WebKit은 한 번의 실행 취소로 자동 편집과 직전 타이핑을 연달아 지울 수 있다.
    // 자동 편집을 되돌린 요청 안에서만 두 번째 취소를 막는다.
    let timer: ReturnType<typeof setTimeout> | undefined
    const guard = (e: InputEvent) => {
      returnAt.current = e.inputType === 'insertLineBreak' ? field.selectionStart : undefined
      if (e.inputType !== 'historyUndo') return
      if (timer !== undefined) e.preventDefault()
      else if (lastEdit.current === field.value)
        timer = setTimeout(() => {
          timer = undefined
        }, 0)
    }
    field.addEventListener('beforeinput', guard)
    return () => {
      clearTimeout(timer)
      field.removeEventListener('beforeinput', guard)
    }
  }, [box])
  const pendingCaretRef = useRef<Pending>(undefined)
  useLayoutEffect(() => {
    if (lastEdit.current !== prompt.text) lastEdit.current = undefined
    const pos = pendingCaretRef.current
    if (pos === undefined) return
    pendingCaretRef.current = undefined
    box.current?.focus()
    if (typeof pos === 'number') box.current?.setSelectionRange(pos, pos)
    else box.current?.setSelectionRange(pos.start, pos.end)
  }, [box, prompt])
  function key(e: KeyboardEvent<HTMLTextAreaElement>) {
    const field = e.currentTarget
    const edit = keyboardEdit(e, shortcut, pickerOpen, !!prompt.recalled)
    if (!edit) return false
    e.preventDefault()
    const next = editMarkdownPrompt(prompt, edit)
    if (field.maxLength >= 0 && next.text.length > field.maxLength) return true
    if (!prompt.marks.length && insertEdit(field, edit, next.text)) {
      lastEdit.current = next.text
      return true
    }
    pendingCaretRef.current = edit.selection
    onInput?.()
    setPrompt(next)
    return true
  }
  function change(e: ChangeEvent<HTMLTextAreaElement>, compact: boolean) {
    const { value, selectionStart } = e.currentTarget
    const input = e.nativeEvent as InputEvent
    onInput?.()
    // 연속 개행 사이에는 같은 결과를 만드는 위치가 둘이다. 입력 전 위치를 우선하고,
    // beforeinput이 없으면 DOM의 커서 바로 앞에 삽입된 개행을 찾는다.
    const at = returnAt.current ?? (value[selectionStart - 1] === '\n' ? selectionStart - 1 : selectionStart)
    returnAt.current = undefined
    const line =
      compact && !pickerOpen && !input.isComposing && input.inputType === 'insertLineBreak'
        ? markdownReturnEdit(prompt.text, value, at)
        : null
    if (!line) return setText(value, selectionStart)
    // 화면 키보드도 번호마다 별도로 편집해야 중간에 있는 그림 참조가 남는다.
    const next = editMarkdownPrompt(prompt, line)
    if (e.currentTarget.maxLength >= 0 && next.text.length > e.currentTarget.maxLength)
      return setText(value, selectionStart)
    pendingCaretRef.current = line.selection
    setPrompt(next)
  }
  return { pendingCaretRef, key, change }
}
