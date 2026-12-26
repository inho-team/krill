import { Terminal } from '@xterm/xterm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { installTerminalKeys } from '../src/terminal/terminal-keys.js'
import { composeJamo, composeMacJamo } from '../src/terminal/jamo-input.js'

// Replays the exact order recorded in Safari on iPadOS 27. The on-screen keyboard gives keyCode 0; a hardware keyboard gives key numbers (71 and so on).
let host: HTMLDivElement
let term: Terminal
let sent: string[]
let jamo: ReturnType<typeof composeJamo>

beforeEach(() => {
  // Absent in jsdom. xterm uses it to read the screen scale.
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }))
  // xterm 6.1 measures character width with a canvas. The jsdom input tests get a fixed-width measurement.
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return { measureText: (text: string) => ({ width: text.length * 8 }) }
      }
    },
  )
  host = document.body.appendChild(document.createElement('div'))
  term = new Terminal({ allowProposedApi: false })
  term.open(host)
  sent = []
  term.onData((d) => d && sent.push(d))
  jamo = composeJamo(term)
})
afterEach(() => {
  jamo.dispose()
  term.dispose()
  host.remove()
  vi.unstubAllGlobals()
})

const all = () => sent.join('')
const view = () => host.querySelector('[data-jamo]')?.textContent
const ev = (type: string, init: KeyboardEventInit & { keyCode?: number; charCode?: number }) => {
  const e = new KeyboardEvent(type, { bubbles: true, cancelable: true, composed: true, ...init })
  Object.defineProperty(e, 'keyCode', { value: init.keyCode ?? 0 })
  Object.defineProperty(e, 'charCode', { value: init.charCode ?? 0 })
  Object.defineProperty(e, 'which', { value: init.keyCode ?? init.charCode ?? 0 })
  return term.textarea!.dispatchEvent(e)
}
const input = (inputType: string, data: string | null, change: (v: string) => string) => {
  const ta = term.textarea!
  if (
    !ta.dispatchEvent(
      new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true, composed: true }),
    )
  )
    return
  ta.value = change(ta.value)
  ta.dispatchEvent(new InputEvent('input', { inputType, data, bubbles: true, composed: true }))
}
/** One key press. Edits the field only if the default action was not blocked. del tells whether a character is deleted first. */
function key(k: string, text: string, del: boolean, keyCode = 0) {
  const go = ev('keydown', { key: k, keyCode }) && ev('keypress', { key: k, charCode: k.charCodeAt(0) })
  if (go) {
    if (del) input('deleteContentBackward', null, (v) => v.slice(0, -1))
    if (text) input('insertText', text, (v) => v + text)
  }
  ev('keyup', { key: k, keyCode })
}
function backspace(left?: string) {
  if (ev('keydown', { key: 'Backspace', keyCode: 8 })) {
    input('deleteContentBackward', null, (v) => v.slice(0, -1))
    if (left) input('insertText', left, (v) => v + left)
  }
  ev('keyup', { key: 'Backspace', keyCode: 8 })
}
const enter = () => {
  if (ev('keydown', { key: 'Enter', keyCode: 13 })) input('insertLineBreak', null, (v) => v + '\n')
  ev('keyup', { key: 'Enter', keyCode: 13 })
}
const han = (code = 0) => {
  key('ㅎ', 'ㅎ', false, code && 71)
  key('ㅏ', '하', true, code && 75)
  key('ㄴ', '한', true, code && 83)
}
const tick = () => new Promise((r) => setTimeout(r, 5))

test('hangul syllable is sent whole on enter', async () => {
  han()
  key('ㄱ', 'ㄱ', false)
  key('ㅡ', '그', true)
  key('ㄹ', '글', true)
  expect(all()).toBe('')
  expect(view()).toBe('한글')
  enter()
  await tick()
  expect(all()).toBe('한글\r')
  expect(view()).toBeUndefined()
})

