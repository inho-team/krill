import { randomUUID } from 'node:crypto'
import type { BrowserPick, DeviceInput } from '@pitter/protocol'
import type { Cdp } from './cdp.js'
import { parseKeys } from './keys.js'

/** Who controls the page now. remote: a user who controls it from a phone or another browser screen. */
export type Operator = 'agent' | 'user' | 'remote'

/** Input from a remote screen. Positions are page coordinates (px). cancel undoes the press in progress. */
export type PageInput =
  | { type: 'touch'; phase: 'begin' | 'move' | 'end' | 'cancel'; x: number; y: number }
  | { type: 'wheel'; x: number; y: number; dx: number; dy: number }
  | Extract<DeviceInput, { type: 'text' | 'key' }>

const KEYS: Record<Extract<DeviceInput, { type: 'key' }>['key'], string> = {
  enter: 'Enter',
  backspace: 'Backspace',
  escape: 'Escape',
  tab: 'Tab',
  arrowUp: 'ArrowUp',
  arrowDown: 'ArrowDown',
  arrowLeft: 'ArrowLeft',
  arrowRight: 'ArrowRight',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  pageUp: 'PageUp',
  pageDown: 'PageDown',
}

/** Sends remote input to CDP. CDP keeps the order in which it was sent, so it does not wait for replies (they are late when a dialog opens). */
export class RemoteInput {
  private touching = false

  constructor(private readonly cdp: Cdp) {}

  send(m: PageInput): void {
    switch (m.type) {
      case 'touch': {
        if ((m.phase === 'begin') === this.touching) return
        this.touching = m.phase === 'begin' || m.phase === 'move'
        const type = { begin: 'touchStart', move: 'touchMove', end: 'touchEnd', cancel: 'touchCancel' }[m.phase]
        return this.call('dispatchTouchEvent', { type, touchPoints: this.touching ? [{ x: m.x, y: m.y }] : [] })
      }
      case 'wheel':
        return this.call('dispatchMouseEvent', { type: 'mouseWheel', x: m.x, y: m.y, deltaX: m.dx, deltaY: m.dy })
      case 'text':
        return this.call('insertText', { text: m.text })
      case 'key': {
        const { text, ...key } = parseKeys(m.shift ? `Shift+${KEYS[m.key]}` : KEYS[m.key])
        this.call('dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...key, ...(text ? { text } : {}) })
        return this.call('dispatchKeyEvent', { type: 'keyUp', ...key })
      }
    }
  }

  release(): void {
    this.send({ type: 'touch', phase: 'cancel', x: 0, y: 0 })
  }

  private call(method: string, params: object): void {
    this.cdp.send(`Input.${method}`, params).catch(() => {})
  }
}

/** The world where the picker watch runs, which the page cannot see, and a name that can be called only inside it. */
export const PICK_WORLD = 'krill-pick'
export const PICK_CALL = `krill_${randomUUID().replaceAll('-', '')}`
const OPTIONS_MAX = 500

/**
 * Dropdowns and date or color pickers open as operating system windows and do not show on a remote screen (the guard of in-page keeps them from opening).
 * When one is pressed, reports what can be chosen.
 */
export const PICK_WATCH = `(() => {
  if (globalThis.pitterPicked !== undefined) return
  globalThis.pitterPicked = null
  const cut = (s) => String(s).replace(/\\s+/g, ' ').trim().slice(0, 200)
  window.addEventListener('click', (e) => {
    const el = e.composedPath()[0]
    const select = el instanceof HTMLOptionElement ? el.closest('select') : el
    if (!e.isTrusted || !select || select.matches?.(':disabled')) return
    let pick
    if (select instanceof HTMLSelectElement && !select.multiple && select.size < 2)
      pick = {
        kind: 'select',
        multiple: select.multiple,
        options: [...select.options].slice(0, ${OPTIONS_MAX}).map((o) => ({
          label: cut(o.label),
          ...(o.disabled || o.parentElement.disabled ? { disabled: true } : {}),
          ...(o.selected ? { selected: true } : {}),
        })),
      }
    else if (el instanceof HTMLInputElement && !el.readOnly && /^(color|date|time|month|week|datetime-local)$/.test(el.type))
      pick = {
        kind: 'input',
        input: el.type,
        value: el.value,
        ...(el.min ? { min: el.min } : {}),
        ...(el.max ? { max: el.max } : {}),
      }
    if (!pick) return
    globalThis.pitterPicked = select
    ${PICK_CALL}(JSON.stringify(pick))
  }, true)
})()`

/** Puts the chosen value into the element that the watch remembered. */
export const pickAnswer = (value: string | number[]) => `((value) => {
  const el = globalThis.pitterPicked
  if (!el || !el.isConnected || el.matches(':disabled')) return
  if (Array.isArray(value)) [...el.options].forEach((o, i) => { o.selected = value.includes(i) })
  else el.value = value
  for (const t of ['input', 'change']) el.dispatchEvent(new Event(t, { bubbles: true }))
})(${JSON.stringify(value)})`

/** Reads the text sent by the watch. Discards it if the shape is different. */
export function parsePick(payload: string): BrowserPick | undefined {
  try {
    const p = JSON.parse(payload) as BrowserPick
    return p?.kind === 'select' || p?.kind === 'input' ? p : undefined
  } catch {
    return undefined
  }
}
