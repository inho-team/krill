// Code that watches the focus. Runs as one piece with the tools of measure-page.

/** Moves with Tab and compares looks. The key presses are done from outside. */
export const TAB = String.raw`
  const LOOK = ['outlineStyle', 'outlineWidth', 'outlineColor', 'borderTopStyle', 'borderTopWidth', 'borderTopColor',
    'borderRightWidth', 'borderRightColor', 'borderBottomWidth', 'borderBottomColor', 'borderLeftWidth', 'borderLeftColor',
    'backgroundColor', 'backgroundImage', 'color', 'fill', 'stroke', 'textDecorationLine', 'textDecorationColor', 'opacity']
  const CLEAR = /^(transparent$|rgba\(.*, 0\)$|.*\/ 0\)$)/
  const styles = (el, pseudo) => {
    const cs = css(el, pseudo)
    if (pseudo && cs.content === 'none') return ''
    const v = LOOK.map((k) => cs[k])
    // Transparent outlines and shadows are not visible.
    if (v[0] === 'none' || v[1] === '0px' || CLEAR.test(v[2])) v[0] = v[1] = v[2] = ''
    const shadows = cs.boxShadow === 'none' ? [] : cs.boxShadow.split(/,\s*(?=(?:rgba?|color|oklch|oklab|lab|lch)\()/)
    v.push(...shadows.filter((s) => !/^(rgba\([^)]*, 0\)|[a-z]+\([^)]*\/ 0\))/.test(s) && !/ 0px 0px 0px 0px( inset)?$/.test(s)))
    return v.join('|')
  }
  const all = (el) => styles(el) + '¦' + styles(el, '::before') + '¦' + styles(el, '::after')
  /** The look of the element and its surroundings. Many pages draw the ring on a wrapping box or on a picture next to it. */
  const look = (el) => {
    const out = new Map()
    const cs = css(el)
    const own = [cs.width, cs.height, cs.clip, cs.clipPath, cs.transform, cs.position === 'static' ? '' : cs.left + cs.top]
    out.set(el, all(el) + own.join('|'))
    const add = (e) => { if (!out.has(e)) out.set(e, all(e)) }
    for (const e of [...(el.shadowRoot || el).querySelectorAll('*')].slice(0, 20)) add(e)
    for (const e of [...(el.labels || [])]) add(e)
    if (el.parentElement) for (const e of [...el.parentElement.children].slice(0, 12)) add(e)
    for (let e = up(el), n = 0; e && n < 3; e = up(e), n++) add(e)
    return out
  }
  const active = () => {
    let el = document.activeElement
    for (;;) {
      const doc = el && inner(el)
      const next = (el && el.shadowRoot && el.shadowRoot.activeElement) || (doc && doc.activeElement !== doc.body && doc.activeElement)
      if (!next) break
      el = next
    }
    return !el || el === el.ownerDocument.body || el === el.ownerDocument.documentElement ? null : el
  }
  /** If the look is changing, waits until it finishes. */
  const calm = async (els) => {
    const moving = els.flatMap((el) => {
      if (!el || !el.isConnected) return []
      css(el).outlineColor
      const near = el.parentElement || el
      return near.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' && Number.isFinite(a.effect.getComputedTiming().endTime))
    })
    if (moving.length) await Promise.race([Promise.allSettled(moving.map((a) => a.finished)), new Promise((r) => setTimeout(r, 400))])
  }

  const list = []
  let left, first, href, blanks = 0, lost = false
  const compare = (now) => {
    const { el, on, item } = left
    if (!el.isConnected && !item.changed) {
      // An element that disappears when it loses the focus has no look without the focus, so it cannot be compared.
      list.splice(list.indexOf(left), 1)
      lost = true
    }
    left = undefined
    if (!el.isConnected || item.changed) return
    const off = look(el)
    // The look of a neighbor that got the focus next does not belong to this element.
    item.changed = [...on].some(([e, s]) => off.has(e) && off.get(e) !== s && !(now && e !== el && inside(e, now) && !inside(e, el)))
  }
  // Editors insert Tab as text or send it to a terminal. In multi-line fields, keep the page from hearing Tab. The browser does the moving.
  const shield = (e) => {
    const at = e.composedPath()[0]
    if (e.key === 'Tab' && at && at.nodeType === 1 && (at.localName === 'textarea' || at.isContentEditable)) e.stopImmediatePropagation()
  }
  const windows = () => [window, ...[...frames.keys()].map((d) => d.defaultView).filter(Boolean)]
  const listen = (on) => {
    for (const w of windows())
      for (const t of ['keydown', 'keypress', 'keyup']) w[on ? 'addEventListener' : 'removeEventListener'](t, shield, true)
  }

  const tab = {
    start() {
      first = active()
      href = location.href
      listen(true)
      // The browser remembers where Tab stopped before. Without a focus, always start from the first element of the document.
      // If there is a focus already, it may be an open dialog, so do not move it.
      if (!first) {
        const can = tabbable.filter((el) => !/^i?frame$/.test(el.localName))
        const lead = can.filter((el) => el.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex)[0] || can[0]
        lead?.focus({ preventScroll: true })
        return lead ? 'lead' : 'next'
      }
      // The shield above does not work inside a frame from another site.
      return /^i?frame$/.test(first.localName) ? 'stuck' : 'next'
    },
    /** When the focus leaves at the end, the browser puts it back at the start a little later. Pressing again before that breaks the order. */
    async rest() {
      for (let n = 0; !active() && n < 50; n++) await new Promise((r) => setTimeout(r, 20))
      return 'next'
    },
    /** After one press of Tab. next means press again. */
    async step() {
      await tab.rest()
      const el = active()
      await calm([left && left.el, el])
      if (left && left.el !== el) compare(el)
      if (location.href !== href) return 'stuck'
      if (!el) return ++blanks < 2 ? 'next' : tabbable.length ? 'stuck' : 'done'
      blanks = 0
      if (/^i?frame$/.test(el.localName)) return 'stuck'
      if (list.some((x) => x.el === el)) return el === list[0].el && (list.length > 1 || tabbable.length < 2) ? 'done' : 'stuck'
      const ignore = ignored(el)
      const item = { selector: selector(el), shape: shape(el), text: words(el), ...(ignore.length ? { ignore } : {}),
        // In a text field, the blinking cursor shows the focus (WCAG 2.4.7).
        changed: typed(el) }
      left = { el, on: look(el), item }
      list.push(left)
      return 'next'
    },
    /** Restores the initial focus and scroll, and returns the result. lost means that some elements could not be compared. */
    async finish() {
      const now = active()
      if (left) {
        if (now === left.el) now.blur()
        await calm([left.el])
        compare(null)
      }
      if (first && first.isConnected) first.focus({ preventScroll: true })
      else active()?.blur()
      for (const [el, x, y] of scrolls) if (el.scrollLeft !== x || el.scrollTop !== y) el.scrollTo({ left: x, top: y, behavior: 'instant' })
      listen(false)
      const at = (x) => order.get(x.el) ?? Infinity
      return { focus: list.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b))).map((x) => x.item), lost }
    },
  }
`
