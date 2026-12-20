import type { Terminal } from '@xterm/xterm'

/** iPhone·iPad. iPad Safari는 맥으로 소개하므로 터치가 되는 맥을 iPad로 본다. */
export function isIOS(nav: { userAgent: string; maxTouchPoints: number } = navigator): boolean {
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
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
  /** 칸에 있고 이미 보낸 글. 그 뒤가 아직 보내지 않은 낱말이다. */
  let said = ''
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
    sync(true)
    box.value = ''
    said = ''
  }

  term.attachCustomKeyEventHandler((e) => {
    if (e.type === 'keyup' || e.isComposing || e.keyCode === 229 || MODIFIERS.includes(e.key)) return true
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey
    const letter = plain && [...e.key].length === 1
    if (letter && !writing) {
      box.value = ''
      writing = true
    }
    if (!writing) return true
    // 막지 않으면 칸이 바뀌고 input이 온다.
    if (letter || (plain && ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Backspace' && box.value)))) return false
    finish()
    return true
  })

  // xterm은 입력 칸에서 듣는다. 칸이 글을 맡은 동안의 입력은 바깥에서 먼저 받아 넘기지 않는다.
  const onInput = (e: Event) => {
    if (!writing) return
    e.stopPropagation()
    const { inputType, data } = e as InputEvent
    // 공백을 두 번 누르면 iOS가 앞 공백을 마침표로 바꾼다. 명령이 달라지므로 터미널에는 친 대로 공백을 둔다(글자 수는 같다).
    if (inputType === 'insertReplacementText' && data === '.' && said.endsWith(' ')) said = text()
    else sync(false)
  }
  // 낱말을 끝내지 않고 자판을 닫거나 붙여 넣어도 적은 글을 잃지 않는다.
  root.addEventListener('input', onInput, true)
  root.addEventListener('blur', finish, true)
  root.addEventListener('paste', finish, true)
  return {
    finish,
    dispose: () => {
      finish()
      root.removeEventListener('input', onInput, true)
      root.removeEventListener('blur', finish, true)
      root.removeEventListener('paste', finish, true)
    },
  }
}
