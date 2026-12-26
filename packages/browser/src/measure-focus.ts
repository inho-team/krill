// 포커스를 보는 코드. measure-page의 도구와 한 덩어리로 돈다.

/** Tab으로 옮겨 다니며 겉모습을 견준다. 누르는 일은 밖에서 한다. */
export const TAB = String.raw`
  const LOOK = ['outlineStyle', 'outlineWidth', 'outlineColor', 'borderTopStyle', 'borderTopWidth', 'borderTopColor',
    'borderRightWidth', 'borderRightColor', 'borderBottomWidth', 'borderBottomColor', 'borderLeftWidth', 'borderLeftColor',
    'backgroundColor', 'backgroundImage', 'color', 'fill', 'stroke', 'textDecorationLine', 'textDecorationColor', 'opacity']
  const CLEAR = /^(transparent$|rgba\(.*, 0\)$|.*\/ 0\)$)/
  const styles = (el, pseudo) => {
    const cs = css(el, pseudo)
    if (pseudo && cs.content === 'none') return ''
    const v = LOOK.map((k) => cs[k])
    // 비치는 외곽선과 그림자는 보이지 않는다.
    if (v[0] === 'none' || v[1] === '0px' || CLEAR.test(v[2])) v[0] = v[1] = v[2] = ''
    const shadows = cs.boxShadow === 'none' ? [] : cs.boxShadow.split(/,\s*(?=(?:rgba?|color|oklch|oklab|lab|lch)\()/)
    v.push(...shadows.filter((s) => !/^(rgba\([^)]*, 0\)|[a-z]+\([^)]*\/ 0\))/.test(s) && !/ 0px 0px 0px 0px( inset)?$/.test(s)))
    return v.join('|')
  }
  const all = (el) => styles(el) + '¦' + styles(el, '::before') + '¦' + styles(el, '::after')
  /** 요소와 그 둘레의 겉모습. 고리를 감싼 상자나 옆의 그림에 그리는 화면이 많다. */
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
  /** 겉모습이 바뀌는 중이면 끝나기를 기다린다. */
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
      // 포커스가 나가면 사라지는 요소는 포커스 전의 모습이 없어 견줄 수 없다.
      list.splice(list.indexOf(left), 1)
      lost = true
    }
    left = undefined
    if (!el.isConnected || item.changed) return
    const off = look(el)
    // 다음에 포커스를 받은 이웃의 모양은 이 요소의 것이 아니다.
    item.changed = [...on].some(([e, s]) => off.has(e) && off.get(e) !== s && !(now && e !== el && inside(e, now) && !inside(e, el)))
  }
  // 편집기는 Tab을 글로 적거나 터미널에 보낸다. 여러 줄을 적는 칸에서는 페이지가 Tab을 듣지 못하게 한다. 이동은 브라우저가 한다.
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
      // 브라우저는 앞서 Tab을 멈춘 자리를 기억한다. 포커스가 없으면 늘 문서의 첫 요소부터 보게 한다.
      // 이미 있으면 열린 대화상자일 수 있어 옮기지 않는다.
      if (!first) {
        const can = tabbable.filter((el) => !/^i?frame$/.test(el.localName))
        const lead = can.filter((el) => el.tabIndex > 0).sort((a, b) => a.tabIndex - b.tabIndex)[0] || can[0]
        lead?.focus({ preventScroll: true })
        return lead ? 'lead' : 'next'
      }
      // 다른 사이트의 틀 안에서는 위의 보호가 듣지 않는다.
      return /^i?frame$/.test(first.localName) ? 'stuck' : 'next'
    },
    /** 끝에서 나간 포커스는 브라우저가 조금 뒤에 처음으로 돌려놓는다. 그 전에 또 누르면 순서가 어긋난다. */
    async rest() {
      for (let n = 0; !active() && n < 50; n++) await new Promise((r) => setTimeout(r, 20))
      return 'next'
    },
    /** Tab을 한 번 누른 뒤. next면 더 누른다. */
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
        // 글을 적는 칸은 깜빡이는 커서가 포커스를 알린다(WCAG 2.4.7).
        changed: typed(el) }
      left = { el, on: look(el), item }
      list.push(left)
      return 'next'
    },
    /** 처음 포커스와 스크롤로 되돌리고 결과를 준다. lost는 견주지 못한 요소가 있다는 뜻이다. */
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
