import { TAB } from './measure-focus.js'

// 화면을 재는 코드. 페이지와 떨어진 실행 환경에서 돌므로 글로 적는다(in-page와 같다).
// 값만 읽고 옳고 그름은 가리지 않는다. 입력칸에 적힌 값은 돌려주지 않는다.

/** 요소의 이름, 글자, 표시처럼 재는 일과 포커스를 보는 일이 함께 쓰는 것. */
const COMMON = String.raw`
  const css = (el, pseudo) => el.ownerDocument.defaultView.getComputedStyle(el, pseudo)
  /** 같은 출처의 틀 안 문서 → 바깥 틀 요소. */
  const frames = new Map()
  const inner = (el) => {
    if (el.localName !== 'iframe' && el.localName !== 'frame') return null
    try { return el.contentDocument && el.contentDocument.documentElement ? el.contentDocument : null } catch { return null }
  }
  /** 화면에 놓인 순서의 부모. 틀은 넘지 않는다. */
  const up = (el) => el.assignedSlot || el.parentElement || (el.getRootNode().host ?? null)
  const inside = (outer, el) => {
    for (let e = el; e; e = up(e)) if (e === outer) return true
    return false
  }

  const alone = new WeakMap()
  const only = (root, s) => {
    let seen = alone.get(root)
    if (!seen) alone.set(root, (seen = new Map()))
    if (!seen.has(s)) seen.set(s, root.querySelectorAll(s).length === 1)
    return seen.get(s)
  }
  const kin = new WeakMap()
  const nth = (el) => {
    const parent = el.parentNode
    let at = kin.get(parent)
    if (!at) {
      const counts = {}
      at = { index: new Map(), counts }
      for (const c of parent.children) at.index.set(c, (counts[c.localName] = (counts[c.localName] || 0) + 1))
      kin.set(parent, at)
    }
    return at.counts[el.localName] > 1 ? ':nth-of-type(' + at.index.get(el) + ')' : ''
  }
  const local = new WeakMap()
  const within = (el, root) => {
    if (local.has(el)) return local.get(el)
    const test = el.getAttribute('data-testid')
    const name = CSS.escape(el.localName) + [...el.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join('')
    const own = [el.id && '#' + CSS.escape(el.id), test && '[data-testid="' + CSS.escape(test) + '"]', name]
    let s = own.find((x) => x && only(root, x))
    if (!s) s = (el.parentElement ? within(el.parentElement, root) + ' > ' : '') + name + nth(el)
    local.set(el, s)
    return s
  }
  /** 문서에서 하나만 맞는 선택자. 틀과 shadow DOM의 안은 ' >> '로 잇는다. */
  const selector = (el) => {
    const root = el.getRootNode()
    const outer = root.host || frames.get(root)
    return (outer ? selector(outer) + ' >> ' : '') + within(el, root)
  }
  const shape = (el) => (el.localName + [...el.classList].map((c) => '.' + c).join('')).slice(0, 300)

  const short = (s) => [...s.replace(/\s+/g, ' ').trim()].slice(0, 40).join('')
  const typed = (el) => el.localName === 'textarea' || el.isContentEditable ||
    (el.localName === 'input' && !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test(el.type))
  /** 보여 줄 글자. 사용자가 적은 것은 뺀다. */
  const words = (el) => {
    const label = el.getAttribute('aria-label') || el.getAttribute('placeholder')
    if (typed(el) || el.localName === 'select') return short(label || '')
    if (el.localName === 'input') return short(/^(button|submit|reset)$/.test(el.type) ? el.value : label || '')
    let s = ''
    const read = (n) => {
      if (s.length > 200) return
      if (n.nodeType === 3) s += n.data
      else if (n.nodeType === 1 && !typed(n) && !/^(script|style|select|template)$/.test(n.localName)) {
        for (const c of n.childNodes) read(c)
        s += ' '
      }
    }
    read(el)
    return short(s) || short(label || '')
  }
  const marks = (el) => (el.getAttribute('data-design-ignore') || '').split(/[\s,]+/).filter(Boolean)
  const ignored = (el) => {
    const all = new Set()
    for (let e = el; e; e = up(e)) for (const m of marks(e)) all.add(m)
    return [...all]
  }
  const FOCUSABLE = 'a[href],button,input,select,textarea,summary,iframe,[tabindex],[contenteditable]'
`