test('hardware keyboard key codes work the same', async () => {
  han(1)
  // The final consonant moves to the next syllable: 한 + ㅏ → 하나
  key('ㅏ', '하나', true, 75)
  key(' ', ' ', false, 32)
  await tick()
  expect(all()).toBe('하나 ')
})

test('words after a space start clean', async () => {
  han()
  key(' ', ' ', false, 0)
  await tick()
  key('ㅇ', 'ㅇ', false)
  key('ㅏ', '아', true)
  enter()
  await tick()
  expect(all()).toBe('한 아\r')
})

test('backspace edits the pending syllable then reaches the terminal', async () => {
  key('ㅇ', 'ㅇ', false)
  key('ㅏ', '아', true)
  backspace('ㅇ')
  expect(view()).toBe('ㅇ')
  backspace()
  await tick()
  expect(all()).toBe('')
  expect(view()).toBeUndefined()
  backspace()
  await tick()
  expect(all()).toBe('\x7f')
})

test('text box keeps its text between words so the keyboard can go on', async () => {
  // Clearing the field or blocking the space keeps iOS from composing the next word (confirmed on iPadOS 27).
  han()
  key(' ', ' ', false)
  enter()
  key('a', 'a', false)
  expect(term.textarea!.value).toBe('한 \na')
  expect(all()).toBe('한 \ra')
  ev('keydown', { key: 'ArrowUp', keyCode: 38 })
  expect(term.textarea!.value).toBe('')
  expect(all()).toBe('한 \ra\x1b[A')
})

test('latin text stays in the box so the next hangul word composes', async () => {
  // If xterm blocks Latin letters, the first Hangul word that follows comes apart (confirmed on iOS 27).
  key('l', 'l', false)
  key('s', 's', false)
  expect(all()).toBe('ls')
  key(' ', ' ', false)
  han()
  enter()
  expect(term.textarea!.value).toBe('ls 한\n')
  expect(all()).toBe('ls 한\r')
})

test('trailing no-break space becomes a plain space once', async () => {
  han()
  input('insertText', '\u00a0', (v) => v + '\u00a0')
  expect(all()).toBe('한 ')
  // When a character follows, iOS turns that space into a normal space.
  input('insertText', 'ㅎ', (v) => v.replace('\u00a0', ' ') + 'ㅎ')
  expect(view()).toBe('ㅎ')
  expect(all()).toBe('한 ')
})

test('two spaces stay two spaces', async () => {
  key('l', 'l', false)
  key(' ', ' ', false)
  // On a double space iOS replaces the first space with a period and inserts a space (recorded on iOS 27).
  input('insertReplacementText', '.', (v) => v.slice(0, -1) + '.')
  key(' ', ' ', false)
  key('a', 'a', false)
  backspace()
  expect(all()).toBe('l  a\x7f')
  // A period typed by hand goes through as is.
  key('.', '.', false)
  key(' ', ' ', false)
  expect(all()).toBe('l  a\x7f. ')
})

test('right click keeps what was typed', async () => {
  key('l', 'l', false)
  key(' ', ' ', false)
  han()
  // On a right-click xterm replaces the field text with the selection (for the paste menu).
  term.textarea!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  expect(all()).toBe('l 한')
  key('x', 'x', false)
  expect(all()).toBe('l 한x')
})

test('composing keyboards after latin text send the word once', async () => {
  key('l', 'l', false)
  key(' ', ' ', false)
  const ta = term.textarea!
  const compose = (type: string, data = '') => ta.dispatchEvent(new CompositionEvent(type, { data, bubbles: true }))
  const step = (data: string) => {
    ev('keydown', { key: 'Process', keyCode: 229 })
    compose('compositionupdate', data)
    ta.value = `l ${data}`
    ta.dispatchEvent(
      new InputEvent('input', { inputType: 'insertCompositionText', data, isComposing: true, bubbles: true }),
    )
  }
  compose('compositionstart')
  step('に')
  step('にほ')
  await tick()
  expect(all()).toBe('l ')
  expect(view()).toBe('にほ')
  step('日本')
  compose('compositionend', '日本')
  await tick()
  expect(all()).toBe('l 日本')
})

