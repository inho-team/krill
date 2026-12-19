// 페이지의 격리된 환경에서 요소를 `this`로 받아 도는 함수들. 글로 바꿔 보내므로 바깥 이름을 쓸 수 없다.
// 빌드가 도우미 함수를 끼워 넣지 않도록 글로 적어 둔다.

/** 누를 자리를 찾는다. 좌표는 요소가 속한 문서의 화면 기준이다. */
export const PROBE = `function (hit) {
  const el = this.nodeType === 1 ? this : this.parentElement
  if (!el || !el.isConnected) return { error: 'detached' }
  const style = getComputedStyle(el)
  if (style.visibility === 'hidden') return { error: 'hidden' }
  if (el.closest('[inert]')) return { error: 'disabled' }
  if (el.matches(':disabled') || el.closest('[aria-disabled="true"]')) return { error: 'disabled' }
  const all = [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
  if (!all.length) return { error: 'hidden' }
  const base = el.getBoundingClientRect()
  let by = ''
  for (const r of all) {
    const l = Math.max(0, r.left), t = Math.max(0, r.top)
    const x = (l + Math.min(innerWidth, r.right)) / 2, y = (t + Math.min(innerHeight, r.bottom)) / 2
    if (x <= 0 || y <= 0 || x >= innerWidth || y >= innerHeight) continue
    const at = { x: x - base.left, y: y - base.top, left: base.left, top: base.top }
    if (!hit) return at
    const top = el.getRootNode().elementFromPoint(x, y)
    const label = top && top.closest('label')
    if (top && (el.contains(top) || (label && label.control === el) || (el.shadowRoot && top === el))) return at
    if (top) by = top.tagName.toLowerCase() + (top.id ? '#' + top.id : '') + ' ' + (top.textContent || '').trim().slice(0, 40)
  }
  return by ? { error: 'covered', by } : { error: 'outside' }
}`

/** 글을 적을 준비를 한다. 날짜처럼 글로 적을 수 없는 칸은 값을 바로 넣는다. */
export const PREPARE_FILL = `function (text) {
  let el = this.nodeType === 1 ? this : this.parentElement
  if (!el || !el.isConnected) return { error: 'detached' }
  if (el.tagName === 'LABEL' && el.control) el = el.control
  if (el.matches(':disabled') || el.readOnly) return { error: 'disabled' }
  const type = el.tagName === 'INPUT' ? el.type : ''
  if (/^(checkbox|radio|button|submit|reset|image)$/.test(type)) return { error: 'use', use: 'click' }
  if (type === 'file') return { error: 'use', use: 'upload' }
  if (el.tagName === 'SELECT') return { error: 'use', use: 'select' }
  el.focus()
  if (/^(date|time|month|week|datetime-local|color|range)$/.test(type)) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text)
    if (text !== '' && el.value === '') return { error: 'value' }
    for (const t of ['input', 'change']) el.dispatchEvent(new Event(t, { bubbles: true }))
    return { done: true }
  }
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
    el.select()
    return { empty: el.value === '' }
  }
  if (el.isContentEditable) {
    const range = document.createRange()
    range.selectNodeContents(el)
    const s = getSelection()
    s.removeAllRanges()
    s.addRange(range)
    return { empty: el.textContent === '' }
  }
  return { error: 'use', use: 'click' }
}`

/** 적은 글이 들어갔는지. 값은 돌려주지 않는다(비밀번호일 수 있다). */
export const CHECK_FILL = `function (text) {
  let el = this.nodeType === 1 ? this : this.parentElement
  if (el && el.tagName === 'LABEL' && el.control) el = el.control
  if (!el || !el.isConnected || !('value' in el)) return 'ok'
  const same = (s) => s.replace(/\\r\\n?/g, '\\n')
  if (same(el.value) === same(text)) return 'ok'
  return el.value === '' ? 'empty' : 'differs'
}`

export const SELECT = `function (values) {
  const el = this.tagName === 'LABEL' && this.control ? this.control : this
  if (!el.isConnected) return { error: 'detached' }
  if (el.tagName !== 'SELECT') return { error: 'use', use: 'click' }
  if (el.matches(':disabled')) return { error: 'disabled' }
  const options = [...el.options]
  const name = (o) => o.label.replace(/\\s+/g, ' ').trim()
  const found = values.map((v) => options.find((o) => o.value === v) || options.find((o) => name(o) === v))
  if (found.some((o) => !o)) return { error: 'option', options: options.slice(0, 50).map(name) }
  if (!el.multiple && found.length > 1) return { error: 'single' }
  el.focus()
  for (const o of options) o.selected = found.includes(o)
  for (const t of ['input', 'change']) el.dispatchEvent(new Event(t, { bubbles: true }))
  return {}
}`

export const FOCUS = `function () {
  const el = this.nodeType === 1 ? this : this.parentElement
  if (!el || !el.isConnected) return { error: 'detached' }
  el.focus()
  return {}
}`

export const IS_FILE = `function () {
  if (!this.isConnected) return { error: 'detached' }
  return this.tagName === 'INPUT' && this.type === 'file' ? { multiple: this.multiple } : { error: 'use', use: 'click' }
}`

/** CSS로 찾는다. 열린 shadow DOM 안도 본다. */
export const QUERY = `(css) => {
  const out = []
  const visit = (root) => {
    out.push(...root.querySelectorAll(css))
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) visit(el.shadowRoot)
  }
  visit(document)
  return out.slice(0, 20)
}`

/**
 * 모든 문서가 실행되기 전에 넣는다. 사용자의 화면에 인쇄 창을 띄우거나 클립보드를 바꾸지 못하게 한다.
 * 탐지를 피하려는 것이 아니며 그 밖의 동작은 바꾸지 않는다.
 */
export const GUARD = `(() => {
  window.print = () => {}
  const exec = Document.prototype.execCommand
  Document.prototype.execCommand = function (name, ...rest) {
    return /^(copy|cut)$/i.test(String(name)) ? false : exec.call(this, name, ...rest)
  }
})()`
