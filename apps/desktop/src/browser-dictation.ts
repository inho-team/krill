import { spaceDictation } from '@pitter/protocol'

// 받아쓴 글을 페이지에서 고른 칸에 넣는다. orca(MIT)의 browser/dictation에서 옮겼다(출처: packages/orca-client/NOTICE.md).

/** 고른 칸의 앞뒤에서 읽는 글자 수. */
const NEAR = 200
// 열린 그늘(shadow root)까지 따라간다. 비밀번호 칸은 고르지 않는다.
const FOCUSED = `(() => {
  let at = document.activeElement
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement
  // 안쪽 프레임이면 몇 번째인지 준다.
  if (at?.tagName === 'IFRAME' || at?.tagName === 'FRAME')
    return Array.from({ length: window.length }, (_, i) => window[i]).indexOf(at.contentWindow)
  const typed = at instanceof HTMLTextAreaElement ||
    (at instanceof HTMLInputElement && ['text', 'search', 'url', 'tel', 'email'].includes(at.type))
  if (typed) return at.readOnly || at.disabled ? null : at
  return at instanceof HTMLElement && at.isContentEditable ? at : null
})()`
const READ = `(() => {
  const at = ${FOCUSED}
  if (!at || typeof at === 'number') return at
  if (!at.isContentEditable) {
    const start = at.selectionStart ?? at.value.length
    const end = at.selectionEnd ?? start
    return [at.value.slice(Math.max(0, start - ${NEAR}), start), at.value.slice(end, end + ${NEAR})]
  }
  const root = at.getRootNode()
  const picked = root.getSelection ? root.getSelection() : document.getSelection()
  if (!picked?.rangeCount) return ['', '']
  const caret = picked.getRangeAt(0)
  // 새 문단의 첫머리에서는 앞 문단의 글을 앞 글로 보지 않는다.
  const blockOf = (node) => {
    const block = (node instanceof Element ? node : node.parentElement)
      ?.closest('p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, div')
    return block && at.contains(block) ? block : at
  }
  const before = document.createRange()
  before.selectNodeContents(blockOf(caret.startContainer))
  before.setEnd(caret.startContainer, caret.startOffset)
  const after = document.createRange()
  after.selectNodeContents(blockOf(caret.endContainer))
  after.setStart(caret.endContainer, caret.endOffset)
  return [before.toString().slice(-${NEAR}), after.toString().slice(0, ${NEAR})]
})()`
// 글 편집기는 beforeinput을 받아 스스로 넣기도 한다. 그때는 글이 정말 바뀌었는지 본다.
const write = (text: string) => `(() => {
  const text = ${JSON.stringify(text)}
  const at = ${FOCUSED}
  if (!at || typeof at === 'number') return false
  if (at.isContentEditable) {
    const old = at.textContent
    const ask = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: text })
    if (!at.dispatchEvent(ask)) return new Promise((r) => setTimeout(() => r(at.textContent !== old), 50))
  }
  return document.execCommand('insertText', false, text)
})()`

type Frame = { readonly frames: Frame[]; executeJavaScript(code: string): Promise<unknown> }

/** 넣었으면 true. 고른 칸이 없으면 false다. 단추를 눌러 페이지가 초점을 잃어도 고른 칸은 남아 있다. */
export async function insertDictation(frame: Frame, said: string): Promise<boolean> {
  const near = await frame.executeJavaScript(READ).catch(() => null)
  if (typeof near === 'number') {
    const child = frame.frames[near]
    return child ? insertDictation(child, said) : false
  }
  if (!Array.isArray(near)) return false
  const [before, after] = near.map(String)
  return (await frame.executeJavaScript(write(spaceDictation(before ?? '', said, after ?? '')))) === true
}
