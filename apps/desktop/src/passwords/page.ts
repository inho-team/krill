// 내 탭의 페이지에서 로그인 칸을 살핀다. 페이지와 섞이지 않는 곳에서 돌고, main이 시키기 전에는 아무것도 하지 않는다.
// orca의 preload/browser/passwords/browser-password-{detector,submit-tracker,focus-tracker}.ts에서 옮겨 줄여 썼다.
import type { IpcRenderer } from 'electron'
import { fillForm } from './fill.js'
import {
  createScanner,
  createTokens,
  fieldsOf,
  inputOf,
  isShown,
  parentOf,
  rootOf,
  type DomField,
  type Found,
  type Root,
} from './forms.js'
import {
  PASSWORD_FILL,
  PASSWORD_SAYS,
  PASSWORD_WATCH,
  type Fill,
  type Says,
  type Typed,
  type Watch,
} from './messages.js'

const TYPED_MS = 300
const CHECK_MS = 500
/** 끝없이 늘어나는 페이지에서 문서 전체를 다시 훑는 간격. */
const FULL_WALK_MS = 5000
const MAX_ADDED = 200
/** 단추를 누르면 submit도 함께 온다. 이 안의 같은 값은 한 번으로 본다. */
const SAME_GESTURE_MS = 1000
/** 화면 밖의 칸을 고르면 스스로 굴러온다. 그동안은 자리를 다시 알린다. */
const SCROLL_GRACE_MS = 250
const SUBMITS = 'button, input[type="submit"], input[type="button"], input[type="image"], [role="button"]'
const SUBMIT_WORDS =
  /sign.?in|log.?in|continue|next|submit|sign.?up|register|create|save|update|change|로그인|가입|계속|다음|확인|저장|변경/i

export function watchPasswords(ipc: Pick<IpcRenderer, 'on' | 'send'>): void {
  let fill: ((f: Fill) => void) | undefined
  ipc.on(PASSWORD_WATCH, (_e, w: Watch) => void (fill ??= start((m) => ipc.send(PASSWORD_SAYS, m), w)))
  ipc.on(PASSWORD_FILL, (_e, f: Fill) => fill?.(f))
}

