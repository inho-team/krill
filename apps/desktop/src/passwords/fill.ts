// 고른 로그인을 칸에 적는다. 보이고 고칠 수 있는 칸에만 적는다. orca의 browser-password-field-fill.ts에서 옮겼다.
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
/** 투명한 것이 덮고 있거나 화면 밖의 칸이면 사용자가 모르는 채로 비밀번호를 받는다. */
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
  // React와 Vue는 요소에 직접 넣은 값만 추적한다. 원형의 값 넣기를 써야 바뀐 것을 안다.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

/** 채웠으면 true. wrote는 우리가 적은 값을 알린다. */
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
    // 아이디를 먼저 묻는 단계에는 비밀번호 칸이 없거나 아직 숨어 있다.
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
      // 아이디를 적는 동안 페이지의 코드가 칸을 숨기거나 바꿨을 수 있다.
      if (!canFill(box)) return false
    } else if (!isFiller(user.value)) return false // 바꿀 수 없는 다른 아이디 옆에 이 비밀번호를 적지 않는다.
  }
  put(box, login.password)
  return true
}
