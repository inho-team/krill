import { squeeze } from './target.js'

type Value = { value?: unknown }
/** The parts we use of the CDP Accessibility.AXNode. */
export type AxNode = {
  nodeId: string
  parentId?: string
  ignored: boolean
  role?: Value
  name?: Value
  value?: Value
  backendDOMNodeId?: number
  childIds?: string[]
  properties?: { name: string; value: Value }[]
}
export type FrameInput = {
  id: string
  url: string
  nodes: AxNode[]
  /** DOM numbers of fields whose value must be masked. */
  passwords: Set<number>
  /** DOM number of an iframe element → the document inside. */
  frames: Map<number, FrameInput>
  /** DOM numbers of elements visible on screen. If missing, all count as visible. */
  visible?: Set<number>
}
export type Hit = { frame: FrameInput; node: AxNode }

const INTERACTIVE = new Set(
  'button link textbox searchbox combobox listbox checkbox radio switch slider spinbutton menuitem menuitemcheckbox menuitemradio tab option treeitem'.split(
    ' ',
  ),
)
const FIELDS = new Set(['textbox', 'searchbox', 'spinbutton'])
/** Groups that mean nothing without a name. Only their contents are kept. */
const WRAPPERS = new Set(['generic', 'none', 'paragraph', 'section', 'group', 'LabelText', 'presentation'])
const SKIP = new Set(['InlineTextBox', 'LineBreak', 'ListMarker'])
const MAX_VALUE = 200

