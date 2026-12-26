import { isInlineImage } from '@pitter/protocol'

// Attachments with the same file name are still different. The position in the attachment array and the range in the text are tracked separately.
export type ImageMark = { start: number; end: number; file: number }
export type Prompt = { text: string; marks: ImageMark[] }

export function imageNumbers(files: File[]) {
  let number = 0
  return files.map((file) => (isInlineImage(file.name) ? ++number : 0))
}

// Tells a hand-typed [Image #1] from a reference created by an attachment. Only references outside the changed range are kept.
export function editPrompt(old: Prompt, text: string, caret?: number): Prompt {
  if (old.text === text) return old
  if (!old.marks.length) return { text, marks: [] }
  let left = 0,
    right = 0
  const limit = Math.min(old.text.length, text.length, caret ?? text.length)
  while (left < limit && old.text[left] === text[left]) left++
  while (
    right < Math.min(old.text.length - left, text.length - (caret ?? left)) &&
    old.text.at(-right - 1) === text.at(-right - 1)
  )
    right++
  const delta = text.length - old.text.length
  const marks = old.marks.flatMap((m) =>
    m.end <= left
      ? [m]
      : m.start >= old.text.length - right
        ? [{ ...m, start: m.start + delta, end: m.end + delta }]
        : [],
  )
  return { text, marks }
}

type Label = (n: number) => string
// Makes room for the image icon while keeping the input's line wrapping and selection.
const token = (label: string) => '[\u00a0\u00a0' + label.replaceAll(' ', '\u00a0') + '\u00a0\u00a0]'

export function insertImages(old: Prompt, start: number, end: number, numbers: number[], first: number, label: Label) {
  const before = old.text.slice(0, start),
    after = old.text.slice(end)
  const added: ImageMark[] = []
  let head = before
  for (let file = first; file < numbers.length; file++) {
    const number = numbers[file]
    if (!number) continue
    if (head && !/\s$/.test(head)) head += ' '
    const at = head.length
    head += token(label(number))
    added.push({ start: at, end: head.length, file })
  }
  if (!added.length) return
  if (!/^\s/.test(after)) head += ' '
  const shift = head.length - end
  const marks = [
    ...old.marks.filter((m) => m.end <= start),
    ...added,
    ...old.marks.filter((m) => m.start >= end).map((m) => ({ ...m, start: m.start + shift, end: m.end + shift })),
  ]
  return { prompt: { text: head + after, marks }, caret: head.length }
}

export function removeFile(old: Prompt, index: number, numbers: number[], label: Label): Prompt {
  if (!old.marks.length) return old
  let text = '',
    at = 0
  const marks: ImageMark[] = []
  for (const mark of old.marks) {
    text += old.text.slice(at, mark.start)
    at = mark.end
    if (mark.file === index) {
      if (old.text[at] === ' ') at++
      continue
    }
    const file = mark.file > index ? mark.file - 1 : mark.file
    const start = text.length
    text += token(label(numbers[file]!))
    marks.push({ start, end: text.length, file })
  }
  text += old.text.slice(at)
  return { text: text.trim() ? text : '', marks }
}

export function promptText(prompt: Prompt, numbers: number[], start = 0, end = prompt.text.length) {
  let text = '',
    at = start
  for (const mark of prompt.marks) {
    if (mark.start < start || mark.end > end) continue
    text += prompt.text.slice(at, mark.start)
    const number = numbers[mark.file]
    if (number) text += '[Image #' + number + ']'
    at = mark.end
  }
  return text + prompt.text.slice(at, end)
}
