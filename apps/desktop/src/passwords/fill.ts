// Writes the chosen login into the fields. Only into visible, editable fields. Ported from orca's browser-password-field-fill.ts.
import { isFiller } from './fields.js'
import { parentOf, type Found } from './forms.js'

function isVisible(input: HTMLInputElement): boolean {
  if (getComputedStyle(input).visibility === 'hidden') return false
  let opacity = 1
  for (let n: Node | null = input; n; n = parentOf(n)) {
    if (!(n instanceof Element)) continue
    const s = getComputedStyle(n)
    if (s.display === 'none') return false
    opacity *= Number.isFinite(parseFloat(s.opacity)) ? parseFloat(s.opacity) : 1
  }
  return opacity >= 0.1
}
/** A field covered by something transparent or outside the screen would receive the password without the user knowing. */
function isOnTop(input: HTMLInputElement, r: DOMRect): boolean {
  const at = input.getRootNode()
  const hit = (at instanceof ShadowRoot ? at : document).elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
  return !!hit && (hit === input || [...(input.labels ?? [])].some((l) => l.contains(hit)))
}
function canFill(input: HTMLInputElement): boolean {
  if (!input.isConnected || input.disabled || input.readOnly) return false
  const r = input.getBoundingClientRect()
  return r.width >= 10 && r.height >= 10 && isVisible(input) && isOnTop(input, r)
}

function write(input: HTMLInputElement, value: string): void {
  input.focus()
  // React and Vue track only values set directly on the element. The prototype's setter must be used for them to notice the change.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

/** True if filled. wrote reports the values we wrote. */
export function fillForm(
  form: Found,
  target: HTMLInputElement,
  login: { username: string; password: string },
  wrote: (i: HTMLInputElement, value: string) => void,
): boolean {
  const { parsed } = form
  const user = parsed.username?.input
  const boxes = [parsed.password, parsed.newPassword, parsed.confirm].map((f) => f?.input)
  if (target !== user && !boxes.includes(target)) return false
  const box = boxes.includes(target) ? target : (boxes[0] ?? boxes[1])
  const put = (i: HTMLInputElement, value: string) => {
    write(i, value)
    wrote(i, value)
  }
  if (!box || (target === user && !canFill(box))) {
    // On a step that asks for the username first, the password field is missing or still hidden.
    if (!user || !login.username) return true
    if (!canFill(user)) return false
    put(user, login.username)
    return true
  }
  if (!canFill(box)) return false
  const same = user?.value.trim().toLowerCase() === login.username.trim().toLowerCase()
  if (user && login.username && !same) {
    if (canFill(user)) {
      put(user, login.username)
      // While the username was being written, the page's code may have hidden or changed the field.
      if (!canFill(box)) return false
    } else if (!isFiller(user.value)) return false // Do not write this password next to a different username that cannot be changed.
  }
  put(box, login.password)
  return true
}
