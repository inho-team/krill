import type { Terminal } from '@xterm/xterm'

function wordPreview(term: Terminal) {
  const root = term.element!
  // 아직 보내지 않은 낱말을 커서 자리에 보인다. xterm의 조합 표시는 나중에 칸을 다시 읽어 보내므로 쓰지 않는다.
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

/** 한글 자모나 음절 하나. */
const HANGUL = /^[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]$/
const MODIFIERS = ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']

/**
 * iOS·iPadOS의 한글 자판은 조합 이벤트를 내지 않는다. keydown에 자모를 주고, 칸의 앞 글자를 지우고 고쳐 쓴다(ㅎ → 하 → 한).
 * xterm은 자모를 그대로 보내고 기본 동작을 막아 글자가 풀린다. 앞에서 친 영문·공백·엔터를 막아도 다음 낱말이 풀린다.
 * 그래서 iOS에서는 글자·공백·엔터·지우기를 모두 칸에 쓰게 두고, 칸이 바뀐 만큼 터미널로 옮긴다.
 * 한글 낱말은 끝날 때 한 번에 보내고, 그동안은 커서 자리에 보인다.
 */
export function composeJamo(term: Terminal): { finish(): void; dispose(): void } {
  const root = term.element!
  const box = term.textarea!
  /** 칸이 글을 맡고 있다(첫 글자부터 글자가 아닌 키나 초점이 떠날 때까지). */
  let writing = false
  let composing = false
  /** 칸에 있고 이미 보낸 글. 그 뒤가 아직 보내지 않은 낱말이다. */
  let said = ''
  const show = wordPreview(term)

  // iOS는 끝의 공백을 nbsp로 넣었다가 뒤에 글자가 오면 보통 공백으로 바꾼다.
  const text = () => box.value.replaceAll('\u00a0', ' ')
  const sync = (end: boolean) => {
    const next = text()
    // 이미 보낸 글을 고쳤으면 다른 곳까지 지운다.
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
    // 조합 이벤트를 내는 자판(일본어 등)도 칸에 쓰게 둔다. xterm과 나눠 맡으면 같은 글을 두 번 보낸다.
    if (e.isComposing || e.keyCode === 229) {
      begin()
      return false
    }
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey
    const letter = plain && [...e.key].length === 1
    if (letter) begin()
    if (!writing) return true
    // 막지 않으면 칸이 바뀌고 input이 온다.
    if (letter || (plain && ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Backspace' && box.value)))) return false
    finish()
    return true
  })

  // xterm은 입력 칸에서 듣는다. 바깥에서 먼저 받아 넘기지 않는다.
  const onCompose = (e: Event) => {
    e.stopPropagation()
    begin()
    composing = e.type !== 'compositionend'
    if (!composing) sync(true)
  }
  const onInput = (e: Event) => {
    e.stopPropagation()
    // 받아쓰기처럼 글쇠 없이 들어온 글.
    writing = true
    const { inputType, data } = e as InputEvent
    if (composing) show(text().slice(said.length))
    // 공백을 두 번 누르면 iOS가 앞 공백을 마침표로 바꾼다. 명령이 달라지므로 터미널에는 친 대로 공백을 둔다(글자 수는 같다).
    else if (inputType === 'insertReplacementText' && data === '.' && said.endsWith(' ')) said = text()
    else sync(false)
  }
  const listeners: [string, (e: Event) => void][] = [
    ['input', onInput],
    ['compositionstart', onCompose],
    ['compositionupdate', onCompose],
    ['compositionend', onCompose],
    // 낱말을 끝내지 않고 자판을 닫거나 붙여 넣어도 적은 글을 잃지 않는다.
    ['blur', finish],
    ['paste', finish],
    // xterm은 오른쪽 클릭에 칸의 글을 고른 글로 바꾼다. 지운 것으로 잘못 보지 않게 먼저 끝낸다.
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

// macOS 두벌식 WebKit은 keydown보다 먼저 자모를 넣고, 조합 이벤트 없이 마지막 음절을 교체한다.
// 첫 자모부터 낱말을 보류한다. 다른 문자와 일반 IME 조합은 기존 xterm 처리기로 보낸다.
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