const WALK = String.raw`
  const order = new Map()
  const scrolls = []
  const tabbable = []

  const paint = new OffscreenCanvas(1, 1).getContext('2d')
  const known = new Map()
  /** oklch처럼 판정하는 쪽이 읽지 못하는 색을 sRGB로 바꾼다. 그려서 읽으면 값이 1씩 어긋난다. */
  const rgb = (c) => {
    if (/^(rgba?\(|color\(srgb )/.test(c)) return c
    if (!known.has(c)) {
      paint.fillStyle = '#000'
      paint.fillStyle = 'color(from ' + c + ' srgb r g b / alpha)'
      // 바꾸지 못했으면 그대로 둔다. 판정하는 쪽이 모른다고 센다.
      known.set(c, paint.fillStyle === '#000000' ? c : paint.fillStyle)
    }
    return known.get(c)
  }
  const alpha = (c) => {
    const m = /^rgba\(.*,\s*([\d.]+)\)$/.exec(c) || /\/\s*([\d.]+)\)$/.exec(c)
    return m ? Number(m[1]) : 1
  }

  const REPLACED = /^(img|video|canvas|iframe|object|embed|picture)$/
  /** 요소가 그 자리에 칠하는 것. 0 없음, 1 비치거나 그림, 2 불투명한 단색. */
  const painted = (el, x, y) => {
    const cs = css(el)
    if (cs.opacity === '0' || cs.visibility !== 'visible') return 0
    if (REPLACED.test(el.localName) || el.ownerSVGElement) return 1
    const a = alpha(rgb(cs.backgroundColor))
    const r = el.getBoundingClientRect()
    // 대화상자의 뒤 배경은 대화상자를 준다.
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return el.localName === 'dialog' ? 1 : 0
    if (cs.backgroundImage !== 'none' || cs.backdropFilter !== 'none') return 1
    return a === 0 ? 0 : a === 1 && cs.opacity === '1' ? 2 : 1
  }
  /** 화면을 다 덮고 누름을 받는 막인지. 그 뒤의 글은 지금 쓰는 화면이 아니다. */
  const veil = (el) => {
    const r = el.getBoundingClientRect(), w = el.ownerDocument.defaultView
    return el.localName === 'dialog' || (r.left <= 0 && r.top <= 0 && r.right >= w.innerWidth && r.bottom >= w.innerHeight)
  }
  /** 그 자리의 글자가 무엇과 겹쳤는지 본다. */
  const sight = (el, x, y) => {
    const root = el.getRootNode()
    const stack = (root.elementsFromPoint ? root : el.ownerDocument).elementsFromPoint(x, y)
    const at = stack.findIndex((e) => inside(e, el) || inside(el, e))
    if (at < 0) return 'plain'
    for (const e of stack.slice(0, at)) {
      const p = painted(e, x, y)
      // 누름을 받지 않는 글자는 위아래를 알 수 없다.
      if (p) return (p === 2 || veil(e)) && inside(el, stack[at]) ? 'covered' : 'mixed'
    }
    for (const e of stack.slice(at)) {
      const mine = inside(e, el) || inside(el, e)
      const p = painted(e, x, y)
      if (!mine && p) return 'mixed'
      if (mine && p === 2) break
    }
    return 'plain'
  }

  /** 가로나 세로 한쪽의 자르는 상자. lo–hi는 바깥 상자까지 겹쳐 실제로 보이는 범위다. */
  const enter = (box, a, b, mode) => {
    const lo = Math.max(a, box ? box.lo : -Infinity)
    const hi = Math.min(b, box ? box.hi : Infinity)
    return { a, b, mode, lo, hi, gone: hi - lo <= 1 }
  }
  const over = (box, from, to) => (box && box.mode === 'cut' ? Math.max(0, box.a - from, to - box.b) : 0)
  const shown = (box, from, to) => !box || (!box.gone && (box.mode === 'scroll' || (to > box.a + 1 && from < box.b - 1)))

  const HANGUL = /[가-힣]/
  /** 낱말 가운데에서 바뀐 줄. */
  const breaks = (node, range) => {
    const text = node.data.slice(0, 5000)
    const out = []
    let last
    for (let i = 0; i < text.length && out.length < 20; i++) {
      if (!HANGUL.test(text[i])) { last = undefined; continue }
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const r = range.getClientRects()[0]
      if (r && last && Math.abs(r.top - last.top) > r.height / 2) {
        const before = /\S{1,10}$/.exec(text.slice(0, i))[0]
        out.push(before + '/' + /^\S{1,10}/.exec(text.slice(i))[0])
      }
      last = r
    }
    return out
  }

  const ROLES = /^(button|link|tab|checkbox|radio|switch|menuitem|menuitemcheckbox|menuitemradio|option|slider|combobox)$/
  const pressable = (el, cs) => {
    if (cs.pointerEvents === 'none') return false
    if (el.localName === 'input') {
      if (el.type === 'hidden') return false
      // 브라우저가 그린 그대로의 칸은 WCAG 2.5.8의 예외다.
      return !(/^(checkbox|radio|range|color)$/.test(el.type) && cs.appearance !== 'none')
    }
    return (el.localName === 'a' && el.hasAttribute('href')) || /^(button|select|textarea|summary)$/.test(el.localName) ||
      ROLES.test(el.getAttribute('role') || '')
  }
  /** 막이나 대화상자에 가려 지금은 누를 수 없는지. 화면 밖에 있으면 모르므로 아니라고 본다. */
  const blocked = (el, r, c) => {
    const view = el.ownerDocument.documentElement
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    const lo = [c.x ? c.x.lo : 0, c.y ? c.y.lo : 0], hi = [c.x ? c.x.hi : Infinity, c.y ? c.y.hi : Infinity]
    if (x < Math.max(0, lo[0]) || y < Math.max(0, lo[1])) return false
    if (x >= Math.min(view.clientWidth, hi[0]) || y >= Math.min(el.ownerDocument.defaultView.innerHeight, hi[1])) return false
    const top = el.getRootNode().elementFromPoint(x, y)
    return !!top && !inside(el, top) && ![...(el.labels || [])].some((l) => inside(l, top))
  }
  /** 문장 속 링크인지. */
  const inline = (el, cs) => {
    if (!cs.display.startsWith('inline')) return false
    for (let e = el; e.parentElement; e = e.parentElement) {
      if ([...e.parentElement.childNodes].some((n) => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.data))) return true
      if (css(e.parentElement).display !== 'inline') return false
    }
    return false
  }
  /** 누르는 자리. 붙은 이름표와, 모양보다 넓게 받는 자리까지 센다. */
  const reach = (el, r) => {
    let [l, t, right, b] = [r.left, r.top, r.right, r.bottom]
    if (el.localName === 'input')
      for (const label of el.labels || []) {
        const o = label.getBoundingClientRect()
        if (!o.width) continue
        ;[l, t, right, b] = [Math.min(l, o.left), Math.min(t, o.top), Math.max(right, o.right), Math.max(b, o.bottom)]
      }
    if (right - l < 24 || b - t < 24) {
      const x = (l + right) / 2, y = (t + b) / 2, half = 11.5
      const root = el.getRootNode()
      const hits = [[-half, 0], [half, 0], [0, -half], [0, half]].every(([dx, dy]) => {
        const top = root.elementFromPoint(x + dx, y + dy)
        return top && inside(el, top)
      })
      if (hits) [l, t, right, b] = [Math.min(l, x - 12), Math.min(t, y - 12), Math.max(right, x + 12), Math.max(b, y + 12)]
    }
    return { left: l, top: t, width: right - l, height: b - t }
  }

  const SIDES = ['Top', 'Right', 'Bottom', 'Left']
  /** 요소가 스스로 정한 색. 물려받은 색은 정한 곳에서 한 번만 센다. */
  const paints = (el, cs, c) => {
    const out = {}
    const add = (name, v) => { if (alpha(v) > 0) out[name] = v }
    const color = rgb(cs.color)
    if (color !== c.color) add('color', color)
    add('background-color', rgb(cs.backgroundColor))
    for (const s of SIDES) {
      const v = rgb(cs['border' + s + 'Color'])
      if (parseFloat(cs['border' + s + 'Width']) > 0 && !/^(none|hidden)$/.test(cs['border' + s + 'Style']) && v !== color)
        add('border-' + s.toLowerCase() + '-color', v)
    }
    if (el.ownerSVGElement)
      for (const k of ['fill', 'stroke']) {
        if (cs[k] === 'none' || cs[k].startsWith('url') || cs[k] === css(el.parentElement)[k]) continue
        const v = rgb(cs[k])
        if (v !== color) add(k, v)
      }
    return out
  }

  /** 자기 글자의 색, 자리, 잘림. 보이는 글자가 없으면 undefined. */
  const lettering = (el, cs, c) => {
    const field = typed(el) && !el.isContentEditable
    const range = el.ownerDocument.createRange()
    const fontPx = parseFloat(cs.fontSize)
    const found = { text: '', rects: [], broken: [], color: rgb(cs.webkitTextFillColor), faded: false }
    if (field || /^(select|input)$/.test(el.localName)) {
      if (el.localName === 'input' && !field && !/^(button|submit|reset)$/.test(el.type)) return undefined
      const hint = el.matches(':placeholder-shown')
      if (field && !hint && el.value === '') return undefined
      if (hint) {
        const p = css(el, '::placeholder')
        found.color = rgb(p.webkitTextFillColor)
        found.faded = p.opacity !== '1'
      }
      found.text = hint ? short(el.getAttribute('placeholder')) : words(el)
      found.rects = [el.getBoundingClientRect()]
    } else {
      const nodes = [...el.childNodes].filter((n) => n.nodeType === 3 && /\S/.test(n.data))
      if (!nodes.length) return undefined
      for (const n of nodes) {
        range.selectNodeContents(n)
        const lines = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
        found.rects.push(...lines)
        if (!el.isContentEditable && lines.length > 1 && /[가-힣]{2}/.test(n.data)) found.broken.push(...breaks(n, range))
      }
      if (!el.isContentEditable) found.text = short(nodes.map((n) => n.data).join(' '))
      if (el.ownerSVGElement) found.color = rgb(cs.fill)
    }
    // 글자 상자는 글꼴의 여백까지 담아 줄 높이보다 크다. 글자 크기만큼만 본다.
    const lines = found.rects.map((r) => {
      const h = field ? r.height : Math.min(r.height, fontPx)
      const y = r.top + (r.height - h) / 2
      return { l: r.left, r: r.right, t: y, b: y + h }
    })
    const visible = lines.filter((r) => shown(c.x, r.l, r.r) && shown(c.y, r.t, r.b))
    if (!visible.length) return undefined
    const view = el.ownerDocument.documentElement
    const lo = Math.max(0, c.x ? c.x.lo : 0), hi = Math.min(view.clientWidth, c.x ? c.x.hi : Infinity)
    const top = Math.max(0, c.y ? c.y.lo : 0), low = Math.min(el.ownerDocument.defaultView.innerHeight, c.y ? c.y.hi : Infinity)
    const points = visible
      .map((r) => ({ x: (Math.max(r.l, lo) + Math.min(r.r, hi)) / 2, y: (r.t + r.b) / 2, w: Math.min(r.r, hi) - Math.max(r.l, lo) }))
      .filter((p) => p.w > 0 && p.y > top && p.y < low)
      .slice(0, 3)
    const seen = points.map((p) => sight(el, p.x, p.y))
    if (seen.length && seen.every((s) => s === 'covered')) return undefined
    const free = points[seen.findIndex((s) => s !== 'covered')]
    // 바탕을 칠한 조상의 밖으로 나온 글자는 무엇 위에 있는지 모른다.
    const off = free && c.g && c.g.some(({ r }) => r &&
      (free.x < r.left - 1 || free.x > r.right + 1 || free.y < r.top - 1 || free.y > r.bottom + 1))
    const unknown = !c.g || c.dim || off || found.faded || seen.includes('mixed') || el.ownerSVGElement || el.shadowRoot
    const cut = field ? { x: 0, y: 0 } : {
      x: Math.max(...lines.map((r) => over(c.x, r.l, r.r))),
      y: Math.max(...lines.map((r) => over(c.y, r.t, r.b))),
    }
    return {
      right: Math.max(...lines.map((r) => r.r)),
      node: {
        text: found.text,
        color: found.color,
        grounds: unknown ? 'unknown' : c.g.map(({ c }) => c),
        fontPx,
        weight: Number(cs.fontWeight),
        ...(cut.x || cut.y ? { cut } : {}),
        ...(found.broken.length ? { broken: found.broken.slice(0, 20) } : {}),
      },
    }
  }

  const kindOf = (el, role) =>
    /^h[1-6]$/.test(el.localName) || role === 'heading' ? 'heading'
      : /^(button|summary|select)$/.test(el.localName) || /^(button|tab|menuitem|switch|option)$/.test(role) ||
          (el.localName === 'input' && /^(button|submit|reset)$/.test(el.type)) ? 'control'
        : /^(label|legend|th|dt)$/.test(el.localName) || role === 'columnheader' ? 'label'
          : undefined
  /** 화면을 읽는 프로그램에만 들리게 숨긴 것. */
  const tucked = (cs, r) =>
    (cs.overflowX !== 'visible' && (r.width <= 1 || r.height <= 1)) ||
    /^rect\((\d)px,? \1px,? \1px,? \1px\)$/.test(cs.clip) || /^inset\((50|100)%/.test(cs.clipPath)
  const SKIP = /^(script|style|template|noscript|head|title|desc|defs|symbol|option|datalist)$/

  const measure = (limit) => {
    const nodes = [], wide = []
    const skipped = { frames: 0, canvas: 0, nodes: 0 }
    const page = document.documentElement

    /** 자식에게 넘길 상자와 바탕을 만든다. */
    const enterElement = (el, cs, r, c) => {
      const role = el.getAttribute('role') || ''
      const own = marks(el)
      const next = {
        ...c,
        kind: kindOf(el, role) || c.kind,
        disabled: c.disabled || el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true' || el.inert ||
          (el.localName === 'label' && !!el.control && el.control.matches(':disabled')),
        ignore: own.length ? [...new Set([...c.ignore, ...own])] : c.ignore,
        dim: c.dim || cs.opacity !== '1' || cs.mixBlendMode !== 'normal' || cs.filter !== 'none',
        fixed: c.fixed || cs.position === 'fixed',
      }
      if (cs.display === 'contents') return next
      if (cs.position === 'fixed') next.x = next.y = null
      else if (cs.position === 'absolute') [next.x, next.y] = c.abs
      const bg = rgb(cs.backgroundColor)
      const a = alpha(bg)
      // html과 body의 바탕은 화면 전체에 깔린다.
      const at = { c: bg, r: /^(html|body)$/.test(el.localName) ? null : r }
      if (cs.backgroundImage !== 'none' || cs.backdropFilter !== 'none') next.g = null
      else if (a === 1) next.g = [at]
      else if (a > 0) next.g = c.g && [...c.g, at]
      return next
    }
    /** 넘친 것을 자르는 상자면 자식의 범위를 좁힌다. */
    const clipped = (el, cs, r, next) => {
      const root = el === el.ownerDocument.documentElement || el === el.ownerDocument.body
      if (!root && cs.display !== 'inline' && cs.display !== 'contents') {
        const lines = cs.webkitLineClamp !== 'none'
        const mode = (v, tail) => (/^(auto|scroll)$/.test(v) ? 'scroll' : tail ? 'ellipsis' : 'cut')
        const l = r.left + el.clientLeft, t = r.top + el.clientTop
        if (cs.overflowX !== 'visible')
          next.x = enter(next.x, l, l + el.clientWidth, mode(cs.overflowX, lines || cs.textOverflow !== 'clip'))
        if (cs.overflowY !== 'visible') next.y = enter(next.y, t, t + el.clientHeight, mode(cs.overflowY, lines))
        if (el.scrollLeft || el.scrollTop || cs.overflowX !== 'visible' || cs.overflowY !== 'visible')
          scrolls.push([el, el.scrollLeft, el.scrollTop])
      }
      if (cs.position !== 'static' || cs.transform !== 'none') next.abs = [next.x, next.y]
      return next
    }

    const emit = (el, cs, r, c, part) => {
      const target = pressable(el, cs) && shown(c.x, r.left, r.right) && shown(c.y, r.top, r.bottom) && !blocked(el, r, c)
      const box = target ? reach(el, r) : r
      const lo = [c.x ? c.x.lo : -Infinity, c.y ? c.y.lo : -Infinity], hi = [c.x ? c.x.hi : Infinity, c.y ? c.y.hi : Infinity]
      const seen = { x: Math.max(box.left, lo[0]), y: Math.max(box.top, lo[1]) }
      seen.w = Math.max(0, Math.min(box.left + box.width, hi[0]) - seen.x)
      seen.h = Math.max(0, Math.min(box.top + box.height, hi[1]) - seen.y)
      const hidden = seen.w < box.width - 1 || seen.h < box.height - 1
      const colors = paints(el, cs, c)
      const painted = Object.keys(colors).length > 0
      if (!part && !target && !painted) return
      if (nodes.length >= limit) return void skipped.nodes++
      const ignore = c.ignore
      nodes.push({
        selector: selector(el),
        shape: shape(el),
        text: words(el),
        rect: { x: box.left + c.dx, y: box.top + c.dy, w: box.width, h: box.height },
        kind: c.kind,
        ...(part ? part.node : {}),
        ...(c.disabled ? { disabled: true } : {}),
        ...(target ? { target: { inline: inline(el, cs), ...(hidden ? { seen: { ...seen, x: seen.x + c.dx, y: seen.y + c.dy } } : {}) } } : {}),
        ...(painted ? { paints: colors } : {}),
        ...(ignore.length ? { ignore } : {}),
      })
    }
    /** 창 밖으로 나간 요소. 부모가 이미 나갔으면 부모가 원인이다. */
    const stray = (el, r, c, part) => {
      if (c.out || c.fixed || c.x || el.ownerDocument !== document) return
      const right = Math.max(r.right, part ? part.right : 0) + scrollX
      if (right <= page.clientWidth + 1) return
      wide.push([right, el])
      c.out = true
    }

    const kids = (el, c) => {
      if (el.shadowRoot) return void [...el.shadowRoot.children].forEach((k) => visit(k, c))
      const put = el.localName === 'slot' ? el.assignedElements({ flatten: true }) : []
      for (const k of put.length ? put : el.children) visit(k, c)
    }
    const visit = (el, c) => {
      if (SKIP.test(el.localName)) return
      const cs = css(el)
      const bare = cs.display === 'contents'
      if ((!bare && !el.checkVisibility()) || cs.opacity === '0') return
      const r = el.getBoundingClientRect()
      const root = el === el.ownerDocument.documentElement || el === el.ownerDocument.body
      if (!bare && !root && tucked(cs, r)) return
      order.set(el, order.size)
      const next = clipped(el, cs, r, enterElement(el, cs, r, c))
      if (cs.visibility === 'visible') {
        const part = lettering(el, cs, next)
        stray(el, r, next, part)
        if (!bare || part) emit(el, cs, r, { ...next, color: c.color }, part)
        if (el.matches(FOCUSABLE) && el.tabIndex >= 0 && !next.disabled) tabbable.push(el)
        if (r.width > 1 && r.height > 1) {
          if (el.localName === 'canvas') skipped.canvas++
          if (/^i?frame$/.test(el.localName)) framed(el, cs, r, next)
        }
      }
      next.color = rgb(cs.color)
      if (!/^(select|textarea|iframe|frame|canvas|video|object)$/.test(el.localName)) kids(el, next)
    }
    const framed = (el, cs, r, c) => {
      const doc = inner(el)
      if (!doc) return void skipped.frames++
      frames.set(doc, el)
      const dx = c.dx + r.left + el.clientLeft + parseFloat(cs.paddingLeft)
      const dy = c.dy + r.top + el.clientTop + parseFloat(cs.paddingTop)
      visit(doc.documentElement, start(doc, c.g && c.g.map(({ c }) => ({ c, r: null })), { dx, dy, dim: c.dim, ignore: c.ignore }))
    }
    const hides = (doc) => {
      // body의 넘침 처리는 html에 없을 때 창으로 옮겨 간다.
      const all = [doc.documentElement, doc.body].filter(Boolean).map((e) => css(e))
      const from = all.find((cs) => cs.overflowX !== 'visible' || cs.overflowY !== 'visible')
      const cut = (v) => /^(hidden|clip)$/.test(v)
      return { x: !!from && cut(from.overflowX), y: !!from && cut(from.overflowY) }
    }
    const start = (doc, g, more) => {
      const cut = hides(doc)
      const win = doc.defaultView
      const x = cut.x ? enter(null, 0, win.innerWidth, 'cut') : null
      const y = cut.y ? enter(null, 0, win.innerHeight, 'cut') : null
      return { kind: 'text', disabled: false, ignore: [], dim: false, fixed: false, out: false, color: 'rgb(0, 0, 0)',
        g, x, y, abs: [x, y], ...more }
    }

    const scheme = css(page).colorScheme
    const dark = /dark/.test(scheme) && (!/light/.test(scheme) || matchMedia('(prefers-color-scheme: dark)').matches)
    const base = [{ c: dark ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)', r: null }]
    scrolls.push([document.scrollingElement || page, scrollX, scrollY])
    visit(page, start(document, base, { dx: scrollX, dy: scrollY }))
    const client = page.clientWidth
    const width = hides(document).x ? client : page.scrollWidth
    wide.sort((a, b) => b[0] - a[0])
    return {
      url: location.href,
      document: { width, client, wide: width > client ? wide.slice(0, 5).map(([, el]) => selector(el)) : [] },
      nodes,
      skipped,
    }
  }
`

/** 재는 도구를 실행 환경에 둔다. 페이지의 코드에는 보이지 않는다. */
export const INSTALL = `(() => { ${COMMON} ${WALK} ${TAB} globalThis.pitterMeasure = { measure, tab } })()`

/** 글꼴과 끝이 있는 움직임을 기다린다. 멈춘 글꼴이 붙잡지 않게 한도를 둔다. */
export const READY = String.raw`(async () => {
  const most = (work) => Promise.race([work, new Promise((r) => setTimeout(r, 3000))])
  await most(document.fonts.ready)
  const moving = document.getAnimations().filter((a) => a.playState === 'running' && Number.isFinite(a.effect.getComputedTiming().endTime))
  await most(Promise.allSettled(moving.map((a) => a.finished)))
})()`
