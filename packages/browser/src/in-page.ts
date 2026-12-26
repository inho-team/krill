import { randomUUID } from 'node:crypto'

// Functions that run in the page's isolated world with the element as `this`. They are sent as text, so they cannot use outside names.
// They are written as text so that the build does not insert helper functions.

/** Finds where to click. Coordinates are relative to the viewport of the document that holds the element. */
export const PROBE = `function (hit) {
  const el = this.nodeType === 1 ? this : this.parentElement
  if (!el || !el.isConnected) return { error: 'detached' }
  const style = getComputedStyle(el)
  if (style.visibility === 'hidden') return { error: 'hidden' }
  if (el.closest('[inert]')) return { error: 'disabled' }
  if (el.matches(':disabled') || el.closest('[aria-disabled="true"]')) return { error: 'disabled' }
  if (hit === 'click') {
    // Clicking would open an operating system menu or color picker on the user's screen.
    const label = el.closest('label')
    const on = (label && label.control) || el
    if (el.tagName === 'SELECT' && !el.multiple && el.size < 2) return { error: 'use', use: 'select' }
    if (on.tagName === 'INPUT' && on.type === 'color') return { error: 'use', use: 'fill' }
  }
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

/** Prepares for typing text. Fields that cannot be typed into, such as dates, get their value set directly. */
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
  if (el.getRootNode().activeElement !== el) return { error: 'focus' }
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

/** Whether the typed text went in. The value is not returned (it may be a password). */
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
  let el = this.nodeType === 1 ? this : this.parentElement
  if (!el || !el.isConnected) return { error: 'detached' }
  if (el.tagName === 'LABEL' && el.control) el = el.control
  if (el.matches(':disabled') || el.closest('[inert]')) return { error: 'disabled' }
  el.focus()
  // If it did not get the focus, keys would go to another element.
  const on = el.getRootNode().activeElement
  return on && (on === el || el.contains(on)) ? {} : { error: 'focus' }
}`

/** Whether the focus is on a dropdown. Arrow keys and Space would then open a menu on the user's screen. */
export const ON_DROPDOWN = `(() => {
  let el = document.activeElement
  for (;;) {
    let next = el && el.shadowRoot && el.shadowRoot.activeElement
    if (!next && el && el.tagName === 'IFRAME') try { next = el.contentDocument.activeElement } catch {}
    if (!next) break
    el = next
  }
  return !!el && el.tagName === 'SELECT' && !el.multiple && el.size < 2
})()`

export const IS_FILE = `function () {
  if (!this.isConnected) return { error: 'detached' }
  return this.tagName === 'INPUT' && this.type === 'file' ? { multiple: this.multiple } : { error: 'use', use: 'click' }
}`

/** Finds by CSS. Also looks inside open shadow DOM. */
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
 * Injected before every document runs. Keeps pages from opening print dialogs, dropdown menus and color or date pickers on the
 * user's screen, or changing the clipboard. The agent's page window is transparent, but operating system menus still show.
 * This is not meant to avoid detection and changes no other behavior.
 * It is off while the user is in control. The names of the on/off events are chosen on each run so that pages cannot know them.
 */
const GUARD_EVENT = `krill-${randomUUID()}`
export const guard = (on: boolean) => `(() => {
  let on = ${on}
  const guard = (w) => {
    w.addEventListener('${GUARD_EVENT}-on', () => { on = true })
    w.addEventListener('${GUARD_EVENT}-off', () => { on = false })
    const print = w.print
    w.print = () => { if (!on) print.call(w) }
    const exec = w.Document.prototype.execCommand
    w.Document.prototype.execCommand = function (name, ...rest) {
      return on && /^(copy|cut)$/i.test(String(name)) ? false : exec.call(this, name, ...rest)
    }
    for (const { prototype: p } of [w.HTMLInputElement, w.HTMLSelectElement]) {
      const show = p.showPicker
      if (show) p.showPicker = function () { if (!on) show.call(this) }
    }
    const dropdown = (el) => !!el && el.tagName === 'SELECT' && !el.multiple && el.size < 2
    const picker = (el) => !!el && el.tagName === 'INPUT' && /^(color|date|time|month|week|datetime-local)$/.test(el.type)
    const stop = (when) => (e) => { if (on && when(e.composedPath()[0], e)) e.preventDefault() }
    w.addEventListener('mousedown', stop(dropdown), true)
    w.addEventListener('click', stop(picker), true)
    w.addEventListener('keydown', stop((el, e) =>
      (dropdown(el) && /^( |ArrowUp|ArrowDown|F4)$/.test(e.key)) ||
      (picker(el) && (/^( |F4)$/.test(e.key) || (e.altKey && e.key === 'ArrowDown') || (el.type === 'color' && e.key === 'Enter')))), true)
    // The suggestion list is a separate window too. Detach it only while the field has the focus.
    w.addEventListener('focus', (e) => {
      const el = e.composedPath()[0]
      const list = el && el.tagName === 'INPUT' && el.getAttribute('list')
      if (!on || !list) return
      el.removeAttribute('list')
      el.addEventListener('blur', () => el.hasAttribute('list') || el.setAttribute('list', list), { once: true })
    }, true)
    // The opener fills an empty new window right away, so add the same guard before returning it.
    const open = w.open
    w.open = function (...a) {
      const made = open.apply(this, a)
      try { if (made) guard(made) } catch {}
      return made
    }
  }
  guard(window)
})()`

/** Turns the guard of open documents on and off. Runs in an isolated world so that the page cannot replace it. */
export const setGuard = (on: boolean) => `void window.dispatchEvent(new Event('${GUARD_EVENT}-${on ? 'on' : 'off'}'))`
