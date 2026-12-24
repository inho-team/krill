// 문서에서 로그인 양식을 찾는다. orca의 browser-password-form-scan.ts에서 옮겨 줄여 썼다. 상태는 페이지의 요소에 남기지 않는다.
import { isCredentialType, parseForm, type Field, type Parsed } from './fields.js'
import type { Form } from './messages.js'

export type Root = HTMLFormElement | Document
export type DomField = Field & { input: HTMLInputElement }
export type Found = { root: Root; key: string; parsed: Parsed<DomField> }

const BUTTONS = 'button, input[type="submit"], input[type="button"], [role="button"]'

export function isShown(e: Element): boolean {
  const { width, height } = e.getBoundingClientRect()
  const style = getComputedStyle(e)
  return width > 0 && height > 0 && style.display !== 'none' && style.visibility !== 'hidden'
}

/** 섀도 루트 안의 칸은 문서에서 보면 바깥 요소로 보이므로 지나온 길의 맨 앞을 본다. */
export function inputOf(e: Event): HTMLInputElement | undefined {
  const at = e.composedPath()[0]
  return at instanceof HTMLInputElement ? at : undefined
}

export function parentOf(node: Node): Node | null {
  return node instanceof ShadowRoot ? node.host : node.parentNode
}

/** 가장 바깥의 form. 없으면 문서 전체를 양식 하나로 본다. */
export function rootOf(e: Element): Root {
  let out: HTMLFormElement | null = null
  for (let n: Node | null = e; n; n = parentOf(n)) if (n instanceof HTMLFormElement) out = n
  return out ?? (e instanceof HTMLInputElement ? e.form : null) ?? e.ownerDocument
}

/** 페이지가 읽거나 지어낼 수 없는, 요소의 임시 이름. */
export function createTokens<T extends object>() {
  const names = new WeakMap<T, string>()
  const known = new Map<string, WeakRef<T>>()
  return {
    nameOf(x: T): string {
      let name = names.get(x)
      if (!name) {
        // http 페이지에는 randomUUID가 없다.
        name = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')
        names.set(x, name)
        if (known.size > 256) for (const [k, r] of known) if (!r.deref()) known.delete(k)
        known.set(name, new WeakRef(x))
      }
      return name
    },
    find: (name: string) => known.get(name)?.deref(),
  }
}

const textOf = (e: Element) =>
  e instanceof HTMLInputElement ? e.value : `${e.textContent ?? ''} ${e.getAttribute('aria-label') ?? ''}`
function formText(root: Root): string {
  const buttons = [...root.querySelectorAll(BUTTONS)]
    .slice(0, 30)
    .map((b) => textOf(b).slice(0, 100))
    .join(' ')
  return root instanceof HTMLFormElement ? `${(root.textContent ?? '').slice(0, 2000)} ${buttons}` : buttons
}

export function createScanner(valueOf: (i: HTMLInputElement) => string) {
  const secrets = new WeakSet<HTMLInputElement>()
  const shadows = new Set<ShadowRoot>()
  const keys = createTokens<Root>()

  /** 새로 찾은 섀도 루트를 준다. */
  const findShadows = (from: Node): ShadowRoot[] => {
    const fresh: ShadowRoot[] = []
    const visit = (root: Node) => {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
      for (let n: Node | null = walk.currentNode; n; n = walk.nextNode()) if (n instanceof Element) see(n.shadowRoot)
    }
    const see = (s: ShadowRoot | null) => {
      if (!s || shadows.has(s)) return
      shadows.add(s)
      fresh.push(s)
      visit(s)
    }
    for (let r = from.getRootNode(); r instanceof ShadowRoot; r = r.host.getRootNode()) see(r)
    visit(from)
    return fresh
  }

  const inputs = (): HTMLInputElement[] => {
    for (const s of shadows) if (!s.host.isConnected) shadows.delete(s)
    if (!shadows.size) return [...document.querySelectorAll('input')]
    // 섀도 루트가 있으면 화면에 보이는 순서로 모두 훑는다.
    const out: HTMLInputElement[] = []
    const visit = (root: Node) => {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n instanceof HTMLInputElement) out.push(n)
        if (n instanceof Element && n.shadowRoot) visit(n.shadowRoot)
      }
    }
    visit(document)
    return out
  }

  const describe = (input: HTMLInputElement): DomField[] => {
    const type = input.type.toLowerCase()
    if (type === 'password') secrets.add(input)
    const secret = secrets.has(input)
    if (input.disabled || !isCredentialType(type, secret)) return []
    const label = [...(input.labels ?? [])].map((l) => l.textContent ?? '').join(' ')
    return [
      {
        input,
        type,
        secret,
        name: input.name,
        id: input.id,
        autocomplete: input.getAttribute('autocomplete') ?? '',
        placeholder: input.placeholder,
        aria: input.getAttribute('aria-label') ?? '',
        label: label.slice(0, 200),
        value: valueOf(input),
        visible: isShown(input),
      },
    ]
  }
  const scan = (want?: Root): Found[] => {
    const groups = new Map<Root, HTMLInputElement[]>()
    for (const i of inputs()) {
      const root = rootOf(i)
      if (!want || want === root) groups.set(root, [...(groups.get(root) ?? []), i])
    }
    return [...groups].flatMap(([root, all]) => {
      const fields = all.flatMap(describe)
      const parsed = fields.length ? parseForm(fields, formText(root)) : undefined
      return parsed ? [{ root, key: keys.nameOf(root), parsed }] : []
    })
  }

  return {
    findShadows,
    /** 비밀번호 칸이었던 것을 기억한다. */
    note: (input: HTMLInputElement, was: string | null = input.type) =>
      void ((was === 'password' || input.type === 'password') && secrets.add(input)),
    scan,
    formOf: (input: HTMLInputElement): Found | undefined => scan(rootOf(input))[0],
    summary: ({ root, key, parsed }: Found): Form => {
      const nameOf = (f: DomField | null) => f?.name || f?.id || null
      const action = root instanceof HTMLFormElement ? (root.getAttribute('action')?.trim() ?? '') : ''
      return {
        form: key,
        kind: parsed.kind,
        user: nameOf(parsed.username),
        pass: nameOf(parsed.password ?? parsed.newPassword),
        action:
          action && !/^javascript:/i.test(action) ? String((root as HTMLFormElement).action).slice(0, 2048) : null,
      }
    },
  }
}
export type Scanner = ReturnType<typeof createScanner>
export const fieldsOf = (f: Found) =>
  [f.parsed.username, f.parsed.password, f.parsed.newPassword, f.parsed.confirm].filter((x) => x !== null)
