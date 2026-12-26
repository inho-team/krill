import type { Terminal } from '@xterm/xterm'

function wordPreview(term: Terminal) {
  const root = term.element!
  // Shows the word not sent yet at the cursor. xterm's composition display is not used because it rereads the field and sends it later.
  const view = document.createElement('div')
  view.dataset.jamo = ''
  Object.assign(view.style, {
    position: 'absolute',
    zIndex: '1',
    whiteSpace: 'pre',
    pointerEvents: 'none',
    color: 'var(--text)',
    background: 'var(--bg)',
    textDecoration: 'underline',
  })
  const show = (word: string) => {
    view.textContent = word
    if (!word) return view.remove()
    const screen = root.querySelector<HTMLElement>('.xterm-screen')!
    const height = screen.clientHeight / term.rows
    const { cursorX, cursorY } = term.buffer.active
    Object.assign(view.style, {
      left: `${(Math.min(cursorX, term.cols - 1) * screen.clientWidth) / term.cols}px`,
      top: `${cursorY * height}px`,
      lineHeight: `${height}px`,
      fontFamily: term.options.fontFamily,
      fontSize: `${term.options.fontSize}px`,
    })
    if (!view.isConnected) screen.append(view)
  }

  return show
}

/** A single Hangul jamo or syllable. */
const HANGUL = /^[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]$/
const MODIFIERS = ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']

/**
 * The Korean keyboard on iOS and iPadOS sends no composition events. It gives jamo in keydown and deletes and rewrites the previous character in the field (ㅎ → 하 → 한).
 * xterm sends the jamo as is and blocks the default action, so the characters come apart. Blocking the preceding letters, spaces or Enter also breaks the next word.
 * So on iOS, characters, spaces, Enter and deletion are all written into the field, and what changed there is carried over to the terminal.
 * A Hangul word is sent at once when it ends; until then it is shown at the cursor.
 */
export function composeJamo(term: Terminal): { finish(): void; dispose(): void } {
  const root = term.element!
  const box = term.textarea!
  /** The field is holding text (from the first character until a non-character key or loss of focus). */
  let writing = false
  let composing = false
  /** Text in the field that was already sent. What follows is the word not sent yet. */
  let said = ''
  const show = wordPreview(term)

  // iOS inserts a trailing space as nbsp and turns it into a normal space when a character follows.
  const text = () => box.value.replaceAll('\u00a0', ' ')
  const sync = (end: boolean) => {
    const next = text()
    // If text already sent was edited, deletes back to where it differs.
    const a = [...said]
    const b = [...next]
    let same = 0
    while (same < a.length && a[same] === b[same]) same++
    const gone = a.length - same
    const word = b.slice(same).join('')
    const send = end || !HANGUL.test(b.at(-1) ?? ' ')
    show(send ? '' : word)
    said = send ? next : a.slice(0, same).join('')
    const out = '\x7f'.repeat(gone) + (send ? word.replace(/\r?\n/g, '\r') : '')
    if (out) term.input(out)
  }
  const finish = () => {
    if (!writing) return
    writing = false
    composing = false
    sync(true)
    box.value = ''
    said = ''
  }

  const begin = () => {
    if (writing) return
    box.value = ''
    writing = true
  }

  term.attachCustomKeyEventHandler((e) => {
    if (e.type === 'keyup' || MODIFIERS.includes(e.key)) return true
    // Keyboards that do send composition events (Japanese and others) also write into the field. Sharing the work with xterm would send the same text twice.
    if (e.isComposing || e.keyCode === 229) {
      begin()
      return false
    }
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey
    const letter = plain && [...e.key].length === 1
    if (letter) begin()
    if (!writing) return true
    // If not blocked, the field changes and input arrives.
    if (letter || (plain && ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Backspace' && box.value)))) return false
    finish()
    return true
  })

  // xterm listens on the input field. Catches it first outside and does not pass it on.
  const onCompose = (e: Event) => {
    e.stopPropagation()
    begin()
    composing = e.type !== 'compositionend'
    if (!composing) sync(true)
  }
  const onInput = (e: Event) => {
    e.stopPropagation()
    // Text that came in without key presses, as from dictation.
    writing = true
    const { inputType, data } = e as InputEvent
    if (composing) show(text().slice(said.length))
    // Two spaces make iOS turn the first into a period. That changes the command, so the terminal keeps the spaces as typed (the length is the same).
    else if (inputType === 'insertReplacementText' && data === '.' && said.endsWith(' ')) said = text()
    else sync(false)
  }
  const listeners: [string, (e: Event) => void][] = [
    ['input', onInput],
    ['compositionstart', onCompose],
    ['compositionupdate', onCompose],
    ['compositionend', onCompose],
    // Text typed is not lost even if the keyboard closes or something is pasted before the word ends.
    ['blur', finish],
    ['paste', finish],
    // On a right-click xterm replaces the field's text with the selection. Finishes first so this is not mistaken for a deletion.
    ['contextmenu', finish],
  ]
  for (const [type, on] of listeners) root.addEventListener(type, on, true)
  return {
    finish,
    dispose: () => {
      finish()
      for (const [type, on] of listeners) root.removeEventListener(type, on, true)
    },
  }
}

// With macOS two-set Korean, WebKit inserts the jamo before keydown and replaces the last syllable without composition events.
// Holds the word from the first jamo. Other characters and normal IME composition go to the existing xterm handler.
export function composeMacJamo(term: Terminal) {
  const box = term.textarea!
  const root = term.element!
  const show = wordPreview(term)
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  const jamo = /^[ㄱ-ㅣ]$/
  let start = -1
  let word = ''
  let composing = false
  const finish = () => {
    if (start < 0) return
    start = -1
    show('')
    const out = word
    word = ''
    box.value = ''
    if (out) term.input(out)
  }
  root.addEventListener(
    'compositionstart',
    (e) => {
      if (e.target !== box) return
      finish()
      composing = true
    },
    options,
  )
  root.addEventListener(
    'compositionend',
    () => {
      composing = false
    },
    options,
  )
  root.addEventListener(
    'input',
    (event) => {
      const e = event as InputEvent
      if (e.target !== box || composing || e.isComposing) return
      if (start < 0) {
        if (e.inputType !== 'insertText' || !jamo.test(e.data ?? '')) return
        start = Math.max(0, box.value.length - 1)
      }
      const next = box.value.slice(start)
      if (!/^[ㄱ-ㅣ가-힣]*$/.test(next)) {
        finish()
        return
      }
      e.stopPropagation()
      word = next
      show(word)
      if (!word) start = -1
    },
    options,
  )
  root.addEventListener(
    'keydown',
    (e) => {
      if (e.target !== box || start < 0 || MODIFIERS.includes(e.key)) return
      if (!e.ctrlKey && !e.altKey && !e.metaKey && (jamo.test(e.key) || e.key === 'Backspace')) {
        e.stopPropagation()
        return
      }
      finish()
    },
    options,
  )
  for (const type of ['blur', 'paste', 'contextmenu']) box.addEventListener(type, finish, options)
  return {
    finish,
    dispose() {
      listeners.abort()
      finish()
    },
  }
}