function start(say: (m: Says) => void, { forms: reportForms }: Watch): (f: Fill) => void {
  // 페이지의 코드도 칸에 값을 넣을 수 있다. 사용자가 적었거나 우리가 채운 것만 믿는다.
  const values = new WeakMap<HTMLInputElement, string>()
  const scanner = createScanner((i) => values.get(i) ?? '')
  const names = createTokens<HTMLInputElement>()
  let filling = false

  const valueOf = (f: DomField | null) => (f && values.get(f.input)) || null
  const typedIn = (f: Found): Typed => ({
    ...scanner.summary(f),
    username: valueOf(f.parsed.username),
    password: valueOf(f.parsed.password),
    newPassword: valueOf(f.parsed.newPassword),
  })
  const holds = (f: Found | undefined, i: HTMLInputElement) => !!f && fieldsOf(f).some((x) => x.input === i)

  // ── 적은 것 ──
  let typing: { input: HTMLInputElement; timer: ReturnType<typeof setTimeout> } | undefined
  const tellTyped = () => {
    if (!typing) return
    clearTimeout(typing.timer)
    const { input } = typing
    typing = undefined
    const form = input.isConnected ? scanner.formOf(input) : undefined
    if (form && holds(form, input)) say({ say: 'typed', typed: typedIn(form) })
  }
  const onInput = (e: Event) => {
    const input = e.isTrusted ? inputOf(e) : undefined
    if (!input) return
    watchShadows(input)
    values.set(input, input.value)
    if (typing && typing.input !== input && rootOf(typing.input) !== rootOf(input)) tellTyped()
    clearTimeout(typing?.timer)
    typing = { input, timer: setTimeout(tellTyped, TYPED_MS) }
  }

  // ── 보낸 것 ──
  let last = { key: '', values: '', at: 0 }
  let sent: { root: Root; key: string; inputs: HTMLInputElement[] } | undefined
  const submitted = (form: Found | undefined) => {
    if (!form) return
    tellTyped()
    const typed = typedIn(form)
    if (!typed.username && !typed.password && !typed.newPassword) return
    const now = {
      key: form.key,
      values: JSON.stringify([typed.username, typed.password, typed.newPassword]),
      at: Date.now(),
    }
    if (last.key === now.key && last.values === now.values && now.at - last.at < SAME_GESTURE_MS) return
    last = now
    say({ say: 'submitted', typed })
    sent = { root: form.root, key: form.key, inputs: fieldsOf(form).map((f) => f.input) }
  }
  const submittedAt = (root: Root) => submitted(scanner.scan(root)[0])
  const onSubmit = (e: Event) => {
    const at = e.composedPath()[0]
    if (e.isTrusted && at instanceof HTMLFormElement) submittedAt(rootOf(at))
  }
  const onKey = (e: KeyboardEvent) => {
    const input = e.isTrusted && e.key === 'Enter' && !e.isComposing ? inputOf(e) : undefined
    const form = input && scanner.formOf(input)
    if (input && holds(form, input)) submitted(form)
  }
  const onClick = (e: Event) => {
    if (!e.isTrusted) return
    const at = e.composedPath().find((n): n is Element => n instanceof Element && n.matches(SUBMITS))
    if (!at) return
    const text = [at.textContent?.slice(0, 100), 'value' in at ? at.value : '', at.ariaLabel, at.id].join(' ')
    if (SUBMIT_WORDS.test(text)) submittedAt(rootOf(at))
  }
  const checkGone = () => {
    if (!sent) return
    // 요청하는 동안 칸을 못 쓰게 하는 양식이 많으므로 disabled는 보지 않는다.
    const gone =
      (sent.root instanceof HTMLFormElement && !sent.root.isConnected) ||
      sent.inputs.every((i) => !i.isConnected || !isShown(i))
    if (!gone) return
    say({ say: 'gone', form: sent.key })
    sent = undefined
  }

  // ── 고른 칸 ──
  let focused: { input: HTMLInputElement; at: number; left: boolean } | undefined
  const tellFocus = (input: HTMLInputElement) => {
    const { x, y, width, height } = input.getBoundingClientRect()
    say({ say: 'focus', focus: { field: names.nameOf(input), box: { x, y, width, height }, viewport: innerWidth } })
  }
  const unfocus = () => {
    if (!focused) return
    focused = undefined
    say({ say: 'blur', left: false })
  }
  const onMoved = () => {
    if (!focused) return
    if (!focused.left && Date.now() - focused.at < SCROLL_GRACE_MS) tellFocus(focused.input)
    else unfocus()
  }
  const onFocusIn = (e: Event) => {
    const input = e.isTrusted ? inputOf(e) : undefined
    if (!input) return
    watchShadows(input)
    if (filling) return
    const form = scanner.formOf(input)
    // 새로 가입하는 양식에 저장한 로그인을 권하지 않는다.
    if (!form || !holds(form, input) || form.parsed.kind === 'signup') return
    if (form.parsed.newPassword?.input === input || form.parsed.confirm?.input === input) return
    focused = { input, at: Date.now(), left: false }
    tellFocus(input)
  }
  const onFocusOut = (e: Event) => {
    if (filling || !focused || inputOf(e) !== focused.input) return
    focused.left = true
    say({ say: 'blur', left: true })
  }

  // ── 문서가 바뀌는 것 ──
  let known = '[]'
  const tellForms = () => {
    // main은 로그인한 뒤 온 문서에서만 본다. 그 밖에는 배치 계산을 시키지 않는다.
    if (!reportForms) return
    const forms = scanner.scan().slice(0, 50).map(scanner.summary)
    const now = JSON.stringify(forms)
    if (now !== known) say({ say: 'forms', forms })
    known = now
  }
  const watchShadows = (n: Node) => {
    for (const s of scanner.findShadows(n)) watcher.observe(s, WATCH)
  }
  const WATCH: MutationObserverInit = {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ['type', 'style', 'class', 'hidden', 'disabled'],
  }
  let added: Node[] = []
  /** 너무 많이 늘어 하나씩 보지 않고 전체를 다시 훑는다. */
  let many = false
  let walked = Date.now()
  let checking: ReturnType<typeof setTimeout> | undefined
  const check = () => {
    checking = undefined
    if (!many) for (const n of added) if (n.isConnected && n instanceof Element) watchShadows(n)
    added = []
    if (many && Date.now() - walked >= FULL_WALK_MS) {
      many = false
      walked = Date.now()
      watchShadows(document)
    } else if (many) checking = setTimeout(check, FULL_WALK_MS - (Date.now() - walked))
    checkGone()
    tellForms()
  }
  const watcher = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') {
        if (r.attributeName === 'type' && r.target instanceof HTMLInputElement) scanner.note(r.target, r.oldValue)
      } else if (added.length + r.addedNodes.length <= MAX_ADDED) added.push(...r.addedNodes)
      else many = true
    }
    // 미루지 않는다. 쉬지 않고 바뀌는 페이지도 살펴야 한다.
    checking ??= setTimeout(check, CHECK_MS)
  })

  for (const i of document.querySelectorAll('input')) scanner.note(i)
  watcher.observe(document, WATCH)
  watchShadows(document)
  // 페이지가 막기 전에 받는다.
  document.addEventListener('input', onInput, true)
  document.addEventListener('submit', onSubmit, true)
  document.addEventListener('keydown', onKey, true)
  document.addEventListener('click', onClick, true)
  document.addEventListener('focusin', onFocusIn, true)
  document.addEventListener('focusout', onFocusOut, true)
  addEventListener('scroll', onMoved, { capture: true, passive: true })
  addEventListener('resize', onMoved, { passive: true })
  checking = setTimeout(check, CHECK_MS)
  // 우리가 붙기 전에 autofocus로 고른 칸.
  let at: Element | null = document.activeElement
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement
  if (at instanceof HTMLInputElement && parentOf(at)) {
    const form = scanner.formOf(at)
    if (form && holds(form, at) && form.parsed.kind !== 'signup') {
      focused = { input: at, at: Date.now(), left: false }
      tellFocus(at)
    }
  }

  return ({ id, field, username, password }) => {
    const target = names.find(field)
    const form = target?.isConnected ? scanner.formOf(target) : undefined
    filling = true
    let ok = false
    try {
      ok = !!target && !!form && fillForm(form, target, { username, password }, (i, v) => values.set(i, v))
    } finally {
      filling = false
      focused = undefined
      say({ say: 'filled', id, ok })
    }
  }
}
