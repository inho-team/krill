import { Terminal } from '@xterm/xterm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { installTerminalKeys } from '../src/terminal/terminal-keys.js'
import { composeJamo, composeMacJamo } from '../src/terminal/jamo-input.js'

// iPadOS 27 Safari에서 기록한 순서를 그대로 되풀이한다. 화면 자판은 keyCode 0, 하드웨어 자판은 글쇠 번호(71 등)를 준다.
let host: HTMLDivElement
let term: Terminal
let sent: string[]
let jamo: ReturnType<typeof composeJamo>

beforeEach(() => {
  // jsdom에는 없다. xterm이 화면 배율을 볼 때 쓴다.
  vi.stubGlobal('matchMedia', () => ({ matches: false, addListener() {}, removeListener() {} }))
  // xterm 6.1은 글자 폭을 캔버스로 잰다. jsdom의 입력 시험에는 고정폭 측정값을 준다.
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
/** 글쇠 하나. 기본 동작이 막히지 않았을 때만 칸을 고친다. del은 먼저 지우는 글자가 있는지. */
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
  // 받침이 다음 글자로 넘어간다: 한 + ㅏ → 하나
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
  // 칸을 비우거나 공백을 막으면 iOS가 다음 낱말을 조합하지 못한다(iPadOS 27에서 확인).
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
  // xterm이 영문을 막으면 이어지는 첫 한글 낱말이 풀린다(iOS 27에서 확인).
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
  // 뒤에 글자가 오면 iOS가 그 공백을 보통 공백으로 바꾼다.
  input('insertText', 'ㅎ', (v) => v.replace('\u00a0', ' ') + 'ㅎ')
  expect(view()).toBe('ㅎ')
  expect(all()).toBe('한 ')
})

test('two spaces stay two spaces', async () => {
  key('l', 'l', false)
  key(' ', ' ', false)
  // iOS는 공백을 두 번 누르면 앞 공백을 마침표로 바꾸고 공백을 넣는다(iOS 27에서 기록).
  input('insertReplacementText', '.', (v) => v.slice(0, -1) + '.')
  key(' ', ' ', false)
  key('a', 'a', false)
  backspace()
  expect(all()).toBe('l  a\x7f')
  // 손으로 친 마침표는 그대로 간다.
  key('.', '.', false)
  key(' ', ' ', false)
  expect(all()).toBe('l  a\x7f. ')
})

test('right click keeps what was typed', async () => {
  key('l', 'l', false)
  key(' ', ' ', false)
  han()
  // xterm은 오른쪽 클릭에 칸의 글을 고른 글로 바꾼다(붙여 넣기 메뉴용).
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
  // 자판이 닫히면 compositionend가 오지 않을 수 있다.
  ta.dispatchEvent(new FocusEvent('blur'))
  key('a', 'a', false)
  expect(all()).toBe('にa')
})

test('text that comes without its own key is sent once', async () => {
  key('l', 'l', false)
  // 밀어서 입력처럼 글쇠 번호 229와 함께 낱말이 들어온다.
  ev('keydown', { key: 'Unidentified', keyCode: 229 })
  input('insertText', 'hello', (v) => v + 'hello')
  await tick()
  expect(all()).toBe('lhello')
  jamo.finish()
  // 받아쓰기처럼 글쇠 없이 들어온다.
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
  // 맥 브라우저: keyCode 229와 진짜 조합 이벤트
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

  // WKWebView 두벌식은 칸을 먼저 고치고 keydown을 보낸다. 음절을 확정할 때 마지막 교체가 반복된다.
  function syllable(keys: string, values: string) {
    for (const [i, k] of [...keys].entries()) {
      input(i ? 'insertReplacementText' : 'insertText', values[i]!, (v) => (i ? v.slice(0, -1) : v) + values[i])
      ev('keydown', { key: k })
      ev('keyup', { key: k })
    }
    input('insertReplacementText', values.at(-1)!, (v) => v)
  }

  test.each([false, true])('두벌식 낱말을 Enter 앞에 한 번 보낸다 (shift=%s)', async (shiftKey) => {
    syllable('ㅎㅏㄴ', 'ㅎ하한')
    syllable('ㄱㅡㄹ', 'ㄱ그글')
    expect(view()).toBe('한글')
    expect(all()).toBe('')
    ev('keydown', { key: 'Enter', keyCode: 13, shiftKey })
    await tick()
    expect(all()).toBe(shiftKey ? '한글\x1b\r' : '한글\r')
  })

  test('삭제한 음절은 보내지 않고 공백과 초점 이동에서 각각 한 번 확정한다', async () => {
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

  test('일반 조합 이벤트는 xterm이 처리한다', checkComposition)
})
