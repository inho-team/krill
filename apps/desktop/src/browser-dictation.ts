import { spaceDictation } from '@pitter/protocol'

// Inserts dictated text into the focused field of a page. Ported from browser/dictation in orca (MIT) (source: packages/orca-client/NOTICE.md).

/** Number of characters read before and after in the focused field. */
const NEAR = 200
// Follows open shadow roots. Password fields are never chosen.
const FOCUSED = `(() => {
  let at = document.activeElement
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement
  // For an inner frame, returns its index.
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
  // At the start of a new paragraph, the previous paragraph's text does not count as text before.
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
// Text editors sometimes take beforeinput and insert by themselves. Then check whether the text really changed.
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

/** True if inserted, false if there is no focused field. The focused field remains even when pressing a button takes focus from the page. */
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