const roleOf = (n: AxNode) => String(n.role?.value ?? '')
const nameOf = (n: AxNode) => squeeze(String(n.name?.value ?? ''))
const prop = (n: AxNode, name: string) => n.properties?.find((p) => p.name === name)?.value.value
const yes = (v: unknown) => v === true || v === 'true'
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max)}…` : s)

/** Things that can be clicked or typed into. Includes ones without a role if they take the focus. */
const actionable = (n: AxNode) =>
  INTERACTIVE.has(roleOf(n)) || (prop(n, 'focusable') === true && !/^(RootWebArea|Iframe)$/.test(roleOf(n)))

type RenderOptions = {
  ref(frame: FrameInput, node: AxNode): number
  max: number
  full?: boolean
  interactive?: boolean
  within?: { frame: FrameInput; node: number }
}
type Out = { depth: number; text: string; static?: string }

/** Turns the accessibility tree into indented text. */
export function render(root: FrameInput, opts: RenderOptions): { text: string; truncated: boolean } {
  const indexes = new Map<FrameInput, Map<string, AxNode>>()
  const child = (f: FrameInput, id: string) => {
    let index = indexes.get(f)
    if (!index) indexes.set(f, (index = new Map(f.nodes.map((n) => [n.nodeId, n]))))
    return index.get(id)
  }
  const kids = (f: FrameInput, n: AxNode, depth: number): Out[] =>
    (n.childIds ?? []).flatMap((id) => {
      const c = child(f, id)
      return c ? walk(f, c, depth) : []
    })
  const page = (f: FrameInput, depth: number): Out[] => {
    const top = f.nodes.find((n) => !n.parentId)
    const name = top ? nameOf(top) : ''
    const head = { depth, text: `page ${JSON.stringify(name)} ${clip(f.url, MAX_VALUE)}` }
    return [head, ...(top ? kids(f, top, depth + 1) : [])]
  }

  const walk = (f: FrameInput, n: AxNode, depth: number): Out[] => {
    const role = roleOf(n)
    if (SKIP.has(role)) return []
    const name = nameOf(n)
    const shown = opts.full || !f.visible || (n.backendDOMNodeId !== undefined && f.visible.has(n.backendDOMNodeId))
    if (!n.ignored && role === 'StaticText')
      return name && shown && !opts.interactive ? [{ depth, text: `text ${JSON.stringify(name)}`, static: name }] : []
    const can = !n.ignored && actionable(n)
    if (n.ignored || (!can && (opts.interactive || (WRAPPERS.has(role) && !name)) && role !== 'Iframe'))
      return kids(f, n, depth)

    const inner = n.backendDOMNodeId === undefined ? undefined : f.frames.get(n.backendDOMNodeId)
    if (role === 'Iframe') {
      const body = inner ? page(inner, opts.interactive ? depth : depth + 1) : []
      // Drop an iframe that has nothing visible.
      if (body.length <= 1 && !shown) return []
      return opts.interactive ? body : [{ depth, text: name ? `iframe ${JSON.stringify(name)}` : 'iframe' }, ...body]
    }
    const secret = n.backendDOMNodeId !== undefined && f.passwords.has(n.backendDOMNodeId)
    const body = FIELDS.has(role) ? [] : kids(f, n, depth + (opts.interactive ? 0 : 1))
    // If the name equals the text inside, write it only once.
    const texts = squeeze(body.map((l) => l.static ?? '').join(' '))
    const rest = name && texts && squeeze(name) === texts ? body.filter((l) => l.static === undefined) : body
    if (!shown && rest.length === 0) return []
    if (!can && !name && rest.length === 0) return []
    const mark = can && shown && n.backendDOMNodeId !== undefined ? ` [ref=${opts.ref(f, n)}]` : ''
    const label = name ? ` ${JSON.stringify(clip(name, 500))}` : ''
    return [{ depth, text: `${role}${label}${states(f, n, secret)}${mark}` }, ...rest]
  }

  const start = opts.within ? opts.within.frame.nodes.find((n) => n.backendDOMNodeId === opts.within!.node) : undefined
  const lines = start ? walk(opts.within!.frame, start, 0) : page(root, 0)
  const full = lines.map((l) => '  '.repeat(l.depth) + l.text)
  const total = full.reduce((n, l) => n + l.length + 1, 0)
  if (total <= opts.max) return { text: full.join('\n'), truncated: false }
  let used = 0
  const kept = full.filter((l) => (used += l.length + 1) <= opts.max)
  const note = `… truncated (${opts.max} of ${total} characters). Read a part with within, or use interactive or max.`
  return { text: [...kept, note].join('\n'), truncated: true }
}

function states(f: FrameInput, n: AxNode, secret: boolean): string {
  const out: string[] = []
  const value = n.value?.value
  if (secret) out.push('value=(masked)')
  else if (value !== undefined && value !== '' && roleOf(n) !== 'link')
    out.push(`value=${JSON.stringify(clip(String(value), MAX_VALUE))}`)
  const level = prop(n, 'level')
  if (level) out.push(`level=${String(level)}`)
  for (const key of ['checked', 'pressed']) {
    const v = prop(n, key)
    if (yes(v)) out.push(key)
    else if (v === 'mixed') out.push(`${key}=mixed`)
  }
  for (const key of ['selected', 'disabled', 'required', 'focused']) if (yes(prop(n, key))) out.push(key)
  const expanded = prop(n, 'expanded')
  if (expanded !== undefined) out.push(yes(expanded) ? 'expanded' : 'collapsed')
  const invalid = prop(n, 'invalid')
  if (invalid !== undefined && invalid !== 'false' && invalid !== false) out.push('invalid')
  const url = prop(n, 'url')
  if (typeof url === 'string') out.push(`url=${clip(short(url, f.url), MAX_VALUE)}`)
  return out.length ? ` ${out.join(' ')}` : ''
}

/** For an address on the same site, writes only the path. */
function short(url: string, base: string): string {
  const u = URL.parse(url)
  return u && u.origin !== 'null' && u.origin === URL.parse(base)?.origin ? `${u.pathname}${u.search}${u.hash}` : url
}

function* all(f: FrameInput): Generator<Hit> {
  for (const node of f.nodes) if (!node.ignored && node.backendDOMNodeId !== undefined) yield { frame: f, node }
  for (const inner of f.frames.values()) yield* all(inner)
}

export const findRole = (root: FrameInput, role: string, name?: string): Hit[] =>
  [...all(root)].filter(
    ({ node }) => roleOf(node).toLowerCase() === role.toLowerCase() && (name === undefined || nameOf(node) === name),
  )

/** Finds by text. If something clickable has the same text, selects only that. */
export function findText(root: FrameInput, text: string): Hit[] {
  const hits = [...all(root)].filter(({ node }) => nameOf(node) === text && roleOf(node) !== 'RootWebArea')
  const can = hits.filter((h) => actionable(h.node))
  return can.length ? can : hits.filter((h) => roleOf(h.node) === 'StaticText')
}

/** Whether the text is anywhere on the page. Joins the parts so that split text is found too. */
export function hasText(root: FrameInput, text: string): boolean {
  const want = squeeze(text)
  const parts: string[] = []
  for (const { frame, node } of all(root)) {
    const secret = frame.passwords.has(node.backendDOMNodeId!)
    const role = roleOf(node)
    if (role === 'StaticText' || (FIELDS.has(role) && !secret && node.value))
      parts.push(squeeze(String((role === 'StaticText' ? node.name : node.value)?.value ?? '')))
    else if (nameOf(node).includes(want)) return true
  }
  return parts.some((p) => p.includes(want)) || parts.join('').includes(want) || parts.join(' ').includes(want)
}

/** One line to show in an error. */
export const describe = ({ node }: Hit) => `${roleOf(node)} ${JSON.stringify(clip(nameOf(node), 80))}`