test('typing goes on after a composition is cut off by blur', async () => {
  const ta = term.textarea!
  ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  ta.value = 'に'
  // If the keyboard closes, compositionend may not arrive.
  ta.dispatchEvent(new FocusEvent('blur'))
  key('a', 'a', false)
  expect(all()).toBe('にa')
})

test('text that comes without its own key is sent once', async () => {
  key('l', 'l', false)
  // As with swipe typing, a word arrives together with key number 229.
  ev('keydown', { key: 'Unidentified', keyCode: 229 })
  input('insertText', 'hello', (v) => v + 'hello')
  await tick()
  expect(all()).toBe('lhello')
  jamo.finish()
  // Arrives without key presses, as from dictation.
  input('insertText', 'again', (v) => v + 'again')
  await tick()
  expect(all()).toBe('lhelloagain')
})

test('backspace into sent text reaches the terminal', async () => {
  han()
  key(' ', ' ', false)
  backspace()
  expect(all()).toBe('한 \x7f')
  backspace('하')
  expect(all()).toBe('한 \x7f\x7f')
  enter()
  expect(all()).toBe('한 \x7f\x7f하\r')
})

test('finish and blur send the pending word once', async () => {
  han()
  jamo.finish()
  expect(all()).toBe('한')
  jamo.finish()
  han()
  term.textarea!.dispatchEvent(new FocusEvent('blur'))
  await tick()
  expect(all()).toBe('한한')
})

async function checkComposition() {
  key('a', 'a', false, 65)
  const ta = term.textarea!
  // Mac browsers: keyCode 229 with real composition events
  ev('keydown', { key: 'ㅎ', keyCode: 229 })
  ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  ta.value += '하'
  ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '하', bubbles: true }))
  ta.dispatchEvent(new InputEvent('input', { inputType: 'insertCompositionText', data: '하', isComposing: true }))
  await tick()
  ta.dispatchEvent(new CompositionEvent('compositionend', { data: '하', bubbles: true }))
  await tick()
  expect(all()).toBe('a하')
}
test('latin keys and real composition stay with xterm', checkComposition)

describe('macOS WebKit', () => {
  beforeEach(() => {
    jamo.dispose()
    jamo = composeMacJamo(term)
    installTerminalKeys(term, () => undefined)
  })

  // With two-set Korean, WKWebView edits the field first and then sends keydown. The last replacement repeats when a syllable is committed.
  function syllable(keys: string, values: string) {
    for (const [i, k] of [...keys].entries()) {
      input(i ? 'insertReplacementText' : 'insertText', values[i]!, (v) => (i ? v.slice(0, -1) : v) + values[i])
      ev('keydown', { key: k })
      ev('keyup', { key: k })
    }
    input('insertReplacementText', values.at(-1)!, (v) => v)
  }

  test.each([false, true])('sends a two-set Korean word once before Enter (shift=%s)', async (shiftKey) => {
    syllable('ㅎㅏㄴ', 'ㅎ하한')
    syllable('ㄱㅡㄹ', 'ㄱ그글')
    expect(view()).toBe('한글')
    expect(all()).toBe('')
    ev('keydown', { key: 'Enter', keyCode: 13, shiftKey })
    await tick()
    expect(all()).toBe(shiftKey ? '한글\x1b\r' : '한글\r')
  })

  test('does not send a deleted syllable, and commits once each on a space and on losing focus', async () => {
    syllable('ㅎㅏㄴ', 'ㅎ하한')
    backspace()
    syllable('ㄱㅡㄹ', 'ㄱ그글')
    key(' ', ' ', false, 32)
    syllable('ㅎㅏㄴ', 'ㅎ하한')
    term.textarea!.dispatchEvent(new FocusEvent('blur'))
    jamo.finish()
    await tick()
    expect(all()).toBe('글 한')
  })

  test('xterm handles ordinary composition events', checkComposition)
})
